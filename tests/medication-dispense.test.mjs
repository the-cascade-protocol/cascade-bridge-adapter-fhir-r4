// How each field of a FHIR MedicationDispense is mapped: a test for each line of vocab/fhir-carried.txt, its name
// starting with that line. `source` is converted once; a test that needs the document to differ converts a copy with
// that one place changed.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { change, convert } from "../../cascade-bridge-rs/hosts/node/small-tests.mjs";

const source = JSON.parse(readFileSync(new URL("./medication-dispense.json", import.meta.url), "utf8"));
const facts = "fixtures/facts/meridian.ttl";
const { version, record, arrival, notes, node } = convert(source, { facts });
const SERVER = "https://fhir.meridian.example/api/FHIR/R4";
const RXNORM = "http://www.nlm.nih.gov/research/umls/rxnorm";
const NDC = "http://hl7.org/fhir/sid/ndc";
const UCUM = "http://unitsofmeasure.org";
const CODES = "https://ns.cascadeprotocol.org/codes";
const CODING = "medicationCodeableConcept.coding";

// What a copy of the dispense becomes: the node of its dispensed quantity, or of its days' supply.
function quantityOf(document) {
  const made = convert(document);
  return made.node(made.version["cascade:dispenseQuantity"]?.[0]);
}
function daysSupplyOf(document) {
  const made = convert(document);
  return made.node(made.version["cascade:dispenseDaysSupply"]?.[0]);
}

test("MedicationDispense/id is the record's sourceRecordId, and the end of its sourceUrl", () => {
  assert.deepEqual(record["cascade:sourceRecordId"], [source.id]);
  assert.deepEqual(record["cascade:sourceUrl"], [`${SERVER}/MedicationDispense/${source.id}`]);
});

test("MedicationDispense/id names the record: another id, another record; the same id, the same", () => {
  assert.notEqual(convert(change(source, "id", "another"), { facts }).record.id, record.id);
  assert.equal(convert(change(source, "status", "in-progress"), { facts }).record.id, record.id);
});

test("MedicationDispense/meta: versionId and lastUpdated are the arrival's pav:version and pav:lastUpdateOn", () => {
  assert.deepEqual(arrival["pav:version"], [source.meta.versionId]);
  assert.deepEqual(arrival["pav:lastUpdateOn"], [`${source.meta.lastUpdated}^^xsd:dateTime`]);
});

test("MedicationDispense/status is workflowStatus", () => {
  assert.deepEqual(version["cascade:workflowStatus"], [source.status]);
});

test("MedicationDispense/medicationCodeableConcept/coding/system decides the property: RxNorm, NDC, any other", () => {
  assert.deepEqual(version["cascade:rxNormCode"], [`${CODES}/rxnorm/617312`]);
  assert.deepEqual(version["cascade:medicationCodeInOtherSystem"], ["329528005^^http://snomed.info/sct"]);
  const ndc = convert(change(source, CODING, [{ system: NDC, code: "00071-0155-23" }]));
  assert.deepEqual(ndc.version["cascade:ndcCode"], [`${CODES}/ndc11/00071015523`]);
});

test("MedicationDispense/medicationCodeableConcept/coding/code is the code, trimmed of whitespace", () => {
  const padded = convert(change(source, `${CODING}[0].code`, " 617312 "));
  assert.deepEqual(padded.version["cascade:rxNormCode"], [`${CODES}/rxnorm/617312`]);
});

test("MedicationDispense/medicationCodeableConcept/coding/display is drugName without text: the first", () => {
  const untexted = change(source, "medicationCodeableConcept.text", undefined);
  assert.deepEqual(convert(untexted).version["cascade:drugName"], ["atorvastatin calcium 10 MG Oral Tablet"]);
  const firstWithout = change(untexted, `${CODING}[0].display`, undefined);
  assert.deepEqual(convert(firstWithout).version["cascade:drugName"], ["Atorvastatin 10 mg oral tablet"]);
});

