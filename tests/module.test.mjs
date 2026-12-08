// What the module itself gives a JavaScript caller: a conversion's members as they are, and what
// it refuses to be made from or to read.
import assert from "node:assert/strict";
import { test } from "node:test";
import { Adapter } from "../dist/adapter.js";
import { adapterFiles } from "./small-tests.mjs";

const files = adapterFiles();
const bytes = (document) => new TextEncoder().encode(JSON.stringify(document));
const laboratory = [
  { coding: [{ system: "http://terminology.hl7.org/CodeSystem/observation-category", code: "laboratory" }] },
];

test("a lab result is converted to a record, its triples as N-Triples", () => {
  const conversion = new Adapter(files).convert(
    bytes({
      resourceType: "Bundle",
      entry: [{ resource: { resourceType: "Observation", category: laboratory, status: "final" } }],
    }),
  );
  const graph = new TextDecoder().decode(conversion.graph);
  assert.equal(conversion.records, 1);
  assert.equal(conversion.triples, graph.split("\n").length - 1);
  assert.match(graph, /> <https:\/\/ns\.cascadeprotocol\.org\/cascade#workflowStatus> "final" \.\n/);
  assert.deepEqual(conversion.findings, []);
});

test("what a row refuses is a finding: its gap, its record and where in it, and the value", () => {
  const conversion = new Adapter(files).convert(
    bytes({
      resourceType: "Bundle",
      entry: [{ resource: { resourceType: "Observation", category: laboratory, issued: "2019-03-05T10:00:00Z" } }],
    }),
  );
  assert.deepEqual(conversion.findings, [
    {
      gap: "https://ns.cascadeprotocol.org/adapter/fhir-r4/v1-draft#issuedNotCarried",
      record: "/entry/0",
      at: "/resource/issued",
      value: '"2019-03-05T10:00:00Z"',
    },
  ]);
});

test("an adapter without one of its files is refused, naming the file", () => {
  const without = new Map(files);
  without.delete("vocab/fhir-vital-signs.ttl");
  assert.throws(() => new Adapter(without), /fhir-vital-signs\.ttl/);
});

test("a document that is not JSON is refused", () => {
  assert.throws(() => new Adapter(files).convert(new TextEncoder().encode("{")), /not JSON/);
});
