// How each field of a FHIR MedicationStatement is carried: a test for each field, its name
// starting with the field. `source` is converted once; a test that needs the document to differ converts a copy with
// that one place changed. The Dosage it holds is tested in medication-request.test.mjs, the same dosage nodes made.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { change, convert, notCarried } from "./small-tests.mjs";

const source = JSON.parse(readFileSync(new URL("./medication-statement.json", import.meta.url), "utf8"));
const facts = "fixtures/facts/meridian.ttl";
const { version, record, notes } = convert(source, { facts });
const RXNORM = "http://www.nlm.nih.gov/research/umls/rxnorm";
const SNOMED = "http://snomed.info/sct";
const UCUM = "http://unitsofmeasure.org";
const CODES = "https://ns.cascadeprotocol.org/codes";
const CODING = "medicationCodeableConcept.coding";
const withoutPeriod = change(source, "effectivePeriod", undefined);
const DOSE = { value: 2, unit: "tablet", system: UCUM, code: "{tbl}" };
const BOUNDS = { start: "2026-01-10", end: "2026-02-10" };
const DOSAGE = {
  timing: { repeat: { frequency: 1, period: 2, periodUnit: "wk", boundsPeriod: BOUNDS } },
  route: { coding: [{ system: SNOMED, code: "26643006" }] },
  doseAndRate: [{ doseQuantity: DOSE }],
};
// The statement with one dosage, holding what a request's dosageInstruction holds.
const dosed = change(source, "dosage", [DOSAGE]);

// What a copy of the statement makes of its dosage, and of that dosage's dose quantity.
function dosageOf(document) {
  const made = convert(document);
  return made.node(made.version["cascade:structuredDosage"]);
}
function doseOf(document) {
  const made = convert(document);
  const dosage = made.node(made.version["cascade:structuredDosage"]);
  return made.node(dosage["cascade:dosageDoseQuantity"]);
}

test("MedicationStatement/dosage in either order gives one version", () => {
  const morning = { timing: { repeat: { frequency: 1, period: 1, periodUnit: "d" } } };
  const twice = { timing: { repeat: { frequency: 2, period: 1, periodUnit: "d" } } };
  const forward = convert(change(source, "dosage", [morning, twice]), { facts });
  const backward = convert(change(source, "dosage", [twice, morning]), { facts });
  assert.equal(forward.version["cascade:structuredDosage"].length, 2);
  assert.equal(forward.version.id, backward.version.id);
});

test("MedicationStatement/status is workflowStatus", () => {
  assert.deepEqual(version["cascade:workflowStatus"], [source.status]);
});

test("MedicationStatement/status of not-taken is kept with the statement, never read as taken", () => {
  const untaken = convert(change(source, "status", "not-taken"), { facts });
  assert.deepEqual(untaken.record["rdf:type"], ["cascade:PrescribedOrReportedMedication"]);
  assert.deepEqual(untaken.version["cascade:workflowStatus"], ["not-taken"]);
});

test("MedicationStatement is always a reportedUse, with no intent", () => {
  assert.deepEqual(version["cascade:prescribedOrReported"], ["reportedUse"]);
  assert.equal(version["cascade:medicationRequestIntent"], undefined);
});

test("MedicationStatement/medicationCodeableConcept/coding/system decides the property: RxNorm, any other", () => {
  assert.deepEqual(version["cascade:rxNormCode"], [`${CODES}/rxnorm/310965`]);
  assert.deepEqual(version["cascade:medicationCodeInOtherSystem"], ["387207008^^http://snomed.info/sct"]);
});

test("MedicationStatement/medicationCodeableConcept/coding/code is the code, trimmed of whitespace", () => {
  const padded = convert(change(source, `${CODING}[0].code`, " 310965 "));
  assert.deepEqual(padded.version["cascade:rxNormCode"], [`${CODES}/rxnorm/310965`]);
});

