# vocab — Agent Context

This adapter's own namespace, `https://ns.cascadeprotocol.org/adapter/fhir-r4/v1-draft#`,
prefix `fhirr4:`, never `fhir:`, which is HL7's FHIR RDF namespace. No Cascade
term is minted here.

## A lookup table is a concept map, and its rows are transcribed

What a concept map holds, and the form a `skos:notation` is written in, is
[`shapes/concept-map.shapes.ttl`](https://github.com/the-cascade-protocol/cascade-bridge-spec/blob/main/shapes/concept-map.shapes.ttl)'s
to say, and a failing run prints it.

- `skos:closeMatch` where the code and the term do not mean the same thing.
- **A row is transcribed, never invented.** Adding one, removing one or changing
  what a code maps to changes what this adapter carries; the crate's
  `schema:isBasedOn` for the file says where the rows came from, usually the
  HL7 value set the element is bound to.

## A gap is a kind of problem, never an instance of one

`fhir-gaps.ttl` is the scheme the crate names as `bridge:gapScheme`, and the
only place a findings query may take a body from.

- A `skos:prefLabel` says what the source carries and that nothing carries it
  across. It names no value read from a record, no id, no date, no list and no
  vocabulary version: a value the rule fired on is the finding's `sh:value`, and
  which node it is about is the finding's selector.
- Two sentences that differ only by a value are one gap. Two source elements
  whose loss reads as two sentences are two gaps, even where one rule reports
  both; where one sentence covers both, they open one gap between them.
- Every `skos:broader` names a concept of the specification's `bridge:gapKinds`.
  Adding a kind is a change to [cascade-bridge-spec](https://github.com/the-cascade-protocol/cascade-bridge-spec).
- A gap whose sentence proposed two `bridge:closedBy` terms names neither until
  the rule is split.

## Adding, removing or renaming a gap

A body a findings query constructs is a gap of this scheme, and outside it is
red. So a findings query and the small tests of `tests/` that read its
notes change in the same commit.

A gap no findings query constructs is dead, and goes.

A gap whose findings are not `sh:Info` carries its own `sh:resultSeverity`,
and no rule reporting it writes one: severity belongs to the kind of problem
rather than to the rule that finds it.

## The list of carried fields says what the adapter carries

`fhir-carried.txt` is the file the crate names as `bridge:carriedFields`, one line for each place the adapter carries
([the rule](https://github.com/the-cascade-protocol/cascade-bridge-spec/blob/main/adapter/README.md#saying-what-the-adapter-carries)).
A change that makes the adapter carry a field adds its line to it and a small test whose name starts with that line
(`CONTRIBUTING.md`, "Small tests"); a change that stops carrying one removes the line and its test.
