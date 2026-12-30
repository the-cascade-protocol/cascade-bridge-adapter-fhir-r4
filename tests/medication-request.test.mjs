// How each field of a FHIR MedicationRequest, and of the Dosage it holds, is carried: a test for each field,
// its name starting with the field. `source` is converted once; a test that needs the document
// to differ converts a copy with that one place changed. A Medication a request names is tested in medication.test.mjs.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { change, convert, notCarried } from "./small-tests.mjs";

const source = JSON.parse(readFileSync(new URL("./medication-request.json", import.meta.url), "utf8"));
const facts = "fixtures/facts/meridian.ttl";
const { version, record, notes } = convert(source, { facts });
const RXNORM = "http://www.nlm.nih.gov/research/umls/rxnorm";
const NDC = "http://hl7.org/fhir/sid/ndc";
const SNOMED = "http://snomed.info/sct";
const USER_SELECTED_NOT_CARRIED = "fhirr4:userSelectedNotCarried";
const UCUM = "http://unitsofmeasure.org";
const COURSE = "http://terminology.hl7.org/CodeSystem/medicationrequest-course-of-therapy";
const CODES = "https://ns.cascadeprotocol.org/codes";
const CODING = "medicationCodeableConcept.coding";
const DOSAGE = "dosageInstruction[0]";
const DOSE = "dosageInstruction[0].doseAndRate[0].doseQuantity";
const DURATION = "dispenseRequest.expectedSupplyDuration";
const DURATION_NOTE = "/dispenseRequest/expectedSupplyDuration";
const DURATION_NOT_CARRIED = "fhirr4:expectedSupplyDurationNotCarried";
const DATE_NOT_CARRIED = "fhirr4:dateNotCarried";
const FILL = "dispenseRequest.quantity";
const FILL_NOTE = "/dispenseRequest/quantity";
const FILL_NOT_CARRIED = "fhirr4:dispenseRequestQuantityNotCarried";
const DOSE_NOTE ="/dosageInstruction/0/doseAndRate/0/doseQuantity";
const RXNORM_AND_NDC_CODINGS = [
  { system: RXNORM, code: "617312" },
  { system: RXNORM, code: "617314" },
  { system: NDC, code: "00071-0155-23" },
  { system: NDC, code: "00071-0156-23" },
];

// A Medication the request can name, and a copy of the request that names one by `reference` instead of by a concept.
const lipitor = { text: "Lipitor", coding: [{ system: RXNORM, code: "1" }] };
const medication = { resourceType: "Medication", id: "m1", code: lipitor };
function referringTo(reference) {
  const unnamed = change(source, "medicationCodeableConcept", undefined);
  return change(unnamed, "medicationReference", { reference, display: "Statin" });
}

// A node is named by what it holds, so no dosage is "the first" in a graph: a copy of the request with its first
// dosage alone has one, read through its link.
function firstDosageAlone(document) {
  return change(document, "dosageInstruction[1]", undefined);
}
function dosagesOf(made) {
  return made.version["cascade:structuredDosage"].map((name) => made.node(name));
}
function onlyDosage(made) {
  assert.equal(made.version["cascade:structuredDosage"].length, 1);
  return made.node(made.version["cascade:structuredDosage"]);
}

// What a copy of the request becomes: its first dosage's node, and the node of that dosage's dose quantity.
function dosageOf(document) {
  return onlyDosage(convert(firstDosageAlone(document)));
}
function doseOf(document) {
  const made = convert(firstDosageAlone(document));
  return made.node(onlyDosage(made)["cascade:dosageDoseQuantity"]);
}
// The version's dispense request node, and the two quantity nodes under it.
function requestOf(made) {
  return made.node(made.version["cascade:dispenseRequest"]);
}
function durationOf(document) {
  const made = convert(document);
  return made.node(requestOf(made)["cascade:expectedSupplyDuration"]);
}
function fillOf(made) {
  return made.node(requestOf(made)["cascade:dispenseRequestQuantity"]);
}

test("MedicationRequest/status is workflowStatus", () => {
  assert.deepEqual(version["cascade:workflowStatus"], [source.status]);
});

test("MedicationRequest/intent is medicationRequestIntent, when it is one of FHIR's eight", () => {
  assert.deepEqual(version["cascade:medicationRequestIntent"], [source.intent]);
});

test("MedicationRequest/intent of proposal is kept as the request's intent, with its status", () => {
  const proposed = convert(change(source, "intent", "proposal"), { facts });
  assert.deepEqual(proposed.record["rdf:type"], ["cascade:PrescribedOrReportedMedication"]);
  assert.deepEqual(proposed.version["cascade:medicationRequestIntent"], ["proposal"]);
  assert.deepEqual(proposed.version["cascade:workflowStatus"], [source.status]);
});

test("MedicationRequest/doNotPerform: a request that says doNotPerform is kept, and says so", () => {
  const forbidden = convert(change(source, "doNotPerform", true), { facts });
  assert.deepEqual(forbidden.record["rdf:type"], ["cascade:PrescribedOrReportedMedication"]);
  assert.deepEqual(forbidden.version["cascade:doNotPerform"], ["true^^xsd:boolean"]);
  assert.deepEqual(forbidden.version["cascade:workflowStatus"], [source.status]);
});

test("MedicationRequest/doNotPerform: an explicit false is carried, and a request that does not say writes none", () => {
  assert.deepEqual(convert(change(source, "doNotPerform", false), { facts }).version["cascade:doNotPerform"], ["false^^xsd:boolean"]);
  assert.equal(version["cascade:doNotPerform"], undefined);
});

const originOf = (made) => [made.version["cascade:prescribedOrReported"], made.version["cascade:primarySource"]];
const reference = { reference: "Patient/pat-conformance-1" };

test("MedicationRequest/reportedBoolean: a request is prescribed either way; true is primarySource false, false is primarySource true", () => {
  const unsaid = convert(change(source, "reportedBoolean", undefined));
  assert.deepEqual(originOf(unsaid), [["prescribed"], undefined]);
  assert.deepEqual(originOf(convert(change(source, "reportedBoolean", true))), [["prescribed"], ["false^^xsd:boolean"]]);
  assert.deepEqual(originOf(convert(change(source, "reportedBoolean", false))), [["prescribed"], ["true^^xsd:boolean"]]);
});

test("MedicationRequest/reportedReference: any reference is a prescribed request that is primarySource false", () => {
  const unsaid = change(source, "reportedBoolean", undefined);
  assert.deepEqual(originOf(convert(change(unsaid, "reportedReference", reference))), [["prescribed"], ["false^^xsd:boolean"]]);
});

test("MedicationRequest/reportedReference beside reportedBoolean, of which reported[x] is one: both are reported, no primarySource", () => {
  for (const reported of [true, false]) {
    const both = convert(change(change(source, "reportedBoolean", reported), "reportedReference", reference), { facts });
    assert.deepEqual(originOf(both), [["prescribed"], undefined], String(reported));
    const gap = "fhirr4:medicationReportedBothForms";
    assert.deepEqual(both.notes["/reportedBoolean"], { [gap]: String(reported) });
    assert.deepEqual(both.notes["/reportedReference"], { [gap]: reference.reference });
  }
});

test("MedicationRequest/medicationCodeableConcept/coding/system decides the property: RxNorm, NDC, any other", () => {
  assert.deepEqual(version["cascade:rxNormCode"], [`${CODES}/rxnorm/617312`]);
  assert.deepEqual(version["cascade:medicationCodeInOtherSystem"], [`329528005^^${SNOMED}`]);
  const ndc = convert(change(source, CODING, [{ system: NDC, code: "00071-0155-23" }]));
  assert.deepEqual(ndc.version["cascade:ndcCode"], [`${CODES}/ndc11/00071015523`]);
  assert.equal(ndc.version["cascade:rxNormCode"], undefined);
});

test("MedicationRequest/medicationCodeableConcept/coding/system written as a URN is read as the system's URL", () => {
  const urn = convert(change(source, CODING, [{ system: "urn:oid:2.16.840.1.113883.6.88", code: "617312" }]));
  assert.deepEqual(urn.version["cascade:rxNormCode"], [`${CODES}/rxnorm/617312`]);
});

test("MedicationRequest/medicationCodeableConcept/coding/code is the code, trimmed of whitespace", () => {
  const padded = convert(change(source, `${CODING}[0].code`, " 617312 "));
  assert.deepEqual(padded.version["cascade:rxNormCode"], [`${CODES}/rxnorm/617312`]);
});

test("MedicationRequest/medicationCodeableConcept/coding/code of an NDC is the 11-digit code", () => {
  const ndcOf = (code) => convert(change(source, CODING, [{ system: NDC, code }])).version["cascade:ndcCode"];
  assert.deepEqual(ndcOf("12345678901"), [`${CODES}/ndc11/12345678901`]);
  assert.deepEqual(ndcOf("12345-6789-01"), [`${CODES}/ndc11/12345678901`]);
  assert.deepEqual(ndcOf("1234-5678-90"), [`${CODES}/ndc11/01234567890`]);
  assert.deepEqual(ndcOf("12345-678-90"), [`${CODES}/ndc11/12345067890`]);
  assert.deepEqual(ndcOf("12345-6789-0"), [`${CODES}/ndc11/12345678900`]);
});

test("MedicationRequest/medicationCodeableConcept/coding/display is drugName without text: the first", () => {
  const untexted = change(source, "medicationCodeableConcept.text", undefined);
  assert.deepEqual(convert(untexted).version["cascade:drugName"], ["atorvastatin calcium 10 MG Oral Tablet"]);
  const firstWithout = change(untexted, `${CODING}[0].display`, undefined);
  assert.deepEqual(convert(firstWithout).version["cascade:drugName"], ["Atorvastatin 10 mg oral tablet"]);
});

test("MedicationRequest/medicationCodeableConcept/text is drugName, before any display", () => {
  assert.deepEqual(version["cascade:drugName"], ["Atorvastatin 10 mg tablet"]);
});

test("MedicationRequest/medicationCodeableConcept/coding/userSelected: the first is userSelectedCode", () => {
  const rx = (code, userSelected) => ({ system: RXNORM, code, userSelected });
  const selected = convert(change(source, CODING, [rx("1", false), rx("2", true), rx("3", true)]));
  assert.deepEqual(selected.version["cascade:userSelectedCode"], [`${CODES}/rxnorm/2`]);
  assert.equal(version["cascade:userSelectedCode"], undefined);
});

test("MedicationRequest/medicationReference/reference: the Medication it names gives drugName and codes", () => {
  const named = convert(change(referringTo("#m1"), "contained", [medication]));
  assert.deepEqual(named.version["cascade:drugName"], ["Lipitor"]);
  assert.deepEqual(named.version["cascade:rxNormCode"], [`${CODES}/rxnorm/1`]);
});

test("MedicationRequest/medicationReference/display is drugName when no Medication is the one named", () => {
  const named = convert(referringTo("Medication/m9"));
  assert.deepEqual(named.version["cascade:drugName"], ["Statin"]);
});

test("MedicationRequest/authoredOn is prescriptionWrittenDate", () => {
  assert.deepEqual(version["cascade:prescriptionWrittenDate"], ["2026-03-02^^xsd:date"]);
  assert.equal(notes["/authoredOn"], undefined);
});

test("MedicationRequest/authoredOn written to the minute keeps what was written on its padded node", () => {
  const minute = convert(change(source, "authoredOn", "2026-03-02T09:15Z"));
  const padded = minute.node(minute.version["cascade:paddedDateTime"]);
  assert.deepEqual(padded["cascade:paddedDateTimeProperty"], ["cascade:prescriptionWrittenDate"]);
  assert.deepEqual(padded["cascade:timeAsWritten"], ["2026-03-02T09:15Z"]);
});

test("MedicationRequest/_authoredOn/extension: a data-absent-reason says why no prescriptionWrittenDate", () => {
  const reason = { url: "http://hl7.org/fhir/StructureDefinition/data-absent-reason", valueCode: "unknown" };
  const withoutDate = change(source, "authoredOn", undefined);
  const unknown = convert(change(withoutDate, "_authoredOn", { extension: [reason] }));
  assert.deepEqual(unknown.absent, { "cascade:prescriptionWrittenDate": `${CODES}/data-absent-reason/unknown` });
});

test("MedicationRequest/courseOfTherapyType/coding/system: only FHIR's course-of-therapy codes are carried", () => {
  const other = convert(change(source, "courseOfTherapyType.coding[0].system", "http://example.org/courses"));
  assert.equal(other.version["cascade:courseOfTherapyType"], undefined);
});

test("MedicationRequest/courseOfTherapyType/coding/code is courseOfTherapyType: the first of three", () => {
  assert.deepEqual(version["cascade:courseOfTherapyType"], ["continuous"]);
  const unknown = { system: COURSE, code: "short-term" };
  const later = convert(change(source, "courseOfTherapyType.coding", [unknown, { system: COURSE, code: "acute" }]));
  assert.deepEqual(later.version["cascade:courseOfTherapyType"], ["acute"]);
});

test("MedicationRequest/dosageInstruction is a structuredDosage for each dosage", () => {
  assert.equal(version["cascade:structuredDosage"].length, 2);
});

// Two dosages of one request that say different things, and no text: a dosage's text is the version's, the first's only.
const MORNING = { timing: { repeat: { frequency: 1, period: 1, periodUnit: "d" } }, doseAndRate: [{ doseQuantity: { value: 1, unit: "tablet" } }] };
const TWICE = { timing: { repeat: { frequency: 2, period: 1, periodUnit: "d" } }, doseAndRate: [{ doseQuantity: { value: 2, unit: "tablet" } }] };
const textless = (dosages) => change(change(source, "dosageInstruction", dosages), "dosageInstruction[0].text", undefined);

test("MedicationRequest/dosageInstruction in either order gives one version", () => {
  const forward = convert(textless([MORNING, TWICE]), { facts });
  const backward = convert(textless([TWICE, MORNING]), { facts });
  assert.equal(forward.version["cascade:structuredDosage"].length, 2);
  assert.equal(forward.version.id, backward.version.id);
  assert.deepEqual(forward.version["cascade:structuredDosage"], backward.version["cascade:structuredDosage"]);
});

test("MedicationRequest/dosageInstruction: a node's name is its link and a hash of what it holds, never its place", () => {
  const made = convert(source, { facts });
  const dosages = made.version["cascade:structuredDosage"];
  const doses = dosages.flatMap((dosage) => made.node(dosage)["cascade:dosageDoseQuantity"] ?? []);
  assert.equal(doses.length, 1);
  const within = (name) => name.replace(`${made.version.id}#`, "");
  for (const name of dosages) assert.match(within(name), /^structured-dosage-[A-Za-z0-9_-]{16}$/);
  for (const name of doses) assert.match(within(name), /^structured-dosage-[A-Za-z0-9_-]{16}-dosage-dose-quantity-[A-Za-z0-9_-]{16}$/);
});

test("MedicationRequest/dosageInstruction of two dosages holding the same is one node, and the merge is reported at the second", () => {
  const made = convert(textless([MORNING, MORNING]), { facts });
  assert.equal(made.version["cascade:structuredDosage"].length, 1);
  assert.deepEqual(made.notes["/dosageInstruction/1"], { "fhirr4:dosagesIdentical": undefined });
  assert.equal(made.notes["/dosageInstruction/0"], undefined);
});

test("MedicationRequest/dosageInstruction of three dosages holding the same reports the second and the third", () => {
  const made = convert(textless([MORNING, MORNING, MORNING]), { facts });
  assert.equal(made.version["cascade:structuredDosage"].length, 1);
  const merged = Object.keys(made.notes).filter((at) => "fhirr4:dosagesIdentical" in made.notes[at]);
  assert.deepEqual(merged.sort(), ["/dosageInstruction/1", "/dosageInstruction/2"]);
});

test("MedicationRequest/dosageInstruction of two dosages that differ in one value is two nodes, and no merge is reported", () => {
  const made = convert(textless([MORNING, TWICE]), { facts });
  assert.equal(made.version["cascade:structuredDosage"].length, 2);
  assert.equal(Object.values(made.notes).some((note) => "fhirr4:dosagesIdentical" in note), false);
});

