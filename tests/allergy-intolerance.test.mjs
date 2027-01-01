// How each field of a FHIR AllergyIntolerance is carried: a test for each field,
// its name starting with the field. `source` is converted once; a test that needs the document to
// differ converts a copy with that one place changed.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { change, convert, notCarried, reportedWithoutRecord, withBeside } from "./small-tests.mjs";

const source = JSON.parse(readFileSync(new URL("./allergy-intolerance.json", import.meta.url), "utf8"));
const facts = "fixtures/facts/meridian.ttl";
const { version, record, notes } = convert(source, { facts });
const RXNORM = "http://www.nlm.nih.gov/research/umls/rxnorm";
const SNOMED = "http://snomed.info/sct";
const STATUS_OUTSIDE = "fhirr4:statusCodeOutsideItsSystem";
const SEVERITY_OUTSIDE = "fhirr4:allergyReactionSeverityOutsideItsValueSet";
const NO_CODING = "fhirr4:codingNotCarried";
const OTHER = "http://example.org/codes";

// The reaction nodes of an allergy's version, each in the shape of `version`, in the order of their first
// manifestation text, then their severity: a node is named by what it holds, so its place in the source is not its order.
const reactionsOf = (made) =>
  (made.version["cascade:reaction"] ?? [])
    .map((name) => made.node(name))
    .sort((a, b) => JSON.stringify([a["cascade:reactionManifestationText"], a["cascade:reactionSeverity"]]).localeCompare(JSON.stringify([b["cascade:reactionManifestationText"], b["cascade:reactionSeverity"]])));
// What was reported of the reactions and of the allergy's code: the source also repeats a category, which is not under test.
const reportedOf = (made) => Object.fromEntries(Object.entries(made.notes).filter(([place]) => place.startsWith("/reaction") || place.startsWith("/code")));
const sorted = (list) => [...list].sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
const reactionSaying = (made) => reactionsOf(made).map((node) => [node["cascade:reactionManifestationText"], node["cascade:reactionSeverity"]]);

test("AllergyIntolerance/clinicalStatus/coding/code is clinicalStatus", () => {
  assert.deepEqual(version["cascade:clinicalStatus"], [source.clinicalStatus.coding[0].code]);
});

test("AllergyIntolerance/clinicalStatus/coding/system: a code of any other system is not carried, and is reported", () => {
  const other = convert(change(source, "clinicalStatus.coding[0].system", "http://example.org/statuses"), { facts });
  assert.equal(other.version["cascade:clinicalStatus"], undefined);
  assert.deepEqual(other.notes["/clinicalStatus/coding/0/code"], { [STATUS_OUTSIDE]: "active" });
});

test("AllergyIntolerance/verificationStatus/coding/code is verificationStatus", () => {
  assert.deepEqual(version["cascade:verificationStatus"], [source.verificationStatus.coding[0].code]);
});

test("AllergyIntolerance/verificationStatus/coding/system: a code of any other system is not carried, and is reported", () => {
  const other = convert(change(source, "verificationStatus.coding[0].system", "http://example.org/statuses"), { facts });
  assert.equal(other.version["cascade:verificationStatus"], undefined);
  assert.deepEqual(other.notes["/verificationStatus/coding/0/code"], { [STATUS_OUTSIDE]: "confirmed" });
});

test("AllergyIntolerance/type is allergyType", () => {
  assert.deepEqual(version["cascade:allergyType"], [source.type]);
});

test("AllergyIntolerance/category: every one of FHIR's four is an allergyCategory", () => {
  assert.deepEqual(version["cascade:allergyCategory"], ["food", "medication"]);
  assert.equal(notes["/category/1"], undefined);
});

test("AllergyIntolerance/category that is none of FHIR's four, or no string, is reported, not written", () => {
  const made = convert(change(source, "category", ["food", "latex", 7]), { facts });
  assert.deepEqual(made.version["cascade:allergyCategory"], ["food"]);
  const gap = "fhirr4:allergyCategoryOutsideItsValueSet";
  assert.deepEqual(made.notes["/category/1"], { [gap]: "latex" });
  assert.equal(made.notes["/category/2"][gap], "7");
  for (const wrong of ["food", [], {}]) {
    const other = convert(change(source, "category", wrong), { facts });
    assert.equal(other.version["cascade:allergyCategory"], undefined);
    assert.ok("/category" in other.notes, JSON.stringify(wrong));
  }
});

// HL7's maps of each status list from STU3 to R4 give every code the same code: the ConceptMaps
// `R3-AllergyClinicalStatus-R4-AllergyintoleranceClinical` and `R3-AllergyVerificationStatus-R4-AllergyintoleranceVerification` of
// github.com/HL7/fhir-cross-version, commit 8113cd23, read 2027-01-01.
test("AllergyIntolerance/clinicalStatus/coding/system: a code under the address FHIR gave it before R4 is R4's code", () => {
  for (const code of ["active", "inactive", "resolved"]) {
    const earlier = convert(change(source, "clinicalStatus", { coding: [{ system: "http://hl7.org/fhir/allergy-clinical-status", code }] }), { facts });
    assert.deepEqual(earlier.version["cascade:clinicalStatus"], [code]);
    assert.equal(earlier.notes["/clinicalStatus/coding/0/code"], undefined, code);
  }
  for (const code of ["gone"]) {
    const earlier = convert(change(source, "clinicalStatus", { coding: [{ system: "http://hl7.org/fhir/allergy-clinical-status", code }] }), { facts });
    assert.equal(earlier.version["cascade:clinicalStatus"], undefined, code);
    assert.deepEqual(earlier.notes["/clinicalStatus/coding/0/code"], { "fhirr4:statusCodeOutsideItsSystem": code });
  }
});

test("AllergyIntolerance/verificationStatus/coding/system: a code under the address FHIR gave it before R4 is R4's code", () => {
  for (const code of ["unconfirmed", "confirmed", "refuted", "entered-in-error"]) {
    const earlier = convert(change(source, "verificationStatus", { coding: [{ system: "http://hl7.org/fhir/allergy-verification-status", code }] }), { facts });
    assert.deepEqual(earlier.version["cascade:verificationStatus"], [code]);
    assert.equal(earlier.notes["/verificationStatus/coding/0/code"], undefined, code);
  }
  for (const code of ["gone"]) {
    const earlier = convert(change(source, "verificationStatus", { coding: [{ system: "http://hl7.org/fhir/allergy-verification-status", code }] }), { facts });
    assert.equal(earlier.version["cascade:verificationStatus"], undefined, code);
    assert.deepEqual(earlier.notes["/verificationStatus/coding/0/code"], { "fhirr4:statusCodeOutsideItsSystem": code });
  }
});

test("AllergyIntolerance/criticality is allergyCriticality", () => {
  assert.deepEqual(version["cascade:allergyCriticality"], [source.criticality]);
});

test("AllergyIntolerance/code/coding/code is an allergenCode: the code's term in its system's table", () => {
  const coded = convert(
    change(source, "code.coding", [
      { system: RXNORM, code: "2670" },
      { system: SNOMED, code: "387494007" },
    ]),
  );
  assert.deepEqual(coded.version["cascade:allergenCode"], [
    "http://snomed.info/id/387494007",
    "https://ns.cascadeprotocol.org/codes/rxnorm/2670",
  ]);
});

// SNOMED CT's situations for "none known" and the one for "patient not asked". FHIR R4 AllergyIntolerance.code's
// value set takes 716186003 and every concept under it for "negation/exclusion codes"; the general guidance of
// C-CDA names 160244002; US Core 6.1 names 716186003 and 1631000175102.
const NONE_KNOWN = { 716186003: "No known allergy", 409137002: "No known drug allergy", 429625007: "No known food allergy", 428607008: "No known environmental allergy", 1003774007: "No known latex allergy", 716220001: "No known animal allergy", 428197003: "No known insect allergy", 160244002: "No known allergies" };
const NOT_ASKED = "fhirr4:allergyPatientNotAsked";
const BESIDE_NONE_KNOWN = "fhirr4:allergyCodingBesideNoneKnown";
const saying = (coding, text) => change(source, "code", { coding, text });

test("AllergyIntolerance/code/coding/code: a no-known-allergy code is no allergen", () => {
  for (const [code, display] of Object.entries(NONE_KNOWN)) {
    const none = convert(saying([{ system: SNOMED, code, display }], display), { facts });
    assert.deepEqual(none.version["cascade:noneKnownCode"], [`http://snomed.info/id/${code}`], code);
    assert.equal(none.version["cascade:allergenCode"], undefined, code);
    assert.equal(none.version["cascade:allergenName"], undefined, code);
    assert.deepEqual(none.version["cascade:clinicalStatus"], [source.clinicalStatus.coding[0].code], code);
    assert.deepEqual(none.version["cascade:verificationStatus"], [source.verificationStatus.coding[0].code], code);
  }
});

