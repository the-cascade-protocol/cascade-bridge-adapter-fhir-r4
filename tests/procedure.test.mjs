// How each field of a FHIR Procedure is carried: a test for each field,
// its name starting with the field. `source` is converted once; a test that needs the document to
// differ converts a copy with that one place changed.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { change, convert } from "./small-tests.mjs";

const source = JSON.parse(readFileSync(new URL("./procedure.json", import.meta.url), "utf8"));
const facts = "fixtures/facts/meridian.ttl";
const { version, record, arrival } = convert(source, { facts });
const SERVER = "https://fhir.meridian.example/api/FHIR/R4";
const SNOMED = "http://snomed.info/sct";
const ABSENT_REASON = { url: "http://hl7.org/fhir/StructureDefinition/data-absent-reason", valueCode: "unknown" };
const UNKNOWN = "https://ns.cascadeprotocol.org/codes/data-absent-reason/unknown";

// A performed period in place of the document's performedDateTime.
const performedOver = (period) => change(change(source, "performedDateTime", undefined), "performedPeriod", period);

test("Procedure/status is workflowStatus", () => {
  assert.deepEqual(version["cascade:workflowStatus"], [source.status]);
});

test("Procedure/status of not-done is kept with the procedure, never read as done", () => {
  const refused = convert(change(source, "status", "not-done"), { facts });
  assert.deepEqual(refused.record["rdf:type"], ["cascade:MedicalProcedure"]);
  assert.deepEqual(refused.version["cascade:workflowStatus"], ["not-done"]);
});

test("Procedure/code/extension: a data-absent-reason says why there is no procedureCode", () => {
  const coded = change(source, "code", { extension: [ABSENT_REASON], text: "Colonoscopy" });
  const unknown = convert(coded);
  assert.equal(unknown.version["cascade:procedureCode"], undefined);
  assert.deepEqual(unknown.absent, { "cascade:procedureCode": UNKNOWN });
});

test("Procedure/code/coding/system: the code of a system the vocabulary has an IRI form for is a procedureCode", () => {
  assert.deepEqual(version["cascade:procedureCode"], [
    "http://snomed.info/id/73761001",
    "https://ns.cascadeprotocol.org/codes/cpt/45378",
  ]);
});

test("Procedure/code/coding/system: the code of a system with no IRI form is a procedureCodeInOtherSystem", () => {
  const hcpcs = "http://www.cms.gov/Medicare/Coding/HCPCSReleaseCodeSets";
  assert.deepEqual(version["cascade:procedureCodeInOtherSystem"], [`G0105^^${hcpcs}`]);
});

test("Procedure/code/coding/system: a coding with no system is not carried, and is reported at its code", () => {
  const unsystemed = convert(change(source, "code.coding", [{ code: "45378" }]), { facts });
  assert.equal(unsystemed.version["cascade:procedureCode"], undefined);
  assert.deepEqual(unsystemed.notes["/code/coding/0/code"], { "fhirr4:codingNotCarried": "45378" });
});

test("Procedure/code/coding/system: a coding with a system and no code is not carried, reported at its system", () => {
  const uncoded = convert(change(source, "code.coding", [{ system: SNOMED }]), { facts });
  assert.equal(uncoded.version["cascade:procedureCode"], undefined);
  assert.deepEqual(uncoded.notes["/code/coding/0/system"], { "fhirr4:codingNotCarried": SNOMED });
});

test("Procedure/code/coding/code is a procedureCode: the code's term in its system's table, without its blanks", () => {
  const padded = convert(change(source, "code.coding", [{ system: SNOMED, code: " 73761001 " }]));
  assert.deepEqual(padded.version["cascade:procedureCode"], ["http://snomed.info/id/73761001"]);
});

test("Procedure/code/coding/code that is blank is not carried, and is reported at its code", () => {
  const blank = convert(change(source, "code.coding", [{ system: SNOMED, code: "  " }]), { facts });
  assert.equal(blank.version["cascade:procedureCode"], undefined);
  assert.deepEqual(blank.notes["/code/coding/0/code"], { "fhirr4:codingNotCarried": "  " });
});

test("Procedure/code/coding/display is procedureName when there is no code/text: the first display", () => {
  const displayed = change(source, "code.coding", [
    { system: SNOMED, code: "73761001", display: "First display" },
    { system: SNOMED, code: "12350003", display: "Second display" },
  ]);
  const untexted = change(displayed, "code.text", undefined);
  assert.deepEqual(convert(untexted).version["cascade:procedureName"], ["First display"]);
  const firstWithout = change(untexted, "code.coding[0].display", undefined);
  assert.deepEqual(convert(firstWithout).version["cascade:procedureName"], ["Second display"]);
});

