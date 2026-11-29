# fixtures — Agent Context

The cases a Bridge's harness runs, and the inputs and expected outputs they name.
Nothing here executes; `manifest.ttl` declares the cases and the rule each is
judged by.

## A copied input carries its checksum, and no input is edited

An input is one of two kinds, and the crate says which:

- **Copied**: from `../../conformance`, `fixtures/clinical-fhir/` or
  `fixtures/genomics/fhir-genomics-ig/` at the commit the crate's `isBasedOn`
  names, byte for byte under the same file name, with a `sameAs` to its blob
  and its checksum. Never edited.
- **Authored here**: written for a case the conformance corpus does not hold,
  with no entry in the crate, because git holds its bytes. Replaced under a
  new name, never edited.

Both kinds share `in/`, so `.gitattributes` and `.editorconfig` leave every
file under `in/` unnormalised.

An input is committed once. A case that needs the same bytes twice names one
file in both of its entries.

What a conversion writes is said by the small tests of `../tests/`, each naming
one carried field or one note; no saved graph is compared whole. `manifest.ttl`
holds the `bridge:IdentityRelationTest` pairs, judged by whether two conversions
name one record or two, and four conversion tests (`condition-no-id-narrative-*`,
`medication-no-id-*`) that are there for one reason: an input that breaks the
source schema on purpose is excused by the specification's lint only where a
conversion test's rows file in `findings/` records the break, and a conversion
test names a graph in `expected/` beside it, a Bridge's own `convert --out`
output, never edited by hand. A rows file is a Bridge's `convert --finding-rows`
output, compared as a multiset of rows:

```
bridge convert . fixtures/in/X.json --envelope '#envelope-resource' --facts fixtures/facts/F.ttl   --vocabularies ../cascade-vocabulary --finding-rows fixtures/findings/X.tsv
```

## Checks CI cannot run

- Each `sameAs` copy is byte-identical to conformance. Compare against the
  **blobs**, never the worktree: a clone with `core.autocrlf=true` holds those
  files as CRLF, and "fixing" that would break each copy's recorded checksum.

  ```
  git -C ../../conformance show <commit>:fixtures/<folder>/X.json | cmp - in/X.json
  ```
