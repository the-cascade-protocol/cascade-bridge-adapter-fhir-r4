// How each field of a FHIR Organization is mapped, and the Composition's references that name one: a test for
// each line of vocab/fhir-carried.txt, its name starting with that line. `source` is an Organization from a
// server, converted once; a document names an Organization as its custodian or an author, and `named`
// builds one that does.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { change, convert, reportedWithoutRecord } from "../../cascade-bridge-rs/hosts/node/small-tests.mjs";

const source = JSON.parse(readFileSync(new URL("./organization.json", import.meta.url), "utf8"));
const facts = "fixtures/facts/meridian.ttl";
const { version, record, arrival } = convert(source, { facts });
const SERVER = "https://fhir.meridian.example/api/FHIR/R4";
const NPI = "http://hl7.org/fhir/sid/us-npi";
const twin = { ...source, id: "org-two", name: "Second Name", address: [{ text: "Other address" }] };

const reference = (organization) => ({ reference: `Organization/${organization.id}` });
const named = (organizations, custodian, authors = organizations) => ({
  resourceType: "Bundle",
  type: "document",
  entry: [
    {
      resource: {
        resourceType: "Composition",
        custodian: custodian && reference(custodian),
        author: authors.map(reference),
      },
    },
    ...organizations.map((resource) => ({ resource })),
  ],
});
const rolesOf = ({ arrival, node, record }) => {
  const writing = node(node(arrival["prov:wasDerivedFrom"][0])["prov:wasGeneratedBy"][0]);
  const ours = writing["prov:qualifiedAssociation"].map(node).filter((role) => role["prov:agent"][0] === record.id);
  return ours.flatMap((role) => role["prov:hadRole"]);
};
const addressOf = (parts) => {
  return convert(change(source, "address", [parts]), { facts }).version["cascade:organizationAddress"];
};

test("Composition/custodian/reference names the Organization that is the document's custodian", () => {
  const custodian = convert(named([source], source, []), { at: "/entry/1" });
  assert.deepEqual(rolesOf(custodian), ["cascade:CustodianRole"]);
});

test("Composition/author/reference names an Organization that is an author of the document: its AuthorRole", () => {
  const author = convert(named([source], undefined, [source]), { at: "/entry/1" });
  assert.deepEqual(rolesOf(author), ["cascade:AuthorRole"]);
});

test("Organization/id is the record's sourceRecordId, and the end of its sourceUrl", () => {
  assert.deepEqual(record["cascade:sourceRecordId"], [source.id]);
  assert.deepEqual(record["cascade:sourceUrl"], [`${SERVER}/Organization/${source.id}`]);
});

test("Organization/id names the record: another id, another record; the same id, other content, the same", () => {
  assert.notEqual(convert(change(source, "id", "another"), { facts }).record.id, record.id);
  assert.equal(convert(change(source, "name", "Another Name"), { facts }).record.id, record.id);
});

test("Organization/meta: versionId and lastUpdated are the arrival's pav:version and pav:lastUpdateOn", () => {
  assert.deepEqual(arrival["pav:version"], [source.meta.versionId]);
  assert.deepEqual(arrival["pav:lastUpdateOn"], [`${source.meta.lastUpdated}^^xsd:dateTime`]);
});

test("Organization/identifier/system types the identifier; the NPI's OID is the NPI's URI; none, plain", () => {
  assert.equal(source.identifier[0].system, "urn:oid:2.16.840.1.113883.4.6");
  assert.deepEqual(version["org:identifier"], [`1234567893^^${NPI}`, "HL-77^^http://example.org/ids"]);
  const plain = convert(change(source, "identifier", [{ value: "HL-77" }]), { facts });
  assert.deepEqual(plain.version["org:identifier"], ["HL-77"]);
});

test("Organization/identifier/value is carried with its system; an identifier with a blank value is not", () => {
  assert.deepEqual(version["org:identifier"], [`1234567893^^${NPI}`, "HL-77^^http://example.org/ids"]);
  const blank = convert(change(source, "identifier[1].value", ""), { facts });
  assert.deepEqual(blank.version["org:identifier"], [`1234567893^^${NPI}`]);
});

test("Organization/name is foaf:name; a blank name is not carried", () => {
  assert.deepEqual(version["foaf:name"], [source.name]);
  assert.equal(convert(change(source, "name", ""), { facts }).version["foaf:name"], undefined);
});

test("Organization/address/text is the address, when there is one", () => {
  assert.deepEqual(addressOf({ text: "Whole text", city: "Elsewhere" }), ["Whole text"]);
});

test("Organization/address/line is the address's first four lines, one to a line; a fifth is not carried", () => {
  assert.deepEqual(addressOf({ line: ["a", "b", "c", "d", "e"] }), ["a\nb\nc\nd"]);
});

test("Organization/address/city is a line of the address, after its lines", () => {
  assert.deepEqual(addressOf({ line: ["12 Quay Street"], city: "Portsmouth" }), ["12 Quay Street\nPortsmouth"]);
});

test("Organization/address/state is a line of the address, after its city", () => {
  assert.deepEqual(addressOf({ city: "Portsmouth", state: "NH" }), ["Portsmouth\nNH"]);
});

test("Organization/address/postalCode is a line of the address, after its state", () => {
  assert.deepEqual(addressOf({ state: "NH", postalCode: "03801" }), ["NH\n03801"]);
});

test("Organization/address/country is the last line of the address", () => {
  assert.deepEqual(addressOf({ postalCode: "03801", country: "US" }), ["03801\nUS"]);
});

