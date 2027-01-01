// How each field of a FHIR MedicationDispense is carried: a test for each field, its name
// starting with the field. `source` is converted once; a test that needs the document to differ converts a copy with
// that one place changed.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { change, convert, notCarried } from "./small-tests.mjs";

const source = JSON.parse(readFileSync(new URL("./medication-dispense.json", import.meta.url), "utf8"));
const facts = "fixtures/facts/meridian.ttl";
const { version, record, notes } = convert(source, { facts });
const SERVER = "https://fhir.meridian.example/api/FHIR/R4";
const RXNORM = "http://www.nlm.nih.gov/research/umls/rxnorm";
const NDC = "http://hl7.org/fhir/sid/ndc";
const UCUM = "http://unitsofmeasure.org";
const CODES = "https://ns.cascadeprotocol.org/codes";
const CODING = "medicationCodeableConcept.coding";

// What a copy of the dispense becomes: the node of its dispensed quantity, or of its days' supply.
function quantityOf(document) {
  const made = convert(document);
  return made.node(made.version["cascade:dispenseQuantity"]);
}
function daysSupplyOf(document) {
  const made = convert(document);
  return made.node(made.version["cascade:dispenseDaysSupply"]);
}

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

test("MedicationDispense/authorizingPrescription/reference is the record of the request it names", () => {
  const request = convert({ resourceType: "MedicationRequest", id: "medrx-atorvastatin-1" }, { facts });
  assert.deepEqual(version["cascade:authorizingPrescription"], [request.record.id]);
});

test("MedicationDispense/quantity/system of UCUM's makes the unit code a ucumUnit", () => {
  assert.deepEqual(quantityOf(source)["cascade:ucumUnit"], ["{tbl}"]);
});

test("MedicationDispense/quantity/code is the quantity's ucumUnit", () => {
  assert.deepEqual(quantityOf(change(source, "quantity.code", "mg"))["cascade:ucumUnit"], ["mg"]);
});

test("MedicationDispense/daysSupply/system of UCUM's carries the days' supply", () => {
  assert.deepEqual(daysSupplyOf(source)["cascade:ucumUnit"], ["d"]);
});

test("MedicationDispense/daysSupply/code is the days' supply's ucumUnit, one of UCUM's seven of time", () => {
  assert.deepEqual(daysSupplyOf(change(source, "daysSupply.code", "wk"))["cascade:ucumUnit"], ["wk"]);
});

test("Quantity/value of a dispense is its decimalValue, canonical, and its writtenValue, as written", () => {
  const quantity = quantityOf(change(source, "quantity.value", "030.50"));
  assert.deepEqual(quantity["cascade:decimalValue"], ["30.5^^xsd:decimal"]);
  assert.deepEqual(quantity["cascade:writtenValue"], ["030.50"]);
  assert.deepEqual(daysSupplyOf(source)["cascade:decimalValue"], ["30^^xsd:decimal"]);
  assert.equal(notes["/quantity"], undefined);
});

test("Quantity/unit of a dispense is its unitText", () => {
  assert.deepEqual(quantityOf(source)["cascade:unitText"], ["tablet"]);
  assert.deepEqual(daysSupplyOf(source)["cascade:unitText"], ["days"]);
});

test("MedicationDispense/whenPrepared is dispensePreparedTime", () => {
  assert.deepEqual(version["cascade:dispensePreparedTime"], ["2026-03-03T10:00:00Z^^xsd:dateTime"]);
  assert.equal(notes["/whenPrepared"], undefined);
});

