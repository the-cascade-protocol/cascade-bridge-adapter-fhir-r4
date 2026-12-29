// How each field of a FHIR AllergyIntolerance is carried: a test for each field,
// its name starting with the field. `source` is converted once; a test that needs the document to
// differ converts a copy with that one place changed.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { change, convert } from "./small-tests.mjs";

const source = JSON.parse(readFileSync(new URL("./allergy-intolerance.json", import.meta.url), "utf8"));
const facts = "fixtures/facts/meridian.ttl";
const { version, record, notes } = convert(source, { facts });
const RXNORM = "http://www.nlm.nih.gov/research/umls/rxnorm";
const SNOMED = "http://snomed.info/sct";
const STATUS_OUTSIDE = "fhirr4:statusCodeOutsideItsSystem";
const CODE_OUTSIDE = "fhirr4:allergenOrManifestationCodeOutsideSystemsRead";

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

test("AllergyIntolerance/category: the first is allergyCategory; a later one is reported, not carried", () => {
  assert.equal(source.category.length, 2);
  assert.deepEqual(version["cascade:allergyCategory"], [source.category[0]]);
  assert.deepEqual(notes["/category/1"], { "fhirr4:conditionOrAllergyCategoryRepeated": source.category[1] });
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

// SNOMED CT's situations for "none known" and the one for "patient not asked". US Core 6.1 names 716186003 and
// 1631000175102; the others come from cascade-vocabulary#827.
const NONE_KNOWN = { 716186003: "No known allergy", 409137002: "No known drug allergy", 429625007: "No known food allergy", 428607008: "No known environmental allergy", 1003774007: "No known latex allergy" };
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

test("AllergyIntolerance/code/coding/code: a no-known code beside another coding keeps only none known, and reports the other", () => {
  const both = convert(saying([{ system: SNOMED, code: "716186003" }, { system: RXNORM, code: "2670" }], "None"), { facts });
  assert.deepEqual(both.version["cascade:noneKnownCode"], ["http://snomed.info/id/716186003"]);
  assert.equal(both.version["cascade:allergenCode"], undefined);
  assert.equal(both.version["cascade:allergenName"], undefined);
  assert.deepEqual(both.notes["/code/coding/1/code"], { [BESIDE_NONE_KNOWN]: "2670" });
});

test("AllergyIntolerance/code/coding/code: patient not asked is no allergen and not none known, and is reported", () => {
  const asked = convert(saying([{ system: SNOMED, code: "1631000175102", display: "Patient not asked" }], "Patient not asked"), { facts });
  for (const term of ["noneKnownCode", "allergenCode", "allergenName"]) assert.equal(asked.version[`cascade:${term}`], undefined, term);
  assert.deepEqual(asked.notes["/code/coding/0/code"], { [NOT_ASKED]: "1631000175102" });
});

test("AllergyIntolerance/code/text: a text naming a substance beside none known is reported, as is none known's own text not", () => {
  const named = convert(saying([{ system: SNOMED, code: "716186003", display: "No known allergy" }], "Penicillin"), { facts });
  assert.deepEqual(named.notes["/code/text"], { "fhirr4:allergyTextBesideNoneKnown": "Penicillin" });
  const own = convert(saying([{ system: SNOMED, code: "716186003", display: "No known allergy" }], "No known allergy"), { facts });
  assert.equal(own.notes["/code/text"], undefined);
});

test("AllergyIntolerance/code/coding/code: patient not asked is set aside and the text and other codings are read without it", () => {
  const both = convert(saying([{ system: SNOMED, code: "1631000175102" }, { system: SNOMED, code: "387494007" }], "Codeine"), { facts });
  assert.deepEqual(both.version["cascade:allergenCode"], ["http://snomed.info/id/387494007"]);
  assert.deepEqual(both.version["cascade:allergenName"], ["Codeine"]);
  assert.deepEqual(both.notes["/code/coding/0/code"], { [NOT_ASKED]: "1631000175102" });
});

test("AllergyIntolerance/code/coding/system: only RxNorm and SNOMED CT codes are carried; another is reported", () => {
  const ndc = { system: "http://hl7.org/fhir/sid/ndc", code: "0054-0156" };
  const other = convert(change(source, "code.coding", [ndc, { code: "7980" }]), { facts });
  assert.equal(other.version["cascade:allergenCode"], undefined);
  assert.deepEqual(other.notes["/code/coding/0/code"], { [CODE_OUTSIDE]: "0054-0156" });
  assert.deepEqual(other.notes["/code/coding/1/code"], { [CODE_OUTSIDE]: "7980" });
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

test("AllergyIntolerance/note/text and AllergyIntolerance/reaction/note/text are both addedNoteText", () => {
  assert.deepEqual(version["cascade:addedNoteText"], [
    "After the second course.",
    "Avoid codeine.",
    "Within an hour of each dose.",
  ]);
});

test("AllergyIntolerance/reaction/note/text that is blank is not carried", () => {
  const blank = convert(change(source, "reaction[0].note[0].text", "  "));
  assert.deepEqual(blank.version["cascade:addedNoteText"], ["After the second course.", "Avoid codeine."]);
});

test("AllergyIntolerance/reaction/manifestation/text is reactionManifestationText, for every reaction", () => {
  assert.deepEqual(version["cascade:reactionManifestationText"], ["Dizziness", "Itching", "Nausea", "Rash"]);
});

test("AllergyIntolerance/reaction/manifestation/coding/code is a reactionManifestationCode, for every reaction", () => {
  assert.deepEqual(version["cascade:reactionManifestationCode"], [
    "http://snomed.info/id/271807003",
    "http://snomed.info/id/422587007",
  ]);
});

test("AllergyIntolerance/reaction/manifestation/coding/system: only SNOMED CT codes are carried; another is reported", () => {
  const icd = { system: "http://hl7.org/fhir/sid/icd-10", code: "R11.0" };
  const other = convert(change(source, "reaction", [{ manifestation: [{ coding: [icd] }] }]), { facts });
  assert.equal(other.version["cascade:reactionManifestationCode"], undefined);
  assert.deepEqual(other.notes["/reaction/0/manifestation/0/coding/0/code"], { [CODE_OUTSIDE]: "R11.0" });
});

test("An AllergyIntolerance's code or manifestation coding with no code is not carried, and is reported at its system", () => {
  const codeless = change(change(source, "code.coding", [{ system: RXNORM }]), "reaction", [{ manifestation: [{ coding: [{ system: SNOMED }] }] }]);
  const reported = convert(codeless, { facts });
  assert.equal(reported.version["cascade:allergenCode"], undefined);
  assert.equal(reported.version["cascade:reactionManifestationCode"], undefined);
  assert.deepEqual(reported.notes["/code/coding/0/system"], { "fhirr4:codingNotCarried": RXNORM });
  assert.deepEqual(reported.notes["/reaction/0/manifestation/0/coding/0/system"], { "fhirr4:codingNotCarried": SNOMED });
});

test("AllergyIntolerance/reaction/severity: the most severe given is allergySeverity; another is reported", () => {
  assert.equal(source.reaction[0].severity, undefined);
  assert.deepEqual(version["cascade:allergySeverity"], [source.reaction[1].severity]);
  const repeated = { "fhirr4:allergyReactionSeverityRepeated": source.reaction[2].severity };
  assert.deepEqual(notes["/reaction/2/severity"], repeated);
});

test("AllergyIntolerance/reaction/severity: a mild then a moderate reaction carries moderate, mild reported", () => {
  const mildFirst = change(change(source, "reaction[1].severity", "mild"), "reaction[2].severity", "moderate");
  const swapped = convert(mildFirst, { facts });
  assert.deepEqual(swapped.version["cascade:allergySeverity"], ["moderate"]);
  assert.deepEqual(swapped.notes["/reaction/1/severity"], { "fhirr4:allergyReactionSeverityRepeated": "mild" });
});

test("AllergyIntolerance/reaction/severity: a word that is not mild, moderate or severe holds back a lesser one, and is reported", () => {
  const held = convert(change(change(source, "reaction[1].severity", "mild"), "reaction[2].severity", "life-threatening"), { facts });
  assert.equal(held.version["cascade:allergySeverity"], undefined);
  assert.deepEqual(held.notes["/reaction/1/severity"], { "fhirr4:allergyReactionSeverityRepeated": "mild" });
  assert.deepEqual(held.notes["/reaction/2/severity"], { "fhirr4:allergyReactionSeverityRepeated": "life-threatening" });
});

test("AllergyIntolerance/reaction/severity: a lone word that is not mild, moderate or severe is not written, and is reported", () => {
  for (const word of ["life-threatening", "Severe"]) {
    const lone = convert(change(source, "reaction", [{ ...source.reaction[1], severity: word }]), { facts });
    assert.equal(lone.version["cascade:allergySeverity"], undefined);
    assert.deepEqual(lone.notes["/reaction/0/severity"], { "fhirr4:allergyReactionSeverityRepeated": word });
  }
});

test("AllergyIntolerance/reaction/severity: severe is written beside a word that is not ranked, and that word is reported", () => {
  const beside = convert(change(change(source, "reaction[1].severity", "severe"), "reaction[2].severity", "fatal"), { facts });
  assert.deepEqual(beside.version["cascade:allergySeverity"], ["severe"]);
  assert.deepEqual(beside.notes["/reaction/2/severity"], { "fhirr4:allergyReactionSeverityRepeated": "fatal" });
});

// Beyond the fields: what the vocabulary has no term for, reported at the place that holds it.

test("AllergyIntolerance/reaction/note/authorString and AllergyIntolerance/reaction/note/time are not carried", () => {
  const timed = { ...source.reaction[0].note[0], time: "2015-06-02T10:00:00Z" };
  const second = { text: "Rechecked at the visit." };
  const signed = convert(change(source, "reaction[0].note", [timed, { ...second, authorString: "Dr Rao" }]), { facts });
  const unsigned = convert(change(source, "reaction[0].note", [source.reaction[0].note[0], second]), { facts });
  assert.deepEqual(signed.version, unsigned.version);
});

test("AllergyIntolerance/reaction/substance and AllergyIntolerance/reaction/exposureRoute are not carried", () => {
  const substance = { text: "Bicillin injection" };
  const exposureRoute = { text: "Injected into the thigh" };
  const reaction = { ...source.reaction[0], substance, exposureRoute };
  const routed = convert(change(source, "reaction[0]", reaction), { facts });
  assert.deepEqual(routed.version, version);
});

test("AllergyIntolerance/reaction/description and AllergyIntolerance/reaction/onset are not carried", () => {
  const description = "Itching of the arms the next morning";
  const onset = "2015-06-01T09:30:00Z";
  const reaction = { ...source.reaction[1], description, onset };
  const described = convert(change(source, "reaction[1]", reaction), { facts });
  assert.deepEqual(described.version, version);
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
