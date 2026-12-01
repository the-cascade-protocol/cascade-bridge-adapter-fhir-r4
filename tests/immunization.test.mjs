// How each field of a FHIR Immunization is mapped: a test for each line of vocab/fhir-carried.txt,
// its name starting with that line. `source` is converted once; a test that needs the document to
// differ converts a copy with that one place changed.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { change, convert } from "../../cascade-bridge-rs/hosts/node/small-tests.mjs";

const source = JSON.parse(readFileSync(new URL("./immunization.json", import.meta.url), "utf8"));
const facts = "fixtures/facts/meridian.ttl";
const { version, record, arrival } = convert(source, { facts });
const SERVER = "https://fhir.meridian.example/api/FHIR/R4";
const CVX = "http://hl7.org/fhir/sid/cvx";
const ABSENT_REASON = { url: "http://hl7.org/fhir/StructureDefinition/data-absent-reason", valueCode: "unknown" };
const UNKNOWN = "https://ns.cascadeprotocol.org/codes/data-absent-reason/unknown";

test("Immunization/id is the record's sourceRecordId, and the end of its sourceUrl", () => {
  assert.deepEqual(record["cascade:sourceRecordId"], [source.id]);
  assert.deepEqual(record["cascade:sourceUrl"], [`${SERVER}/Immunization/${source.id}`]);
});

test("Immunization/id names the record: another id, another record; the same id, other content, the same", () => {
  assert.notEqual(convert(change(source, "id", "another"), { facts }).record.id, record.id);
  assert.equal(convert(change(source, "lotNumber", "Z1"), { facts }).record.id, record.id);
});

test("Immunization/meta: versionId and lastUpdated are the arrival's pav:version and pav:lastUpdateOn", () => {
  assert.deepEqual(arrival["pav:version"], [source.meta.versionId]);
  assert.deepEqual(arrival["pav:lastUpdateOn"], [`${source.meta.lastUpdated}^^xsd:dateTime`]);
});

test("Immunization/status is workflowStatus", () => {
  assert.deepEqual(version["cascade:workflowStatus"], [source.status]);
});

test("Immunization/vaccineCode/coding/system: only a CVX code is carried", () => {
  const snomed = { system: "http://snomed.info/sct", code: "86198006" };
  const other = convert(change(source, "vaccineCode.coding", [snomed]));
  assert.equal(other.version["cascade:vaccineCode"], undefined);
});

test("Immunization/vaccineCode/coding/code is a vaccineCode: the code's term in the CVX table, trimmed", () => {
  assert.deepEqual(version["cascade:vaccineCode"], ["https://ns.cascadeprotocol.org/codes/cvx/158"]);
  const padded = convert(change(source, "vaccineCode.coding", [{ system: CVX, code: " 88 " }]));
  assert.deepEqual(padded.version["cascade:vaccineCode"], ["https://ns.cascadeprotocol.org/codes/cvx/88"]);
});

test("Immunization/vaccineCode/coding/display is vaccineName when there is no text: the first display", () => {
  const displayed = change(source, "vaccineCode.coding", [
    { system: CVX, code: "158", display: "First display" },
    { system: CVX, code: "88", display: "Second display" },
  ]);
  const untexted = change(displayed, "vaccineCode.text", undefined);
  assert.deepEqual(convert(untexted).version["cascade:vaccineName"], ["First display"]);
  const firstWithout = change(untexted, "vaccineCode.coding[0].display", undefined);
  assert.deepEqual(convert(firstWithout).version["cascade:vaccineName"], ["Second display"]);
});

test("Immunization/vaccineCode/text is vaccineName", () => {
  assert.deepEqual(version["cascade:vaccineName"], [source.vaccineCode.text]);
});

test("Immunization/patient/reference links the vaccination to that patient's record", () => {
  const patient = convert({ resourceType: "Patient", id: source.patient.reference.split("/")[1] }, { facts });
  assert.deepEqual(version["cascade:patient"], [patient.record.id]);
});

test("Immunization/patient/reference to a Group, in a Bundle entry: no link, reported at the entry", () => {
  const toGroup = change(source, "patient.reference", "Group/g1");
  const bundle = { resourceType: "Bundle", type: "collection", entry: [{ resource: toGroup }] };
  const group = convert(bundle, { at: "/entry/0", facts });
  assert.equal(group.version["cascade:patient"], undefined);
  assert.deepEqual(group.notes["/resource/patient/reference"], { "fhirr4:referenceNotToAPatient": "Group/g1" });
});

test("Immunization/occurrenceDateTime is vaccinationOccurrenceTime", () => {
  assert.deepEqual(version["cascade:vaccinationOccurrenceTime"], [`${source.occurrenceDateTime}^^xsd:date`]);
});

test("Immunization/occurrenceDateTime written to the minute keeps what was written on its padded node", () => {
  const minute = convert(change(source, "occurrenceDateTime", "2019-03-14T09:30Z"));
  const padded = minute.node(minute.version["cascade:paddedDateTime"]);
  assert.deepEqual(padded["cascade:paddedDateTimeProperty"], ["cascade:vaccinationOccurrenceTime"]);
  assert.deepEqual(padded["cascade:timeAsWritten"], ["2019-03-14T09:30Z"]);
});

