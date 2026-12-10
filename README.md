# cascade-bridge-adapter-fhir-r4

[![adapter](https://github.com/the-cascade-protocol/cascade-bridge-adapter-fhir-r4/actions/workflows/validate.yml/badge.svg?branch=main)](https://github.com/the-cascade-protocol/cascade-bridge-adapter-fhir-r4/actions/workflows/validate.yml?query=branch%3Amain)

The **Cascade adapter** for FHIR R4 JSON: it turns FHIR R4 resources, alone or in a Bundle, into Cascade records. Import-only.

An adapter is tables and the rules its format alone needs, built with the converter,
[cascade-bridge-rs](https://github.com/the-cascade-protocol/cascade-bridge-rs), into one WebAssembly module:
[its crosswalk and what it drops](https://reference.cascadeprotocol.org/adapters/fhir-r4/).

[The Cascade hub](https://reference.cascadeprotocol.org/) says where to go for each thing, and lists every repository.

## The source format

Read from `hl7.org/fhir/R4/` on 2026-09-27: [JSON Representation of Resources](https://hl7.org/fhir/R4/json.html),
[Bundle](https://hl7.org/fhir/R4/bundle.html) and [Resource References](https://hl7.org/fhir/R4/references.html).
FHIR is HL7's, published under CC0. The media type is `application/fhir+json`. What the adapter carries is in the tables in
`tables/`, and the small tests in `tests/` say what each field becomes.

- **Version.** R4 is 4.0.1; DSTU2 (1.0.2) and every other version are out of scope. A FHIR JSON resource does not state its
  version; a container may: Apple Health's `export.xml` gives each FHIR file a `<ClinicalRecord>` with
  `fhirVersion="1.0.2"` or `"4.0.1"` (read from cascade-cli's reader and its test fixture on 2026-09-26, not from a real
  export). A document its caller says is of another version yields one finding, holding the version, and no record.
- **Envelopes.** A resource arrives alone or as an entry of a Bundle. An entry holds the resource under `resource` and
  usually its `fullUrl`: an absolute URL on the server, or a `urn:uuid:` when the resource has no server address yet,
  which a reference elsewhere in the Bundle may name. The record is the entry, so the `fullUrl` stays with its resource.
- **JSON as FHIR writes it.** A primitive's id and extensions sit beside it in a member with a leading underscore
  (`birthDate`, `_birthDate`); in an array `given` and `_given` line up by position, `null` padding whichever has nothing
  there. Objects and arrays are never empty: an element with no content is absent. A contained resource is in its
  container's `contained` array, has an `id` local to the container and is referenced as `#` and that id. Decimals keep
  their precision: `2.00` and `2` differ, so the number's text is the value.
- **Dates.** A `date` or `dateTime` is `YYYY`, `YYYY-MM`, `YYYY-MM-DD` or a time
  ([datatypes](https://hl7.org/fhir/R4/datatypes.html)), and each is typed by the precision written, as FHIR's own RDF
  types it: `xsd:gYear`, `xsd:gYearMonth`, `xsd:date`, `xsd:dateTime`. A date FHIR's pattern does not allow is no value.
- **Schema.** HL7 publishes one JSON Schema for R4, `fhir.schema.json`, pinned byte for byte at `schema/fhir.schema.json`:
  draft-06, a `oneOf` over every resource type discriminated by `resourceType`, its `id`
  `http://hl7.org/fhir/json-schema/4.0`. HL7 serves the same bytes zipped and publishes no checksum beside either. It
  checks structure and cardinality; FHIR's invariants are FHIRPath, and it checks none.

## Layout

```
tables/                  a table for each kind of record: each row a path in the source, a predicate and a rule
crates/adapter/          the rules FHIR alone needs, and which parts of a document are records
crates/cli/              the adapter as a command, for a run outside a JavaScript host
crates/wasm/             the module a JavaScript host loads, which `sh adapter.sh build` builds into dist/
vectors/                 for a rule that reads only what its row gives it: what it is given and what it must write
vectors/types/           the same for the rules that read FHIR's data types, with code systems of their own
schema/                  HL7's schema, byte for byte, for the check a caller may ask for
vocab/                   this adapter's own namespace: its gap scheme and its lookup tables
tests/                   the small tests, a file for each kind of record, each test naming one carried field
fixtures/facts/          facts a caller supplies with a document, for the tests
bench/                   the documents the runtime times the adapter on
SOURCES.md               where each file copied or transcribed from HL7 came from
adapter.sh               runs cascade-bridge-rs's scripts on this adapter: `check`, the whole check; `build`; `pack`
```

## Licence

Apache-2.0 for the package. HL7's schema is CC0.
