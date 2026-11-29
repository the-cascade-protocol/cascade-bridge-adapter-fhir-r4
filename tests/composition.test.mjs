// How the author and custodian of a FHIR Composition are mapped: a test for each line of
// vocab/fhir-carried.txt, its name starting with that line. A Composition makes no record of its own: each
// Organization it names is a record, and the document is attributed to it in a role. `source` holds the
// Organization it names, contained; `rolesOf` reads the roles from the converted Organization.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { change, convert } from "../../cascade-bridge-rs/hosts/node/small-tests.mjs";

const source = JSON.parse(readFileSync(new URL("./composition.json", import.meta.url), "utf8"));
const facts = "fixtures/facts/meridian.ttl";
const SERVER = "https://fhir.meridian.example/api/FHIR/R4";

// The roles the converted document gives the Organization it was converted for, as terms, sorted. The chain:
// document --wasGeneratedBy--> writing --qualifiedAssociation--> association { agent, hadRole }
function rolesOf({ arrival, record, node }) {
  const document = node(arrival["oa:hasSource"]);
  const writings = (document["prov:wasGeneratedBy"] ?? []).map((writing) => node(writing));
  const associations = writings.flatMap((writing) => writing["prov:qualifiedAssociation"] ?? []);
  const ours = associations.map((association) => node(association)).filter((a) => a["prov:agent"]?.[0] === record.id);
  return ours.map((association) => association["prov:hadRole"]?.[0]).sort();
}

// The contained Organization of `document`.
const organization = (document) => convert(document, { at: "/contained/0", facts });

// A document Bundle: the Composition, then the Organizations it names, each held under its address on the server.
function documentOf(composition, ...names) {
  const held = names.map((id) => ({
    fullUrl: `${SERVER}/Organization/${id}`,
    resource: { resourceType: "Organization", id, name: `Organization ${id}` },
  }));
  const entries = [{ fullUrl: `${SERVER}/Composition/c1`, resource: composition }, ...held];
  return { resourceType: "Bundle", type: "document", entry: entries };
}

test("Composition/author/reference: the Organization it names is the document's author", () => {
  const authorOnly = change(source, "custodian", undefined);
  assert.deepEqual(rolesOf(organization(authorOnly)), ["cascade:AuthorRole"]);
});

test("Composition/custodian/reference: the Organization it names is the document's custodian", () => {
  const custodianOnly = change(source, "author", undefined);
  assert.deepEqual(rolesOf(organization(custodianOnly)), ["cascade:CustodianRole"]);
});

// Beyond the list: how the references are read, and what a Composition is not.

test("Composition/author/reference and custodian/reference naming one Organization give it both roles", () => {
  assert.deepEqual(rolesOf(organization(source)), ["cascade:AuthorRole", "cascade:CustodianRole"]);
});

// A document Bundle of a Composition written by Organization/clinic-1 and kept by Organization/clinic-2.
const authored = { ...source, contained: undefined, author: [{ reference: "Organization/clinic-1" }] };
const kept = change(authored, "custodian", { reference: "Organization/clinic-2" });
const bundle = documentOf(kept, "clinic-1", "clinic-2");

test("Composition/author/reference to Organization/<id> names the Organization held on the server", () => {
  assert.deepEqual(rolesOf(convert(bundle, { at: "/entry/1", facts })), ["cascade:AuthorRole"]);
});

test("Composition/custodian/reference to Organization/<id> names the Organization held on the server", () => {
  assert.deepEqual(rolesOf(convert(bundle, { at: "/entry/2", facts })), ["cascade:CustodianRole"]);
});

test("Composition makes no record of its own", () => {
  assert.throws(() => convert(source, { facts }), /made no record of the document at ""/);
});
