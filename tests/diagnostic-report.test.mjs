// How each field of a FHIR DiagnosticReport is carried, and each field of the Attachment its presentedForm
// holds: a test for each field, its name starting with the field. `source` is
// converted once; a test that needs the document to differ converts a copy with that one place changed.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { change, convert } from "./small-tests.mjs";

const source = JSON.parse(readFileSync(new URL("./diagnostic-report.json", import.meta.url), "utf8"));
const facts = "fixtures/facts/meridian.ttl";
const { version, record, notes, node } = convert(source, { facts });
const SERVER = "https://fhir.meridian.example/api/FHIR/R4";
const LOINC = "http://loinc.org";
const V2_0074 = "http://terminology.hl7.org/CodeSystem/v2-0074";
const NOT_NAMED = "fhirr4:linkedRecordNotNamed";
const ABSENT_REASON = { url: "http://hl7.org/fhir/StructureDefinition/data-absent-reason", valueCode: "unknown" };
const UNKNOWN = "https://ns.cascadeprotocol.org/codes/data-absent-reason/unknown";
const base64 = (text) => Buffer.from(text).toString("base64");

// The document with these attachments as its presentedForm.
const presenting = (...attachments) => change(source, "presentedForm", attachments);

// A node is named by what it holds: the sample's two attachments are read through their link, by content type.
const attachmentOf = (type) =>
  version["cascade:attachment"].map((id) => node(id)).find((held) => held["cascade:attachmentContentType"]?.[0] === type);
const pdfAttachment = attachmentOf("application/pdf");
const textAttachment = attachmentOf("text/plain");

// The narrativeText of the document with `html` in its text/div and no attachment to carry the text instead.
const narrated = (html) => {
  const div = `<div xmlns="http://www.w3.org/1999/xhtml">${html}</div>`;
  const unattached = change(source, "presentedForm", undefined);
  return convert(change(unattached, "text", { status: "additional", div })).version["cascade:narrativeText"];
};

// The Observation of a laboratory result with this id and LOINC code.
const laboratory = { system: "http://terminology.hl7.org/CodeSystem/observation-category", code: "laboratory" };
const observation = (id, code) => ({
  resourceType: "Observation",
  id,
  status: "final",
  category: [{ coding: [laboratory] }],
  code: { coding: [{ system: LOINC, code }] },
});

test("DiagnosticReport/text/div of an additional narrative is narrativeText when no attachment carries the text, without its markup", () => {
  const unattached = convert(change(change(source, "presentedForm", undefined), "text.status", "additional"));
  assert.deepEqual(unattached.version["cascade:narrativeText"], ["Vitamin B12 low."]);
  assert.equal(unattached.notes["/text/div"], undefined);
});

test("DiagnosticReport/text/status other than additional, or none: the div is not narrativeText, and is reported", () => {
  for (const status of ["generated", "extensions", "empty", undefined]) {
    const restated = convert(change(change(source, "presentedForm", undefined), "text.status", status));
    assert.equal(restated.version["cascade:narrativeText"], undefined, String(status));
    assert.deepEqual(restated.notes["/text/div"], { "fhirr4:narrative": "/text/div" }, String(status));
  }
});

test("DiagnosticReport/text/div is not carried where a text attachment is the text, and is reported", () => {
  assert.deepEqual(version["cascade:narrativeText"], ["Low vitamin B12."]);
  assert.deepEqual(notes["/text/div"], { "fhirr4:narrative": "/text/div" });
});

test("DiagnosticReport/status is workflowStatus", () => {
  assert.deepEqual(version["cascade:workflowStatus"], [source.status]);
});

test("DiagnosticReport/category/coding/code is a reportCategory, for every coding of every category", () => {
  assert.deepEqual(version["cascade:reportCategory"], [
    `26436-6^^${LOINC}`,
    `LAB^^${V2_0074}`,
  ]);
});

test("DiagnosticReport/category/coding/system types the reportCategory, whatever the system", () => {
  const other = convert(change(source, "category", [{ coding: [{ system: "http://example.org/kinds", code: "9" }] }]));
  assert.deepEqual(other.version["cascade:reportCategory"], ["9^^http://example.org/kinds"]);
});

test("DiagnosticReport/category/coding/system that is missing is not carried, and is reported at the code", () => {
  const categories = [source.category[0], { coding: [{ code: "LAB" }] }];
  const unsystemed = convert(change(source, "category", categories));
  assert.deepEqual(unsystemed.version["cascade:reportCategory"], [`LAB^^${V2_0074}`]);
  assert.deepEqual(unsystemed.notes["/category/1/coding/0/code"], { "fhirr4:codingNotCarried": "LAB" });
  assert.equal(unsystemed.notes["/category/0/coding/0/code"], undefined);
});

test("DiagnosticReport/code/coding/system: a LOINC code is a reportCode, the code in its table", () => {
  assert.deepEqual(version["cascade:reportCode"], ["http://loinc.org/rdf/2132-9"]);
});

test("DiagnosticReport/code/coding/system: a SNOMED CT code is a reportCode, the code in its table", () => {
  const snomed = convert(change(source, "code.coding", [{ system: "http://snomed.info/sct", code: "104915006" }]));
  assert.deepEqual(snomed.version["cascade:reportCode"], ["http://snomed.info/id/104915006"]);
});

