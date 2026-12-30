// How each field of a FHIR DocumentReference is carried: a test for each field,
// its name starting with the field. `source` is converted once; a test that needs the document to
// differ converts a copy with that one place changed. The Attachment fields are tested in
// diagnostic-report.test.mjs, which holds them too.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { change, convert, reportedWithoutRecord } from "./small-tests.mjs";

const source = JSON.parse(readFileSync(new URL("./document-reference.json", import.meta.url), "utf8"));
const facts = "fixtures/facts/meridian.ttl";
const { version, record, notes, node } = convert(source, { facts });
const SERVER = "https://fhir.meridian.example/api/FHIR/R4";
const LOINC = "http://loinc.org";
const SNOMED_CT = "http://snomed.info/sct";
const NOT_NAMED = "fhirr4:linkedRecordNotNamed";
const ABSENT_REASON = { url: "http://hl7.org/fhir/StructureDefinition/data-absent-reason", valueCode: "unknown" };
const UNKNOWN = "https://ns.cascadeprotocol.org/codes/data-absent-reason/unknown";
const IHE_FORMATS = "http://ihe.net/fhir/ValueSet/IHE.FormatCode.codesystem";
const STRUCTURED = "urn:hl7-org:sdwg:ccda-structuredBody:2.1";
const base64 = (text) => Buffer.from(text).toString("base64");

// A node is named by what it holds: the sample's two attachments are read through their link, by content type.
const attachmentOf = (type) =>
  version["cascade:attachment"].map((id) => node(id)).find((held) => held["cascade:attachmentContentType"]?.[0] === type);
const noteAttachment = attachmentOf("text/plain");
const pdfAttachment = attachmentOf("application/pdf");

// The document with this format on its one content, a text attachment.
const formatted = (system, code) => {
  const attachment = { contentType: "text/plain", data: base64("A") };
  return change(source, "content", [{ attachment, format: { system, code } }]);
};

test("DocumentReference/text/div of an additional narrative is narrativeText when no attachment carries the text, without its markup", () => {
  const unattached = convert(change(change(source, "content", undefined), "text.status", "additional"));
  assert.deepEqual(unattached.version["cascade:narrativeText"], ["Visit note, 2 July."]);
  assert.equal(unattached.notes["/text/div"], undefined);
});

test("DocumentReference/text/status generated: the div restates the elements, so it is no narrativeText, and is reported", () => {
  const generated = convert(change(source, "content", undefined));
  assert.equal(generated.version["cascade:narrativeText"], undefined);
  assert.deepEqual(generated.notes["/text/div"], { "fhirr4:narrative": "/text/div" });
});

test("DocumentReference/text/div is not carried where a text attachment is the text, and is reported", () => {
  assert.deepEqual(version["cascade:narrativeText"], ["Visit note text."]);
  assert.deepEqual(notes["/text/div"], { "fhirr4:narrative": "/text/div" });
});

test("DocumentReference/masterIdentifier/value is the masterIdentifier, a plain string with no system", () => {
  const unsystemed = convert(change(source, "masterIdentifier", { value: "doc-4" }));
  assert.deepEqual(unsystemed.version["cascade:noteOrDocumentMasterIdentifier"], ["doc-4"]);
});

test("DocumentReference/masterIdentifier/system types the noteOrDocumentMasterIdentifier by the system", () => {
  assert.deepEqual(version["cascade:noteOrDocumentMasterIdentifier"], [
    "urn:oid:2.16.840.1.113883.19.5.99999.1^^urn:ietf:rfc:3986",
  ]);
});

test("DocumentReference/masterIdentifier/system of an https address types it by that address", () => {
  const clinic = convert(change(source, "masterIdentifier", { system: "https://clinic.example/ids", value: "doc-4" }));
  assert.deepEqual(clinic.version["cascade:noteOrDocumentMasterIdentifier"], ["doc-4^^https://clinic.example/ids"]);
});

test("DocumentReference/status is workflowStatus", () => {
  assert.deepEqual(version["cascade:workflowStatus"], [source.status]);
});

test("DocumentReference/docStatus is noteOrDocumentContentStatus", () => {
  assert.deepEqual(version["cascade:noteOrDocumentContentStatus"], [source.docStatus]);
});

test("DocumentReference/docStatus that is empty is not carried", () => {
  assert.equal(convert(change(source, "docStatus", "")).version["cascade:noteOrDocumentContentStatus"], undefined);
});

