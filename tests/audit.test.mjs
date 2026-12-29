// The ledger of what a fully populated FHIR document loses: tests/audit/us-core-6.1-bundle.json holds every
// US Core 6.1 Must Support element and the other weighty R4 elements of a person's record, and the files under
// tests/audit/ list each place the adapter does not carry and each gap it reports over it. A step that carries a
// field deletes its lines first (this test is then red, naming them), then carries the field.
//
// A line is the place, or the gap at its place, a tab, and the part of the epic (cascade-vocabulary#820) that
// removes it: 1 to 10, `none` where no part does, or `out: <reason>` where nothing should be carried.
//
// The Bundle is meant to be valid FHIR R4 with one deliberate exception: the Observation with the 65-character id
// (fhir-r4#176), since R4 caps an id at 64. A gaps.txt key stands for every record with that key: the test
// compares Sets, so a duplicate gap, or the same gap on several records, is not counted.
// DocumentReference/context is one not-carried line because the adapter reports the whole element; the parts that
// carry its sub-places (period 4, encounter 5, event, facilityType and practiceSetting 9) each have their own
// line in gaps.txt, so the rollup is tagged 9, the last to finish, and goes when the adapter reads context.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import { audit } from "./small-tests.mjs";

const LEDGER = new URL("./audit/", import.meta.url);
const facts = "fixtures/facts/meridian.ttl";
const PART = /^(?:[1-9]|10|none|out: \S.*)$/;

const bundle = JSON.parse(readFileSync(new URL("us-core-6.1-bundle.json", LEDGER), "utf8"));
const found = audit(bundle, { facts });

// The lines of a ledger file as [key, part], each checked to be one place, a tab and a part; a file is
// sorted and holds no line twice, so that two steps deleting two lines never edit the same one.
function linesOf(file) {
  const lines = readFileSync(new URL(file, LEDGER), "utf8").split("\n");
  assert.equal(lines.pop(), "", `${file} ends with a newline`);
  const keys = lines.map((line) => line.split("\t")[0]);
  assert.deepEqual(keys, [...new Set(keys)].sort(), `${file}: one sorted line for each entry`);
  return lines.map((line) => {
    const [key, part, ...more] = line.split("\t");
    assert.ok(key !== "" && more.length === 0 && PART.test(part ?? ""), `${file}: "${line}" is not a place, a tab and a part`);
    return [key, part];
  });
}

const placeFiles = readdirSync(new URL("not-carried/", LEDGER)).sort();
const places = placeFiles.flatMap((file) => {
  const named = file.replace(/\.txt$/, "");
  return linesOf(`not-carried/${file}`).map(([place, part]) => {
    const head = place.startsWith("http") ? "extension" : place.split("/")[0];
    assert.equal(head, named, `${file}: "${place}" belongs in the file of its resource type`);
    return [place, part];
  });
});
const gaps = linesOf("gaps.txt");

// A gap is the type of the resource it is reported on, the place in it, and its term. `record` is the Bundle
// entry's pointer and `at` runs from the entry, so the resource's type is read from the document.
function gapKey({ record, at, gap }) {
  const entry = record.split("/").filter((step) => step !== "").reduce((held, step) => held[step], bundle);
  const [resource, inside] = entry.resourceType ? [entry, at] : [entry.resource, at.replace(/^\/resource/, "")];
  return `${resource.resourceType}${inside} ${gap}`;
}

// What the ledger and the adapter disagree on, as the lines to delete and the lines to add.
function differences(ledger, current) {
  const listed = new Set(ledger.map(([key]) => key));
  const now = new Set(current);
  return {
    carriedNow: [...listed].filter((key) => !now.has(key)).sort(),
    lostNow: [...now].filter((key) => !listed.has(key)).sort(),
  };
}

test("audit: the fixture is a searchset Bundle with a timestamp, so that the document's own date has a line", () => {
  assert.equal(bundle.resourceType, "Bundle");
  assert.equal(bundle.type, "searchset");
  assert.match(bundle.timestamp, /^\d{4}-\d\d-\d\dT/);
});

test("audit: every place nothing carries is a line of tests/audit/not-carried/, and every line is a place nothing carries", () => {
  assert.deepEqual(differences(places, found.notCarried), { carriedNow: [], lostNow: [] });
});

test("audit: every gap the adapter reports over the fixture is a line of tests/audit/gaps.txt, and every line is reported", () => {
  assert.deepEqual(differences(gaps, found.findings.map(gapKey)), { carriedNow: [], lostNow: [] });
});

test("audit: the ledger is not empty, and each gap line is a resource type, a place and a gap", () => {
  assert.ok(places.length > 0 && gaps.length > 0);
  for (const [key] of gaps) assert.match(key, /^[A-Za-z]+(?:\/\S*)? fhirr4:\w+$/, `${key} is a place and a gap`);
});