test("Procedure/code/text is procedureName", () => {
  assert.deepEqual(version["cascade:procedureName"], [source.code.text]);
});

test("Procedure/subject/reference to a Group, in a Bundle entry: no link, reported at the entry", () => {
  const toGroup = change(source, "subject.reference", "Group/g1");
  const bundle = { resourceType: "Bundle", type: "collection", entry: [{ resource: toGroup }] };
  const group = convert(bundle, { at: "/entry/0", facts });
  assert.equal(group.version["cascade:patient"], undefined);
  assert.deepEqual(group.notes["/resource/subject/reference"], { "fhirr4:referenceNotToAPatient": "Group/g1" });
});

test("Procedure/performedDateTime is procedureDate", () => {
  assert.deepEqual(version["cascade:procedureDate"], [`${source.performedDateTime}^^xsd:date`]);
});

test("Procedure/performedDateTime written to the minute keeps what was written on its padded node", () => {
  const minute = convert(change(source, "performedDateTime", "2019-03-14T09:30Z"));
  const padded = minute.node(minute.version["cascade:paddedDateTime"]);
  assert.deepEqual(padded["cascade:paddedDateTimeProperty"], ["cascade:procedureDate"]);
  assert.deepEqual(padded["cascade:timeAsWritten"], ["2019-03-14T09:30Z"]);
});

test("Procedure/_performedDateTime/extension: a data-absent-reason says why there is no procedureDate", () => {
  const withoutDate = change(source, "performedDateTime", undefined);
  const unknown = convert(change(withoutDate, "_performedDateTime", { extension: [ABSENT_REASON] }));
  assert.equal(unknown.version["cascade:procedureDate"], undefined);
  assert.deepEqual(unknown.absent, { "cascade:procedureDate": UNKNOWN });
});

test("Procedure/_performedDateTime/extension beside a performedPeriod is reported, not carried", () => {
  const withReason = change(performedOver({ start: "2026-02-17" }), "_performedDateTime", { extension: [ABSENT_REASON] });
  const written = convert(withReason);
  assert.deepEqual(written.absent, {});
  const reported = { "fhirr4:absentReasonNotCarried": "unknown" };
  assert.deepEqual(written.notes["/_performedDateTime/extension/0/valueCode"], reported);
});

test("Procedure/performedPeriod/start is procedureDate when there is no performedDateTime", () => {
  const period = convert(performedOver({ start: "2026-02-17T08:00Z", end: "2026-02-17T09:10Z" }));
  assert.deepEqual(period.version["cascade:procedureDate"], ["2026-02-17T08:00:00Z^^xsd:dateTime"]);
});

test("Procedure/reasonCode/coding/system: a coding with no system is not carried, and is reported at its code", () => {
  const unsystemed = convert(change(source, "reasonCode", [{ coding: [{ code: "48867003" }] }]), { facts });
  assert.equal(unsystemed.version["cascade:reasonCode"], undefined);
  assert.deepEqual(unsystemed.notes["/reasonCode/0/coding/0/code"], { "fhirr4:codingNotCarried": "48867003" });
});

test("Procedure/reasonCode/coding/code is a reasonCode: the code's term in its system's table", () => {
  const coded = convert(change(source, "reasonCode", [{ coding: [{ system: SNOMED, code: "48867003" }] }]), { facts });
  assert.deepEqual(coded.version["cascade:reasonCode"], ["http://snomed.info/id/48867003"]);
});

// What the adapter chooses between, and what it reports and does not carry.

test("A Procedure's reasonCode in v3 NullFlavor gives no reason, and is reported holding it", () => {
  const nullFlavor = "http://terminology.hl7.org/CodeSystem/v3-NullFlavor";
  const unknown = convert(change(source, "reasonCode", [{ coding: [{ system: nullFlavor, code: "UNK" }] }]), { facts });
  assert.equal(unknown.version["cascade:reasonCodeInOtherSystem"], undefined);
  assert.deepEqual(unknown.notes["/reasonCode/0/coding/0/code"], { "fhirr4:absentReasonNotCarried": "UNK" });
});

test("A Procedure's performedDateTime wins over its performedPeriod/start, which is reported", () => {
  const beside = convert(change(source, "performedPeriod", { start: "2026-02-10" }), { facts });
  assert.deepEqual(beside.version["cascade:procedureDate"], [`${source.performedDateTime}^^xsd:date`]);
  assert.deepEqual(beside.notes["/performedPeriod/start"], { "fhirr4:performedPeriodStartBesideDate": "2026-02-10" });
});