test("MedicationRequest/dosageInstruction that differ in any one value carried are never merged", () => {
  const SNOMED_ROUTE = { coding: [{ system: SNOMED, code: "26643006" }] };
  const bounds = { start: "2026-03-01", end: "2026-04-01" };
  const full = { ...MORNING, route: SNOMED_ROUTE, timing: { repeat: { ...MORNING.timing.repeat, boundsPeriod: bounds } } };
  const variants = {
    route: { ...full, route: { coding: [{ system: SNOMED, code: "47625008" }] } },
    "dose value": { ...full, doseAndRate: [{ doseQuantity: { value: 3, unit: "tablet" } }] },
    "dose unit": { ...full, doseAndRate: [{ doseQuantity: { value: 1, unit: "capsule" } }] },
    "bounds end": { ...full, timing: { repeat: { ...full.timing.repeat, boundsPeriod: { ...bounds, end: "2026-05-01" } } } },
    "period unit": { ...full, timing: { repeat: { ...full.timing.repeat, periodUnit: "wk", boundsPeriod: bounds } } },
  };
  for (const [name, other] of Object.entries(variants)) {
    const made = convert(textless([full, other]), { facts });
    assert.equal(made.version["cascade:structuredDosage"].length, 2, name);
    assert.equal(Object.values(made.notes).some((note) => "fhirr4:dosagesIdentical" in note), false, name);
  }
});

test("MedicationRequest/dosageInstruction that differ only in text are two nodes, each with its own dosageText", () => {
  const later = change(textless([MORNING, { ...MORNING }]), "dosageInstruction[1].text", "As directed");
  const made = convert(later, { facts });
  assert.equal(made.version["cascade:structuredDosage"].length, 2);
  assert.deepEqual(dosagesOf(made).map((dosage) => dosage["cascade:dosageText"]).sort(), [["As directed"], undefined]);
  assert.equal(Object.values(made.notes).some((note) => "fhirr4:dosagesIdentical" in note), false);
});

test("MedicationRequest/dosageInstruction of the same dosage twice, text and all, is one node, and the merge is reported", () => {
  const same = { ...MORNING, text: "Take 1 tablet daily." };
  const made = convert(change(source, "dosageInstruction", [same, { ...same }]), { facts });
  assert.equal(made.version["cascade:structuredDosage"].length, 1);
  assert.deepEqual(made.notes["/dosageInstruction/1"], { "fhirr4:dosagesIdentical": undefined });
  assert.deepEqual(onlyDosage(made)["cascade:dosageText"], ["Take 1 tablet daily."]);
});

test("MedicationRequest/dispenseRequest is one node of the version, named by what it holds, its terms on it", () => {
  const made = convert(source, { facts });
  const [name] = made.version["cascade:dispenseRequest"];
  const within = (iri) => iri.replace(`${made.version.id}#`, "");
  assert.equal(made.version["cascade:dispenseRequest"].length, 1);
  assert.match(within(name), /^dispense-request-[A-Za-z0-9_-]{16}$/);
  const [fill] = requestOf(made)["cascade:dispenseRequestQuantity"];
  const [duration] = requestOf(made)["cascade:expectedSupplyDuration"];
  assert.match(within(fill), /^dispense-request-[A-Za-z0-9_-]{16}-dispense-request-quantity-[A-Za-z0-9_-]{16}$/);
  assert.match(within(duration), /^dispense-request-[A-Za-z0-9_-]{16}-expected-supply-duration-[A-Za-z0-9_-]{16}$/);
  for (const term of ["dispenseRequestQuantity", "numberOfRepeatsAllowed", "expectedSupplyDuration",
    "dispenseRequestValidityPeriodStart", "dispenseRequestValidityPeriodEnd"]) {
    assert.equal(made.version[`cascade:${term}`], undefined, term);
  }
});

test("MedicationRequest/dispenseRequest that states nothing carried writes no node", () => {
  const refused = { numberOfRepeatsAllowed: -1, validityPeriod: { start: "2026-02-30" }, quantity: { unit: "tablet" } };
  for (const request of [{}, { dispenseInterval: { value: 30 } }, refused]) {
    const made = convert(change(source, "dispenseRequest", request), { facts });
    assert.equal(made.version["cascade:dispenseRequest"], undefined, JSON.stringify(request));
  }
});

test("MedicationRequest/dispenseRequest/validityPeriod/start is dispenseRequestValidityPeriodStart", () => {
  assert.deepEqual(requestOf(convert(source))["cascade:dispenseRequestValidityPeriodStart"], ["2026-03-02^^xsd:date"]);
});

test("MedicationRequest/dispenseRequest/validityPeriod/start short of the second keeps what was written, under the request", () => {
  const made = convert(change(source, "dispenseRequest.validityPeriod.start", "2026-03-02T09:00Z"), { facts });
  const request = requestOf(made);
  const [name] = request["cascade:paddedDateTime"];
  assert.equal(name, `${request.id}-padded-dispenseRequestValidityPeriodStart`);
  assert.deepEqual(made.node(name)["cascade:timeAsWritten"], ["2026-03-02T09:00Z"]);
  assert.equal(made.version["cascade:paddedDateTime"], undefined);
});

test("MedicationRequest/dispenseRequest/validityPeriod/end is dispenseRequestValidityPeriodEnd", () => {
  assert.deepEqual(requestOf(convert(source))["cascade:dispenseRequestValidityPeriodEnd"], ["2026-09-02^^xsd:date"]);
});

test("MedicationRequest/dispenseRequest/numberOfRepeatsAllowed is numberOfRepeatsAllowed; 0 is carried", () => {
  assert.deepEqual(requestOf(convert(source))["cascade:numberOfRepeatsAllowed"], ["5^^xsd:integer"]);
  const none = convert(change(source, "dispenseRequest.numberOfRepeatsAllowed", 0));
  assert.deepEqual(requestOf(none)["cascade:numberOfRepeatsAllowed"], ["0^^xsd:integer"]);
});

test("MedicationRequest/dispenseRequest/expectedSupplyDuration/value is the decimalValue and the writtenValue", () => {
  const duration = durationOf(source);
  assert.deepEqual([duration["cascade:decimalValue"], duration["cascade:writtenValue"]], [["30^^xsd:decimal"], ["30"]]);
  const fraction = durationOf(change(source, `${DURATION}.value`, "1.50"));
  assert.deepEqual(fraction["cascade:decimalValue"], ["1.5^^xsd:decimal"]);
  assert.deepEqual(fraction["cascade:writtenValue"], ["1.50"]);
});

test("MedicationRequest/dispenseRequest/expectedSupplyDuration/comparator is the duration's quantityComparator", () => {
  assert.equal(durationOf(source)["cascade:quantityComparator"], undefined);
  assert.deepEqual(durationOf(change(source, `${DURATION}.comparator`, "<="))["cascade:quantityComparator"], ["<="]);
});

test("MedicationRequest/dispenseRequest/expectedSupplyDuration/unit is the duration's unitText", () => {
  assert.deepEqual(durationOf(source)["cascade:unitText"], ["days"]);
});

test("MedicationRequest/dispenseRequest/expectedSupplyDuration/system other than UCUM's is reported, not carried", () => {
  const other = convert(change(source, `${DURATION}.system`, "http://example.org/units"), { facts });
  const note = other.notes["/dispenseRequest/expectedSupplyDuration"];
  assert.equal(requestOf(other)["cascade:expectedSupplyDuration"], undefined);
  assert.deepEqual(note, { "fhirr4:expectedSupplyDurationNotCarried": "http://example.org/units" });
});

test("MedicationRequest/dispenseRequest/expectedSupplyDuration/code is ucumUnit, one of UCUM's seven of time", () => {
  assert.deepEqual(durationOf(source)["cascade:ucumUnit"], ["d"]);
});

test("MedicationRequest/dispenseRequest/quantity is dispenseRequestQuantity, a node of the request", () => {
  assert.equal(requestOf(convert(source, { facts }))["cascade:dispenseRequestQuantity"].length, 1);
  assert.equal(notes[FILL_NOTE], undefined);
});

test("MedicationRequest/dispenseRequest/quantity/value is the decimalValue and the writtenValue", () => {
  const fill = fillOf(convert(change(source, `${FILL}.value`, "030.50")));
  assert.deepEqual([fill["cascade:decimalValue"], fill["cascade:writtenValue"]], [["30.5^^xsd:decimal"], ["030.50"]]);
});

test("MedicationRequest/dispenseRequest/quantity/unit is the quantity's unitText", () => {
  assert.deepEqual(fillOf(convert(source))["cascade:unitText"], ["tablet"]);
});

test("MedicationRequest/dispenseRequest/quantity/code is the quantity's ucumUnit, where its system is UCUM's", () => {
  assert.deepEqual(fillOf(convert(source))["cascade:ucumUnit"], ["{tbl}"]);
  const other = convert(change(source, `${FILL}.system`, "http://example.org/units"), { facts });
  assert.equal(fillOf(other)["cascade:ucumUnit"], undefined);
  assert.deepEqual(other.notes[`${FILL_NOTE}/code`], { "fhirr4:doseUnitCodeOutsideUcum": "{tbl}" });
});

test("MedicationRequest/dispenseRequest/quantity with a comparator is not carried, and is reported holding it", () => {
  const bounded = convert(change(source, `${FILL}.comparator`, ">="), { facts });
  assert.equal(requestOf(bounded)["cascade:dispenseRequestQuantity"], undefined);
  assert.deepEqual(bounded.notes[FILL_NOTE], { [FILL_NOT_CARRIED]: ">=" });
});

test("MedicationRequest/dispenseRequest/quantity with no value is not carried, and is reported holding its code", () => {
  const valueless = convert(change(source, `${FILL}.value`, undefined), { facts });
  assert.equal(requestOf(valueless)["cascade:dispenseRequestQuantity"], undefined);
  assert.deepEqual(valueless.notes[FILL_NOTE], { [FILL_NOT_CARRIED]: "{tbl}" });
});

test("MedicationRequest/reasonReference/reference is reasonCondition, the record of the Condition its Bundle holds", () => {
  const base = "https://fhir.example.org/r4";
  const request = change(source, "reasonReference", [{ reference: "Condition/c1" }]);
  const bundle = { resourceType: "Bundle", type: "collection", entry: [
    { fullUrl: `${base}/MedicationRequest/${source.id}`, resource: request },
    { fullUrl: `${base}/Condition/c1`, resource: { resourceType: "Condition", id: "c1", subject: source.subject } },
  ] };
  const condition = convert(bundle, { at: "/entry/1" });
  assert.deepEqual(convert(bundle, { at: "/entry/0" }).version["cascade:reasonCondition"], [condition.record.id]);
});

test("MedicationRequest/reasonReference/reference to no Condition is not carried, and is reported holding it", () => {
  const reasoned = convert(change(source, "reasonReference", [{ reference: "Observation/o1" }]), { facts });
  assert.equal(reasoned.version["cascade:reasonCondition"], undefined);
  assert.deepEqual(reasoned.notes["/reasonReference/0/reference"], { "fhirr4:reasonConditionNotNamed": "Observation/o1" });
});

test("MedicationRequest/priorPrescription/reference is priorPrescription, the record of the earlier request", () => {
  const base = "https://fhir.example.org/r4";
  const renewal = change(source, "priorPrescription", { reference: "MedicationRequest/mr-earlier" });
  const earlier = { ...source, id: "mr-earlier" };
  const bundle = { resourceType: "Bundle", type: "collection", entry: [
    { fullUrl: `${base}/MedicationRequest/${source.id}`, resource: renewal },
    { fullUrl: `${base}/MedicationRequest/mr-earlier`, resource: earlier },
  ] };
  const prior = convert(bundle, { at: "/entry/1" });
  assert.deepEqual(convert(bundle, { at: "/entry/0" }).version["cascade:priorPrescription"], [prior.record.id]);
});

test("MedicationRequest/priorPrescription/reference to no MedicationRequest is not carried, and is reported", () => {
  const renewal = convert(change(source, "priorPrescription", { reference: "Observation/o1" }), { facts });
  assert.equal(renewal.version["cascade:priorPrescription"], undefined);
  const note = renewal.notes["/priorPrescription/reference"];
  assert.deepEqual(note, { "fhirr4:priorPrescriptionNotNamed": "Observation/o1" });
});

test("MedicationRequest/priorPrescription/reference is carried, and its display is not", () => {
  const renewal = change(source, "priorPrescription", { reference: "MedicationRequest/mr-earlier", display: "Earlier" });
  const left = notCarried(renewal);
  assert.equal(left["MedicationRequest/priorPrescription/reference"], undefined);
  const display = { count: 1, first: "/priorPrescription/display" };
  assert.deepEqual(left["MedicationRequest/priorPrescription/display"], display);
});

test("MedicationRequest/reasonCode/coding/system: a code of a system with no IRI form is a reasonCodeInOtherSystem", () => {
  const other = "http://example.org/reasons";
  const coded = convert(change(source, "reasonCode", [{ coding: [{ system: other, code: "R1" }] }]), { facts });
  assert.deepEqual(coded.version["cascade:reasonCodeInOtherSystem"], [`R1^^${other}`]);
});

test("MedicationRequest/reasonCode/coding/code is a reasonCode: the code's term in its system's table", () => {
  const coded = convert(change(source, "reasonCode", [{ coding: [{ system: SNOMED, code: "38341003" }] }]), { facts });
  assert.deepEqual(coded.version["cascade:reasonCode"], ["http://snomed.info/id/38341003"]);
});

// The Dosage a request holds in dosageInstruction, as the nodes `cascade:structuredDosage` names.

test("Dosage/timing/repeat/boundsPeriod/start is the dosage's dosageBoundsPeriodStart", () => {
  assert.deepEqual(dosageOf(source)["cascade:dosageBoundsPeriodStart"], ["2026-03-02^^xsd:date"]);
});

test("Dosage/timing/repeat/boundsPeriod/end is the dosage's dosageBoundsPeriodEnd", () => {
  assert.deepEqual(dosageOf(source)["cascade:dosageBoundsPeriodEnd"], ["2026-09-02^^xsd:date"]);
});

test("Dosage/timing/repeat/frequency is the dosage's dosageRepeatFrequency, an integer above 0", () => {
  assert.deepEqual(dosageOf(source)["cascade:dosageRepeatFrequency"], ["1^^xsd:integer"]);
});

test("Dosage/timing/repeat/period is the dosage's dosageRepeatPeriod, a decimal", () => {
  assert.deepEqual(dosageOf(source)["cascade:dosageRepeatPeriod"], ["1^^xsd:decimal"]);
  assert.equal(notes["/dosageInstruction/0/timing/repeat/period"], undefined);
  const half = dosageOf(change(source, `${DOSAGE}.timing.repeat.period`, 0.5));
  assert.deepEqual(half["cascade:dosageRepeatPeriod"], ["0.5^^xsd:decimal"]);
});

test("Dosage/timing/repeat/periodUnit is the dosage's dosageRepeatPeriodUnit, one of UCUM's seven of time", () => {
  assert.deepEqual(dosageOf(source)["cascade:dosageRepeatPeriodUnit"], ["d"]);
  const hour = dosageOf(change(source, `${DOSAGE}.timing.repeat.periodUnit`, "h"));
  assert.deepEqual(hour["cascade:dosageRepeatPeriodUnit"], ["h"]);
});

test("Dosage/route/coding/system decides the property: SNOMED CT is dosageRouteCode, any other InOtherSystem", () => {
  assert.deepEqual(dosageOf(source)["cascade:dosageRouteCode"], ["http://snomed.info/id/26643006"]);
  const other = dosageOf(change(source, `${DOSAGE}.route.coding[0].system`, "http://example.org/routes"));
  assert.equal(other["cascade:dosageRouteCode"], undefined);
  assert.deepEqual(other["cascade:dosageRouteCodeInOtherSystem"], ["26643006^^http://example.org/routes"]);
});

test("Dosage/route/coding/code is the route code, trimmed of whitespace; every coding is carried", () => {
  const codings = [{ system: SNOMED, code: " 26643006 " }, { system: SNOMED, code: "47625008" }];
  const routes = dosageOf(change(source, `${DOSAGE}.route.coding`, codings));
  const ids = ["http://snomed.info/id/26643006", "http://snomed.info/id/47625008"];
  assert.deepEqual(routes["cascade:dosageRouteCode"], ids);
});

test("A route coding with no system, a system no row reads, or no code or a blank one is reported, not carried", () => {
  const codings = [{ code: "26643006" }, { system: SNOMED }, { system: "meridian-routes", code: "PO" }, { system: SNOMED, code: " " }];
  const made = convert(firstDosageAlone(change(source, `${DOSAGE}.route.coding`, codings)), { facts });
  assert.deepEqual(made.notes["/dosageInstruction/0/route/coding/0/code"], { "fhirr4:codingNotCarried": "26643006" });
  assert.deepEqual(made.notes["/dosageInstruction/0/route/coding/1/system"], { "fhirr4:codingNotCarried": SNOMED });
  assert.deepEqual(made.notes["/dosageInstruction/0/route/coding/2/system"], { "fhirr4:codingNotCarried": "meridian-routes" });
  assert.deepEqual(made.notes["/dosageInstruction/0/route/coding/2/code"], { "fhirr4:codingNotCarried": "PO" });
  assert.deepEqual(made.notes["/dosageInstruction/0/route/coding/3/code"], { "fhirr4:codingNotCarried": " " });
  const dosage = onlyDosage(made);
  assert.equal(dosage["cascade:dosageRouteCode"], undefined);
  assert.equal(dosage["cascade:dosageRouteCodeInOtherSystem"], undefined);
});