test("AllergyIntolerance/code/coding/code: a no-known code of another system than SNOMED CT is an allergen's code", () => {
  const other = convert(saying([{ system: RXNORM, code: "716186003" }], undefined), { facts });
  assert.equal(other.version["cascade:noneKnownCode"], undefined);
  assert.deepEqual(other.version["cascade:allergenCode"], ["https://ns.cascadeprotocol.org/codes/rxnorm/716186003"]);
});

test("AllergyIntolerance/code/coding/code: a no-known code beside a coding of a local system keeps only none known, and reports the other", () => {
  const both = convert(saying([{ system: SNOMED, code: "716186003" }, { system: OTHER, code: "NKA" }], "None"), { facts });
  assert.deepEqual(both.version["cascade:noneKnownCode"], ["http://snomed.info/id/716186003"]);
  assert.equal(both.version["cascade:allergenCodeInOtherSystem"], undefined);
  assert.equal(both.version["cascade:allergenName"], undefined);
  assert.deepEqual(both.notes["/code/coding/1/code"], { [BESIDE_NONE_KNOWN]: "NKA" });
});

test("AllergyIntolerance/code/coding/code: a code that names a substance, in a system with an IRI form, is never read as none known", () => {
  for (const [system, code] of [[RXNORM, "2670"], [SNOMED, "91936005"]]) {
    const both = convert(saying([{ system: SNOMED, code: "716186003", display: "No known allergy" }, { system, code, display: "The substance" }], "No known allergy"), { facts });
    assert.equal(both.version["cascade:noneKnownCode"], undefined, code);
    assert.equal(both.version["cascade:allergenCode"].length, 1, code);
    assert.deepEqual(both.version["cascade:allergenName"], ["The substance"], code);
    assert.deepEqual(both.notes["/code/coding/0/code"], { "fhirr4:noneKnownCodingBesideNamed": "716186003" }, code);
  }
});

test("AllergyIntolerance/code/coding/code: a none-known code beside refuted, entered-in-error or resolved keeps the status as stated", () => {
  for (const [element, system, word] of [["verificationStatus", "verification", "refuted"], ["verificationStatus", "verification", "entered-in-error"], ["clinicalStatus", "clinical", "resolved"]]) {
    const status = { coding: [{ system: `http://terminology.hl7.org/CodeSystem/allergyintolerance-${system}`, code: word }] };
    const made = convert(change(saying([{ system: SNOMED, code: "160244002" }], undefined), element, status), { facts });
    assert.deepEqual(made.version["cascade:noneKnownCode"], ["http://snomed.info/id/160244002"], word);
    assert.deepEqual(made.version[`cascade:${element}`], [word], word);
  }
});

// US Core 6.1, AllergyIntolerance: "If a patient has not been asked about their allergies, this would be represented as:
// AllergyIntolerance.code = "1631000175102" (Patient not asked (contextual qualifier) (qualifier value))".
const ASKED = { system: SNOMED, code: "1631000175102", display: "Patient not asked" };
const LEFT_OUT = "fhirr4:allergiesNotAskedAbout";
const bare = (coding, text) => ({ resourceType: "AllergyIntolerance", id: "a", meta: source.meta, type: "allergy", category: ["medication"], patient: source.patient, code: JSON.parse(JSON.stringify({ coding, text })) });

test("AllergyIntolerance/code/coding/code: a person who was not asked has no allergy recorded, and the report says so in the source's words", () => {
  for (const [coding, text, words] of [
    [[ASKED], "Patient not asked", "Patient not asked"],
    [[ASKED], "Not on File", "Not on File"],
    [[ASKED], undefined, "Patient not asked"],
    [[{ system: SNOMED, code: " 1631000175102 " }], undefined, " 1631000175102 "],
    [[ASKED], "Allergies", "Allergies"],
    [[{ system: OTHER, code: "NA", display: "Patient not asked" }], "Unknown", "Unknown"],
    [undefined, " Patient not asked. ", " Patient not asked. "],
  ]) {
    const label = JSON.stringify([coding, text]);
    const notes = reportedWithoutRecord(bare(coding, text), { facts });
    assert.deepEqual(notes["/code"], { [LEFT_OUT]: words }, label);
    const local = coding?.[0].system === OTHER;
    assert.deepEqual(notes["/code/coding/0/code"], local ? { [LEFT_OUT]: "NA" } : undefined, label);
  }
});

// The report holds only the code's words, so an allergy left out may hold nothing else that could be of an allergy.
test("AllergyIntolerance: a record that says not asked is left out only where nothing else in it could speak of an allergy", () => {
  for (const text of [undefined, "Not on File"]) {
    withBeside(bare([ASKED], text), (document, silent, label) => {
      if (silent) assert.ok(reportedWithoutRecord(document)["/code"][LEFT_OUT], label);
      else assert.equal(convert(document).version["cascade:noneKnownCode"], undefined, label);
    });
  }
  const onset = convert(change(bare([ASKED], "Not on File"), "onsetString", "after amoxicillin as a baby"));
  assert.deepEqual(onset.version["cascade:onsetText"], ["after amoxicillin as a baby"]);
  const spanish = change(bare([ASKED], "Not on File"), "code._text", { extension: [{ url: "http://hl7.org/fhir/StructureDefinition/translation", extension: [{ url: "lang", valueCode: "es" }, { url: "content", valueString: "Penicilina" }] }] });
  assert.deepEqual(convert(spanish).version["cascade:allergenName"], ["Not on File"]);
});

test("AllergyIntolerance/code: a record that says not asked and names a thing, says none known, or states a reaction or a note is kept", () => {
  const kept = (document, label) => {
    const made = convert(document, { facts });
    assert.equal(made.version["cascade:noneKnownCode"], undefined, label);
    return made;
  };
  for (const [coding, text, name] of [
    [[ASKED], "Penicillin", "Penicillin"],
    [[ASKED], "Patient not asked about latex", "Patient not asked about latex"],
    [[{ ...ASKED, display: "Penicillin" }], undefined, "Penicillin"],
    [[ASKED, { system: RXNORM, code: "2670" }], undefined, undefined],
    [[ASKED, { system: OTHER, code: "PCN", display: "Penicillin" }], "Not on file", "Penicillin"],
    [[ASKED, { system: OTHER, code: "PCN", userSelected: true }], undefined, undefined],
    [[ASKED, { system: SNOMED, code: "416098002", display: "Allergy to drug" }], undefined, "Allergy to drug"],
    [[ASKED], "No known allergies", "No known allergies"],
    [[ASKED], "No information about allergies", "No information about allergies"],
    [undefined, "Not on File", "Not on File"],
  ]) {
    const label = JSON.stringify([coding, text]);
    assert.deepEqual(kept(bare(coding, text), label).version["cascade:allergenName"], name === undefined ? undefined : [name], label);
  }
  assert.equal(kept(change(bare([ASKED], "Not on File"), "reaction", [{ manifestation: [{ text: "Anaphylaxis" }] }])).version["cascade:reaction"].length, 1);
  assert.deepEqual(kept(change(bare([ASKED], undefined), "note", [{ text: "Hives after amoxicillin" }])).version["cascade:addedNoteText"], ["Hives after amoxicillin"]);
});

test("AllergyIntolerance/code/coding/code: a code of none known, or of why a value is absent, is not read as not asked by its display", () => {
  const none = convert(bare([{ ...ASKED, code: "716186003" }], undefined));
  assert.deepEqual(none.version["cascade:noneKnownCode"], ["http://snomed.info/id/716186003"]);
  for (const system of ["http://terminology.hl7.org/CodeSystem/data-absent-reason", "http://terminology.hl7.org/CodeSystem/v3-NullFlavor"]) {
    assert.equal(convert(bare([{ system, code: "not-asked", display: "Patient not asked" }], undefined)).version["cascade:noneKnownCode"], undefined, system);
  }
});

test("AllergyIntolerance/code/coding/code: not asked beside a none-known code is none known by that code, and is reported", () => {
  const both = convert(bare([ASKED, { system: SNOMED, code: "409137002" }], undefined), { facts });
  assert.deepEqual(both.version["cascade:noneKnownCode"], ["http://snomed.info/id/409137002"]);
  assert.deepEqual(both.notes["/code/coding/0/code"], { [NOT_ASKED]: "1631000175102" });
});

// FHIR R4, datatypes.html, "Using Text in CodeableConcept": "When none of the coding elements is marked as user
// selected, the text (if present) is the preferred source of meaning."
const NKA = { system: SNOMED, code: "716186003", display: "No known allergy" };
const NAMED_BESIDE = "fhirr4:noneKnownCodingBesideNamed";
const REACTED = [{ manifestation: [{ text: "Anaphylaxis" }] }];
const reacted = (coding, text) => convert(change(saying(coding, text), "reaction", REACTED), { facts });

