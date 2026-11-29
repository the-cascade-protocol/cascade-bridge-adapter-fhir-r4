// How each field of a FHIR AllergyIntolerance is mapped: a test for each line of vocab/fhir-carried.txt,
// its name starting with that line. `source` is converted once; a test that needs the document to
// differ converts a copy with that one place changed.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { change, convert } from "../../cascade-bridge-rs/hosts/node/small-tests.mjs";

const source = JSON.parse(readFileSync(new URL("./allergy-intolerance.json", import.meta.url), "utf8"));
const facts = "fixtures/facts/meridian.ttl";
const { version, record, arrival, notes } = convert(source, { facts });
const SERVER = "https://fhir.meridian.example/api/FHIR/R4";
const RXNORM = "http://www.nlm.nih.gov/research/umls/rxnorm";
const SNOMED = "http://snomed.info/sct";

test("AllergyIntolerance/id is the record's sourceRecordId, and the end of its sourceUrl", () => {
  assert.deepEqual(record["cascade:sourceRecordId"], [source.id]);
  assert.deepEqual(record["cascade:sourceUrl"], [`${SERVER}/AllergyIntolerance/${source.id}`]);
});

test("AllergyIntolerance/id names the record: another id, another record; the same id, other content, the same", () => {
  assert.notEqual(convert(change(source, "id", "another"), { facts }).record.id, record.id);
  assert.equal(convert(change(source, "criticality", "high"), { facts }).record.id, record.id);
});

test("AllergyIntolerance/meta: versionId and lastUpdated are the arrival's pav:version and pav:lastUpdateOn", () => {
  assert.deepEqual(arrival["pav:version"], [source.meta.versionId]);
  assert.deepEqual(arrival["pav:lastUpdateOn"], [`${source.meta.lastUpdated}^^xsd:dateTime`]);
});

test("AllergyIntolerance/clinicalStatus/coding/code is clinicalStatus", () => {
  assert.deepEqual(version["cascade:clinicalStatus"], [source.clinicalStatus.coding[0].code]);
});

test("AllergyIntolerance/clinicalStatus/coding/system: a code of any other system is not carried", () => {
  const other = convert(change(source, "clinicalStatus.coding[0].system", "http://example.org/statuses"));
  assert.equal(other.version["cascade:clinicalStatus"], undefined);
});

test("AllergyIntolerance/verificationStatus/coding/code is verificationStatus", () => {
  assert.deepEqual(version["cascade:verificationStatus"], [source.verificationStatus.coding[0].code]);
});