test("Dosage/doseAndRate/doseQuantity/system: a unit code is a ucumUnit only where the system is UCUM's", () => {
  assert.deepEqual(doseOf(source)["cascade:ucumUnit"], ["{tbl}"]);
  assert.equal(doseOf(change(source, `${DOSE}.system`, "http://example.org/units"))["cascade:ucumUnit"], undefined);
});

test("Dosage/doseAndRate/doseQuantity/code is the dose's ucumUnit", () => {
  assert.deepEqual(doseOf(change(source, `${DOSE}.code`, "mg"))["cascade:ucumUnit"], ["mg"]);
});

test("Quantity/value of a dose is its decimalValue, canonical, and its writtenValue, as written", () => {
  const dose = doseOf(change(source, `${DOSE}.value`, "02.50"));
  assert.deepEqual([dose["cascade:decimalValue"], dose["cascade:writtenValue"]], [["2.5^^xsd:decimal"], ["02.50"]]);
  assert.equal(notes[DOSE_NOTE], undefined);
});

test("Quantity/unit of a dose is its unitText", () => {
  assert.deepEqual(doseOf(source)["cascade:unitText"], ["tablet"]);
});

// What the adapter chooses, and what it reports at the place that holds what it leaves out.

test("MedicationRequest/intent outside the eight is not carried, and is reported", () => {
  const outside = convert(change(source, "intent", "refill"), { facts });
  assert.equal(outside.version["cascade:medicationRequestIntent"], undefined);
  assert.deepEqual(outside.notes["/intent"], { "fhirr4:medicationRequestIntentNotMapped": "refill" });
});

test("MedicationRequest/medicationReference/reference that names no Medication of the document is reported", () => {
  const unresolved = convert(referringTo("Medication/m9"), { facts });
  const note = unresolved.notes["/medicationReference/reference"];
  assert.deepEqual(note, { "fhirr4:medicationReferenceUnresolved": "Medication/m9" });
});

test("MedicationRequest/medicationCodeableConcept/coding with no system or no code is reported, not carried", () => {
  const codings = [{ code: "617312" }, { system: RXNORM, code: "  " }, { system: RXNORM }];
  const coded = convert(change(source, CODING, codings), { facts });
  assert.equal(coded.version["cascade:rxNormCode"], undefined);
  assert.deepEqual(coded.notes["/medicationCodeableConcept/coding/0/code"], { "fhirr4:codingNotCarried": "617312" });
  assert.deepEqual(coded.notes["/medicationCodeableConcept/coding/1/code"], { "fhirr4:codingNotCarried": "  " });
  assert.deepEqual(coded.notes["/medicationCodeableConcept/coding/2/system"], { "fhirr4:codingNotCarried": RXNORM });
});

test("MedicationRequest/medicationCodeableConcept/coding/code of an NDC of no 11-digit code is reported", () => {
  const coded = convert(change(source, CODING, [{ system: NDC, code: "1234567890" }]), { facts });
  assert.equal(coded.version["cascade:ndcCode"], undefined);
  const note = coded.notes["/medicationCodeableConcept/coding/0/code"];
  assert.deepEqual(note, { "fhirr4:ndcNotNormalised": "1234567890" });
});

test("MedicationRequest/medicationCodeableConcept/coding/userSelected that marks no carried code is reported", () => {
  const snomed = { system: SNOMED, code: "329528005", userSelected: true };
  const coded = convert(change(source, CODING, [snomed, { system: RXNORM, code: "617312" }]), { facts });
  assert.equal(coded.version["cascade:userSelectedCode"], undefined);
  const note = coded.notes["/medicationCodeableConcept/coding/0/userSelected"];
  assert.deepEqual(note, { "fhirr4:userSelectedNotCarried": "true" });
});

const CODINGS = "/medicationCodeableConcept/coding";
const rx = (code, userSelected) => ({ system: RXNORM, code, userSelected });
const selected = convert(change(source, CODING, [rx("1", true), rx("2", true), rx("3", false)]), { facts }).notes;

test("MedicationRequest/medicationCodeableConcept/coding/userSelected of the first coding is not reported", () => {
  assert.equal(selected[`${CODINGS}/0/userSelected`], undefined);
});

test("MedicationRequest/medicationCodeableConcept/coding/userSelected after the first is reported, false too", () => {
  assert.deepEqual(selected[`${CODINGS}/1/userSelected`], { [USER_SELECTED_NOT_CARRIED]: "true" });
  assert.deepEqual(selected[`${CODINGS}/2/userSelected`], { [USER_SELECTED_NOT_CARRIED]: "false" });
});

test("MedicationRequest/medicationCodeableConcept/coding/userSelected on an NDC that is no code is reported", () => {
  const coded = convert(change(source, CODING, [{ system: NDC, code: "12345", userSelected: true }]), { facts });
  assert.equal(coded.version["cascade:userSelectedCode"], undefined);
  assert.deepEqual(coded.notes[`${CODINGS}/0/userSelected`], { [USER_SELECTED_NOT_CARRIED]: "true" });
});

test("Dosage/text of every dosage is its dosageText, and the version states no dosage text of its own", () => {
  const [first, second] = dosagesOf(convert(source, { facts }));
  const texts = source.dosageInstruction.map((dosage) => dosage.text);
  assert.deepEqual([first["cascade:dosageText"], second["cascade:dosageText"]].sort(), texts.map((text) => [text]).sort());
  assert.equal(version["cascade:dosageInstructionText"], undefined);
  assert.equal(Object.keys(notes).some((at) => at.endsWith("/text")), false);
});

test("Dosage/doseAndRate of two untyped entries that state the dose differently carries neither, and each is reported", () => {
  const doses = [source.dosageInstruction[0].doseAndRate[0], { doseQuantity: { value: 3, unit: "tablet" } }];
  const later = convert(firstDosageAlone(change(source, `${DOSAGE}.doseAndRate`, doses)), { facts });
  assert.equal(onlyDosage(later)["cascade:dosageDoseQuantity"], undefined);
  const { value, unit } = doses[0].doseQuantity;
  for (const [nth, held] of [`${value} ${unit}`, "3 tablet"].entries()) {
    assert.deepEqual(later.notes[`/dosageInstruction/0/doseAndRate/${nth}/doseQuantity`], { "fhirr4:doseAndRateNotCarried": held });
  }
});

test("A dose quantity holding only a system or only a comparator is reported, not carried", () => {
  for (const [held, quantity] of [[UCUM, { system: UCUM }], ["<", { comparator: "<" }]]) {
    const made = convert(firstDosageAlone(change(source, `${DOSAGE}.doseAndRate`, [{ doseQuantity: quantity }])), { facts });
    assert.deepEqual(made.notes["/dosageInstruction/0/doseAndRate/0/doseQuantity"], { "fhirr4:doseQuantityNotCarried": held });
    assert.equal(onlyDosage(made)["cascade:dosageDoseQuantity"], undefined);
  }
});

test("Dosage/doseAndRate/doseQuantity with a comparator is reported at the dose quantity, holding it", () => {
  const bounded = convert(change(source, `${DOSE}.comparator`, ">"), { facts });
  const note = bounded.notes["/dosageInstruction/0/doseAndRate/0/doseQuantity"];
  assert.equal(dosageOf(change(source, `${DOSE}.comparator`, ">"))["cascade:dosageDoseQuantity"], undefined);
  assert.deepEqual(note, { "fhirr4:doseQuantityNotCarried": ">" });
});

test("Dosage/doseAndRate/doseQuantity/code in a system other than UCUM's is reported as outside UCUM", () => {
  const other = convert(change(source, `${DOSE}.system`, "http://example.org/units"), { facts });
  const note = other.notes["/dosageInstruction/0/doseAndRate/0/doseQuantity/code"];
  assert.deepEqual(note, { "fhirr4:doseUnitCodeOutsideUcum": "{tbl}" });
});

test("Dosage/doseAndRate/doseQuantity/value that is no number is reported at the dose quantity, not carried", () => {
  const noNumber = convert(change(source, `${DOSE}.value`, "a few"), { facts });
  const note = noNumber.notes["/dosageInstruction/0/doseAndRate/0/doseQuantity"];
  assert.deepEqual(note, { "fhirr4:doseQuantityNotCarried": "a few" });
  assert.equal(dosageOf(change(source, `${DOSE}.value`, "a few"))["cascade:dosageDoseQuantity"], undefined);
});

test("Dosage/timing/repeat/frequency of 0 is reported, not carried", () => {
  const none = convert(change(source, `${DOSAGE}.timing.repeat.frequency`, 0), { facts });
  const note = none.notes["/dosageInstruction/0/timing/repeat/frequency"];
  assert.equal(dosageOf(change(source, `${DOSAGE}.timing.repeat.frequency`, 0))["cascade:dosageRepeatFrequency"], undefined);
  assert.deepEqual(note, { "fhirr4:medicationNumberNotCarried": "0" });
});

test("Dosage/timing/repeat/period beyond twenty digits is reported, not carried", () => {
  const huge = change(source, `${DOSAGE}.timing.repeat.period`, 1e25);
  assert.equal(dosageOf(huge)["cascade:dosageRepeatPeriod"], undefined);
  const note = convert(huge, { facts }).notes["/dosageInstruction/0/timing/repeat/period"];
  assert.deepEqual(note, { "fhirr4:medicationNumberNotCarried": "1e+25" });
});

test("Dosage/timing/repeat/periodUnit outside UCUM's seven of time is reported, not carried", () => {
  const fortnightly = change(source, `${DOSAGE}.timing.repeat.periodUnit`, "fortnight");
  const note = convert(fortnightly, { facts }).notes["/dosageInstruction/0/timing/repeat/periodUnit"];
  assert.deepEqual(note, { "fhirr4:dosageRepeatPeriodUnitNotCarried": "fortnight" });
  assert.equal(dosageOf(fortnightly)["cascade:dosageRepeatPeriodUnit"], undefined);
});

test("Dosage/timing/repeat/boundsPeriod/start that is no date is reported, not carried", () => {
  const impossible = change(source, `${DOSAGE}.timing.repeat.boundsPeriod.start`, "2026-02-30");
  const note = convert(impossible, { facts }).notes["/dosageInstruction/0/timing/repeat/boundsPeriod/start"];
  assert.deepEqual(note, { "fhirr4:dateNotCarried": "2026-02-30" });
  assert.equal(dosageOf(impossible)["cascade:dosageBoundsPeriodStart"], undefined);
});

test("MedicationRequest/authoredOn that is no date is reported, not carried", () => {
  const nonsense = convert(change(source, "authoredOn", "March 2nd"), { facts });
  assert.equal(nonsense.version["cascade:prescriptionWrittenDate"], undefined);
  assert.deepEqual(nonsense.notes["/authoredOn"], { "fhirr4:dateNotCarried": "March 2nd" });
});

test("MedicationRequest/dispenseRequest/validityPeriod/start that is no date is reported, not carried", () => {
  const impossible = convert(change(source, "dispenseRequest.validityPeriod.start", "2026-02-30"), { facts });
  assert.equal(requestOf(impossible)["cascade:dispenseRequestValidityPeriodStart"], undefined);
  assert.deepEqual(impossible.notes["/dispenseRequest/validityPeriod/start"], { [DATE_NOT_CARRIED]: "2026-02-30" });
});

const impossibleBoundsEnd = change(source, `${DOSAGE}.timing.repeat.boundsPeriod.end`, "2025-02-29");

test("Dosage/timing/repeat/boundsPeriod/end that is no date is reported", () => {
  const note = convert(impossibleBoundsEnd, { facts }).notes["/dosageInstruction/0/timing/repeat/boundsPeriod/end"];
  assert.deepEqual(note, { "fhirr4:dateNotCarried": "2025-02-29" });
});

test("MedicationRequest/dispenseRequest/validityPeriod/end that is no date is reported, not carried", () => {
  const impossible = convert(change(source, "dispenseRequest.validityPeriod.end", "2025-02-29"), { facts });
  assert.equal(requestOf(impossible)["cascade:dispenseRequestValidityPeriodEnd"], undefined);
  assert.deepEqual(impossible.notes["/dispenseRequest/validityPeriod/end"], { [DATE_NOT_CARRIED]: "2025-02-29" });
});

test("MedicationRequest/courseOfTherapyType/coding/code outside the three, or after the first, is reported", () => {
  const codings = ["acute", "seasonal", "short"].map((code) => ({ system: COURSE, code }));
  const later = convert(change(source, "courseOfTherapyType.coding", codings), { facts });
  const [second, third] = ["1", "2"].map((n) => later.notes[`/courseOfTherapyType/coding/${n}/code`]);
  assert.deepEqual(second, { "fhirr4:courseOfTherapyTypeNotMapped": "seasonal" });
  assert.deepEqual(third, { "fhirr4:courseOfTherapyTypeNotMapped": "short" });
});

test("A course-of-therapy coding with no code is reported at its system, not carried", () => {
  const uncoded = convert(change(source, "courseOfTherapyType.coding", [{ system: COURSE }]), { facts });
  assert.deepEqual(uncoded.notes["/courseOfTherapyType/coding/0/system"], { "fhirr4:courseOfTherapyTypeNotMapped": COURSE });
  assert.equal(uncoded.version["cascade:courseOfTherapyType"], undefined);
});

test("MedicationRequest/dispenseRequest/numberOfRepeatsAllowed that is no whole number is reported", () => {
  const negative = convert(change(source, "dispenseRequest.numberOfRepeatsAllowed", -1), { facts });
  assert.equal(requestOf(negative)["cascade:numberOfRepeatsAllowed"], undefined);
  const note = negative.notes["/dispenseRequest/numberOfRepeatsAllowed"];
  assert.deepEqual(note, { "fhirr4:medicationNumberNotCarried": "-1" });
});

test("MedicationRequest/dispenseRequest/expectedSupplyDuration with a comparator is carried, and reported", () => {
  const bounded = convert(change(source, `${DURATION}.comparator`, "<"), { facts });
  const note = bounded.notes["/dispenseRequest/expectedSupplyDuration/comparator"];
  assert.deepEqual(note, { "fhirr4:expectedSupplyDurationBound": "<" });
});

test("MedicationRequest/dispenseRequest/expectedSupplyDuration in a code that is no unit of time is reported", () => {
  const mass = convert(change(source, `${DURATION}.code`, "mg"), { facts });
  const note = mass.notes["/dispenseRequest/expectedSupplyDuration"];
  assert.equal(requestOf(mass)["cascade:expectedSupplyDuration"], undefined);
  assert.deepEqual(note, { "fhirr4:expectedSupplyDurationNotCarried": "mg" });
});

test("MedicationRequest/dispenseRequest/expectedSupplyDuration/comparator outside R4's four drops the duration", () => {
  const tilde = convert(change(source, `${DURATION}.comparator`, "~"), { facts });
  assert.equal(requestOf(tilde)["cascade:expectedSupplyDuration"], undefined);
  const whole = tilde.notes["/dispenseRequest/expectedSupplyDuration"];
  assert.deepEqual(whole, { "fhirr4:expectedSupplyDurationNotCarried": "~" });
  const comparator = tilde.notes["/dispenseRequest/expectedSupplyDuration/comparator"];
  assert.deepEqual(comparator, { "fhirr4:expectedSupplyDurationBound": "~" });
});

test("MedicationRequest/dispenseRequest/expectedSupplyDuration/value that is no number is reported", () => {
  const noNumber = change(source, `${DURATION}.value`, "some");
  assert.equal(durationOf(noNumber)["cascade:decimalValue"], undefined);
  const note = convert(noNumber, { facts }).notes["/dispenseRequest/expectedSupplyDuration"];
  assert.deepEqual(note, { "fhirr4:expectedSupplyDurationNotCarried": "some" });
});

test("MedicationRequest/dispenseRequest/expectedSupplyDuration with only a system is reported, holding it", () => {
  const systemOnly = convert(change(source, DURATION, { system: UCUM }), { facts });
  assert.equal(requestOf(systemOnly)["cascade:expectedSupplyDuration"], undefined);
  const note = systemOnly.notes["/dispenseRequest/expectedSupplyDuration"];
  assert.deepEqual(note, { "fhirr4:expectedSupplyDurationNotCarried": UCUM });
});

test("MedicationRequest/dispenseRequest/expectedSupplyDuration with no value is reported, holding its code", () => {
  const valueless = change(source, `${DURATION}.value`, undefined);
  assert.equal(requestOf(convert(valueless))["cascade:expectedSupplyDuration"], undefined);
  assert.deepEqual(convert(valueless, { facts }).notes[DURATION_NOTE], { [DURATION_NOT_CARRIED]: "d" });
});

