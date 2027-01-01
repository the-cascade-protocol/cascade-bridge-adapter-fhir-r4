// A code of an allergy or a condition that says none is known, with everything that can stand beside it. Each text,
// display and code is of one of three sorts: it says none is known or only repeats the type; it says nothing; or it
// names a thing. Only the last keeps the record as an allergy or a condition.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { change, convert, withBeside } from "./small-tests.mjs";

const read = (name) => JSON.parse(readFileSync(new URL(name, import.meta.url), "utf8"));
const facts = "fixtures/facts/meridian.ttl";
const SNOMED = "http://snomed.info/sct";
const LOCAL = "http://example.org/codes";
const IRI = "http://snomed.info/id/";
const NAMED_BESIDE = "fhirr4:noneKnownCodingBesideNamed";

const ALLERGY = { source: read("./allergy-intolerance.json"), code: "716186003", name: "cascade:allergenName", ofOther: "cascade:allergenCodeInOtherSystem", textBeside: "fhirr4:allergyTextBesideNoneKnown", codingBeside: "fhirr4:allergyCodingBesideNoneKnown", none: "No known allergies", things: ["Penicillin", "Amoxicillin", "Codeine"] };
const CONDITION = { source: read("./condition.json"), code: "160245001", name: "cascade:conditionName", ofOther: "cascade:conditionCodeInOtherSystem", textBeside: "fhirr4:conditionTextBesideNoneKnown", codingBeside: "fhirr4:conditionCodingBesideNoneKnown", none: "No known problems", things: ["Asthma", "Eczema", "Migraine"] };
const KINDS = { AllergyIntolerance: ALLERGY, Condition: CONDITION };

const snomed = (code, display) => ({ system: SNOMED, code, display });
const made = (kind, coding, text, reaction) => {
  const coded = change(kind.source, "code", JSON.parse(JSON.stringify({ coding, text })));
  return convert(kind === ALLERGY ? change(coded, "reaction", reaction) : coded, { facts });
};
// A record that holds nothing beside its code that could speak of an allergy or a condition.
const quiet = ({ source }, coding, text) => ({ resourceType: source.resourceType, id: "q", category: source.category, patient: source.patient, subject: source.subject, code: JSON.parse(JSON.stringify({ coding, text })) });
const quietly = (...saying) => convert(quiet(...saying), { facts });
const isNone = (kind, result, label, code = kind.code) => {
  assert.deepEqual(result.version["cascade:noneKnownCode"], [IRI + code], label);
  assert.equal(result.version[kind.name], undefined, label);
};
const isNamed = (kind, result, name, label) => {
  assert.equal(result.version["cascade:noneKnownCode"], undefined, label);
  assert.deepEqual(result.version[kind.name], name === undefined ? undefined : [name], label);
};

for (const [type, kind] of Object.entries(KINDS)) {
  test(`${type}/code: a none-known code is none known unless a text, a display or a code the user selected names a thing`, () => {
    const sorts = (thing) => [undefined, kind.none, "Not on File", thing];
    for (const text of sorts(kind.things[0])) {
      for (const own of sorts(kind.things[1])) {
        for (const local of sorts(kind.things[2])) {
          for (const userSelected of [undefined, true]) {
            const result = made(kind, [snomed(kind.code, own), { system: LOCAL, code: "A-17", display: local, userSelected }], text);
            const label = JSON.stringify({ text, own, local, userSelected });
            const name = [text, own, local].find((words) => kind.things.includes(words));
            if (name !== undefined || (local === undefined && userSelected)) {
              isNamed(kind, result, name, label);
              assert.deepEqual(result.notes["/code/coding/0/code"], { [NAMED_BESIDE]: kind.code }, label);
            } else {
              isNone(kind, result, label);
              assert.equal(result.version[kind.ofOther], undefined, label);
              assert.deepEqual(result.notes["/code/coding/1/code"], { [kind.codingBeside]: "A-17" }, label);
              if (text === "Not on File" && own !== text) assert.deepEqual(result.notes["/code/text"], { [kind.textBeside]: text }, label);
            }
          }
        }
      }
    }
  });
}

test("code/text: the words hospitals write for none known, however spaced and with a full stop, are none known", () => {
  const words = {
    AllergyIntolerance: ["No Known Allergies.", "No  Known   Allergies", "No\u00a0Known\u00a0Allergies", "No active allergies", "Unknown", "--", "Allergy"],
    Condition: ["No known active problems", "No problems on file", "No current problems.", "No\u00a0active problems", "N/A", "Problems"],
  };
  for (const [type, texts] of Object.entries(words)) {
    const kind = KINDS[type];
    for (const text of texts) {
      isNone(kind, made(kind, [snomed(kind.code)], text), text);
      isNone(kind, made(kind, [snomed(kind.code), { system: LOCAL, code: "1", display: text }]), text);
    }
  }
});

