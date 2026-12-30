// What a caller who asks is told the adapter did not carry: each place, how many values it
// holds, and where the first stands.
import assert from "node:assert/strict";
import { test } from "node:test";
import { convert, notCarried } from "./small-tests.mjs";

const CATEGORY = "http://terminology.hl7.org/CodeSystem/observation-category";

test("A member no row reads is not carried: by its resource's type and its name, every item counted", () => {
  const used = { resourceType: "Procedure", id: "p1", usedReference: [{ display: "Clip" }, { display: "Snare" }] };
  assert.deepEqual(notCarried(used), { "Procedure/usedReference": { count: 2, first: "/usedReference/0" } });
});

test("Below a member a rule reads, only what the rule does not read is not carried", () => {
  const result = { resourceType: "Observation", id: "o1", valueQuantity: { id: "q1", value: 5, unit: "mg" } };
  const laboratory = [{ coding: [{ system: CATEGORY, code: "laboratory" }] }];
  const left = notCarried({ ...result, category: laboratory });
  assert.deepEqual(left, { "Observation/valueQuantity/id": { count: 1, first: "/valueQuantity/id" } });
});

test("What tells a resource's kind is carried, and what stands beside it is not", () => {
  const laboratory = [{ coding: [{ system: CATEGORY, code: "laboratory", display: "Laboratory" }] }];
  const left = notCarried({ resourceType: "Observation", id: "o1", category: laboratory });
  assert.deepEqual(left, { "Observation/category/coding/display": { count: 1, first: "/category/0/coding/0/display" } });
});

test("What tells that an Observation is a Variant is carried: its code, not the code's display", () => {
  const code = { coding: [{ system: "http://loinc.org", code: "69548-6", display: "Genetic variant assessment" }] };
  const left = notCarried({ resourceType: "Observation", id: "v1", code });
  assert.deepEqual(left, { "Observation/code/coding/display": { count: 1, first: "/code/coding/0/display" } });
});

test("An extension nothing reads is not carried, by its URL", () => {
  const reviewed = { url: "http://example.org/reviewed", valueBoolean: true };
  const left = notCarried({ resourceType: "Condition", id: "c1", extension: [reviewed] });
  assert.deepEqual(left, { "http://example.org/reviewed": { count: 1, first: "/extension/0" } });
});

test("A resource of no kind, and what a Bundle and its entries hold beside their resources, are not carried", () => {
  const entry = { fullUrl: "urn:uuid:6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b", search: { mode: "match" }, resource: { resourceType: "Basic", id: "b1" } };
  const left = notCarried({ resourceType: "Bundle", type: "collection", entry: [entry] });
  assert.deepEqual(left, {
    Basic: { count: 1, first: "/entry/0/resource" },
    "Bundle/entry/search": { count: 1, first: "/entry/0/search" },
    "Bundle/type": { count: 1, first: "/type" },
  });
});

test("A dataAbsentReason coding with a system and no code is reported at its system, holding it, never with an empty note", () => {
  const system = "http://terminology.hl7.org/CodeSystem/data-absent-reason";
  const laboratory = [{ coding: [{ system: CATEGORY, code: "laboratory" }] }];
  const result = { resourceType: "Observation", id: "o1", category: laboratory, dataAbsentReason: { coding: [{ system }] } };
  assert.deepEqual(convert(result).notes, { "/dataAbsentReason/coding/0/system": { "fhirr4:absentReasonNotCarried": system } });
  const component = { ...result, dataAbsentReason: undefined, component: [{ code: { text: "x" }, dataAbsentReason: { coding: [{ system }] } }] };
  assert.deepEqual(convert(component).notes["/component/0/dataAbsentReason/coding/0/system"], { "fhirr4:absentReasonNotCarried": system });
});

const SNOMED = "http://snomed.info/sct";
const unmapped = [{ code: "1" }, { system: "local", code: "2" }];

test("A coding with no system, or in a system that is none, is reported by every table that maps codings", () => {
  const concept = { coding: unmapped };
  for (const [resource, member, place] of [
    ["Condition", { code: concept }, "/code"], ["Condition", { severity: concept }, "/severity"],
    ["Condition", { bodySite: [concept] }, "/bodySite/0"],
    ["AllergyIntolerance", { code: concept }, "/code"],
    ["AllergyIntolerance", { reaction: [{ substance: concept }] }, "/reaction/0/substance"],
    ["Immunization", { route: concept }, "/route"], ["Immunization", { vaccineCode: concept }, "/vaccineCode"],
    ["Procedure", { code: concept }, "/code"], ["Procedure", { outcome: concept }, "/outcome"],
    ["MedicationRequest", { reasonCode: [concept] }, "/reasonCode/0"],
    ["MedicationStatement", { reasonCode: [concept] }, "/reasonCode/0"],
  ]) {
    const { notes } = convert({ resourceType: resource, id: "x1", ...member });
    for (const [nth, coding] of unmapped.entries()) {
      const at = notes[`${place}/coding/${nth}/code`];
      assert.equal(at?.["fhirr4:codingNotCarried"], coding.code, `${resource} ${place} ${nth}`);
    }
  }
});
