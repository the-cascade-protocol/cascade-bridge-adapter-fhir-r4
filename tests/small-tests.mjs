// What the adapter's small tests in tests/ call, on the module `sh adapter.sh build` builds into dist/:
// `convert` runs the adapter over one document and gives back what it made as plain objects;
// `audit` lists what it loses of a whole document; `change` copies a document with one place set or removed.
import { readFileSync, readdirSync } from "node:fs";
import init, { Adapter } from "../dist/adapter.js";

const root = new URL("../", import.meta.url);
await init({ module_or_path: readFileSync(new URL("../dist/adapter_bg.wasm", import.meta.url)) });

// The files the module says it is made from, each under its path: a path ending `/` is a folder.
export function adapterFiles() {
  const names = Adapter.files().flatMap((path) =>
    path.endsWith("/") ? readdirSync(new URL(path, root)).map((name) => path + name) : [path],
  );
  return new Map(names.map((name) => [name, readFileSync(new URL(name, root), "utf8")]));
}

const adapter = new Adapter(adapterFiles());

// The names the graph is read by. The longest namespace is tried first.
const NAMED = {
  "https://ns.cascadeprotocol.org/cascade#": "cascade:",
  "http://www.w3.org/2001/XMLSchema#": "xsd:",
  "http://www.w3.org/ns/prov#": "prov:",
  "http://purl.org/pav/": "pav:",
  "http://www.w3.org/ns/oa#": "oa:",
  "http://www.w3.org/1999/02/22-rdf-syntax-ns#": "rdf:",
  "https://ns.cascadeprotocol.org/bridge/v1-draft#": "bridge:",
  "https://ns.cascadeprotocol.org/adapter/fhir-r4/v1-draft#": "fhirr4:",
  "http://purl.org/dc/terms/": "dcterms:",
  "http://xmlns.com/foaf/0.1/": "foaf:",
  "http://www.w3.org/ns/org#": "org:",
  "http://purl.obolibrary.org/obo/": "obo:",
  "http://www.w3.org/2006/vcard/ns#": "vcard:",
};

const PREFIXES = Object.entries(NAMED).sort(([a], [b]) => b.length - a.length);

function short(iri) {
  for (const [namespace, prefix] of PREFIXES) {
    if (iri.startsWith(namespace)) return prefix + iri.slice(namespace.length);
  }
  return iri;
}

const TERM = String.raw`(<[^>]*>|_:\S+|"(?:[^"\\]|\\.)*"(?:\^\^<[^>]*>|@[A-Za-z0-9-]+)?)`;
const TRIPLE = new RegExp(String.raw`^${TERM}\s+${TERM}\s+${TERM}\s*\.\s*$`);

// An IRI is its text, shortened by a prefix where one fits; a plain string is itself; a string in
// a language is `value@language`; any other literal is `value^^type`; a blank node is its text.
function term(text) {
  if (text.startsWith("<")) return short(text.slice(1, -1));
  if (!text.startsWith('"')) return text;
  const [, escaped, datatype, language] = /^"((?:[^"\\]|\\.)*)"(?:\^\^<([^>]*)>|@(.+))?$/.exec(text);
  const value = JSON.parse(
    `"${escaped.replace(/\\U([0-9A-Fa-f]{8})/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))}"`,
  );
  if (language !== undefined) return `${value}@${language}`;
  return datatype === undefined || datatype.endsWith("#string") ? value : `${value}^^${short(datatype)}`;
}

function nodes(ntriples) {
  const bySubject = new Map();
  for (const line of ntriples.split("\n")) {
    const triple = TRIPLE.exec(line);
    if (triple === null) continue;
    const [s, p, o] = triple.slice(1).map(term);
    const node = bySubject.get(s) ?? bySubject.set(s, { id: s }).get(s);
    (node[p] ??= []).push(o);
  }
  for (const node of bySubject.values()) for (const key of Object.keys(node)) if (key !== "id") node[key].sort();
  return bySubject;
}

function run(document, facts, notCarried = false) {
  const bytes = new TextEncoder().encode(typeof document === "string" ? document : JSON.stringify(document));
  const said = facts && readFileSync(new URL(facts, root), "utf8");
  const conversion = adapter.convert(bytes, said, undefined, notCarried);
  const made = nodes(new TextDecoder().decode(conversion.graph));
  const get = (id) => made.get(id) ?? {};
  const arrivals = [...made.values()].filter((node) => node["bridge:arrivedAs"]);
  const placeOf = (node) => get(node["oa:hasSelector"]?.[0])["rdf:value"]?.[0];
  return { conversion, get, arrivals, placeOf };
}