test("MedicationRequest/dispenseRequest/expectedSupplyDuration with only a value is reported, holding nothing", () => {
  const valueOnly = convert(change(source, DURATION, { value: 30 }), { facts });
  assert.equal(requestOf(valueOnly)["cascade:expectedSupplyDuration"], undefined);
  assert.deepEqual(valueOnly.notes[DURATION_NOTE], { [DURATION_NOT_CARRIED]: undefined });
});

test("MedicationRequest/dispenseRequest/expectedSupplyDuration of a value and a unit is reported, holding it", () => {
  const packs = convert(change(source, DURATION, { value: 2, unit: "packs" }), { facts });
  const note = packs.notes["/dispenseRequest/expectedSupplyDuration"];
  assert.deepEqual(note, { "fhirr4:expectedSupplyDurationNotCarried": "packs" });
});

test("MedicationRequest/dispenseRequest/expectedSupplyDuration/value beyond twenty digits is reported", () => {
  const huge = convert(change(source, `${DURATION}.value`, 1e30), { facts });
  assert.equal(requestOf(huge)["cascade:expectedSupplyDuration"], undefined);
  assert.deepEqual(huge.notes[DURATION_NOTE], { [DURATION_NOT_CARRIED]: "1e+30" });
});

test("Dosage/doseAndRate/doseQuantity/value beyond twenty digits is reported at the dose quantity, not carried", () => {
  const huge = change(source, `${DOSE}.value`, 1e30);
  assert.equal(dosageOf(huge)["cascade:dosageDoseQuantity"], undefined);
  assert.deepEqual(convert(huge, { facts }).notes[DOSE_NOTE], { "fhirr4:doseQuantityNotCarried": "1e+30" });
});

test("Dosage/doseAndRate/doseQuantity with no value is reported at the dose quantity, holding its code", () => {
  const valueless = change(source, `${DOSE}.value`, undefined);
  assert.equal(dosageOf(valueless)["cascade:dosageDoseQuantity"], undefined);
  const note = convert(valueless, { facts }).notes["/dosageInstruction/0/doseAndRate/0/doseQuantity"];
  assert.deepEqual(note, { "fhirr4:doseQuantityNotCarried": "{tbl}" });
});

test("Dosage/doseAndRate/doseQuantity with no value or code is reported, holding its unit, else its system", () => {
  const place = "/dosageInstruction/0/doseAndRate/0/doseQuantity";
  const unitOnly = change(source, `${DOSAGE}.doseAndRate[0].doseQuantity`, { unit: "tablet", system: UCUM });
  assert.deepEqual(convert(unitOnly, { facts }).notes[place], { "fhirr4:doseQuantityNotCarried": "tablet" });
  const systemOnly = change(source, `${DOSAGE}.doseAndRate[0].doseQuantity`, { system: UCUM });
  assert.deepEqual(convert(systemOnly, { facts }).notes[place], { "fhirr4:doseQuantityNotCarried": UCUM });
});

test("Dosage/timing/repeat/period that is no number is reported, not carried", () => {
  const noNumber = change(source, `${DOSAGE}.timing.repeat.period`, "daily");
  assert.equal(dosageOf(noNumber)["cascade:dosageRepeatPeriod"], undefined);
  const note = convert(noNumber, { facts }).notes["/dosageInstruction/0/timing/repeat/period"];
  assert.deepEqual(note, { "fhirr4:medicationNumberNotCarried": "daily" });
});

test("MedicationRequest/medicationCodeableConcept/coding/code: every RxNorm and NDC code is carried", () => {
  const coded = convert(change(source, CODING, RXNORM_AND_NDC_CODINGS));
  assert.deepEqual(coded.version["cascade:rxNormCode"], [`${CODES}/rxnorm/617312`, `${CODES}/rxnorm/617314`]);
  assert.deepEqual(coded.version["cascade:ndcCode"], [`${CODES}/ndc11/00071015523`, `${CODES}/ndc11/00071015623`]);
});

test("MedicationRequest is a PrescribedOrReportedMedication record, the reported or the prescribed", () => {
  assert.deepEqual(record["rdf:type"], ["cascade:PrescribedOrReportedMedication"]);
});

test("MedicationRequest/intent of a reported request is carried as a prescribed one's is", () => {
  const reported = convert(change(source, "reportedBoolean", true));
  assert.deepEqual(reported.version["cascade:medicationRequestIntent"], ["order"]);
});

test("MedicationRequest/intent outside the eight, of a reported request, is not carried, and is reported", () => {
  const reported = change(source, "reportedBoolean", true);
  const directive = convert(change(reported, "intent", "directive"), { facts });
  assert.equal(directive.version["cascade:medicationRequestIntent"], undefined);
  assert.deepEqual(directive.notes["/intent"], { "fhirr4:medicationRequestIntentNotMapped": "directive" });
});

test("MedicationRequest/subject/reference to a Group names no patient, and is reported", () => {
  const toGroup = convert(change(source, "subject.reference", "Group/g1"), { facts });
  assert.equal(toGroup.version["cascade:patient"], undefined);
  assert.deepEqual(toGroup.notes["/subject/reference"], { "fhirr4:referenceNotToAPatient": "Group/g1" });
});

test("MedicationRequest contained in another resource is read at its place in it, as a request on its own is", () => {
  const holder = change(source, "contained", [{ ...source, id: "contained-request" }]);
  const contained = convert(holder, { at: "/contained/0", facts });
  assert.deepEqual(contained.version["cascade:drugName"], ["Atorvastatin 10 mg tablet"]);
  assert.deepEqual(requestOf(contained)["cascade:numberOfRepeatsAllowed"], ["5^^xsd:integer"]);
  assert.deepEqual(contained.record["cascade:sourceRecordId"], ["contained-request"]);
});

// What a dosage says beyond its text, dose and first timing: each member of FHIR's Dosage that tells two dosages apart.
// `alone` is a request with the one dosage MORNING and `members` laid over it; `quantity` is a dosage's quantity node.
const alone = (members) => convert(change(source, "dosageInstruction", [{ ...MORNING, ...members }]), { facts });
const quantity = (made, node, term) => made.node(node[term]);
const TABLET = (value) => ({ value, unit: "tablet" });
const DOSE_NOT_CARRIED = "fhirr4:doseQuantityNotCarried";
const VALUE_NOT_CARRIED = "fhirr4:dosageRepeatValueNotCarried";
const NUMBER_NOT_CARRIED = "fhirr4:medicationNumberNotCarried";
const GTS = "http://terminology.hl7.org/CodeSystem/v3-GTSAbbreviation";
const DOSE_RATE_TYPE = "http://terminology.hl7.org/CodeSystem/dose-rate-type";
const typed = (code) => ({ coding: [{ system: DOSE_RATE_TYPE, code }] });

test("Dosage/asNeededBoolean: 1 tablet daily and 1 tablet daily as needed are two dosages", () => {
  const made = convert(textless([MORNING, { ...MORNING, asNeededBoolean: true }]), { facts });
  assert.equal(made.version["cascade:structuredDosage"].length, 2);
  assert.deepEqual(dosagesOf(made).map((dosage) => dosage["cascade:dosageAsNeeded"]).sort(), [["true^^xsd:boolean"], undefined]);
  assert.equal(Object.values(made.notes).some((note) => "fhirr4:dosagesIdentical" in note), false);
});

test("Dosage/asNeededBoolean of false is carried as false, the dosage's own statement that it is not as needed", () => {
  assert.deepEqual(onlyDosage(alone({ asNeededBoolean: false }))["cascade:dosageAsNeeded"], ["false^^xsd:boolean"]);
});

test("Dosage/asNeededCodeableConcept is a reason, a SNOMED CT code IRI, a code in another system or its text, and no dosageAsNeeded", () => {
  const concept = {
    coding: [{ system: SNOMED, code: "22253000" }, { system: "http://example.org/reasons", code: "PAIN" }],
    text: "For pain",
  };
  const made = alone({ asNeededCodeableConcept: concept });
  const dosage = onlyDosage(made);
  assert.deepEqual(dosage["cascade:dosageAsNeededReasonCode"], ["http://snomed.info/id/22253000"]);
  assert.deepEqual(dosage["cascade:dosageAsNeededReasonCodeInOtherSystem"], ["PAIN^^http://example.org/reasons"]);
  assert.deepEqual(dosage["cascade:dosageAsNeededReasonText"], ["For pain"]);
  assert.equal(dosage["cascade:dosageAsNeeded"], undefined);
});

test("Dosage/asNeededCodeableConcept whose coding is not carried is still as needed: dosageAsNeeded is true, and the coding is reported", () => {
  const made = alone({ asNeededCodeableConcept: { coding: [{ code: "PAIN" }] } });
  assert.deepEqual(onlyDosage(made)["cascade:dosageAsNeeded"], ["true^^xsd:boolean"]);
  assert.deepEqual(made.notes["/dosageInstruction/0/asNeededCodeableConcept/coding/0/code"], { "fhirr4:codingNotCarried": "PAIN" });
});

test("Dosage/asNeededBoolean beside an asNeededCodeableConcept is reported, and never written beside the reason", () => {
  const made = alone({ asNeededBoolean: false, asNeededCodeableConcept: { text: "For pain" } });
  const dosage = onlyDosage(made);
  assert.deepEqual(dosage["cascade:dosageAsNeededReasonText"], ["For pain"]);
  assert.equal(dosage["cascade:dosageAsNeeded"], undefined);
  assert.deepEqual(made.notes["/dosageInstruction/0/asNeededBoolean"], { "fhirr4:dosageAsNeededBooleanBesideReason": "false" });
});

test("Dosage/doseAndRate/doseRange: 1 to 2 tablets and 1 tablet are two dosages; each bound is a quantity node", () => {
  const range = { doseAndRate: [{ doseRange: { low: TABLET(1), high: TABLET(2) } }] };
  const made = convert(textless([{ ...MORNING, ...range }, MORNING]), { facts });
  assert.equal(made.version["cascade:structuredDosage"].length, 2);
  const ranged = dosagesOf(made).find((dosage) => dosage["cascade:dosageDoseRangeLow"]);
  assert.deepEqual(quantity(made, ranged, "cascade:dosageDoseRangeLow")["cascade:decimalValue"], ["1^^xsd:decimal"]);
  assert.deepEqual(quantity(made, ranged, "cascade:dosageDoseRangeHigh")["cascade:decimalValue"], ["2^^xsd:decimal"]);
  assert.equal(ranged["cascade:dosageDoseQuantity"], undefined);
  assert.equal(quantity(made, ranged, "cascade:dosageDoseRangeLow")["rdf:type"], undefined);
});

test("Dosage/doseAndRate/doseRange with one bound carries that bound; a comparator or no number is reported at the bound", () => {
  const high = alone({ doseAndRate: [{ doseRange: { high: TABLET(2) } }] });
  assert.equal(onlyDosage(high)["cascade:dosageDoseRangeLow"], undefined);
  assert.equal(onlyDosage(high)["cascade:dosageDoseRangeHigh"].length, 1);
  const bad = alone({ doseAndRate: [{ doseRange: { low: { value: 1, comparator: ">" }, high: { unit: "tablet" } } }] });
  assert.equal(onlyDosage(bad)["cascade:dosageDoseRangeLow"], undefined);
  assert.equal(onlyDosage(bad)["cascade:dosageDoseRangeHigh"], undefined);
  assert.deepEqual(bad.notes["/dosageInstruction/0/doseAndRate/0/doseRange/low"], { [DOSE_NOT_CARRIED]: ">" });
  assert.deepEqual(bad.notes["/dosageInstruction/0/doseAndRate/0/doseRange/high"], { [DOSE_NOT_CARRIED]: "tablet" });
});

test("Dosage/doseAndRate/doseRange beside a doseQuantity is reported, never written beside it", () => {
  const made = alone({ doseAndRate: [{ doseQuantity: TABLET(1), doseRange: { low: TABLET(1), high: TABLET(2) } }] });
  const dosage = onlyDosage(made);
  assert.equal(dosage["cascade:dosageDoseQuantity"].length, 1);
  assert.equal(dosage["cascade:dosageDoseRangeLow"], undefined);
  assert.deepEqual(made.notes["/dosageInstruction/0/doseAndRate/0/doseRange"], { [DOSE_NOT_CARRIED]: "1" });
});

test("Dosage/sequence is dosageSequence: a taper's two dosages are told apart by it", () => {
  const step = (sequence) => ({ ...MORNING, sequence });
  const made = convert(textless([step(1), step(2)]), { facts });
  assert.equal(made.version["cascade:structuredDosage"].length, 2);
  assert.deepEqual(dosagesOf(made).map((dosage) => dosage["cascade:dosageSequence"][0]).sort(), ["1^^xsd:integer", "2^^xsd:integer"]);
  assert.deepEqual(onlyDosage(alone({ sequence: 0 }))["cascade:dosageSequence"], ["0^^xsd:integer"]);
  assert.deepEqual(onlyDosage(alone({ sequence: -3 }))["cascade:dosageSequence"], ["-3^^xsd:integer"]);
});

test("Dosage/sequence that is no integer is reported, not carried", () => {
  const made = alone({ sequence: 1.5 });
  assert.equal(onlyDosage(made)["cascade:dosageSequence"], undefined);
  assert.deepEqual(made.notes["/dosageInstruction/0/sequence"], { [NUMBER_NOT_CARRIED]: "1.5" });
});

test("Dosage/doseAndRate/rateQuantity is dosageRateQuantity, a node; a comparator is reported", () => {
  const made = alone({ doseAndRate: [{ doseQuantity: TABLET(1), rateQuantity: { value: 100, unit: "mL/h", system: UCUM, code: "mL/h" } }] });
  const rate = quantity(made, onlyDosage(made), "cascade:dosageRateQuantity");
  assert.deepEqual([rate["cascade:decimalValue"], rate["cascade:ucumUnit"], rate["cascade:unitText"]], [["100^^xsd:decimal"], ["mL/h"], ["mL/h"]]);
  const bounded = alone({ doseAndRate: [{ rateQuantity: { value: 100, comparator: "<" } }] });
  assert.equal(onlyDosage(bounded)["cascade:dosageRateQuantity"], undefined);
  assert.deepEqual(bounded.notes["/dosageInstruction/0/doseAndRate/0/rateQuantity"], { [DOSE_NOT_CARRIED]: "<" });
});

test("Dosage/doseAndRate/rateRatio is a numerator and a denominator node, each with its comparator where it has one", () => {
  const ratio = { numerator: { value: 500, unit: "mL", comparator: "<=" }, denominator: { value: 2, unit: "h" } };
  const made = alone({ doseAndRate: [{ rateRatio: ratio }] });
  const dosage = onlyDosage(made);
  assert.deepEqual(quantity(made, dosage, "cascade:dosageRateRatioNumerator")["cascade:decimalValue"], ["500^^xsd:decimal"]);
  assert.deepEqual(quantity(made, dosage, "cascade:dosageRateRatioNumerator")["cascade:quantityComparator"], ["<="]);
  assert.deepEqual(quantity(made, dosage, "cascade:dosageRateRatioDenominator")["cascade:unitText"], ["h"]);
});

test("Dosage/doseAndRate/rateRatio with one part carried is carried in neither, and each part is reported", () => {
  const made = alone({ doseAndRate: [{ rateRatio: { numerator: TABLET(1), denominator: { unit: "d" } } }] });
  const dosage = onlyDosage(made);
  assert.equal(dosage["cascade:dosageRateRatioNumerator"], undefined);
  assert.equal(dosage["cascade:dosageRateRatioDenominator"], undefined);
  assert.deepEqual(made.notes["/dosageInstruction/0/doseAndRate/0/rateRatio/numerator"], { [DOSE_NOT_CARRIED]: "1" });
  assert.deepEqual(made.notes["/dosageInstruction/0/doseAndRate/0/rateRatio/denominator"], { [DOSE_NOT_CARRIED]: "d" });
});

test("Dosage/doseAndRate/rateRatio beside a rateQuantity is reported, never written beside it", () => {
  const made = alone({ doseAndRate: [{ rateQuantity: TABLET(1), rateRatio: { numerator: TABLET(1), denominator: { value: 1, unit: "d" } } }] });
  const dosage = onlyDosage(made);
  assert.equal(dosage["cascade:dosageRateQuantity"].length, 1);
  assert.equal(dosage["cascade:dosageRateRatioNumerator"], undefined);
  assert.equal(made.notes["/dosageInstruction/0/doseAndRate/0/rateRatio"]?.[DOSE_NOT_CARRIED], "1");
});