test("AllergyIntolerance/code/text: words that are not a known way to say none known keep the allergy, its name and its reactions", () => {
  for (const [coding, text, name] of [
    [[NKA], "Penicillin", "Penicillin"],
    [[NKA], "NKA except penicillin", "NKA except penicillin"],
    [[{ ...NKA, display: "Penicillin" }], "Penicillin", "Penicillin"],
    [[NKA, { system: OTHER, code: "PCN", display: "Penicillin" }], undefined, "Penicillin"],
    [[NKA, { system: OTHER, code: "PCN", display: "Penicillin", userSelected: true }], "No known allergies", "Penicillin"],
    [[NKA, { system: OTHER, code: "NKA", display: "No known allergies" }, { system: OTHER, code: "PCN", display: "Penicillin" }], "NKA", "Penicillin"],
    [[NKA, { system: SNOMED, code: "419199007", display: "Penicillin" }], undefined, "Penicillin"],
  ]) {
    const made = reacted(coding, text);
    const label = JSON.stringify([coding, text]);
    assert.equal(made.version["cascade:noneKnownCode"], undefined, label);
    assert.deepEqual(made.version["cascade:allergenName"], [name], label);
    assert.equal(made.version["cascade:reaction"]?.length, 1, label);
    assert.deepEqual(made.notes["/code/coding/0/code"], { [NAMED_BESIDE]: "716186003" }, label);
  }
});

test("AllergyIntolerance/code/text: words that say none known stay none known", () => {
  for (const text of ["NKA", " None ", "No known allergies"]) {
    const made = reacted([NKA, { system: OTHER, code: "1", display: text }], text);
    assert.deepEqual(made.version["cascade:noneKnownCode"], ["http://snomed.info/id/716186003"], text);
    assert.equal(made.version["cascade:allergenName"], undefined, text);
    assert.equal(made.version["cascade:reaction"], undefined, text);
  }
  const own = convert(saying([NKA], "No known allergy"), { facts });
  assert.equal(own.notes["/code/text"], undefined);
});

// SNOMED CT's names of codes that name no one allergy, read with $lookup on tx.fhir.org, 2026-12-31.
test("AllergyIntolerance/code/coding/code: a code that names no one allergy, beside none known, with no reaction, leaves it none known", () => {
  for (const [none, code, display] of [
    ["716186003", "419199007", "Allergy to substance"],
    ["409137002", "416098002", "Allergy to drug"],
    ["429625007", "414285001", "Allergy to food"],
    ["716186003", "105590001", "Substance"],
    ["716186003", "787481004", "No known medications"],
    ["716186003", "373572006", "Clinical finding absent"],
    ["716186003", "160245001", "No current problems or disability"],
  ]) {
    for (const shown of [display, undefined, "No known allergies"]) {
      const made = convert(change(saying([{ system: SNOMED, code: none }, { system: SNOMED, code, display: shown }], "No known allergies"), "reaction", undefined), { facts });
      assert.deepEqual(made.version["cascade:noneKnownCode"], [`http://snomed.info/id/${none}`], `${code} ${shown}`);
      assert.equal(made.version["cascade:allergenCode"], undefined, code);
      assert.equal(made.version["cascade:allergenName"], undefined, code);
      assert.deepEqual(made.notes["/code/coding/1/code"], { [BESIDE_NONE_KNOWN]: code }, code);
    }
  }
});

test("AllergyIntolerance/code/coding/code: an allergy to drugs or to food beside another kind's none known is kept", () => {
  for (const [none, code] of [["716186003", "416098002"], ["409137002", "414285001"]]) {
    const made = convert(saying([{ system: SNOMED, code: none }, { system: SNOMED, code }], undefined), { facts });
    assert.equal(made.version["cascade:noneKnownCode"], undefined, code);
    assert.deepEqual(made.version["cascade:allergenCode"], [`http://snomed.info/id/${code}`], code);
  }
});

test("AllergyIntolerance/code/coding/display: a display of the none-known code that says nothing is reported", () => {
  const made = convert(saying([{ ...NKA, display: "Unknown" }], undefined), { facts });
  assert.deepEqual(made.version["cascade:noneKnownCode"], ["http://snomed.info/id/716186003"]);
  assert.deepEqual(made.notes["/code/coding/0/display"], { "fhirr4:allergyTextBesideNoneKnown": "Unknown" });
});

test("AllergyIntolerance/code/text: the text of patient not asked, with a coding that has no display, is no allergen name", () => {
  for (const text of ["Patient not asked", "patient not asked", " Patient not asked (contextual qualifier) "]) {
    const asked = convert(saying([{ system: SNOMED, code: "1631000175102" }], text), { facts });
    assert.equal(asked.version["cascade:allergenName"], undefined, text);
    assert.deepEqual(asked.notes["/code/coding/0/code"], { [NOT_ASKED]: "1631000175102" }, text);
    assert.equal(asked.notes["/code/text"], undefined, text);
  }
});

test("AllergyIntolerance/code/text: a text that is only SNOMED CT's term for the none-known code, with no display, is no text beside none known", () => {
  for (const [code, text] of [["716186003", "No known allergy"], ["409137002", "No known drug allergy"], ["429625007", "No known food allergy"], ["428607008", "No known environmental allergy"], ["1003774007", "No known Hevea brasiliensis latex allergy"], ["716186003", "No known allergy (situation)"], ["716220001", "No past history of animal allergy"], ["428197003", "No known insect allergy (situation)"], ["160244002", "NKA - No known allergies"]]) {
    const none = convert(saying([{ system: SNOMED, code }], text), { facts });
    assert.deepEqual(none.version["cascade:noneKnownCode"], [`http://snomed.info/id/${code}`], code);
    assert.equal(none.notes["/code/text"], undefined, `${code} ${text}`);
  }
});

test("AllergyIntolerance/code/text: another none-known code's term beside this code is still a text beside none known, and a text naming a substance beside the not-asked code is its name", () => {
  const drug = convert(saying([{ system: SNOMED, code: "716186003" }], "No known drug allergy"), { facts });
  assert.deepEqual(drug.notes["/code/text"], { "fhirr4:allergyTextBesideNoneKnown": "No known drug allergy" });
  assert.deepEqual(drug.version["cascade:noneKnownCode"], ["http://snomed.info/id/409137002"]);
  assert.deepEqual(drug.notes["/code/coding/0/code"], { "fhirr4:noneKnownCodeOfAnotherKind": "716186003" });
  const named = convert(saying([{ system: SNOMED, code: "1631000175102" }], "Penicillin"), { facts });
  assert.deepEqual(named.version["cascade:allergenName"], ["Penicillin"]);
});

test("AllergyIntolerance/code/coding/code: patient not asked is set aside and the text and other codings are read without it", () => {
  const both = convert(saying([{ system: SNOMED, code: "1631000175102" }, { system: SNOMED, code: "387494007" }], "Codeine"), { facts });
  assert.deepEqual(both.version["cascade:allergenCode"], ["http://snomed.info/id/387494007"]);
  assert.deepEqual(both.version["cascade:allergenName"], ["Codeine"]);
  assert.deepEqual(both.notes["/code/coding/0/code"], { [NOT_ASKED]: "1631000175102" });
});

test("AllergyIntolerance/code/coding/system: a code of a system with no IRI form is an allergenCodeInOtherSystem, typed by its system", () => {
  const pharmacy = { system: "https://pharmacy.example.org/allergens", code: "0054-0156" };
  const other = convert(change(source, "code.coding", [pharmacy, { system: OTHER, code: "PEN-G" }, { system: SNOMED, code: "387494007" }]), { facts });
  assert.deepEqual(other.version["cascade:allergenCode"], ["http://snomed.info/id/387494007"]);
  assert.deepEqual(other.version["cascade:allergenCodeInOtherSystem"], [`PEN-G^^${OTHER}`, `0054-0156^^${pharmacy.system}`].sort());
  assert.deepEqual(reportedOf(other), {});
});

test("AllergyIntolerance/code/coding: a coding with no system is not carried, and is reported at its code", () => {
  const other = convert(change(source, "code.coding", [{ code: "7980" }]), { facts });
  assert.equal(other.version["cascade:allergenCode"], undefined);
  assert.equal(other.version["cascade:allergenCodeInOtherSystem"], undefined);
  assert.deepEqual(other.notes["/code/coding/0/code"], { [NO_CODING]: "7980" });
});

