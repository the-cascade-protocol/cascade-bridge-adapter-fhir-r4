# Sources

Where each file copied or transcribed from HL7 or a sibling repository came from. A file under `schema/` is a
byte-for-byte copy, never edited: to change one, replace it from its source and update its row in the same commit.
A file under `vocab/` is transcribed from the source named, row for row.

## schema/

Read on 2026-09-27. Licence: [CC0-1.0](https://spdx.org/licenses/CC0-1.0).

| File | Source | Bytes | SHA-256 |
| --- | --- | --- | --- |
| `fhir.schema.json` | <https://hl7.org/fhir/R4/fhir.schema.json> | 3386892 | `2230406893b4cf002a4ee1e5e2bbeca22ac5d2d4931b3e9ef7b9594bbc376a01` |

## vocab/

| File | Transcribed from |
| --- | --- |
| `fhir-vital-signs.ttl` | <https://hl7.org/fhir/R4/observation-vitalsigns.html> |
| `fhir-code-systems.ttl` | <https://terminology.hl7.org/SNOMEDCT.html><br><https://github.com/HL7/UTG/blob/18bfa0662fbf6c9f6f51922e46c534b00d987848/input/sourceOfTruth/external/v3/namingSystems/v3-loinc.xml><br><https://hl7.org/fhir/R5/rdf.html#iri-stem><br><https://hl7.org/fhir/R4/terminologies-systems.html><br><https://hl7.org/fhir/R4/icd.html><br><https://github.com/HL7/UTG/tree/777bba6292b3bd16b1ea648d0f99e9ee8865fedd/input/sourceOfTruth><br><https://terminology.hl7.org/NamingSystem-icd10CM.json><br><https://terminology.hl7.org/NamingSystem-CDT.json><br><https://terminology.hl7.org/CodeSystem-v3-ObservationInterpretation.html><br><https://terminology.hl7.org/CodeSystem-referencerange-meaning.json> |
| `fhir-acmg-classifications.ttl` | <https://github.com/the-cascade-protocol/cascade-vocabulary/blob/c0da7d2c4eda3249bfac9730a6e0ddaf1193f0d5/ontologies/cascade.ttl> |

## crates/

| File | Transcribed from |
| --- | --- |
| `adapter/src/allergy.rs` (`LABELS`) | SNOMED CT International Edition 20260701, the English descriptions of each code, read on 2026-12-29 with `CodeSystem/$lookup` of <https://tx.fhir.org/r4> (`system=http://snomed.info/sct`, `property=designation`) for 716186003, 409137002, 429625007, 428607008, 1003774007 and 1631000175102; inactive descriptions included |
| `adapter/src/ucum.rs` (`PREFIXES`, `METRIC`, `NOT_METRIC`) | The `Code` of every prefix, base unit and unit of <https://github.com/ucum-org/ucum/blob/main/ucum-essence.xml>, version 2.3 of 2026-12-08, read on 2026-12-29 |
| `adapter/src/medication.rs` (`is_ucum_time`) | The units of time of UCUM (<https://ucum.org/ucum>), read on 2026-12-29: the second with the prefixes of its metric table, the minute (`min`), hour (`h`), day (`d`), week (`wk`), month (`mo`) and year (`a`), and the Julian, Gregorian, synodal and tropical months and years (`mo_j`, `mo_g`, `mo_s`, `a_j`, `a_g`, `a_t`) |
