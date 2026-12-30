// How each field of a FHIR Medication is carried: a test for each field, its name starting with
// the field. A Medication is no record: a request, a statement or a dispense that names it carries its name and codes.
// `source` is a Bundle of a request (entry 0) naming a Medication (entry 1); a test that needs the document to differ
// converts a copy with that one place changed, and reads the request, the record at "/entry/0".
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { change, convert, reportedWithoutRecord } from "./small-tests.mjs";

const source = JSON.parse(readFileSync(new URL("./medication.json", import.meta.url), "utf8"));
const facts = "fixtures/facts/meridian.ttl";
const { version, notes } = convert(source, { at: "/entry/0", facts });
const REFERENCE = "entry[0].resource.medicationReference.reference";
const CODING = "entry[1].resource.code.coding";
const CODES = "https://ns.cascadeprotocol.org/codes";

// What a copy of the Bundle makes of its request, the record at "/entry/0".
const requestOf = (document) => convert(document, { at: "/entry/0", facts });

test("Medication/id: a request naming Medication/<id> carries that Medication's name and codes", () => {
  assert.deepEqual(version["cascade:drugName"], ["Lipitor 10 mg tablet"]);
  const other = requestOf(change(source, "entry[1].resource.id", "med-other"));
  assert.equal(other.version["cascade:drugName"], undefined);
});

test("Medication/id: a reference to one of its versions names the Medication", () => {
  const versioned = requestOf(change(source, REFERENCE, "Medication/med-lipitor-10/_history/2"));
  assert.deepEqual(versioned.version["cascade:drugName"], ["Lipitor 10 mg tablet"]);
});

test("Medication/id: a contained Medication is named by # and its id, within the request that contains it", () => {
  const lipitor = { resourceType: "Medication", id: "m1", code: { text: "Contained Lipitor" } };
  const request = { ...source.entry[0].resource, medicationReference: { reference: "#m1" }, contained: [lipitor] };
  assert.deepEqual(convert(request).version["cascade:drugName"], ["Contained Lipitor"]);
});

test("Medication/id: an id that two Medications hold names none", () => {
  const twice = requestOf(change(source, "entry", [...source.entry, source.entry[1]]));
  assert.equal(twice.version["cascade:drugName"], undefined);
});

const twice = change(source, "entry", [...source.entry, source.entry[1]]);
const elsewhere = { fullUrl: "https://fhir.riverside.example/fhir/Medication/med-lipitor-10", resource: source.entry[1].resource };

test("Medication/id: an id that two Medications hold is reported at the reference that names it", () => {
  const reported = { "fhirr4:medicationReferenceUnresolved": source.entry[0].resource.medicationReference.reference };
  assert.deepEqual(requestOf(twice).notes["/resource/medicationReference/reference"], reported);
});

test("Medication/id: an id that two Medications hold leaves each Medication reported as no record", () => {
  const reported = { "/resource": { "fhirr4:resourceTypeNotMapped": "Medication" } };
  assert.deepEqual(reportedWithoutRecord(twice, { at: "/entry/1", facts }), reported);
  assert.deepEqual(reportedWithoutRecord(twice, { at: "/entry/2", facts }), reported);
});

test("Medication/id: an id that a Medication of another server holds too names none", () => {
  assert.equal(requestOf(change(source, "entry", [...source.entry, elsewhere])).version["cascade:drugName"], undefined);
});

test("Medication/code/coding/system decides the property: RxNorm, NDC, any other", () => {
  assert.deepEqual(version["cascade:rxNormCode"], [`${CODES}/rxnorm/617312`]);
  assert.deepEqual(version["cascade:ndcCode"], [`${CODES}/ndc11/00071015523`]);
  assert.deepEqual(version["cascade:medicationCodeInOtherSystem"], ["329528005^^http://snomed.info/sct"]);
});

test("Medication/code/coding/code is the code, trimmed of whitespace", () => {
  const padded = requestOf(change(source, `${CODING}[0].code`, " 617312 "));
  assert.deepEqual(padded.version["cascade:rxNormCode"], [`${CODES}/rxnorm/617312`]);
});

test("Medication/code/coding/display is drugName when there is no text: the first display", () => {
  const untexted = change(source, "entry[1].resource.code.text", undefined);
  assert.deepEqual(requestOf(untexted).version["cascade:drugName"], ["atorvastatin calcium 10 MG Oral Tablet"]);
  const firstWithout = change(untexted, `${CODING}[0].display`, undefined);
  assert.deepEqual(requestOf(firstWithout).version["cascade:drugName"], ["Lipitor 10 MG Oral Tablet"]);
});