test("A Procedure's performedDateTime wins over its performedPeriod/end, which is reported with the start", () => {
  const beside = convert(change(source, "performedPeriod", { start: "2026-02-18", end: "2026-02-19" }), { facts });
  assert.equal(beside.version["cascade:procedureEndDate"], undefined);
  assert.deepEqual(beside.version["cascade:procedureDate"], [`${source.performedDateTime}^^xsd:date`]);
  assert.deepEqual(beside.notes["/performedPeriod/end"], { "fhirr4:performedPeriodStartBesideDate": "2026-02-19" });
});

test("A Procedure's performedDateTime wins over a performedPeriod/start that is no date, which is reported", () => {
  const beside = convert(change(source, "performedPeriod", { start: "2026-02-30T08:00:00-05:00" }), { facts });
  assert.deepEqual(beside.version["cascade:procedureDate"], [`${source.performedDateTime}^^xsd:date`]);
  const reported = { "fhirr4:performedPeriodStartBesideDate": "2026-02-30T08:00:00-05:00" };
  assert.deepEqual(beside.notes["/performedPeriod/start"], reported);
});

test("A Procedure's performedDateTime that is not a FHIR date is not replaced by its performedPeriod/start", () => {
  const unreadable = change(source, "performedDateTime", "2026-02-30T09:00:00-05:00");
  const beside = convert(change(unreadable, "performedPeriod", { start: "2026-03-04T08:00:00-05:00" }), { facts });
  assert.equal(beside.version["cascade:procedureDate"], undefined);
  assert.deepEqual(beside.notes["/performedDateTime"], { "fhirr4:dateNotCarried": "2026-02-30T09:00:00-05:00" });
  const reported = { "fhirr4:performedPeriodStartBesideDate": "2026-03-04T08:00:00-05:00" };
  assert.deepEqual(beside.notes["/performedPeriod/start"], reported);
});

test("Procedure/performedPeriod/end is procedureEndDate, typed by how precisely it was written", () => {
  const ended = convert(performedOver({ start: "2026-02-17", end: "2026-02-18" }), { facts });
  assert.deepEqual(ended.version["cascade:procedureEndDate"], ["2026-02-18^^xsd:date"]);
  assert.deepEqual(ended.version["cascade:procedureDate"], ["2026-02-17^^xsd:date"]);
  assert.equal(ended.notes["/performedPeriod/end"], undefined);
  const minute = convert(performedOver({ start: "2026-02-17T08:00Z", end: "2026-02-17T09:10Z" }));
  assert.deepEqual(minute.version["cascade:procedureEndDate"], ["2026-02-17T09:10:00Z^^xsd:dateTime"]);
  const padded = minute.version["cascade:paddedDateTime"].map((id) => minute.node(id)["cascade:paddedDateTimeProperty"][0]);
  assert.deepEqual(padded.sort(), ["cascade:procedureDate", "cascade:procedureEndDate"]);
});

test("Procedure/performedPeriod/_end/extension: a data-absent-reason says why there is no procedureEndDate", () => {
  const open = change(performedOver({ start: "2026-02-17" }), "performedPeriod._end", { extension: [ABSENT_REASON] });
  assert.deepEqual(convert(open).absent, { "cascade:procedureEndDate": UNKNOWN });
  const closed = change(performedOver({ start: "2026-02-17", end: "2026-02-18" }), "performedPeriod._end", { extension: [ABSENT_REASON] });
  assert.deepEqual(convert(closed).absent, {});
});

test("Procedure/performedPeriod/end that is no date is not carried, and is reported at its place", () => {
  const impossible = convert(performedOver({ start: "2026-02-17", end: "2026-02-30" }), { facts });
  assert.equal(impossible.version["cascade:procedureEndDate"], undefined);
  assert.deepEqual(impossible.notes["/performedPeriod/end"], { "fhirr4:dateNotCarried": "2026-02-30" });
});

test("A Procedure's performedPeriod with an end and no start has no procedureDate, and its procedureEndDate", () => {
  const endOnly = convert(performedOver({ end: "2026-02-18" }), { facts });
  assert.equal(endOnly.version["cascade:procedureDate"], undefined);
  assert.deepEqual(endOnly.version["cascade:procedureEndDate"], ["2026-02-18^^xsd:date"]);
});

test("A Procedure's performedDateTime that is not a FHIR date is not carried, and is reported at its place", () => {
  const impossible = convert(change(source, "performedDateTime", "2026-02-31"), { facts });
  assert.equal(impossible.version["cascade:procedureDate"], undefined);
  assert.deepEqual(impossible.notes["/performedDateTime"], { "fhirr4:dateNotCarried": "2026-02-31" });
});