// The adapter's own phrases, read so only where the record says nothing else.
const QUIET_WORDS = {
  AllergyIntolerance: ["Denies allergies", "Patient denies allergies.", "Allergies: None", "No known allergies/intolerances", "NKA*", "No Known Allergies!", "Allergies: none known:", "Unknown:"],
  Condition: ["No known health problems", "No problems indicated", "No problems*"],
};

test("code/text: the other words for none known are none known in a record that says nothing else", () => {
  for (const [type, texts] of Object.entries(QUIET_WORDS)) {
    const kind = KINDS[type];
    for (const text of texts) {
      isNone(kind, quietly(kind, [snomed(kind.code)], text), text);
      if (text !== "Unknown:") isNone(kind, quietly(kind, [snomed(kind.code), { system: LOCAL, code: "1", display: text }]), text);
      const confirmed = change(quiet(kind, [snomed(kind.code)], text), "verificationStatus", { coding: [{ code: "confirmed" }] });
      isNone(kind, convert(confirmed, { facts }), text);
    }
  }
});

test("code/text: beside anything that could speak of an allergy or a condition, those words are the record's name and nothing is lost", () => {
  for (const [type, texts] of Object.entries(QUIET_WORDS)) {
    const kind = KINDS[type];
    for (const text of [texts[0], texts.at(-1)]) {
      withBeside(quiet(kind, [snomed(kind.code)], text), (document, silent, label) => {
        if (silent) isNone(kind, convert(document), label);
        else isNamed(kind, convert(document), text, label);
      });
    }
  }
  const reaction = [{ manifestation: [{ text: "Anaphylaxis" }], severity: "severe" }];
  for (const text of ["Denies allergies", "NKMA", "No known food or drug allergies", "Allergies: NKA", "NKDA*"]) {
    const kept = made(ALLERGY, [snomed("716186003")], text, reaction);
    isNamed(ALLERGY, kept, text, text);
    assert.equal(kept.version["cascade:reaction"]?.length, 1, text);
  }
  const shown = made(ALLERGY, [snomed("716186003", "NKA*")], "Denies allergies", reaction);
  isNamed(ALLERGY, shown, "Denies allergies");
  assert.deepEqual(shown.notes["/code/coding/0/display"], { [NAMED_BESIDE]: "NKA*" });
  isNone(ALLERGY, made(ALLERGY, [snomed("716186003")], "No known allergies", reaction), "words that were read before");
});

// FHIR R4 AllergyIntolerance, 9.1.3.3, tells "no known allergies" from "asserting that allergies were not reviewed and
// are unknown". "No chronic problems" and "no medical problems" say less than "No current problems or disability".
test("code/text: words that allergies are unknown, or that say less than the code, are not none known", () => {
  for (const text of ["No information about allergies", "No allergy data is applicable", "Allergy excluded/not available"]) isNamed(ALLERGY, quietly(ALLERGY, [snomed("716186003")], text), text, text);
  for (const text of ["No chronic problems", "No medical problems", "No active medical problems"]) isNamed(CONDITION, quietly(CONDITION, [snomed("160245001")], text), text, text);
});

test("code/text: words that say none known of all but one thing, or beside a real code, keep the record", () => {
  isNamed(ALLERGY, made(ALLERGY, [snomed("716186003")], "NKA except penicillin"), "NKA except penicillin");
  const codeine = made(ALLERGY, [snomed("716186003"), snomed("387494007", "Codeine")], "None");
  isNamed(ALLERGY, codeine, "Codeine");
  assert.deepEqual(codeine.notes["/code/text"], { [NAMED_BESIDE]: "None" });
  isNamed(CONDITION, made(CONDITION, [snomed("160245001"), snomed("195967001", "Asthma")], "None"), "Asthma");
});

test("code/text: a text that is only a term of a code that names no one thing leaves it none known", () => {
  const allergy = made(ALLERGY, [snomed("716186003"), snomed("419199007", "Allergy to substance")], "Allergy to substance");
  isNone(ALLERGY, allergy);
  assert.deepEqual(allergy.notes["/code/text"], { [ALLERGY.textBeside]: "Allergy to substance" });
  isNone(CONDITION, made(CONDITION, [snomed("160245001"), snomed("55607006", "Problem")], "Problem"));
  isNone(ALLERGY, made(ALLERGY, [snomed("409137002"), snomed("416098002", "Allergy to drug")], "Drug allergy"), "its kind", "409137002");
});

