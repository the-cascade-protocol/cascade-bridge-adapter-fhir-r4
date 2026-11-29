# cascade-bridge-adapter-fhir-r4

[![compatibility](https://github.com/the-cascade-protocol/cascade-bridge-adapter-fhir-r4/actions/workflows/validate.yml/badge.svg?branch=main)](https://github.com/the-cascade-protocol/cascade-bridge-adapter-fhir-r4/actions/workflows/validate.yml?query=branch%3Amain)

The **Cascade Bridge Adapter** for FHIR R4 JSON: the package of data a
**Cascade Bridge** runs to turn FHIR R4 resources, alone or in a Bundle, into
Cascade records. Import-only.

The contract it is written against is the
[Cascade Bridge Specification](https://github.com/the-cascade-protocol/cascade-bridge-spec),
and the terms it writes are
[cascade-vocabulary](https://github.com/the-cascade-protocol/cascade-vocabulary)'s. An adapter
is mappings, schemas, fixtures and a manifest, with no code but its small tests, and
the thing that runs it is a Bridge.

## Docs

- [The Cascade hub](https://reference.cascadeprotocol.org/): where to go for each thing, and every repository.
- [This adapter's crosswalk](https://reference.cascadeprotocol.org/adapters/fhir-r4/): this adapter's crosswalk and what it drops.

## The source format

Read from `hl7.org/fhir/R4/` on 2026-09-27: [JSON Representation of Resources](https://hl7.org/fhir/R4/json.html),
[Bundle](https://hl7.org/fhir/R4/bundle.html) and [Resource References](https://hl7.org/fhir/R4/references.html).
FHIR is HL7's, published under CC0. The media type is `application/fhir+json`. What each mapping carries is the list in
`vocab/fhir-carried.txt`, the small tests in `tests/` and the comments of the queries in `in/sparql/`.

- **Version.** R4 is 4.0.1; DSTU2 (1.0.2) and every other version are out of scope. A FHIR JSON resource does not state its
  version; a container may: Apple Health's `export.xml` gives each FHIR file a `<ClinicalRecord>` with
  `fhirVersion="1.0.2"` or `"4.0.1"` (read from cascade-cli's reader and its test fixture on 2026-09-26, not from a real
  export). A document stated to be of another version yields a finding and no record.
- **Envelopes.** A resource arrives alone or as an entry of a Bundle. An entry holds the resource under `resource` and
  usually its `fullUrl`: an absolute URL on the server, or a `urn:uuid:` when the resource has no server address yet,
  which a reference elsewhere in the Bundle may name. The record is the entry, so the `fullUrl` stays with its resource.
  The crate says where the resource stands in each envelope.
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
ro-crate-metadata.json   the adapter manifest (RO-Crate 1.2)
compatibility.json       the Bridges that must pass this adapter
schema/                  HL7's R4 JSON Schema, byte for byte
in/sparql/               the detect rule, the document table, the mappings and the findings queries
vocab/                   this adapter's own namespace: its gap scheme, the list of fields it carries and its lookup tables
views/                   the records-layer views the comparison with cascade-cli ran
fixtures/                the test manifest, its inputs, and the graphs and rows files of four cases
tests/                   the small tests, a file for each kind of record, each test naming one carried field
bench/                   the inputs a benchmark harness runs on, and what it measures on each
.github/workflows/       runs the specification's checks, then the small tests
```

How a Bridge runs an adapter, and what the lint checks, are the specification's:
[`engine/stages.md`](https://github.com/the-cascade-protocol/cascade-bridge-spec/blob/main/engine/stages.md)
and [`adapter/validation.md`](https://github.com/the-cascade-protocol/cascade-bridge-spec/blob/main/adapter/validation.md).

## Licence

Apache-2.0 for the package. HL7's schema is CC0.