test("AllergyIntolerance/code/coding/display is allergenName when there is no code/text: the first display", () => {
  const displayed = change(source, "code.coding", [
    { system: RXNORM, code: "2670", display: "First display" },
    { system: SNOMED, code: "387494007", display: "Second display" },
  ]);
  const untexted = change(displayed, "code.text", undefined);
  assert.deepEqual(convert(untexted).version["cascade:allergenName"], ["First display"]);
  const firstWithout = change(untexted, "code.coding[0].display", undefined);
  assert.deepEqual(convert(firstWithout).version["cascade:allergenName"], ["Second display"]);
});

test("AllergyIntolerance/code/text is allergenName", () => {
  assert.deepEqual(version["cascade:allergenName"], [source.code.text]);
});

test("AllergyIntolerance/patient/reference links the allergy to that patient's record", () => {
  const patient = convert({ resourceType: "Patient", id: source.patient.reference.split("/")[1] }, { facts });
  assert.deepEqual(version["cascade:patient"], [patient.record.id]);
});

test("AllergyIntolerance/patient/reference to a Group, in a Bundle entry: no link, reported at the entry", () => {
  const toGroup = change(source, "patient.reference", "Group/g1");
  const bundle = { resourceType: "Bundle", type: "collection", entry: [{ resource: toGroup }] };
  const group = convert(bundle, { at: "/entry/0", facts });
  assert.equal(group.version["cascade:patient"], undefined);
  assert.deepEqual(group.notes["/resource/patient/reference"], { "fhirr4:referenceNotToAPatient": "Group/g1" });
});

test("AllergyIntolerance/onsetDateTime is onsetDate", () => {
  assert.deepEqual(version["cascade:onsetDate"], [`${source.onsetDateTime}^^xsd:date`]);
});

test("AllergyIntolerance/onsetDateTime written to the minute keeps what was written on its padded node", () => {
  const minute = convert(change(source, "onsetDateTime", "2019-03-14T09:30Z"));
  const padded = minute.node(minute.version["cascade:paddedDateTime"]);
  assert.deepEqual(padded["cascade:paddedDateTimeProperty"], ["cascade:onsetDate"]);
  assert.deepEqual(padded["cascade:timeAsWritten"], ["2019-03-14T09:30Z"]);
});

test("AllergyIntolerance/_onsetDateTime/extension: a data-absent-reason says why there is no onsetDate", () => {
  const reason = { url: "http://hl7.org/fhir/StructureDefinition/data-absent-reason", valueCode: "unknown" };
  const withoutOnset = change(source, "onsetDateTime", undefined);
  const unknown = convert(change(withoutOnset, "_onsetDateTime", { extension: [reason] }));
  const code = "https://ns.cascadeprotocol.org/codes/data-absent-reason/unknown";
  assert.deepEqual(unknown.absent, { "cascade:onsetDate": code });
});

const UNKNOWN_REASON = { url: "http://hl7.org/fhir/StructureDefinition/data-absent-reason", valueCode: "unknown" };
const UNKNOWN_CODE = "https://ns.cascadeprotocol.org/codes/data-absent-reason/unknown";

test("AllergyIntolerance/recordedDate is recordedDate, typed by how precisely it was written", () => {
  const recorded = convert(change(source, "recordedDate", "2021-03"), { facts });
  assert.deepEqual(recorded.version["cascade:recordedDate"], ["2021-03^^xsd:gYearMonth"]);
  assert.equal(recorded.notes["/recordedDate"], undefined);
  const minute = convert(change(source, "recordedDate", "2021-03-14T09:30Z"));
  assert.deepEqual(minute.version["cascade:recordedDate"], ["2021-03-14T09:30:00Z^^xsd:dateTime"]);
  const padded = minute.node(minute.version["cascade:paddedDateTime"]);
  assert.deepEqual(padded["cascade:paddedDateTimeProperty"], ["cascade:recordedDate"]);
});

test("AllergyIntolerance/_recordedDate/extension: a data-absent-reason says why there is no recordedDate", () => {
  const unrecorded = change(change(source, "recordedDate", undefined), "_recordedDate", { extension: [UNKNOWN_REASON] });
  assert.deepEqual(convert(unrecorded).absent, { "cascade:recordedDate": UNKNOWN_CODE });
});

test("AllergyIntolerance/recordedDate that is no date is not carried, and is reported", () => {
  const impossible = convert(change(source, "recordedDate", "2021-02-30"), { facts });
  assert.equal(impossible.version["cascade:recordedDate"], undefined);
  assert.deepEqual(impossible.notes["/recordedDate"], { "fhirr4:dateNotCarried": "2021-02-30" });
});

test("AllergyIntolerance/lastOccurrence is lastReactionDate, typed by how precisely it was written", () => {
  const last = convert(change(source, "lastOccurrence", "2025-07-04"), { facts });
  assert.deepEqual(last.version["cascade:lastReactionDate"], ["2025-07-04^^xsd:date"]);
  assert.equal(last.notes["/lastOccurrence"], undefined);
  const minute = convert(change(source, "lastOccurrence", "2025-07-04T09:30-05:00"));
  assert.deepEqual(minute.version["cascade:lastReactionDate"], ["2025-07-04T09:30:00-05:00^^xsd:dateTime"]);
  const padded = minute.node(minute.version["cascade:paddedDateTime"]);
  assert.deepEqual(padded["cascade:paddedDateTimeProperty"], ["cascade:lastReactionDate"]);
});

test("AllergyIntolerance/_lastOccurrence/extension: a data-absent-reason says why there is no lastReactionDate", () => {
  const unknown = convert(change(source, "_lastOccurrence", { extension: [UNKNOWN_REASON] }));
  assert.deepEqual(unknown.absent, { "cascade:lastReactionDate": UNKNOWN_CODE });
});

test("AllergyIntolerance/lastOccurrence that is no date is not carried, and is reported", () => {
  const impossible = convert(change(source, "lastOccurrence", "2025-13-01"), { facts });
  assert.equal(impossible.version["cascade:lastReactionDate"], undefined);
  assert.deepEqual(impossible.notes["/lastOccurrence"], { "fhirr4:dateNotCarried": "2025-13-01" });
});

test("AllergyIntolerance/note/text is addedNoteText of the version, and no reaction's note is", () => {
  assert.deepEqual(version["cascade:addedNoteText"], ["Avoid codeine."]);
});

test("AllergyIntolerance/reaction/note/text is addedNoteText of the reaction it is on, and a blank one is not carried", () => {
  const made = convert(source, { facts });
  const notes = Object.fromEntries(reactionsOf(made).map((node) => [node["cascade:reactionManifestationText"].join(), node["cascade:addedNoteText"]]));
  assert.deepEqual(notes, {
    "Dizziness,Nausea": ["Within an hour of each dose."],
    Rash: ["After the second course."],
    Itching: undefined,
  });
  const blank = convert(change(source, "reaction[0].note[0].text", "  "), { facts });
  assert.deepEqual(sorted(reactionsOf(blank).map((node) => node["cascade:addedNoteText"])), sorted([undefined, undefined, ["After the second course."]]));
});

test("AllergyIntolerance/reaction/manifestation/text is reactionManifestationText of its own reaction, never of the version", () => {
  assert.equal(version["cascade:reactionManifestationText"], undefined);
  assert.deepEqual(reactionSaying(convert(source, { facts })), [
    [["Dizziness", "Nausea"], undefined],
    [["Itching"], ["mild"]],
    [["Rash"], ["moderate"]],
  ]);
});

test("AllergyIntolerance/reaction/manifestation/text that is blank is not carried", () => {
  const blank = convert(change(source, "reaction", [{ manifestation: [{ text: " " }, { text: "Rash" }] }]), { facts });
  assert.deepEqual(reactionSaying(blank), [[["Rash"], undefined]]);
});

test("AllergyIntolerance/reaction/manifestation/coding/code is a reactionManifestationCode of its own reaction", () => {
  assert.equal(version["cascade:reactionManifestationCode"], undefined);
  const codes = reactionsOf(convert(source, { facts })).map((node) => node["cascade:reactionManifestationCode"]);
  assert.deepEqual(codes, [["http://snomed.info/id/422587007"], undefined, ["http://snomed.info/id/271807003"]]);
});

test("AllergyIntolerance/reaction/manifestation/coding/system: a code of a system with no IRI form is a reactionManifestationCodeInOtherSystem, typed by it", () => {
  const icd = { system: OTHER, code: "R11.0" };
  const other = convert(change(source, "reaction", [{ manifestation: [{ coding: [icd, { system: SNOMED, code: "422587007" }] }] }]), { facts });
  const [node] = reactionsOf(other);
  assert.deepEqual(node["cascade:reactionManifestationCodeInOtherSystem"], [`R11.0^^${OTHER}`]);
  assert.deepEqual(node["cascade:reactionManifestationCode"], ["http://snomed.info/id/422587007"]);
  assert.deepEqual(reportedOf(other), {});
});

