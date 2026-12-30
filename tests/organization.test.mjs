// How each field of a FHIR Organization is carried: a test for each field, its name
// starting with the field. `source` is an Organization from a server, converted once; a document names an
// Organization as its custodian or an author, and `named` builds one that does. The Composition's references
// that name one are tested in composition.test.mjs.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { change, convert, reportedWithoutRecord } from "./small-tests.mjs";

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

// What the one node a term links says, without its name.
function nodeOf(of, term) {
  assert.equal(of.version[term]?.length, 1, term);
  const { id: _, ...said } = of.node(of.version[term]);
  return said;
}
const organization = (path, value) => convert(change(source, path, value), { facts });

test("Organization/address: a node of its parts as written, every line, and none built from another", () => {
  const address = { line: ["a", "b", "c", "d", "e"], city: "Portsmouth", text: "Whole text" };
  assert.deepEqual(nodeOf(organization("address", [address]), "cascade:address"), {
    "vcard:street-address": ["a\nb\nc\nd\ne"],
    "vcard:locality": ["Portsmouth"],
    "cascade:addressText": ["Whole text"],
  });
});

test("Organization/telecom: a node of its system and value", () => {
  const made = organization("telecom", [{ system: "phone", value: "555-0100" }]);
  assert.deepEqual(nodeOf(made, "cascade:contactPoint"), {
    "cascade:contactPointSystem": ["phone"],
    "cascade:contactPointValue": ["555-0100"],
  });
});

const TYPE = "http://terminology.hl7.org/CodeSystem/organization-type";

test("Organization/type: its words and its codes, one text for each type", () => {
  const made = organization("type", [{ coding: [{ system: TYPE, code: "prov" }], text: "Clinic" }, { text: "Lab" }]);
  assert.deepEqual(made.version["cascade:organizationTypeText"], ["Clinic", "Lab"]);
  assert.deepEqual(made.version["cascade:organizationTypeCodeInOtherSystem"], [`prov^^${TYPE}`]);
});

test("Organization/type: a value that is no list and an empty type are reported", () => {
  assert.ok("fhirr4:elementNotRead" in organization("type", "prov").notes["/type"]);
  assert.ok("fhirr4:elementNotRead" in organization("type", [{}]).notes["/type/0"]);
});

test("Organization/partOf is dct:isPartOf the organization of that id on the server", () => {
  const made = organization("partOf", { reference: "Organization/org-parent" });
  const parent = convert({ ...source, id: "org-parent" }, { facts });
  assert.deepEqual(made.version["dcterms:isPartOf"], [parent.record.id]);
});

test("Organization/partOf that names no organization record is reported", () => {
  const display = organization("partOf", { display: "Parent Group" });
  assert.equal(display.version["dcterms:isPartOf"], undefined);
  assert.deepEqual(display.notes["/partOf"], { "fhirr4:linkedRecordNotNamed": "Parent Group" });
  const other = organization("partOf", { reference: "Practitioner/x" });
  assert.deepEqual(other.notes["/partOf/reference"], { "fhirr4:linkedRecordNotNamed": "Practitioner/x" });
  assert.ok("fhirr4:linkedRecordNotNamed" in organization("partOf", {}).notes["/partOf"]);
});

test("Organization/contact and alias are reported", () => {
  const made = organization("contact", [{ name: { family: "Shaw" } }]);
  assert.ok("fhirr4:organizationContactNotCarried" in made.notes["/contact"]);
  assert.deepEqual(organization("alias", ["HMG"]).notes["/alias"], {
    "fhirr4:organizationContactNotCarried": "HMG",
  });
});

// What the adapter chooses between, and what it reports and does not carry.

test("An Organization's address of blank words is no address, and each is reported", () => {
  const made = organization("address", [{ text: "", city: "" }]);
  assert.equal(made.version["cascade:address"], undefined);
  assert.ok("fhirr4:elementNotRead" in made.notes["/address/0/city"]);
});

test("A document's Composition is no record", () => {
  assert.doesNotThrow(() => reportedWithoutRecord(named([source], source), { at: "/entry/0" }));
});

test("An Organization's meta/lastUpdated that is no FHIR instant is not carried, and is reported", () => {
  const unreadable = convert(change(source, "meta.lastUpdated", "2026-05-02"), { facts });
  assert.equal(unreadable.arrival["pav:lastUpdateOn"], undefined);
  assert.deepEqual(unreadable.notes["/meta/lastUpdated"], { "fhirr4:dateNotCarried": "2026-05-02" });
});

