# cascade-bridge-adapter-fhir-r4 — Agent Context

The contract is the **Cascade Bridge Specification**, [cascade-bridge-spec](https://github.com/the-cascade-protocol/cascade-bridge-spec).
Dependencies point one way: an adapter knows about the specification, and the
specification knows nothing about any adapter.
## The rules

- **A table first; code only for what a table cannot say.** A kind of record is a table in
  `tables/`: each row a path, a predicate and a rule by name. A rule the converter's shared ones
  do not cover is Rust in `crates/adapter`, with its vectors in `vectors/` written from the
  rule's sentence. The converter itself is `crates/convert` of cascade-bridge-rs and knows
  nothing of FHIR.
- **The SPARQL mappings stay until the tables pass their tests.** `in/`, the crate and
  `tests/<kind>.test.mjs` are today's adapter. The same tests run on the table converter
  through `crates/wasm/small-tests-here.mjs`.
- **A change that carries a field adds its line to `vocab/fhir-carried.txt` and a small test whose name
  starts with that line; `compatibility.json` names the engines and the runtime that must pass the adapter, and CI runs
  those.**
- **No copy of the specification.** The `bridge:` vocabulary and its SHACL shapes
  live in `cascade-bridge-spec`. To change one, change it there.
- **No Cascade terms are minted here.** The terms this adapter writes are
  [cascade-vocabulary](https://github.com/the-cascade-protocol/cascade-vocabulary)'s, the
  repository the crate's `bridge:cascadeVocabularyRepository` names. A value with no term
  there goes in the adapter's own namespace (`vocab/`) or is reported as a
  finding; a missing term is added in that repository.

## Conventions

- Conventional commits: `feat(adapter): ...`, `docs: ...`, `fix(fixtures): ...`.
- Impersonal: findings and decisions, not promises by a person.
- **Say it once.** A fact in the crate, the vocabulary or the specification is
  linked, never restated: two statements of one contract can disagree, and have.
- **No archaeology.** What a file used to be, and what changed in a move, is
  git's job. Not a header, not a comment.
- Every fact copied from HL7 or a sibling repository names its source and date.