test("An AllergyIntolerance's code or manifestation coding with no code is not carried, and is reported at its system", () => {
  const codeless = change(change(source, "code.coding", [{ system: RXNORM }]), "reaction", [{ manifestation: [{ coding: [{ system: SNOMED }] }] }]);
  const reported = convert(codeless, { facts });
  assert.equal(reported.version["cascade:allergenCode"], undefined);
  assert.equal(reported.version["cascade:reaction"], undefined);
  assert.deepEqual(reported.notes["/code/coding/0/system"], { [NO_CODING]: RXNORM });
  assert.deepEqual(reported.notes["/reaction/0/manifestation/0/coding/0/system"], { [NO_CODING]: SNOMED });
});

test("AllergyIntolerance/reaction/severity is reactionSeverity of its own reaction: two reactions of different severity are two nodes, and nothing is reported", () => {
  const two = convert(
    change(source, "reaction", [
      { manifestation: [{ text: "Hives" }], severity: "mild" },
      { manifestation: [{ text: "Wheezing" }], severity: "severe" },
    ]),
    { facts },
  );
  assert.deepEqual(reactionSaying(two), [[["Hives"], ["mild"]], [["Wheezing"], ["severe"]]]);
  assert.equal(two.version["cascade:allergySeverity"], undefined);
  assert.deepEqual(reportedOf(two), {});
});

test("AllergyIntolerance/reaction/severity: each of the three words is carried as written", () => {
  const all = convert(change(source, "reaction", ["mild", "moderate", "severe"].map((severity) => ({ manifestation: [{ text: severity }], severity }))), { facts });
  assert.deepEqual(reactionSaying(all), [[["mild"], ["mild"]], [["moderate"], ["moderate"]], [["severe"], ["severe"]]]);
});

test("AllergyIntolerance/reaction/severity: a word that is not mild, moderate or severe is not carried, holds nothing back from the others, and is reported", () => {
  for (const word of ["life-threatening", "Severe", "fatal"]) {
    const held = convert(change(source, "reaction", [{ manifestation: [{ text: "Rash" }], severity: word }, { manifestation: [{ text: "Hives" }], severity: "mild" }]), { facts });
    assert.deepEqual(reactionSaying(held), [[["Hives"], ["mild"]], [["Rash"], undefined]], word);
    assert.deepEqual(held.notes["/reaction/0/severity"], { [SEVERITY_OUTSIDE]: word }, word);
  }
});

test("AllergyIntolerance/reaction/onset is onsetDate of its own reaction, typed by how precisely it was written", () => {
  const dated = convert(change(source, "reaction", [{ manifestation: [{ text: "Rash" }], onset: "2015-06" }]), { facts });
  assert.deepEqual(reactionsOf(dated)[0]["cascade:onsetDate"], ["2015-06^^xsd:gYearMonth"]);
  assert.deepEqual(dated.version["cascade:onsetDate"], [`${source.onsetDateTime}^^xsd:date`]);
  assert.deepEqual(reportedOf(dated), {});
});

test("AllergyIntolerance/reaction/onset alone carries a reaction, and one written to the minute keeps what was written on its padded node", () => {
  const minute = convert(change(source, "reaction", [{ onset: "2015-06-01T09:30Z" }]), { facts });
  const [node] = reactionsOf(minute);
  assert.deepEqual(node["cascade:onsetDate"], ["2015-06-01T09:30:00Z^^xsd:dateTime"]);
  const padded = minute.node(node["cascade:paddedDateTime"]);
  assert.deepEqual(padded["cascade:paddedDateTimeProperty"], ["cascade:onsetDate"]);
  assert.deepEqual(padded["cascade:timeAsWritten"], ["2015-06-01T09:30Z"]);
});

test("AllergyIntolerance/reaction/onset that is no date is not carried, and is reported", () => {
  const impossible = convert(change(source, "reaction", [{ manifestation: [{ text: "Rash" }], onset: "2015-02-30" }]), { facts });
  assert.equal(reactionsOf(impossible)[0]["cascade:onsetDate"], undefined);
  assert.deepEqual(impossible.notes["/reaction/0/onset"], { "fhirr4:dateNotCarried": "2015-02-30" });
});

test("AllergyIntolerance/reaction/description is reactionDescription of its own reaction, and alone it carries a reaction", () => {
  const described = convert(change(source, "reaction", [{ description: "Itching of the arms the next morning" }, { description: "  " }]), { facts });
  const nodes = reactionsOf(described);
  assert.deepEqual(nodes.map((node) => node["cascade:reactionDescription"]), [["Itching of the arms the next morning"]]);
  assert.equal(described.version["cascade:reactionDescription"], undefined);
});

test("AllergyIntolerance/reaction: two reactions that say the same in every value are one node, and nothing is reported", () => {
  const rash = { manifestation: [{ text: "Rash", coding: [{ system: SNOMED, code: "271807003" }] }], severity: "mild", onset: "2015-06-01", description: "Itchy", note: [{ text: "Settled." }] };
  const twice = convert(change(source, "reaction", [rash, structuredClone(rash)]), { facts });
  assert.equal(twice.version["cascade:reaction"].length, 1);
  assert.deepEqual(reportedOf(twice), {});
  const differing = convert(change(source, "reaction", [rash, { ...rash, severity: "severe" }]), { facts });
  assert.deepEqual(reactionsOf(differing).map((node) => node["cascade:reactionSeverity"]), [["mild"], ["severe"]]);
  assert.deepEqual(reportedOf(differing), {});
});

test("AllergyIntolerance/reaction: the order of the reactions in the source is not in the graph, and a reaction of its substance alone is a node", () => {
  const reversed = convert(change(source, "reaction", [...source.reaction].reverse()), { facts });
  assert.deepEqual(reversed.version, version);
  const bare = convert(change(source, "reaction", [{ substance: { text: "Bicillin" } }]), { facts });
  assert.equal(bare.version["cascade:reaction"].length, 1);
  assert.deepEqual(reportedOf(bare), {});
});

test("AllergyIntolerance/reaction/manifestation/coding/system that is no absolute URI is not carried, and is reported at its system and its code", () => {
  const made = convert(change(source, "reaction", [{ manifestation: [{ coding: [{ system: "snomed", code: "422587007" }] }] }]), { facts });
  assert.equal(made.version["cascade:reaction"], undefined);
  assert.deepEqual(made.notes["/reaction/0/manifestation/0/coding/0/system"], { [NO_CODING]: "snomed" });
  assert.deepEqual(made.notes["/reaction/0/manifestation/0/coding/0/code"], { [NO_CODING]: "422587007" });
});

test("AllergyIntolerance/reaction: a reaction states no rdf:type, and the version links each with cascade:reaction", () => {
  const made = convert(source, { facts });
  assert.equal(made.version["cascade:reaction"].length, 3);
  for (const node of reactionsOf(made)) assert.equal(node["rdf:type"], undefined);
});

// The other form of a negated allergy: the substanceExposureRisk extension, which stands in place of the code.
const EXPOSURE = "http://hl7.org/fhir/StructureDefinition/allergyintolerance-substanceExposureRisk";
const RISKS = "http://terminology.hl7.org/CodeSystem/allerg-intol-substance-exp-risk";
const RISK_REPORTED = "fhirr4:allergyExposureRiskNotCarried";
const LATEX = { coding: [{ system: SNOMED, code: "111088007", display: "Latex" }] };
const exposure = (risk, substance = LATEX, system = RISKS) => ({
  url: EXPOSURE,
  extension: [
    { url: "substance", valueCodeableConcept: substance },
    { url: "exposureRisk", valueCodeableConcept: { coding: [{ system, code: risk }] } },
  ],
});
const codeless = change(change(source, "code", undefined), "reaction", undefined);
const exposed = (...extensions) => convert(change(codeless, "extension", extensions), { facts });
const allergenOf = (made) => [made.version["cascade:allergenName"], made.version["cascade:allergenCode"], made.version["cascade:statedAbsent"]];

test("AllergyIntolerance/extension substanceExposureRisk at no-known-reaction-risk: the substance is the allergen, stated absent", () => {
  const made = exposed(exposure("no-known-reaction-risk"));
  assert.deepEqual(allergenOf(made), [["Latex"], ["http://snomed.info/id/111088007"], ["true^^xsd:boolean"]]);
  assert.equal(made.notes["/extension/0"], undefined);
  assert.equal(notCarried(change(codeless, "extension", [exposure("no-known-reaction-risk")]))[EXPOSURE], undefined);
});

