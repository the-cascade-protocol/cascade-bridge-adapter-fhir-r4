// How each field of a FHIR DiagnosticReport is mapped, and each field of the Attachment its presentedForm
// holds: a test for each line of vocab/fhir-carried.txt, its name starting with that line. `source` is
// converted once; a test that needs the document to differ converts a copy with that one place changed.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { change, convert } from "../../cascade-bridge-rs/hosts/node/small-tests.mjs";

const source = JSON.parse(readFileSync(new URL("./diagnostic-report.json", import.meta.url), "utf8"));
const facts = "fixtures/facts/meridian.ttl";
const { version, record, arrival, notes, node } = convert(source, { facts });
const SERVER = "https://fhir.meridian.example/api/FHIR/R4";
const LOINC = "http://loinc.org";
const ABSENT_REASON = { url: "http://hl7.org/fhir/StructureDefinition/data-absent-reason", valueCode: "unknown" };
const UNKNOWN = "https://ns.cascadeprotocol.org/codes/data-absent-reason/unknown";
const base64 = (text) => Buffer.from(text).toString("base64");

// The document with these attachments as its presentedForm.
const presenting = (...attachments) => change(source, "presentedForm", attachments);

test("DiagnosticReport/id is the record's sourceRecordId, and the end of its sourceUrl", () => {
  assert.deepEqual(record["cascade:sourceRecordId"], [source.id]);
  assert.deepEqual(record["cascade:sourceUrl"], [`${SERVER}/DiagnosticReport/${source.id}`]);
});

test("DiagnosticReport/id names the record: another id, another record; the same id, other content, the same", () => {
  assert.notEqual(convert(change(source, "id", "another"), { facts }).record.id, record.id);
  assert.equal(convert(change(source, "conclusion", "Normal"), { facts }).record.id, record.id);
});

test("DiagnosticReport/meta: versionId and lastUpdated are the arrival's pav:version and pav:lastUpdateOn", () => {
  assert.deepEqual(arrival["pav:version"], [source.meta.versionId]);
  assert.deepEqual(arrival["pav:lastUpdateOn"], [`${source.meta.lastUpdated}^^xsd:dateTime`]);
});

test("DiagnosticReport/text/div is narrativeText when no attachment carries the text, without its markup", () => {
  const unattached = convert(change(source, "presentedForm", undefined));
  assert.deepEqual(unattached.version["cascade:narrativeText"], ["Vitamin B12 low."]);
  assert.deepEqual(unattached.notes["/text/div"], undefined);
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
    "LAB^^http://terminology.hl7.org/CodeSystem/v2-0074",
  ]);
});

test("DiagnosticReport/category/coding/system types the reportCategory, whatever the system", () => {
  const other = convert(change(source, "category", [{ coding: [{ system: "http://example.org/kinds", code: "9" }] }]));
  assert.deepEqual(other.version["cascade:reportCategory"], ["9^^http://example.org/kinds"]);
});

test("DiagnosticReport/code/coding/system: a LOINC or SNOMED CT code is a reportCode, the code in its table", () => {
  const snomed = { system: "http://snomed.info/sct", code: "104915006" };
  const coded = convert(change(source, "code.coding", [{ system: LOINC, code: "2132-9" }, snomed]));
  assert.deepEqual(coded.version["cascade:reportCode"], [
    "http://loinc.org/rdf/2132-9",
    "http://snomed.info/id/104915006",
  ]);
});

test("DiagnosticReport/code/coding/system: the code of any other system is a reportCodeInOtherSystem", () => {
  assert.deepEqual(version["cascade:reportCodeInOtherSystem"], ["B12^^https://lab.example/report-codes"]);
});

test("DiagnosticReport/code/coding/code is read trimmed; a blank one is not carried, and is reported", () => {
  const padded = convert(change(source, "code.coding", [{ system: LOINC, code: " 2132-9 " }]));
  assert.deepEqual(padded.version["cascade:reportCode"], ["http://loinc.org/rdf/2132-9"]);
  const blank = convert(change(source, "code.coding", [{ system: LOINC, code: " " }]));
  assert.equal(blank.version["cascade:reportCode"], undefined);
  assert.deepEqual(blank.notes["/code/coding/0/code"], { "fhirr4:codingNotCarried": " " });
});

