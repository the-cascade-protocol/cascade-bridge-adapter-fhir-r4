// How each field of a FHIR Specimen is carried: a test for each field, its name starting with the field.
import assert from "node:assert/strict";
import { test } from "node:test";
import { change, convert } from "./small-tests.mjs";

const facts = "fixtures/facts/meridian.ttl";
const SNOMED = "http://snomed.info/sct";
const LOCAL = "http://example.org/specimens";
const DAR = "http://terminology.hl7.org/CodeSystem/data-absent-reason";
const UNKNOWN = "https://ns.cascadeprotocol.org/codes/data-absent-reason/unknown";
const ABSENT = "http://hl7.org/fhir/StructureDefinition/data-absent-reason";
const NOT_CARRIED = "fhirr4:specimenElementNotCarried";
const TIME = "cascade:specimenCollectedTime";

const source = {
  resourceType: "Specimen",
  id: "spec-1",
  status: "available",
  type: {
    text: "Venous blood",
    coding: [
      { system: SNOMED, code: "122555007", display: "Venous blood specimen" },
      { system: LOCAL, code: "VB" },
    ],
  },
  subject: { reference: "Patient/pat-1" },
  collection: { collectedPeriod: { start: "2026-04-14T08:00:00Z", end: "2026-04-14T08:05:00Z" } },
};
const made = convert(source, { facts });
const changed = (path, value) => convert(change(source, path, value), { facts });
const bare = convert({ resourceType: "Specimen", id: "spec-2" }, { facts });

test("Specimen is a specimen record of the patient", () => {
  assert.deepEqual(made.record["rdf:type"], ["cascade:Specimen"]);
  assert.deepEqual(made.record["cascade:sourceRecordId"], ["spec-1"]);
  assert.ok(made.version["cascade:patient"]);
});

test("Specimen/type is specimenTypeText and its codes", () => {
  assert.deepEqual(made.version["cascade:specimenTypeText"], ["Venous blood"]);
  assert.deepEqual(made.version["cascade:specimenTypeCode"], ["http://snomed.info/id/122555007"]);
  assert.deepEqual(made.version["cascade:specimenTypeCodeInOtherSystem"], [`VB^^${LOCAL}`]);
});

test("Specimen/type with no text takes the first display, never a data-absent coding's", () => {
  const shown = changed("type", { coding: [{ system: DAR, code: "unknown", display: "Unknown" }, { system: SNOMED, code: "119297000", display: "Blood specimen" }] });
  assert.deepEqual(shown.version["cascade:specimenTypeText"], ["Blood specimen"]);
});

test("Specimen/type that is only a data-absent reason says why there is no type", () => {
  const unknown = changed("type", { coding: [{ system: DAR, code: "unknown", display: "Unknown" }] });
  assert.equal(unknown.version["cascade:specimenTypeText"], undefined);
  assert.deepEqual(unknown.absent, { "cascade:specimenTypeCode": UNKNOWN });
});

test("Specimen with no type is a record with no type terms", () => {
  assert.deepEqual(bare.record["rdf:type"], ["cascade:Specimen"]);
  assert.equal(bare.version["cascade:specimenTypeText"], undefined);
  assert.equal(bare.version["cascade:specimenTypeCode"], undefined);
  assert.equal(bare.version[TIME], undefined);
});

test("Specimen/status is workflowStatus", () => {
  assert.deepEqual(made.version["cascade:workflowStatus"], ["available"]);
});

test("Specimen/collection/collectedPeriod: the start is specimenCollectedTime, the end is reported", () => {
  assert.deepEqual(made.version[TIME], ["2026-04-14T08:00:00Z^^xsd:dateTime"]);
  assert.deepEqual(made.notes["/collection/collectedPeriod/end"], { [NOT_CARRIED]: "2026-04-14T08:05:00Z" });
  assert.equal(made.notes["/collection/collectedPeriod/start"], undefined);
});

test("Specimen/collection/collectedDateTime is specimenCollectedTime, typed by how precisely it was written", () => {
  const dated = changed("collection", { collectedDateTime: "2026-04-14" });
  assert.deepEqual(dated.version[TIME], ["2026-04-14^^xsd:date"]);
  const minute = changed("collection", { collectedDateTime: "2026-04-14T08:00Z" });
  const padded = minute.node(minute.version["cascade:paddedDateTime"]);
  assert.deepEqual(padded["cascade:paddedDateTimeProperty"], [TIME]);
  const impossible = changed("collection", { collectedDateTime: "2026-02-30" });
  assert.equal(impossible.version[TIME], undefined);
  assert.deepEqual(impossible.notes["/collection/collectedDateTime"], { "fhirr4:dateNotCarried": "2026-02-30" });
});