test("AllergyIntolerance/extension substanceExposureRisk at any other risk is reported, and nothing is read from it", () => {
  for (const [risk, system] of [["known-reaction-risk", RISKS], ["no-known-reaction-risk", OTHER]]) {
    const made = exposed(exposure(risk, LATEX, system));
    assert.deepEqual(allergenOf(made), [undefined, undefined, undefined], risk);
    assert.deepEqual(made.notes["/extension/0"], { [RISK_REPORTED]: risk });
  }
});

test("AllergyIntolerance/extension substanceExposureRisk with no substance says nothing is absent, and is reported", () => {
  const bare = { url: EXPOSURE, extension: exposure("no-known-reaction-risk").extension.filter((part) => part.url !== "substance") };
  const made = exposed(bare);
  assert.deepEqual(allergenOf(made), [undefined, undefined, undefined]);
  assert.deepEqual(made.notes["/extension/0"], { [RISK_REPORTED]: "no-known-reaction-risk" });
});

const substanceUnnamed = (substance) => {
  const made = exposed(exposure("no-known-reaction-risk", substance));
  assert.deepEqual(allergenOf(made), [undefined, undefined, undefined], JSON.stringify(substance));
  assert.deepEqual(made.notes["/extension/0"], { [RISK_REPORTED]: "no-known-reaction-risk" }, JSON.stringify(substance));
};

test("AllergyIntolerance/extension substanceExposureRisk whose substance is empty, or a blank text, says nothing is absent, and is reported", () => {
  for (const substance of [{}, { text: " " }]) substanceUnnamed(substance);
});

test("AllergyIntolerance/extension substanceExposureRisk whose substance is patient not asked says nothing is absent, and is reported", () => {
  substanceUnnamed({ coding: [{ system: SNOMED, code: "1631000175102" }] });
  substanceUnnamed({ coding: [{ system: SNOMED, code: "1631000175102", display: "Patient not asked" }], text: "Patient not asked" });
});

test("AllergyIntolerance/extension substanceExposureRisk whose substance is a data-absent-reason says nothing is absent, and is reported", () => {
  const unknown = { system: "http://terminology.hl7.org/CodeSystem/data-absent-reason", code: "unknown", display: "Unknown" };
  substanceUnnamed({ coding: [unknown] });
  substanceUnnamed({ coding: [unknown], text: "Unknown" });
});

test("AllergyIntolerance/extension substanceExposureRisk whose substance is a code with no system says nothing is absent, and is reported", () => {
  substanceUnnamed({ coding: [{ code: "111088007" }] });
});

test("AllergyIntolerance/extension substanceExposureRisk whose substance is only a text names the allergen, stated absent", () => {
  const made = exposed(exposure("no-known-reaction-risk", { text: "Peanut" }));
  assert.deepEqual(allergenOf(made), [["Peanut"], undefined, ["true^^xsd:boolean"]]);
});

test("AllergyIntolerance/extension substanceExposureRisk beside a code, which it replaces: the code is read, the extension reported", () => {
  const made = convert(change(source, "extension", [exposure("no-known-reaction-risk")]), { facts });
  assert.equal(made.version["cascade:statedAbsent"], undefined);
  assert.deepEqual(made.version["cascade:allergenName"], version["cascade:allergenName"]);
  assert.deepEqual(made.notes["/extension/0"], { [RISK_REPORTED]: "no-known-reaction-risk" });
});

test("AllergyIntolerance/extension substanceExposureRisk twice, of which FHIR allows one: the first absent one is read, the other reported", () => {
  const penicillin = { text: "Penicillin" };
  const made = exposed(exposure("no-known-reaction-risk"), exposure("no-known-reaction-risk", penicillin));
  assert.deepEqual(made.version["cascade:allergenName"], ["Latex"]);
  assert.deepEqual(made.notes["/extension/1"], { [RISK_REPORTED]: "no-known-reaction-risk" });
});

test("AllergyIntolerance/reaction of an allergy stated absent is not written, and is reported", () => {
  const made = convert(change(change(source, "code", undefined), "extension", [exposure("no-known-reaction-risk")]), { facts });
  assert.equal(made.version["cascade:reaction"], undefined);
  assert.deepEqual(made.notes["/reaction"], { "fhirr4:allergyReactionBesideNoneKnown": undefined });
});

// Beyond the fields: what the vocabulary has no term for, reported at the place that holds it.

test("AllergyIntolerance/reaction/note/authorString and AllergyIntolerance/reaction/note/time are not carried", () => {
  const timed = { ...source.reaction[0].note[0], time: "2015-06-02T10:00:00Z" };
  const second = { text: "Rechecked at the visit." };
  const signed = convert(change(source, "reaction[0].note", [timed, { ...second, authorString: "Dr Rao" }]), { facts });
  const unsigned = convert(change(source, "reaction[0].note", [source.reaction[0].note[0], second]), { facts });
  assert.deepEqual(signed.version, unsigned.version);
});

test("An AllergyIntolerance with no id is named by what it holds: same content, same record; other, another", () => {
  const unnamed = change(source, "id", undefined);
  assert.equal(convert(unnamed).record.id, convert(unnamed).record.id);
  assert.notEqual(convert(change(unnamed, "criticality", "high")).record.id, convert(unnamed).record.id);
});

test("An AllergyIntolerance with no id is named from its document as written: the same in other bytes, another", () => {
  const unnamed = change(source, "id", undefined);
  assert.notEqual(convert(JSON.stringify(unnamed, null, 2)).record.id, convert(unnamed).record.id);
});

test("AllergyIntolerance/onsetDateTime that is no date is not carried, and is reported", () => {
  const impossible = convert(change(source, "onsetDateTime", "2024-06-31"));
  assert.equal(impossible.version["cascade:onsetDate"], undefined);
  assert.deepEqual(impossible.notes["/onsetDateTime"], { "fhirr4:dateNotCarried": "2024-06-31" });
});

const ABSENT = "fhirr4:absentReasonNotCarried";
const ABSENCE = [
  ["http://terminology.hl7.org/CodeSystem/data-absent-reason", "unknown"],
  ["http://terminology.hl7.org/CodeSystem/v3-NullFlavor", "UNK"],
];

test("AllergyIntolerance/code/coding: a coding that says why a value is absent is no allergen code, and is reported", () => {
  for (const [system, code] of ABSENCE) {
    const absent = convert(saying([{ system, code }], undefined), { facts });
    assert.equal(absent.version["cascade:allergenCode"], undefined, system);
    assert.equal(absent.version["cascade:allergenCodeInOtherSystem"], undefined, system);
    assert.deepEqual(absent.notes["/code/coding/0/code"], { [ABSENT]: code }, system);
  }
});

test("AllergyIntolerance/reaction/manifestation/coding: a coding that says why a value is absent is no manifestation code, and is reported", () => {
  for (const [system, code] of ABSENCE) {
    const absent = convert(change(source, "reaction", [{ manifestation: [{ coding: [{ system, code }] }] }]), { facts });
    const [node] = reactionsOf(absent);
    assert.equal(node?.["cascade:reactionManifestationCode"], undefined, system);
    assert.equal(node?.["cascade:reactionManifestationCodeInOtherSystem"], undefined, system);
    assert.deepEqual(absent.notes["/reaction/0/manifestation/0/coding/0/code"], { [ABSENT]: code }, system);
  }
});

test("AllergyIntolerance/reaction/manifestation/coding/display is reactionManifestationText where the manifestation has no text, else it is not carried", () => {
  const coding = [{ system: OTHER, code: "9", display: "Hives" }];
  const bare = convert(change(source, "reaction", [{ manifestation: [{ coding }] }]), { facts });
  assert.deepEqual(reactionSaying(bare), [[["Hives"], undefined]]);
  const blank = convert(change(source, "reaction", [{ manifestation: [{ text: " ", coding }] }]), { facts });
  assert.deepEqual(reactionSaying(blank), [[["Hives"], undefined]]);
  const texted = convert(change(source, "reaction", [{ manifestation: [{ text: "Welts", coding }] }]), { facts });
  assert.deepEqual(reactionSaying(texted), [[["Welts"], undefined]]);
});

test("AllergyIntolerance/reaction/manifestation/coding/display of a coding that says why a value is absent is no manifestation text, and is refused with the coding", () => {
  for (const [system, code] of ABSENCE) {
    const coding = [{ system, code, display: "Unknown" }];
    const bare = convert(change(source, "reaction", [{ manifestation: [{ coding }] }]), { facts });
    assert.deepEqual(reactionSaying(bare), [], system);
    assert.deepEqual(bare.notes["/reaction/0/manifestation/0/coding/0/code"], { [ABSENT]: code }, system);
    const second = [...coding, { system: OTHER, code: "9", display: "Hives" }];
    const beside = convert(change(source, "reaction", [{ manifestation: [{ coding: second }] }]), { facts });
    assert.deepEqual(reactionSaying(beside), [[["Hives"], undefined]], system);
  }
});