test("MedicationDispense/medicationCodeableConcept/coding/userSelected: the first is userSelectedCode", () => {
  const rx = (code, userSelected) => ({ system: RXNORM, code, userSelected });
  const selected = convert(change(source, CODING, [rx("1", false), rx("2", true), rx("3", true)]));
  assert.deepEqual(selected.version["cascade:userSelectedCode"], [`${CODES}/rxnorm/2`]);
  assert.equal(version["cascade:userSelectedCode"], undefined);
});

test("MedicationDispense/medicationCodeableConcept/text is drugName, before any display", () => {
  assert.deepEqual(version["cascade:drugName"], ["Atorvastatin 10 mg tablet"]);
});

test("MedicationDispense/medicationReference/reference: the Medication it names gives drugName and codes", () => {
  const lipitor = { text: "Lipitor", coding: [{ system: RXNORM, code: "1" }] };
  const medication = { resourceType: "Medication", id: "m1", code: lipitor };
  const unnamed = change(source, "medicationCodeableConcept", undefined);
  const referring = change(unnamed, "medicationReference", { reference: "#m1" });
  const named = convert(change(referring, "contained", [medication]));
  assert.deepEqual(named.version["cascade:drugName"], ["Lipitor"]);
  assert.deepEqual(named.version["cascade:rxNormCode"], [`${CODES}/rxnorm/1`]);
});

test("MedicationDispense/medicationReference/display is drugName when no Medication is the one named", () => {
  const unnamed = change(source, "medicationCodeableConcept", undefined);
  const referring = change(unnamed, "medicationReference", { reference: "Medication/m9", display: "Statin" });
  assert.deepEqual(convert(referring).version["cascade:drugName"], ["Statin"]);
});

test("MedicationDispense/subject/reference links the dispense to that patient's record", () => {
  const patient = convert({ resourceType: "Patient", id: source.subject.reference.split("/")[1] }, { facts });
  assert.deepEqual(version["cascade:patient"], [patient.record.id]);
});

test("MedicationDispense/authorizingPrescription/reference is the record of the request it names", () => {
  const request = convert({ resourceType: "MedicationRequest", id: "medrx-atorvastatin-1" }, { facts });
  assert.deepEqual(version["cascade:authorizingPrescription"], [request.record.id]);
});

test("MedicationDispense/quantity/comparator: a quantity with a comparator is not carried", () => {
  assert.equal(quantityOf(change(source, "quantity.comparator", ">"))["cascade:decimalValue"], undefined);
});

test("MedicationDispense/quantity/system: a unit code is a ucumUnit only where the system is UCUM's", () => {
  assert.deepEqual(quantityOf(source)["cascade:ucumUnit"], ["{tbl}"]);
  const other = quantityOf(change(source, "quantity.system", "http://example.org/units"));
  assert.equal(other["cascade:ucumUnit"], undefined);
});

test("MedicationDispense/quantity/code is the quantity's ucumUnit", () => {
  assert.deepEqual(quantityOf(change(source, "quantity.code", "mg"))["cascade:ucumUnit"], ["mg"]);
});

test("MedicationDispense/daysSupply/comparator: a days' supply with a comparator is not carried", () => {
  assert.equal(daysSupplyOf(change(source, "daysSupply.comparator", "<"))["cascade:decimalValue"], undefined);
});

test("MedicationDispense/daysSupply/system: a days' supply not in UCUM is not carried", () => {
  assert.deepEqual(daysSupplyOf(source)["cascade:ucumUnit"], ["d"]);
  const other = daysSupplyOf(change(source, "daysSupply.system", "http://example.org/units"));
  assert.equal(other["cascade:decimalValue"], undefined);
});

test("MedicationDispense/daysSupply/code is the days' supply's ucumUnit, one of UCUM's seven of time", () => {
  assert.deepEqual(daysSupplyOf(change(source, "daysSupply.code", "wk"))["cascade:ucumUnit"], ["wk"]);
  assert.equal(daysSupplyOf(change(source, "daysSupply.code", "mg"))["cascade:decimalValue"], undefined);
});