test("DiagnosticReport/code/coding/system: the code of any other system is a reportCodeInOtherSystem", () => {
  assert.deepEqual(version["cascade:reportCodeInOtherSystem"], ["B12^^https://lab.example/report-codes"]);
});

test("DiagnosticReport/code/coding/code is read trimmed", () => {
  const padded = convert(change(source, "code.coding", [{ system: LOINC, code: " 2132-9 " }]));
  assert.deepEqual(padded.version["cascade:reportCode"], ["http://loinc.org/rdf/2132-9"]);
});

test("DiagnosticReport/code/coding/code that is blank is not carried, and is reported", () => {
  const blank = convert(change(source, "code.coding", [{ system: LOINC, code: " " }]));
  assert.equal(blank.version["cascade:reportCode"], undefined);
  assert.deepEqual(blank.notes["/code/coding/0/code"], { "fhirr4:codingNotCarried": " " });
});

test("DiagnosticReport/code/coding/display is reportName when there is no code/text: the first display", () => {
  const first = convert(change(source, "code.text", undefined));
  assert.deepEqual(first.version["cascade:reportName"], ["Cobalamin in Serum"]);
});

test("DiagnosticReport/code/coding/display is the second coding's when the first has none", () => {
  assert.equal(source.code.coding.length, 2);
  const untexted = change(source, "code.text", undefined);
  const displayless = change(untexted, "code.coding[0].display", undefined);
  const second = convert(change(displayless, "code.coding[1].display", "Second display"));
  assert.deepEqual(second.version["cascade:reportName"], ["Second display"]);
});

test("DiagnosticReport/code/text is reportName", () => {
  assert.deepEqual(version["cascade:reportName"], [source.code.text]);
});

test("DiagnosticReport/subject/reference to a Group links nothing and is reported at the reference", () => {
  const toGroup = convert(change(source, "subject.reference", "Group/g1"), { facts });
  assert.equal(toGroup.version["cascade:patient"], undefined);
  assert.deepEqual(toGroup.notes["/subject/reference"], { "fhirr4:referenceNotToAPatient": "Group/g1" });
});

test("DiagnosticReport/subject/reference of Patient/<id>, from no known server, links nothing and is reported", () => {
  const unplaced = convert(source);
  assert.equal(unplaced.version["cascade:patient"], undefined);
  assert.deepEqual(unplaced.notes["/subject/reference"], { "fhirr4:referenceWithoutServer": source.subject.reference });
});

test("DiagnosticReport/effectiveDateTime is reportEffectiveTime", () => {
  assert.deepEqual(version["cascade:reportEffectiveTime"], [`${source.effectiveDateTime}^^xsd:date`]);
});

test("DiagnosticReport/effectiveDateTime written to the minute keeps what was written on its padded node", () => {
  const minute = convert(change(source, "effectiveDateTime", "2019-03-14T09:30Z"));
  const padded = minute.node(minute.version["cascade:paddedDateTime"]);
  assert.deepEqual(padded["cascade:paddedDateTimeProperty"], ["cascade:reportEffectiveTime"]);
  assert.deepEqual(padded["cascade:timeAsWritten"], ["2019-03-14T09:30Z"]);
});

test("DiagnosticReport/effectiveDateTime that is not a date is not carried, and is reported", () => {
  const impossible = convert(change(source, "effectiveDateTime", "2019-02-30"));
  assert.equal(impossible.version["cascade:reportEffectiveTime"], undefined);
  assert.deepEqual(impossible.notes["/effectiveDateTime"], { "fhirr4:dateNotCarried": "2019-02-30" });
});

test("DiagnosticReport/_effectiveDateTime/extension: a data-absent-reason says why there is no effective time", () => {
  const withoutTime = change(source, "effectiveDateTime", undefined);
  const unknown = convert(change(withoutTime, "_effectiveDateTime", { extension: [ABSENT_REASON] }));
  assert.deepEqual(unknown.absent, { "cascade:reportEffectiveTime": UNKNOWN });
});

test("DiagnosticReport/_effectiveDateTime/extension beside a written effectiveDateTime gives no absent reason", () => {
  const written = convert(change(source, "_effectiveDateTime", { extension: [ABSENT_REASON] }));
  assert.deepEqual(written.absent, {});
});

test("DiagnosticReport/_effectiveDateTime/extension beside an effectivePeriod is reported, not carried", () => {
  const period = change(change(source, "effectiveDateTime", undefined), "effectivePeriod", { start: "2026-08-14" });
  const written = convert(change(period, "_effectiveDateTime", { extension: [ABSENT_REASON] }));
  const reported = { "fhirr4:absentReasonNotCarried": "unknown" };
  assert.deepEqual(written.absent, {});
  assert.deepEqual(written.notes["/_effectiveDateTime/extension/0/valueCode"], reported);
});

test("DiagnosticReport/effectivePeriod/start is reportEffectiveTime when there is no effectiveDateTime", () => {
  const withoutTime = change(source, "effectiveDateTime", undefined);
  const period = convert(change(withoutTime, "effectivePeriod", { start: "2026-08-14T09:30:00Z" }));
  assert.deepEqual(period.version["cascade:reportEffectiveTime"], ["2026-08-14T09:30:00Z^^xsd:dateTime"]);
});