test("AllergyIntolerance/reaction: an allergy that says none is known has no reaction, and its reactions are reported together", () => {
  const none = convert(change(saying([{ system: SNOMED, code: "716186003" }], undefined), "reaction", [{ manifestation: [{ text: "Rash" }] }, { manifestation: [{ text: "Itching" }] }]), { facts });
  assert.deepEqual(none.version["cascade:noneKnownCode"], ["http://snomed.info/id/716186003"]);
  assert.equal(none.version["cascade:reaction"], undefined);
  assert.deepEqual(none.notes["/reaction"], { "fhirr4:allergyReactionBesideNoneKnown": undefined });
});

const UNREAD = "fhirr4:elementNotRead";
const UCUM = "http://unitsofmeasure.org";
const years = (value) => ({ value, unit: "a", system: UCUM, code: "a" });
const ABATEMENT = "http://hl7.org/fhir/StructureDefinition/allergyintolerance-abatement";
const NO_REASON_GIVEN = { url: "http://hl7.org/fhir/StructureDefinition/data-absent-reason", valueCode: "unknown" };
const oneReaction = (members) => change(source, "reaction", [{ manifestation: [{ text: "Rash" }], ...members }]);
const reactionOf = (document) => reactionsOf(convert(document, { facts }))[0];

test("AllergyIntolerance/identifier is a dcterms:identifier typed by its system; with none it is reported", () => {
  const made = convert(change(source, "identifier", [{ system: "urn:example", value: "A-1" }, { value: "A-2" }]), { facts });
  assert.deepEqual(made.version["dcterms:identifier"], ["A-1^^urn:example"]);
  assert.deepEqual(made.notes["/identifier/1"], { "fhirr4:businessIdentifierNotCarried": "A-2" });
});

test("AllergyIntolerance/reaction/substance is the node's reactionSubstanceText and reactionSubstanceCode", () => {
  const substance = { coding: [{ system: RXNORM, code: "2670", display: "Codeine" }] };
  const node = reactionOf(oneReaction({ substance }));
  assert.deepEqual(node["cascade:reactionSubstanceText"], ["Codeine"]);
  assert.deepEqual(node["cascade:reactionSubstanceCode"], ["https://ns.cascadeprotocol.org/codes/rxnorm/2670"]);
});

test("AllergyIntolerance/reaction/exposureRoute is the node's reactionExposureRouteText and code", () => {
  const exposureRoute = { text: "By mouth", coding: [{ system: SNOMED, code: "26643006" }] };
  const node = reactionOf(oneReaction({ exposureRoute }));
  assert.deepEqual(node["cascade:reactionExposureRouteText"], ["By mouth"]);
  assert.deepEqual(node["cascade:reactionExposureRouteCode"], ["http://snomed.info/id/26643006"]);
});

test("AllergyIntolerance/reaction/substance: two reactions that differ only in it stay two", () => {
  const reaction = (text) => ({ manifestation: [{ text: "Rash" }], substance: { text } });
  const made = convert(change(source, "reaction", [reaction("One"), reaction("Two")]), { facts });
  assert.equal(made.version["cascade:reaction"].length, 2);
});

test("AllergyIntolerance/reaction/_onset absent for a reason is why the node's onsetDate is absent", () => {
  const node = reactionOf(oneReaction({ _onset: { extension: [NO_REASON_GIVEN] } }));
  const absence = convert(oneReaction({ _onset: { extension: [NO_REASON_GIVEN] } }), { facts }).node(node["cascade:valueAbsentForReason"]);
  assert.deepEqual(absence["cascade:absentValueProperty"], ["cascade:onsetDate"]);
  assert.deepEqual(absence["cascade:absentReasonCode"], ["https://ns.cascadeprotocol.org/codes/data-absent-reason/unknown"]);
});

test("AllergyIntolerance/reaction of a wrong JSON type, or empty, is reported and writes no node", () => {
  for (const wrong of ["rash", [], {}, ["rash"], [{}], [{ substance: {} }], [{ substance: "Codeine" }]]) {
    const made = convert(change(source, "reaction", wrong), { facts });
    assert.equal(made.version["cascade:reaction"], undefined, JSON.stringify(wrong));
    assert.ok(Object.keys(made.notes).some((place) => place.startsWith("/reaction")), JSON.stringify(wrong));
  }
  for (const name of ["substance", "exposureRoute", "_onset"]) {
    const made = convert(oneReaction({ [name]: "x" }), { facts });
    assert.ok(`/reaction/0/${name}` in made.notes, name);
  }
});

test("AllergyIntolerance/reaction/manifestation: a coding that says why a value is absent is reported, and its display is no text", () => {
  const coding = [{ system: "http://terminology.hl7.org/CodeSystem/data-absent-reason", code: "unknown", display: "Unknown" }];
  const made = convert(change(source, "reaction", [{ manifestation: [{ coding }], severity: "mild" }]), { facts });
  assert.equal(reactionsOf(made)[0]["cascade:reactionManifestationText"], undefined);
  assert.deepEqual(made.notes["/reaction/0/manifestation/0/coding/0/code"], { "fhirr4:absentReasonNotCarried": "unknown" });
});

const abated = (value) => change(source, "extension", [{ url: ABATEMENT, ...value }]);

test("AllergyIntolerance/extension abatement valueDateTime is abatementDate", () => {
  const made = convert(abated({ valueDateTime: "2024-05" }), { facts });
  assert.deepEqual(made.version["cascade:abatementDate"], ["2024-05^^xsd:gYearMonth"]);
});

test("AllergyIntolerance/extension abatement as an age, a range, a period or words is the term of its form", () => {
  const made = (value) => convert(abated(value), { facts });
  assert.deepEqual(made({ valueAge: years(30) }).node(made({ valueAge: years(30) }).version["cascade:ageAtAbatement"])["cascade:decimalValue"], ["30^^xsd:decimal"]);
  const range = made({ valueRange: { low: years(30), high: years(31) } });
  assert.ok(range.version["cascade:ageAtAbatementRangeLow"] && range.version["cascade:ageAtAbatementRangeHigh"]);
  assert.deepEqual(made({ valuePeriod: { start: "2020", end: "2021" } }).version["cascade:abatementPeriodEnd"], ["2021^^xsd:gYear"]);
  assert.deepEqual(made({ valueString: "as a child" }).version["cascade:abatementText"], ["as a child"]);
});

test("AllergyIntolerance/extension abatement with no value of its forms, or a second one, is reported", () => {
  for (const value of [{}, { valueDateTime: 2020 }, { valueString: " " }, { valueAge: {} }]) {
    const made = convert(abated(value), { facts });
    assert.ok(Object.keys(made.notes).some((place) => place.startsWith("/extension/0")), JSON.stringify(value));
  }
  const twice = [{ url: ABATEMENT, valueString: "once" }, { url: ABATEMENT, valueString: "twice" }];
  const made = convert(change(source, "extension", twice), { facts });
  assert.deepEqual(made.version["cascade:abatementText"], ["once"]);
  assert.ok("/extension/1" in made.notes);
});

const unset = change(source, "onsetDateTime", undefined);

test("AllergyIntolerance/onsetAge is ageAtOnset, onsetPeriod its start and end, onsetString onsetText", () => {
  const made = (name, value) => convert(change(unset, name, value), { facts });
  const age = made("onsetAge", years(9));
  assert.deepEqual(age.node(age.version["cascade:ageAtOnset"])["cascade:decimalValue"], ["9^^xsd:decimal"]);
  assert.ok(made("onsetRange", { low: years(9) }).version["cascade:ageAtOnsetRangeLow"]);
  assert.deepEqual(made("onsetPeriod", { start: "2019-02-03" }).version["cascade:onsetPeriodStart"], ["2019-02-03^^xsd:date"]);
  assert.deepEqual(made("onsetString", "as a child").version["cascade:onsetText"], ["as a child"]);
});

test("AllergyIntolerance/code that is no object, or whose text is no string, is reported", () => {
  const wrong = convert(change(source, "code", "Codeine"), { facts });
  assert.equal(wrong.version["cascade:allergenName"], undefined);
  assert.ok("/code" in wrong.notes);
  const numbered = convert(change(source, "code.text", 7), { facts });
  assert.ok("/code/text" in numbered.notes);
  assert.deepEqual(numbered.version["cascade:allergenName"], [source.code.coding[0].display]);
});

test("AllergyIntolerance/note/text of a wrong JSON type is reported", () => {
  const made = convert(change(source, "note", [{ text: 7 }]), { facts });
  assert.equal(made.version["cascade:addedNoteText"], undefined);
  assert.ok("/note/0/text" in made.notes);
});