test("AllergyIntolerance/code/text that says none known of every kind is read before a code of an allergy to drugs or to food, one of another kind is not", () => {
  const drug = snomed("416098002", "Allergy to drug");
  isNone(ALLERGY, made(ALLERGY, [snomed("716186003"), drug], "No known allergies"));
  isNamed(ALLERGY, made(ALLERGY, [snomed("716186003"), { ...drug, userSelected: true }], "No known allergies"), "Allergy to drug");
  isNamed(ALLERGY, made(ALLERGY, [snomed("429625007"), drug], "No known food allergies"), "Allergy to drug");
  isNamed(ALLERGY, made(ALLERGY, [snomed("716186003"), drug], "Allergy to drug"), "Allergy to drug");
});

test("AllergyIntolerance/reaction: an allergy to drugs or to food that has a reaction is kept beside the none-known code of its kind", () => {
  const reaction = [{ manifestation: [{ text: "Anaphylaxis" }], severity: "severe" }];
  for (const [none, code, display] of [["409137002", "416098002", "Allergy to drug"], ["429625007", "414285001", "Allergy to food"]]) {
    const coding = [snomed(none), snomed(code, display)];
    const kept = made(ALLERGY, coding, undefined, reaction);
    isNamed(ALLERGY, kept, display);
    assert.deepEqual(kept.version["cascade:allergenCode"], [IRI + code]);
    assert.equal(kept.version["cascade:reaction"]?.length, 1);
    isNone(ALLERGY, made(ALLERGY, coding), code, none);
  }
  const odd = made(ALLERGY, [snomed("409137002"), snomed("416098002", "No known drug allergies")], undefined, reaction);
  isNamed(ALLERGY, odd, undefined);
  assert.deepEqual(odd.notes["/code/coding/1/display"], { [NAMED_BESIDE]: "No known drug allergies" });
});

// FHIR R4, datatypes.html, "Using Text in CodeableConcept": "When none of the coding elements is marked as user
// selected, the text (if present) is the preferred source of meaning." So words of one kind are never none known of all.
test("AllergyIntolerance/code/text: words that say none known of one kind, or of two, are none known of those alone", () => {
  const DRUG = "409137002";
  const FOOD = "429625007";
  const kinds = {
    NKDA: [DRUG], NKMA: [DRUG], "No Known Drug Allergies": [DRUG], "No known allergies to drugs": [DRUG], "No known allergies to medications": [DRUG],
    "No known food allergies": [FOOD], "No known latex allergy": ["1003774007"],
    "No known food or drug allergies": [DRUG, FOOD], "No known allergies to drugs or food": [DRUG, FOOD],
  };
  for (const [text, codes] of Object.entries(kinds)) {
    for (const own of ["716186003", "160244002", DRUG]) {
      for (const result of [quietly(ALLERGY, [snomed(own)], text), quietly(ALLERGY, [snomed(own, text)]), quietly(ALLERGY, [snomed(own), { system: LOCAL, code: "1", display: text }])]) {
        const label = JSON.stringify([text, own]);
        assert.deepEqual(result.version["cascade:noneKnownCode"], codes.map((code) => IRI + code), label);
        assert.equal(result.version["cascade:allergenName"], undefined, label);
        assert.deepEqual(result.notes["/code/coding/0/code"], codes.includes(own) ? undefined : { "fhirr4:noneKnownCodeOfAnotherKind": own }, label);
      }
    }
  }
  isNone(ALLERGY, made(ALLERGY, [snomed("716186003", "NKDA")], "No known allergies"), "the text comes before a display");
  const two = made(ALLERGY, [snomed("716186003", "No known allergy"), snomed(DRUG, "No known drug allergy")]);
  assert.deepEqual(two.version["cascade:noneKnownCode"], [IRI + DRUG, IRI + "716186003"]);
  isNone(CONDITION, made(CONDITION, [snomed("160245001")], "No known drug allergies"), "of a condition");
});