test("MedicationStatement/medicationCodeableConcept/coding/display is drugName without text: the first", () => {
  const untexted = change(source, "medicationCodeableConcept.text", undefined);
  assert.deepEqual(convert(untexted).version["cascade:drugName"], ["ibuprofen 200 MG Oral Tablet"]);
  const firstWithout = change(untexted, `${CODING}[0].display`, undefined);
  assert.deepEqual(convert(firstWithout).version["cascade:drugName"], ["Ibuprofen"]);
});

test("MedicationStatement/medicationCodeableConcept/coding/userSelected: the first is userSelectedCode", () => {
  const rx = (code, userSelected) => ({ system: RXNORM, code, userSelected });
  const selected = convert(change(source, CODING, [rx("1", false), rx("2", true), rx("3", true)]));
  assert.deepEqual(selected.version["cascade:userSelectedCode"], [`${CODES}/rxnorm/2`]);
  assert.equal(version["cascade:userSelectedCode"], undefined);
});

test("MedicationStatement/medicationCodeableConcept/text is drugName, before any display", () => {
  assert.deepEqual(version["cascade:drugName"], ["Ibuprofen 200 mg tablet"]);
});

test("MedicationStatement/medicationReference/reference: the Medication it names gives drugName and codes", () => {
  const advil = { text: "Advil", coding: [{ system: RXNORM, code: "1" }] };
  const medication = { resourceType: "Medication", id: "m1", code: advil };
  const unnamed = change(source, "medicationCodeableConcept", undefined);
  const referring = change(unnamed, "medicationReference", { reference: "#m1" });
  const named = convert(change(referring, "contained", [medication]));
  assert.deepEqual(named.version["cascade:drugName"], ["Advil"]);
  assert.deepEqual(named.version["cascade:rxNormCode"], [`${CODES}/rxnorm/1`]);
});

test("MedicationStatement/medicationReference/display is drugName when no Medication is the one named", () => {
  const unnamed = change(source, "medicationCodeableConcept", undefined);
  const referring = change(unnamed, "medicationReference", { reference: "Medication/m9", display: "Painkiller" });
  assert.deepEqual(convert(referring).version["cascade:drugName"], ["Painkiller"]);
});

test("MedicationStatement/effectiveDateTime is medicationUseTime, a point and no start", () => {
  const dated = convert(change(withoutPeriod, "effectiveDateTime", "2026-01-10"));
  assert.deepEqual(dated.version["cascade:medicationUseTime"], ["2026-01-10^^xsd:date"]);
  assert.equal(dated.version["cascade:medicationUseStartDate"], undefined);
});

test("MedicationStatement/effectiveDateTime written to the minute keeps what was written on its padded node", () => {
  const minute = convert(change(withoutPeriod, "effectiveDateTime", "2026-01-10T09:30Z"));
  const padded = minute.node(minute.version["cascade:paddedDateTime"]);
  assert.deepEqual(padded["cascade:paddedDateTimeProperty"], ["cascade:medicationUseTime"]);
  assert.deepEqual(padded["cascade:timeAsWritten"], ["2026-01-10T09:30Z"]);
});

test("MedicationStatement/_effectiveDateTime/extension: a data-absent-reason says why no medicationUseTime", () => {
  const reason = { url: "http://hl7.org/fhir/StructureDefinition/data-absent-reason", valueCode: "unknown" };
  const unknown = convert(change(withoutPeriod, "_effectiveDateTime", { extension: [reason] }));
  assert.deepEqual(unknown.absent, { "cascade:medicationUseTime": `${CODES}/data-absent-reason/unknown` });
});

test("MedicationStatement/effectivePeriod/start is medicationUseStartDate", () => {
  assert.deepEqual(version["cascade:medicationUseStartDate"], ["2026-01-10^^xsd:date"]);
});

test("MedicationStatement/effectivePeriod/end is medicationUseEndDate", () => {
  assert.deepEqual(version["cascade:medicationUseEndDate"], ["2026-03-20^^xsd:date"]);
});

