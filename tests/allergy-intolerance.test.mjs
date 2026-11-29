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

test("AllergyIntolerance/id is the record's sourceRecordId, and the end of its sourceUrl", () => {
  assert.deepEqual(record["cascade:sourceRecordId"], [source.id]);
  assert.deepEqual(record["cascade:sourceUrl"], [`${SERVER}/AllergyIntolerance/${source.id}`]);
});

test("AllergyIntolerance/id names the record: another id is another record, the same id the same one", () => {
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
  assert.deepEqual(version["cascade:allergyCategory"], [source.category[0]]);
  assert.deepEqual(notes["/category/1"], { "fhirr4:conditionOrAllergyCategoryRepeated": source.category[1] });
});

test("AllergyIntolerance/criticality is allergyCriticality", () => {
  assert.deepEqual(version["cascade:allergyCriticality"], [source.criticality]);
});

test("AllergyIntolerance/code/coding/code is an allergenCode: the code's term in its system's table", () => {
  const [rxnorm, snomed] = source.code.coding;
  assert.deepEqual(version["cascade:allergenCode"], [`http://snomed.info/id/${snomed.code}`, `https://ns.cascadeprotocol.org/codes/rxnorm/${rxnorm.code}`]);
});

test("AllergyIntolerance/code/coding/system: only RxNorm and SNOMED CT codes are carried", () => {
  const other = convert(change(source, "code.coding", [{ system: "http://hl7.org/fhir/sid/ndc", code: "0054-0156" }]));
  assert.equal(other.version["cascade:allergenCode"], undefined);
});

test("AllergyIntolerance/code/coding/display is allergenName when there is no code/text: the first display there is", () => {
  const untexted = change(source, "code.text", undefined);
  assert.deepEqual(convert(untexted).version["cascade:allergenName"], [source.code.coding[0].display]);
  assert.deepEqual(convert(change(untexted, "code.coding[0].display", undefined)).version["cascade:allergenName"], [source.code.coding[1].display]);
});

test("AllergyIntolerance/code/text is allergenName", () => {
  assert.deepEqual(version["cascade:allergenName"], [source.code.text]);
});

test("AllergyIntolerance/patient/reference links the allergy to that patient's record", () => {
  const patient = convert({ resourceType: "Patient", id: source.patient.reference.split("/")[1] }, { facts });
  assert.deepEqual(version["cascade:patient"], [patient.record.id]);
});

test("AllergyIntolerance/patient/reference to what is no Patient links nothing, and is reported", () => {
  const group = convert({ resourceType: "Bundle", type: "collection", entry: [{ resource: change(source, "patient.reference", "Group/g1") }] }, { at: "/entry/0", facts });
  assert.equal(group.version["cascade:patient"], undefined);
  assert.deepEqual(group.notes["/resource/patient/reference"], { "fhirr4:referenceNotToAPatient": "Group/g1" });
});

test("AllergyIntolerance/onsetDateTime is onsetDate, typed by how precisely it was written, a time to the minute padded to the second", () => {
  assert.deepEqual(version["cascade:onsetDate"], [`${source.onsetDateTime}^^xsd:date`]);
  assert.deepEqual(convert(change(source, "onsetDateTime", "2019")).version["cascade:onsetDate"], ["2019^^xsd:gYear"]);
  assert.deepEqual(convert(change(source, "onsetDateTime", "2019-03-14T09:30Z")).version["cascade:onsetDate"], ["2019-03-14T09:30:00Z^^xsd:dateTime"]);
});

test("AllergyIntolerance/_onsetDateTime/extension: a data-absent-reason says why there is no onsetDate", () => {
  const reason = { url: "http://hl7.org/fhir/StructureDefinition/data-absent-reason", valueCode: "unknown" };
  const unknown = convert(change(change(source, "onsetDateTime", undefined), "_onsetDateTime", { extension: [reason] }));
  assert.deepEqual(unknown.absent, { "cascade:onsetDate": `https://ns.cascadeprotocol.org/codes/data-absent-reason/${reason.valueCode}` });
});

test("AllergyIntolerance/note/text and AllergyIntolerance/reaction/note/text are both addedNoteText", () => {
  const [first, second] = source.reaction;
  assert.deepEqual(version["cascade:addedNoteText"], [source.note[0].text, first.note[0].text, second.note[0].text].sort());
});

test("AllergyIntolerance/reaction/note/text that is blank is not carried", () => {
  const blank = convert(change(source, "reaction[0].note[0].text", "  "));
  assert.deepEqual(blank.version["cascade:addedNoteText"], [source.note[0].text, source.reaction[1].note[0].text].sort());
});

test("AllergyIntolerance/reaction/note/authorString and AllergyIntolerance/reaction/note/time are reported, not carried, on a note with text or without", () => {
  const signed = convert(change(source, "reaction[0].note", [{ ...source.reaction[0].note[0], time: "2015-06-02T10:00:00Z" }, { authorString: "Dr Rao" }]), { facts });
  assert.deepEqual(signed.notes, { ...notes, "/reaction/0/note/0/time": { "fhirr4:noteAuthorAndTime": "/reaction/note/time" }, "/reaction/0/note/1/authorString": { "fhirr4:noteAuthorAndTime": "/reaction/note/authorString" } });
  assert.deepEqual(signed.version, version);
});