test("MedicationDispense/whenPrepared written to the minute keeps what was written on its padded node", () => {
  const minute = convert(change(source, "whenPrepared", "2026-03-03T10:00Z"));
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

test("MedicationDispense/whenHandedOver is dispenseHandedOverTime", () => {
  assert.deepEqual(version["cascade:dispenseHandedOverTime"], ["2026-03-04^^xsd:date"]);
});

test("MedicationDispense/_whenHandedOver/extension: a data-absent-reason says why no dispenseHandedOverTime", () => {
  const reason = { url: "http://hl7.org/fhir/StructureDefinition/data-absent-reason", valueCode: "asked-declined" };
  const withoutTime = change(source, "whenHandedOver", undefined);
  const declined = convert(change(withoutTime, "_whenHandedOver", { extension: [reason] }));
  assert.deepEqual(declined.absent, { "cascade:dispenseHandedOverTime": `${CODES}/data-absent-reason/asked-declined` });
});

// What the adapter chooses, and what it reports at the place that holds what it leaves out.

test("MedicationDispense is a record of its own kind: no prescribedOrReported, no intent", () => {
  assert.deepEqual(record["rdf:type"], ["cascade:MedicationDispense"]);
  const dosed = convert(change(source, "dosageInstruction", [{ text: "Take one daily." }]));
  assert.equal(dosed.version["cascade:prescribedOrReported"], undefined);
  assert.equal(dosed.version["cascade:medicationRequestIntent"], undefined);
});

// A dispense's dosage is read as a request's dosageInstruction is, and its node is named as a request's is.
const DOSAGE = {
  text: "Take 1 tablet at night.",
  timing: { repeat: { frequency: 1, period: 1, periodUnit: "d" } },
  site: { text: "left arm" },
  doseAndRate: [{ doseQuantity: { value: 1, unit: "tablet", system: UCUM, code: "{tbl}" } }],
};

test("MedicationDispense/dosageInstruction is a structuredDosage of the dispense, as a request's is", () => {
  const made = convert(change(source, "dosageInstruction", [DOSAGE]));
  const name = made.version["cascade:structuredDosage"];
  assert.equal(name.length, 1);
  assert.match(name[0].replace(`${made.version.id}#`, ""), /^structured-dosage-[A-Za-z0-9_-]{16}$/);
  const dosage = made.node(name);
  assert.deepEqual(dosage["cascade:dosageText"], [DOSAGE.text]);
  assert.deepEqual(dosage["cascade:dosageSiteText"], ["left arm"]);
  assert.deepEqual(dosage["cascade:dosageRepeatPeriodUnit"], ["d"]);
  assert.deepEqual(made.node(dosage["cascade:dosageDoseQuantity"])["cascade:decimalValue"], ["1^^xsd:decimal"]);
  assert.equal(made.version["cascade:dosageInstructionText"], undefined);
  assert.equal(version["cascade:structuredDosage"], undefined);
});

test("MedicationDispense/dosageInstruction of two dosages that differ only in site are two nodes; the same twice is one and is reported", () => {
  const at = (text) => ({ ...DOSAGE, site: { text } });
  const apart = convert(change(source, "dosageInstruction", [at("left arm"), at("right arm")]), { facts });
  assert.equal(apart.version["cascade:structuredDosage"].length, 2);
  assert.equal(Object.values(apart.notes).some((note) => "fhirr4:dosagesIdentical" in note), false);
  const same = convert(change(source, "dosageInstruction", [DOSAGE, { ...DOSAGE }]), { facts });
  assert.equal(same.version["cascade:structuredDosage"].length, 1);
  assert.deepEqual(same.notes["/dosageInstruction/1"], { "fhirr4:dosagesIdentical": undefined });
});

test("MedicationDispense/performer and the other elements no row reads are not carried", () => {
  const elements = ["type", "statusReasonCodeableConcept", "statusReasonReference", "partOf", "context",
    "supportingInformation", "performer", "location", "destination", "receiver",
    "detectedIssue", "eventHistory"];
  let stated = source;
  for (const element of elements) stated = change(stated, element, [{ text: "x" }]);
  assert.deepEqual(convert(stated, { facts }).version, version);
});

test("MedicationDispense/subject/reference to a Group names no patient, and is reported", () => {
  const toGroup = convert(change(source, "subject.reference", "Group/g1"), { facts });
  assert.equal(toGroup.version["cascade:patient"], undefined);
  assert.deepEqual(toGroup.notes["/subject/reference"], { "fhirr4:referenceNotToAPatient": "Group/g1" });
});

test("MedicationDispense/subject/display is not carried", () => {
  const named = convert(change(source, "subject.display", "Pat Conformance"), { facts });
  assert.deepEqual(named.version, version);
});

test("MedicationDispense/daysSupply with only a system is reported at the days' supply, holding it", () => {
  const systemOnly = convert(change(source, "daysSupply", { system: UCUM }), { facts });
  assert.equal(systemOnly.version["cascade:dispenseDaysSupply"], undefined);
  assert.deepEqual(systemOnly.notes["/daysSupply"], { "fhirr4:dispenseDaysSupplyNotCarried": UCUM });
});


test("MedicationDispense/authorizingPrescription/reference with no server known and no entry's URL to read it against names none", () => {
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

// The dispense, authorized by the requests `references` name, then the entries after it, in a Bundle.
const held = (resource, urn) => ({ fullUrl: urn ?? `${SERVER}/${resource.resourceType}/${resource.id}`, resource });
const request = (id) => ({ resourceType: "MedicationRequest", id, status: "active", intent: "order" });
const URN = "urn:uuid:3c5e7a90-1d2b-4f48-a6c3-9b8d0e2f4a15";
const PRESCRIPTION = "cascade:authorizingPrescription";
const NOTE = "/resource/authorizingPrescription/0/reference";
const authorizing = (...references) => change(source, "authorizingPrescription", references.map((reference) => ({ reference })));
const bundleOf = (...entries) => ({ resourceType: "Bundle", type: "collection", entry: entries });
const authorizedBy = (dispense, ...entries) => convert(bundleOf(dispense, ...entries), { at: "/entry/0", facts });
const notNamed = (reference) => ({ "fhirr4:authorizingPrescriptionNotNamed": reference });
const rx1 = convert(request("rx-1"), { facts }).record;
const rx1Held = held(request("rx-1"));

test("MedicationDispense/authorizingPrescription/reference to a version of the request names it", () => {
  const version3 = authorizing(`${SERVER}/MedicationRequest/rx-1/_history/3`);
  const versioned = authorizedBy(held(version3), held(request("rx-1")));
  assert.deepEqual(versioned.version[PRESCRIPTION], [rx1.id]);
});

test("MedicationDispense/authorizingPrescription/reference relative, with no server known, names the request its Bundle holds", () => {
  const bundle = bundleOf(held(authorizing("MedicationRequest/rx-1")), rx1Held);
  const named = convert(bundle, { at: "/entry/0" }).version[PRESCRIPTION];
  assert.deepEqual(named, [convert(bundle, { at: "/entry/1" }).record.id]);
});

test("MedicationDispense/authorizingPrescription/reference to the urn:uuid of a request's entry names it", () => {
  const bundle = bundleOf(held(authorizing(URN)), held(request("rx-1"), URN));
  const named = convert(bundle, { at: "/entry/0", facts }).version[PRESCRIPTION];
  assert.deepEqual(named, [convert(bundle, { at: "/entry/1", facts }).record.id]);
});

test("MedicationDispense/authorizingPrescription/reference to a request held under a urn:uuid names none", () => {
  const unnamed = authorizedBy(held(authorizing("MedicationRequest/rx-1")), held(request("rx-1"), URN));
  assert.equal(unnamed.version[PRESCRIPTION], undefined);
  assert.deepEqual(unnamed.notes[NOTE], notNamed("MedicationRequest/rx-1"));
});

test("MedicationDispense/authorizingPrescription/reference to an id that two requests hold names none", () => {
  const unnamed = authorizedBy(held(authorizing("MedicationRequest/rx-1")), rx1Held, rx1Held);
  assert.equal(unnamed.version[PRESCRIPTION], undefined);
  assert.deepEqual(unnamed.notes[NOTE], notNamed("MedicationRequest/rx-1"));
});

test("MedicationDispense/authorizingPrescription/reference to a urn:uuid that two entries hold names none", () => {
  const unnamed = authorizedBy(held(authorizing(URN)), held(request("rx-1"), URN), held(request("rx-2"), URN));
  assert.equal(unnamed.version[PRESCRIPTION], undefined);
  assert.deepEqual(unnamed.notes[NOTE], notNamed(URN));
});

test("MedicationDispense/authorizingPrescription/reference to a urn:uuid that no entry holds names none", () => {
  const unnamed = authorizedBy(held(authorizing(URN)));
  assert.equal(unnamed.version[PRESCRIPTION], undefined);
  assert.deepEqual(unnamed.notes[NOTE], notNamed(URN));
});

test("MedicationDispense/authorizingPrescription/reference to the urn:uuid of a ServiceRequest names none", () => {
  const unnamed = authorizedBy(held(authorizing(URN)), held({ resourceType: "ServiceRequest", id: "sr-1" }, URN));
  assert.equal(unnamed.version[PRESCRIPTION], undefined);
  assert.deepEqual(unnamed.notes[NOTE], notNamed(URN));
});

test("MedicationDispense/authorizingPrescription/reference of '#' and an id names the request it contains", () => {
  const holder = change(authorizing("#rx-c"), "contained", [request("rx-c")]);
  const contained = convert(holder, { at: "/contained/0", facts });
  assert.deepEqual(convert(holder, { facts }).version[PRESCRIPTION], [contained.record.id]);
});

test("MedicationDispense/authorizingPrescription/reference of an absolute URL names it, from a urn entry", () => {
  const named = authorizedBy(held(authorizing(`${SERVER}/MedicationRequest/rx-1`), URN), held(request("rx-1")));
  assert.deepEqual(named.version[PRESCRIPTION], [rx1.id]);
});

test("MedicationDispense/authorizingPrescription/reference of a relative id names none, from a urn entry", () => {
  const unnamed = authorizedBy(held(authorizing("MedicationRequest/rx-1"), URN), held(request("rx-1")));
  assert.equal(unnamed.version[PRESCRIPTION], undefined);
  assert.deepEqual(unnamed.notes[NOTE], notNamed("MedicationRequest/rx-1"));
});

test("MedicationDispense/quantity with a comparator is reported at the quantity, holding the comparator", () => {
  const bounded = convert(change(source, "quantity.comparator", ">"), { facts });
  assert.equal(bounded.version["cascade:dispenseQuantity"], undefined);
  assert.deepEqual(bounded.notes["/quantity"], { "fhirr4:medicationDispenseQuantityNotCarried": ">" });
});

test("MedicationDispense/quantity/value that is no number is reported at the quantity, not carried", () => {
  const noNumber = change(source, "quantity.value", "a few");
  const note = convert(noNumber, { facts }).notes["/quantity"];
  assert.deepEqual(note, { "fhirr4:medicationDispenseQuantityNotCarried": "a few" });
  assert.equal(convert(noNumber).version["cascade:dispenseQuantity"], undefined);
});

test("MedicationDispense/quantity with no value is not carried, and is reported holding its code", () => {
  const valueless = change(source, "quantity.value", undefined);
  assert.equal(convert(valueless).version["cascade:dispenseQuantity"], undefined);
  const note = convert(valueless, { facts }).notes["/quantity"];
  assert.deepEqual(note, { "fhirr4:medicationDispenseQuantityNotCarried": "{tbl}" });
});

test("MedicationDispense/quantity with no value or code is reported holding its unit", () => {
  const unitOnly = change(source, "quantity", { unit: "tablet" });
  const note = convert(unitOnly, { facts }).notes["/quantity"];
  assert.deepEqual(note, { "fhirr4:medicationDispenseQuantityNotCarried": "tablet" });
});

test("MedicationDispense/quantity with only a system is reported holding the system", () => {
  const note = convert(change(source, "quantity", { system: UCUM }), { facts }).notes["/quantity"];
  assert.deepEqual(note, { "fhirr4:medicationDispenseQuantityNotCarried": UCUM });
});

test("MedicationDispense/daysSupply with no value is reported at the days' supply, holding its code", () => {
  const valueless = change(source, "daysSupply.value", undefined);
  assert.equal(convert(valueless).version["cascade:dispenseDaysSupply"], undefined);
  const note = convert(valueless, { facts }).notes["/daysSupply"];
  assert.deepEqual(note, { "fhirr4:dispenseDaysSupplyNotCarried": "d" });
});

test("MedicationDispense/daysSupply/value that is no number is reported, holding it", () => {
  const noNumber = convert(change(source, "daysSupply.value", "thirty"), { facts });
  assert.equal(noNumber.version["cascade:dispenseDaysSupply"], undefined);
  assert.deepEqual(noNumber.notes["/daysSupply"], { "fhirr4:dispenseDaysSupplyNotCarried": "thirty" });
});

test("MedicationDispense/daysSupply with a value and a unit only is reported, holding the unit", () => {
  const unitOnly = convert(change(source, "daysSupply", { value: 30, unit: "days" }), { facts });
  assert.deepEqual(unitOnly.notes["/daysSupply"], { "fhirr4:dispenseDaysSupplyNotCarried": "days" });
});

test("MedicationDispense/daysSupply with only a value is reported, holding nothing", () => {
  const valueOnly = convert(change(source, "daysSupply", { value: 30 }), { facts });
  assert.equal(valueOnly.version["cascade:dispenseDaysSupply"], undefined);
  assert.deepEqual(valueOnly.notes["/daysSupply"], { "fhirr4:dispenseDaysSupplyNotCarried": undefined });
});

test("MedicationDispense/quantity/value beyond twenty digits is reported at the quantity, not carried", () => {
  const huge = convert(change(source, "quantity.value", 1e30), { facts });
  assert.equal(huge.version["cascade:dispenseQuantity"], undefined);
  assert.deepEqual(huge.notes["/quantity"], { "fhirr4:medicationDispenseQuantityNotCarried": "1e+30" });
});

test("MedicationDispense/daysSupply/value beyond twenty digits after the point is reported, not carried", () => {
  const tiny = convert(change(source, "daysSupply.value", 1e-30), { facts });
  assert.equal(tiny.version["cascade:dispenseDaysSupply"], undefined);
  assert.deepEqual(tiny.notes["/daysSupply"], { "fhirr4:dispenseDaysSupplyNotCarried": "1e-30" });
});

test("MedicationDispense/whenPrepared that is no date is reported, not carried", () => {
  const nonsense = convert(change(source, "whenPrepared", "2026-04-31"), { facts });
  assert.equal(nonsense.version["cascade:dispensePreparedTime"], undefined);
  assert.deepEqual(nonsense.notes["/whenPrepared"], { "fhirr4:dateNotCarried": "2026-04-31" });
});

test("MedicationDispense/quantity/code in a system other than UCUM's is reported as outside UCUM", () => {
  const other = convert(change(source, "quantity.system", "http://example.org/units"), { facts });
  assert.equal(quantityOf(change(source, "quantity.system", "http://example.org/units"))["cascade:ucumUnit"], undefined);
  assert.deepEqual(other.notes["/quantity/code"], { "fhirr4:doseUnitCodeOutsideUcum": "{tbl}" });
});

test("MedicationDispense/daysSupply with a comparator is reported at the days' supply, holding the comparator", () => {
  const bounded = convert(change(source, "daysSupply.comparator", "<"), { facts });
  assert.equal(bounded.version["cascade:dispenseDaysSupply"], undefined);
  assert.deepEqual(bounded.notes["/daysSupply"], { "fhirr4:dispenseDaysSupplyNotCarried": "<" });
});

test("MedicationDispense/daysSupply in a code that is no unit of time is reported, holding the code", () => {
  const mass = convert(change(source, "daysSupply.code", "mg"), { facts });
  assert.equal(mass.version["cascade:dispenseDaysSupply"], undefined);
  assert.deepEqual(mass.notes["/daysSupply"], { "fhirr4:dispenseDaysSupplyNotCarried": "mg" });
});

test("MedicationDispense/daysSupply in a system other than UCUM's is reported, holding the system", () => {
  const other = convert(change(source, "daysSupply.system", "http://example.org/units"), { facts });
  assert.equal(other.version["cascade:dispenseDaysSupply"], undefined);
  assert.deepEqual(other.notes["/daysSupply"], { "fhirr4:dispenseDaysSupplyNotCarried": "http://example.org/units" });
});

test("MedicationDispense/whenHandedOver that is no date is reported, not carried", () => {
  const nonsense = convert(change(source, "whenHandedOver", "yesterday"), { facts });
  assert.equal(nonsense.version["cascade:dispenseHandedOverTime"], undefined);
  assert.deepEqual(nonsense.notes["/whenHandedOver"], { "fhirr4:dateNotCarried": "yesterday" });
});

// A dispense contained in a request, read at its place in it.
const dispense = { ...source, id: "contained-dispense" };
const holder = { resourceType: "MedicationRequest", id: "holder", contained: [dispense] };
const AT = { at: "/contained/0", facts };
const ELSEWHERE = "https://other.example/fhir/MedicationRequest/medrx-1";

test("MedicationDispense contained in another resource is read at its place in it, as one on its own is", () => {
  const contained = convert(holder, AT);
  assert.deepEqual(contained.version["cascade:dispensePreparedTime"], ["2026-03-03T10:00:00Z^^xsd:dateTime"]);
});

test("MedicationDispense contained in another resource has its quantity's comparator reported at its place", () => {
  const bounded = convert(change(holder, "contained[0].quantity.comparator", ">"), { facts });
  assert.deepEqual(bounded.notes["/contained/0/quantity"], { "fhirr4:medicationDispenseQuantityNotCarried": ">" });
});

test("MedicationDispense contained in another resource names its prescription as one on its own does", () => {
  const prescribing = convert({ resourceType: "MedicationRequest", id: "medrx-atorvastatin-1" }, { facts });
  assert.deepEqual(convert(holder, AT).version["cascade:authorizingPrescription"], [prescribing.record.id]);
});

test("MedicationDispense contained in another resource reports a prescription of another server at its place", () => {
  const unnamed = convert(change(holder, "contained[0].authorizingPrescription[0].reference", ELSEWHERE), { facts });
  const note = unnamed.notes["/contained/0/authorizingPrescription/0/reference"];
  assert.deepEqual(note, { "fhirr4:authorizingPrescriptionNotNamed": ELSEWHERE });
});

// Why a dispense was not performed, what kind of dispensing event it was, and who performed it.
const ABSENT_REASON = "http://terminology.hl7.org/CodeSystem/data-absent-reason";
const ACT_CODE = "http://terminology.hl7.org/CodeSystem/v3-ActCode";
const SNOMED = "http://snomed.info/sct";
const OTHER_SYSTEM = "http://example.org/reasons";
const PERFORMER_FUNCTION = "http://terminology.hl7.org/CodeSystem/medicationdispense-performer-function";
const CODING_NOT_CARRIED = "fhirr4:codingNotCarried";
const ABSENT_REASON_NOT_CARRIED = "fhirr4:absentReasonNotCarried";
const STATUS_REASON_REFERENCE_NOT_CARRIED = "fhirr4:statusReasonReferenceNotCarried";
const NOT_NAMED = "fhirr4:linkedRecordNotNamed";
const KIND_NOT_CARRIED = "fhirr4:participantKindNotCarried";
const PARTICIPANT_NOT_CARRIED = "fhirr4:participantNotCarried";
const participants = (made) => (made.version["cascade:performer"] ?? []).map((id) => made.node(id));
const notDone = (name, value) => convert(change(change(source, "status", "cancelled"), name, value), { facts });
const typedAs = (type) => convert(change(source, "type", type), { facts });
const performedBy = (...performers) => convert(change(source, "performer", performers), { facts });
const actor = (reference, function_) => ({ ...(function_ && { function: function_ }), actor: { reference } });
const pharmacy = convert({ resourceType: "Organization", id: "org-pharmacy-1" }, { facts });

test("MedicationDispense/statusReasonCodeableConcept/text is statusReasonText, and its codings a statusReasonCode and a statusReasonCodeInOtherSystem", () => {
  const stopped = notDone("statusReasonCodeableConcept", {
    text: "Out of stock",
    coding: [{ system: SNOMED, code: "182868002" }, { system: OTHER_SYSTEM, code: "outofstock" }],
  });
  assert.deepEqual(stopped.version["cascade:statusReasonText"], ["Out of stock"]);
  assert.deepEqual(stopped.version["cascade:statusReasonCode"], ["http://snomed.info/id/182868002"]);
  assert.deepEqual(stopped.version["cascade:statusReasonCodeInOtherSystem"], [`outofstock^^${OTHER_SYSTEM}`]);
  for (const term of ["statusReasonText", "statusReasonCode", "statusReasonCodeInOtherSystem"]) assert.equal(version[`cascade:${term}`], undefined, term);
});

test("MedicationDispense/statusReasonCodeableConcept: a blank text, a blank code, a code with no system and an absence coding are carried as none, and reported", () => {
  const made = notDone("statusReasonCodeableConcept", { text: " ", coding: [{ system: SNOMED, code: " " }, { code: "LA" }, { system: ABSENT_REASON, code: "unknown" }] });
  for (const term of ["statusReasonText", "statusReasonCode", "statusReasonCodeInOtherSystem"]) assert.equal(made.version[`cascade:${term}`], undefined, term);
  assert.deepEqual(made.notes["/statusReasonCodeableConcept/coding/0/code"], { [CODING_NOT_CARRIED]: " " });
  assert.deepEqual(made.notes["/statusReasonCodeableConcept/coding/1/code"], { [CODING_NOT_CARRIED]: "LA" });
  assert.deepEqual(made.notes["/statusReasonCodeableConcept/coding/2/code"], { [ABSENT_REASON_NOT_CARRIED]: "unknown" });
});

test("MedicationDispense/statusReasonCodeableConcept/extension: a data-absent-reason is reported by its URL beside the text, and by its place alone", () => {
  const reason = { url: "http://hl7.org/fhir/StructureDefinition/data-absent-reason", valueCode: "unknown" };
  const beside = change(change(source, "status", "cancelled"), "statusReasonCodeableConcept", { text: "Out of stock", extension: [reason] });
  assert.deepEqual(convert(beside, { facts }).version["cascade:statusReasonText"], ["Out of stock"]);
  assert.deepEqual(notCarried(beside)[reason.url], { count: 1, first: "/statusReasonCodeableConcept/extension/0" });
  const alone = change(change(source, "status", "cancelled"), "statusReasonCodeableConcept", { extension: [reason] });
  assert.equal(convert(alone, { facts }).version["cascade:statusReasonText"], undefined);
  assert.deepEqual(notCarried(alone)["MedicationDispense/statusReasonCodeableConcept"], { count: 1, first: "/statusReasonCodeableConcept" });
});

test("MedicationDispense/statusReasonReference is reported at its place, holding the reference, and nothing is written for it", () => {
  const made = notDone("statusReasonReference", { reference: "DetectedIssue/di-1", display: "Interaction" });
  for (const term of ["statusReasonText", "statusReasonCode", "statusReasonCodeInOtherSystem"]) assert.equal(made.version[`cascade:${term}`], undefined, term);
  assert.deepEqual(made.notes["/statusReasonReference"], { [STATUS_REASON_REFERENCE_NOT_CARRIED]: "DetectedIssue/di-1" });
});

test("MedicationDispense/type/text is dispenseTypeText, and its codings are a dispenseTypeCode and a dispenseTypeCodeInOtherSystem", () => {
  const partial = typedAs({ text: "Partial fill", coding: [{ system: ACT_CODE, code: "FFP", display: "First Fill - Part Fill" }, { system: SNOMED, code: "182868002" }] });
  assert.deepEqual(partial.version["cascade:dispenseTypeText"], ["Partial fill"]);
  assert.deepEqual(partial.version["cascade:dispenseTypeCodeInOtherSystem"], [`FFP^^${ACT_CODE}`]);
  assert.deepEqual(partial.version["cascade:dispenseTypeCode"], ["http://snomed.info/id/182868002"]);
  for (const term of ["dispenseTypeText", "dispenseTypeCode", "dispenseTypeCodeInOtherSystem"]) assert.equal(version[`cascade:${term}`], undefined, term);
});

test("MedicationDispense/type without text states no dispenseTypeText: a coding's display is not its words, a blank text is none", () => {
  assert.equal(typedAs({ coding: [{ system: ACT_CODE, code: "FFP", display: "First Fill - Part Fill" }] }).version["cascade:dispenseTypeText"], undefined);
  assert.equal(typedAs({ text: " " }).version["cascade:dispenseTypeText"], undefined);
});

test("MedicationDispense/type/coding: a blank code, a code with no system and an absence coding are reported, not carried", () => {
  const made = typedAs({ coding: [{ system: ACT_CODE, code: " " }, { code: "FFP" }, { system: ABSENT_REASON, code: "unknown" }] });
  for (const term of ["dispenseTypeCode", "dispenseTypeCodeInOtherSystem"]) assert.equal(made.version[`cascade:${term}`], undefined, term);
  assert.deepEqual(made.notes["/type/coding/0/code"], { [CODING_NOT_CARRIED]: " " });
  assert.deepEqual(made.notes["/type/coding/1/code"], { [CODING_NOT_CARRIED]: "FFP" });
  assert.deepEqual(made.notes["/type/coding/2/code"], { [ABSENT_REASON_NOT_CARRIED]: "unknown" });
});

test("MedicationDispense/performer/actor that is an Organization is who the dispense is attributed to", () => {
  const made = performedBy(actor("Organization/org-pharmacy-1"));
  assert.deepEqual(made.version["prov:wasAttributedTo"], [pharmacy.record.id]);
  assert.equal(made.notes["/performer/0/actor/reference"], undefined);
  assert.equal(version["prov:wasAttributedTo"], undefined);
});

test("MedicationDispense/performer/actor that is a Practitioner is a performer; a role the document lacks, a Patient, a Device and a RelatedPerson are reported", () => {
  const references = ["Practitioner/p1", "PractitionerRole/pr1", "Patient/pat1", "Device/d1", "RelatedPerson/rp1"];
  const made = performedBy(...references.map((reference) => actor(reference)));
  assert.equal(made.version["prov:wasAttributedTo"], undefined);
  assert.equal(participants(made).length, 1);
  assert.equal(made.notes["/performer/0/actor/reference"], undefined);
  assert.deepEqual(made.notes["/performer/1/actor/reference"], { [NOT_NAMED]: "PractitionerRole/pr1" });
  [2, 3, 4].forEach((place) => assert.deepEqual(made.notes[`/performer/${place}/actor/reference`], { [KIND_NOT_CARRIED]: references[place] }));
});

test("MedicationDispense/performer/actor that is no Organization leaves the Organization beside it attributing", () => {
  const made = performedBy(actor("Practitioner/p1"), actor("Organization/org-pharmacy-1"));
  assert.deepEqual(made.version["prov:wasAttributedTo"], [pharmacy.record.id]);
  assert.equal(participants(made).length, 2);
});

test("MedicationDispense/performer that name two Organizations attribute the dispense to none: each is a performer", () => {
  const made = performedBy(actor("Organization/org-pharmacy-1"), actor("Organization/org-pharmacy-2"));
  assert.equal(made.version["prov:wasAttributedTo"], undefined);
  assert.equal(participants(made).length, 2);
});

test("MedicationDispense/performer that name one Organization twice attribute the dispense to it, once", () => {
  const made = performedBy(actor("Organization/org-pharmacy-1"), actor(`${SERVER}/Organization/org-pharmacy-1/_history/2`));
  assert.deepEqual(made.version["prov:wasAttributedTo"], [pharmacy.record.id]);
  assert.equal(made.notes["/performer/0/actor/reference"], undefined);
  assert.equal(made.notes["/performer/1/actor/reference"], undefined);
});

test("MedicationDispense/performer/actor that is an Organization of another server, a contained one with no name, or of no known server is reported", () => {
  const elsewhere = "https://other.example/fhir/Organization/org-pharmacy-1";
  const other = performedBy(actor(elsewhere));
  assert.equal(other.version["prov:wasAttributedTo"], undefined);
  assert.deepEqual(other.notes["/performer/0/actor/reference"], { [NOT_NAMED]: elsewhere });
  const contained = convert(change(change(source, "contained", [{ resourceType: "Organization", id: "lab" }]), "performer", [actor("#lab")]), { facts });
  assert.equal(contained.version["prov:wasAttributedTo"], undefined);
  assert.deepEqual(contained.notes["/performer/0/actor"], { [PARTICIPANT_NOT_CARRIED]: "#lab" });
  const unknown = convert(change(source, "performer", [actor("Organization/org-pharmacy-1")]));
  assert.equal(unknown.version["prov:wasAttributedTo"], undefined);
  assert.deepEqual(unknown.notes["/performer/0/actor/reference"], { [NOT_NAMED]: "Organization/org-pharmacy-1" });
});

test("MedicationDispense/performer/actor with no reference is a performer by its display: an organization's where its type says so", () => {
  const made = performedBy({ actor: { type: "Organization", display: "Meridian Pharmacy" } }, { actor: { display: "Someone" } });
  assert.equal(made.version["prov:wasAttributedTo"], undefined);
  const names = participants(made).map((node) => [node["cascade:participantOrganizationName"]?.[0], node["foaf:name"]?.[0]]);
  assert.deepEqual(names.sort(), [["Meridian Pharmacy", undefined], [undefined, "Someone"]].sort());
});

test("MedicationDispense/performer/actor with only an identifier is reported at the actor, holding the identifier's value", () => {
  const made = performedBy({ actor: { identifier: { system: "http://hl7.org/fhir/sid/us-npi", value: "1234567893" } } });
  assert.equal(made.version["prov:wasAttributedTo"], undefined);
  assert.deepEqual(made.notes["/performer/0/actor"], { [PARTICIPANT_NOT_CARRIED]: "1234567893" });
});

test("MedicationDispense/performer/function is the participant's participantTypeCode", () => {
  const made = performedBy(
    actor("Organization/org-pharmacy-1", { text: "Dispensing pharmacy", coding: [{ system: PERFORMER_FUNCTION, code: "packager" }] }),
    actor("Practitioner/p1", { coding: [{ system: PERFORMER_FUNCTION, code: "checker" }] }),
  );
  assert.deepEqual(made.version["prov:wasAttributedTo"], [pharmacy.record.id]);
  const types = participants(made).map((node) => node["cascade:participantTypeCode"]?.[0]);
  assert.deepEqual(types.sort(), [`checker^^${PERFORMER_FUNCTION}`, `packager^^${PERFORMER_FUNCTION}`]);
});

test("MedicationDispense/performer of a dispense is a performer, and its actor's reference and display are read", () => {
  const left = notCarried(change(source, "performer", [{ actor: { reference: "Organization/org-pharmacy-1", display: "Meridian Pharmacy" } }]), { facts });
  assert.equal(left["MedicationDispense/performer"], undefined);
  assert.equal(left["MedicationDispense/performer/actor/reference"], undefined);
  assert.equal(left["MedicationDispense/performer/actor/display"], undefined);
});

test("MedicationDispense/note/text is addedNoteText, for every note", () => {
  const noted = convert(change(source, "note", [{ text: "Take with food." }, { text: "Ask again." }]), { facts });
  assert.deepEqual(noted.version["cascade:addedNoteText"], ["Ask again.", "Take with food."]);
});

test("MedicationDispense/note/text of a wrong JSON type, or empty, is reported and writes no addedNoteText", () => {
  for (const value of ["x", [{ text: 7 }], [{ text: "" }]]) {
    const conversion = convert(change(source, "note", value), { facts });
    assert.equal(conversion.version["cascade:addedNoteText"], undefined, JSON.stringify(value));
    assert.ok(Object.keys(conversion.notes).some((place) => place.startsWith("/note")), JSON.stringify(value));
  }
});

test("MedicationDispense/identifier is a dcterms:identifier typed by its system; with none it is reported", () => {
  const identified = convert(change(source, "identifier", [{ system: "urn:example", value: "RX-1" }, { value: "RX-2" }]), { facts });
  assert.deepEqual(identified.version["dcterms:identifier"], ["RX-1^^urn:example"]);
  assert.deepEqual(identified.notes["/identifier/1"], { "fhirr4:businessIdentifierNotCarried": "RX-2" });
});

test("MedicationDispense/category is a medicationCategory typed by its system", () => {
  const system = "http://terminology.hl7.org/CodeSystem/medicationdispense-category";
  const made = convert({ ...source, category: { coding: [{ system, code: "community" }] } }, { facts });
  assert.deepEqual(made.version["cascade:medicationCategory"], [`community^^${system}`]);
});

test("MedicationDispense/substitution that was not made keeps its type and every reason", () => {
  const act = "http://terminology.hl7.org/CodeSystem/v3-ActCode";
  const substitution = {
    wasSubstituted: false,
    type: { coding: [{ system: act, code: "G" }] },
    reason: [{ text: "Patient declined" }, { text: "Out of stock" }],
  };
  const made = convert({ ...source, substitution }, { facts });
  const node = made.node(made.version["cascade:dispensedSubstitution"]);
  assert.deepEqual(node["cascade:wasSubstituted"], ["false^^xsd:boolean"]);
  assert.deepEqual(node["cascade:substitutionTypeCodeInOtherSystem"], [`G^^${act}`]);
  assert.deepEqual(node["cascade:substitutionReasonText"], ["Out of stock", "Patient declined"]);
});

test("MedicationDispense/substitution with no wasSubstituted is no node, and is reported", () => {
  const made = convert({ ...source, substitution: { reason: [{ text: "Formulary" }] } }, { facts });
  assert.equal(made.version["cascade:dispensedSubstitution"], undefined);
  assert.ok("/substitution" in made.notes);
});

test("MedicationDispense/performer/actor is a participant by performer: its name and its practitioner", () => {
  const made = convert(change(source, "performer", [{ actor: { reference: "Practitioner/p9", display: "Dr. Ana Reyes" } }]), { facts });
  const participant = made.node(made.version["cascade:performer"]);
  assert.deepEqual(participant["foaf:name"], ["Dr. Ana Reyes"]);
  assert.equal(participant["cascade:participantPractitioner"]?.length, 1);
});

test("MedicationDispense/receiver is a participant by medicationReceiver: its name and its practitioner", () => {
  const made = convert(change(source, "receiver", [{ reference: "Practitioner/p9", display: "Dr. Ana Reyes" }]), { facts });
  const participant = made.node(made.version["cascade:medicationReceiver"]);
  assert.deepEqual(participant["foaf:name"], ["Dr. Ana Reyes"]);
  assert.equal(participant["cascade:participantPractitioner"]?.length, 1);
});

test("MedicationDispense/substitution/responsibleParty is a participant of the substitution", () => {
  const substitution = { wasSubstituted: true, responsibleParty: [{ reference: "Practitioner/p9", display: "Dr. Ana Reyes" }] };
  const made = convert(change(source, "substitution", substitution), { facts });
  const node = made.node(made.version["cascade:dispensedSubstitution"]);
  const participant = made.node(node["cascade:substitutionResponsibleParty"]);
  assert.deepEqual(participant["foaf:name"], ["Dr. Ana Reyes"]);
});

test("MedicationDispense/location is locationName: the reference's display", () => {
  const made = convert(change(source, "location", { display: "Larkspur Clinic, Room 3" }), { facts });
  assert.deepEqual(made.version["cascade:locationName"], ["Larkspur Clinic, Room 3"]);
});

test("MedicationDispense/context is cascade:encounter, whether or not the document holds the visit", () => {
  const made = convert(change(source, "context", { reference: "Encounter/gone" }), { facts });
  assert.equal(made.version["cascade:encounter"]?.length, 1);
});

test("MedicationDispense/substitution refused whole holds its type and every reason", () => {
  const act = "http://terminology.hl7.org/CodeSystem/v3-ActCode";
  const substitution = { type: { coding: [{ system: act, code: "G" }] }, reason: [{ text: "Patient declined" }, { text: "Out of stock" }] };
  const made = convert({ ...source, substitution }, { facts });
  assert.deepEqual(made.notes["/substitution"], { "fhirr4:substitutionNotCarried": "G; Patient declined; Out of stock" });
});

// STU3: "True if the dispense was not performed for some reason", hl7.org/fhir/STU3/medicationdispense-definitions.html.
// HL7's map to R4 gives it no status, only an extension, read 2027-01-01.
test("MedicationDispense/notDone of true, as STU3 says it did not happen, is reported; of false it says nothing", () => {
  const notDoneOf = (value) => convert(change(source, "notDone", value), { facts }).notes["/notDone"];
  assert.deepEqual(notDoneOf(true), { "fhirr4:notDoneNotCarried": "true" });
  assert.equal(notDoneOf(false), undefined);
});