test("MedicationStatement/dateAsserted is assertedDate, not recordedDate, typed by how precisely it was written", () => {
  const asserted = convert(change(source, "dateAsserted", "2026-01-05T08:15:00Z"), { facts });
  assert.deepEqual(asserted.version["cascade:assertedDate"], ["2026-01-05T08:15:00Z^^xsd:dateTime"]);
  assert.equal(asserted.version["cascade:recordedDate"], undefined);
  const day = convert(change(source, "dateAsserted", "2026-01-05"));
  assert.deepEqual(day.version["cascade:assertedDate"], ["2026-01-05^^xsd:date"]);
});

test("MedicationStatement/_dateAsserted/extension: a data-absent-reason says why there is no assertedDate", () => {
  const reason = { url: "http://hl7.org/fhir/StructureDefinition/data-absent-reason", valueCode: "unknown" };
  const unknown = convert(change(source, "_dateAsserted", { extension: [reason] }));
  assert.deepEqual(unknown.absent, { "cascade:assertedDate": `${CODES}/data-absent-reason/unknown` });
});

test("MedicationStatement/dateAsserted that is no date is reported, not carried", () => {
  const impossible = convert(change(source, "dateAsserted", "2026-02-30"), { facts });
  assert.equal(impossible.version["cascade:assertedDate"], undefined);
  assert.deepEqual(impossible.notes["/dateAsserted"], { "fhirr4:dateNotCarried": "2026-02-30" });
});

test("MedicationStatement/reasonCode/coding/code is a reasonCode: the code's term in its system's table", () => {
  const coded = convert(change(source, "reasonCode", [{ coding: [{ system: SNOMED, code: "30989003" }] }]), { facts });
  assert.deepEqual(coded.version["cascade:reasonCode"], ["http://snomed.info/id/30989003"]);
});

test("MedicationStatement/reasonCode/coding/system: a code of a system with no IRI form is a reasonCodeInOtherSystem", () => {
  const other = "http://example.org/reasons";
  const coded = convert(change(source, "reasonCode", [{ coding: [{ system: other, code: "R1" }] }]), { facts });
  assert.deepEqual(coded.version["cascade:reasonCodeInOtherSystem"], [`R1^^${other}`]);
});

test("MedicationStatement/reasonReference/reference is reasonCondition, the record of the Condition its Bundle holds", () => {
  const base = "https://fhir.example.org/r4";
  const statement = change(source, "reasonReference", [{ reference: "Condition/c1" }]);
  const bundle = { resourceType: "Bundle", type: "collection", entry: [
    { fullUrl: `${base}/MedicationStatement/${source.id}`, resource: statement },
    { fullUrl: `${base}/Condition/c1`, resource: { resourceType: "Condition", id: "c1", subject: source.subject } },
  ] };
  const condition = convert(bundle, { at: "/entry/1" });
  assert.deepEqual(convert(bundle, { at: "/entry/0" }).version["cascade:reasonCondition"], [condition.record.id]);
});

test("MedicationStatement/reasonReference/reference to no Condition is not carried, and is reported holding it", () => {
  const reasoned = convert(change(source, "reasonReference", [{ reference: "Observation/o1" }]), { facts });
  assert.equal(reasoned.version["cascade:reasonCondition"], undefined);
  assert.deepEqual(reasoned.notes["/reasonReference/0/reference"], { "fhirr4:reasonConditionNotNamed": "Observation/o1" });
});

test("MedicationStatement/dosage is a structuredDosage for each dosage", () => {
  assert.equal(version["cascade:structuredDosage"].length, 2);
});

test("MedicationStatement/dosage of two dosages holding the same is one node, reported at the second", () => {
  const twice = convert(change(dosed, "dosage", [DOSAGE, { ...DOSAGE }]), { facts });
  assert.equal(twice.version["cascade:structuredDosage"].length, 1);
  assert.deepEqual(twice.notes["/dosage/1"], { "fhirr4:dosagesIdentical": undefined });
});