test("Immunization/_occurrenceDateTime/extension: a data-absent-reason says why there is no occurrence time", () => {
  const withoutTime = change(source, "occurrenceDateTime", undefined);
  const unknown = convert(change(withoutTime, "_occurrenceDateTime", { extension: [ABSENT_REASON] }));
  assert.equal(unknown.version["cascade:vaccinationOccurrenceTime"], undefined);
  assert.deepEqual(unknown.absent, { "cascade:vaccinationOccurrenceTime": UNKNOWN });
});

test("Immunization/lotNumber is vaccineLotNumber", () => {
  assert.deepEqual(version["cascade:vaccineLotNumber"], [source.lotNumber]);
});

test("Immunization/site/coding/display is vaccinationBodySiteText when there is no text: the first display", () => {
  const displayed = change(source, "site.coding", [{ display: "First display" }, { display: "Second display" }]);
  const untexted = change(displayed, "site.text", undefined);
  assert.deepEqual(convert(untexted).version["cascade:vaccinationBodySiteText"], ["First display"]);
});

test("Immunization/site/text is vaccinationBodySiteText", () => {
  assert.deepEqual(version["cascade:vaccinationBodySiteText"], [source.site.text]);
});

test("Immunization/route/coding/display is vaccinationRouteText when there is no text: the first display", () => {
  const displayed = change(source, "route.coding", [{ display: "First display" }, { display: "Second display" }]);
  const untexted = change(displayed, "route.text", undefined);
  assert.deepEqual(convert(untexted).version["cascade:vaccinationRouteText"], ["First display"]);
});

test("Immunization/route/text is vaccinationRouteText", () => {
  assert.deepEqual(version["cascade:vaccinationRouteText"], [source.route.text]);
});

test("An Immunization's route coding is not carried as a code, and is reported holding its code", () => {
  const coded = convert(change(source, "route.coding[0].code", "IM"), { facts });
  assert.deepEqual(coded.version, version);
  assert.deepEqual(coded.notes["/route/coding/0/code"], { "fhirr4:vaccinationRouteCodingNotCarried": "IM" });
});

test("An immunization's site coding is reported as not carried, holding its code", () => {
  const coded = convert(change(source, "site.coding[0].code", "368208006"), { facts });
  assert.deepEqual(coded.version, version);
  assert.deepEqual(coded.notes["/site/coding/0/code"], { "fhirr4:vaccinationSiteCodingNotCarried": "368208006" });
});

test("Immunization/doseQuantity is vaccineDoseQuantityText: its value, then its unit", () => {
  assert.deepEqual(version["cascade:vaccineDoseQuantityText"], ["0.5 mL"]);
});

test("Quantity/value is the amount of an Immunization's vaccineDoseQuantityText, alone where it has no unit", () => {
  const unitless = convert(change(source, "doseQuantity", { value: 2 }));
  assert.deepEqual(unitless.version["cascade:vaccineDoseQuantityText"], ["2"]);
});

test("Quantity/unit follows the value in an Immunization's vaccineDoseQuantityText; with no value, not carried", () => {
  const milligrams = convert(change(source, "doseQuantity", { value: 5, unit: "mg" }));
  assert.deepEqual(milligrams.version["cascade:vaccineDoseQuantityText"], ["5 mg"]);
  const valueless = convert(change(source, "doseQuantity", { unit: "mL" }));
  assert.equal(valueless.version["cascade:vaccineDoseQuantityText"], undefined);
});

test("Immunization/note/text is addedNoteText, for every note", () => {
  assert.deepEqual(version["cascade:addedNoteText"], ["Given with the left hand.", "Mild soreness later."]);
});

// Beyond the list: what the mapping chooses between, and what it reports and does not carry.

test("An Immunization's occurrenceDateTime that is not a FHIR date is not carried, reported at its place", () => {
  const impossible = convert(change(source, "occurrenceDateTime", "2026-02-30"), { facts });
  assert.equal(impossible.version["cascade:vaccinationOccurrenceTime"], undefined);
  assert.deepEqual(impossible.notes["/occurrenceDateTime"], { "fhirr4:dateNotCarried": "2026-02-30" });
});

test("An Immunization's encounter is not carried", () => {
  const encountered = convert(change(source, "encounter", { reference: "Encounter/enc-1" }), { facts });
  assert.deepEqual(encountered.version, version);
});

test("An Immunization's primarySource is not carried", () => {
  const sourced = convert(change(source, "primarySource", true), { facts });
  assert.deepEqual(sourced.version, version);
});

test("An Immunization with no id is named by what it holds: same content, same record; other, another", () => {
  const unnamed = change(source, "id", undefined);
  assert.equal(convert(unnamed).record.id, convert(unnamed).record.id);
  assert.notEqual(convert(change(unnamed, "lotNumber", "Z1")).record.id, convert(unnamed).record.id);
});