test("DiagnosticReport/effectivePeriod/end is reportEffectiveEndTime, typed by how precisely it was written", () => {
  const withoutTime = change(source, "effectiveDateTime", undefined);
  const period = { start: "2026-08-14T09:30:00Z", end: "2026-08-15" };
  const ended = convert(change(withoutTime, "effectivePeriod", period), { facts });
  assert.deepEqual(ended.version["cascade:reportEffectiveTime"], ["2026-08-14T09:30:00Z^^xsd:dateTime"]);
  assert.deepEqual(ended.version["cascade:reportEffectiveEndTime"], ["2026-08-15^^xsd:date"]);
  assert.equal(ended.notes["/effectivePeriod/end"], undefined);
});

test("DiagnosticReport/effectivePeriod/end written to the minute keeps what was written on its padded node", () => {
  const withoutTime = change(source, "effectiveDateTime", undefined);
  const ended = convert(change(withoutTime, "effectivePeriod", { end: "2026-08-15T09:45Z" }));
  assert.deepEqual(ended.version["cascade:reportEffectiveEndTime"], ["2026-08-15T09:45:00Z^^xsd:dateTime"]);
  const padded = ended.node(ended.version["cascade:paddedDateTime"]);
  assert.deepEqual(padded["cascade:paddedDateTimeProperty"], ["cascade:reportEffectiveEndTime"]);
  assert.deepEqual(padded["cascade:timeAsWritten"], ["2026-08-15T09:45Z"]);
});

test("DiagnosticReport/effectivePeriod/_end/extension: a data-absent-reason says why there is no reportEffectiveEndTime", () => {
  const open = change(change(source, "effectiveDateTime", undefined), "effectivePeriod", { start: "2026-08-14" });
  const unknown = convert(change(open, "effectivePeriod._end", { extension: [ABSENT_REASON] }));
  assert.deepEqual(unknown.absent, { "cascade:reportEffectiveEndTime": UNKNOWN });
  const closed = change(change(open, "effectivePeriod.end", "2026-08-15"), "effectivePeriod._end", { extension: [ABSENT_REASON] });
  assert.deepEqual(convert(closed).absent, {});
});

test("DiagnosticReport/effectivePeriod/end that is no date is not carried, and is reported", () => {
  const withoutTime = change(source, "effectiveDateTime", undefined);
  const impossible = convert(change(withoutTime, "effectivePeriod", { end: "2026-02-30" }));
  assert.equal(impossible.version["cascade:reportEffectiveEndTime"], undefined);
  assert.deepEqual(impossible.notes["/effectivePeriod/end"], { "fhirr4:dateNotCarried": "2026-02-30" });
});

test("DiagnosticReport/effectivePeriod/start beside an effectiveDateTime is not carried, and is reported holding it", () => {
  const both = convert(change(source, "effectivePeriod", { start: "2026-08-01" }), { facts });
  assert.deepEqual(both.version, version);
  assert.deepEqual(both.notes["/effectivePeriod/start"], { "fhirr4:reportEffectivePeriodStartBesideDateTime": "2026-08-01" });
});

test("DiagnosticReport/effectivePeriod/end beside an effectiveDateTime is not carried, and is reported with the start", () => {
  const both = convert(change(source, "effectivePeriod", { start: "2026-08-15", end: "2026-08-16" }), { facts });
  assert.equal(both.version["cascade:reportEffectiveEndTime"], undefined);
  assert.deepEqual(both.notes["/effectivePeriod/end"], { "fhirr4:reportEffectivePeriodStartBesideDateTime": "2026-08-16" });
});

test("DiagnosticReport/identifier is a dcterms:identifier typed by its system", () => {
  const identified = convert(change(source, "identifier", [{ system: "urn:example", value: "r-1" }]), { facts });
  assert.deepEqual(identified.version["dcterms:identifier"], ["r-1^^urn:example"]);
  assert.equal(identified.notes["/identifier/0"], undefined);
});

test("DiagnosticReport/issued is dct:issued, an instant, and no longer reportIssuedTime", () => {
  assert.deepEqual(version["dcterms:issued"], [`${source.issued}^^xsd:dateTime`]);
  assert.equal(version["cascade:reportIssuedTime"], undefined);
});

test("DiagnosticReport/issued without its seconds, or with no zone, is not carried, and is reported", () => {
  for (const written of ["2026-08-14T10:00Z", "2026-08-14T10:00:00", "2026-08-14"]) {
    const refused = convert(change(source, "issued", written));
    assert.equal(refused.version["dcterms:issued"], undefined, written);
    assert.deepEqual(refused.notes["/issued"], { "fhirr4:dateNotCarried": written });
  }
});

test("DiagnosticReport/_issued/extension: a data-absent-reason says why there is no dct:issued", () => {
  const unissued = change(source, "issued", undefined);
  const unknown = convert(change(unissued, "_issued", { extension: [ABSENT_REASON] }));
  assert.deepEqual(unknown.absent, { "dcterms:issued": UNKNOWN });
});

test("DiagnosticReport/_issued/extension beside a written issued gives no absent reason", () => {
  const written = convert(change(source, "_issued", { extension: [ABSENT_REASON] }));
  assert.deepEqual(written.absent, {});
});