test("AllergyIntolerance/code/text: words of none known with more in them keep the record", () => {
  for (const text of ["Denies allergies except penicillin", "Denies penicillin allergy", "Allergies: None, latex?", "No known allergies to penicillin", "Allergies: penicillin", "Denies allergies!!! Codeine"]) {
    isNamed(ALLERGY, made(ALLERGY, [snomed("716186003")], text), text, text);
  }
  const reaction = [{ manifestation: [{ text: "Anaphylaxis" }] }];
  isNamed(ALLERGY, made(ALLERGY, [snomed("716186003"), snomed("416098002", "Allergy to drug")], "No known drug allergies", reaction), "Allergy to drug");
  isNamed(ALLERGY, quietly(ALLERGY, [snomed("716186003"), snomed("416098002", "Allergy to drug")], "No known food or drug allergies"), "No known food or drug allergies");
});

// FHIR R4, AllergyIntolerance.code, may be "a general or categorical negated statement (e.g., "No known allergy", "No known
// drug allergies")". That a phrase with no code is read as one is the adapter's choice, so it is only in a record that says
// nothing else.
const IN_WORDS_ALONE = {
  NKDA: ["409137002"], "nkda.": ["409137002"], "No known  drug allergies": ["409137002"], "No known allergies to medications": ["409137002"],
  "No known food allergies": ["429625007"], "No known latex allergy": ["1003774007"], "No known food or drug allergies": ["409137002", "429625007"],
  NKA: ["716186003"], "No known allergies": ["716186003"], "No Known Allergies.": ["716186003"], "Patient has no known allergies": ["716186003"],
};
const local = (display) => ({ system: LOCAL, code: "A-17", display });

test("AllergyIntolerance/code/text: a phrase of none known in words alone is none known, of the kind it says", () => {
  for (const [text, codes] of Object.entries(IN_WORDS_ALONE)) {
    for (const coding of [undefined, [], [local(text)], [local("NKDA"), { display: "NKA" }]]) {
      const result = quietly(ALLERGY, coding, text);
      const label = JSON.stringify([text, coding]);
      assert.deepEqual(result.version["cascade:noneKnownCode"], codes.map((code) => IRI + code), label);
      assert.equal(result.version["cascade:allergenName"], undefined, label);
      assert.equal(result.version["cascade:allergenCodeInOtherSystem"], undefined, label);
      assert.deepEqual(result.notes["/code/text"], { [ALLERGY.textBeside]: text }, label);
      if (coding?.[0]?.code) assert.deepEqual(result.notes["/code/coding/0/code"], { [ALLERGY.codingBeside]: "A-17" }, label);
    }
  }
});

test("AllergyIntolerance/code/text: a phrase of none known in words alone stays the record's name beside anything else", () => {
  withBeside(quiet(ALLERGY, [local("NKDA")], "NKDA"), (document, silent, label) => {
    if (silent) isNone(ALLERGY, convert(document), label, "409137002");
    else isNamed(ALLERGY, convert(document), "NKDA", label);
  });
});

test("AllergyIntolerance/code/coding: a code that is not shown by such a phrase, or that a reader can look up, keeps words alone as the name", () => {
  for (const coding of [local(undefined), local("Penicillin"), local("Unknown"), local("None"), local("No known problems"), { code: "Z88.0" }, { system: "http://www.nlm.nih.gov/research/umls/rxnorm", code: "7980", display: "NKDA" }, { system: "http://www.nlm.nih.gov/research/umls/rxnorm", display: "NKDA" }, { system: SNOMED, display: "NKDA" }, snomed("419199007", "NKDA"), snomed("416098002", "NKDA"), snomed("160245001", "NKDA"), snomed("1631000175102", "Patient not asked"), { system: "http://terminology.hl7.org/CodeSystem/data-absent-reason", code: "unknown", display: "NKDA" }]) {
    isNamed(ALLERGY, quietly(ALLERGY, [coding], "NKDA"), "NKDA", JSON.stringify(coding));
    isNamed(ALLERGY, quietly(ALLERGY, [local("NKDA"), coding], "NKDA"), "NKDA", JSON.stringify(coding));
  }
});

test("AllergyIntolerance/code/text: words alone that say less than that none is known, or more, are the record's name", () => {
  for (const text of ["None", "None reported", "None on file", "No allergies on file", "No allergies reported", "No active allergies", "No current allergies", "No known active allergies", "No known current allergies", "No known allergies on file", "No known problems", "NKDA*", "No known allergies:", "NKDA except penicillin", "No known penicillin allergy", "Penicillin", "Allergies", "Not on file"]) {
    isNamed(ALLERGY, quietly(ALLERGY, undefined, text), text, text);
  }
  isNamed(CONDITION, quietly(CONDITION, undefined, "No known problems"), "No known problems", "a condition in words alone");
});