test("An Organization from no server is no record unless a document's custodian or author names it", () => {
  assert.deepEqual(reportedWithoutRecord(source), {
    "": { "fhirr4:resourceTypeNotMapped": "Organization" },
    "/name": { "fhirr4:resourceTypeNotMapped": source.name },
  });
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

test("An Organization a document names carries its name, identifiers, address and contact points", () => {
  const phoned = asCustodian(change(source, "telecom", [{ system: "email", value: "records@example.org" }]));
  assert.equal(phoned.version["cascade:contactPoint"].length, 1);
  assert.deepEqual(custodian.version["foaf:name"], [source.name]);
  assert.deepEqual(custodian.version["org:identifier"], version["org:identifier"]);
  assert.deepEqual(custodian.version["cascade:address"].length, version["cascade:address"].length);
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
  assert.deepEqual(reported, {
    "/resource": { "fhirr4:resourceTypeNotMapped": "Organization" },
    "/resource/name": { "fhirr4:resourceTypeNotMapped": source.name },
  });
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

test("An Organization whose record another gives the version of is reported where it holds another telecom", () => {
  assert.deepEqual(reportedOf({ ...copy, telecom: [{ system: "phone", value: "555-0100" }] }), duplicate);
});

test("Organization/type: a null flavor under another URI is that system's", () => {
  const flavor = (system) => organization("type", [{ coding: [{ system, code: "UNK" }] }]);
  const said = ({ version: { id: _, ...of }, absent, notes }) => ({ of, absent, notes });
  const canonical = said(flavor("http://terminology.hl7.org/CodeSystem/v3-NullFlavor"));
  for (const uri of ["http://hl7.org/fhir/v3/NullFlavor", "urn:oid:2.16.840.1.113883.5.1008"]) {
    assert.deepEqual(said(flavor(uri)), canonical, uri);
  }
});

test("Organization/partOf links the record a duplicate parent is a duplicate of", () => {
  const child = {
    ...change(source, "identifier[0].value", "1234567808"),
    id: "org-child",
    partOf: { reference: `Organization/${copy.id}` },
  };
  const document = named([child, source, copy], source);
  for (const entry of document.entry.slice(1)) entry.fullUrl = `http://other.example/Organization/${entry.resource.id}`;
  const linked = convert(document, { at: "/entry/1" }).version["dcterms:isPartOf"];
  assert.deepEqual(linked, [convert(document, { at: "/entry/2" }).record.id]);
});

test("Organization/partOf links a parent sent twice as it links one nobody sent", () => {
  const child = change(source, "partOf", { reference: "Organization/org-parent" });
  const parent = { ...source, id: "org-parent" };
  const bundle = { resourceType: "Bundle", type: "collection", entry: [child, parent, parent].map((resource) => ({ resource })) };
  assert.deepEqual(
    convert(bundle, { at: "/entry/0", facts }).version["dcterms:isPartOf"],
    convert(child, { facts }).version["dcterms:isPartOf"],
  );
});

test("Organization/contact and alias that only a duplicate holds are reported", () => {
  for (const [member, held] of [["contact", [{ name: { family: "Shaw" } }]], ["alias", ["HMG"]]]) {
    assert.deepEqual(reportedOf({ ...copy, [member]: held }), duplicate, member);
  }
});

// A Procedure at a RESTful URL, from no server, that names Organization/1, and the Organizations held.
const OWN = "https://fhir.meridian.example/api/FHIR/R4";
const OTHER = "https://o.example/fhir";
const clinic = (base, name, npi) => ({
  fullUrl: `${base}/Organization/1`,
  resource: { resourceType: "Organization", id: "1", name, identifier: [{ system: NPI, value: npi }] },
});
const operation = (fullUrl, ...organizations) => ({
  resourceType: "Bundle",
  type: "collection",
  entry: [
    {
      fullUrl,
      resource: {
        resourceType: "Procedure",
        id: "p",
        status: "completed",
        code: { text: "c" },
        performer: [{ actor: { reference: "Organization/1", display: "St Mary" } }],
      },
    },
    ...organizations,
  ],
});
const performerOf = (document) => {
  const made = convert(document, { at: "/entry/0" });
  return { ...made, participant: made.node(made.version["cascade:performer"]) };
};
const recordOf = (document, at) => convert(document, { at }).version["prov:specializationOf"][0];

test("Organization of another base is not the one a relative reference names, with no server", () => {
  const { participant, notes } = performerOf(operation(`${OWN}/Procedure/p`, clinic(OTHER, "Other Clinic", "1234567893")));
  assert.equal(participant["cascade:participantOrganization"], undefined);
  assert.deepEqual(participant["cascade:participantOrganizationName"], ["St Mary"]);
  assert.deepEqual(notes["/resource/performer/0/actor/reference"], { "fhirr4:linkedRecordNotNamed": "Organization/1" });
});

test("Organization of the referring entry's base is linked, beside one of another base with its id", () => {
  const document = operation(`${OWN}/Procedure/p`, clinic(OWN, "St Mary", "1111111112"), clinic(OTHER, "Other Clinic", "1234567893"));
  assert.deepEqual(performerOf(document).participant["cascade:participantOrganization"], [recordOf(document, "/entry/1")]);
});

test("Organization is not named by a relative reference from a urn entry, with no server", () => {
  const urn = "urn:uuid:aaaaaaaa-1111-4111-8111-111111111111";
  const { participant } = performerOf(operation(urn, clinic(OTHER, "Other Clinic", "1234567893")));
  assert.equal(participant["cascade:participantOrganization"], undefined);
  assert.deepEqual(participant["cascade:participantOrganizationName"], ["St Mary"]);
});