test("Dosage/maxDosePerPeriod is a numerator and a denominator; maxDosePerAdministration a quantity with no comparator", () => {
  const made = alone({
    maxDosePerPeriod: { numerator: TABLET(8), denominator: { value: 1, unit: "day", system: UCUM, code: "d" } },
    maxDosePerAdministration: TABLET(2),
  });
  const dosage = onlyDosage(made);
  assert.deepEqual(quantity(made, dosage, "cascade:dosageMaxDosePerPeriodNumerator")["cascade:decimalValue"], ["8^^xsd:decimal"]);
  assert.deepEqual(quantity(made, dosage, "cascade:dosageMaxDosePerPeriodDenominator")["cascade:ucumUnit"], ["d"]);
  assert.deepEqual(quantity(made, dosage, "cascade:dosageMaxDosePerAdministration")["cascade:decimalValue"], ["2^^xsd:decimal"]);
  const bounded = alone({ maxDosePerAdministration: { value: 2, comparator: "<" } });
  assert.equal(onlyDosage(bounded)["cascade:dosageMaxDosePerAdministration"], undefined);
  assert.deepEqual(bounded.notes["/dosageInstruction/0/maxDosePerAdministration"], { [DOSE_NOT_CARRIED]: "<" });
});

test("Dosage/maxDosePerPeriod with a part that is no number is carried in neither part, and each is reported", () => {
  const made = alone({ maxDosePerPeriod: { numerator: TABLET(8), denominator: { value: "many", unit: "day" } } });
  assert.equal(onlyDosage(made)["cascade:dosageMaxDosePerPeriodNumerator"], undefined);
  assert.deepEqual(made.notes["/dosageInstruction/0/maxDosePerPeriod/numerator"], { [DOSE_NOT_CARRIED]: "8" });
  assert.deepEqual(made.notes["/dosageInstruction/0/maxDosePerPeriod/denominator"], { [DOSE_NOT_CARRIED]: "many" });
});

test("Dosage/doseAndRate/type: the ordered one is carried, as is the one with no type; each other is reported", () => {
  const calculated = { type: typed("calculated"), doseQuantity: TABLET(9) };
  const ordered = { type: typed("ordered"), doseQuantity: TABLET(1) };
  const made = alone({ doseAndRate: [calculated, ordered, { doseQuantity: TABLET(2) }] });
  const dose = quantity(made, onlyDosage(made), "cascade:dosageDoseQuantity");
  assert.deepEqual(dose["cascade:decimalValue"], ["1^^xsd:decimal"]);
  assert.deepEqual(onlyDosage(made)["cascade:dosageDoseRateTypeCodeInOtherSystem"], [`ordered^^${DOSE_RATE_TYPE}`]);
  assert.deepEqual(made.notes["/dosageInstruction/0/doseAndRate/0"], { "fhirr4:doseAndRateNotCarried": "calculated" });
  assert.deepEqual(made.notes["/dosageInstruction/0/doseAndRate/2/doseQuantity"], { "fhirr4:doseAndRateNotCarried": "2 tablet" });
  assert.equal(made.notes["/dosageInstruction/0/doseAndRate/1"], undefined);
  const only = alone({ doseAndRate: [calculated] });
  assert.equal(onlyDosage(only)["cascade:dosageDoseQuantity"], undefined);
  assert.deepEqual(only.notes["/dosageInstruction/0/doseAndRate/0"], { "fhirr4:doseAndRateNotCarried": "calculated" });
});

test("Dosage/timing/code decides the property: SNOMED CT is dosageTimingCode, any other system InOtherSystem", () => {
  const codings = [{ system: GTS, code: "BID" }, { system: SNOMED, code: "225760004" }];
  const dosage = onlyDosage(alone({ timing: { code: { coding: codings } } }));
  assert.deepEqual(dosage["cascade:dosageTimingCode"], ["http://snomed.info/id/225760004"]);
  assert.deepEqual(dosage["cascade:dosageTimingCodeInOtherSystem"], [`BID^^${GTS}`]);
  assert.equal(dosage["cascade:dosageRepeatFrequency"], undefined);
});

test("Dosage/timing/code with BID and with TID are two dosages", () => {
  const timed = (code) => ({ timing: { code: { coding: [{ system: GTS, code }] } } });
  const made = convert(textless([timed("BID"), timed("TID")].map((members) => ({ ...MORNING, ...members }))), { facts });
  assert.equal(made.version["cascade:structuredDosage"].length, 2);
});

test("Dosage/timing/repeat/frequencyMax and periodMax are dosageRepeatFrequencyMax and dosageRepeatPeriodMax", () => {
  const repeat = { frequency: 1, frequencyMax: 2, period: 4, periodMax: 6, periodUnit: "h" };
  const dosage = onlyDosage(alone({ timing: { repeat } }));
  assert.deepEqual(dosage["cascade:dosageRepeatFrequencyMax"], ["2^^xsd:integer"]);
  assert.deepEqual(dosage["cascade:dosageRepeatPeriodMax"], ["6^^xsd:decimal"]);
});

test("Dosage/timing/repeat/periodMax with no period carried is reported, and a frequencyMax of 0 too", () => {
  const made = alone({ timing: { repeat: { periodMax: 6, frequencyMax: 0, periodUnit: "h" } } });
  const dosage = onlyDosage(made);
  assert.equal(dosage["cascade:dosageRepeatPeriodMax"], undefined);
  assert.equal(dosage["cascade:dosageRepeatFrequencyMax"], undefined);
  assert.deepEqual(made.notes["/dosageInstruction/0/timing/repeat/periodMax"], { [NUMBER_NOT_CARRIED]: "6" });
  assert.deepEqual(made.notes["/dosageInstruction/0/timing/repeat/frequencyMax"], { [NUMBER_NOT_CARRIED]: "0" });
});

test("Dosage/timing/repeat/when, dayOfWeek and count are dosageWhen, dosageDayOfWeek and dosageCount", () => {
  const repeat = { when: ["MORN", "PCM"], dayOfWeek: ["mon", "fri"], count: 30 };
  const dosage = onlyDosage(alone({ timing: { repeat } }));
  assert.deepEqual(dosage["cascade:dosageWhen"], ["MORN", "PCM"]);
  assert.deepEqual(dosage["cascade:dosageDayOfWeek"], ["fri", "mon"]);
  assert.deepEqual(dosage["cascade:dosageCount"], ["30^^xsd:integer"]);
});

test("Dosage/timing/repeat/when or dayOfWeek outside FHIR's codes, and a count of 0, are reported", () => {
  const made = alone({ timing: { repeat: { when: ["MORN", "BREAKFAST"], dayOfWeek: ["monday"], count: 0 } } });
  const dosage = onlyDosage(made);
  assert.deepEqual(dosage["cascade:dosageWhen"], ["MORN"]);
  assert.equal(dosage["cascade:dosageDayOfWeek"], undefined);
  assert.equal(dosage["cascade:dosageCount"], undefined);
  assert.deepEqual(made.notes["/dosageInstruction/0/timing/repeat/when/1"], { [VALUE_NOT_CARRIED]: "BREAKFAST" });
  assert.deepEqual(made.notes["/dosageInstruction/0/timing/repeat/dayOfWeek/0"], { [VALUE_NOT_CARRIED]: "monday" });
  assert.deepEqual(made.notes["/dosageInstruction/0/timing/repeat/count"], { [NUMBER_NOT_CARRIED]: "0" });
});

test("Dosage/timing/repeat/timeOfDay is dosageTimeOfDay, an xsd:time; one with a zone, a leap second or in no FHIR time form is reported", () => {
  const dosage = onlyDosage(alone({ timing: { repeat: { timeOfDay: ["08:00:00", "20:30:15.5"] } } }));
  assert.deepEqual(dosage["cascade:dosageTimeOfDay"], ["08:00:00^^xsd:time", "20:30:15.5^^xsd:time"]);
  const made = alone({ timing: { repeat: { timeOfDay: ["08:00:00Z", "23:59:60", "8:00"] } } });
  assert.equal(onlyDosage(made)["cascade:dosageTimeOfDay"], undefined);
  for (const [place, held] of [[0, "08:00:00Z"], [1, "23:59:60"], [2, "8:00"]]) {
    assert.deepEqual(made.notes[`/dosageInstruction/0/timing/repeat/timeOfDay/${place}`], { "fhirr4:dateNotCarried": held });
  }
});

test("Dosage/timing/repeat/timeOfDay beside a when is reported, never written beside it (FHIR's tim-10)", () => {
  const made = alone({ timing: { repeat: { when: ["MORN"], timeOfDay: ["08:00:00"] } } });
  assert.equal(onlyDosage(made)["cascade:dosageTimeOfDay"], undefined);
  assert.deepEqual(made.notes["/dosageInstruction/0/timing/repeat/timeOfDay/0"], { [VALUE_NOT_CARRIED]: "08:00:00" });
});

test("Dosage/timing/repeat/duration and durationUnit are dosageDuration and dosageDurationUnit, both or neither", () => {
  const dosage = onlyDosage(alone({ timing: { repeat: { duration: 0.5, durationUnit: "h" } } }));
  assert.deepEqual([dosage["cascade:dosageDuration"], dosage["cascade:dosageDurationUnit"]], [["0.5^^xsd:decimal"], ["h"]]);
  const unitless = alone({ timing: { repeat: { duration: 1 } } });
  assert.equal(onlyDosage(unitless)["cascade:dosageDuration"], undefined);
  assert.deepEqual(unitless.notes["/dosageInstruction/0/timing/repeat/duration"], { [NUMBER_NOT_CARRIED]: "1" });
  const odd = alone({ timing: { repeat: { duration: 1, durationUnit: "fortnight" } } });
  assert.equal(onlyDosage(odd)["cascade:dosageDuration"], undefined);
  assert.deepEqual(odd.notes["/dosageInstruction/0/timing/repeat/durationUnit"], { "fhirr4:dosageRepeatPeriodUnitNotCarried": "fortnight" });
  const negative = alone({ timing: { repeat: { duration: -1, durationUnit: "h" } } });
  assert.equal(onlyDosage(negative)["cascade:dosageDurationUnit"], undefined);
  assert.deepEqual(negative.notes["/dosageInstruction/0/timing/repeat/duration"], { [NUMBER_NOT_CARRIED]: "-1" });
});

// The members of FHIR's Dosage that tell two dosages apart. `toldApart` converts a request of two dosages that differ in
// the members given alone: they are two nodes and no merge is reported; the same dosage twice is one node, and the merge
// is reported at the second.
const repeating = (repeat, timing = {}) => ({ timing: { ...timing, repeat: { ...MORNING.timing.repeat, ...repeat } } });
function toldApart(one, other) {
  const apart = convert(textless([{ ...MORNING, ...one }, { ...MORNING, ...other }]), { facts });
  assert.equal(apart.version["cascade:structuredDosage"].length, 2);
  assert.equal(Object.values(apart.notes).some((note) => "fhirr4:dosagesIdentical" in note), false);
  const twice = convert(textless([{ ...MORNING, ...one }, { ...MORNING, ...one }]), { facts });
  assert.equal(twice.version["cascade:structuredDosage"].length, 1);
  assert.deepEqual(twice.notes["/dosageInstruction/1"], { "fhirr4:dosagesIdentical": undefined });
}
const OTHER_SYSTEM = "http://example.org/codes";
const ABSENT_REASON = "http://terminology.hl7.org/CodeSystem/data-absent-reason";
const CODING_NOT_CARRIED = "fhirr4:codingNotCarried";
const ABSENT_REASON_NOT_CARRIED = "fhirr4:absentReasonNotCarried";
const MONTHS = (value) => ({ value, unit: "months", system: UCUM, code: "mo" });

test("Dosage/site is dosageSiteText and a code for each of its codings: the same dosage to the left arm and to the right arm is two", () => {
  const site = { text: "left arm", coding: [{ system: SNOMED, code: "26643006" }, { system: OTHER_SYSTEM, code: "LA" }] };
  const dosage = onlyDosage(alone({ site }));
  assert.deepEqual(dosage["cascade:dosageSiteText"], ["left arm"]);
  assert.deepEqual(dosage["cascade:dosageSiteCode"], ["http://snomed.info/id/26643006"]);
  assert.deepEqual(dosage["cascade:dosageSiteCodeInOtherSystem"], [`LA^^${OTHER_SYSTEM}`]);
  toldApart({ site: { text: "left arm" } }, { site: { text: "right arm" } });
  toldApart({ site: { text: "left arm" } }, {});
});

test("Dosage/method is dosageMethodText and a code for each of its codings: the same dosage by slow push and by deep push is two", () => {
  const method = { text: "slow push", coding: [{ system: SNOMED, code: "419652001" }, { system: OTHER_SYSTEM, code: "SP" }] };
  const dosage = onlyDosage(alone({ method }));
  assert.deepEqual(dosage["cascade:dosageMethodText"], ["slow push"]);
  assert.deepEqual(dosage["cascade:dosageMethodCode"], ["http://snomed.info/id/419652001"]);
  assert.deepEqual(dosage["cascade:dosageMethodCodeInOtherSystem"], [`SP^^${OTHER_SYSTEM}`]);
  toldApart({ method: { text: "slow push" } }, { method: { text: "deep push" } });
});

test("Dosage/site, method and additionalInstruction: a blank code, a code with no system and an absence coding are reported, not carried", () => {
  const codings = [{ system: SNOMED, code: " " }, { code: "LA" }, { system: ABSENT_REASON, code: "unknown" }];
  for (const name of ["site", "method"]) {
    const made = alone({ [name]: { coding: codings } });
    for (const term of ["Code", "CodeInOtherSystem"]) assert.equal(onlyDosage(made)[`cascade:dosage${name === "site" ? "Site" : "Method"}${term}`], undefined);
    assert.deepEqual(made.notes[`/dosageInstruction/0/${name}/coding/0/code`], { [CODING_NOT_CARRIED]: " " });
    assert.deepEqual(made.notes[`/dosageInstruction/0/${name}/coding/1/code`], { [CODING_NOT_CARRIED]: "LA" });
    assert.deepEqual(made.notes[`/dosageInstruction/0/${name}/coding/2/code`], { [ABSENT_REASON_NOT_CARRIED]: "unknown" });
  }
  const made = alone({ additionalInstruction: [{ coding: codings }] });
  assert.equal(onlyDosage(made)["cascade:dosageAdditionalInstructionCode"], undefined);
  assert.deepEqual(made.notes["/dosageInstruction/0/additionalInstruction/0/coding/2/code"], { [ABSENT_REASON_NOT_CARRIED]: "unknown" });
});

test("Dosage/route, timing code and asNeededCodeableConcept: a coding in the absent-reason system is reported, never carried", () => {
  const absent = { coding: [{ system: ABSENT_REASON, code: "unknown" }] };
  const made = alone({ route: absent, timing: { code: absent }, asNeededCodeableConcept: absent });
  const dosage = onlyDosage(made);
  for (const term of ["dosageRouteCodeInOtherSystem", "dosageRouteCode", "dosageTimingCodeInOtherSystem", "dosageTimingCode", "dosageAsNeededReasonCodeInOtherSystem", "dosageAsNeededReasonCode"]) assert.equal(dosage[`cascade:${term}`], undefined, term);
  for (const place of ["route", "timing/code", "asNeededCodeableConcept"]) assert.deepEqual(made.notes[`/dosageInstruction/0/${place}/coding/0/code`], { [ABSENT_REASON_NOT_CARRIED]: "unknown" }, place);
});

test("Dosage/site with text and no coding, or a coding and no text, carries what it has; an empty text is none", () => {
  assert.equal(onlyDosage(alone({ site: { coding: [{ system: SNOMED, code: "26643006" }] } }))["cascade:dosageSiteText"], undefined);
  assert.equal(onlyDosage(alone({ site: { text: "" } }))["cascade:dosageSiteText"], undefined);
});

test("Dosage/additionalInstruction is a text and a code for each of its concepts, not paired; with food and none are two dosages", () => {
  const additionalInstruction = [
    { text: "with food", coding: [{ system: SNOMED, code: "311504000" }, { system: OTHER_SYSTEM, code: "WF" }] },
    { text: "avoid alcohol" },
  ];
  const dosage = onlyDosage(alone({ additionalInstruction }));
  assert.deepEqual(dosage["cascade:dosageAdditionalInstructionText"], ["avoid alcohol", "with food"]);
  assert.deepEqual(dosage["cascade:dosageAdditionalInstructionCode"], ["http://snomed.info/id/311504000"]);
  assert.deepEqual(dosage["cascade:dosageAdditionalInstructionCodeInOtherSystem"], [`WF^^${OTHER_SYSTEM}`]);
  toldApart({ additionalInstruction: [{ text: "with food" }] }, {});
  toldApart({ additionalInstruction: [{ text: "with food" }] }, { additionalInstruction: [{ text: "with water" }] });
});