test("Quantity/value of a dispense is its decimalValue, canonical, and its writtenValue, as written", () => {
  const quantity = quantityOf(change(source, "quantity.value", "030.50"));
  assert.deepEqual(quantity["cascade:decimalValue"], ["30.5^^xsd:decimal"]);
  assert.deepEqual(quantity["cascade:writtenValue"], ["030.50"]);
  assert.deepEqual(daysSupplyOf(source)["cascade:decimalValue"], ["30^^xsd:decimal"]);
});

test("Quantity/unit of a dispense is its unitText", () => {
  assert.deepEqual(quantityOf(source)["cascade:unitText"], ["tablet"]);
  assert.deepEqual(daysSupplyOf(source)["cascade:unitText"], ["days"]);
});

test("MedicationDispense/whenPrepared is dispensePreparedTime, typed by how precisely it was written", () => {
  const prepared = (whenPrepared) => convert(change(source, "whenPrepared", whenPrepared)).version;
  assert.deepEqual(version["cascade:dispensePreparedTime"], ["2026-03-03T10:00:00Z^^xsd:dateTime"]);
  assert.deepEqual(prepared("2026")["cascade:dispensePreparedTime"], ["2026^^xsd:gYear"]);
  assert.deepEqual(prepared("2026-03")["cascade:dispensePreparedTime"], ["2026-03^^xsd:gYearMonth"]);
  assert.deepEqual(prepared("2026-03-03")["cascade:dispensePreparedTime"], ["2026-03-03^^xsd:date"]);
});

test("MedicationDispense/whenPrepared written to the minute is dispensePreparedTime padded to the second", () => {
  const minute = convert(change(source, "whenPrepared", "2026-03-03T10:00Z"));
  assert.deepEqual(minute.version["cascade:dispensePreparedTime"], ["2026-03-03T10:00:00Z^^xsd:dateTime"]);
  const padded = minute.node(minute.version["cascade:paddedDateTime"][0]);
  assert.deepEqual(padded["cascade:paddedDateTimeProperty"], ["cascade:dispensePreparedTime"]);
  assert.deepEqual(padded["cascade:timeAsWritten"], ["2026-03-03T10:00Z"]);
});

test("MedicationDispense/_whenPrepared/extension: a data-absent-reason says why no dispensePreparedTime", () => {
  const reason = { url: "http://hl7.org/fhir/StructureDefinition/data-absent-reason", valueCode: "unknown" };
  const withoutTime = change(source, "whenPrepared", undefined);
  const unknown = convert(change(withoutTime, "_whenPrepared", { extension: [reason] }));
  assert.deepEqual(unknown.absent, { "cascade:dispensePreparedTime": `${CODES}/data-absent-reason/unknown` });
});

test("MedicationDispense/whenHandedOver is dispenseHandedOverTime, typed by how precisely it was written", () => {
  assert.deepEqual(version["cascade:dispenseHandedOverTime"], ["2026-03-04^^xsd:date"]);
  const second = convert(change(source, "whenHandedOver", "2026-03-04T08:30:15+01:00"));
  assert.deepEqual(second.version["cascade:dispenseHandedOverTime"], ["2026-03-04T08:30:15+01:00^^xsd:dateTime"]);
});

test("MedicationDispense/_whenHandedOver/extension: a data-absent-reason says why no dispenseHandedOverTime", () => {
  const reason = { url: "http://hl7.org/fhir/StructureDefinition/data-absent-reason", valueCode: "asked-declined" };
  const withoutTime = change(source, "whenHandedOver", undefined);
  const declined = convert(change(withoutTime, "_whenHandedOver", { extension: [reason] }));
  assert.deepEqual(declined.absent, { "cascade:dispenseHandedOverTime": `${CODES}/data-absent-reason/asked-declined` });
});