// Beyond the list: what the mapping chooses between, and what it reports and does not carry.

test("An Organization's address with no text and no part is no address", () => {
  assert.equal(addressOf({ text: "", city: "" }), undefined);
});

test("An Organization's contact points are not carried, and each with a value is reported at its place", () => {
  const phone = { system: "phone", value: "555-0100" };
  const contacts = [phone, { system: "email", value: " " }, { system: "fax" }];
  const contacted = convert(change(source, "telecom", contacts), { facts });
  assert.deepEqual(contacted.notes["/telecom/0"], { "fhirr4:organizationTelecomNotCarried": "555-0100" });
  assert.equal(contacted.notes["/telecom/1"], undefined);
  assert.equal(contacted.notes["/telecom/2"], undefined);
});

test("An Organization a document names reports its contact points too, at its place in the entry", () => {
  const contacted = change(source, "telecom", [{ system: "email", value: "records@example.org" }]);
  const custodian = convert(named([contacted], contacted), { at: "/entry/1" });
  const reported = { "fhirr4:organizationTelecomNotCarried": "records@example.org" };
  assert.deepEqual(custodian.notes["/resource/telecom/0"], reported);
});

test("A document's Composition is no record: it is reported whole, at its entry", () => {
  const reported = reportedWithoutRecord(named([source], source), { at: "/entry/0" });
  assert.equal(reported["/resource"]["fhirr4:resourceTypeNotMapped"], "Composition");
});

test("An Organization's meta/lastUpdated that is no FHIR instant is not carried, and is reported", () => {
  const unreadable = convert(change(source, "meta.lastUpdated", "2026-05-02"), { facts });
  assert.equal(unreadable.arrival["pav:lastUpdateOn"], undefined);
  assert.deepEqual(unreadable.notes["/meta/lastUpdated"], { "fhirr4:dateNotCarried": "2026-05-02" });
});

test("An Organization from no server is no record unless a document's custodian or author names it", () => {
  assert.deepEqual(reportedWithoutRecord(source), { "": { "fhirr4:resourceTypeNotMapped": "Organization" } });
});

test("An Organization a document names is a record named by its identifier, never by its id", () => {
  const custodian = convert(named([source], source), { at: "/entry/1" });
  assert.equal(custodian.record["cascade:sourceUrl"], undefined);
  assert.equal(custodian.record["cascade:sourceRecordId"], undefined);
  const another = change(source, "id", "another");
  assert.equal(convert(named([another], another), { at: "/entry/1" }).record.id, custodian.record.id);
  const otherNpi = change(source, "identifier[0].value", "1234567808");
  assert.notEqual(convert(named([otherNpi], otherNpi), { at: "/entry/1" }).record.id, custodian.record.id);
});

test("An Organization a document names carries its name, identifiers and address, but not its meta", () => {
  const custodian = convert(named([source], source), { at: "/entry/1" });
  assert.deepEqual(custodian.version["foaf:name"], [source.name]);
  assert.deepEqual(custodian.version["org:identifier"], version["org:identifier"]);
  assert.deepEqual(custodian.version["cascade:organizationAddress"], version["cascade:organizationAddress"]);
  assert.equal(custodian.arrival["pav:version"], undefined);
  assert.equal(custodian.arrival["pav:lastUpdateOn"], undefined);
});

test("An Organization a document names is named by its NPI, whatever its other identifiers or their order", () => {
  const reordered = change(source, "identifier", [source.identifier[1], source.identifier[0]]);
  const npiOnly = change(source, "identifier[1]", undefined);
  const custodian = convert(named([source], source), { at: "/entry/1" });
  assert.equal(convert(named([reordered], reordered), { at: "/entry/1" }).record.id, custodian.record.id);
  assert.equal(convert(named([npiOnly], npiOnly), { at: "/entry/1" }).record.id, custodian.record.id);
});

test("An Organization a document names, with no identifier to name it by, is no record, and is reported whole", () => {
  const nameless = change(source, "identifier", undefined);
  const reported = reportedWithoutRecord(named([nameless], nameless), { at: "/entry/1" });
  assert.deepEqual(reported, { "/resource": { "fhirr4:resourceTypeNotMapped": "Organization" } });
});

test("A contained Organization a Composition names as its custodian is a record named by its identifier", () => {
  const contained = {
    resourceType: "Composition",
    custodian: { reference: "#o1" },
    contained: [{ resourceType: "Organization", id: "o1", name: "Contained Org", identifier: source.identifier }],
  };
  const custodian = convert(contained, { at: "/contained/0" });
  assert.deepEqual(custodian.version["foaf:name"], ["Contained Org"]);
  assert.equal(custodian.record.id, convert(named([source], source), { at: "/entry/1" }).record.id);
});

test("Two Organizations of a document with one NPI are one record: the custodian's is the version it reads", () => {
  const document = named([source, twin], twin);
  assert.deepEqual(convert(document, { at: "/entry/2" }).version["foaf:name"], [twin.name]);
  assert.throws(() => convert(document, { at: "/entry/1" }), /made no record of the document at "\/entry\/1"/);
  assert.equal(convert(named([source, twin], source), { at: "/entry/1" }).version["foaf:name"][0], source.name);
});

test("An Organization whose record another gives the version of is reported where it holds more", () => {
  const reported = reportedWithoutRecord(named([source, twin], source), { at: "/entry/2" });
  assert.deepEqual(reported["/resource"], { "fhirr4:duplicateOrganizationNotCarried": `1234567893^^${NPI}` });
});
