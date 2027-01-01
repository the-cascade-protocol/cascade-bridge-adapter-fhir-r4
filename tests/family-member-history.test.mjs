// How each field of a FHIR FamilyMemberHistory is carried: a test for each field, its name starting with the
// field. One record a relative; the relative's conditions are never the person's terms.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { change, convert } from "./small-tests.mjs";

const source = JSON.parse(readFileSync(new URL("./family-member-history.json", import.meta.url), "utf8"));
const facts = "fixtures/facts/meridian.ttl";
const { version, record, notes, node, absent } = convert(source, { facts });
const UCUM = "http://unitsofmeasure.org";
const ABSENT = "http://terminology.hl7.org/CodeSystem/data-absent-reason";
const HISTORY_ABSENT = "http://terminology.hl7.org/CodeSystem/history-absent-reason";
const REASONS = "https://ns.cascadeprotocol.org/codes/data-absent-reason";
const years = (value) => ({ value, unit: "a", system: UCUM, code: "a" });
const made = (members) => convert({ ...source, ...members }, { facts });
const conditionsOf = (held) => (held.version["cascade:familyMemberCondition"] ?? []).map((id) => held.node(id));
const condition = (name, held = { version, node }) => conditionsOf(held).find((one) => one["cascade:familyConditionText"]?.[0] === name);
const one = (members) => made({ condition: [{ code: { text: "Stroke" }, ...members }] });

test("FamilyMemberHistory is one record of its own kind, with its identifier and no person's condition terms", () => {
  assert.deepEqual(record["rdf:type"], ["cascade:FamilyMemberHistory"]);
  assert.deepEqual(version["dcterms:identifier"], ["f-1^^urn:example"]);
  assert.equal(version["cascade:conditionName"], undefined);
  assert.equal(conditionsOf({ version, node }).some((held) => "cascade:conditionName" in held), false);
  assert.deepEqual(notes, {});
});

test("FamilyMemberHistory/status is each of the four codes, and another is reported", () => {
  for (const status of ["partial", "completed", "entered-in-error", "health-unknown"]) {
    assert.deepEqual(made({ status }).version["cascade:familyHistoryStatus"], [status]);
  }
  const other = made({ status: "draft" });
  assert.equal(other.version["cascade:familyHistoryStatus"], undefined);
  assert.deepEqual(other.notes["/status"], { "fhirr4:familyHistoryStatusNotMapped": "draft" });
  assert.ok("/status" in made({ status: {} }).notes);
});

test("FamilyMemberHistory/relationship, sex and name are the relationship's text and code, the birth sex and the name", () => {
  assert.deepEqual(version["cascade:relationshipToSubjectText"], ["Maternal aunt"]);
  assert.deepEqual(version["cascade:relationshipToSubject"], ["MAUNT^^http://terminology.hl7.org/CodeSystem/v3-RoleCode"]);
  assert.deepEqual(version["cascade:birthSex"], ["female^^http://hl7.org/fhir/administrative-gender"]);
  assert.deepEqual(version["foaf:name"], ["Aunt Susan"]);
});

test("FamilyMemberHistory/relationship that only says why it is unknown is a value absent for a reason", () => {
  const unknown = made({ relationship: { coding: [{ system: ABSENT, code: "unknown" }] } });
  assert.equal(unknown.absent["cascade:relationshipToSubject"], `${REASONS}/unknown`);
});

test("FamilyMemberHistory/born[x] is a date of birth, a period, or words", () => {
  assert.deepEqual(version["cascade:dateOfBirth"], ["1948-05^^xsd:gYearMonth"]);
  const period = made({ bornDate: undefined, bornPeriod: { start: "1920", end: "1925" }, ageAge: undefined });
  assert.deepEqual(period.version["cascade:bornPeriodStart"], ["1920^^xsd:gYear"]);
  assert.deepEqual(period.version["cascade:bornPeriodEnd"], ["1925^^xsd:gYear"]);
  const words = made({ bornDate: undefined, bornString: "before the war" });
  assert.deepEqual(words.version["cascade:bornAsWritten"], ["before the war"]);
});

