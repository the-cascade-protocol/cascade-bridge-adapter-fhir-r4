# fixtures — Agent Context

The cases a Bridge's harness runs, and the inputs they name.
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

An input of a case validates against
the source schema: a Condition or MedicationStatement with nothing to say still
names its `subject`. What a conversion writes is said by the small tests of
`../tests/`; no saved graph is compared whole.

## Checks CI cannot run

- Each `sameAs` copy is byte-identical to conformance. Compare against the
  **blobs**, never the worktree: a clone with `core.autocrlf=true` holds those
  files as CRLF, and "fixing" that would break each copy's recorded checksum.

  ```
  git -C ../../conformance show <commit>:fixtures/<folder>/X.json | cmp - in/X.json
  ```