test("DocumentReference/type/coding/system: a LOINC code is a noteOrDocumentTypeCode, the code in its table", () => {
  assert.deepEqual(version["cascade:noteOrDocumentTypeCode"], ["http://loinc.org/rdf/11506-3"]);
});

test("DocumentReference/type/coding/system: any other system's code is a TypeCodeInOtherSystem", () => {
  assert.deepEqual(version["cascade:noteOrDocumentTypeCodeInOtherSystem"], ["PN^^https://clinic.example/note-types"]);
});

test("DocumentReference/type/coding/system: a SNOMED CT code is a TypeCodeInOtherSystem, not a TypeCode", () => {
  const snomed = { system: "http://snomed.info/sct", code: "371530004" };
  const other = convert(change(source, "type.coding", [snomed]));
  assert.deepEqual(other.version["cascade:noteOrDocumentTypeCodeInOtherSystem"], [`371530004^^${snomed.system}`]);
  assert.equal(other.version["cascade:noteOrDocumentTypeCode"], undefined);
});

test("DocumentReference/type/coding/code is read trimmed", () => {
  const padded = convert(change(source, "type.coding", [{ system: LOINC, code: " 11506-3 " }]));
  assert.deepEqual(padded.version["cascade:noteOrDocumentTypeCode"], ["http://loinc.org/rdf/11506-3"]);
});

test("DocumentReference/type/coding/code that is blank is not carried, and is reported", () => {
  const blank = convert(change(source, "type.coding", [{ system: LOINC, code: " " }]));
  assert.equal(blank.version["cascade:noteOrDocumentTypeCode"], undefined);
  assert.deepEqual(blank.notes["/type/coding/0/code"], { "fhirr4:codingNotCarried": " " });
});

test("DocumentReference/type/coding/display is noteOrDocumentTypeName when there is no type/text", () => {
  const untexted = convert(change(source, "type.text", undefined));
  assert.deepEqual(untexted.version["cascade:noteOrDocumentTypeName"], ["Progress note"]);
});

test("DocumentReference/type/text is noteOrDocumentTypeName", () => {
  assert.deepEqual(version["cascade:noteOrDocumentTypeName"], [source.type.text]);
});

test("DocumentReference/subject/reference to a Group links nothing and is reported at the reference", () => {
  const toGroup = convert(change(source, "subject.reference", "Group/g1"), { facts });
  assert.equal(toGroup.version["cascade:patient"], undefined);
  assert.deepEqual(toGroup.notes["/subject/reference"], { "fhirr4:referenceNotToAPatient": "Group/g1" });
});

test("DocumentReference/date is noteOrDocumentIndexedDate, never noteOrDocumentDate", () => {
  assert.deepEqual(version["cascade:noteOrDocumentIndexedDate"], [`${source.date}^^xsd:dateTime`]);
  assert.equal(version["cascade:noteOrDocumentDate"], undefined);
});

const created = (...times) =>
  convert(change(source, "content", times.map((creation) => ({ attachment: { contentType: "text/plain", data: base64("A"), creation } }))));

test("DocumentReference/content/attachment/creation is noteOrDocumentDate, the same twice as once", () => {
  assert.deepEqual(created("2026-07-01T09:00:00Z").version["cascade:noteOrDocumentDate"], ["2026-07-01T09:00:00Z^^xsd:dateTime"]);
  assert.deepEqual(created("2026-07-01", "2026-07-01").version["cascade:noteOrDocumentDate"], ["2026-07-01^^xsd:date"]);
});

test("DocumentReference/content/attachment/creation: times that differ are each reported, and none is carried", () => {
  const two = created("2026-07-01", "2026-07-02");
  assert.equal(two.version["cascade:noteOrDocumentDate"], undefined);
  assert.deepEqual(two.notes["/content/0/attachment/creation"], { "fhirr4:attachmentCreationTimesDiffer": "2026-07-01" });
  assert.deepEqual(two.notes["/content/1/attachment/creation"], { "fhirr4:attachmentCreationTimesDiffer": "2026-07-02" });
});

test("DocumentReference/content/attachment/creation that is no date is reported, not carried", () => {
  const impossible = created("2026-02-30");
  assert.equal(impossible.version["cascade:noteOrDocumentDate"], undefined);
  assert.deepEqual(impossible.notes["/content/0/attachment/creation"], { "fhirr4:dateNotCarried": "2026-02-30" });
});