test("FamilyMemberHistory/age[x] with estimatedAge: an age, a range or words, and that it is estimated", () => {
  assert.deepEqual(node(version["cascade:relativeAge"])["cascade:decimalValue"], ["66^^xsd:decimal"]);
  assert.deepEqual(version["cascade:relativeAgeIsEstimated"], ["true^^xsd:boolean"]);
  const range = made({ ageAge: undefined, ageRange: { low: years(70), high: years(80) } });
  assert.ok(range.version["cascade:relativeAgeRangeLow"] && range.version["cascade:relativeAgeRangeHigh"]);
  const words = made({ ageAge: undefined, ageString: "about seventy" });
  assert.deepEqual(words.version["cascade:relativeAgeText"], ["about seventy"]);
});

test("FamilyMemberHistory/ageAge with a unit in words and no UCUM code keeps the unit as written", () => {
  const worded = made({ ageAge: { value: 66, unit: "years" } });
  assert.deepEqual(worded.node(worded.version["cascade:relativeAge"])["cascade:unitText"], ["years"]);
});

test("FamilyMemberHistory/estimatedAge of no carried age is reported", () => {
  const none = made({ ageAge: { value: "66", system: UCUM, code: "a" } });
  assert.equal(none.version["cascade:relativeAge"], undefined);
  assert.equal(none.version["cascade:relativeAgeIsEstimated"], undefined);
  assert.ok("/ageAge" in none.notes && "/estimatedAge" in none.notes);
});

test("FamilyMemberHistory/deceased[x] is a flag, an age, a range, a date or words", () => {
  assert.deepEqual(version["cascade:deceased"], ["true^^xsd:boolean"]);
  const gone = (members) => made({ deceasedBoolean: undefined, ...members });
  const aged = gone({ deceasedAge: years(66) });
  assert.ok(aged.version["cascade:ageAtDeath"]);
  assert.equal(aged.version["cascade:deceased"], undefined);
  assert.ok(gone({ deceasedRange: { low: years(80), high: years(90) } }).version["cascade:ageAtDeathRangeLow"]);
  assert.deepEqual(gone({ deceasedDate: "2014" }).version["cascade:dateOfDeath"], ["2014^^xsd:gYear"]);
  assert.deepEqual(gone({ deceasedString: "long ago" }).version["cascade:deceasedText"], ["long ago"]);
});

test("FamilyMemberHistory with two forms of one choice carries the first and reports each other", () => {
  const two = made({ bornString: "spring", deceasedDate: "2014" });
  assert.equal(two.version["cascade:bornAsWritten"], undefined);
  assert.equal(two.version["cascade:dateOfDeath"], undefined);
  assert.ok("/bornString" in two.notes && "/deceasedDate" in two.notes);
});

test("FamilyMemberHistory/note is an addedNoteText of the relative", () => {
  assert.deepEqual(version["cascade:addedNoteText"], ["Lived abroad."]);
});

test("FamilyMemberHistory/condition is a node each: its code, outcome, contributedToDeath, onset and note", () => {
  const cancer = condition("Breast cancer");
  assert.deepEqual(cancer["cascade:familyConditionCode"], ["http://snomed.info/id/254837009"]);
  assert.deepEqual(cancer["cascade:familyConditionOutcomeText"], ["Died of it"]);
  assert.deepEqual(cancer["cascade:contributedToDeath"], ["true^^xsd:boolean"]);
  assert.deepEqual(node(cancer["cascade:ageAtOnset"])["cascade:decimalValue"], ["58^^xsd:decimal"]);
  assert.deepEqual(cancer["cascade:addedNoteText"], ["Found on screening."]);
});

test("FamilyMemberHistory/condition/contributedToDeath unstated is never written", () => {
  assert.equal(condition("Diabetes")["cascade:contributedToDeath"], undefined);
});