test("AllergyIntolerance/reaction/manifestation/text is reactionManifestationText, for every reaction", () => {
  const texts = source.reaction.flatMap((reaction) => reaction.manifestation.map((manifestation) => manifestation.text));
  assert.deepEqual(version["cascade:reactionManifestationText"], texts.sort());
});

test("AllergyIntolerance/reaction/manifestation/coding/code is a reactionManifestationCode, for every reaction", () => {
  const [first, second] = source.reaction;
  assert.deepEqual(version["cascade:reactionManifestationCode"], [`http://snomed.info/id/${second.manifestation[0].coding[0].code}`, `http://snomed.info/id/${first.manifestation[0].coding[0].code}`]);
});

test("AllergyIntolerance/reaction/manifestation/coding/system: only SNOMED CT codes are carried", () => {
  const icd = convert(change(source, "reaction", [{ manifestation: [{ coding: [{ system: "http://hl7.org/fhir/sid/icd-10", code: "R11.0" }] }] }]));
  assert.equal(icd.version["cascade:reactionManifestationCode"], undefined);
});

test("AllergyIntolerance/reaction/severity: the first reaction that has one gives allergySeverity; a later one is reported", () => {
  assert.equal(source.reaction[0].severity, undefined);
  assert.deepEqual(version["cascade:allergySeverity"], [source.reaction[1].severity]);
  assert.deepEqual(notes["/reaction/2/severity"], { "fhirr4:allergyReactionSeverityRepeated": source.reaction[2].severity });
});

// Beyond the list: what the vocabulary has no term for, reported at the place that holds it.

test("AllergyIntolerance/reaction/substance and AllergyIntolerance/reaction/exposureRoute are reported holding their text, not carried", () => {
  const routed = convert(change(source, "reaction[0]", { ...source.reaction[0], substance: { text: "Bicillin injection" }, exposureRoute: { text: "Injected into the thigh" } }), { facts });
  assert.deepEqual(routed.notes, { ...notes, "/reaction/0/substance": { "fhirr4:allergyReactionMemberNotCarried": "Bicillin injection" }, "/reaction/0/exposureRoute": { "fhirr4:allergyReactionMemberNotCarried": "Injected into the thigh" } });
  assert.deepEqual(routed.version, version);
});

test("AllergyIntolerance/reaction/substance and AllergyIntolerance/reaction/exposureRoute with no text hold the first display a coding holds, else the first code", () => {
  const coded = convert(change(change(source, "reaction[0].substance", { text: " ", coding: [{ code: "1659263" }, { display: " " }, { display: "Penicillin G benzathine" }] }), "reaction[1].exposureRoute", { coding: [{ display: " " }, { code: "78421000" }, { code: "34206005" }] }));
  assert.deepEqual(coded.notes["/reaction/0/substance"], { "fhirr4:allergyReactionMemberNotCarried": "Penicillin G benzathine" });
  assert.deepEqual(coded.notes["/reaction/1/exposureRoute"], { "fhirr4:allergyReactionMemberNotCarried": "78421000" });
});

test("AllergyIntolerance/reaction/description and AllergyIntolerance/reaction/onset are reported holding what they say, not carried", () => {
  const described = convert(change(source, "reaction[1]", { ...source.reaction[1], description: "Itching of the arms the next morning", onset: "2015-06-01T09:30:00Z" }), { facts });
  assert.deepEqual(described.notes, { ...notes, "/reaction/1/description": { "fhirr4:allergyReactionMemberNotCarried": "Itching of the arms the next morning" }, "/reaction/1/onset": { "fhirr4:allergyReactionMemberNotCarried": "2015-06-01T09:30:00Z" } });
  assert.deepEqual(described.version, version);
});

test("AllergyIntolerance/reaction members with nothing in them are neither reported nor carried, and do not keep a later reaction's from being reported", () => {
  const empty = { description: "   ", substance: { coding: [{ system: "http://www.nlm.nih.gov/research/umls/rxnorm" }] }, exposureRoute: { text: " ", coding: [{ display: " " }] }, note: [...source.reaction[0].note, { text: " " }] };
  const blank = convert(change(change(source, "reaction[0]", { ...source.reaction[0], ...empty }), "reaction[1].substance", { text: "Penicillin" }), { facts });
  assert.deepEqual([blank.notes, blank.version], [{ ...notes, "/reaction/1/substance": { "fhirr4:allergyReactionMemberNotCarried": "Penicillin" } }, version]);
});

test("An AllergyIntolerance with no id is named by what it holds: the same content is the same record, any other is another", () => {
  const unnamed = change(source, "id", undefined);
  assert.equal(convert(unnamed).record.id, convert(unnamed).record.id);
  assert.notEqual(convert(change(unnamed, "criticality", "high")).record.id, convert(unnamed).record.id);
});