test("MedicationStatement/dosage text is the dosage's dosageText, and the version states none", () => {
  assert.equal(version["cascade:dosageInstructionText"], undefined);
  const made = convert(source, { facts });
  const texts = made.version["cascade:structuredDosage"].map((name) => made.node(name)["cascade:dosageText"]);
  assert.deepEqual(texts.flat().sort(), source.dosage.map((dosage) => dosage.text).sort());
});

test("MedicationStatement/dosage is read as a request's dosageInstruction is: its timing", () => {
  const dosage = dosageOf(dosed);
  assert.deepEqual(dosage["cascade:dosageRepeatPeriod"], ["2^^xsd:decimal"]);
  assert.deepEqual(dosage["cascade:dosageRepeatPeriodUnit"], ["wk"]);
  assert.deepEqual(dosage["cascade:dosageBoundsPeriodStart"], ["2026-01-10^^xsd:date"]);
});

test("MedicationStatement/dosage is read as a request's dosageInstruction is: its route", () => {
  assert.deepEqual(dosageOf(dosed)["cascade:dosageRouteCode"], ["http://snomed.info/id/26643006"]);
});

test("MedicationStatement/dosage is read as a request's dosageInstruction is: its site, method and patient instruction", () => {
  const more = { site: { text: "left arm" }, method: { text: "slow push" }, patientInstruction: "Rotate the site." };
  const dosage = dosageOf(change(source, "dosage", [{ ...DOSAGE, ...more }]));
  assert.deepEqual(dosage["cascade:dosageSiteText"], ["left arm"]);
  assert.deepEqual(dosage["cascade:dosageMethodText"], ["slow push"]);
  assert.deepEqual(dosage["cascade:dosagePatientInstructionText"], ["Rotate the site."]);
});

test("MedicationStatement/dosage that differ only in site are two nodes", () => {
  const at = (text) => ({ ...DOSAGE, site: { text } });
  const made = convert(change(source, "dosage", [at("left arm"), at("right arm")]), { facts });
  assert.equal(made.version["cascade:structuredDosage"].length, 2);
  assert.equal(Object.values(made.notes).some((note) => "fhirr4:dosagesIdentical" in note), false);
});

test("MedicationStatement/dosage is read as a request's dosageInstruction is: its dose quantity", () => {
  assert.deepEqual(doseOf(dosed)["cascade:decimalValue"], ["2^^xsd:decimal"]);
});

test("MedicationStatement/dosage with a comparator on its dose is reported at the dose quantity", () => {
  const bounded = convert(change(dosed, "dosage[0].doseAndRate[0].doseQuantity.comparator", ">"), { facts });
  const note = bounded.notes["/dosage/0/doseAndRate/0/doseQuantity"];
  assert.deepEqual(note, { "fhirr4:doseQuantityNotCarried": ">" });
});

test("MedicationStatement/dosage with a second doseAndRate that states the dose differently carries neither dose, and reports each", () => {
  const later = convert(change(dosed, "dosage[0].doseAndRate[1]", { doseQuantity: { value: 3 } }), { facts });
  assert.equal(later.version["cascade:structuredDosage"].length, 1);
  assert.equal(later.node(later.version["cascade:structuredDosage"])["cascade:dosageDoseQuantity"], undefined);
  for (const nth of [0, 1]) assert.deepEqual(later.notes[`/dosage/0/doseAndRate/${nth}/doseQuantity`], { "fhirr4:doseAndRateNotCarried": ["2 tablet", "3"][nth] });
});

test("MedicationStatement/dosage carries as needed, a dose range and a maximum dose as a request's dosageInstruction does", () => {
  const made = convert(
    change(dosed, "dosage[0]", { ...DOSAGE, asNeededBoolean: true, doseAndRate: [{ doseRange: { low: { value: 1 }, high: { value: 2 } } }] }),
    { facts },
  );
  const dosage = made.node(made.version["cascade:structuredDosage"]);
  assert.deepEqual(dosage["cascade:dosageAsNeeded"], ["true^^xsd:boolean"]);
  assert.deepEqual(made.node(dosage["cascade:dosageDoseRangeHigh"])["cascade:decimalValue"], ["2^^xsd:decimal"]);
});