test("Specimen/collection/collected stated twice is not valid R4: both are reported and neither is read", () => {
  const both = changed("collection", { collectedDateTime: "2026-04-14", collectedPeriod: { start: "2026-04-13" } });
  assert.equal(both.version[TIME], undefined);
  assert.deepEqual(both.notes["/collection/collectedDateTime"], { [NOT_CARRIED]: "2026-04-14" });
  assert.deepEqual(both.notes["/collection/collectedPeriod/start"], { [NOT_CARRIED]: "2026-04-13" });
});

test("Specimen/collection/_collectedDateTime/extension: a data-absent-reason says why there is no time", () => {
  const reason = { url: ABSENT, valueCode: "unknown" };
  const unknown = changed("collection", { _collectedDateTime: { extension: [reason] } });
  assert.deepEqual(unknown.absent, { [TIME]: UNKNOWN });
});

test("Specimen/collection method, quantity and bodySite are reported, not carried", () => {
  const taken = changed("collection", {
    method: { text: "Venipuncture" },
    quantity: { value: 5, unit: "mL" },
    bodySite: { coding: [{ system: SNOMED, code: "368208006", display: "Left arm" }] },
  });
  assert.deepEqual(taken.notes["/collection/method"], { [NOT_CARRIED]: "Venipuncture" });
  assert.deepEqual(taken.notes["/collection/quantity"], { [NOT_CARRIED]: "5" });
  assert.deepEqual(taken.notes["/collection/bodySite"], { [NOT_CARRIED]: "Left arm" });
});

test("Specimen's other elements are reported, each with its words", () => {
  const rich = changed("receivedTime", "2026-04-14T09:00:00Z");
  assert.deepEqual(rich.notes["/receivedTime"], { [NOT_CARRIED]: "2026-04-14T09:00:00Z" });
  assert.deepEqual(changed("note", [{ text: "Haemolysed" }]).notes["/note/0"], { [NOT_CARRIED]: "Haemolysed" });
  assert.deepEqual(changed("condition", [{ text: "clotted" }]).notes["/condition/0"], { [NOT_CARRIED]: "clotted" });
  assert.deepEqual(changed("accessionIdentifier", { value: "ACC-1" }).notes["/accessionIdentifier"], { "fhirr4:businessIdentifierNotCarried": "ACC-1" });
  assert.deepEqual(changed("identifier", [{ value: "ID-1" }]).notes["/identifier/0"], { "fhirr4:businessIdentifierNotCarried": "ID-1" });
  const typed = changed("identifier", [{ system: "urn:example", value: "ID-1" }]);
  assert.deepEqual(typed.version["dcterms:identifier"], ["ID-1^^urn:example"]);
});

test("Specimen contained in an Observation is the specimen's record the Observation names", () => {
  const observation = {
    resourceType: "Observation",
    id: "o1",
    status: "final",
    category: [{ coding: [{ system: "http://terminology.hl7.org/CodeSystem/observation-category", code: "laboratory" }] }],
    code: { text: "Glucose" },
    contained: [{ resourceType: "Specimen", id: "s1", type: { text: "Serum" } }],
    specimen: { reference: "#s1" },
  };
  const result = convert(observation, { facts });
  const specimen = convert(observation, { at: "/contained/0", facts });
  assert.deepEqual(specimen.version["cascade:specimenTypeText"], ["Serum"]);
  assert.deepEqual(result.version["cascade:specimen"], [specimen.record.id]);
});

test("Specimen/collection or collectedPeriod that is not an object is reported", () => {
  const period = changed("collection", { collectedPeriod: "2026" });
  assert.equal(period.version[TIME], undefined);
  assert.deepEqual(period.notes["/collection/collectedPeriod"], { [NOT_CARRIED]: "2026" });
  const both = changed("collection", { collectedDateTime: "2026-04-14", collectedPeriod: "2026" });
  assert.deepEqual(both.notes["/collection/collectedPeriod"], { [NOT_CARRIED]: "2026" });
  assert.deepEqual(changed("collection", "2026").notes["/collection"], { [NOT_CARRIED]: "2026" });
});