// Beyond the list: what the mapping chooses, and what it reports at the place that holds what it leaves out.

test("MedicationDispense is a record of its own kind: no prescribedOrReported, no intent, no dosage", () => {
  assert.deepEqual(record["rdf:type"], ["cascade:MedicationDispense"]);
  const dosed = convert(change(source, "dosageInstruction", [{ text: "Take one daily." }]));
  assert.equal(dosed.version["cascade:prescribedOrReported"], undefined);
  assert.equal(dosed.version["cascade:dosageInstructionText"], undefined);
  assert.equal(dosed.version["cascade:structuredDosage"], undefined);
});

test("MedicationDispense/note/text is reported, not carried", () => {
  assert.deepEqual(notes["/note/0/text"], { "fhirr4:medicationNote": "Counselled on grapefruit juice." });
});

test("MedicationDispense/type, category, performer and the other elements no mapping reads are reported", () => {
  const elements = ["type", "category", "statusReasonCodeableConcept", "statusReasonReference", "partOf", "context",
    "supportingInformation", "performer", "location", "destination", "receiver", "dosageInstruction", "substitution",
    "detectedIssue", "eventHistory"];
  const stated = elements.reduce((document, element) => change(document, element, [{ text: "x" }]), source);
  const reported = convert(stated, { facts });
  for (const element of elements) {
    const note = { "fhirr4:medicationDispenseElementNotCarried": `/${element}` };
    assert.deepEqual(reported.notes[`/${element}`], note, element);
  }
});

test("MedicationDispense/subject/reference to a Group names no patient, and is reported", () => {
  const toGroup = convert(change(source, "subject.reference", "Group/g1"), { facts });
  assert.equal(toGroup.version["cascade:patient"], undefined);
  assert.deepEqual(toGroup.notes["/subject/reference"], { "fhirr4:referenceNotToAPatient": "Group/g1" });
});

test("MedicationDispense/identifier is not carried, and is reported", () => {
  const identified = convert(change(source, "identifier", [{ value: "RX-77" }]), { facts });
  const note = identified.notes["/identifier/0"];
  assert.deepEqual(note, { "fhirr4:identifierCarriedForLabResultsAndOrganizationsOnly": "RX-77" });
});

test("MedicationDispense/subject/display is not carried, and is reported", () => {
  const named = convert(change(source, "subject.display", "Pat Conformance"), { facts });
  assert.deepEqual(named.notes["/subject/display"], { "fhirr4:referenceDisplay": "Pat Conformance" });
});

test("MedicationDispense/daysSupply with only a system is reported at the days' supply, holding it", () => {
  const systemOnly = convert(change(source, "daysSupply", { system: UCUM }), { facts });
  assert.equal(systemOnly.version["cascade:dispenseDaysSupply"], undefined);
  assert.deepEqual(systemOnly.notes["/daysSupply"], { "fhirr4:dispenseDaysSupplyNotCarried": UCUM });
});

test("MedicationDispense/whenHandedOver written to the minute is dispenseHandedOverTime padded to the second", () => {
  const minute = convert(change(source, "whenHandedOver", "2026-03-04T08:30+01:00"));
  assert.deepEqual(minute.version["cascade:dispenseHandedOverTime"], ["2026-03-04T08:30:00+01:00^^xsd:dateTime"]);
  const padded = minute.node(minute.version["cascade:paddedDateTime"][0]);
  assert.deepEqual(padded["cascade:paddedDateTimeProperty"], ["cascade:dispenseHandedOverTime"]);
  assert.deepEqual(padded["cascade:timeAsWritten"], ["2026-03-04T08:30+01:00"]);
});

test("MedicationDispense/authorizingPrescription/reference in a document from no known server names none", () => {
  const withoutServer = convert(source);
  assert.equal(withoutServer.version["cascade:authorizingPrescription"], undefined);
  const note = withoutServer.notes["/authorizingPrescription/0/reference"];
  assert.deepEqual(note, { "fhirr4:authorizingPrescriptionNotNamed": "MedicationRequest/medrx-atorvastatin-1" });
});

