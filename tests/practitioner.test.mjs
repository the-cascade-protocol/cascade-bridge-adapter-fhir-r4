// How each field of a FHIR Practitioner and PractitionerRole is carried: a test for each field, its
// name starting with the field. A clinician is a record: named by the caller's server and its id,
// else by an identifier. A role is none: the participant that names it takes what it says.
import assert from "node:assert/strict";
import { test } from "node:test";
import { change, convert, notCarried, reportedWithoutRecord } from "./small-tests.mjs";

const facts = "fixtures/facts/meridian.ttl";
const SERVER = "https://fhir.meridian.example/api/FHIR/R4";
const NPI = "http://hl7.org/fhir/sid/us-npi";
const LOCAL = "http://example.org/staff";
const TAX = "urn:oid:2.16.840.1.113883.4.2";
const SNOMED = "http://snomed.info/sct";
const PROVIDER = "http://nucc.org/provider-taxonomy";

const practitioner = {
  resourceType: "Practitioner",
  id: "prac-1",
  identifier: [{ system: NPI, value: "1111111112" }],
  name: [
    { use: "nickname", text: "Tom" },
    { use: "official", prefix: ["Dr"], given: ["Tomas"], family: "Brightwater" },
  ],
  telecom: [{ system: "phone", value: "555-0100", use: "work" }],
  address: [{ use: "work", city: "Springfield" }],
  qualification: [{ code: { text: "MD" } }],
};
const bundled = (...resources) => ({
  resourceType: "Bundle",
  type: "collection",
  entry: resources.map((resource) => ({ fullUrl: `${SERVER}/${resource.resourceType}/${resource.id}`, resource })),
});
const record = (made) => made.version["prov:specializationOf"][0];
const fromServer = (resource) => convert(bundled(resource), { at: "/entry/0", facts });
const fromDocument = (resource) => convert(resource);
const identified = (identifier, members = {}) => ({ ...practitioner, identifier, ...members });

test("Practitioner/name is foaf:name, the official one as written; every other is reported", () => {
  const made = fromServer(practitioner);
  assert.deepEqual(made.version["foaf:name"], ["Dr Tomas Brightwater"]);
  assert.deepEqual(made.notes["/resource/name/0"], { "fhirr4:practitionerNameNotCarried": "Tom" });
});

test("Practitioner/identifier is dct:identifier", () => {
  assert.deepEqual(fromServer(practitioner).version["dcterms:identifier"], [`1111111112^^${NPI}`]);
});

test("Practitioner/telecom, address and qualification are not carried", () => {
  const places = Object.keys(notCarried(bundled(practitioner), { facts }));
  for (const member of ["telecom", "address", "qualification"]) {
    assert.ok(places.some((place) => place.startsWith(`Practitioner/${member}`)), member);
  }
});

test("Practitioner/identifier of an NPI names the record of one from no server, whatever else it says", () => {
  const one = fromDocument(practitioner);
  const other = fromDocument(identified([{ system: LOCAL, value: "7" }, { system: NPI, value: "1111111112" }], { id: "other" }));
  assert.equal(record(one), record(other));
});

test("Practitioner/identifier of a tax id names nothing: a local number beside it does", () => {
  const taxed = fromDocument(identified([{ system: TAX, value: "12-3456789" }, { system: LOCAL, value: "7" }]));
  const local = fromDocument(identified([{ system: LOCAL, value: "7" }]));
  assert.equal(record(taxed), record(local));
});

test("Practitioner/identifier of two different NPIs names by neither: the local number does", () => {
  const two = fromDocument(
    identified([{ system: NPI, value: "1111111112" }, { system: NPI, value: "1234567893" }, { system: LOCAL, value: "7" }]),
  );
  assert.equal(record(two), record(fromDocument(identified([{ system: LOCAL, value: "7" }]))));
});

