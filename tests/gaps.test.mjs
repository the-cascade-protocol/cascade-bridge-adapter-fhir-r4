// Every gap a table or a rule reports under is one `vocab/fhir-gaps.ttl` defines.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";

const root = new URL("../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");
const filesOf = (folder, ending) =>
  readdirSync(new URL(folder, root)).filter((name) => name.endsWith(ending)).map((name) => folder + name);
const defined = new Set([...read("vocab/fhir-gaps.ttl").matchAll(/^fhirr4:(\w+) a skos:Concept/gm)].map(([, name]) => name));

// The gaps a file names, where `named` finds each by its name.
const used = (files, named) =>
  files.flatMap((file) => [...read(file).matchAll(named)].map(([, name]) => `${file}: ${name}`));

test("Every gap a table names is defined", () => {
  const tables = used(filesOf("tables/", ".yaml"), /fhirr4:(\w+)/g);
  assert.notEqual(tables.length, 0);
  assert.deepEqual(tables.filter((gap) => !defined.has(gap.split(": ")[1])), []);
});

test("Every gap a rule names is defined", () => {
  const rules = used(filesOf("crates/adapter/src/", ".rs"), /adapter\/fhir-r4\/v1-draft#(\w+)/g);
  assert.notEqual(rules.length, 0);
  assert.deepEqual(rules.filter((gap) => !defined.has(gap.split(": ")[1])), []);
});