// What the adapter makes of `document` for the record at `at`, a JSON pointer ("" for a document
// that is one record):
// - `version`: the facts it wrote; `record`: the record they are a version of; `arrival`: how it
//   arrived. Each is keyed by term, every value a sorted list; a term not written is undefined.
// - `absent`: each value the source said was absent and why, as { property: the reason's code }.
// - `notes`: what it reported, as { place in the record: { note: value } }.
// - `node(term)`: the node a term of the version points at, in the shape of `version`.
// - `document`: `{ attributedTo, associations, created, gathered, answered }`, what the document says of who wrote it,
//   when it was made and when its records were gathered.
// `facts` is a path in the adapter.
export function convert(document, { at = "", facts } = {}) {
  const { conversion, get, arrivals, placeOf } = run(document, facts);
  const here = arrivals.filter((node) => placeOf(node) === at);
  const places = () => arrivals.map((node) => JSON.stringify(placeOf(node))).join(", ") || "none";
  if (here.length === 0) {
    throw new Error(`the adapter made no record of the document at "${at}"; the places it made one at: ${places()}`);
  }
  if (here.length > 1) throw new Error(`"${at}" names ${here.length} records; the places: ${places()}`);
  const arrival = here[0];
  const version = get(arrival["bridge:arrivedAs"][0]);
  const record = get(version["prov:specializationOf"]?.[0]);
  const absent = Object.fromEntries(
    (version["cascade:valueAbsentForReason"] ?? []).map((id) => [
      get(id)["cascade:absentValueProperty"][0],
      get(id)["cascade:absentReasonCode"]?.[0],
    ]),
  );
  const node = (term) => get(Array.isArray(term) ? term[0] : term);
  return {
    version,
    record,
    arrival,
    absent,
    notes: notesAt(conversion, placeOf(arrival)),
    node,
    document: documentOf(get, arrival),
  };
}

function documentOf(get, arrival) {
  const source = get(arrival["oa:hasSource"]?.[0]);
  const associations = (source["prov:wasGeneratedBy"] ?? [])
    .flatMap((id) => get(id)["prov:qualifiedAssociation"] ?? [])
    .map((id) => ({ agent: get(id)["prov:agent"]?.[0], role: get(id)["prov:hadRole"]?.[0] }))
    .sort((a, b) => `${a.role}${a.agent}`.localeCompare(`${b.role}${b.agent}`));
  return { attributedTo: source["prov:wasAttributedTo"] ?? [], associations, created: source["dcterms:created"] ?? [], gathered: source["cascade:gatheredOn"] ?? [], answered: source["cascade:answeredAsOf"] ?? [] };
}

// What the adapter reported about the resource at `at` when it made no record of it, as `notes`
// of `convert`. It throws where the adapter did make a record there.
export function reportedWithoutRecord(document, { at = "", facts } = {}) {
  const { conversion, arrivals, placeOf } = run(document, facts);
  if (arrivals.some((node) => placeOf(node) === at)) {
    throw new Error(`the adapter made a record of the document at "${at}": use convert`);
  }
  return notesAt(conversion, at);
}

// The places of `document` that nothing carries, as { place: { count, first } }: what each is called,
// how many values stand there, and the JSON Pointer of the first.
export function notCarried(document, { facts } = {}) {
  const { conversion } = run(document, facts, true);
  return Object.fromEntries(conversion.notCarried.map(({ place, count, first }) => [place, { count, first }]));
}

// What the adapter loses of a whole `document`: `notCarried`, each place nothing carries, sorted; and
// `findings`, each gap it reported, as { record: the JSON Pointer of the record, at: the place in it, gap }.
export function audit(document, { facts } = {}) {
  const { conversion } = run(document, facts, true);
  return {
    notCarried: conversion.notCarried.map(({ place }) => place).sort(),
    findings: conversion.findings.map(({ record, at, gap }) => ({ record, at, gap: short(gap) })),
  };
}

// A note raised twice at one place keeps both values, as a sorted list; a note raised once is its value.
function keep(at, body, value) {
  if (!(body in at)) at[body] = value;
  else if (value !== undefined && ![].concat(at[body]).includes(value))
    at[body] = [].concat(at[body] ?? [], value).sort();
}

function notesAt(conversion, at) {
  const notes = {};
  for (const finding of conversion.findings) {
    if (finding.record !== at) continue;
    const value = finding.value === undefined ? undefined : term(finding.value);
    keep((notes[finding.at] ??= {}), short(finding.gap), value);
  }
  return notes;
}