test("Dosage/patientInstruction is dosagePatientInstructionText: the same dosage with and without it is two", () => {
  assert.deepEqual(onlyDosage(alone({ patientInstruction: "Take it with food." }))["cascade:dosagePatientInstructionText"], ["Take it with food."]);
  assert.equal(onlyDosage(alone({ patientInstruction: "" }))["cascade:dosagePatientInstructionText"], undefined);
  toldApart({ patientInstruction: "Take it with food." }, {});
});

test("Dosage/maxDosePerLifetime is a quantity node of the dosage; one with a comparator is reported; 100 and 200 tablets are two dosages", () => {
  const dosage = alone({ maxDosePerLifetime: { value: 360, unit: "tablet", system: UCUM, code: "{tbl}" } });
  const lifetime = quantity(dosage, onlyDosage(dosage), "cascade:dosageMaxDosePerLifetime");
  assert.deepEqual([lifetime["cascade:decimalValue"], lifetime["cascade:ucumUnit"], lifetime["cascade:unitText"]], [["360^^xsd:decimal"], ["{tbl}"], ["tablet"]]);
  const bounded = alone({ maxDosePerLifetime: { value: 360, comparator: "<" } });
  assert.equal(onlyDosage(bounded)["cascade:dosageMaxDosePerLifetime"], undefined);
  assert.deepEqual(bounded.notes["/dosageInstruction/0/maxDosePerLifetime"], { [DOSE_NOT_CARRIED]: "<" });
  const words = alone({ maxDosePerLifetime: { value: "many", unit: "tablet" } });
  assert.deepEqual(words.notes["/dosageInstruction/0/maxDosePerLifetime"], { [DOSE_NOT_CARRIED]: "many" });
  toldApart({ maxDosePerLifetime: TABLET(100) }, { maxDosePerLifetime: TABLET(200) });
});

test("Dosage/timing/repeat/countMax is dosageCountMax, with a count; one with none, or of 0, is reported; 3 and 4 are two dosages", () => {
  assert.deepEqual(onlyDosage(alone(repeating({ count: 2, countMax: 4 })))["cascade:dosageCountMax"], ["4^^xsd:integer"]);
  const lone = alone(repeating({ countMax: 4 }));
  assert.equal(onlyDosage(lone)["cascade:dosageCountMax"], undefined);
  assert.deepEqual(lone.notes["/dosageInstruction/0/timing/repeat/countMax"], { [NUMBER_NOT_CARRIED]: "4" });
  const zero = alone(repeating({ count: 2, countMax: 0 }));
  assert.deepEqual(zero.notes["/dosageInstruction/0/timing/repeat/countMax"], { [NUMBER_NOT_CARRIED]: "0" });
  toldApart(repeating({ count: 2, countMax: 3 }), repeating({ count: 2, countMax: 4 }));
});

test("Dosage/timing/repeat/durationMax is dosageDurationMax, with a duration; one with none, or negative, is reported; 1 and 2 hours are two dosages", () => {
  const set = (duration, durationMax) => repeating({ duration, durationUnit: "h", durationMax });
  assert.deepEqual(onlyDosage(alone(set(1, 2.5)))["cascade:dosageDurationMax"], ["2.5^^xsd:decimal"]);
  const lone = alone(repeating({ durationMax: 2 }));
  assert.equal(onlyDosage(lone)["cascade:dosageDurationMax"], undefined);
  assert.deepEqual(lone.notes["/dosageInstruction/0/timing/repeat/durationMax"], { [NUMBER_NOT_CARRIED]: "2" });
  const negative = alone(set(1, -2));
  assert.equal(onlyDosage(negative)["cascade:dosageDurationMax"], undefined);
  assert.deepEqual(negative.notes["/dosageInstruction/0/timing/repeat/durationMax"], { [NUMBER_NOT_CARRIED]: "-2" });
  toldApart(set(1, 2), set(1, 3));
});

test("Dosage/timing/repeat/offset is dosageOffset in minutes, with a when that is not C, CM, CD or CV (FHIR's tim-9)", () => {
  const at = (offset, when) => alone(repeating({ offset, ...(when && { when }) }));
  assert.deepEqual(onlyDosage(at(15, ["HS"]))["cascade:dosageOffset"], ["15^^xsd:integer"]);
  assert.deepEqual(onlyDosage(at(0, ["AC"]))["cascade:dosageOffset"], ["0^^xsd:integer"]);
  assert.deepEqual(onlyDosage(at(2147483647, ["PC"]))["cascade:dosageOffset"], ["2147483647^^xsd:integer"]);
  for (const [offset, when] of [[15, undefined], [15, ["C"]], [15, ["CM"]], [15, ["MORN", "CV"]], [15, ["BREAKFAST"]], [2147483648, ["HS"]], [-1, ["HS"]], [1.5, ["HS"]]]) {
    const made = at(offset, when);
    assert.equal(onlyDosage(made)["cascade:dosageOffset"], undefined, `${offset} ${when}`);
    assert.deepEqual(made.notes["/dosageInstruction/0/timing/repeat/offset"], { [NUMBER_NOT_CARRIED]: String(offset) });
  }
  toldApart(repeating({ offset: 15, when: ["HS"] }), repeating({ offset: 30, when: ["HS"] }));
});

test("Dosage/timing/event is a dosageEvent for each, typed by its precision: the same dosage on two days is two", () => {
  const events = ["2026-11-20", "2026-11-21T08:00:00Z", "2026-12", "2027"];
  const dosage = onlyDosage(alone({ timing: { ...MORNING.timing, event: events } }));
  assert.deepEqual(dosage["cascade:dosageEvent"], ["2026-11-20^^xsd:date", "2026-11-21T08:00:00Z^^xsd:dateTime", "2026-12^^xsd:gYearMonth", "2027^^xsd:gYear"]);
  assert.equal(dosage["cascade:paddedDateTime"], undefined);
  toldApart({ timing: { ...MORNING.timing, event: ["2026-11-20"] } }, { timing: { ...MORNING.timing, event: ["2026-11-21"] } });
  toldApart({ timing: { ...MORNING.timing, event: ["2026-11-20"] } }, {});
});

test("Dosage/timing/event written to the minute keeps what was written on its padded node; beside another event it is reported, not carried", () => {
  const one = onlyDosage(alone({ timing: { event: ["2026-11-20T21:00Z"] } }));
  assert.deepEqual(one["cascade:dosageEvent"], ["2026-11-20T21:00:00Z^^xsd:dateTime"]);
  const made = alone({ timing: { event: ["2026-11-20T21:00Z"] } });
  const padded = made.node(onlyDosage(made)["cascade:paddedDateTime"]);
  assert.deepEqual(padded["cascade:paddedDateTimeProperty"], ["cascade:dosageEvent"]);
  assert.deepEqual(padded["cascade:timeAsWritten"], ["2026-11-20T21:00Z"]);
  const two = alone({ timing: { event: ["2026-11-20T21:00Z", "2026-11-21T21:00:00Z"] } });
  assert.deepEqual(onlyDosage(two)["cascade:dosageEvent"], ["2026-11-21T21:00:00Z^^xsd:dateTime"]);
  assert.equal(onlyDosage(two)["cascade:paddedDateTime"], undefined);
  assert.deepEqual(two.notes["/dosageInstruction/0/timing/event/0"], { [DATE_NOT_CARRIED]: "2026-11-20T21:00Z" });
});

test("Dosage/timing/event that is no date is reported, not carried", () => {
  const made = alone({ timing: { event: ["2026-13-45", "tonight"] } });
  assert.equal(onlyDosage(made)["cascade:dosageEvent"], undefined);
  assert.deepEqual(made.notes["/dosageInstruction/0/timing/event/0"], { [DATE_NOT_CARRIED]: "2026-13-45" });
  assert.deepEqual(made.notes["/dosageInstruction/0/timing/event/1"], { [DATE_NOT_CARRIED]: "tonight" });
});

test("Dosage/timing/repeat/boundsDuration is a quantity node of the dosage in UCUM's units of time: 6 months and 12 months are two dosages", () => {
  const bounds = (boundsDuration) => alone(repeating({ boundsDuration }));
  const node = (made) => quantity(made, onlyDosage(made), "cascade:dosageBoundsDuration");
  const six = node(bounds(MONTHS(6)));
  assert.deepEqual([six["cascade:decimalValue"], six["cascade:ucumUnit"], six["cascade:unitText"]], [["6^^xsd:decimal"], ["mo"], ["months"]]);
  assert.deepEqual(node(bounds({ value: 90, system: UCUM, code: "ms" }))["cascade:ucumUnit"], ["ms"]);
  assert.deepEqual(node(bounds({ value: 2, comparator: "<", system: UCUM, code: "wk" }))["cascade:quantityComparator"], ["<"]);
  for (const odd of [{ value: 6, unit: "months" }, { value: 6, system: UCUM, code: "mg" }, { value: 6, code: "mo" }, { system: UCUM, code: "mo" }, { value: 6, comparator: "~", system: UCUM, code: "mo" }, { value: "six", system: UCUM, code: "mo" }]) {
    const made = bounds(odd);
    assert.equal(onlyDosage(made)["cascade:dosageBoundsDuration"], undefined, JSON.stringify(odd));
    assert.equal(Object.keys(made.notes["/dosageInstruction/0/timing/repeat/boundsDuration"]).join(), DOSE_NOT_CARRIED);
  }
  toldApart(repeating({ boundsDuration: MONTHS(6) }), repeating({ boundsDuration: MONTHS(12) }));
});

test("Dosage/timing/repeat/boundsRange is a low and a high node of the dosage in UCUM's units of time, with no comparator", () => {
  const bounds = (boundsRange) => alone(repeating({ boundsRange }));
  const made = bounds({ low: MONTHS(3), high: MONTHS(6) });
  const dosage = onlyDosage(made);
  assert.deepEqual(quantity(made, dosage, "cascade:dosageBoundsRangeLow")["cascade:decimalValue"], ["3^^xsd:decimal"]);
  assert.deepEqual(quantity(made, dosage, "cascade:dosageBoundsRangeHigh")["cascade:ucumUnit"], ["mo"]);
  const high = bounds({ high: MONTHS(6) });
  assert.equal(onlyDosage(high)["cascade:dosageBoundsRangeLow"], undefined);
  assert.equal(onlyDosage(high)["cascade:dosageBoundsRangeHigh"].length, 1);
  const bad = bounds({ low: { value: 3, comparator: ">", system: UCUM, code: "mo" }, high: TABLET(6) });
  assert.equal(onlyDosage(bad)["cascade:dosageBoundsRangeLow"], undefined);
  assert.equal(onlyDosage(bad)["cascade:dosageBoundsRangeHigh"], undefined);
  assert.deepEqual(bad.notes["/dosageInstruction/0/timing/repeat/boundsRange/low"], { [DOSE_NOT_CARRIED]: ">" });
  assert.deepEqual(bad.notes["/dosageInstruction/0/timing/repeat/boundsRange/high"], { [DOSE_NOT_CARRIED]: "6" });
  toldApart(repeating({ boundsRange: { low: MONTHS(3) } }), repeating({ boundsRange: { low: MONTHS(4) } }));
});

test("Dosage/timing/repeat bounds of a form that is refused or empty is not the form carried: a valid range beside it is", () => {
  for (const odd of [{ value: 2, system: UCUM, code: "mg" }, {}]) {
    const made = alone(repeating({ boundsDuration: odd, boundsRange: { low: MONTHS(3) } }));
    assert.equal(onlyDosage(made)["cascade:dosageBoundsRangeLow"].length, 1, JSON.stringify(odd));
    assert.equal(made.notes["/dosageInstruction/0/timing/repeat/boundsRange"], undefined, JSON.stringify(odd));
  }
  const refused = alone(repeating({ boundsDuration: { value: 2, system: UCUM, code: "mg" }, boundsRange: { low: MONTHS(3) } }));
  assert.deepEqual(Object.keys(refused.notes["/dosageInstruction/0/timing/repeat/boundsDuration"]), [DOSE_NOT_CARRIED]);
});

test("Dosage/timing/repeat bounds of more than one form carry the first, a period, a duration, then a range, and report each other", () => {
  const bounded = alone(repeating({ boundsPeriod: { start: "2026-03-01" }, boundsDuration: MONTHS(6), boundsRange: { low: MONTHS(3) } }));
  const dosage = onlyDosage(bounded);
  assert.deepEqual(dosage["cascade:dosageBoundsPeriodStart"], ["2026-03-01^^xsd:date"]);
  assert.equal(dosage["cascade:dosageBoundsDuration"], undefined);
  assert.equal(dosage["cascade:dosageBoundsRangeLow"], undefined);
  assert.deepEqual(bounded.notes["/dosageInstruction/0/timing/repeat/boundsDuration"], { [VALUE_NOT_CARRIED]: "6" });
  assert.deepEqual(bounded.notes["/dosageInstruction/0/timing/repeat/boundsRange"], { [VALUE_NOT_CARRIED]: "3" });
  const ranged = alone(repeating({ boundsDuration: MONTHS(6), boundsRange: { low: MONTHS(3) } }));
  assert.equal(onlyDosage(ranged)["cascade:dosageBoundsRangeLow"], undefined);
  assert.equal(onlyDosage(ranged)["cascade:dosageBoundsDuration"].length, 1);
});

test("Dosage/doseAndRate/rateRange is a low and a high node of the dosage with no comparator, and a rate is one of its three forms", () => {
  const per_hour = (value) => ({ value, unit: "mL/h", system: UCUM, code: "mL/h" });
  const made = alone({ doseAndRate: [{ rateRange: { low: per_hour(100), high: per_hour(200) } }] });
  const dosage = onlyDosage(made);
  assert.deepEqual(quantity(made, dosage, "cascade:dosageRateRangeLow")["cascade:decimalValue"], ["100^^xsd:decimal"]);
  assert.deepEqual(quantity(made, dosage, "cascade:dosageRateRangeHigh")["cascade:ucumUnit"], ["mL/h"]);
  const bad = alone({ doseAndRate: [{ rateRange: { low: { value: 100, comparator: "<" }, high: per_hour(200) } }] });
  assert.equal(onlyDosage(bad)["cascade:dosageRateRangeLow"], undefined);
  assert.equal(onlyDosage(bad)["cascade:dosageRateRangeHigh"].length, 1);
  assert.deepEqual(bad.notes["/dosageInstruction/0/doseAndRate/0/rateRange/low"], { [DOSE_NOT_CARRIED]: "<" });
  const beside = alone({ doseAndRate: [{ rateQuantity: per_hour(50), rateRange: { low: per_hour(100) } }] });
  assert.equal(onlyDosage(beside)["cascade:dosageRateRangeLow"], undefined);
  assert.equal(onlyDosage(beside)["cascade:dosageRateQuantity"].length, 1);
  assert.deepEqual(beside.notes["/dosageInstruction/0/doseAndRate/0/rateRange"], { [DOSE_NOT_CARRIED]: "100" });
  toldApart({ doseAndRate: [{ rateRange: { low: per_hour(100) } }] }, { doseAndRate: [{ rateRange: { low: per_hour(150) } }] });
});

test("Dosage/timing/code/text is dosageTimingCodeText, with or without a coding: the same dosage called twice a day and as breakfast is two", () => {
  const dosage = onlyDosage(alone({ timing: { code: { text: "twice a day", coding: [{ system: GTS, code: "BID" }] } } }));
  assert.deepEqual(dosage["cascade:dosageTimingCodeText"], ["twice a day"]);
  assert.deepEqual(dosage["cascade:dosageTimingCodeInOtherSystem"], [`BID^^${GTS}`]);
  assert.deepEqual(onlyDosage(alone({ timing: { code: { text: "twice a day" } } }))["cascade:dosageTimingCodeText"], ["twice a day"]);
  assert.equal(onlyDosage(alone({ timing: { code: { text: "" } } }))["cascade:dosageTimingCodeText"], undefined);
  toldApart({ timing: { code: { text: "twice a day" } } }, { timing: { code: { text: "with breakfast" } } });
});

