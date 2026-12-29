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
function durationOf(document) {
  const made = convert(document);
  return made.node(made.version["cascade:expectedSupplyDuration"]);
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

test("MedicationRequest/reportedBoolean: true makes the request a reportedUse; false leaves it prescribed", () => {
  assert.deepEqual(version["cascade:prescribedOrReported"], ["prescribed"]);
  const reported = convert(change(source, "reportedBoolean", true));
  assert.deepEqual(reported.version["cascade:prescribedOrReported"], ["reportedUse"]);
  const notReported = convert(change(source, "reportedBoolean", false));
  assert.deepEqual(notReported.version["cascade:prescribedOrReported"], ["prescribed"]);
});

test("MedicationRequest/reportedReference: any reference makes the request a reportedUse", () => {
  const reported = convert(change(source, "reportedReference", { reference: "Patient/pat-conformance-1" }));
  assert.deepEqual(reported.version["cascade:prescribedOrReported"], ["reportedUse"]);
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
  assert.deepEqual(made.version["cascade:dosageInstructionText"], ["Take 1 tablet daily."]);
});

test("MedicationRequest/dispenseRequest/validityPeriod/start is dispenseRequestValidityPeriodStart", () => {
  assert.deepEqual(version["cascade:dispenseRequestValidityPeriodStart"], ["2026-03-02^^xsd:date"]);
});

test("MedicationRequest/dispenseRequest/validityPeriod/end is dispenseRequestValidityPeriodEnd", () => {
  assert.deepEqual(version["cascade:dispenseRequestValidityPeriodEnd"], ["2026-09-02^^xsd:date"]);
});

test("MedicationRequest/dispenseRequest/numberOfRepeatsAllowed is numberOfRepeatsAllowed; 0 is carried", () => {
  assert.deepEqual(version["cascade:numberOfRepeatsAllowed"], ["5^^xsd:integer"]);
  const none = convert(change(source, "dispenseRequest.numberOfRepeatsAllowed", 0));
  assert.deepEqual(none.version["cascade:numberOfRepeatsAllowed"], ["0^^xsd:integer"]);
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
  assert.equal(other.version["cascade:expectedSupplyDuration"], undefined);
  assert.deepEqual(note, { "fhirr4:expectedSupplyDurationNotCarried": "http://example.org/units" });
});

test("MedicationRequest/dispenseRequest/expectedSupplyDuration/code is ucumUnit, one of UCUM's seven of time", () => {
  assert.deepEqual(durationOf(source)["cascade:ucumUnit"], ["d"]);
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

test("Dosage/text is dosageInstructionText, of the first dosage only", () => {
  assert.deepEqual(version["cascade:dosageInstructionText"], [source.dosageInstruction[0].text]);
});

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

test("MedicationRequest/note/text is not carried", () => {
  assert.deepEqual(convert(change(source, "note", undefined), { facts }).version, version);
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

test("Dosage/text of every dosage is its dosageText; the first's is also the version's dosageInstructionText", () => {
  const [first, second] = dosagesOf(convert(source, { facts }));
  const texts = source.dosageInstruction.map((dosage) => dosage.text);
  assert.deepEqual([first["cascade:dosageText"], second["cascade:dosageText"]].sort(), texts.map((text) => [text]).sort());
  assert.deepEqual(version["cascade:dosageInstructionText"], [texts[0]]);
  assert.equal(Object.keys(notes).some((at) => at.endsWith("/text")), false);
});

test("Dosage/doseAndRate after the one carried is reported, not carried", () => {
  const doses = [source.dosageInstruction[0].doseAndRate[0], { doseQuantity: { value: 3, unit: "tablet" } }];
  const later = convert(change(source, `${DOSAGE}.doseAndRate`, doses), { facts });
  assert.deepEqual(later.notes["/dosageInstruction/0/doseAndRate/1"], { "fhirr4:doseAndRateNotCarried": undefined });
  assert.equal(later.notes["/dosageInstruction/0/doseAndRate/1/doseQuantity"], undefined);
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
  assert.equal(impossible.version["cascade:dispenseRequestValidityPeriodStart"], undefined);
  assert.deepEqual(impossible.notes["/dispenseRequest/validityPeriod/start"], { [DATE_NOT_CARRIED]: "2026-02-30" });
});

const impossibleBoundsEnd = change(source, `${DOSAGE}.timing.repeat.boundsPeriod.end`, "2025-02-29");

test("Dosage/timing/repeat/boundsPeriod/end that is no date is reported", () => {
  const note = convert(impossibleBoundsEnd, { facts }).notes["/dosageInstruction/0/timing/repeat/boundsPeriod/end"];
  assert.deepEqual(note, { "fhirr4:dateNotCarried": "2025-02-29" });
});

test("MedicationRequest/dispenseRequest/validityPeriod/end that is no date is reported, not carried", () => {
  const impossible = convert(change(source, "dispenseRequest.validityPeriod.end", "2025-02-29"), { facts });
  assert.equal(impossible.version["cascade:dispenseRequestValidityPeriodEnd"], undefined);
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
  assert.equal(negative.version["cascade:numberOfRepeatsAllowed"], undefined);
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
  assert.equal(mass.version["cascade:expectedSupplyDuration"], undefined);
  assert.deepEqual(note, { "fhirr4:expectedSupplyDurationNotCarried": "mg" });
});

test("MedicationRequest/dispenseRequest/expectedSupplyDuration/comparator outside R4's four drops the duration", () => {
  const tilde = convert(change(source, `${DURATION}.comparator`, "~"), { facts });
  assert.equal(tilde.version["cascade:expectedSupplyDuration"], undefined);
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
  assert.equal(systemOnly.version["cascade:expectedSupplyDuration"], undefined);
  const note = systemOnly.notes["/dispenseRequest/expectedSupplyDuration"];
  assert.deepEqual(note, { "fhirr4:expectedSupplyDurationNotCarried": UCUM });
});

test("MedicationRequest/dispenseRequest/expectedSupplyDuration with no value is reported, holding its code", () => {
  const valueless = change(source, `${DURATION}.value`, undefined);
  assert.equal(convert(valueless).version["cascade:expectedSupplyDuration"], undefined);
  assert.deepEqual(convert(valueless, { facts }).notes[DURATION_NOTE], { [DURATION_NOT_CARRIED]: "d" });
});

test("MedicationRequest/dispenseRequest/expectedSupplyDuration with only a value is reported, holding nothing", () => {
  const valueOnly = convert(change(source, DURATION, { value: 30 }), { facts });
  assert.equal(valueOnly.version["cascade:expectedSupplyDuration"], undefined);
  assert.deepEqual(valueOnly.notes[DURATION_NOTE], { [DURATION_NOT_CARRIED]: undefined });
});

test("MedicationRequest/dispenseRequest/expectedSupplyDuration of a value and a unit is reported, holding it", () => {
  const packs = convert(change(source, DURATION, { value: 2, unit: "packs" }), { facts });
  const note = packs.notes["/dispenseRequest/expectedSupplyDuration"];
  assert.deepEqual(note, { "fhirr4:expectedSupplyDurationNotCarried": "packs" });
});

test("MedicationRequest/dispenseRequest/expectedSupplyDuration/value beyond twenty digits is reported", () => {
  const huge = convert(change(source, `${DURATION}.value`, 1e30), { facts });
  assert.equal(huge.version["cascade:expectedSupplyDuration"], undefined);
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

test("MedicationRequest/identifier is not carried", () => {
  const identified = convert(change(source, "identifier", [{ system: "urn:x", value: "rx-77" }]), { facts });
  assert.deepEqual(identified.version, convert(change(source, "identifier", undefined), { facts }).version);
});

test("MedicationRequest contained in another resource is read at its place in it, as a request on its own is", () => {
  const holder = change(source, "contained", [{ ...source, id: "contained-request" }]);
  const contained = convert(holder, { at: "/contained/0", facts });
  assert.deepEqual(contained.version["cascade:drugName"], ["Atorvastatin 10 mg tablet"]);
  assert.deepEqual(contained.version["cascade:numberOfRepeatsAllowed"], ["5^^xsd:integer"]);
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
  assert.deepEqual(made.notes["/dosageInstruction/0/doseAndRate/0"], { "fhirr4:doseAndRateNotCarried": "calculated" });
  assert.deepEqual(made.notes["/dosageInstruction/0/doseAndRate/2"], { "fhirr4:doseAndRateNotCarried": undefined });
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

test("Dosage members with no Cascade term are not carried, and the ledger of what is not carried names each", () => {
  const dosage = {
    timing: {
      event: ["2026-11-20T21:00:00Z"],
      repeat: { countMax: 3, durationMax: 2, offset: 15, boundsDuration: { value: 1, unit: "d" }, frequency: 1 },
      code: { text: "twice a day" },
    },
    site: { text: "arm" },
    method: { text: "inject" },
    maxDosePerLifetime: TABLET(100),
    doseAndRate: [{ type: typed("ordered"), rateRange: { low: TABLET(1) } }],
  };
  const document = change(source, "dosageInstruction", [dosage]);
  const left = Object.keys(notCarried(document, { facts })).filter((place) => place.includes("dosageInstruction"));
  const named = (...names) => names.map((name) => `MedicationRequest/dosageInstruction/${name}`);
  assert.deepEqual(
    left.sort(),
    named(
      "doseAndRate/rateRange", "doseAndRate/type", "maxDosePerLifetime",
      "method", "site", "timing/code/text", "timing/event", "timing/repeat/boundsDuration", "timing/repeat/countMax",
      "timing/repeat/durationMax", "timing/repeat/offset",
    ).sort(),
  );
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

test("Dosage/doseAndRate: the first ordered one is carried before an earlier one with no type", () => {
  const made = alone({ doseAndRate: [{ doseQuantity: TABLET(2) }, { type: typed("ordered"), doseQuantity: TABLET(1) }] });
  const dose = quantity(made, onlyDosage(made), "cascade:dosageDoseQuantity");
  assert.deepEqual(dose["cascade:decimalValue"], ["1^^xsd:decimal"]);
  assert.deepEqual(made.notes["/dosageInstruction/0/doseAndRate/0"], { "fhirr4:doseAndRateNotCarried": undefined });
});