test("MedicationStatement/dosage with a dose that is no number is reported at the dose quantity", () => {
  const noNumber = convert(change(dosed, "dosage[0].doseAndRate[0].doseQuantity.value", "a few"), { facts });
  const note = noNumber.notes["/dosage/0/doseAndRate/0/doseQuantity"];
  assert.deepEqual(note, { "fhirr4:doseQuantityNotCarried": "a few" });
});

test("MedicationStatement/dosage with a frequency of 0 is reported at the frequency", () => {
  const none = convert(change(dosed, "dosage[0].timing.repeat.frequency", 0), { facts });
  assert.deepEqual(none.notes["/dosage/0/timing/repeat/frequency"], { "fhirr4:medicationNumberNotCarried": "0" });
});

test("MedicationStatement/dosage with a bound that is no date is reported at the bound", () => {
  const impossible = convert(change(dosed, "dosage[0].timing.repeat.boundsPeriod.start", "2026-02-30"), { facts });
  const note = impossible.notes["/dosage/0/timing/repeat/boundsPeriod/start"];
  assert.deepEqual(note, { "fhirr4:dateNotCarried": "2026-02-30" });
});

// What the adapter chooses, and what it reports at the place that holds what it leaves out.

test("MedicationStatement/effectiveDateTime beside effectivePeriod, of which effective[x] is one: both are reported, neither is written", () => {
  const both = convert(change(source, "effectiveDateTime", "2026-02-01"), { facts });
  for (const term of ["cascade:medicationUseTime", "cascade:medicationUseStartDate", "cascade:medicationUseEndDate"]) {
    assert.equal(both.version[term], undefined, term);
  }
  const gap = "fhirr4:medicationEffectiveBothForms";
  assert.deepEqual(both.notes["/effectiveDateTime"], { [gap]: "2026-02-01" });
  assert.deepEqual(both.notes["/effectivePeriod/start"], { [gap]: "2026-01-10" });
  assert.deepEqual(both.notes["/effectivePeriod/end"], { [gap]: "2026-03-20" });
});

test("MedicationStatement is a PrescribedOrReportedMedication record", () => {
  assert.deepEqual(record["rdf:type"], ["cascade:PrescribedOrReportedMedication"]);
});

test("MedicationStatement/subject/reference to a Group names no patient, and is reported", () => {
  const toGroup = convert(change(source, "subject.reference", "Group/g1"), { facts });
  assert.equal(toGroup.version["cascade:patient"], undefined);
  assert.deepEqual(toGroup.notes["/subject/reference"], { "fhirr4:referenceNotToAPatient": "Group/g1" });
});

test("MedicationStatement/dosage/text of every dosage is its dosageText, and none is reported", () => {
  const texts = version["cascade:structuredDosage"].map((name) => convert(source, { facts }).node(name)["cascade:dosageText"][0]);
  assert.deepEqual(texts.sort(), source.dosage.map((dosage) => dosage.text).sort());
  assert.equal(notes["/dosage/1/text"], undefined);
});

test("MedicationStatement/medicationReference/reference that names no Medication of the document is reported", () => {
  const unnamed = change(source, "medicationCodeableConcept", undefined);
  const referring = change(unnamed, "medicationReference", { reference: "Medication/m9" });
  const note = convert(referring, { facts }).notes["/medicationReference/reference"];
  assert.deepEqual(note, { "fhirr4:medicationReferenceUnresolved": "Medication/m9" });
});