test("Dosage/doseAndRate/type is the kind's code: ordered is kept as a code of its system, a SNOMED CT code as an IRI, none where there is no type", () => {
  const ordered = onlyDosage(alone({ doseAndRate: [{ type: typed("ordered"), doseQuantity: TABLET(1) }] }));
  assert.deepEqual(ordered["cascade:dosageDoseRateTypeCodeInOtherSystem"], [`ordered^^${DOSE_RATE_TYPE}`]);
  const untyped = onlyDosage(alone({ doseAndRate: [{ doseQuantity: TABLET(1) }] }));
  assert.equal(untyped["cascade:dosageDoseRateTypeCodeInOtherSystem"], undefined);
  assert.equal(untyped["cascade:dosageDoseRateTypeCode"], undefined);
  const snomed = { coding: [{ system: DOSE_RATE_TYPE, code: "ordered" }, { system: SNOMED, code: "26643006" }] };
  const both = onlyDosage(alone({ doseAndRate: [{ type: snomed, doseQuantity: TABLET(1) }] }));
  assert.deepEqual(both["cascade:dosageDoseRateTypeCode"], ["http://snomed.info/id/26643006"]);
  toldApart({ doseAndRate: [{ type: typed("ordered"), doseQuantity: TABLET(1) }] }, { doseAndRate: [{ doseQuantity: TABLET(1) }] });
});

test("Dosage/doseAndRate/type with a coding that says why a value is absent, or a blank one, is reported, not carried", () => {
  const type = { coding: [{ system: DOSE_RATE_TYPE, code: "ordered" }, { system: ABSENT_REASON, code: "unknown" }, { system: SNOMED, code: " " }] };
  const made = alone({ doseAndRate: [{ type, doseQuantity: TABLET(1) }] });
  assert.deepEqual(onlyDosage(made)["cascade:dosageDoseRateTypeCodeInOtherSystem"], [`ordered^^${DOSE_RATE_TYPE}`]);
  assert.deepEqual(made.notes["/dosageInstruction/0/doseAndRate/0/type/coding/1/code"], { [ABSENT_REASON_NOT_CARRIED]: "unknown" });
  assert.deepEqual(made.notes["/dosageInstruction/0/doseAndRate/0/type/coding/2/code"], { [CODING_NOT_CARRIED]: " " });
});

test("Dosage/doseAndRate of untyped entries combines what they state, and an entry stated twice alike is one", () => {
  const dose = { doseQuantity: TABLET(1) };
  const rate = { rateQuantity: { value: 100, unit: "mL/h" } };
  const combined = alone({ doseAndRate: [dose, rate, { ...dose }] });
  const dosage = onlyDosage(combined);
  assert.equal(dosage["cascade:dosageDoseQuantity"].length, 1);
  assert.equal(dosage["cascade:dosageRateQuantity"].length, 1);
  assert.deepEqual(combined.notes, {});
  const spelled = { doseQuantity: { value: "1.0", unit: "tablet" } };
  const twice = alone({ doseAndRate: [spelled, { ...spelled }] });
  assert.equal(onlyDosage(twice)["cascade:dosageDoseQuantity"].length, 1);
  assert.deepEqual(twice.notes, {});
});

test("Dosage/doseAndRate of untyped entries that state one element in different written text (1.0 and 1) carry it from neither, and report each, in either order", () => {
  const one = { doseQuantity: { value: "1.0", unit: "tablet" } };
  const plain = { doseQuantity: { value: 1, unit: "tablet" } };
  for (const entries of [[one, plain], [plain, one]]) {
    const made = alone({ doseAndRate: entries });
    assert.equal(onlyDosage(made)["cascade:dosageDoseQuantity"], undefined);
    assert.deepEqual(made.notes["/dosageInstruction/0/doseAndRate/0/doseQuantity"], { "fhirr4:doseAndRateNotCarried": `${entries[0].doseQuantity.value} tablet` });
    assert.deepEqual(made.notes["/dosageInstruction/0/doseAndRate/1/doseQuantity"], { "fhirr4:doseAndRateNotCarried": `${entries[1].doseQuantity.value} tablet` });
  }
});

test("Dosage/doseAndRate of untyped entries that state the dose or the rate differently carries that element from neither, and reports each", () => {
  const made = alone({ doseAndRate: [{ doseQuantity: TABLET(1), rateQuantity: { value: 100, unit: "mL/h" } }, { doseRange: { low: TABLET(1), high: TABLET(2) }, rateQuantity: { value: 100, unit: "mL/h" } }] });
  const dosage = onlyDosage(made);
  assert.equal(dosage["cascade:dosageDoseQuantity"], undefined);
  assert.equal(dosage["cascade:dosageDoseRangeLow"], undefined);
  assert.equal(dosage["cascade:dosageRateQuantity"].length, 1);
  assert.deepEqual(made.notes["/dosageInstruction/0/doseAndRate/0/doseQuantity"], { "fhirr4:doseAndRateNotCarried": "1 tablet" });
  assert.deepEqual(made.notes["/dosageInstruction/0/doseAndRate/1/doseRange"], { "fhirr4:doseAndRateNotCarried": "1-2 tablet" });
  assert.equal(made.notes["/dosageInstruction/0/doseAndRate/0/rateQuantity"], undefined);
});

test("Dosage/doseAndRate of a typed and an untyped entry: each element not stated by a typed entry is carried from the untyped, and one both state is carried from the typed", () => {
  const rate = { rateQuantity: { value: 100, unit: "mL/h" } };
  const apart = alone({ doseAndRate: [{ type: typed("ordered"), doseQuantity: TABLET(1) }, rate] });
  assert.deepEqual(quantity(apart, onlyDosage(apart), "cascade:dosageDoseQuantity")["cascade:decimalValue"], ["1^^xsd:decimal"]);
  assert.equal(onlyDosage(apart)["cascade:dosageRateQuantity"].length, 1);
  assert.deepEqual(apart.notes, {});
  const both = alone({ doseAndRate: [{ type: typed("ordered"), doseQuantity: TABLET(1) }, { doseQuantity: TABLET(2), ...rate }, { type: typed("ordered"), rateQuantity: { value: 100, unit: "mL/h" } }] });
  const dosage = onlyDosage(both);
  assert.deepEqual(quantity(both, dosage, "cascade:dosageDoseQuantity")["cascade:decimalValue"], ["1^^xsd:decimal"]);
  assert.equal(dosage["cascade:dosageRateQuantity"].length, 1);
  assert.deepEqual(both.notes["/dosageInstruction/0/doseAndRate/1/rateQuantity"], { "fhirr4:doseAndRateNotCarried": "100 mL/h" });
  assert.deepEqual(both.notes["/dosageInstruction/0/doseAndRate/1/doseQuantity"], { "fhirr4:doseAndRateNotCarried": "2 tablet" });
  assert.equal(both.notes["/dosageInstruction/0/doseAndRate/1"], undefined);
  const calculated = alone({ doseAndRate: [{ type: typed("ordered"), doseQuantity: TABLET(1) }, { type: typed("calculated"), doseQuantity: TABLET(2) }] });
  assert.deepEqual(calculated.notes["/dosageInstruction/0/doseAndRate/1"], { "fhirr4:doseAndRateNotCarried": "calculated" });
});

test("Dosage/doseAndRate: two ordered entries that state the dose differently carry it from neither, and a calculated entry beside an untyped one takes no part", () => {
  const ordered = (doseQuantity) => ({ type: typed("ordered"), doseQuantity });
  const rate = { rateQuantity: { value: 100, unit: "mL/h" } };
  const clash = alone({ doseAndRate: [ordered(TABLET(1)), ordered(TABLET(2)), rate] });
  assert.equal(onlyDosage(clash)["cascade:dosageDoseQuantity"], undefined);
  assert.equal(onlyDosage(clash)["cascade:dosageRateQuantity"].length, 1);
  for (const nth of [0, 1]) assert.deepEqual(clash.notes[`/dosageInstruction/0/doseAndRate/${nth}/doseQuantity`], { "fhirr4:doseAndRateNotCarried": `${nth + 1} tablet` });
  const alike = alone({ doseAndRate: [ordered(TABLET(1)), ordered(TABLET(1))] });
  assert.equal(onlyDosage(alike)["cascade:dosageDoseQuantity"].length, 1);
  assert.deepEqual(alike.notes, {});
  const beside = alone({ doseAndRate: [{ type: typed("calculated"), doseQuantity: TABLET(9), rateQuantity: { value: 5, unit: "mL/h" } }, { doseQuantity: TABLET(2) }] });
  assert.deepEqual(quantity(beside, onlyDosage(beside), "cascade:dosageDoseQuantity")["cascade:decimalValue"], ["2^^xsd:decimal"]);
  assert.equal(onlyDosage(beside)["cascade:dosageRateQuantity"], undefined);
  assert.deepEqual(beside.notes["/dosageInstruction/0/doseAndRate/0"], { "fhirr4:doseAndRateNotCarried": "calculated" });
  assert.equal(beside.notes["/dosageInstruction/0/doseAndRate/1"], undefined);
});

test("Dosage members that are empty, null or of the wrong kind write nothing and are not read as carried", () => {
  const empty = {
    site: {}, method: { coding: [] }, additionalInstruction: [{}, { coding: [{}] }], patientInstruction: null,
    timing: { event: [], code: {}, repeat: { boundsDuration: {}, boundsRange: {}, boundsPeriod: {} } },
    maxDosePerLifetime: {}, doseAndRate: [{}, { type: {}, rateRange: {} }],
  };
  const made = alone(empty);
  const written = Object.keys(onlyDosage(made)).filter((term) => /Site|Method|AdditionalInstruction|PatientInstruction|Event|Bounds|TimingCode|Lifetime|DoseRate|RateRange/.test(term));
  assert.deepEqual(written, []);
  const odd = alone({ site: "arm", method: 5, additionalInstruction: "food", patientInstruction: 7, timing: { event: "2026-11-20", repeat: { boundsDuration: 5, boundsRange: "x" } }, maxDosePerLifetime: "many" });
  assert.equal(onlyDosage(odd)["cascade:dosageEvent"], undefined);
  assert.equal(onlyDosage(odd)["cascade:dosageSiteText"], undefined);
});

test("Dosage/asNeededBoolean that is no boolean is reported, not dropped", () => {
  const made = alone({ asNeededBoolean: "true" });
  assert.equal(onlyDosage(made)["cascade:dosageAsNeeded"], undefined);
  assert.deepEqual(made.notes["/dosageInstruction/0/asNeededBoolean"], { "fhirr4:dosageAsNeededBooleanBesideReason": "true" });
});

test("Dosage/timing/repeat/period and periodMax that are negative are reported, never written (FHIR's tim-5)", () => {
  const made = alone({ timing: { repeat: { period: -1, periodMax: -2, periodUnit: "d" } } });
  assert.equal(onlyDosage(made)["cascade:dosageRepeatPeriod"], undefined);
  assert.equal(onlyDosage(made)["cascade:dosageRepeatPeriodMax"], undefined);
  assert.deepEqual(made.notes["/dosageInstruction/0/timing/repeat/period"], { [NUMBER_NOT_CARRIED]: "-1" });
  assert.deepEqual(made.notes["/dosageInstruction/0/timing/repeat/periodMax"], { [NUMBER_NOT_CARRIED]: "-2" });
});

// A request's statusReason (0..1, a CodeableConcept) is the reason for its status.
const STATUS_REASON = "http://terminology.hl7.org/CodeSystem/medicationrequest-status-reason";
const stoppedFor = (reason) => convert(change(change(source, "status", "stopped"), "statusReason", reason), { facts });

test("MedicationRequest/statusReason/text is statusReasonText, and its codings are a statusReasonCode and a statusReasonCodeInOtherSystem", () => {
  const stopped = stoppedFor({
    text: "Changed to sertraline",
    coding: [{ system: SNOMED, code: "182868002", display: "Treatment stopped - alternative therapy undertaken" }, { system: STATUS_REASON, code: "altchoice" }],
  });
  assert.deepEqual(stopped.version["cascade:workflowStatus"], ["stopped"]);
  assert.deepEqual(stopped.version["cascade:statusReasonText"], ["Changed to sertraline"]);
  assert.deepEqual(stopped.version["cascade:statusReasonCode"], ["http://snomed.info/id/182868002"]);
  assert.deepEqual(stopped.version["cascade:statusReasonCodeInOtherSystem"], [`altchoice^^${STATUS_REASON}`]);
  for (const term of ["statusReasonText", "statusReasonCode", "statusReasonCodeInOtherSystem"]) assert.equal(version[`cascade:${term}`], undefined, term);
});

test("MedicationRequest/statusReason without text states no statusReasonText: a coding's display is not the reason's words, a blank text is none", () => {
  const display = stoppedFor({ coding: [{ system: SNOMED, code: "182868002", display: "Treatment stopped - alternative therapy undertaken" }] });
  assert.equal(display.version["cascade:statusReasonText"], undefined);
  for (const blank of ["", " \t\n"]) assert.equal(stoppedFor({ text: blank }).version["cascade:statusReasonText"], undefined, JSON.stringify(blank));
});

test("MedicationRequest/statusReason/coding: a blank code, a code with no system and an absence coding are reported, not carried", () => {
  const made = stoppedFor({ coding: [{ system: SNOMED, code: " " }, { code: "LA" }, { system: ABSENT_REASON, code: "unknown" }] });
  for (const term of ["statusReasonCode", "statusReasonCodeInOtherSystem", "statusReasonText"]) assert.equal(made.version[`cascade:${term}`], undefined, term);
  assert.deepEqual(made.notes["/statusReason/coding/0/code"], { [CODING_NOT_CARRIED]: " " });
  assert.deepEqual(made.notes["/statusReason/coding/1/code"], { [CODING_NOT_CARRIED]: "LA" });
  assert.deepEqual(made.notes["/statusReason/coding/2/code"], { [ABSENT_REASON_NOT_CARRIED]: "unknown" });
});

test("MedicationRequest/statusReason/extension: a data-absent-reason is reported by its URL beside the text, and by its place alone", () => {
  const reason = { url: "http://hl7.org/fhir/StructureDefinition/data-absent-reason", valueCode: "unknown" };
  const stopped = change(source, "status", "stopped");
  const beside = change(stopped, "statusReason", { text: "Changed to sertraline", extension: [reason] });
  assert.deepEqual(convert(beside, { facts }).version["cascade:statusReasonText"], ["Changed to sertraline"]);
  assert.deepEqual(notCarried(beside)[reason.url], { count: 1, first: "/statusReason/extension/0" });
  const alone = change(stopped, "statusReason", { extension: [reason] });
  assert.equal(convert(alone, { facts }).version["cascade:statusReasonText"], undefined);
  assert.deepEqual(notCarried(alone)["MedicationRequest/statusReason"], { count: 1, first: "/statusReason" });
});

const DATA_ABSENT = "http://hl7.org/fhir/StructureDefinition/data-absent-reason";
const STATUS_CHANGED = "http://hl7.org/fhir/5.0/StructureDefinition/extension-MedicationRequest.statusChanged";
const TIMES_DIFFER = "fhirr4:statusChangedTimesDiffer";
const SERVER = "https://FHIR.Meridian.example/api/FHIR/R4";
const stopped = change(source, "status", "stopped");
const changedOn = (valueDateTime) => ({ url: STATUS_CHANGED, valueDateTime });
const statusChangedOf = (made) => made.version["cascade:statusChangedTime"];

test("MedicationRequest/extension: the R5 statusChanged extension's dateTime is statusChangedTime", () => {
  const request = { ...stopped, extension: [changedOn("2025-09-10")] };
  assert.deepEqual(statusChangedOf(convert(request, { facts })), ["2025-09-10^^xsd:date"]);
  const active = convert({ ...source, extension: [changedOn("2025-09-10")] }, { facts });
  assert.deepEqual(statusChangedOf(active), ["2025-09-10^^xsd:date"]);
});

test("MedicationRequest/extension: statusChanged times that differ are reported and none is carried; the same twice is one", () => {
  const two = convert({ ...stopped, extension: [changedOn("2025-09-10"), changedOn("2025-09-11")] }, { facts });
  assert.equal(statusChangedOf(two), undefined);
  assert.deepEqual(two.notes["/extension/0/valueDateTime"], { [TIMES_DIFFER]: "2025-09-10" });
  assert.deepEqual(two.notes["/extension/1/valueDateTime"], { [TIMES_DIFFER]: "2025-09-11" });
  const same = convert({ ...stopped, extension: [changedOn("2025-09-10"), changedOn("2025-09-10")] }, { facts });
  assert.deepEqual(statusChangedOf(same), ["2025-09-10^^xsd:date"]);
});

test("MedicationRequest/extension: a statusChanged that is no date is reported", () => {
  const made = convert({ ...stopped, extension: [changedOn("2025-02-29")] }, { facts });
  assert.equal(statusChangedOf(made), undefined);
  assert.deepEqual(made.notes["/extension/0/valueDateTime"], { [DATE_NOT_CARRIED]: "2025-02-29" });
});