// The vocabulary's own vectors of PractitionerNamingRule (its tests/vectors/naming/manifest.ttl).
test("Practitioner/identifier names a record as the vocabulary's vectors do", () => {
  const OWN = { system: "urn:oid:2.16.840.1.113883.19.5.99999.456", value: "4471" };
  const uri = (value) => ({ system: "urn:ietf:rfc:3986", value });
  const vectors = [
    [[{ system: NPI, value: "1234567893" }], "urn:uuid:a6d27bd7-5351-83ef-9730-c089a4b7d992"],
    [[OWN], "urn:uuid:6111512f-d592-893a-a1f6-f3d48549d4d3"],
    [[{ ...OWN, value: "44%71|B" }], "urn:uuid:a8a6dbd2-8269-8b10-8129-1a51c36e88df"],
    [[{ system: TAX, value: "12-3456789" }, OWN], "urn:uuid:6111512f-d592-893a-a1f6-f3d48549d4d3"],
    [[{ system: NPI, value: "1234567893" }, { system: NPI, value: "1111111112" }, OWN], "urn:uuid:6111512f-d592-893a-a1f6-f3d48549d4d3"],
    [[uri("urn:oid:2.16.840.1.113883.19.5.99999.456"), uri("urn:uuid:7c2d9e41-5a8b-4c3d-9e1f-2a3b4c5d6e7f")], "urn:uuid:d17f5808-d5e0-8590-91ad-2b81e30c721d"],
  ];
  for (const [identifier, name] of vectors) {
    assert.equal(record(fromDocument(identified(identifier))), name, JSON.stringify(identifier));
  }
});

test("Practitioner/identifier that can name none leaves no record", () => {
  for (const identifier of [undefined, [{ value: "7" }], [{ system: TAX, value: "12-3456789" }], [{ system: "urn:ietf:rfc:3986", value: "urn:oid:2.16.840.1.113883.19" }]]) {
    const reported = reportedWithoutRecord(identified(identifier));
    assert.equal(reported[""]?.["fhirr4:resourceTypeNotMapped"], "Practitioner", JSON.stringify(identifier));
  }
});

const role = {
  resourceType: "PractitionerRole",
  id: "role-1",
  practitioner: { reference: "Practitioner/prac-1" },
  organization: { reference: "Organization/org-1", display: "Larkspur Clinic" },
  specialty: [{ text: "Family medicine", coding: [{ system: PROVIDER, code: "207Q00000X" }] }],
};
const clinic = { resourceType: "Organization", id: "org-1", name: "Larkspur Clinic" };
const visit = {
  resourceType: "Encounter",
  id: "visit-1",
  status: "finished",
  class: { code: "AMB", system: "http://terminology.hl7.org/CodeSystem/v3-ActCode" },
  participant: [{ individual: { reference: "PractitionerRole/role-1" } }],
};
const flattened = bundled(visit, role, practitioner, clinic);

test("PractitionerRole/practitioner, organization and specialty are the participant's own", () => {
  const made = convert(flattened, { at: "/entry/0", facts });
  const participant = made.node(made.version["cascade:encounterParticipant"]);
  assert.deepEqual(participant["foaf:name"], ["Dr Tomas Brightwater"]);
  assert.deepEqual(participant["cascade:participantPractitioner"], [record(convert(flattened, { at: "/entry/2", facts }))]);
  assert.deepEqual(participant["cascade:participantOrganization"], [record(convert(flattened, { at: "/entry/3", facts }))]);
  assert.deepEqual(participant["cascade:participantOrganizationName"], ["Larkspur Clinic"]);
  assert.deepEqual(participant["cascade:specialtyText"], ["Family medicine"]);
  assert.deepEqual(participant["cascade:specialtyCodeInOtherSystem"], [`207Q00000X^^${PROVIDER}`]);
});

test("PractitionerRole that nothing names is reported whole", () => {
  const alone = change(flattened, "entry[0].resource.participant", undefined);
  assert.equal(reportedWithoutRecord(alone, { at: "/entry/1", facts })["/resource"]["fhirr4:resourceTypeNotMapped"], "PractitionerRole");
});

test("Practitioner that is no record is named by its participant, with no record link", () => {
  const unnamed = bundled(
    change(visit, "participant[0].individual", { reference: "#p" }),
  );
  unnamed.entry[0].resource.contained = [{ resourceType: "Practitioner", id: "p", name: [{ family: "Reyes", given: ["Ana"] }] }];
  const made = convert(unnamed, { at: "/entry/0" });
  const participant = made.node(made.version["cascade:encounterParticipant"]);
  assert.deepEqual(participant["foaf:name"], ["Ana Reyes"]);
  assert.equal(participant["cascade:participantPractitioner"], undefined);
});

