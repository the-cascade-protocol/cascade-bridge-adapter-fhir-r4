// How each field of a FHIR Procedure is carried: a test for each field,
// its name starting with the field. `source` is converted once; a test that needs the document to
// differ converts a copy with that one place changed.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { change, convert, notCarried } from "./small-tests.mjs";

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

const UNREAD = "fhirr4:elementNotRead";
const made = (name, value) => convert(change(source, name, value), { facts });
const nodesOf = (conversion, term) => (conversion.version[term] ?? []).map((name) => conversion.node(name));
const said = (text, code) => ({ text, coding: [{ system: SNOMED, code }] });
const UCUM = "http://unitsofmeasure.org";
const years = (value) => ({ value, unit: "a", system: UCUM, code: "a" });
const undated = change(source, "performedDateTime", undefined);

test("Procedure/identifier is a dcterms:identifier typed by its system; with none it is reported", () => {
  const identified = made("identifier", [{ system: "urn:example", value: "P-1" }, { value: "P-2" }]);
  assert.deepEqual(identified.version["dcterms:identifier"], ["P-1^^urn:example"]);
  assert.deepEqual(identified.notes["/identifier/1"], { "fhirr4:businessIdentifierNotCarried": "P-2" });
});

test("Procedure/note/text is addedNoteText, for every note", () => {
  const noted = made("note", [{ text: "Uneventful." }, { text: "Repeat in ten years." }]);
  assert.deepEqual(noted.version["cascade:addedNoteText"], ["Repeat in ten years.", "Uneventful."]);
});

test("Procedure/reasonCode/text is reasonText, one per reason", () => {
  const reasons = made("reasonCode", [{ text: "Screening" }, { text: "Family history" }]);
  assert.deepEqual(reasons.version["cascade:reasonText"], ["Family history", "Screening"]);
});

test("Procedure/statusReason is statusReasonText and statusReasonCode", () => {
  const reason = made("statusReason", said("Not tolerated", "1"));
  assert.deepEqual(reason.version["cascade:statusReasonText"], ["Not tolerated"]);
  assert.deepEqual(reason.version["cascade:statusReasonCode"], ["http://snomed.info/id/1"]);
});

test("Procedure/bodySite is bodySiteText and bodySiteCode, for every site", () => {
  const sites = made("bodySite", [said("Sigmoid colon", "60184004"), { text: "Rectum" }]);
  assert.deepEqual(sites.version["cascade:bodySiteText"], ["Rectum", "Sigmoid colon"]);
  assert.deepEqual(sites.version["cascade:bodySiteCode"], ["http://snomed.info/id/60184004"]);
});

test("Procedure/category/coding is a procedureCategory typed by its system, one per coding", () => {
  const category = { text: "Surgical", coding: [{ system: SNOMED, code: "387713003" }, { system: "http://example.org/c", code: "s" }] };
  assert.deepEqual(made("category", category).version["cascade:procedureCategory"], ["387713003^^http://snomed.info/sct", "s^^http://example.org/c"]);
});

test("Procedure/category with no coding, or a coding with no system, is reported and not written", () => {
  const worded = made("category", { text: "Surgical procedure" });
  assert.equal(worded.version["cascade:procedureCategory"], undefined);
  assert.deepEqual(worded.notes["/category"], { "fhirr4:procedureCategoryWithoutCoding": "Surgical procedure" });
  const unsystemed = made("category", { coding: [{ code: "s" }] });
  assert.deepEqual(unsystemed.notes["/category/coding/0/code"], { "fhirr4:codingNotCarried": "s" });
});

test("Procedure/outcome, complication, followUp and usedCode are their texts and codes", () => {
  for (const [name, term, many] of [
    ["outcome", "procedureOutcome", false], ["complication", "procedureComplication", true],
    ["followUp", "procedureFollowUp", true], ["usedCode", "procedureUsed", true],
  ]) {
    const concepts = [said("One", "1"), said("Two", "2")];
    const conversion = made(name, many ? concepts : concepts[0]);
    assert.deepEqual(conversion.version[`cascade:${term}Text`], many ? ["One", "Two"] : ["One"], name);
    assert.equal(conversion.version[`cascade:${term}Code`].length, many ? 2 : 1, name);
  }
});