test("DocumentReference/date that is not a date is not carried, and is reported", () => {
  const impossible = convert(change(source, "date", "2026-13-02"));
  assert.equal(impossible.version["cascade:noteOrDocumentDate"], undefined);
  assert.deepEqual(impossible.notes["/date"], { "fhirr4:dateNotCarried": "2026-13-02" });
});

test("DocumentReference/_date/extension: a data-absent-reason says why there is no noteOrDocumentIndexedDate", () => {
  const withoutDate = change(source, "date", undefined);
  const unknown = convert(change(withoutDate, "_date", { extension: [ABSENT_REASON] }));
  assert.deepEqual(unknown.absent, { "cascade:noteOrDocumentIndexedDate": UNKNOWN });
});

const LOST = "urn:uuid:7d2f4c0e-3b9a-4e51-8c6d-1a5b9e0f3c27";
const lostSubject = { resourceType: "Bundle", type: "collection", entry: [{ resource: change(source, "subject.reference", LOST) }] };

test("DocumentReference/subject/reference to a urn:uuid that no entry holds links nothing, and is reported", () => {
  const unheld = convert(lostSubject, { at: "/entry/0", facts });
  assert.equal(unheld.version["cascade:patient"], undefined);
  assert.deepEqual(unheld.notes["/resource/subject/reference"], { "fhirr4:referenceNotHeld": LOST });
});

test("DocumentReference contained in another resource is read at its place, as one on its own is", () => {
  const holder = { resourceType: "Condition", id: "holder", contained: [source] };
  const contained = convert(holder, { at: "/contained/0", facts });
  assert.deepEqual(contained.version["cascade:noteOrDocumentDate"], version["cascade:noteOrDocumentDate"]);
});

test("DocumentReference/author/reference attributes the document to that Organization's record", () => {
  const clinic = { resourceType: "Organization", id: "clinic-1", name: "Clinic One" };
  const entries = [{ fullUrl: `${SERVER}/Organization/clinic-1`, resource: clinic }, { resource: source }];
  const bundle = { resourceType: "Bundle", type: "collection", entry: entries };
  const organization = convert(bundle, { at: "/entry/0", facts });
  assert.deepEqual(version["prov:wasAttributedTo"], [organization.record.id]);
});

test("DocumentReference/author/reference, from no known server, attributes nothing and names no record", () => {
  const unplaced = convert(source);
  assert.equal(unplaced.version["prov:wasAttributedTo"], undefined);
  assert.deepEqual(unplaced.notes["/author/0/reference"], { [NOT_NAMED]: "Organization/clinic-1" });
});

test("DocumentReference/author/reference to a Practitioner attributes nothing: the Practitioner is an author", () => {
  const practitioner = convert(change(source, "author", [{ reference: "Practitioner/p1" }]), { facts });
  assert.equal(practitioner.version["prov:wasAttributedTo"], undefined);
  assert.equal(practitioner.node(practitioner.version["cascade:author"])["cascade:participantPractitioner"]?.length, 1);
  assert.equal(practitioner.notes["/author/0/reference"], undefined);
});

test("DocumentReference/description is noteOrDocumentDescription, never a title", () => {
  assert.deepEqual(version["cascade:noteOrDocumentDescription"], [source.description]);
  assert.equal(version["cascade:noteOrDocumentTitle"], undefined);
});

test("DocumentReference/description that is empty is not carried", () => {
  assert.equal(convert(change(source, "description", "")).version["cascade:noteOrDocumentDescription"], undefined);
});