test("Medication/code/text is drugName, before any display", () => {
  assert.deepEqual(version["cascade:drugName"], ["Lipitor 10 mg tablet"]);
});

test("Medication/code/coding/display of a null flavor names no drug, under any of its URIs", () => {
  const systems = ["http://terminology.hl7.org/CodeSystem/v3-NullFlavor", "http://hl7.org/fhir/v3/NullFlavor", "urn:oid:2.16.840.1.113883.5.1008", "http://terminology.hl7.org/CodeSystem/data-absent-reason"];
  for (const system of systems) {
    const code = { coding: [{ system, code: "UNK", display: "Unknown" }] };
    assert.equal(requestOf(change(source, "entry[1].resource.code", code)).version["cascade:drugName"], undefined, system);
    const own = change(source, "entry[0].resource.medicationCodeableConcept", code);
    assert.deepEqual(requestOf(own).version["cascade:drugName"], ["Lipitor 10 mg tablet"], system);
  }
});

// What the adapter chooses, and what it reports at the place that holds what it leaves out.

test("A reference to the fullUrl of a Medication's entry names that Medication, whatever its id", () => {
  const url = source.entry[1].fullUrl;
  const byUrl = change(change(source, REFERENCE, url), "entry[1].resource.id", "med-other");
  assert.deepEqual(requestOf(byUrl).version["cascade:drugName"], ["Lipitor 10 mg tablet"]);
});

test("The request's own medicationCodeableConcept/text is drugName, before the Medication's code/text", () => {
  const texted = change(source, "entry[0].resource.medicationCodeableConcept", { text: "Own name" });
  assert.deepEqual(requestOf(texted).version["cascade:drugName"], ["Own name"]);
});

test("MedicationRequest/medicationReference/reference that names no Medication is reported, no name", () => {
  const unresolved = requestOf(change(source, REFERENCE, "Medication/other"));
  const note = unresolved.notes["/resource/medicationReference/reference"];
  assert.deepEqual(note, { "fhirr4:medicationReferenceUnresolved": "Medication/other" });
  assert.equal(notes["/resource/medicationReference/reference"], undefined);
});

test("Medication/identifier is not carried", () => {
  const identified = { resourceType: "Medication", id: "m1", code: { text: "Lipitor" }, identifier: [{ value: "m-77" }] };
  const bare = { ...identified, identifier: undefined };
  const request = { ...source.entry[0].resource, medicationReference: { reference: "#m1" } };
  const converted = convert({ ...request, contained: [identified] }, { facts });
  assert.deepEqual(converted.version, convert({ ...request, contained: [bare] }, { facts }).version);
});

test("Medication/code/coding with no system or no code is reported where a request names the Medication", () => {
  const lipitor = { resourceType: "Medication", id: "m1", code: { coding: [{ code: "617312" }, { system: "urn:x" }] } };
  const request = { ...source.entry[0].resource, medicationReference: { reference: "#m1" }, contained: [lipitor] };
  const coded = convert(request, { facts });
  assert.deepEqual(coded.notes["/contained/0/code/coding/0/code"], { "fhirr4:codingNotCarried": "617312" });
  assert.deepEqual(coded.notes["/contained/0/code/coding/1/system"], { "fhirr4:codingNotCarried": "urn:x" });
});

test("Medication/code/coding with no system is reported at the Medication's entry, which is no record", () => {
  const noSystem = change(source, CODING, [{ code: "617312" }]);
  const reported = reportedWithoutRecord(noSystem, { at: "/entry/1", facts });
  assert.deepEqual(reported["/resource/code/coding/0/code"], { "fhirr4:codingNotCarried": "617312" });
});

// What the named Medication says of the product itself, written on the version that names it. A Medication
// is no record, so what is not carried of it is reported at the Medication.

const UCUM = "http://unitsofmeasure.org";
const SNOMED = "http://snomed.info/sct";
const ABSENT = "http://terminology.hl7.org/CodeSystem/data-absent-reason";
const mg = (value) => ({ value, unit: "mg", system: UCUM, code: "mg" });
const PRODUCT = {
  form: { text: "Tablet", coding: [{ system: SNOMED, code: "385055001" }] },
  ingredient: [
    { itemCodeableConcept: { text: "Atorvastatin calcium" }, isActive: true, strength: { numerator: mg(10), denominator: { value: 1, unit: "tablet" } } },
    { itemCodeableConcept: { text: "Lactose" }, isActive: false },
  ],
  batch: { lotNumber: "B-5521", expirationDate: "2027-09-30" },
  amount: { numerator: { value: 30, unit: "tablet" }, denominator: { value: 1, unit: "bottle" } },
};
const producing = (members) => ({ ...source, entry: [source.entry[0], { ...source.entry[1], resource: { ...source.entry[1].resource, ...members } }] });
const made = requestOf(producing(PRODUCT));
const ingredients = () => made.version["cascade:ingredient"].map((id) => made.node(id));
const called = (name) => ingredients().find((held) => held["cascade:ingredientText"]?.[0] === name);
const medicationNotes = (members, at = "/entry/1") => {
  const bundle = producing(members);
  return reportedWithoutRecord(bundle, { at, facts });
};