test("FamilyMemberHistory/condition/onset[x] is an age, a range, a period or words", () => {
  assert.deepEqual(condition("Diabetes")["cascade:onsetText"], ["in middle age"]);
  const range = one({ onsetRange: { low: years(40), high: years(50) } });
  assert.ok(condition("Stroke", range)["cascade:ageAtOnsetRangeLow"]);
  const period = one({ onsetPeriod: { start: "1990-01-01T10:00Z", end: "1995" } });
  assert.deepEqual(condition("Stroke", period)["cascade:onsetPeriodEnd"], ["1995^^xsd:gYear"]);
  assert.ok(condition("Stroke", period)["cascade:paddedDateTime"]);
});

test("FamilyMemberHistory/condition that names nothing is no node, and is reported", () => {
  const unnamed = made({ condition: [{ outcome: { text: "Recovered" } }] });
  assert.equal(unnamed.version["cascade:familyMemberCondition"], undefined);
  assert.ok("/condition/0" in unnamed.notes);
});

test("FamilyMemberHistory/dataAbsentReason says why the conditions are not known", () => {
  const coded = made({ condition: undefined, dataAbsentReason: { coding: [{ system: ABSENT, code: "asked-unknown" }] } });
  assert.equal(coded.absent["cascade:familyMemberCondition"], `${REASONS}/asked-unknown`);
  const own = made({ condition: undefined, dataAbsentReason: { text: "Adopted", coding: [{ system: HISTORY_ABSENT, code: "unable-to-obtain" }] } });
  assert.deepEqual(own.absent, {});
  assert.ok("/dataAbsentReason/coding/0/code" in own.notes && "/dataAbsentReason/text" in own.notes);
});

test("FamilyMemberHistory/date, reasonCode and reasonReference are reported", () => {
  const dated = made({ date: "2026-01-02", reasonCode: [{ text: "Screening" }], reasonReference: [{ reference: "Condition/c1" }] });
  assert.deepEqual(dated.notes["/date"], { "fhirr4:familyHistoryDateNotCarried": "2026-01-02" });
  assert.ok("/reasonCode/0" in dated.notes && "/reasonReference/0" in dated.notes);
});

test("FamilyMemberHistory/id that another relative's history has is reported", () => {
  const entry = (resource) => ({ resource });
  const twice = { resourceType: "Bundle", type: "collection", entry: [entry(source), entry({ ...source, name: "Uncle Ted" })] };
  assert.deepEqual(convert(twice, { at: "/entry/0", facts }).notes["/resource/id"], { "fhirr4:resourceIdRepeated": "fam-aunt-1" });
});

test("FamilyMemberHistory/dataAbsentReason with no coding to read is reported", () => {
  for (const coding of ["x", []]) {
    const broken = made({ condition: undefined, dataAbsentReason: { coding } });
    assert.ok("/dataAbsentReason/coding" in broken.notes, JSON.stringify(coding));
  }
});

test("FamilyMemberHistory/ageAge and deceasedAge with a UCUM code that is no UCUM unit keep the unit's words", () => {
  const coded = { value: 66, unit: "years", system: UCUM, code: "yr" };
  for (const [name, term] of [["ageAge", "cascade:relativeAge"], ["deceasedAge", "cascade:ageAtDeath"]]) {
    const read = made({ ageAge: undefined, deceasedBoolean: undefined, [name]: coded });
    const age = read.node(read.version[term]);
    assert.deepEqual(age["cascade:unitText"], ["years"]);
    assert.equal(age["cascade:ucumUnit"], undefined);
    assert.deepEqual(read.notes[`/${name}/code`], { "fhirr4:ageNotCarried": "yr" });
  }
});

// STU3: "If true, indicates the taking of an individual family member's history did not occur",
// hl7.org/fhir/STU3/familymemberhistory-definitions.html.
// HL7's map to R4 gives it no status, only an extension, read 2027-01-01.
test("FamilyMemberHistory/notDone of true, as STU3 says it did not happen, is reported; of false it says nothing", () => {
  const notDoneOf = (value) => convert(change(source, "notDone", value), { facts }).notes["/notDone"];
  assert.deepEqual(notDoneOf(true), { "fhirr4:notDoneNotCarried": "true" });
  assert.equal(notDoneOf(false), undefined);
});
