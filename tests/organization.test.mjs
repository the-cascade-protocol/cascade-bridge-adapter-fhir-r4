// How each field of a FHIR Organization is mapped: a test for each line of vocab/fhir-carried.txt, its name
// starting with that line. `source` is an Organization from a server, converted once; a document names an
// Organization as its custodian or an author, and `named` builds one that does. The Composition's references
// that name one are tested in composition.test.mjs.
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
const copy = { ...source, id: "org-two" };
const contained = {
  resourceType: "Composition",
  custodian: { reference: "#o1" },
  contained: [{ resourceType: "Organization", id: "o1", name: "Contained Org", identifier: source.identifier }],
};

const named = (organizations, custodian) => ({
  resourceType: "Bundle",
  type: "document",
  entry: [
    {
      resource: {
        resourceType: "Composition",
        custodian: custodian && { reference: `Organization/${custodian.id}` },
        author: organizations.map(({ id }) => ({ reference: `Organization/${id}` })),
      },
    },
    ...organizations.map((resource) => ({ resource })),
  ],
});
const asCustodian = (organization) => convert(named([organization], organization), { at: "/entry/1" });
const addressOf = (parts) =>
  convert(change(source, "address", [parts]), { facts }).version["cascade:organizationAddress"];
const custodian = asCustodian(source);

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

// This test holds a suspected defect: the fifth and later lines of an address are lost without a word.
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
  const reported = { "fhirr4:organizationTelecomNotCarried": "records@example.org" };
  assert.deepEqual(asCustodian(contacted).notes["/resource/telecom/0"], reported);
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

test("An Organization a document names, from no server, carries neither sourceUrl nor sourceRecordId", () => {
  assert.equal(custodian.record["cascade:sourceUrl"], undefined);
  assert.equal(custodian.record["cascade:sourceRecordId"], undefined);
});

test("An Organization a document names is a record named by its identifier, never by its id", () => {
  const another = change(source, "id", "another");
  assert.equal(asCustodian(another).record.id, custodian.record.id);
});

test("An Organization a document names with another NPI is another record", () => {
  const otherNpi = change(source, "identifier[0].value", "1234567808");
  assert.notEqual(asCustodian(otherNpi).record.id, custodian.record.id);
});

test("An Organization a document names carries its name, identifiers and address", () => {
  assert.deepEqual(custodian.version["foaf:name"], [source.name]);
  assert.deepEqual(custodian.version["org:identifier"], version["org:identifier"]);
  assert.deepEqual(custodian.version["cascade:organizationAddress"], version["cascade:organizationAddress"]);
});

// This test holds a suspected defect: the meta of a named Organization is lost, and nothing reports it.
test("An Organization a document names does not carry its meta", () => {
  assert.equal(custodian.arrival["pav:version"], undefined);
  assert.equal(custodian.arrival["pav:lastUpdateOn"], undefined);
});

test("An Organization a document names is named by its NPI, whatever the order of its identifiers", () => {
  const reordered = change(source, "identifier", [source.identifier[1], source.identifier[0]]);
  assert.equal(asCustodian(reordered).record.id, custodian.record.id);
});

test("An Organization a document names is named by its NPI, whatever its other identifiers", () => {
  const npiOnly = change(source, "identifier[1]", undefined);
  assert.equal(asCustodian(npiOnly).record.id, custodian.record.id);
});

test("An Organization a document names, with no identifier to name it by, is no record, and is reported whole", () => {
  const nameless = change(source, "identifier", undefined);
  const reported = reportedWithoutRecord(named([nameless], nameless), { at: "/entry/1" });
  assert.deepEqual(reported, { "/resource": { "fhirr4:resourceTypeNotMapped": "Organization" } });
});

test("A contained Organization a Composition names as its custodian is a record named by its identifier", () => {
  const fromContained = convert(contained, { at: "/contained/0" });
  assert.deepEqual(fromContained.version["foaf:name"], ["Contained Org"]);
  assert.equal(fromContained.record.id, custodian.record.id);
});

test("Two Organizations of a document with one NPI are one record: the custodian's is the version it reads", () => {
  const document = named([source, twin], twin);
  assert.deepEqual(convert(document, { at: "/entry/2" }).version["foaf:name"], [twin.name]);
  assert.throws(() => convert(document, { at: "/entry/1" }), /made no record of the document at "\/entry\/1"/);
  assert.equal(convert(named([source, twin], source), { at: "/entry/1" }).version["foaf:name"][0], source.name);
});

const reportedOf = (other) => reportedWithoutRecord(named([source, other], source), { at: "/entry/2" });
const duplicate = { "/resource": { "fhirr4:duplicateOrganizationNotCarried": `1234567893^^${NPI}` } };

test("An Organization whose record another gives the version of, holding the same content, is not reported", () => {
  assert.deepEqual(reportedOf(copy), {});
});

test("An Organization whose record another gives the version of is reported where it holds another name", () => {
  assert.deepEqual(reportedOf({ ...copy, name: "Second Name" }), duplicate);
});

test("An Organization whose record another gives the version of is reported where it holds another address", () => {
  assert.deepEqual(reportedOf({ ...copy, address: [{ text: "Other address" }] }), duplicate);
});

test("An Organization whose record another gives the version of is reported where it holds more identifiers", () => {
  const more = [...source.identifier, { system: "http://example.org/ids", value: "HL-99" }];
  assert.deepEqual(reportedOf({ ...copy, identifier: more }), duplicate);
});