test("MedicationStatement/effectiveDateTime that is no date is reported, not carried", () => {
  const nonsense = convert(change(withoutPeriod, "effectiveDateTime", "last spring"), { facts });
  assert.equal(nonsense.version["cascade:medicationUseStartDate"], undefined);
  assert.deepEqual(nonsense.notes["/effectiveDateTime"], { "fhirr4:dateNotCarried": "last spring" });
});

test("MedicationStatement/effectivePeriod/start that is no date is reported, not carried", () => {
  const impossible = convert(change(source, "effectivePeriod.start", "2026-13-01"), { facts });
  assert.equal(impossible.version["cascade:medicationUseStartDate"], undefined);
  assert.deepEqual(impossible.notes["/effectivePeriod/start"], { "fhirr4:dateNotCarried": "2026-13-01" });
});

test("MedicationStatement/effectivePeriod/end that is no date is reported, not carried", () => {
  const impossible = convert(change(source, "effectivePeriod.end", "2026-02-30"), { facts });
  assert.equal(impossible.version["cascade:medicationUseEndDate"], undefined);
  assert.deepEqual(impossible.notes["/effectivePeriod/end"], { "fhirr4:dateNotCarried": "2026-02-30" });
});

test("A MedicationStatement with no id is named by what it holds, its note too", () => {
  const unnamed = change(source, "id", undefined);
  assert.equal(convert(unnamed).record.id, convert(unnamed).record.id);
  assert.notEqual(convert(change(unnamed, "note[0].text", "Takes it at night")).record.id, convert(unnamed).record.id);
});

// A statement's statusReason (0..*, CodeableConcepts) is the reasons for its status: each one's text is a statusReasonText.
const ABSENT_REASON = "http://terminology.hl7.org/CodeSystem/data-absent-reason";
const OTHER_SYSTEM = "http://example.org/reasons";
const stoppedFor = (...reasons) => convert(change(change(source, "status", "stopped"), "statusReason", reasons), { facts });

test("MedicationStatement/statusReason/text is statusReasonText, one for each entry of the list", () => {
  const stopped = stoppedFor({ text: "Changed to sertraline" }, { text: "Felt dizzy" });
  assert.deepEqual(stopped.version["cascade:workflowStatus"], ["stopped"]);
  assert.deepEqual(stopped.version["cascade:statusReasonText"], ["Changed to sertraline", "Felt dizzy"]);
  assert.equal(version["cascade:statusReasonText"], undefined);
});

test("MedicationStatement/statusReason/coding of every entry is a statusReasonCode, or a statusReasonCodeInOtherSystem", () => {
  const stopped = stoppedFor(
    { text: "Changed to sertraline", coding: [{ system: SNOMED, code: "182868002" }, { system: OTHER_SYSTEM, code: "R1" }] },
    { coding: [{ system: SNOMED, code: "182864000" }] },
  );
  assert.deepEqual(stopped.version["cascade:statusReasonCode"], ["http://snomed.info/id/182864000", "http://snomed.info/id/182868002"]);
  assert.deepEqual(stopped.version["cascade:statusReasonCodeInOtherSystem"], [`R1^^${OTHER_SYSTEM}`]);
  assert.deepEqual(stopped.version["cascade:statusReasonText"], ["Changed to sertraline"]);
});

test("MedicationStatement/statusReason of an entry with no text states none; a blank text is none", () => {
  const stopped = stoppedFor({ coding: [{ system: SNOMED, code: "182868002", display: "Treatment stopped - alternative therapy undertaken" }] }, { text: " " });
  assert.equal(stopped.version["cascade:statusReasonText"], undefined);
});

test("MedicationStatement/statusReason/coding: a blank code, a code with no system and an absence coding are reported at their entry, not carried", () => {
  const made = stoppedFor({ text: "Felt dizzy" }, { coding: [{ system: SNOMED, code: " " }, { code: "LA" }, { system: ABSENT_REASON, code: "unknown" }] });
  for (const term of ["statusReasonCode", "statusReasonCodeInOtherSystem"]) assert.equal(made.version[`cascade:${term}`], undefined, term);
  assert.deepEqual(made.notes["/statusReason/1/coding/0/code"], { "fhirr4:codingNotCarried": " " });
  assert.deepEqual(made.notes["/statusReason/1/coding/1/code"], { "fhirr4:codingNotCarried": "LA" });
  assert.deepEqual(made.notes["/statusReason/1/coding/2/code"], { "fhirr4:absentReasonNotCarried": "unknown" });
});

