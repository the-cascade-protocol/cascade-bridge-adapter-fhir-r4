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

## Layout

```
ro-crate-metadata.json   the adapter manifest (RO-Crate 1.2)
compatibility.json       the Bridges that must pass this adapter
docs/format.md           FHIR R4 JSON as the adapter sees it
schema/                  HL7's R4 JSON Schema, byte for byte
in/sparql/               the detect rule, the document table, the mappings and the findings queries
vocab/                   this adapter's own namespace: its gap scheme, the list of fields it carries and its lookup tables
views/                   the records-layer views the comparison with cascade-cli ran
fixtures/                the test manifest, its inputs, and the expected graphs and findings
tests/                   the small tests, a file for each kind of record, each test naming one carried field
bench/                   the inputs a benchmark harness runs on, and what it measures on each
.github/workflows/       runs the specification's checks, then the small tests
```

How a Bridge runs an adapter, and what the lint checks, are the specification's:
[`engine/stages.md`](https://github.com/the-cascade-protocol/cascade-bridge-spec/blob/main/engine/stages.md)
and [`adapter/validation.md`](https://github.com/the-cascade-protocol/cascade-bridge-spec/blob/main/adapter/validation.md).

## Licence

Apache-2.0 for the package. HL7's schema is CC0.