test("Procedure/complicationDetail is a procedureComplicationCondition naming the condition's record", () => {
  const detailed = made("complicationDetail", [{ reference: "Condition/c1" }]);
  assert.ok(detailed.version["cascade:procedureComplicationCondition"][0].startsWith("urn:uuid:"));
  const other = made("complicationDetail", [{ reference: "Observation/o1" }]);
  assert.equal(other.version["cascade:procedureComplicationCondition"], undefined);
  assert.ok("/complicationDetail/0/reference" in other.notes);
});

test("Procedure/report is a procedureReport naming the record of a report or a note", () => {
  const reports = made("report", [{ reference: "DiagnosticReport/r1" }, { reference: "DocumentReference/d1" }]);
  assert.equal(reports.version["cascade:procedureReport"].length, 2);
});

test("Procedure/focalDevice is a focalDevice node: its action, and the manipulated device's words and reference", () => {
  const device = { action: said("Removed", "1"), manipulated: { reference: "Device/d1", display: "Biopsy forceps" } };
  const [node] = nodesOf(made("focalDevice", [device]), "cascade:focalDevice");
  assert.deepEqual(node["cascade:focalDeviceActionText"], ["Removed"]);
  assert.deepEqual(node["cascade:focalDeviceActionCode"], ["http://snomed.info/id/1"]);
  assert.deepEqual(node["cascade:focalDeviceText"], ["Biopsy forceps"]);
  assert.deepEqual(node["cascade:focalDeviceLink"], ["Device/d1^^xsd:anyURI"]);
});

test("Procedure/focalDevice/manipulated that is a contained device is its words; the # reference is reported", () => {
  const contained = [{ resourceType: "Device", id: "d1" }];
  const document = change(change(source, "contained", contained), "focalDevice", [{ manipulated: { reference: "#d1", display: "Clip" } }]);
  const conversion = convert(document, { facts });
  const [node] = nodesOf(conversion, "cascade:focalDevice");
  assert.equal(node["cascade:focalDeviceLink"], undefined);
  assert.deepEqual(node["cascade:focalDeviceText"], ["Clip"]);
  assert.ok("/focalDevice/0/manipulated/reference" in conversion.notes);
});

test("Procedure/focalDevice of a wrong JSON type, or empty, is reported and writes no node", () => {
  for (const value of ["x", [], {}, ["x"], [{}], [{ action: {} }], [{ manipulated: "x" }], [{ manipulated: {} }],
    [{ manipulated: { display: 7 } }], [{ manipulated: { identifier: { value: "D-1" } } }]]) {
    const conversion = made("focalDevice", value);
    assert.equal(conversion.version["cascade:focalDevice"], undefined, JSON.stringify(value));
    assert.ok(Object.keys(conversion.notes).some((place) => place.startsWith("/focalDevice")), JSON.stringify(value));
  }
});

test("Procedure/focalDevice: two that differ only in it stay two versions", () => {
  const using = (display) => made("focalDevice", [{ manipulated: { display } }]).version.id;
  assert.notEqual(using("Clip"), using("Snare"));
});

test("Procedure/performedAge and performedRange are the ages at the procedure; performedString its words", () => {
  const at = (name, value) => convert(change(undated, name, value), { facts });
  const age = at("performedAge", years(50));
  assert.deepEqual(age.node(age.version["cascade:ageAtProcedure"])["cascade:decimalValue"], ["50^^xsd:decimal"]);
  const range = at("performedRange", { low: years(49), high: years(51) });
  assert.ok(range.version["cascade:ageAtProcedureRangeLow"] && range.version["cascade:ageAtProcedureRangeHigh"]);
  assert.deepEqual(at("performedString", "in the nineties").version["cascade:procedurePerformedText"], ["in the nineties"]);
});

test("Procedure's new fields of a wrong JSON type, or empty, are reported and not written", () => {
  for (const [name, term, value] of [
    ["performedAge", "ageAtProcedure", {}], ["performedAge", "ageAtProcedure", 50], ["performedRange", "ageAtProcedureRangeLow", {}],
    ["performedString", "procedurePerformedText", 7], ["performedString", "procedurePerformedText", " "],
    ["outcome", "procedureOutcomeText", "good"], ["outcome", "procedureOutcomeText", {}], ["complication", "procedureComplicationText", {}],
    ["followUp", "procedureFollowUpText", []], ["usedCode", "procedureUsedText", [{}]], ["category", "procedureCategory", "surgical"],
    ["bodySite", "bodySiteText", [{ text: 7 }]], ["report", "procedureReport", [{}]], ["complicationDetail", "procedureComplicationCondition", {}],
  ]) {
    const conversion = made(name, value);
    assert.equal(conversion.version[`cascade:${term}`], undefined, `${name} ${JSON.stringify(value)}`);
    assert.ok(Object.keys(conversion.notes).some((place) => place.startsWith(`/${name}`)), `${name} ${JSON.stringify(value)}`);
  }
});