test("DocumentReference/content/attachment: each is an attachment node named by what it holds, not by its place", () => {
  assert.equal(version["cascade:attachment"].length, 2);
  for (const name of version["cascade:attachment"]) assert.match(name.replace(`${version.id}#`, "#"), /^#attachment-[A-Za-z0-9_-]{16}$/);
  assert.deepEqual(noteAttachment["cascade:attachmentTitle"], ["Note"]);
  assert.deepEqual(pdfAttachment["cascade:attachmentUrl"], ["Binary/visit-pdf^^xsd:anyURI"]);
});

test("DocumentReference/content in either order gives one version", () => {
  const reversed = convert(change(source, "content", [...source.content].reverse()), { facts });
  assert.equal(reversed.version.id, version.id);
});

test("DocumentReference/content listing the same attachment twice is one attachment node, and no dosage merge is reported", () => {
  const pdf = source.content[1];
  const twice = convert(change(source, "content", [pdf, structuredClone(pdf)]), { facts });
  assert.equal(twice.version["cascade:attachment"].length, 1);
  for (const reported of Object.values(twice.notes)) assert.equal(Object.hasOwn(reported, "fhirr4:dosagesIdentical"), false);
});

test("DocumentReference/content/attachment/url with no data is reported at the url, with its content type", () => {
  assert.deepEqual(notes["/content/1/attachment/url"], { "fhirr4:attachmentDataNotRead": "application/pdf" });
});

test("DocumentReference/content/attachment/data of any other type is reported at the data, with its type", () => {
  const pdf = { contentType: "application/pdf", data: base64("%PDF-1.4") };
  const withData = convert(change(source, "content", [{ attachment: pdf }]), { facts });
  const reported = { "fhirr4:attachmentDataNotRead": "application/pdf" };
  assert.deepEqual(withData.notes["/content/0/attachment/data"], reported);
});

test("DocumentReference/content/attachment/data of a second text attachment is reported, and not carried", () => {
  const second = { contentType: "text/plain", data: base64("Second") };
  const two = convert(change(source, "content[1]", { attachment: second }), { facts });
  assert.deepEqual(two.version["cascade:narrativeText"], ["Visit note text."]);
  assert.deepEqual(two.notes["/content/1/attachment/data"], { "fhirr4:textAttachmentNotCarried": "text/plain" });
});

test("DocumentReference/content/format/code: a structured C-CDA document is no record, and is reported", () => {
  const ccda = reportedWithoutRecord(formatted(IHE_FORMATS, STRUCTURED), { facts });
  assert.deepEqual(ccda[""], { "fhirr4:documentReferenceToCcdaDocument": STRUCTURED });
});

test("DocumentReference/content/format/code: any other format code leaves the document a record", () => {
  const unstructured = convert(formatted(IHE_FORMATS, "urn:hl7-org:sdwg:ccda-nonXMLBody:2.1"), { facts });
  assert.deepEqual(unstructured.version["cascade:narrativeText"], ["A"]);
});

test("DocumentReference/content/format/system: the HL7 and both IHE format code systems name a C-CDA document", () => {
  const hl7 = "http://terminology.hl7.org/CodeSystem/v3-HL7DocumentFormatCodes";
  const ihe = "http://ihe.net/fhir/ihe.formatcode.fhir/CodeSystem/formatcode";
  for (const system of [hl7, IHE_FORMATS, ihe]) {
    const reported = reportedWithoutRecord(formatted(system, STRUCTURED), { facts })[""];
    assert.deepEqual(reported, { "fhirr4:documentReferenceToCcdaDocument": STRUCTURED }, system);
  }
});

test("DocumentReference/content/format/system: a structured C-CDA code of any other system leaves a record", () => {
  const other = convert(formatted("http://example.org/formats", STRUCTURED), { facts });
  assert.deepEqual(other.version["cascade:narrativeText"], ["A"]);
});

// What the adapter chooses, and what it reports.

test("DocumentReference/masterIdentifier of a urn:uuid is written in lower case", () => {
  const upper = { system: "urn:ietf:rfc:3986", value: "URN:UUID:ABCDEF12-0000-0000-0000-000000000000" };
  const folded = convert(change(source, "masterIdentifier", upper));
  assert.deepEqual(folded.version["cascade:noteOrDocumentMasterIdentifier"], [
    "urn:uuid:abcdef12-0000-0000-0000-000000000000^^urn:ietf:rfc:3986",
  ]);
});

const IDENTIFIER = "cascade:noteOrDocumentMasterIdentifier";
const identified = (masterIdentifier) => {
  return convert(change(source, "masterIdentifier", masterIdentifier)).version[IDENTIFIER];
};
const SHARED_OID = "2.16.840.1.113883.19.5.99999.1";

test("DocumentReference/masterIdentifier/system of the NPI's OID is typed by the NPI's URI", () => {
  const npi = identified({ system: "urn:oid:2.16.840.1.113883.4.6", value: "1234567893" });
  assert.deepEqual(npi, ["1234567893^^http://hl7.org/fhir/sid/us-npi"]);
});

test("DocumentReference/masterIdentifier/system of a urn:uuid or a urn:oid is written in lower case", () => {
  for (const system of [`URN:OID:${SHARED_OID}`, "urn:uuid:A1B2C3D4-E5F6-4711-8899-AABBCCDDEEFF"]) {
    assert.deepEqual(identified({ system, value: "E-1" }), [`E-1^^${system.toLowerCase()}`], system);
  }
});

test("DocumentReference/masterIdentifier/value of a urn:oid beside the RFC 3986 system is lower case", () => {
  const upper = identified({ system: "urn:ietf:rfc:3986", value: `URN:OID:${SHARED_OID}` });
  assert.deepEqual(upper, [`urn:oid:${SHARED_OID}^^urn:ietf:rfc:3986`]);
});

test("DocumentReference/masterIdentifier/value of a urn:uuid beside any other system is kept as written", () => {
  const written = "urn:uuid:ABCDEF00-0000-4000-8000-000000000001";
  const typed = identified({ system: `urn:oid:${SHARED_OID}`, value: written });
  assert.deepEqual(typed, [`${written}^^urn:oid:${SHARED_OID}`]);
});

test("DocumentReference/masterIdentifier/system that is no URL or URN leaves the value untyped", () => {
  assert.deepEqual(identified({ system: "mysys", value: "E-3" }), ["E-3"]);
});

test("DocumentReference/masterIdentifier/value that is empty is not carried", () => {
  assert.equal(identified({ system: `urn:oid:${SHARED_OID}`, value: "" }), undefined);
});

test("DocumentReference/type/coding/code that is missing is not carried, and is reported at the system", () => {
  const codeless = convert(change(source, "type.coding", [{ system: LOINC, display: "Progress note" }]));
  assert.equal(codeless.version["cascade:noteOrDocumentTypeCode"], undefined);
  assert.deepEqual(codeless.notes["/type/coding/0/system"], { "fhirr4:codingNotCarried": LOINC });
});

test("DocumentReference/custodian is a participant by custodian: the organization's record", () => {
  const kept = convert(change(source, "custodian", { reference: "Organization/keeper" }), { facts });
  assert.equal(kept.node(kept.version["cascade:custodian"])["cascade:participantOrganization"]?.length, 1);
  assert.equal(kept.notes["/custodian/reference"], undefined);
});

test("DocumentReference/custodian naming a contained Organization makes no record of it, and reports it", () => {
  const keeper = { resourceType: "Organization", id: "keeper", name: "Kestrel Harbor Hospital" };
  const kept = change(change(source, "contained", [keeper]), "custodian", { reference: "#keeper" });
  assert.deepEqual(convert(kept, { facts }).notes["/contained/0"], { "fhirr4:resourceTypeNotMapped": "Organization" });
});

test("DocumentReference/context/encounter links each visit the note names", () => {
  const encounter = [{ reference: "Encounter/e1" }, { reference: "Encounter/e2" }];
  const visited = convert(change(source, "context", { encounter }), { facts });
  assert.equal(visited.version["cascade:encounter"]?.length, 2);
});

test("DocumentReference/context/event, facilityType and practiceSetting are the documented acts, the facility and the setting", () => {
  const context = {
    event: [{ text: "Colonoscopy" }, { coding: [{ system: SNOMED_CT, code: "80146002" }] }],
    facilityType: { text: "Clinic" },
    practiceSetting: { coding: [{ system: SNOMED_CT, code: "394802001", display: "General medicine" }] },
  };
  const visited = convert(change(source, "context", context), { facts });
  assert.deepEqual(visited.version["cascade:documentedActText"], ["Colonoscopy"]);
  assert.deepEqual(visited.version["cascade:documentedActCode"], ["http://snomed.info/id/80146002"]);
  assert.deepEqual(visited.version["cascade:facilityTypeText"], ["Clinic"]);
  assert.deepEqual(visited.version["cascade:practiceSettingText"], ["General medicine"]);
  assert.deepEqual(visited.version["cascade:practiceSettingCode"], ["http://snomed.info/id/394802001"]);
});

test("DocumentReference/context that is no object is reported", () => {
  assert.ok("/context" in convert(change(source, "context", "visit"), { facts }).notes);
});

test("DocumentReference/context/period/start and end are documentServicePeriodStart and End, typed by how precisely they were written", () => {
  const during = convert(change(source, "context", { period: { start: "2026-08-20T13:30:00Z", end: "2026-08-21" } }), { facts });
  assert.deepEqual(during.version["cascade:documentServicePeriodStart"], ["2026-08-20T13:30:00Z^^xsd:dateTime"]);
  assert.deepEqual(during.version["cascade:documentServicePeriodEnd"], ["2026-08-21^^xsd:date"]);
  assert.equal(during.notes["/context/period/start"], undefined);
  assert.equal(during.notes["/context/period/end"], undefined);
  const endOnly = convert(change(source, "context", { period: { end: "2026" } }));
  assert.deepEqual(endOnly.version["cascade:documentServicePeriodEnd"], ["2026^^xsd:gYear"]);
  assert.equal(endOnly.version["cascade:documentServicePeriodStart"], undefined);
});

test("DocumentReference/context/period/start written to the minute keeps what was written on its padded node", () => {
  const minute = convert(change(source, "context", { period: { start: "2026-08-20T13:30Z" } }));
  assert.deepEqual(minute.version["cascade:documentServicePeriodStart"], ["2026-08-20T13:30:00Z^^xsd:dateTime"]);
  const padded = minute.node(minute.version["cascade:paddedDateTime"]);
  assert.deepEqual(padded["cascade:paddedDateTimeProperty"], ["cascade:documentServicePeriodStart"]);
  assert.deepEqual(padded["cascade:timeAsWritten"], ["2026-08-20T13:30Z"]);
});

test("DocumentReference/context/period/start that is no date is not carried, and is reported at its place", () => {
  const impossible = convert(change(source, "context", { period: { start: "2026-08-32", end: "2026-13-01" } }), { facts });
  assert.equal(impossible.version["cascade:documentServicePeriodStart"], undefined);
  assert.equal(impossible.version["cascade:documentServicePeriodEnd"], undefined);
  assert.deepEqual(impossible.notes["/context/period/start"], { "fhirr4:dateNotCarried": "2026-08-32" });
  assert.deepEqual(impossible.notes["/context/period/end"], { "fhirr4:dateNotCarried": "2026-13-01" });
});

test("DocumentReference/category is a noteOrDocumentCategory typed by its system, and one with no coding is reported", () => {
  const sorted = convert(change(source, "category", [{ coding: [{ system: "http://loinc.org", code: "47039-3" }] }, { text: "Letters" }]), { facts });
  assert.deepEqual(sorted.version["cascade:noteOrDocumentCategory"], ["47039-3^^http://loinc.org"]);
  assert.deepEqual(sorted.notes["/category/1"], { "fhirr4:elementNotRead": "Letters" });
});

const related = (code, target) => convert(change(source, "relatesTo", [{ code, target }]), { facts });
const OLDER = { reference: "DocumentReference/doc-0" };

test("DocumentReference/relatesTo replaces and appends name the other document's record", () => {
  const record = convert(change(source, "id", "doc-0"), { facts }).record.id;
  assert.deepEqual(related("replaces", OLDER).version["dcterms:replaces"], [record]);
  assert.deepEqual(related("appends", OLDER).version["cascade:appends"], [record]);
});

test("DocumentReference/relatesTo a target given only by an identifier states the identifier", () => {
  const target = { identifier: { system: "urn:example", value: "d-0" } };
  assert.deepEqual(related("replaces", target).version["cascade:replacesDocumentIdentifier"], ["d-0^^urn:example"]);
  assert.deepEqual(related("appends", target).version["cascade:appendsToDocumentIdentifier"], ["d-0^^urn:example"]);
});

test("DocumentReference/relatesTo transforms and signs are reported, and write nothing", () => {
  for (const code of ["transforms", "signs"]) {
    const made = related(code, OLDER);
    assert.deepEqual(made.version, version);
    assert.deepEqual(made.notes["/relatesTo/0"], { "fhirr4:documentRelationNotCarried": code });
  }
});

test("DocumentReference/relatesTo that names no document and gives no identifier is reported", () => {
  const made = related("replaces", { display: "The old note" });
  assert.equal(made.version["dcterms:replaces"], undefined);
  assert.ok("/relatesTo/0/target" in made.notes);
});

test("DocumentReference/identifier is a dcterms:identifier typed by its system", () => {
  const identified = convert(change(source, "identifier", [{ system: "urn:example", value: "d-1" }]), { facts });
  assert.deepEqual(identified.version["dcterms:identifier"], ["d-1^^urn:example"]);
  assert.equal(identified.notes["/identifier/0"], undefined);
});

test("DocumentReference/type/text that is empty is reported, and a coding's display is the TypeName", () => {
  assert.equal(source.type.coding[0].display, "Progress note");
  const made = convert(change(source, "type.text", ""));
  assert.deepEqual(made.version["cascade:noteOrDocumentTypeName"], ["Progress note"]);
  assert.ok("/type/text" in made.notes);
});

test("DocumentReference/date written to the minute keeps what was written on its padded node", () => {
  const minute = convert(change(source, "date", "2026-07-02T16:00Z"));
  const padded = minute.node(minute.version["cascade:paddedDateTime"]);
  assert.deepEqual(padded["cascade:paddedDateTimeProperty"], ["cascade:noteOrDocumentIndexedDate"]);
  assert.deepEqual(padded["cascade:timeAsWritten"], ["2026-07-02T16:00Z"]);
});

test("DocumentReference/type/coding/display is the second coding's when the first has none", () => {
  assert.equal(source.type.coding.length, 2);
  const untexted = change(source, "type.text", undefined);
  const displayless = change(untexted, "type.coding[0].display", undefined);
  const second = convert(change(displayless, "type.coding[1].display", "Second display"));
  assert.deepEqual(second.version["cascade:noteOrDocumentTypeName"], ["Second display"]);
});

test("DocumentReference/author/reference to two Organizations attributes nothing: each is an author", () => {
  const authors = [{ reference: "Organization/clinic-1" }, { reference: "Organization/clinic-2" }];
  const two = convert(change(source, "author", authors), { facts });
  assert.equal(two.version["prov:wasAttributedTo"], undefined);
  assert.equal(two.version["cascade:author"]?.length, 2);
});

test("DocumentReference/content/format/code: a structured C-CDA document is reported for nothing else it holds", () => {
  const undefinedReason = { extension: [{ ...ABSENT_REASON, valueCode: "no-such-reason" }] };
  const dateless = change(formatted(IHE_FORMATS, STRUCTURED), "date", undefined);
  const undated = change(dateless, "_date", undefinedReason);
  const ccda = reportedWithoutRecord(change(undated, "type.coding", [{ code: "11506-3" }]), { facts });
  assert.deepEqual(Object.keys(ccda).sort(), ["", "/text/div"]);
});

test("DocumentReference/author is a participant by author: its name and its practitioner", () => {
  const made = convert(change(source, "author", [{ reference: "Practitioner/p9", display: "Dr. Ana Reyes" }]), { facts });
  const participant = made.node(made.version["cascade:author"]);
  assert.deepEqual(participant["foaf:name"], ["Dr. Ana Reyes"]);
  assert.equal(participant["cascade:participantPractitioner"]?.length, 1);
});

test("DocumentReference/authenticator is a participant by authenticator: its name and its practitioner", () => {
  const made = convert(change(source, "authenticator", { reference: "Practitioner/p9", display: "Dr. Ana Reyes" }), { facts });
  const participant = made.node(made.version["cascade:authenticator"]);
  assert.deepEqual(participant["foaf:name"], ["Dr. Ana Reyes"]);
  assert.equal(participant["cascade:participantPractitioner"]?.length, 1);
});

test("DocumentReference/custodian is a participant by custodian: an organization's name, never a person's", () => {
  const made = convert(change(source, "custodian", { display: "Harrow Pharma" }), { facts });
  const participant = made.node(made.version["cascade:custodian"]);
  assert.deepEqual(participant["cascade:participantOrganizationName"], ["Harrow Pharma"]);
  assert.equal(participant["foaf:name"], undefined);
});

test("DocumentReference/context/encounter is cascade:encounter, whether or not the document holds the visit", () => {
  const made = convert(change(source, "context.encounter", [{ reference: "Encounter/gone" }]), { facts });
  assert.equal(made.version["cascade:encounter"]?.length, 1);
});

test("DocumentReference/relatesTo many contained documents is followed without walking them all for each", () => {
  const count = 20000;
  // What is contained beside the one target makes no record, so the graph stays small.
  const others = Array.from({ length: count }, (_, n) => ({ resourceType: "Basic", id: `b${n}` }));
  const older = { ...source, id: "older", contained: undefined, relatesTo: undefined };
  const relatesTo = others.map(() => ({ code: "appends", target: { reference: "#older" } }));
  const started = Date.now();
  const made = convert({ ...source, contained: [...others, older], relatesTo }, { facts });
  const seconds = (Date.now() - started) / 1000;
  assert.equal(new Set(made.version["cascade:appends"]).size, 1);
  assert.ok(seconds < 30, `${seconds} s`);
});