test("MedicationStatement/statusReason of only a data-absent-reason extension is reported at the entry, not carried", () => {
  const reason = { url: "http://hl7.org/fhir/StructureDefinition/data-absent-reason", valueCode: "unknown" };
  const left = notCarried(change(change(source, "status", "stopped"), "statusReason", [{ extension: [reason] }]), { facts });
  assert.deepEqual(left["MedicationStatement/statusReason"], { count: 1, first: "/statusReason/0" });
});

test("MedicationStatement/note/text is addedNoteText, for every note", () => {
  const noted = convert(change(source, "note", [{ text: "Take with food." }, { text: "Ask again." }]), { facts });
  assert.deepEqual(noted.version["cascade:addedNoteText"], ["Ask again.", "Take with food."]);
});

test("MedicationStatement/note/text of a wrong JSON type, or empty, is reported and writes no addedNoteText", () => {
  for (const value of ["x", [{ text: 7 }], [{ text: "" }]]) {
    const conversion = convert(change(source, "note", value), { facts });
    assert.equal(conversion.version["cascade:addedNoteText"], undefined, JSON.stringify(value));
    assert.ok(Object.keys(conversion.notes).some((place) => place.startsWith("/note")), JSON.stringify(value));
  }
});

test("MedicationStatement/identifier is a dcterms:identifier typed by its system; with none it is reported", () => {
  const identified = convert(change(source, "identifier", [{ system: "urn:example", value: "RX-1" }, { value: "RX-2" }]), { facts });
  assert.deepEqual(identified.version["dcterms:identifier"], ["RX-1^^urn:example"]);
  assert.deepEqual(identified.notes["/identifier/1"], { "fhirr4:businessIdentifierNotCarried": "RX-2" });
});

test("MedicationStatement/reasonCode/text is reasonText, one per reason", () => {
  const reasons = convert(change(source, "reasonCode", [{ text: "Pain" }, { text: "Fever" }]), { facts });
  assert.deepEqual(reasons.version["cascade:reasonText"], ["Fever", "Pain"]);
});

test("MedicationStatement/reasonCode of a wrong JSON type, or with an empty text, is reported and writes no reasonText", () => {
  for (const value of ["pain", {}, [{}], [{ text: " " }]]) {
    const conversion = convert(change(source, "reasonCode", value), { facts });
    assert.equal(conversion.version["cascade:reasonText"], undefined, JSON.stringify(value));
    assert.ok(Object.keys(conversion.notes).some((place) => place.startsWith("/reasonCode")), JSON.stringify(value));
  }
});

test("MedicationStatement/category is a medicationCategory typed by its system", () => {
  const system = "http://terminology.hl7.org/CodeSystem/medication-statement-category";
  const made = convert({ ...source, category: { coding: [{ system, code: "patientspecified" }] } }, { facts });
  assert.deepEqual(made.version["cascade:medicationCategory"], [`patientspecified^^${system}`]);
});

test("MedicationStatement/informationSource is a participant by informationSource: its name and its practitioner", () => {
  const made = convert(change(source, "informationSource", { reference: "Practitioner/p9", display: "Dr. Ana Reyes" }), { facts });
  const participant = made.node(made.version["cascade:informationSource"]);
  assert.deepEqual(participant["foaf:name"], ["Dr. Ana Reyes"]);
  assert.equal(participant["cascade:participantPractitioner"]?.length, 1);
});

test("MedicationStatement/context is cascade:encounter, whether or not the document holds the visit", () => {
  const made = convert(change(source, "context", { reference: "Encounter/gone" }), { facts });
  assert.equal(made.version["cascade:encounter"]?.length, 1);
});

