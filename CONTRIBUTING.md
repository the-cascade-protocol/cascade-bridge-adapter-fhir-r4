# Contributing to cascade-bridge-adapter-fhir-r4

[`README.md`](README.md) names the parts, and [`CLAUDE.md`](CLAUDE.md) holds the rules a change here follows;
read it before you change a mapping, a fixture or the manifest.

Where the [Cascade Bridge Specification](https://github.com/the-cascade-protocol/cascade-bridge-spec) or
[cascade-vocabulary](https://github.com/the-cascade-protocol/cascade-vocabulary) is silent or wrong, the fix is a pull
request there, not a copy or a new term here.

Report a security problem privately, by email to contact@cascadeprotocol.org, never in a public issue.

## Run a Bridge

A Bridge converts a document and judges the fixtures. [cascade-bridge-rs](https://github.com/the-cascade-protocol/cascade-bridge-rs)
is the first `compatibility.json` names, and every merge to it publishes a build as a `build-<commit>` release. Its Node
host runs the same on Linux, macOS and Windows, with no Docker and no Rust. You need Node 24 or newer and the
[GitHub CLI](https://cli.github.com/) signed in (`gh auth login`). In a POSIX shell (Git Bash on Windows), in the folder
that holds your clone:

```sh
mkdir cascade-bridge-rs && cd cascade-bridge-rs && git init -q
tag=$(gh release list -R the-cascade-protocol/cascade-bridge-rs -L 1 --json tagName -q '.[0].tagName')
git fetch -q --depth 1 https://github.com/the-cascade-protocol/cascade-bridge-rs "${tag#build-}"
git checkout -q FETCH_HEAD
gh release download "$tag" -R the-cascade-protocol/cascade-bridge-rs -p cascade-bridge.tgz
mkdir -p package/dist && tar -xzf cascade-bridge.tgz --strip-components=1 -C package/dist
bridge_dir=$(pwd -W 2>/dev/null || pwd)
bridge() { node "$bridge_dir/hosts/node/cascade-bridge.mjs" "$@"; }
cd ..
```

The folder is named as the repository, beside your clone, because that is where the small tests look for it. `bridge` is
a shell function, so it lasts for the shell: define it again in a new one, and repeat the steps to take a newer build.

## Run the tests

`test` needs [cascade-vocabulary](https://github.com/the-cascade-protocol/cascade-vocabulary) checked out beside this
repository, at `main` unless your change waits on a pull request there:

```sh
git clone --depth 1 https://github.com/the-cascade-protocol/cascade-vocabulary.git
cd cascade-bridge-adapter-fhir-r4
bridge test . --vocabularies ../cascade-vocabulary
```

`test` runs every case; none can be named. To read one, convert its input as its entry in
[`fixtures/manifest.ttl`](fixtures/manifest.ttl) names it (`bridge:input`, `bridge:facts`, `bridge:envelope`) and read the record
the graph names; a test of what one input is converted to is a small test, below.

```sh
bridge convert . fixtures/in/condition-no-id-narrative-diabetes-with-subject.json \
  --envelope '#envelope-resource' --facts fixtures/facts/meridian.ttl \
  --vocabularies ../cascade-vocabulary --out ../one.ttl
```

## Small tests

[`tests/`](tests/) holds a file for each kind of record, such as
[`tests/allergy-intolerance.test.mjs`](tests/allergy-intolerance.test.mjs). They run on the Node host of the Bridge
[set up above](#run-a-bridge), with cascade-vocabulary beside this repository: `node --test`, or
`node --test --test-name-pattern=criticality` for the tests whose names hold `criticality`.

A test's name starts with the field's line of [`vocab/fhir-carried.txt`](vocab/fhir-carried.txt) and then says what it
becomes. `convert` converts a document and `change` copies one with a place set, or removed where the value is
`undefined`. `convert` gives `version`, `record`, `arrival`, `absent` and `notes`, and `{ at: "/entry/0" }` names a record inside a
Bundle; the comments of
[`small-tests.mjs`](https://github.com/the-cascade-protocol/cascade-bridge-rs/blob/main/hosts/node/small-tests.mjs) say the rest.

Rules for the tests of the next kind of record:

1. Keep each line under 120 characters: name a value on its own line.
2. Read one note by its place, `notes["/x/0/y"]`; never compare `{ ...notes, X }`, which a new note breaks.
3. Write the expected value out when getting it from the source takes more than a property read.
4. A test that needs the shared document to have a shape (an order, a count) says so in an assert, or builds the shape with `change`.
5. One `change` call a line, and never more than two nested.
6. Pass `{ facts }` whenever a test reads the record, its `sourceUrl` or the patient link: without it there is no `sourceUrl`
   and no patient link, and the conversion adds a `fhirr4:referenceWithoutServer` note.
7. Remove each alternative of a query in turn: every break must fail the tests named for it, and no others.

## What a pull request must pass

By hand, [`in/CLAUDE.md`](in/CLAUDE.md), [`fixtures/CLAUDE.md`](fixtures/CLAUDE.md) and
[`schema/CLAUDE.md`](schema/CLAUDE.md) each list what CI cannot run for that directory. Say in the commit which of
them you ran.

## A change that spans two repositories

A change that must land here and in another repository is a set of pull requests, each naming the others on a
`Depends-On: <full URL>` line; the rules, and what is done by hand, are the specification's
[`compatibility.md`](https://github.com/the-cascade-protocol/cascade-bridge-spec/blob/main/compatibility.md).

## Licence

Apache-2.0 for the package. HL7's schema is CC0.
