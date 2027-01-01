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
| `fhir-code-systems.ttl` | <https://terminology.hl7.org/SNOMEDCT.html><br><https://github.com/HL7/UTG/blob/18bfa0662fbf6c9f6f51922e46c534b00d987848/input/sourceOfTruth/external/v3/namingSystems/v3-loinc.xml><br><https://hl7.org/fhir/R5/rdf.html#iri-stem><br><https://hl7.org/fhir/R4/terminologies-systems.html><br><https://hl7.org/fhir/R4/icd.html><br><https://github.com/HL7/UTG/tree/777bba6292b3bd16b1ea648d0f99e9ee8865fedd/input/sourceOfTruth><br><https://terminology.hl7.org/NamingSystem-icd10CM.json><br><https://terminology.hl7.org/NamingSystem-CDT.json><br><https://terminology.hl7.org/CodeSystem-v3-ObservationInterpretation.html><br><https://terminology.hl7.org/CodeSystem-referencerange-meaning.json><br><https://github.com/HL7/fhir-cross-version/blob/8113cd23751e23824816298af4bed8d41018beb0/input/codes/ConceptMap-R3-ObservationInterpretation-R4-ObservationInterpretation.json><br><https://github.com/HL7/fhir-cross-version/blob/8113cd23751e23824816298af4bed8d41018beb0/input/codes/ConceptMap-R3-ConditionClinical-R4-ConditionClinical.json><br><https://github.com/HL7/fhir-cross-version/blob/8113cd23751e23824816298af4bed8d41018beb0/input/codes/ConceptMap-R3-ConditionVerStatus-R4-ConditionVerStatus.json><br><https://github.com/HL7/fhir-cross-version/blob/8113cd23751e23824816298af4bed8d41018beb0/input/codes/ConceptMap-R3-AllergyClinicalStatus-R4-AllergyintoleranceClinical.json><br><https://github.com/HL7/fhir-cross-version/blob/8113cd23751e23824816298af4bed8d41018beb0/input/codes/ConceptMap-R3-AllergyVerificationStatus-R4-AllergyintoleranceVerification.json><br><https://github.com/HL7/v2-to-fhir/blob/873b331b3890c8bc5d62ef9b4dabb41801aac70d/mappings/codesystems/HL7%20Concept%20Map_%20InterpretationCodes%20-%20Sheet1.csv><br><https://hl7.org/fhir/STU3/codesystem-observation-category.html><br><https://hl7.org/fhir/R4/codesystem-observation-category.html><br><https://hl7.org/fhir/R4/v2/0078/v2-0078.cs.json> |
| `fhir-acmg-classifications.ttl` | <https://github.com/the-cascade-protocol/cascade-vocabulary/blob/c0da7d2c4eda3249bfac9730a6e0ddaf1193f0d5/ontologies/cascade.ttl> |

## crates/

| File | Transcribed from |
| --- | --- |
| `adapter/src/allergy.rs` (`LABELS`, `GENERAL`) | SNOMED CT International Edition 20260701, the English descriptions of each code, read on 2026-12-29 with `CodeSystem/$lookup` of <https://tx.fhir.org/r4> (`system=http://snomed.info/sct`, `property=designation`) for 716186003, 409137002, 429625007, 428607008, 1003774007 and 1631000175102, and on 2026-12-31 for 716220001, 428197003, 160244002 and 160245001, and (`GENERAL`) 419199007, 416098002, 414285001, 105590001, 787481004, 373572006, 55607006 and 64572001; inactive descriptions included |
| `adapter/src/medication.rs` (`is_ucum_time`) | The units of time of UCUM (<https://ucum.org/ucum>), read on 2026-12-29: the second with the prefixes of its metric table, the minute (`min`), hour (`h`), day (`d`), week (`wk`), month (`mo`) and year (`a`), and the Julian, Gregorian, synodal and tropical months and years (`mo_j`, `mo_g`, `mo_s`, `a_j`, `a_g`, `a_t`) |
