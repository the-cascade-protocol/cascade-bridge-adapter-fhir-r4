// What the adapter's small tests in tests/ call, on the module crates/wasm/build.sh builds:
// `convert` runs the adapter over one document and gives back what it made as plain objects;
// `change` copies a document with one place set or removed.
//
// The tests name the helper of the Bridge the SPARQL adapter runs on. To run them on this one:
//   node --test --import ./crates/wasm/small-tests-here.mjs tests/
import { readFileSync, readdirSync } from "node:fs";
import init, { FhirR4 } from "./dist/cascade_fhir_r4.js";

const root = new URL("../../", import.meta.url);
await init({ module_or_path: readFileSync(new URL("./dist/cascade_fhir_r4_bg.wasm", import.meta.url)) });
const adapter = new FhirR4(
  new Map(
    ["vocab/fhir-code-systems.ttl", "vocab/fhir-vital-signs.ttl", "vocab/fhir-acmg-classifications.ttl"]
      .concat(readdirSync(new URL("tables/", root)).map((name) => `tables/${name}`))
      .map((name) => [name, readFileSync(new URL(name, root), "utf8")]),
  ),
);

// The names the graph is read by: these, and each prefix a query of the SPARQL adapter declares,
// which is what the tests were written against. The longest namespace is tried first.
const NAMED = {
  "https://ns.cascadeprotocol.org/cascade#": "cascade:",
  "http://www.w3.org/2001/XMLSchema#": "xsd:",
  "http://www.w3.org/ns/prov#": "prov:",
  "http://purl.org/pav/": "pav:",
  "http://www.w3.org/ns/oa#": "oa:",
  "http://www.w3.org/1999/02/22-rdf-syntax-ns#": "rdf:",
  "https://ns.cascadeprotocol.org/bridge/v1-draft#": "bridge:",
};

function declared() {
  const taken = new Set(Object.values(NAMED));
  const found = {};
  const queries = new URL("in/sparql/", root);
  for (const name of readdirSync(queries).filter((name) => name.endsWith(".rq")).sort()) {
    const query = readFileSync(new URL(name, queries), "utf8");
    for (const [, prefix, iri] of query.matchAll(/^PREFIX\s+([A-Za-z][\w.-]*:)\s*<([^>]*)>/gim)) {
      if (!taken.has(prefix)) found[iri] ??= prefix;
    }
  }
  return found;
}

const PREFIXES = Object.entries({ ...declared(), ...NAMED }).sort(([a], [b]) => b.length - a.length);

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

function run(document, envelope, facts) {
  const bytes = new TextEncoder().encode(typeof document === "string" ? document : JSON.stringify(document));
  const conversion = adapter.convert(bytes, facts && readFileSync(new URL(facts, root), "utf8"));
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
// - `absent`: each value the source said was absent and why, as { property: reason }.
// - `notes`: what it reported, as { place in the record: { note: value } }.
// - `node(term)`: the node a term of the version points at, in the shape of `version`.
// - `document`: `{ attributedTo, associations }`, what the document says of who wrote it.
// `facts` is a path in the adapter.
export function convert(document, { at = "", envelope, facts } = {}) {
  const { conversion, get, arrivals, placeOf } = run(document, envelope, facts);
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
      get(id)["cascade:absentReasonCode"][0],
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
    detected: true,
    document: documentOf(get, arrival),
  };
}

function documentOf(get, arrival) {
  const source = get(arrival["oa:hasSource"]?.[0]);
  const associations = (source["prov:wasGeneratedBy"] ?? [])
    .flatMap((id) => get(id)["prov:qualifiedAssociation"] ?? [])
    .map((id) => ({ agent: get(id)["prov:agent"]?.[0], role: get(id)["prov:hadRole"]?.[0] }))
    .sort((a, b) => `${a.role}${a.agent}`.localeCompare(`${b.role}${b.agent}`));
  return { attributedTo: source["prov:wasAttributedTo"] ?? [], associations };
}

// What the adapter reported about the resource at `at` when it made no record of it, as `notes`
// of `convert`. It throws where the adapter did make a record there.
export function reportedWithoutRecord(document, { at = "", envelope, facts } = {}) {
  const { conversion, arrivals, placeOf } = run(document, envelope, facts);
  if (arrivals.some((node) => placeOf(node) === at)) {
    throw new Error(`the adapter made a record of the document at "${at}": use convert`);
  }
  return notesAt(conversion, at);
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