test("DiagnosticReport/performer/reference attributes the report to that Organization's record", () => {
  const name = { resourceType: "Organization", id: "lab-1", name: "Lab One" };
  const entries = [{ fullUrl: `${SERVER}/Organization/lab-1`, resource: name }, { resource: source }];
  const bundle = { resourceType: "Bundle", type: "collection", entry: entries };
  const organization = convert(bundle, { at: "/entry/0", facts });
  assert.deepEqual(version["prov:wasAttributedTo"], [organization.record.id]);
});

test("DiagnosticReport/performer/reference, from no known server, attributes nothing and names no record", () => {
  const unplaced = convert(source);
  assert.equal(unplaced.version["prov:wasAttributedTo"], undefined);
  assert.deepEqual(unplaced.notes["/performer/0/reference"], { [NOT_NAMED]: "Organization/lab-1" });
});

test("DiagnosticReport/performer/reference to a Practitioner attributes nothing: the Practitioner is a reportIssuer", () => {
  const practitioner = convert(change(source, "performer", [{ reference: "Practitioner/p1" }]), { facts });
  assert.equal(practitioner.version["prov:wasAttributedTo"], undefined);
  assert.equal(practitioner.node(practitioner.version["cascade:reportIssuer"])["cascade:participantPractitioner"]?.length, 1);
  assert.equal(practitioner.notes["/performer/0/reference"], undefined);
});

test("DiagnosticReport/result/reference to Observation/<id> links the report to that Observation's record", () => {
  const result = convert(observation("b12-1", "2132-9"), { facts });
  assert.deepEqual(version["obo:RO_0002351"], [result.record.id]);
});

test("DiagnosticReport/result/reference that names no record is not carried, and is reported at the reference", () => {
  const unnamed = [{ reference: "#folate" }, { reference: "https://other.example/fhir/Observation/x" }];
  const reported = convert(change(source, "result", unnamed), { facts });
  assert.equal(reported.version["obo:RO_0002351"], undefined);
  assert.deepEqual(reported.notes["/result/0/reference"], { "fhirr4:reportResultNotNamed": "#folate" });
  assert.deepEqual(reported.notes["/result/1/reference"], { "fhirr4:reportResultNotNamed": unnamed[1].reference });
});

// The report and the entries after it, in a Bundle. A `held` entry has a fullUrl: its address on the server, or `urn`.
const held = (resource, urn) => ({ fullUrl: urn ?? `${SERVER}/${resource.resourceType}/${resource.id}`, resource });
const bundleOf = (...entries) => ({ resourceType: "Bundle", type: "collection", entry: entries });
const resulting = (...references) => change(source, "result", references.map((reference) => ({ reference })));
const reportedIn = (...entries) => convert(bundleOf(...entries), { at: "/entry/0", facts });
const URN = "urn:uuid:5d0f5f0e-2a6c-4c1e-9b1a-000000000001";
const RESULT = "obo:RO_0002351";
const AT_RESULT = "/resource/result/0/reference";
const B12 = observation("b12-1", "2132-9");
const PANEL = { ...observation("panel-1", "58410-2"), hasMember: [{ reference: "Observation/b12-1" }] };
const HEART_RATE = change(observation("hr-1", "8867-4"), "category[0].coding[0].code", "vital-signs");
const LAB = { resourceType: "Organization", id: "lab-1", name: "Lab One" };
const b12Record = convert(B12, { facts }).record;
const notNamed = (reference) => ({ "fhirr4:reportResultNotNamed": reference });

test("DiagnosticReport/result/reference of an absolute URL with a version names the Observation", () => {
  const versioned = reportedIn(held(resulting(`${SERVER}/Observation/b12-1/_history/2`)), held(B12));
  assert.deepEqual(versioned.version[RESULT], [b12Record.id]);
});

test("DiagnosticReport/result/reference of an absolute URL names the Observation, from a report under a urn", () => {
  const fromUrn = reportedIn(held(resulting(`${SERVER}/Observation/b12-1`), URN), held(B12));
  assert.deepEqual(fromUrn.version[RESULT], [b12Record.id]);
});

test("DiagnosticReport/result/reference: a result named by a 65-character id is linked, by either form", () => {
  const long = observation(`b12-${"0123456789".repeat(6)}0`, "2132-9");
  assert.equal(long.id.length, 65);
  const held65 = held(long);
  for (const written of [`Observation/${long.id}`, `${SERVER}/Observation/${long.id}`, `${SERVER}/Observation/${long.id}/_history/2`]) {
    const bundle = bundleOf(held(resulting(written)), held65);
    const linked = convert(bundle, { at: "/entry/0", facts }).version[RESULT];
    assert.deepEqual(linked, [convert(bundle, { at: "/entry/1", facts }).record.id], written);
  }
});

test("DiagnosticReport/result/reference to a 65-character id that no entry holds is still reported when it names another server", () => {
  const written = `https://other.example/fhir/Observation/b12-${"0123456789".repeat(6)}0`;
  const unnamed = reportedIn(held(resulting(written)), held(B12));
  assert.equal(unnamed.version[RESULT], undefined);
  assert.deepEqual(unnamed.notes[AT_RESULT], notNamed(written));
});

test("DiagnosticReport/result/reference to a panel names its record", () => {
  const named = reportedIn(held(resulting("Observation/panel-1")), held(PANEL));
  assert.deepEqual(named.version[RESULT], [convert(bundleOf(held(resulting("Observation/panel-1")), held(PANEL)), { at: "/entry/1", facts }).record.id]);
});