test("A Procedure's performedPeriod/start that is not a FHIR date is not carried, and is reported at its place", () => {
  const impossible = convert(performedOver({ start: "2026-02-31" }), { facts });
  assert.equal(impossible.version["cascade:procedureDate"], undefined);
  assert.deepEqual(impossible.notes["/performedPeriod/start"], { "fhirr4:dateNotCarried": "2026-02-31" });
});

test("A Procedure's code in data-absent-reason says why there is no procedureCode, and is no code", () => {
  const unknown = { system: "http://terminology.hl7.org/CodeSystem/data-absent-reason", code: "unknown" };
  const absent = convert(change(source, "code.coding", [unknown]));
  assert.equal(absent.version["cascade:procedureCode"], undefined);
  assert.deepEqual(absent.absent, { "cascade:procedureCode": UNKNOWN });
});

test("A Procedure's code in v3 NullFlavor says why there is no procedureCode, as the source gave it", () => {
  const unknown = { system: "http://terminology.hl7.org/CodeSystem/v3-NullFlavor", code: "UNK" };
  const absent = convert(change(source, "code.coding", [unknown]));
  assert.deepEqual(absent.absent, { "cascade:procedureCode": "https://ns.cascadeprotocol.org/codes/nullflavor/UNK" });
});

test("A Procedure's absent-reason code is no reason beside a real code: the real one is carried", () => {
  const unknown = { system: "http://terminology.hl7.org/CodeSystem/data-absent-reason", code: "unknown" };
  const beside = convert(change(source, "code.coding", [unknown, { system: SNOMED, code: "73761001" }]));
  assert.deepEqual(beside.version["cascade:procedureCode"], ["http://snomed.info/id/73761001"]);
  assert.deepEqual(beside.absent, {});
});

test("A Procedure's codings of one system are every one carried", () => {
  const cpt = "http://www.ama-assn.org/go/cpt";
  const codings = [{ system: cpt, code: "45378" }, { system: cpt, code: "45380" }];
  const twoCpt = convert(change(source, "code.coding", codings));
  assert.deepEqual(twoCpt.version["cascade:procedureCode"], [
    "https://ns.cascadeprotocol.org/codes/cpt/45378",
    "https://ns.cascadeprotocol.org/codes/cpt/45380",
  ]);
});

test("A Procedure's encounter is not carried", () => {
  const encountered = convert(change(source, "encounter", { reference: "Encounter/enc-1" }), { facts });
  assert.deepEqual(encountered.version, version);
});

test("A Procedure's category given as text alone is not carried", () => {
  const texted = convert(change(source, "category", { text: "Surgical procedure" }), { facts });
  assert.deepEqual(texted.version, version);
});

test("A Procedure with no id is named by what it holds: same content, same record; other, another", () => {
  const unnamed = change(source, "id", undefined);
  assert.equal(convert(unnamed).record.id, convert(unnamed).record.id);
  assert.notEqual(convert(change(unnamed, "performedDateTime", "2020-01-01")).record.id, convert(unnamed).record.id);
});

const reason = { resourceType: "Condition", id: "reason", code: { text: "Bradycardia" }, subject: source.subject };
const reasoned = change(change(source, "contained", [reason]), "reasonReference", [{ reference: "#reason" }]);

test("A Procedure's contained Condition is a record of its own, at its place in the Procedure", () => {
  const condition = convert(reasoned, { at: "/contained/0", facts });
  assert.deepEqual(condition.record["cascade:sourceUrl"], [`${SERVER}/Procedure/${source.id}#reason`]);
});

test("A Procedure's contained Condition is of the Procedure's patient", () => {
  const condition = convert(reasoned, { at: "/contained/0", facts });
  assert.deepEqual(condition.version["cascade:patient"], version["cascade:patient"]);
});

test("Procedure/reasonReference/reference is reasonCondition, the record of the contained Condition it names", () => {
  const condition = convert(reasoned, { at: "/contained/0", facts });
  assert.deepEqual(convert(reasoned, { facts }).version["cascade:reasonCondition"], [condition.record.id]);
});

test("A Procedure's meta is not the arrival of its contained Condition, a blank versionId too", () => {
  const blank = change(change(reasoned, "meta.versionId", ""), "meta.lastUpdated", "2025-06-11T10:00:00Z");
  assert.deepEqual(convert(blank, { at: "/contained/0", facts }).arrival["pav:version"], undefined);
});