// Everything a record of an allergy or a condition can hold beside its `code`, as [place, value, silent]. `silent`: it
// says nothing of what the person has, so a record that holds only such places says no more than its code does.
const coded = (code, more) => ({ coding: [{ system: "http://example.org/status", code }], ...more });
const spoken = [{ url: "http://example.org/allergen", valueString: "Penicillin" }];
export const BESIDE = [
  ["language", "en", true],
  ["text", { status: "generated", div: "<div>Patient not asked</div>" }, true],
  ["identifier", [{ system: "http://example.org/ids", value: "7" }], true],
  ["recordedDate", "2026-04-08", true],
  ["recorder", { reference: "Practitioner/1", display: "Dr. Rivera" }, true],
  ["asserter", { reference: "Patient/1" }, true],
  ["encounter", { reference: "Encounter/1" }, true],
  ["clinicalStatus", coded("active", { text: "Active" }), true],
  ["verificationStatus", coded("unconfirmed"), true],
  ["text", { status: "additional", div: "<div>Penicillin: hives</div>" }],
  ["text", { div: "<div>Penicillin: hives</div>" }],
  ["identifier", [{ system: "http://example.org/ids", value: "7", extension: spoken }]],
  ["recordedDate", "after amoxicillin"],
  ["_recordedDate", { extension: spoken }],
  ["recorder", { display: "Dr. Rivera", _display: { extension: spoken } }],
  ["encounter", { reference: "Encounter/1", display: "Seen for hives after amoxicillin" }],
  ["clinicalStatus", coded("resolved")],
  ["clinicalStatus", coded("active", { text: "Active, penicillin" })],
  ["verificationStatus", coded("refuted")],
  ["verificationStatus", coded("entered-in-error")],
  ["verificationStatus", { text: "Seen with penicillin" }],
  ["verificationStatus", { coding: [{ code: "unconfirmed", display: "Unconfirmed: penicillin" }] }],
  ["criticality", "high"],
  ["onsetDateTime", "2019-04-02"],
  ["onsetString", "after amoxicillin as a baby"],
  ["onsetAge", { value: 2, unit: "a" }],
  ["lastOccurrence", "2020-01-01"],
  ["note", [{ text: "Hives after amoxicillin" }]],
  ["reaction", [{ manifestation: [{ text: "Anaphylaxis" }], severity: "severe" }]],
  ["_reaction", [{ extension: spoken }]],
  ["extension", spoken],
  ["modifierExtension", spoken],
  ["contained", [{ resourceType: "Substance", id: "s", code: { text: "Penicillin" } }]],
  ["implicitRules", "http://example.org/rules"],
  ["notAnElement", "Penicillin"],
  ["code.extension", spoken],
  ["code._text", { extension: spoken }],
  ["code.coding[0]._display", { extension: spoken }],
  ["code.coding[0].notAnElement", "Penicillin"],
  ["code.coding[1]", { system: "urn:oid:2.16.840.1.113883.4.296", code: "476" }],
  ["code.coding[1]", { system: "http://example.org/codes", code: "A-17", display: "Unknown" }],
  ["code.coding[1]", { code: "Z88.0" }],
  ["code.coding[1]", { system: "http://snomed.info/sct", code: "419199007", display: "Allergy to substance" }],
];

// `check(document, silent, label)` for `document` with each one of BESIDE, and with each two at different places.
export function withBeside(document, check) {
  BESIDE.forEach(([path, value, silent = false], index) => {
    const one = change(document, path, value);
    check(one, silent, JSON.stringify([path, value]));
    for (const [other, held, quiet = false] of BESIDE.slice(index + 1)) {
      if (other !== path) check(change(one, other, held), silent && quiet, JSON.stringify([path, value, other, held]));
    }
  });
}

// A copy of `document` with the place at `path` set to `value`, or removed where `value` is
// undefined. A path is written as JavaScript writes it: "code.coding[0].display".
export function change(document, path, value) {
  const copy = structuredClone(document);
  const steps = path.replace(/\[(\d+)\]/g, ".$1").split(".");
  let holder = copy;
  steps.slice(0, -1).forEach((step, index) => {
    holder = holder[step] ??= /^\d+$/.test(steps[index + 1]) ? [] : {};
  });
  const last = steps.at(-1);
  if (value !== undefined) holder[last] = value;
  else if (Array.isArray(holder)) holder.splice(Number(last), 1);
  else delete holder[last];
  return copy;
}