test("Medication/form is the medicationFormText and code of the version that names it", () => {
  assert.deepEqual(made.version["cascade:medicationFormText"], ["Tablet"]);
  assert.deepEqual(made.version["cascade:medicationFormCode"], ["http://snomed.info/id/385055001"]);
  assert.equal(version["cascade:medicationFormText"], undefined);
});

test("Medication/ingredient is a node with its name, whether it is active, and its strength as two quantities", () => {
  const active = called("Atorvastatin calcium");
  assert.deepEqual(active["cascade:ingredientIsActive"], ["true^^xsd:boolean"]);
  assert.deepEqual(made.node(active["cascade:ingredientStrengthNumerator"])["cascade:ucumUnit"], ["mg"]);
  assert.deepEqual(made.node(active["cascade:ingredientStrengthDenominator"])["cascade:unitText"], ["tablet"]);
  assert.deepEqual(called("Lactose")["cascade:ingredientIsActive"], ["false^^xsd:boolean"]);
});

test("Medication/ingredient/itemReference to a Substance is named by its display, and links no record", () => {
  const referred = requestOf(producing({ ingredient: [{ itemReference: { reference: "Substance/s1", display: "Talc" } }] }));
  assert.deepEqual(referred.node(referred.version["cascade:ingredient"])["cascade:ingredientText"], ["Talc"]);
});

test("Medication/ingredient that names nothing is no node, and is reported at the Medication", () => {
  const unnamed = { ingredient: [{ isActive: true }] };
  assert.equal(requestOf(producing(unnamed)).version["cascade:ingredient"], undefined);
  assert.ok("/resource/ingredient/0" in medicationNotes(unnamed));
});

test("Medication/ingredient/strength with one part is carried in neither, and is reported at the Medication", () => {
  const half = { ingredient: [{ itemCodeableConcept: { text: "Talc" }, strength: { numerator: mg(10) } }] };
  const kept = requestOf(producing(half));
  assert.equal(kept.node(kept.version["cascade:ingredient"])["cascade:ingredientStrengthNumerator"], undefined);
  assert.deepEqual(medicationNotes(half)["/resource/ingredient/0/strength/numerator"], { "fhirr4:ratioNotCarried": "10" });
});

test("Medication/batch is one node of the lot number and the expiration date", () => {
  const batch = made.node(made.version["cascade:batch"]);
  assert.deepEqual(batch["cascade:batchLotNumber"], ["B-5521"]);
  assert.deepEqual(batch["cascade:batchExpirationDate"], ["2027-09-30^^xsd:date"]);
});

test("Medication/batch with a blank lot number and nothing else is no node, and is reported", () => {
  const blank = { batch: { lotNumber: " " } };
  assert.equal(requestOf(producing(blank)).version["cascade:batch"], undefined);
  assert.ok("/resource/batch/lotNumber" in medicationNotes(blank));
});

test("Medication/amount is the package amount, a numerator and a denominator of the version", () => {
  assert.deepEqual(made.node(made.version["cascade:medicationPackageAmountNumerator"])["cascade:writtenValue"], ["30"]);
  assert.deepEqual(made.node(made.version["cascade:medicationPackageAmountDenominator"])["cascade:unitText"], ["bottle"]);
});

test("Medication/form that only says why it is unknown is a value absent for a reason", () => {
  const unknown = requestOf(producing({ form: { coding: [{ system: ABSENT, code: "unknown" }] } }));
  assert.deepEqual(unknown.absent["cascade:medicationFormCode"], `${CODES}/data-absent-reason/unknown`);
});

test("Medication/manufacturer is the manufacturer of the version that names the Medication", () => {
  const made = requestOf(change(source, "entry[1].resource.manufacturer", { display: "Harrow Pharma" }));
  const participant = made.node(made.version["cascade:manufacturer"]);
  assert.deepEqual(participant["cascade:participantOrganizationName"], ["Harrow Pharma"]);
  assert.equal(participant["foaf:name"], undefined);
});