// STU3's MedicationStatement.taken, by HL7's map to R4: "src.taken where value = 'n' -> tgt.status = 'not-taken'" and
// "src.taken where value = 'unk' -> tgt.status = 'unknown'", hl7.org/fhir/R4/medicationstatement-version-maps.html, read
// 2027-01-01. With `y` or `na` the status stands.
test("MedicationStatement/taken of n is the status not-taken, and of unk unknown, never read as taken", () => {
  const taken = (status, value) => convert(change(change(source, "status", status), "taken", value), { facts });
  for (const [value, status] of [["n", "not-taken"], ["unk", "unknown"]]) {
    const earlier = taken("active", value);
    assert.deepEqual(earlier.version["cascade:workflowStatus"], [status]);
    assert.deepEqual(earlier.notes["/status"], { "fhirr4:statusReplacedByNotDone": "active" });
    assert.deepEqual(taken(undefined, value).version["cascade:workflowStatus"], [status]);
  }
  for (const value of ["y", "na"]) {
    const earlier = taken("active", value);
    assert.deepEqual(earlier.version["cascade:workflowStatus"], ["active"]);
    assert.equal(earlier.notes["/status"], undefined);
    assert.equal(earlier.notes["/taken"], undefined);
  }
});

test("MedicationStatement/taken beside a status of entered-in-error leaves the mark, and is reported, as is a code STU3 has not", () => {
  const taken = (status, value) => convert(change(change(source, "status", status), "taken", value), { facts });
  const withdrawn = taken("entered-in-error", "n");
  assert.deepEqual(withdrawn.version["cascade:workflowStatus"], ["entered-in-error"]);
  assert.deepEqual(withdrawn.notes["/taken"], { "fhirr4:notDoneNotCarried": "n" });
  const unread = taken("active", "no");
  assert.deepEqual(unread.version["cascade:workflowStatus"], ["active"]);
  assert.deepEqual(unread.notes["/taken"], { "fhirr4:notDoneNotCarried": "no" });
});

// DSTU2's MedicationStatement.wasNotTaken, by HL7's map to STU3: "src.wasNotTaken as vt where ($this = true) -> tgt.taken = 'n'", github.com/HL7/fhir-cross-version,
// commit 8113cd23, input/R2toR3/MedicationStatement.fml, read 2027-01-01; then STU3's, as above.
test("MedicationStatement/wasNotTaken of true, as DSTU2 says it did not happen, is the status not-taken, and of false leaves the status", () => {
  const undone = convert(change(source, "wasNotTaken", true), { facts });
  assert.deepEqual(undone.version["cascade:workflowStatus"], ["not-taken"]);
  const done = convert(change(source, "wasNotTaken", false), { facts });
  assert.deepEqual(done.version["cascade:workflowStatus"], version["cascade:workflowStatus"]);
  assert.equal(notCarried(change(source, "wasNotTaken", false), { facts })["MedicationStatement/wasNotTaken"], undefined);
});

test("MedicationStatement: what is refused of a status and of taken or wasNotTaken beside it is said to be lost", () => {
  const left = (status, name, value) => notCarried(change(change(source, "status", status), name, value), { facts });
  for (const [name, says, odd] of [["taken", "n", "zz"], ["wasNotTaken", true, "zz"]]) {
    const replaced = left("active", name, says);
    assert.deepEqual(replaced["MedicationStatement/status"], { count: 1, first: "/status" });
    assert.equal(replaced[`MedicationStatement/${name}`], undefined);
    for (const unread of [left("entered-in-error", name, says), left("active", name, odd)]) {
      assert.deepEqual(unread[`MedicationStatement/${name}`], { count: 1, first: `/${name}` });
      assert.equal(unread["MedicationStatement/status"], undefined);
    }
    assert.equal(left("not-taken", name, says)["MedicationStatement/status"], undefined);
  }
});