test("DiagnosticReport/result/reference to a vital sign names its record", () => {
  const named = reportedIn(held(resulting("Observation/hr-1")), held(HEART_RATE));
  assert.deepEqual(named.version[RESULT], [convert(bundleOf(held(resulting("Observation/hr-1")), held(HEART_RATE)), { at: "/entry/1", facts }).record.id]);
});

test("DiagnosticReport/result/reference to an Observation of any category names its record", () => {
  const exam = change(HEART_RATE, "category[0].coding[0].code", "exam");
  const named = reportedIn(held(resulting("Observation/hr-1")), held(exam));
  assert.deepEqual(named.version[RESULT], [convert(bundleOf(held(resulting("Observation/hr-1")), held(exam)), { at: "/entry/1", facts }).record.id]);
});

test("DiagnosticReport/result/reference to Observation/<id> of one held under a urn:uuid names no record", () => {
  const unnamed = reportedIn(held(resulting("Observation/b12-1")), held(B12, URN));
  assert.equal(unnamed.version[RESULT], undefined);
  assert.deepEqual(unnamed.notes[AT_RESULT], notNamed("Observation/b12-1"));
});

test("DiagnosticReport/result/reference of Observation/<id>, from a report under a urn:uuid, names no record", () => {
  const unnamed = reportedIn(held(resulting("Observation/b12-1"), URN), held(B12));
  assert.equal(unnamed.version[RESULT], undefined);
  assert.deepEqual(unnamed.notes[AT_RESULT], notNamed("Observation/b12-1"));
});

test("DiagnosticReport/result/reference to an id that two entries hold names no record, and is reported", () => {
  const unnamed = reportedIn(held(resulting("Observation/b12-1")), held(B12), held(B12));
  assert.equal(unnamed.version[RESULT], undefined);
  assert.deepEqual(unnamed.notes[AT_RESULT], notNamed("Observation/b12-1"));
});

test("DiagnosticReport/result/reference to the urn:uuid of one entry names that Observation's record", () => {
  const bundle = bundleOf(held(resulting(URN)), held(B12, URN));
  const named = convert(bundle, { at: "/entry/0", facts }).version[RESULT];
  assert.deepEqual(named, [convert(bundle, { at: "/entry/1", facts }).record.id]);
});

test("DiagnosticReport/result/reference to a urn:uuid that two entries hold names no record, and is reported", () => {
  const unnamed = reportedIn(held(resulting(URN)), held(B12, URN), held(B12, URN));
  assert.equal(unnamed.version[RESULT], undefined);
  assert.deepEqual(unnamed.notes[AT_RESULT], notNamed(URN));
});

test("DiagnosticReport/performer/reference to an Organization held under a urn:uuid attributes nothing", () => {
  const unnamed = reportedIn(held(source), held(LAB, URN));
  assert.equal(unnamed.version["prov:wasAttributedTo"], undefined);
  assert.deepEqual(unnamed.notes["/resource/performer/0/reference"], { [NOT_NAMED]: "Organization/lab-1" });
});

test("DiagnosticReport/performer/reference to an id that two Organizations hold attributes nothing: the issuer is still that id's organization", () => {
  const unnamed = reportedIn(held(source), held(LAB), held(LAB));
  assert.equal(unnamed.version["prov:wasAttributedTo"], undefined);
  assert.equal(unnamed.node(unnamed.version["cascade:reportIssuer"])["cascade:participantOrganization"]?.length, 1);
});

test("DiagnosticReport/conclusion is reportConclusion", () => {
  assert.deepEqual(version["cascade:reportConclusion"], [source.conclusion]);
});

test("DiagnosticReport/conclusionCode/coding/code is a reportConclusionCode, the code in its table", () => {
  assert.deepEqual(version["cascade:reportConclusionCode"], ["http://snomed.info/id/190634004"]);
  assert.equal(notes["/conclusionCode/0/coding/0/code"], undefined);
});

test("DiagnosticReport/conclusionCode/coding/system: the code of a system with no table is reported", () => {
  const unlisted = { coding: [{ system: "http://example.org/x", code: "9" }] };
  const other = convert(change(source, "conclusionCode", [unlisted]));
  assert.equal(other.version["cascade:reportConclusionCode"], undefined);
  assert.deepEqual(other.notes["/conclusionCode/0/coding/0/code"], { "fhirr4:codingNotCarried": "9" });
});

test("DiagnosticReport/conclusionCode/coding/system: the code of a listed system with no stem is reported", () => {
  const hcpcs = { coding: [{ system: "http://www.cms.gov/Medicare/Coding/HCPCSReleaseCodeSets", code: "G0101" }] };
  const listed = convert(change(source, "conclusionCode", [hcpcs]));
  assert.equal(listed.version["cascade:reportConclusionCode"], undefined);
  assert.deepEqual(listed.notes["/conclusionCode/0/coding/0/code"], { "fhirr4:codingNotCarried": "G0101" });
});