test("MedicationDispense/medicationReference/reference that names no Medication of the document is reported", () => {
  const unnamed = change(source, "medicationCodeableConcept", undefined);
  const referring = change(unnamed, "medicationReference", { reference: "Medication/m9" });
  const note = convert(referring, { facts }).notes["/medicationReference/reference"];
  assert.deepEqual(note, { "fhirr4:medicationReferenceUnresolved": "Medication/m9" });
});

test("MedicationDispense/medicationCodeableConcept/coding with no system is reported, not carried", () => {
  const coded = convert(change(source, CODING, [{ code: "617312" }]), { facts });
  assert.equal(coded.version["cascade:rxNormCode"], undefined);
  assert.deepEqual(coded.notes["/medicationCodeableConcept/coding/0/code"], { "fhirr4:codingNotCarried": "617312" });
});

test("MedicationDispense/medicationCodeableConcept/coding/code of an NDC of no 11-digit code is reported", () => {
  const coded = convert(change(source, CODING, [{ system: NDC, code: "1234567890" }]), { facts });
  assert.equal(coded.version["cascade:ndcCode"], undefined);
  const note = coded.notes["/medicationCodeableConcept/coding/0/code"];
  assert.deepEqual(note, { "fhirr4:ndcNotNormalised": "1234567890" });
});

test("MedicationDispense/authorizingPrescription/reference to another server's request names none, reported", () => {
  const elsewhere = "https://other.example/fhir/MedicationRequest/medrx-1";
  const named = convert(change(source, "authorizingPrescription[0].reference", elsewhere), { facts });
  assert.equal(named.version["cascade:authorizingPrescription"], undefined);
  const note = named.notes["/authorizingPrescription/0/reference"];
  assert.deepEqual(note, { "fhirr4:authorizingPrescriptionNotNamed": elsewhere });
});

test("MedicationDispense/authorizingPrescription/reference to another kind of resource names none, reported", () => {
  const toPatient = convert(change(source, "authorizingPrescription[0].reference", "Patient/pat-1"), { facts });
  assert.equal(toPatient.version["cascade:authorizingPrescription"], undefined);
  const note = toPatient.notes["/authorizingPrescription/0/reference"];
  assert.deepEqual(note, { "fhirr4:authorizingPrescriptionNotNamed": "Patient/pat-1" });
});

test("MedicationDispense/quantity with a comparator is reported at the quantity, holding the comparator", () => {
  const bounded = convert(change(source, "quantity.comparator", ">"), { facts });
  assert.deepEqual(bounded.notes["/quantity"], { "fhirr4:medicationDispenseQuantityNotCarried": ">" });
});

test("MedicationDispense/quantity/value that is no number is reported at the quantity, not carried", () => {
  const noNumber = change(source, "quantity.value", "a few");
  const note = convert(noNumber, { facts }).notes["/quantity"];
  assert.deepEqual(note, { "fhirr4:medicationDispenseQuantityNotCarried": "a few" });
  assert.equal(convert(noNumber).version["cascade:dispenseQuantity"], undefined);
});

test("MedicationDispense/quantity with no value is reported at the quantity, holding its code, else its unit", () => {
  const valueless = change(source, "quantity.value", undefined);
  const note = convert(valueless, { facts }).notes["/quantity"];
  assert.deepEqual(note, { "fhirr4:medicationDispenseQuantityNotCarried": "{tbl}" });
  assert.equal(convert(valueless).version["cascade:dispenseQuantity"], undefined);
  const unitOnly = change(change(valueless, "quantity.code", undefined), "quantity.system", undefined);
  const unitNote = convert(unitOnly, { facts }).notes["/quantity"];
  assert.deepEqual(unitNote, { "fhirr4:medicationDispenseQuantityNotCarried": "tablet" });
  const systemOnly = convert(change(source, "quantity", { system: UCUM }), { facts }).notes["/quantity"];
  assert.deepEqual(systemOnly, { "fhirr4:medicationDispenseQuantityNotCarried": UCUM });
});