test("PractitionerRole/specialty code of SNOMED CT is a specialtyCode", () => {
  const snomed = change(flattened, "entry[1].resource.specialty", [{ coding: [{ system: SNOMED, code: "419772000" }] }]);
  const made = convert(snomed, { at: "/entry/0", facts });
  const participant = made.node(made.version["cascade:encounterParticipant"]);
  assert.deepEqual(participant["cascade:specialtyCode"], ["http://snomed.info/id/419772000"]);
});

test("Practitioner/identifier: one the Bundle holds twice is still linked by the record it is, two that share an id are not", () => {
  const twice = bundled(visit, role, practitioner, clinic, { ...practitioner });
  const participant = (document) => {
    const made = convert(document, { at: "/entry/0" });
    return made.node(made.version["cascade:encounterParticipant"]);
  };
  const named = change(twice, "entry[0].resource.participant[0].individual", { reference: `${SERVER}/Practitioner/prac-1` });
  assert.deepEqual(participant(named)["cascade:participantPractitioner"], [record(fromDocument(practitioner))]);
  const another = change(named, "entry[4].resource.identifier", [{ system: NPI, value: "1234567893" }]);
  assert.equal(participant(another)["cascade:participantPractitioner"], undefined);
});

test("Practitioner a server's Bundle holds twice, word for word, keeps the server's name", () => {
  const alone = fromServer(practitioner);
  const twice = bundled(practitioner, structuredClone(practitioner));
  assert.equal(record(convert(twice, { at: "/entry/0", facts })), record(alone));
});

test("Practitioner sharing an id with another is named by its identifier, and the id reported", () => {
  const other = identified([{ system: NPI, value: "1234567893" }]);
  const made = convert(bundled(practitioner, other), { at: "/entry/0", facts });
  assert.equal(record(made), record(fromDocument(practitioner)));
  assert.deepEqual(made.notes["/resource/id"], { "fhirr4:resourceIdRepeated": "prac-1" });
  const unnamed = bundled(identified(undefined), identified(undefined, { active: true }));
  const reported = reportedWithoutRecord(unnamed, { at: "/entry/0", facts });
  assert.equal(reported["/resource/id"]?.["fhirr4:resourceIdRepeated"], "prac-1");
});

test("PractitionerRole organization keeps its name where onBehalfOf names the same with no display", () => {
  const acting = { ...role, organization: { reference: "Organization/org-9", display: "O one" } };
  const procedure = {
    resourceType: "Procedure",
    id: "proc-1",
    status: "completed",
    code: { text: "c" },
    performer: [{ actor: { reference: "PractitionerRole/role-1" }, onBehalfOf: { reference: "Organization/org-9" } }],
  };
  const made = convert(bundled(procedure, acting, practitioner), { at: "/entry/0", facts });
  const participant = made.node(made.version["cascade:performer"]);
  assert.equal(participant["cascade:participantOrganization"].length, 1);
  assert.deepEqual(participant["cascade:participantOrganizationName"], ["O one"]);
});

const NUMBER = { system: LOCAL, value: "7" };
const npi = (value) => ({ system: NPI, value });

test("Practitioner/identifier under the NPI's system that is no NPI names no clinician", () => {
  for (const value of ["N/A", " ", "5555555555", "123456789", "12345678930"]) {
    const reported = reportedWithoutRecord(identified([npi(value)]));
    assert.equal(reported[""]?.["fhirr4:resourceTypeNotMapped"], "Practitioner", value);
  }
});

test("Practitioner/identifier that is no NPI is passed over for the next, and stays on the version", () => {
  const made = fromDocument(identified([npi("5555555555"), NUMBER]));
  assert.equal(record(made), record(fromDocument(identified([NUMBER]))));
  assert.deepEqual(made.version["dcterms:identifier"], [`5555555555^^${NPI}`, `7^^${LOCAL}`]);
  const beside = fromDocument(identified([npi("5555555555"), npi("1234567893"), NUMBER]));
  assert.equal(record(beside), record(fromDocument(identified([npi("1234567893")]))));
});

test("Practitioner/identifier: white space around a value is no part of it", () => {
  const spaced = fromDocument(identified([npi(" 1234567893 ")]));
  assert.equal(record(spaced), record(fromDocument(identified([npi("1234567893")]))));
});