test("DiagnosticReport/presentedForm: each attachment is a node named by what it holds, not by its place", () => {
  assert.equal(version["cascade:attachment"].length, 2);
  for (const name of version["cascade:attachment"]) assert.match(name.replace(`${version.id}#`, "#"), /^#attachment-[A-Za-z0-9_-]{16}$/);
});

test("DiagnosticReport/presentedForm in either order gives one version", () => {
  const reversed = convert(change(source, "presentedForm", [...source.presentedForm].reverse()), { facts });
  assert.equal(reversed.version.id, version.id);
  assert.deepEqual(reversed.version["cascade:attachment"], version["cascade:attachment"]);
});

test("Attachment/contentType is attachmentContentType", () => {
  assert.deepEqual(pdfAttachment["cascade:attachmentContentType"], ["application/pdf"]);
  assert.deepEqual(textAttachment["cascade:attachmentContentType"], ["text/plain"]);
});

test("Attachment/url is attachmentUrl, as the source wrote it", () => {
  assert.deepEqual(pdfAttachment["cascade:attachmentUrl"], ["Binary/b12-pdf^^xsd:anyURI"]);
});

test("Attachment/url with no data reports the content as not read, at the url, its content type the value", () => {
  assert.deepEqual(notes["/presentedForm/0/url"], { "fhirr4:attachmentDataNotRead": "application/pdf" });
});

test("Attachment/title is attachmentTitle", () => {
  assert.deepEqual(pdfAttachment["cascade:attachmentTitle"], ["Report"]);
});

test("Attachment/title that is empty is not carried", () => {
  const untitled = convert(presenting({ contentType: "application/pdf", url: "Binary/b12-pdf", title: "" }));
  assert.equal(untitled.node(untitled.version["cascade:attachment"])["cascade:attachmentTitle"], undefined);
});

test("Attachment/data of type text/plain is narrativeText, decoded", () => {
  assert.deepEqual(version["cascade:narrativeText"], ["Low vitamin B12."]);
});

test("Attachment/data of type text/plain is not held by the attachment's node", () => {
  assert.deepEqual(Object.keys(textAttachment).sort(), ["cascade:attachmentContentType", "id"]);
});

test("Attachment/data of type text/html is narrativeText without its markup, an empty line between its paragraphs", () => {
  const html = base64("<div><p>Low &amp; <b>flat</b></p><p>Repeat</p></div>");
  const converted = convert(presenting({ contentType: "text/html", data: html }));
  assert.deepEqual(converted.version["cascade:narrativeText"], ["Low & flat\r\n\r\nRepeat"]);
});

test("Attachment/data of any other type is not carried, and is reported at the data with its content type", () => {
  const pdf = convert(presenting({ contentType: "application/pdf", data: base64("%PDF-1.4") }));
  assert.deepEqual(pdf.notes["/presentedForm/0/data"], { "fhirr4:attachmentDataNotRead": "application/pdf" });
});

test("Attachment/data of a second text attachment is not carried, and is reported at the data", () => {
  const first = { contentType: "text/plain", data: base64("First") };
  const second = { contentType: "text/plain", data: base64("Second") };
  const two = convert(presenting(first, second));
  assert.deepEqual(two.version["cascade:narrativeText"], ["First"]);
  assert.deepEqual(two.notes["/presentedForm/1/data"], { "fhirr4:textAttachmentNotCarried": "text/plain" });
});

// What the adapter chooses, and what it reports.

test("DiagnosticReport/conclusion that is empty is not carried", () => {
  assert.equal(convert(change(source, "conclusion", "")).version["cascade:reportConclusion"], undefined);
});

test("DiagnosticReport/code/text that is empty is reported, and a coding's display is the reportName", () => {
  assert.equal(source.code.coding[0].display, "Cobalamin in Serum");
  const made = convert(change(source, "code.text", ""));
  assert.deepEqual(made.version["cascade:reportName"], ["Cobalamin in Serum"]);
  assert.ok("/code/text" in made.notes);
});

test("DiagnosticReport/result/reference of '#' and an id links the report to the Observation it contains", () => {
  const withFolate = change(source, "contained", [observation("folate", "2284-8")]);
  const containing = change(withFolate, "result", [{ reference: "#folate" }]);
  const contained = convert(containing, { at: "/contained/0", facts });
  assert.deepEqual(convert(containing, { facts }).version["obo:RO_0002351"], [contained.record.id]);
});

test("DiagnosticReport contained in another resource is read at its place, as one on its own is", () => {
  const holder = { resourceType: "Condition", id: "holder", contained: [source] };
  const contained = convert(holder, { at: "/contained/0", facts });
  assert.deepEqual(contained.version["cascade:reportName"], version["cascade:reportName"]);
});

test("DiagnosticReport contained in the record has its text/div beside a text attachment reported, holding the contained path", () => {
  const reported = convert(change(source, "contained", [source]), { facts }).notes["/contained/0/text/div"];
  assert.deepEqual(reported, { "fhirr4:narrative": "/contained/text/div" });
});

const containingHeartRate = change(change(source, "contained", [HEART_RATE]), "result", [{ reference: "#hr-1" }]);

test("DiagnosticReport/result/reference of '#' and an id of a vital sign names the contained record", () => {
  const named = convert(containingHeartRate, { facts });
  assert.deepEqual(named.version[RESULT], [convert(containingHeartRate, { at: "/contained/0", facts }).record.id]);
});

test("DiagnosticReport/code/coding/system: a coding with no system is not carried, and is reported at its code", () => {
  const unsystemed = convert(change(source, "code.coding", [{ code: "B12" }]), { facts });
  assert.equal(unsystemed.version["cascade:reportCodeInOtherSystem"], undefined);
  assert.deepEqual(unsystemed.notes["/code/coding/0/code"], { "fhirr4:codingNotCarried": "B12" });
});

test("DiagnosticReport/issued with fractions of a second is dct:issued as written", () => {
  const fractional = convert(change(source, "issued", "2026-08-14T10:00:00.25Z"));
  assert.deepEqual(fractional.version["dcterms:issued"], ["2026-08-14T10:00:00.25Z^^xsd:dateTime"]);
});

test("DiagnosticReport/text/div: a br breaks the line, a paragraph ends with an empty line, and other tags go", () => {
  assert.deepEqual(narrated("<p>B12<br/>in 3 months</p><b>Low</b>"), ["B12\r\nin 3 months\r\n\r\nLow"]);
});

test("DiagnosticReport/text/div: a table's rows and cells each break the line", () => {
  assert.deepEqual(narrated("<table><tr><td>B12</td><td>150 pg/mL</td></tr></table>"), ["B12\r\n150 pg/mL"]);
});

test("DiagnosticReport/text/div: the entities &lt; &gt; &amp; &quot; &apos; are read", () => {
  assert.deepEqual(narrated("&lt;200 &gt;100 &amp; &quot;low&quot; &apos;B12&apos;"), [`<200 >100 & "low" 'B12'`]);
});

test("DiagnosticReport/text/div: the numeric entity &#39; is read as an apostrophe", () => {
  assert.deepEqual(narrated("&#39;B12&#39;"), ["'B12'"]);
});

test("DiagnosticReport/text/div: the numeric entities &#160; and &#8211; and the hex &#x2014; are read", () => {
  assert.deepEqual(narrated("B12&#160;low &#8211; repeat &#x2014; again"), ["B12\u00a0low – repeat — again"]);
});

test("DiagnosticReport/text/div: &nbsp; is read as a no-break space", () => {
  assert.deepEqual(narrated("B12&nbsp;low"), ["B12\u00a0low"]);
});

test("Attachment/data of text/plain is kept as written, trimmed; one of only white space is passed over", () => {
  const blank = { contentType: "text/plain", data: base64("   ") };
  const angled = { contentType: "text/plain", data: base64("  B12 < 200 and > 100\n") };
  const kept = convert(presenting(blank, angled));
  assert.deepEqual(kept.version["cascade:narrativeText"], ["B12 < 200 and > 100"]);
});

test("Attachment/data beside an url is reported at the data alone", () => {
  const both = convert(presenting({ contentType: "application/pdf", data: base64("%PDF"), url: "Binary/b12-pdf" }));
  assert.deepEqual(both.notes["/presentedForm/0/data"], { "fhirr4:attachmentDataNotRead": "application/pdf" });
  assert.equal(both.notes["/presentedForm/0/url"], undefined);
});

test("DiagnosticReport/issued that is no date is not carried, and is reported", () => {
  const impossible = convert(change(source, "issued", "2026-02-30T10:00:00Z"));
  assert.equal(impossible.version["dcterms:issued"], undefined);
  assert.deepEqual(impossible.notes["/issued"], { "fhirr4:dateNotCarried": "2026-02-30T10:00:00Z" });
});

test("DiagnosticReport/basedOn is basedOn, an order's record, one for each", () => {
  const order = convert({ resourceType: "MedicationRequest", id: "mr-1", status: "active", intent: "order" }, { facts });
  const made = convert(change(source, "basedOn", [{ reference: "MedicationRequest/mr-1" }, { reference: "CarePlan/plan-1" }]), { facts });
  assert.equal(made.version["cascade:basedOn"].length, 2);
  assert.ok(made.version["cascade:basedOn"].includes(order.record.id));
});

test("DiagnosticReport/basedOn that names no order is reported at it, with its words", () => {
  const made = convert(change(source, "basedOn", [{ reference: "Observation/o1" }, { display: "Lipid panel order" }]), { facts });
  assert.equal(made.version["cascade:basedOn"], undefined);
  assert.deepEqual(made.notes["/basedOn/0/reference"], { "fhirr4:basedOnNotNamed": "Observation/o1" });
  assert.deepEqual(made.notes["/basedOn/1"], { "fhirr4:basedOnNotNamed": "Lipid panel order" });
});

test("DiagnosticReport/specimen is a specimen's record, one for each, and is not copied to the results", () => {
  const specimen = convert({ resourceType: "Specimen", id: "spec-1" }, { facts });
  const other = convert({ resourceType: "Specimen", id: "spec-2" }, { facts });
  const made = convert(change(source, "specimen", [{ reference: "Specimen/spec-1" }, { reference: "Specimen/spec-2" }]), { facts });
  assert.deepEqual(made.version["cascade:specimen"], [specimen.record.id, other.record.id].sort());
});

test("DiagnosticReport/specimen that names no record is reported", () => {
  const made = convert(change(source, "specimen", [{ reference: "Patient/p1" }]), { facts });
  assert.equal(made.version["cascade:specimen"], undefined);
  assert.deepEqual(made.notes["/specimen/0/reference"], { "fhirr4:specimenNotNamed": "Patient/p1" });
});

const mediaOf = (made) => (made.version["cascade:media"] ?? []).map((name) => made.node(name)).sort((a, b) => a.id.localeCompare(b.id));
const imaged = (...media) => convert(change(source, "media", media), { facts });

test("DiagnosticReport/media is a media node with its comment and its link, one for each", () => {
  const made = imaged({ comment: "Smear photograph", link: { reference: "Media/m1" } }, { link: { reference: "https://x.example/fhir/Media/m2" } });
  const held = mediaOf(made).map((media) => [media["cascade:mediaComment"], media["cascade:mediaLink"]]).sort();
  const given = [
    [["Smear photograph"], ["Media/m1^^xsd:anyURI"]],
    [undefined, ["https://x.example/fhir/Media/m2^^xsd:anyURI"]],
  ];
  assert.deepEqual(held, given.sort());
});

test("DiagnosticReport/media/link with a display and no reference keeps the comment and reports the link's words", () => {
  const made = imaged({ comment: "Slide", link: { display: "Slide 4" } });
  assert.deepEqual(mediaOf(made).map((media) => media["cascade:mediaComment"]), [["Slide"]]);
  assert.equal(mediaOf(made)[0]["cascade:mediaLink"], undefined);
  assert.deepEqual(made.notes["/media/0/link"], { "fhirr4:reportMediaNotCarried": "Slide 4" });
});

test("DiagnosticReport/media with nothing to carry makes no node, and is reported", () => {
  const made = imaged({ link: { identifier: { value: "IMG-9" } } });
  assert.equal(made.version["cascade:media"], undefined);
  assert.deepEqual(made.notes["/media/0/link"], { "fhirr4:reportMediaNotCarried": "IMG-9" });
});

test("DiagnosticReport/media that says the same twice is one node", () => {
  const one = { comment: "Slide", link: { reference: "Media/m1" } };
  assert.equal(mediaOf(imaged(one, one)).length, 1);
});

test("DiagnosticReport/category of text alone names no code, and is reported holding the text", () => {
  const made = convert(change(source, "category[2]", { text: "Laboratory" }), { facts });
  assert.deepEqual(made.version["cascade:reportCategory"], version["cascade:reportCategory"]);
  assert.deepEqual(made.notes["/category/2/text"], { "fhirr4:reportCategoryWithoutCoding": "Laboratory" });
});

test("DiagnosticReport/media/link to a contained resource is not written as a link, and is reported", () => {
  const made = imaged({ comment: "Slide", link: { reference: "#m" } });
  assert.deepEqual(mediaOf(made).map((media) => media["cascade:mediaComment"]), [["Slide"]]);
  assert.equal(mediaOf(made)[0]["cascade:mediaLink"], undefined);
  assert.deepEqual(made.notes["/media/0/link"], { "fhirr4:reportMediaNotCarried": "#m" });
  const alone = imaged({ link: { reference: "#m" } });
  assert.equal(alone.version["cascade:media"], undefined);
  assert.deepEqual(alone.notes["/media/0/link"], { "fhirr4:reportMediaNotCarried": "#m" });
});

test("DiagnosticReport/media/comment that is not a string is reported, beside a link", () => {
  const made = imaged({ comment: { text: "Slide" }, link: { reference: "Media/m1" } });
  assert.equal(mediaOf(made)[0]["cascade:mediaComment"], undefined);
  assert.ok("fhirr4:reportMediaNotCarried" in (made.notes["/media/0/comment"] ?? {}));
});

test("DiagnosticReport/basedOn is written to an order of a kind with no table, contained or an entry", () => {
  const urn = "urn:uuid:5d0f5f0e-2a6c-4c1e-9b1a-000000000002";
  const order = { resourceType: "ServiceRequest", id: "sr1", status: "active", intent: "order" };
  const inside = convert(change(change(source, "contained", [order]), "basedOn", [{ reference: "#sr1" }]), { facts });
  assert.equal(inside.version["cascade:basedOn"]?.length, 1);
  const bundle = { resourceType: "Bundle", type: "collection", entry: [
    { resource: { ...source, basedOn: [{ reference: urn }] } },
    { fullUrl: urn, resource: order },
  ] };
  const held = convert(bundle, { at: "/entry/0", facts });
  assert.equal(held.version["cascade:basedOn"]?.length, 1);
  assert.equal(held.notes["/basedOn/0/reference"], undefined);
});

test("DiagnosticReport/performer is a participant by reportIssuer: its name and its practitioner", () => {
  const made = convert(change(source, "performer", [{ reference: "Practitioner/p9", display: "Dr. Ana Reyes" }]), { facts });
  const participant = made.node(made.version["cascade:reportIssuer"]);
  assert.deepEqual(participant["foaf:name"], ["Dr. Ana Reyes"]);
  assert.equal(participant["cascade:participantPractitioner"]?.length, 1);
});

test("DiagnosticReport/resultsInterpreter is a participant by resultsInterpreter: its name and its practitioner", () => {
  const made = convert(change(source, "resultsInterpreter", [{ reference: "Practitioner/p9", display: "Dr. Ana Reyes" }]), { facts });
  const participant = made.node(made.version["cascade:resultsInterpreter"]);
  assert.deepEqual(participant["foaf:name"], ["Dr. Ana Reyes"]);
  assert.equal(participant["cascade:participantPractitioner"]?.length, 1);
});

test("DiagnosticReport/encounter is cascade:encounter, whether or not the document holds the visit", () => {
  const made = convert(change(source, "encounter", { reference: "Encounter/gone" }), { facts });
  assert.equal(made.version["cascade:encounter"]?.length, 1);
});