test("AllergyIntolerance/verificationStatus/coding/system: a code of any other system is not carried", () => {
  const other = convert(change(source, "verificationStatus.coding[0].system", "http://example.org/statuses"));
  assert.equal(other.version["cascade:verificationStatus"], undefined);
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

test("AllergyIntolerance/code/coding/system: only RxNorm and SNOMED CT codes are carried", () => {
  const ndc = { system: "http://hl7.org/fhir/sid/ndc", code: "0054-0156" };
  const other = convert(change(source, "code.coding", [ndc]));
  assert.equal(other.version["cascade:allergenCode"], undefined);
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

test("AllergyIntolerance/onsetDateTime is onsetDate, typed by how precisely it was written", () => {
  assert.deepEqual(version["cascade:onsetDate"], [`${source.onsetDateTime}^^xsd:date`]);
  const year = convert(change(source, "onsetDateTime", "2019"));
  assert.deepEqual(year.version["cascade:onsetDate"], ["2019^^xsd:gYear"]);
});

test("AllergyIntolerance/onsetDateTime written to the minute is onsetDate padded to the second", () => {
  const minute = convert(change(source, "onsetDateTime", "2019-03-14T09:30Z"));
  assert.deepEqual(minute.version["cascade:onsetDate"], ["2019-03-14T09:30:00Z^^xsd:dateTime"]);
});

test("AllergyIntolerance/_onsetDateTime/extension: a data-absent-reason says why there is no onsetDate", () => {
  const reason = { url: "http://hl7.org/fhir/StructureDefinition/data-absent-reason", valueCode: "unknown" };
  const withoutOnset = change(source, "onsetDateTime", undefined);
  const unknown = convert(change(withoutOnset, "_onsetDateTime", { extension: [reason] }));
  const code = "https://ns.cascadeprotocol.org/codes/data-absent-reason/unknown";
  assert.deepEqual(unknown.absent, { "cascade:onsetDate": code });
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

test("AllergyIntolerance/reaction/manifestation/coding/system: only SNOMED CT codes are carried", () => {
  const icd = { system: "http://hl7.org/fhir/sid/icd-10", code: "R11.0" };
  const other = convert(change(source, "reaction", [{ manifestation: [{ coding: [icd] }] }]));
  assert.equal(other.version["cascade:reactionManifestationCode"], undefined);
});

test("AllergyIntolerance/reaction/severity: the first given is allergySeverity; a later one is reported", () => {
  assert.equal(source.reaction[0].severity, undefined);
  assert.deepEqual(version["cascade:allergySeverity"], [source.reaction[1].severity]);
  const repeated = { "fhirr4:allergyReactionSeverityRepeated": source.reaction[2].severity };
  assert.deepEqual(notes["/reaction/2/severity"], repeated);
});

// Beyond the list: what the vocabulary has no term for, reported at the place that holds it.

test("AllergyIntolerance/reaction/note/authorString and AllergyIntolerance/reaction/note/time are reported", () => {
  const timed = { ...source.reaction[0].note[0], time: "2015-06-02T10:00:00Z" };
  const signed = convert(change(source, "reaction[0].note", [timed, { authorString: "Dr Rao" }]), { facts });
  assert.deepEqual(signed.notes["/reaction/0/note/0/time"], { "fhirr4:noteAuthorAndTime": "/reaction/note/time" });
  const author = { "fhirr4:noteAuthorAndTime": "/reaction/note/authorString" };
  assert.deepEqual(signed.notes["/reaction/0/note/1/authorString"], author);
  assert.deepEqual(signed.version, version);
});

test("AllergyIntolerance/reaction/substance and AllergyIntolerance/reaction/exposureRoute are reported", () => {
  const substance = { text: "Bicillin injection" };
  const exposureRoute = { text: "Injected into the thigh" };
  const reaction = { ...source.reaction[0], substance, exposureRoute };
  const routed = convert(change(source, "reaction[0]", reaction), { facts });
  const notCarried = "fhirr4:allergyReactionMemberNotCarried";
  assert.deepEqual(routed.notes["/reaction/0/substance"], { [notCarried]: "Bicillin injection" });
  assert.deepEqual(routed.notes["/reaction/0/exposureRoute"], { [notCarried]: "Injected into the thigh" });
  assert.deepEqual(routed.version, version);
});

test("AllergyIntolerance/reaction/substance with no text holds its first coding display, else its first code", () => {
  const notCarried = "fhirr4:allergyReactionMemberNotCarried";
  const codeThenDisplays = [{ code: "1659263" }, { display: " " }, { display: "Penicillin G benzathine" }];
  const withDisplay = convert(change(source, "reaction[0].substance", { text: " ", coding: codeThenDisplays }));
  assert.deepEqual(withDisplay.notes["/reaction/0/substance"], { [notCarried]: "Penicillin G benzathine" });
  const onlyCodes = [{ display: " " }, { code: "1659263" }, { code: "7980" }];
  const withCode = convert(change(source, "reaction[0].substance", { text: " ", coding: onlyCodes }));
  assert.deepEqual(withCode.notes["/reaction/0/substance"], { [notCarried]: "1659263" });
});

test("AllergyIntolerance/reaction/exposureRoute with no text holds its first display, else its first code", () => {
  const onlyCodes = { coding: [{ display: " " }, { code: "78421000" }, { code: "34206005" }] };
  const withCode = convert(change(source, "reaction[1].exposureRoute", onlyCodes));
  const held = { "fhirr4:allergyReactionMemberNotCarried": "78421000" };
  assert.deepEqual(withCode.notes["/reaction/1/exposureRoute"], held);
});

test("AllergyIntolerance/reaction/description and AllergyIntolerance/reaction/onset are reported holding it", () => {
  const description = "Itching of the arms the next morning";
  const onset = "2015-06-01T09:30:00Z";
  const reaction = { ...source.reaction[1], description, onset };
  const described = convert(change(source, "reaction[1]", reaction), { facts });
  const notCarried = "fhirr4:allergyReactionMemberNotCarried";
  assert.deepEqual(described.notes["/reaction/1/description"], { [notCarried]: description });
  assert.deepEqual(described.notes["/reaction/1/onset"], { [notCarried]: onset });
  assert.deepEqual(described.version, version);
});

test("AllergyIntolerance/reaction/description that is blank is neither reported nor carried", () => {
  const blank = convert(change(source, "reaction[0].description", "   "), { facts });
  assert.equal(blank.notes["/reaction/0/description"], undefined);
  assert.deepEqual(blank.version, version);
});

test("AllergyIntolerance/reaction/substance with nothing in it is not reported; a later reaction's still is", () => {
  const systemOnly = { coding: [{ system: RXNORM }] };
  const emptied = change(source, "reaction[0].substance", systemOnly);
  const blank = convert(change(emptied, "reaction[1].substance", { text: "Penicillin" }), { facts });
  const held = { "fhirr4:allergyReactionMemberNotCarried": "Penicillin" };
  assert.equal(blank.notes["/reaction/0/substance"], undefined);
  assert.deepEqual(blank.notes["/reaction/1/substance"], held);
  assert.deepEqual(blank.version, version);
});

test("AllergyIntolerance/reaction/exposureRoute with nothing in it is neither reported nor carried", () => {
  const emptied = { text: " ", coding: [{ display: " " }] };
  const blank = convert(change(source, "reaction[0].exposureRoute", emptied), { facts });
  assert.equal(blank.notes["/reaction/0/exposureRoute"], undefined);
  assert.deepEqual(blank.version, version);
});

test("An AllergyIntolerance with no id is named by what it holds: same content, same record; other, another", () => {
  const unnamed = change(source, "id", undefined);
  assert.equal(convert(unnamed).record.id, convert(unnamed).record.id);
  assert.notEqual(convert(change(unnamed, "criticality", "high")).record.id, convert(unnamed).record.id);
});