test("MedicationRequest/eventHistory: a linked Provenance's occurredDateTime is not statusChangedTime, and eventHistory is not carried", () => {
  const provenance = { resourceType: "Provenance", id: "p1", target: [{ reference: `MedicationRequest/${source.id}/_history/2` }], occurredDateTime: "2025-09-12" };
  const request = { ...stopped, eventHistory: [{ reference: "Provenance/p1" }] };
  const entry = [request, provenance].map((resource) => ({ fullUrl: `${SERVER}/${resource.resourceType}/${resource.id}`, resource }));
  const bundle = { resourceType: "Bundle", type: "collection", entry };
  const made = convert(bundle, { at: "/entry/0", facts });
  assert.equal(made.version["cascade:statusChangedTime"], undefined);
  assert.deepEqual(notCarried(bundle, { facts })["MedicationRequest/eventHistory"], { count: 1, first: "/entry/0/resource/eventHistory/0" });
});

test("MedicationRequest/extension: a statusChanged with no valueDateTime is reported beside the one read, and is listed as not carried", () => {
  const empty = { url: STATUS_CHANGED };
  const request = { ...stopped, extension: [empty, changedOn("2025-09-10")] };
  const made = convert(request, { facts });
  assert.deepEqual(statusChangedOf(made), ["2025-09-10^^xsd:date"]);
  assert.deepEqual(made.notes["/extension/0"], { "fhirr4:extensionWithoutDateTime": STATUS_CHANGED });
  assert.ok(notCarried(request)[STATUS_CHANGED], "the empty one is listed");
});

test("MedicationRequest/extension: statusChanged is not listed as not carried where its time was taken", () => {
  assert.equal(notCarried({ ...stopped, extension: [changedOn("2025-09-10")] })[STATUS_CHANGED], undefined);
  const other = { url: "http://example.org/reviewed", valueBoolean: true };
  const beside = notCarried({ ...stopped, extension: [other, changedOn("2025-09-10")] });
  assert.deepEqual(beside[other.url], { count: 1, first: "/extension/0" });
});

test("MedicationRequest/dispenseRequest/validityPeriod/_start and _end: a data-absent-reason says why the node has no start or end", () => {
  const reason = (valueCode) => ({ extension: [{ url: DATA_ABSENT, valueCode }] });
  const made = convert(change(source, "dispenseRequest", { validityPeriod: { _start: reason("unknown"), _end: reason("asked-declined") } }), { facts });
  const request = requestOf(made);
  const why = request["cascade:valueAbsentForReason"].map((name) => made.node(name))
    .map((node) => `${node["cascade:absentValueProperty"]} ${node["cascade:absentReasonCode"]}`).sort();
  assert.deepEqual(why, [
    `cascade:dispenseRequestValidityPeriodEnd ${CODES}/data-absent-reason/asked-declined`,
    `cascade:dispenseRequestValidityPeriodStart ${CODES}/data-absent-reason/unknown`,
  ]);
  assert.equal(made.version["cascade:valueAbsentForReason"], undefined);
  const only = change(source, "dispenseRequest", { validityPeriod: { _start: reason("unknown") } });
  assert.equal(notCarried(only)[DATA_ABSENT], undefined);

  const beside = convert(change(source, "dispenseRequest.validityPeriod._start", reason("unknown")), { facts });
  assert.equal(requestOf(beside)["cascade:valueAbsentForReason"], undefined);
  assert.deepEqual(beside.notes["/dispenseRequest/validityPeriod/_start/extension/0/valueCode"], { [ABSENT_REASON_NOT_CARRIED]: "unknown" });
  const unknown = convert(change(source, "dispenseRequest", { validityPeriod: { _end: reason("because") } }), { facts });
  assert.equal(unknown.version["cascade:dispenseRequest"], undefined);
  assert.deepEqual(unknown.notes["/dispenseRequest/validityPeriod/_end/extension/0/valueCode"], { [ABSENT_REASON_NOT_CARRIED]: "because" });
});

test("MedicationRequest/note/text is addedNoteText, for every note", () => {
  const noted = convert(change(source, "note", [{ text: "Take with food." }, { text: "Ask again." }]), { facts });
  assert.deepEqual(noted.version["cascade:addedNoteText"], ["Ask again.", "Take with food."]);
});

test("MedicationRequest/note/text of a wrong JSON type, or empty, is reported and writes no addedNoteText", () => {
  for (const value of ["x", [{ text: 7 }], [{ text: "" }]]) {
    const conversion = convert(change(source, "note", value), { facts });
    assert.equal(conversion.version["cascade:addedNoteText"], undefined, JSON.stringify(value));
    assert.ok(Object.keys(conversion.notes).some((place) => place.startsWith("/note")), JSON.stringify(value));
  }
});

test("MedicationRequest/identifier is a dcterms:identifier typed by its system; with none it is reported", () => {
  const identified = convert(change(source, "identifier", [{ system: "urn:example", value: "RX-1" }, { value: "RX-2" }]), { facts });
  assert.deepEqual(identified.version["dcterms:identifier"], ["RX-1^^urn:example"]);
  assert.deepEqual(identified.notes["/identifier/1"], { "fhirr4:businessIdentifierNotCarried": "RX-2" });
});

test("MedicationRequest/reasonCode/text is reasonText, one per reason", () => {
  const reasons = convert(change(source, "reasonCode", [{ text: "Pain" }, { text: "Fever" }]), { facts });
  assert.deepEqual(reasons.version["cascade:reasonText"], ["Fever", "Pain"]);
});

test("MedicationRequest/reasonCode of a wrong JSON type, or with an empty text, is reported and writes no reasonText", () => {
  for (const value of ["pain", {}, [{}], [{ text: " " }]]) {
    const conversion = convert(change(source, "reasonCode", value), { facts });
    assert.equal(conversion.version["cascade:reasonText"], undefined, JSON.stringify(value));
    assert.ok(Object.keys(conversion.notes).some((place) => place.startsWith("/reasonCode")), JSON.stringify(value));
  }
});

// category, priority, substitution, the first fill and the interval.

const asked = (members) => convert({ ...source, ...members }, { facts });
const CATEGORY = "http://terminology.hl7.org/CodeSystem/medicationrequest-category";
const days = (value) => ({ value, unit: "days", system: UCUM, code: "d" });

test("MedicationRequest/category is a medicationCategory typed by its system, and one with no coding is reported", () => {
  const made = asked({ category: [{ coding: [{ system: CATEGORY, code: "community" }] }, { text: "Home" }] });
  assert.deepEqual(made.version["cascade:medicationCategory"], [`community^^${CATEGORY}`]);
  assert.deepEqual(made.notes["/category/1"], { "fhirr4:elementNotRead": "Home" });
});

test("MedicationRequest/priority is written only where stated, another word as it is written", () => {
  assert.equal(version["cascade:medicationRequestPriority"], undefined);
  assert.deepEqual(asked({ priority: "urgent" }).version["cascade:medicationRequestPriority"], ["urgent"]);
  assert.deepEqual(asked({ priority: "soon" }).version["cascade:medicationRequestPriority"], ["soon"]);
});

test("MedicationRequest/substitution/allowedBoolean and reason are a requestedSubstitution", () => {
  const made = asked({ substitution: { allowedBoolean: false, reason: { text: "Formulary" } } });
  const node = made.node(made.version["cascade:requestedSubstitution"]);
  assert.deepEqual(node["cascade:substitutionAllowed"], ["false^^xsd:boolean"]);
  assert.deepEqual(node["cascade:substitutionReasonText"], ["Formulary"]);
});

test("MedicationRequest/substitution/allowedCodeableConcept is what is allowed, as text and code", () => {
  const made = asked({ substitution: { allowedCodeableConcept: { text: "Generic only", coding: [{ system: "urn:example", code: "G" }] } } });
  const node = made.node(made.version["cascade:requestedSubstitution"]);
  assert.deepEqual(node["cascade:substitutionAllowedText"], ["Generic only"]);
  assert.deepEqual(node["cascade:substitutionAllowedCodeInOtherSystem"], ["G^^urn:example"]);
});

test("MedicationRequest/substitution that says nothing of what is allowed is no node, and is reported", () => {
  const made = asked({ substitution: { reason: { text: "Formulary" } } });
  assert.equal(made.version["cascade:requestedSubstitution"], undefined);
  assert.ok("/substitution" in made.notes);
});

test("MedicationRequest/substitution in both forms of allowed carries the first and reports the other", () => {
  const made = asked({ substitution: { allowedBoolean: true, allowedCodeableConcept: { text: "Generic only" } } });
  const node = made.node(made.version["cascade:requestedSubstitution"]);
  assert.equal(node["cascade:substitutionAllowedText"], undefined);
  assert.ok("/substitution/allowedCodeableConcept" in made.notes);
});

test("MedicationRequest/dispenseRequest/initialFill holds its duration and its quantity on one node", () => {
  const fill = { quantity: { value: 7, unit: "tablet" }, duration: days(7) };
  const made = asked({ dispenseRequest: { initialFill: fill, dispenseInterval: days(30) } });
  const request = made.node(made.version["cascade:dispenseRequest"]);
  const initial = made.node(request["cascade:initialFill"]);
  assert.deepEqual(made.node(initial["cascade:initialFillDuration"])["cascade:ucumUnit"], ["d"]);
  assert.deepEqual(made.node(initial["cascade:initialFillQuantity"])["cascade:writtenValue"], ["7"]);
  assert.deepEqual(made.node(request["cascade:dispenseInterval"])["cascade:decimalValue"], ["30^^xsd:decimal"]);
});

test("MedicationRequest/dispenseRequest/initialFill of a quantity alone is carried", () => {
  const made = asked({ dispenseRequest: { initialFill: { quantity: { value: 7, unit: "tablet" } } } });
  const initial = made.node(made.node(made.version["cascade:dispenseRequest"])["cascade:initialFill"]);
  assert.equal(initial["cascade:initialFillDuration"], undefined);
  assert.equal(initial["cascade:initialFillQuantity"].length, 1);
});

test("MedicationRequest/dispenseRequest/initialFill and dispenseInterval in no unit of time are reported", () => {
  const made = asked({ dispenseRequest: { initialFill: { duration: { value: 7, unit: "fills" } }, dispenseInterval: { value: 30, unit: "days" } } });
  assert.equal(made.version["cascade:dispenseRequest"], undefined);
  assert.ok("/dispenseRequest/initialFill/duration" in made.notes);
  assert.ok("/dispenseRequest/dispenseInterval" in made.notes);
});

test("Dosage/doseAndRate: every ordered entry is combined, whatever else its type says", () => {
  const ordered = (more) => ({ coding: [{ system: DOSE_RATE_TYPE, code: "ordered" }, ...more] });
  const rate = { value: 100, unit: "mL/h" };
  const made = alone({ doseAndRate: [{ type: ordered([]), doseQuantity: TABLET(1) }, { type: ordered([{ system: SNOMED, code: "26643006" }]), rateQuantity: rate }] });
  const dosage = onlyDosage(made);
  assert.equal(dosage["cascade:dosageRateQuantity"].length, 1);
  assert.deepEqual(dosage["cascade:dosageDoseRateTypeCode"], ["http://snomed.info/id/26643006"]);
  assert.deepEqual(made.notes, {});
});

test("Dosage/doseAndRate: an entry that states two forms of one element reports each that is not carried", () => {
  const both = { doseQuantity: TABLET(1), doseRange: { low: TABLET(1), high: TABLET(2) } };
  const differ = alone({ doseAndRate: [both, { doseQuantity: TABLET(3) }] });
  assert.ok("/dosageInstruction/0/doseAndRate/0/doseRange" in differ.notes);
  const alike = alone({ doseAndRate: [{ doseQuantity: TABLET(1) }, both] });
  assert.ok("/dosageInstruction/0/doseAndRate/1/doseRange" in alike.notes);
  const loose = alone({ doseAndRate: [{ type: typed("ordered"), doseQuantity: TABLET(1) }, both] });
  assert.ok("/dosageInstruction/0/doseAndRate/1/doseRange" in loose.notes);
  assert.ok("/dosageInstruction/0/doseAndRate/1/doseQuantity" in loose.notes);
});

test("MedicationRequest/dispenseRequest that is no object, or holds nothing, is reported", () => {
  for (const dispenseRequest of ["x", [], {}]) {
    assert.ok("/dispenseRequest" in asked({ dispenseRequest }).notes, JSON.stringify(dispenseRequest));
  }
});

test("MedicationRequest/requester is a participant by requester: its name and its practitioner", () => {
  const made = convert(change(source, "requester", { reference: "Practitioner/p9", display: "Dr. Ana Reyes" }), { facts });
  const participant = made.node(made.version["cascade:requester"]);
  assert.deepEqual(participant["foaf:name"], ["Dr. Ana Reyes"]);
  assert.equal(participant["cascade:participantPractitioner"]?.length, 1);
});

test("MedicationRequest/performer is a participant by intendedPerformer: its name and its practitioner", () => {
  const made = convert(change(source, "performer", { reference: "Practitioner/p9", display: "Dr. Ana Reyes" }), { facts });
  const participant = made.node(made.version["cascade:intendedPerformer"]);
  assert.deepEqual(participant["foaf:name"], ["Dr. Ana Reyes"]);
  assert.equal(participant["cascade:participantPractitioner"]?.length, 1);
});

test("MedicationRequest/recorder is a participant by recorder: its name and its practitioner", () => {
  const made = convert(change(source, "recorder", { reference: "Practitioner/p9", display: "Dr. Ana Reyes" }), { facts });
  const participant = made.node(made.version["cascade:recorder"]);
  assert.deepEqual(participant["foaf:name"], ["Dr. Ana Reyes"]);
  assert.equal(participant["cascade:participantPractitioner"]?.length, 1);
});

test("MedicationRequest/reportedReference is a participant by informationSource", () => {
  const reported = change(source, "reportedBoolean", undefined);
  const made = convert(change(reported, "reportedReference", { reference: "Practitioner/p9", display: "Dr. Ana Reyes" }), { facts });
  assert.deepEqual(made.node(made.version["cascade:informationSource"])["foaf:name"], ["Dr. Ana Reyes"]);
});

test("MedicationRequest/dispenseRequest/performer is the dispense request's intendedDispenser", () => {
  const made = convert(change(source, "dispenseRequest", { performer: { display: "Harrow Pharma" } }), { facts });
  const request = made.node(made.version["cascade:dispenseRequest"]);
  const participant = made.node(request["cascade:intendedDispenser"]);
  assert.deepEqual(participant["cascade:participantOrganizationName"], ["Harrow Pharma"]);
  assert.equal(participant["foaf:name"], undefined);
});

test("MedicationRequest/encounter is cascade:encounter, whether or not the document holds the visit", () => {
  const made = convert(change(source, "encounter", { reference: "Encounter/gone" }), { facts });
  assert.equal(made.version["cascade:encounter"]?.length, 1);
});

test("Dosage/doseAndRate of two ordered entries that state the dose differently: each finding holds its value, and no type is written", () => {
  const entry = (kind, dose) => ({ type: { coding: [{ system: DOSE_RATE_TYPE, code: "ordered" }, { system: SNOMED, code: kind }] }, ...dose });
  const cases = [
    [{ doseQuantity: { value: 10, unit: "mg" } }, { doseQuantity: { value: 20, system: UCUM, code: "mg" } }, "doseQuantity", "10 mg", "20 mg"],
    [{ doseRange: { low: TABLET(1), high: TABLET(2) } }, { doseRange: { high: TABLET(3) } }, "doseRange", "1-2 tablet", "<=3 tablet"],
  ];
  for (const [first, second, name, held, other] of cases) {
    const made = alone({ doseAndRate: [entry("1", first), entry("2", second)] });
    const dosage = onlyDosage(made);
    assert.equal(dosage["cascade:dosageDoseQuantity"], undefined);
    assert.equal(dosage["cascade:dosageDoseRateTypeCode"], undefined);
    assert.equal(dosage["cascade:dosageDoseRateTypeCodeInOtherSystem"], undefined);
    for (const [nth, value] of [held, other].entries()) {
      assert.deepEqual(made.notes[`/dosageInstruction/0/doseAndRate/${nth}/${name}`], { "fhirr4:doseAndRateNotCarried": value });
    }
  }
});

test("Dosage/doseAndRate/type of an entry that carries nothing is not written", () => {
  const made = alone({ doseAndRate: [{ type: typed("ordered") }] });
  assert.equal(onlyDosage(made)["cascade:dosageDoseRateTypeCodeInOtherSystem"], undefined);
  assert.deepEqual(made.notes["/dosageInstruction/0/doseAndRate/0"], { "fhirr4:doseAndRateNotCarried": "ordered" });
});

test("medicationCodeableConcept/text that is blank is no drugName, and is reported", () => {
  const made = convert(change(source, "medicationCodeableConcept", { text: " " }), { facts });
  assert.equal(made.version["cascade:drugName"], undefined);
  assert.ok("fhirr4:elementNotRead" in (made.notes["/medicationCodeableConcept/text"] ?? {}), JSON.stringify(made.notes));
});