test("DiagnosticReport/code/coding/display is reportName when there is no code/text: the first display", () => {
  const untexted = change(source, "code.text", undefined);
  const first = convert(change(untexted, "code.coding[0].display", "First display"));
  assert.deepEqual(first.version["cascade:reportName"], ["First display"]);
  const displayless = change(untexted, "code.coding[0].display", undefined);
  const second = convert(change(displayless, "code.coding[1].display", "Second display"));
  assert.deepEqual(second.version["cascade:reportName"], ["Second display"]);
});

test("DiagnosticReport/code/text is reportName", () => {
  assert.deepEqual(version["cascade:reportName"], [source.code.text]);
});

test("DiagnosticReport/subject/reference links the report to that patient's record", () => {
  const patient = convert({ resourceType: "Patient", id: source.subject.reference.split("/")[1] }, { facts });
  assert.deepEqual(version["cascade:patient"], [patient.record.id]);
});

test("DiagnosticReport/subject/reference to a Group links nothing and is reported at the reference", () => {
  const toGroup = convert(change(source, "subject.reference", "Group/g1"), { facts });
  assert.equal(toGroup.version["cascade:patient"], undefined);
  assert.deepEqual(toGroup.notes["/subject/reference"], { "fhirr4:referenceNotToAPatient": "Group/g1" });
});

test("DiagnosticReport/effectiveDateTime is reportEffectiveTime, typed by how precisely it was written", () => {
  assert.deepEqual(version["cascade:reportEffectiveTime"], [`${source.effectiveDateTime}^^xsd:date`]);
  const year = convert(change(source, "effectiveDateTime", "2019"));
  assert.deepEqual(year.version["cascade:reportEffectiveTime"], ["2019^^xsd:gYear"]);
});