test("MedicationDispense/daysSupply with no value is reported at the days' supply, holding its code", () => {
  const valueless = change(source, "daysSupply.value", undefined);
  assert.equal(convert(valueless).version["cascade:dispenseDaysSupply"], undefined);
  const note = convert(valueless, { facts }).notes["/daysSupply"];
  assert.deepEqual(note, { "fhirr4:dispenseDaysSupplyNotCarried": "d" });
});

test("MedicationDispense/quantity/code in a system other than UCUM's is reported as outside UCUM", () => {
  const other = convert(change(source, "quantity.system", "http://example.org/units"), { facts });
  assert.deepEqual(other.notes["/quantity/code"], { "fhirr4:doseUnitCodeOutsideUcum": "{tbl}" });
});

test("MedicationDispense/daysSupply with a comparator is reported at the days' supply, holding the comparator", () => {
  const bounded = convert(change(source, "daysSupply.comparator", "<"), { facts });
  assert.deepEqual(bounded.notes["/daysSupply"], { "fhirr4:dispenseDaysSupplyNotCarried": "<" });
});

test("MedicationDispense/daysSupply in no unit of time is reported, holding what stopped it", () => {
  const notCarried = "fhirr4:dispenseDaysSupplyNotCarried";
  const mass = convert(change(source, "daysSupply.code", "mg"), { facts });
  assert.deepEqual(mass.notes["/daysSupply"], { [notCarried]: "mg" });
  const other = convert(change(source, "daysSupply.system", "http://example.org/units"), { facts });
  assert.deepEqual(other.notes["/daysSupply"], { [notCarried]: "http://example.org/units" });
});

test("MedicationDispense/whenHandedOver that is no date is reported, not carried", () => {
  const nonsense = convert(change(source, "whenHandedOver", "yesterday"), { facts });
  assert.equal(nonsense.version["cascade:dispenseHandedOverTime"], undefined);
  assert.deepEqual(nonsense.notes["/whenHandedOver"], { "fhirr4:dateNotCarried": "yesterday" });
});

test("MedicationDispense contained in another resource is read at its place in it, as one on its own is", () => {
  const request = { resourceType: "MedicationRequest", id: "holder" };
  const holder = { ...request, contained: [{ ...source, id: "contained-dispense" }] };
  const contained = convert(holder, { at: "/contained/0", facts });
  assert.deepEqual(contained.version["cascade:dispensePreparedTime"], ["2026-03-03T10:00:00Z^^xsd:dateTime"]);
  const bounded = convert(change(holder, "contained[0].quantity.comparator", ">"), { facts });
  assert.deepEqual(bounded.notes["/contained/0/quantity"], { "fhirr4:medicationDispenseQuantityNotCarried": ">" });
});

test("MedicationDispense contained in another resource: its prescription is named as on its own, or reported", () => {
  const top = { resourceType: "MedicationRequest", id: "holder" };
  const holder = { ...top, contained: [{ ...source, id: "contained-dispense" }] };
  const prescribing = convert({ resourceType: "MedicationRequest", id: "medrx-atorvastatin-1" }, { facts });
  const named = convert(holder, { at: "/contained/0", facts });
  assert.deepEqual(named.version["cascade:authorizingPrescription"], [prescribing.record.id]);
  const elsewhere = "https://other.example/fhir/MedicationRequest/medrx-1";
  const unnamed = convert(change(holder, "contained[0].authorizingPrescription[0].reference", elsewhere), { facts });
  const note = unnamed.notes["/contained/0/authorizingPrescription/0/reference"];
  assert.deepEqual(note, { "fhirr4:authorizingPrescriptionNotNamed": elsewhere });
});