test("Procedure/statusReason/coding/display, which no word is read from, is told as not carried", () => {
  const reason = { coding: [{ system: "urn:l", code: "z", display: "Patient refused" }] };
  const left = notCarried(change(source, "statusReason", reason), { facts });
  assert.deepEqual(left["Procedure/statusReason/coding/display"], { count: 1, first: "/statusReason/coding/0/display" });
});

test("Procedure/performer/actor is a participant by performer: its name and its practitioner", () => {
  const made = convert(change(source, "performer", [{ actor: { reference: "Practitioner/p9", display: "Dr. Ana Reyes" } }]), { facts });
  const participant = made.node(made.version["cascade:performer"]);
  assert.deepEqual(participant["foaf:name"], ["Dr. Ana Reyes"]);
  assert.equal(participant["cascade:participantPractitioner"]?.length, 1);
});

test("Procedure/performer/function of one who ordered the act is no performer, and is reported", () => {
  const function_ = { coding: [{ system: "http://terminology.hl7.org/CodeSystem/v2-0443", code: "OP" }] };
  const made = convert(change(source, "performer", [{ function: function_, actor: { reference: "Practitioner/p9", display: "Dr. Ana Reyes" } }]), { facts });
  assert.equal(made.version["cascade:performer"], undefined);
  assert.ok(made.notes["/performer/0"]?.["fhirr4:performerDidNotAct"]);
});

test("Procedure/performer/onBehalfOf is the performer's organization", () => {
  const behalf = { actor: { reference: "Practitioner/p9", display: "Dr. Ana Reyes" }, onBehalfOf: { display: "Harrow Pharma" } };
  const made = convert(change(source, "performer", [behalf]), { facts });
  const participant = made.node(made.version["cascade:performer"]);
  assert.deepEqual(participant["foaf:name"], ["Dr. Ana Reyes"]);
  assert.deepEqual(participant["cascade:participantOrganizationName"], ["Harrow Pharma"]);
});

test("Procedure/performer/actor that says only an identifier is reported, and is no participant", () => {
  const actor = { type: "Practitioner", identifier: { value: "1111111112" } };
  const made = convert(change(source, "performer", [{ actor }]), { facts });
  assert.equal(made.version["cascade:performer"], undefined);
  assert.deepEqual(made.notes["/performer/0/actor"], { "fhirr4:participantNotCarried": "1111111112" });
});

test("Procedure/recorder is a participant by recorder: its name and its practitioner", () => {
  const made = convert(change(source, "recorder", { reference: "Practitioner/p9", display: "Dr. Ana Reyes" }), { facts });
  const participant = made.node(made.version["cascade:recorder"]);
  assert.deepEqual(participant["foaf:name"], ["Dr. Ana Reyes"]);
  assert.equal(participant["cascade:participantPractitioner"]?.length, 1);
});

test("Procedure/asserter is a participant by asserter: its name and its practitioner", () => {
  const made = convert(change(source, "asserter", { reference: "Practitioner/p9", display: "Dr. Ana Reyes" }), { facts });
  const participant = made.node(made.version["cascade:asserter"]);
  assert.deepEqual(participant["foaf:name"], ["Dr. Ana Reyes"]);
  assert.equal(participant["cascade:participantPractitioner"]?.length, 1);
});

test("Procedure/location is locationName: the reference's display", () => {
  const made = convert(change(source, "location", { display: "Larkspur Clinic, Room 3" }), { facts });
  assert.deepEqual(made.version["cascade:locationName"], ["Larkspur Clinic, Room 3"]);
});

test("Procedure/encounter is cascade:encounter, whether or not the document holds the visit", () => {
  const made = convert(change(source, "encounter", { reference: "Encounter/gone" }), { facts });
  assert.equal(made.version["cascade:encounter"]?.length, 1);
});