test("DiagnosticReport/effectiveDateTime written to the minute is reportEffectiveTime padded to the second", () => {
  const minute = convert(change(source, "effectiveDateTime", "2019-03-14T09:30Z"));
  assert.deepEqual(minute.version["cascade:reportEffectiveTime"], ["2019-03-14T09:30:00Z^^xsd:dateTime"]);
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

test("DiagnosticReport/effectivePeriod/start is reportEffectiveTime when there is no effectiveDateTime", () => {
  const withoutTime = change(source, "effectiveDateTime", undefined);
  const period = convert(change(withoutTime, "effectivePeriod", { start: "2026-08-14T09:30:00Z" }));
  assert.deepEqual(period.version["cascade:reportEffectiveTime"], ["2026-08-14T09:30:00Z^^xsd:dateTime"]);
});

test("DiagnosticReport/issued is reportIssuedTime, an instant", () => {
  assert.deepEqual(version["cascade:reportIssuedTime"], [`${source.issued}^^xsd:dateTime`]);
});

test("DiagnosticReport/issued without its seconds is not carried, and is reported", () => {
  const toTheMinute = convert(change(source, "issued", "2026-08-14T10:00Z"));
  assert.equal(toTheMinute.version["cascade:reportIssuedTime"], undefined);
  assert.deepEqual(toTheMinute.notes["/issued"], { "fhirr4:dateNotCarried": "2026-08-14T10:00Z" });
});

test("DiagnosticReport/_issued/extension: a data-absent-reason says why there is no reportIssuedTime", () => {
  const unissued = change(source, "issued", undefined);
  const unknown = convert(change(unissued, "_issued", { extension: [ABSENT_REASON] }));
  assert.deepEqual(unknown.absent, { "cascade:reportIssuedTime": UNKNOWN });
});

test("DiagnosticReport/performer/reference attributes the report to that Organization's record", () => {
  const name = { resourceType: "Organization", id: "lab-1", name: "Lab One" };
  const entries = [{ fullUrl: `${SERVER}/Organization/lab-1`, resource: name }, { resource: source }];
  const bundle = { resourceType: "Bundle", type: "collection", entry: entries };
  const organization = convert(bundle, { at: "/entry/0", facts });
  assert.deepEqual(version["prov:wasAttributedTo"], [organization.record.id]);
});

test("DiagnosticReport/performer/reference to a Practitioner attributes nothing and is reported", () => {
  const practitioner = convert(change(source, "performer", [{ reference: "Practitioner/p1" }]), { facts });
  assert.equal(practitioner.version["prov:wasAttributedTo"], undefined);
  const reported = { "fhirr4:performerCarriedOnlyAsOneOrganizationRecord": "Practitioner/p1" };
  assert.deepEqual(practitioner.notes["/performer/0/reference"], reported);
});

test("DiagnosticReport/result/reference to Observation/<id> links the report to that Observation's record", () => {
  const laboratory = { system: "http://terminology.hl7.org/CodeSystem/observation-category", code: "laboratory" };
  const observation = {
    resourceType: "Observation",
    id: source.result[0].reference.split("/")[1],
    status: "final",
    category: [{ coding: [laboratory] }],
    code: { coding: [{ system: LOINC, code: "2132-9" }] },
  };
  const result = convert(observation, { facts });
  assert.deepEqual(version["obo:RO_0002351"], [result.record.id]);
});

test("DiagnosticReport/result/reference that names no record is not carried, and is reported at the reference", () => {
  const unnamed = [{ reference: "#folate" }, { reference: "https://other.example/fhir/Observation/x" }];
  const reported = convert(change(source, "result", unnamed), { facts });
  assert.equal(reported.version["obo:RO_0002351"], undefined);
  assert.deepEqual(reported.notes["/result/0/reference"], { "fhirr4:reportResultNotNamed": "#folate" });
  assert.deepEqual(reported.notes["/result/1/reference"], { "fhirr4:reportResultNotNamed": unnamed[1].reference });
});

test("DiagnosticReport/conclusion is reportConclusion", () => {
  assert.deepEqual(version["cascade:reportConclusion"], [source.conclusion]);
});

test("DiagnosticReport/conclusionCode/coding/code is a reportConclusionCode, the code in its table", () => {
  assert.deepEqual(version["cascade:reportConclusionCode"], ["http://snomed.info/id/190634004"]);
});

test("DiagnosticReport/conclusionCode/coding/system: the code of a system with no table is not carried", () => {
  const unlisted = { coding: [{ system: "http://example.org/x", code: "9" }] };
  const other = convert(change(source, "conclusionCode", [unlisted]));
  assert.equal(other.version["cascade:reportConclusionCode"], undefined);
});

test("DiagnosticReport/presentedForm: each attachment is a node numbered from 1 by its place in the list", () => {
  assert.deepEqual(version["cascade:attachment"], [`${version.id}#attachment-1`, `${version.id}#attachment-2`]);
});

test("Attachment/contentType is attachmentContentType", () => {
  assert.deepEqual(node(`${version.id}#attachment-1`)["cascade:attachmentContentType"], ["application/pdf"]);
  assert.deepEqual(node(`${version.id}#attachment-2`)["cascade:attachmentContentType"], ["text/plain"]);
});

test("Attachment/url is attachmentUrl, as the source wrote it", () => {
  assert.deepEqual(node(`${version.id}#attachment-1`)["cascade:attachmentUrl"], ["Binary/b12-pdf^^xsd:anyURI"]);
});

test("Attachment/url with no data reports the content as not read, at the url, its content type the value", () => {
  assert.deepEqual(notes["/presentedForm/0/url"], { "fhirr4:attachmentDataNotRead": "application/pdf" });
});

test("Attachment/title is attachmentTitle", () => {
  assert.deepEqual(node(`${version.id}#attachment-1`)["cascade:attachmentTitle"], ["Report"]);
});

test("Attachment/data of type text/plain is narrativeText, decoded; the node does not hold it", () => {
  assert.deepEqual(version["cascade:narrativeText"], ["Low vitamin B12."]);
  assert.deepEqual(Object.keys(node(`${version.id}#attachment-2`)).sort(), ["cascade:attachmentContentType", "id"]);
});

test("Attachment/data of type text/html is narrativeText without its markup, a block of it on its own line", () => {
  const html = base64("<div><p>Low &amp; <b>flat</b></p><p>Repeat</p></div>");
  const converted = convert(presenting({ contentType: "text/html", data: html }));
  assert.deepEqual(converted.version["cascade:narrativeText"], ["Low & flat\nRepeat"]);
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

// Beyond the list: what the mapping chooses, and what it reports.

test("DiagnosticReport/effectivePeriod/end is not carried, and is reported at the end", () => {
  const withoutTime = change(source, "effectiveDateTime", undefined);
  const period = { start: "2026-08-14T09:30:00Z", end: "2026-08-14T09:45:00Z" };
  const ended = convert(change(withoutTime, "effectivePeriod", period));
  const reported = { "fhirr4:effectivePeriodEndNotCarried": period.end };
  assert.deepEqual(ended.notes["/effectivePeriod/end"], reported);
});

test("DiagnosticReport/identifier is not carried, and is reported", () => {
  const identified = convert(change(source, "identifier", [{ system: "urn:example", value: "r-1" }]));
  const reported = { "fhirr4:identifierCarriedForLabResultsAndOrganizationsOnly": "r-1" };
  assert.deepEqual(identified.notes["/identifier/0"], reported);
});

test("DiagnosticReport/conclusion that is empty is not carried", () => {
  assert.equal(convert(change(source, "conclusion", "")).version["cascade:reportConclusion"], undefined);
});

test("DiagnosticReport/code/text that is empty leaves no reportName, though a coding has a display", () => {
  assert.equal(source.code.coding[0].display, "Cobalamin in Serum");
  assert.equal(convert(change(source, "code.text", "")).version["cascade:reportName"], undefined);
});

test("DiagnosticReport/result/reference of '#' and an id links the report to the Observation it contains", () => {
  const laboratory = { system: "http://terminology.hl7.org/CodeSystem/observation-category", code: "laboratory" };
  const folate = {
    resourceType: "Observation",
    id: "folate",
    status: "final",
    category: [{ coding: [laboratory] }],
    code: { coding: [{ system: LOINC, code: "2284-8" }] },
  };
  const containing = change(change(source, "contained", [folate]), "result", [{ reference: "#folate" }]);
  const contained = convert(containing, { at: "/contained/0", facts });
  assert.deepEqual(convert(containing, { facts }).version["obo:RO_0002351"], [contained.record.id]);
});

test("DiagnosticReport/code/coding/system: a coding with no system is not carried, and is reported at its code", () => {
  const unsystemed = convert(change(source, "code.coding", [{ code: "B12" }]), { facts });
  assert.equal(unsystemed.version["cascade:reportCodeInOtherSystem"], undefined);
  assert.deepEqual(unsystemed.notes["/code/coding/0/code"], { "fhirr4:codingNotCarried": "B12" });
});

test("DiagnosticReport/issued with fractions of a second is reportIssuedTime as written", () => {
  const fractional = convert(change(source, "issued", "2026-08-14T10:00:00.25Z"));
  assert.deepEqual(fractional.version["cascade:reportIssuedTime"], ["2026-08-14T10:00:00.25Z^^xsd:dateTime"]);
});

test("DiagnosticReport/text/div: a block tag breaks the line, other tags go, entities and references are read", () => {
  const entities = "&lt; 200 pg/mL&#160;&amp; folate &quot;normal&quot;, diet &apos;mixed&apos;&nbsp;&#x2014; repeat";
  const div = `<div xmlns="http://www.w3.org/1999/xhtml"><p>B12 ${entities}<br/>in 3 months</p><b>Low</b></div>`;
  const marked = convert(change(change(source, "text", { status: "generated", div }), "presentedForm", undefined));
  const expected = "B12 < 200 pg/mL & folate \"normal\", diet 'mixed' — repeat\nin 3 months\nLow";
  assert.deepEqual(marked.version["cascade:narrativeText"], [expected]);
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
