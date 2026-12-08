// Converts one document several times with the built module and prints each stage's seconds.
// usage: node crates/wasm/time.mjs <document> [runs]
import { readFileSync, readdirSync } from "node:fs";
import init, { FhirR4 } from "./dist/cascade_fhir_r4.js";

const [document, runs = "4"] = process.argv.slice(2);
if (!document) {
  console.error("usage: node crates/wasm/time.mjs <document> [runs]");
  process.exit(2);
}
const here = (path) => new URL(path, import.meta.url);
await init({ module_or_path: readFileSync(here("./dist/cascade_fhir_r4_bg.wasm")) });
const adapter = here("../../");
const files = new Map(
  ["vocab/fhir-code-systems.ttl", "vocab/fhir-vital-signs.ttl", "vocab/fhir-acmg-classifications.ttl"]
    .concat(readdirSync(new URL("tables/", adapter)).map((name) => `tables/${name}`))
    .map((name) => [name, readFileSync(new URL(name, adapter), "utf8")]),
);
let clock = performance.now();
const adapter = new FhirR4(files);
console.log(`${((performance.now() - clock) / 1000).toFixed(3)} s  load the adapter`);
const bytes = readFileSync(document);
for (let run = 0; run < Number(runs); run++) {
  clock = performance.now();
  const conversion = adapter.convert(bytes);
  const all = ((performance.now() - clock) / 1000).toFixed(3);
  const stages = [...conversion.timings].map(([stage, seconds]) => `${seconds.toFixed(3)} ${stage}`);
  console.log(`${all} s  convert: ${stages.join(", ")}`);
}