test("Procedure/performer/actor many contained references are followed without walking everything contained for each", () => {
  const count = 20000;
  // What is contained beside the one target makes no record, so the graph stays small.
  const others = Array.from({ length: count }, (_, n) => ({ resourceType: "Basic", id: `b${n}` }));
  const target = { resourceType: "Practitioner", id: "p", name: [{ text: "Dr. Ana Reyes" }] };
  const performer = others.map(() => ({ actor: { reference: "#p" } }));
  const started = Date.now();
  const made = convert({ ...source, contained: [...others, target], performer }, { facts });
  const seconds = (Date.now() - started) / 1000;
  assert.ok(made.version["cascade:performer"]);
  assert.ok(seconds < 30, `${seconds} s`);
});

// STU3's Procedure.notDone, by HL7's map to R4: "src.status where (src.notDone = true) -> tgt.status = create('code') as vt, vt.value = 'not-done'",
// hl7.org/fhir/R4/procedure-version-maps.html, read 2027-01-01.
test("Procedure/notDone of true, as STU3 says it did not happen, is the status not-done, never read as done", () => {
  const earlier = (status, value) => convert(change(change(source, "status", status), "notDone", value), { facts });
  const undone = earlier("completed", true);
  assert.deepEqual(undone.version["cascade:workflowStatus"], ["not-done"]);
  assert.deepEqual(undone.notes["/status"], { "fhirr4:statusReplacedByNotDone": "completed" });
  assert.deepEqual(earlier(undefined, true).version["cascade:workflowStatus"], ["not-done"]);
  const done = earlier("completed", false);
  assert.deepEqual(done.version["cascade:workflowStatus"], ["completed"]);
  assert.equal(done.notes["/status"], undefined);
  assert.equal(done.notes["/notDone"], undefined);
});

test("Procedure/notDone beside a status of entered-in-error leaves the mark, and is reported, as is a value that is no boolean", () => {
  const earlier = (status, value) => convert(change(change(source, "status", status), "notDone", value), { facts });
  const withdrawn = earlier("entered-in-error", true);
  assert.deepEqual(withdrawn.version["cascade:workflowStatus"], ["entered-in-error"]);
  assert.deepEqual(withdrawn.notes["/notDone"], { "fhirr4:notDoneNotCarried": "true" });
  const unread = earlier("completed", "yes");
  assert.deepEqual(unread.version["cascade:workflowStatus"], ["completed"]);
  assert.deepEqual(unread.notes["/notDone"], { "fhirr4:notDoneNotCarried": "yes" });
});

// DSTU2's Procedure.notPerformed, by HL7's map to STU3: "src.notPerformed -> tgt.notDone", github.com/HL7/fhir-cross-version,
// commit 8113cd23, input/R2toR3/Procedure.fml, read 2027-01-01; then STU3's, as above.
test("Procedure/notPerformed of true, as DSTU2 says it did not happen, is the status not-done, and of false leaves the status", () => {
  const undone = convert(change(source, "notPerformed", true), { facts });
  assert.deepEqual(undone.version["cascade:workflowStatus"], ["not-done"]);
  const done = convert(change(source, "notPerformed", false), { facts });
  assert.deepEqual(done.version["cascade:workflowStatus"], version["cascade:workflowStatus"]);
  assert.equal(notCarried(change(source, "notPerformed", false), { facts })["Procedure/notPerformed"], undefined);
});

test("Procedure: what is refused of a status and of notDone or notPerformed beside it is said to be lost", () => {
  const left = (status, name, value) => notCarried(change(change(source, "status", status), name, value), { facts });
  for (const [name, says, odd] of [["notDone", true, "zz"], ["notPerformed", true, "zz"]]) {
    const replaced = left("completed", name, says);
    assert.deepEqual(replaced["Procedure/status"], { count: 1, first: "/status" });
    assert.equal(replaced[`Procedure/${name}`], undefined);
    for (const unread of [left("entered-in-error", name, says), left("completed", name, odd)]) {
      assert.deepEqual(unread[`Procedure/${name}`], { count: 1, first: `/${name}` });
      assert.equal(unread["Procedure/status"], undefined);
    }
    assert.equal(left("not-done", name, says)["Procedure/status"], undefined);
  }
});
