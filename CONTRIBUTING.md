# Contributing to cascade-bridge-adapter-fhir-r4

[`README.md`](README.md) names the parts, and [`CLAUDE.md`](CLAUDE.md) holds the rules a change here follows.

Where [cascade-vocabulary](https://github.com/the-cascade-protocol/cascade-vocabulary) is silent or wrong, the fix is a
pull request there, not a new term here.

Report a security problem privately, by email to contact@cascadeprotocol.org, never in a public issue.

## Run the checks

You need git, Node.js 24 or newer, and Rust through `rustup`; [`rust-toolchain.toml`](rust-toolchain.toml) pins the
Rust version, its components and the WebAssembly target.

```sh
sh adapter.sh check
```

It checks the format and the lints, runs the Rust tests, builds the module into `dist/` and runs the small tests on it, and holds the native program and the module to one graph for one document.
Its first run downloads the `wasm-bindgen` and `wasm-opt` releases the build is pinned to, each held to its checksum.

To try a change to the converter with the adapter, check
[cascade-bridge-rs](https://github.com/the-cascade-protocol/cascade-bridge-rs) out and name its crate:

```sh
CONVERTER=../cascade-bridge-rs sh adapter.sh check
```

## Small tests

[`tests/`](tests/) holds a file for each kind of record, such as
[`tests/allergy-intolerance.test.mjs`](tests/allergy-intolerance.test.mjs). They run on the module `sh adapter.sh build --fast` builds: `node --test tests/*.test.mjs`, or
`node --test --test-name-pattern=criticality tests/*.test.mjs` for the tests whose names hold `criticality`.

A test's name starts with the field, as `AllergyIntolerance/criticality`, and then says what it
becomes. `convert` converts a document and `change` copies one with a place set, or removed where the value is
`undefined`. `convert` gives `version`, `record`, `arrival`, `absent` and `notes`, and `{ at: "/entry/0" }` names a record inside a
Bundle; the comments of
[`tests/small-tests.mjs`](tests/small-tests.mjs) say the rest.

Rules for the tests of the next kind of record:

1. Keep each line under 120 characters: name a value on its own line.
2. Read one note by its place, `notes["/x/0/y"]`; never compare `{ ...notes, X }`, which a new note breaks.
3. Write the expected value out when getting it from the source takes more than a property read.
4. A test that needs the shared document to have a shape (an order, a count) says so in an assert, or builds the shape with `change`.
5. One `change` call a line, and never more than two nested.
6. Pass `{ facts }` whenever a test reads the record, its `sourceUrl` or the patient link: without it there is no `sourceUrl`,
   and the patient link is the document's own (the one Patient it holds with that id and no `fullUrl`, else, where it holds
   none and names no server, a stand-in patient, named as the vocabulary's `record-from-document-stand-in-patient`
   vector states) or none, with a `fhirr4:referenceWithoutServer` note.
7. Remove each row of a table in turn: every break must fail the tests named for it, and no others.

## What a pull request must pass

`adapter`, which runs `sh adapter.sh check`, and `ready-to-merge`. The job names are required status checks, so do not rename
a job in a pull request.

## A change that spans two repositories

A change that must land here and in the converter is a pair of pull requests, each naming the other in its description
on a line of its own, `Depends-On: <full URL>`. The converter's `compatibility` check then builds this pull request on
its own. Once the converter's is merged, move `cascade-convert` in [`Cargo.toml`](Cargo.toml) and `Cargo.lock` to the
merged commit.

## Licence

Apache-2.0 for the package. HL7's schema is CC0.
