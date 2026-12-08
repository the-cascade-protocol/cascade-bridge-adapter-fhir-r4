# cascade-bridge-adapter-fhir-r4 — Agent Context

The adapter for FHIR R4 JSON: tables, and the rules the format alone needs, built with the converter
[cascade-bridge-rs](https://github.com/the-cascade-protocol/cascade-bridge-rs) into one module.

## The rules

- **A table first; code only for what a table cannot say.** A kind of record is a table in
  `tables/`: each row a path, a predicate and a rule by name. A rule the converter's shared ones
  do not cover is Rust in `crates/adapter`. A rule that reads only what its row gives it has
  vectors in `vectors/`; one that reads the whole document is tested in `tests/`. Both are
  written from the rule's sentence. A rule another adapter needs too belongs in the converter.
- **A change that carries a field adds a small test in `tests/` whose name starts with the
  field.** The test's expected answer is written from the rule, never from what the module gave.
- **No Cascade terms are minted here.** The terms this adapter writes are
  [cascade-vocabulary](https://github.com/the-cascade-protocol/cascade-vocabulary)'s. A value
  with no term there goes in the adapter's own namespace (`vocab/`) or is reported as a
  finding; a missing term is added in that repository.
- **The source schema is HL7's, byte for byte**, and the check against it is the library's:
  what it says, at the place it says it. No rule here restates the schema.
- **Every dependency is pinned exactly**, and `Cargo.lock` is committed.

## Conventions

- `sh adapter.sh check` is the whole check, and what CI runs.
- Conventional commits: `feat(adapter): ...`, `docs: ...`, `fix(tables): ...`.
- Impersonal: findings and decisions, not promises by a person.
- **Say it once.** A fact in a table, the vocabulary or the converter is linked, never restated.
- **No archaeology.** What a file used to be, and what changed in a move, is
  git's job. Not a header, not a comment.
- Every fact copied from HL7 or a sibling repository names its source and date, in
  [`SOURCES.md`](SOURCES.md) where it is a file.