test("AllergyIntolerance/code/text that is blank is reported, and the first display is the allergen's name", () => {
  for (const text of ["", " ", 7]) {
    const made = convert(change(source, "code", { text, coding: [{ system: SNOMED, code: "1", display: "Penicillin" }] }), { facts });
    assert.deepEqual(made.version["cascade:allergenName"], ["Penicillin"], JSON.stringify(text));
    assert.ok("/code/text" in made.notes, JSON.stringify(text));
  }
});

test("AllergyIntolerance/reaction: every member of a reaction that gives nothing is reported", () => {
  const cases = [
    [{ manifestation: "Hives" }, "/manifestation"],
    [{ manifestation: ["Hives"] }, "/manifestation/0"],
    [{ manifestation: { text: "Hives" } }, "/manifestation"],
    [{ manifestation: [] }, "/manifestation"],
    [{ manifestation: [{}] }, "/manifestation/0"],
    [{ manifestation: [{ text: " " }] }, "/manifestation/0/text"],
    [{ manifestation: [{ coding: [] }] }, "/manifestation/0"],
    [{ manifestation: [{ coding: "x" }] }, "/manifestation/0/coding"],
    [{ manifestation: [{ coding: ["x"] }] }, "/manifestation/0/coding/0"],
    [{ note: "x" }, "/note"],
    [{ note: ["x"] }, "/note/0"],
    [{ note: [{ text: " " }] }, "/note/0/text"],
    [{ description: " " }, "/description"],
    [{ description: {} }, "/description"],
    [{ severity: {} }, "/severity"],
  ];
  for (const [reaction, place] of cases) {
    const made = convert(change(source, "reaction", [reaction]), { facts });
    const label = JSON.stringify(reaction);
    assert.equal(made.version["cascade:reaction"], undefined, label);
    assert.ok(`/reaction/0${place}` in made.notes, `${label}: ${JSON.stringify(reportedOf(made))}`);
  }
});

test("AllergyIntolerance/recorder is a participant by recorder: its name and its practitioner", () => {
  const made = convert(change(source, "recorder", { reference: "Practitioner/p9", display: "Dr. Ana Reyes" }), { facts });
  const participant = made.node(made.version["cascade:recorder"]);
  assert.deepEqual(participant["foaf:name"], ["Dr. Ana Reyes"]);
  assert.equal(participant["cascade:participantPractitioner"]?.length, 1);
});

test("AllergyIntolerance/asserter is a participant by informationSource: its name and its practitioner", () => {
  const made = convert(change(source, "asserter", { reference: "Practitioner/p9", display: "Dr. Ana Reyes" }), { facts });
  const participant = made.node(made.version["cascade:informationSource"]);
  assert.deepEqual(participant["foaf:name"], ["Dr. Ana Reyes"]);
  assert.equal(participant["cascade:participantPractitioner"]?.length, 1);
});

test("AllergyIntolerance/encounter is cascade:encounter, whether or not the document holds the visit", () => {
  const made = convert(change(source, "encounter", { reference: "Encounter/gone" }), { facts });
  assert.equal(made.version["cascade:encounter"]?.length, 1);
});

// STU3 gives a status as a plain code. HL7's map: "vt.coding as c, c.system = '...', c.code = vs",
// hl7.org/fhir/R4/allergyintolerance-version-maps.html, read 2027-01-01.
test("AllergyIntolerance/clinicalStatus and verificationStatus as a plain code, as FHIR wrote them before R4, are R4's", () => {
  const CODES = { clinicalStatus: ["active", "inactive", "resolved"], verificationStatus: ["unconfirmed", "confirmed", "refuted", "entered-in-error"] };
  for (const [element, codes] of Object.entries(CODES)) {
    for (const code of codes) {
      const earlier = convert(change(source, element, code), { facts });
      assert.deepEqual(earlier.version[`cascade:${element}`], [code]);
      assert.equal(earlier.notes[`/${element}`], undefined, code);
      assert.equal(notCarried(change(source, element, code))[`AllergyIntolerance/${element}`], undefined, code);
    }
  }
});

test("AllergyIntolerance/clinicalStatus and verificationStatus that give no code are never silent: each is reported where it stands", () => {
  const noted = (element, value) => {
    const made = convert(change(source, element, value), { facts });
    assert.equal(made.version[`cascade:${element}`], undefined);
    return Object.fromEntries(Object.entries(made.notes).filter(([at]) => at.startsWith(`/${element}`)));
  };
  for (const [element, code] of [["clinicalStatus", "recurrence"], ["verificationStatus", "provisional"], ["verificationStatus", "Refuted"]]) {
    assert.deepEqual(noted(element, code), { [`/${element}`]: { "fhirr4:statusCodeOutsideItsSystem": code } });
  }
  const words = "Entered in error";
  for (const element of ["clinicalStatus", "verificationStatus"]) {
    const note = { "fhirr4:statusCodeOutsideItsSystem": words };
    assert.deepEqual(noted(element, { text: words }), { [`/${element}/text`]: note });
    assert.deepEqual(noted(element, { coding: [{ display: words }] }), { [`/${element}/coding/0/display`]: note });
    assert.deepEqual(Object.keys(noted(element, ["refuted"])), [`/${element}`]);
    assert.deepEqual(Object.keys(noted(element, { extension: [{ url: "http://example.org/x", valueCode: "y" }] })), [`/${element}`]);
  }
});

// A choice, not a source's word: what R4's own list says is read, and a code under the older address beside it is not.
test("AllergyIntolerance/verificationStatus: a code under the older address is not read beside another of R4's own, and is said to be lost", () => {
  const coding = [
    { system: "http://terminology.hl7.org/CodeSystem/allergyintolerance-verification", code: "confirmed" },
    { system: "http://hl7.org/fhir/allergy-verification-status", code: "entered-in-error" },
  ];
  const document = change(source, "verificationStatus", { coding });
  const both = convert(document, { facts });
  assert.deepEqual(both.version["cascade:verificationStatus"], ["confirmed"]);
  assert.deepEqual(both.notes["/verificationStatus/coding/1/code"], { "fhirr4:statusCodeOutsideItsSystem": "entered-in-error" });
  const left = notCarried(document, { facts })["AllergyIntolerance/verificationStatus/coding/code"];
  assert.deepEqual(left, { count: 1, first: "/verificationStatus/coding/1/code" });
});

// DSTU2's one status, by HL7's map to STU3: "src.status as v where (($this != 'active') and ($this != 'resolved')) ->
// tgt.verificationStatus" and "src.status as v where (($this != 'refuted') and ($this != 'entered-in-error')) ->
// tgt.clinicalStatus", with the ConceptMaps `R2-AllergyIntoleranceStatus-R3-AllergyVerificationStatus` and
// `R2-AllergyIntoleranceStatus-R3-AllergyClinicalStatus`: github.com/HL7/fhir-cross-version, commit 8113cd23, read 2027-01-01.
const unstated = change(change(source, "clinicalStatus", undefined), "verificationStatus", undefined);

test("AllergyIntolerance/status, as DSTU2 gives one for both, is the verification and the clinical status HL7 maps it to", () => {
  const MAPPED = {
    active: ["active", undefined],
    unconfirmed: [undefined, "unconfirmed"],
    confirmed: ["active", "confirmed"],
    inactive: ["inactive", undefined],
    resolved: ["resolved", undefined],
    refuted: [undefined, "refuted"],
    "entered-in-error": [undefined, "entered-in-error"],
  };
  for (const [status, [clinical, verification]] of Object.entries(MAPPED)) {
    const document = change(unstated, "status", status);
    const earlier = convert(document, { facts });
    assert.deepEqual(earlier.version["cascade:clinicalStatus"], clinical && [clinical], status);
    assert.deepEqual(earlier.version["cascade:verificationStatus"], verification && [verification], status);
    assert.equal(earlier.notes["/status"], undefined, status);
    assert.equal(notCarried(document, { facts })["AllergyIntolerance/status"], undefined, status);
  }
});

test("AllergyIntolerance/status beside a status of R4's, or of no code DSTU2 has, is reported and said to be lost", () => {
  for (const [from, status] of [[source, "entered-in-error"], [unstated, "gone"], [unstated, 7]]) {
    const document = change(from, "status", status);
    const earlier = convert(document, { facts });
    assert.deepEqual(earlier.version["cascade:verificationStatus"], convert(from, { facts }).version["cascade:verificationStatus"]);
    assert.deepEqual(earlier.notes["/status"], { [STATUS_OUTSIDE]: String(status) });
    assert.deepEqual(notCarried(document, { facts })["AllergyIntolerance/status"], { count: 1, first: "/status" });
  }
});
