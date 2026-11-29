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
- The source accounting's entry for the path holding those values names the map
  with `bridge:lookupIn` and the miss with `bridge:lookupNamesGap`, and the
  mapping query joins the same scheme on the same key. The two halves fold a
  value the same way or a value is mapped and reported as unmapped at once.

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
red. So a findings query and the `fixtures/findings/` files
change in the same commit.

A gap no findings query constructs is **not** red. An entry of the source
accounting may report it instead, from its verdict or from its
`bridge:lookupIn`; which entries report, and how many findings each one yields,
is [`engine/sparql.md`](https://github.com/the-cascade-protocol/cascade-bridge-spec/blob/main/engine/sparql.md)'s
to say. A gap nothing names at all — no query, no entry — is dead, and goes.

A gap whose findings are not `sh:Info` carries its own `sh:resultSeverity`,
and no rule reporting it writes one: severity belongs to the kind of problem
rather than to the rule that finds it.

## The list of carried fields says what the adapter carries

`fhir-carried.txt` is the file the crate names as `bridge:carriedFields`, one line for each place the adapter carries
([the rule](https://github.com/the-cascade-protocol/cascade-bridge-spec/blob/main/adapter/README.md#saying-what-the-adapter-carries)).
A change that makes the adapter carry a field adds its line to it and a small test whose name starts with that line
(`CONTRIBUTING.md`, "Small tests"); a change that stops carrying one removes the line and its test.

## A verdict on a path is read, never inferred from its name

The source accounting holds one `bridge:PathEntry` for each field a mapping
reads and each field the judged inputs carry, entered once, for its place: the
path as a resource writes it, `/code/coding`. That entry also stands for the
field in a Bundle entry (`/resource/code/coding`), in a contained resource
(`/contained/code/coding`) and in one a Bundle entry contains
([the rule](https://github.com/the-cascade-protocol/cascade-bridge-spec/blob/main/adapter/README.md#saying-where-a-place-stands-in-each-form-of-a-path)).
A prefixed entry is written only where the truth differs for that form, and its
`bridge:because` says why. Of the prefixed entries, `/contained/x` stands for
`/contained/x` and for `/resource/contained/x`, and `/resource/x` and
`/resource/contained/x` stand only for themselves; the place's own `/x` stands
for all four. A path is relative to the record, so the envelopes' paths differ.

- A Bundle entry's own members (`/request`, `/fullUrl`, `/search/mode`) are
  written bare, so their entries stand in every form for every resource type:
  where a resource type has a member of the same name, its `/resource/<name>`
  form needs an override, as `/request` has. To find one, search `../schema/fhir.schema.json`
  for a resource definition with a property named like one of the entry's own
  (`fullUrl`, `link`, `request`, `response`, `resource`, `search`)
  ([cascade-bridge-spec#249](https://github.com/the-cascade-protocol/cascade-bridge-spec/issues/249)
  asks whether those members should get a form of their own).
- The same member name holds different things under different parents
  (`display` in a `Coding` and in a `Reference`), so a verdict is settled
  against `../in/sparql/`, not against the name.
- Several entries may name one gap: a gap is a kind of problem, and the paths
  that open it are as many as the source has.
- An entry whose verdict is `carried` or `carriedInPart` names in `bridge:carriedAs` each term it becomes, one node
  for each resource type and property. A term is read from the query
  that writes it, not from the path's name, and a node is made for a resource type only when FHIR R4 defines the
  element on it **and** a query writes the term from it. What the specification's
  [check](https://github.com/the-cascade-protocol/cascade-bridge-spec/blob/main/adapter/validation.md) catches is not a reason to
  rely on it.
- A gap no entry names is a rule about an absence, a construct the judged
  inputs do not carry, or a path whose verdict is not a gap at all. Which one it
  is goes in the pull request, never into a gap minted to close the join.
