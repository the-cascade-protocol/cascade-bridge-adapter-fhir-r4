// How each field of a FHIR Condition is carried: a test for each field,
// its name starting with the field. `source` is converted once; a test that needs the document to
// differ converts a copy with that one place changed.
//
// The rows every kind of record has are tested here, once, for every kind: `id`, `meta` and
// `subject/reference`. `patient/reference` is tested with AllergyIntolerance.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { change, convert } from "./small-tests.mjs";

const source = JSON.parse(readFileSync(new URL("./condition.json", import.meta.url), "utf8"));
const facts = "fixtures/facts/meridian.ttl";
const { version, record, arrival, notes } = convert(source, { facts });
const SERVER = "https://fhir.meridian.example/api/FHIR/R4";
const SNOMED = "http://snomed.info/sct";
const CATEGORY = "http://terminology.hl7.org/CodeSystem/condition-category";
const ABSENT_REASON = { url: "http://hl7.org/fhir/StructureDefinition/data-absent-reason", valueCode: "unknown" };
const UNKNOWN = "https://ns.cascadeprotocol.org/codes/data-absent-reason/unknown";

test("Condition/id is the record's sourceRecordId, and the end of its sourceUrl", () => {
  assert.deepEqual(record["cascade:sourceRecordId"], [source.id]);
  assert.deepEqual(record["cascade:sourceUrl"], [`${SERVER}/Condition/${source.id}`]);
});

test("Condition/id names the record: another id, another record; the same id, other content, the same", () => {
  assert.notEqual(convert(change(source, "id", "another"), { facts }).record.id, record.id);
  assert.equal(convert(change(source, "onsetDateTime", "2020-01-01"), { facts }).record.id, record.id);
});

test("Condition/meta: versionId and lastUpdated are the arrival's pav:version and pav:lastUpdateOn", () => {
  assert.deepEqual(arrival["pav:version"], [source.meta.versionId]);
  assert.deepEqual(arrival["pav:lastUpdateOn"], [`${source.meta.lastUpdated}^^xsd:dateTime`]);
});

test("Condition/clinicalStatus/coding/code is clinicalStatus", () => {
  assert.deepEqual(version["cascade:clinicalStatus"], [source.clinicalStatus.coding[0].code]);
});

test("Condition/clinicalStatus/coding/system: a code of any other system is not carried, and is reported", () => {
  const other = convert(change(source, "clinicalStatus.coding[0].system", "http://example.org/statuses"), { facts });
  assert.equal(other.version["cascade:clinicalStatus"], undefined);
  const code = source.clinicalStatus.coding[0].code;
  assert.deepEqual(other.notes["/clinicalStatus/coding/0/code"], { "fhirr4:statusCodeOutsideItsSystem": code });
});

test("Condition/verificationStatus/coding/code is verificationStatus", () => {
  assert.deepEqual(version["cascade:verificationStatus"], [source.verificationStatus.coding[0].code]);
});

test("Condition/verificationStatus/coding/system: a code of any other system is not carried, and is reported", () => {
  const other = convert(change(source, "verificationStatus.coding[0].system", "http://example.org/statuses"), { facts });
  assert.equal(other.version["cascade:verificationStatus"], undefined);
  const code = source.verificationStatus.coding[0].code;
  assert.deepEqual(other.notes["/verificationStatus/coding/0/code"], { "fhirr4:statusCodeOutsideItsSystem": code });
});

test("Condition contained under a key, not in a list, is carried at /contained/ and the key, a refusal in it named there", () => {
  const keyed = change(source, "contained", {
    k: change(source, "clinicalStatus.coding[0].system", "http://example.org/statuses"),
  });
  const status = convert(keyed, { at: "/contained/k", facts }).version["cascade:verificationStatus"];
  assert.deepEqual(status, version["cascade:verificationStatus"]);
  const refused = { "fhirr4:statusCodeOutsideItsSystem": source.clinicalStatus.coding[0].code };
  assert.deepEqual(convert(keyed, { facts }).notes["/contained/k/clinicalStatus/coding/0/code"], refused);
});

test("Condition/category/coding/code: the first is conditionCategory; a later one is reported, not carried", () => {
  assert.equal(source.category.length, 2);
  assert.deepEqual(version["cascade:conditionCategory"], [source.category[0].coding[0].code]);
  const repeated = { "fhirr4:conditionOrAllergyCategoryRepeated": source.category[1].coding[0].code };
  assert.deepEqual(notes["/category/1"], repeated);
});

test("Condition/category/coding/system: a code of any other system is not carried; each such category is reported", () => {
  const others = [{ coding: [{ system: "http://example.org/c", code: "x1" }] }, { coding: [{ system: "http://example.org/c", code: "x2" }] }];
  const other = convert(change(source, "category", others), { facts });
  assert.equal(other.version["cascade:conditionCategory"], undefined);
  assert.deepEqual(other.notes["/category/0"], { "fhirr4:conditionCategoryOutsideConditionCategorySystem": "x1" });
  assert.deepEqual(other.notes["/category/1"], { "fhirr4:conditionCategoryOutsideConditionCategorySystem": "x2" });
});

test("Condition/code/extension: a data-absent-reason says why there is no conditionCode", () => {
  const coded = change(source, "code", { extension: [ABSENT_REASON], text: "Hypertension" });
  const unknown = convert(coded);
  assert.equal(unknown.version["cascade:conditionCode"], undefined);
  assert.deepEqual(unknown.absent, { "cascade:conditionCode": UNKNOWN });
});

test("Condition/code/coding/system: the code of a system the vocabulary has an IRI form for is a conditionCode", () => {
  assert.deepEqual(version["cascade:conditionCode"], [
    "http://snomed.info/id/38341003",
    "https://ns.cascadeprotocol.org/codes/icd10cm/I10",
  ]);
});

test("Condition/code/coding/system: the code of a system with no IRI form is a conditionCodeInOtherSystem", () => {
  const hospital = { system: "http://hospital.example.org/problems", code: "HTN-2" };
  const other = convert(change(source, "code.coding", [hospital]));
  assert.equal(other.version["cascade:conditionCode"], undefined);
  const typed = ["HTN-2^^http://hospital.example.org/problems"];
  assert.deepEqual(other.version["cascade:conditionCodeInOtherSystem"], typed);
});

test("Condition/code/coding/system: a coding with no system is not carried, and is reported at its code", () => {
  const unsystemed = convert(change(source, "code.coding", [{ code: "38341003" }]), { facts });
  assert.equal(unsystemed.version["cascade:conditionCode"], undefined);
  assert.deepEqual(unsystemed.notes["/code/coding/0/code"], { "fhirr4:codingNotCarried": "38341003" });
});

test("Condition/code/coding/system: a coding with a system and no code is not carried, reported at its system", () => {
  const uncoded = convert(change(source, "code.coding", [{ system: SNOMED }]), { facts });
  assert.equal(uncoded.version["cascade:conditionCode"], undefined);
  assert.deepEqual(uncoded.notes["/code/coding/0/system"], { "fhirr4:codingNotCarried": SNOMED });
});

test("Condition/code/coding/code is a conditionCode: the code's term in its system's table, without its blanks", () => {
  const padded = convert(change(source, "code.coding", [{ system: SNOMED, code: " 38341003 " }]));
  assert.deepEqual(padded.version["cascade:conditionCode"], ["http://snomed.info/id/38341003"]);
});

test("Condition/code/coding/code that is blank is not carried, and is reported at its code", () => {
  const blank = convert(change(source, "code.coding", [{ system: SNOMED, code: "  " }]), { facts });
  assert.equal(blank.version["cascade:conditionCode"], undefined);
  assert.deepEqual(blank.notes["/code/coding/0/code"], { "fhirr4:codingNotCarried": "  " });
});

test("Condition/code/coding/display is conditionName when there is no code/text: the first display", () => {
  const displayed = change(source, "code.coding", [
    { system: SNOMED, code: "38341003", display: "First display" },
    { system: SNOMED, code: "59621000", display: "Second display" },
  ]);
  const untexted = change(displayed, "code.text", undefined);
  assert.deepEqual(convert(untexted).version["cascade:conditionName"], ["First display"]);
  const firstWithout = change(untexted, "code.coding[0].display", undefined);
  assert.deepEqual(convert(firstWithout).version["cascade:conditionName"], ["Second display"]);
});

test("Condition/code/text is conditionName", () => {
  assert.deepEqual(version["cascade:conditionName"], [source.code.text]);
});

test("Condition/subject/reference links the condition to that patient's record", () => {
  const patient = convert({ resourceType: "Patient", id: source.subject.reference.split("/")[1] }, { facts });
  assert.deepEqual(version["cascade:patient"], [patient.record.id]);
});

const subjectUrl = (host) => `https://${host}/api/FHIR/R4/${source.subject.reference}`;
const userinfoUrl = subjectUrl("me@fhir.meridian.example");
const withUserinfo = convert(change(source, "subject.reference", userinfoUrl), { facts });

test("Condition/subject/reference as an absolute URL on the server's own address names the same patient", () => {
  const withPort = convert(change(source, "subject.reference", subjectUrl("FHIR.Meridian.example:443")), { facts });
  assert.deepEqual(withPort.version["cascade:patient"], version["cascade:patient"]);
});

test("Condition/subject/reference as an absolute URL with user information names no patient, reported at the reference", () => {
  assert.equal(withUserinfo.version["cascade:patient"], undefined);
  assert.deepEqual(withUserinfo.notes["/subject/reference"], { "fhirr4:referenceBaseRefused": userinfoUrl });
});

test("Condition/subject/reference to a Group, in a Bundle entry: no link, reported at the entry", () => {
  const toGroup = change(source, "subject.reference", "Group/g1");
  const bundle = { resourceType: "Bundle", type: "collection", entry: [{ resource: toGroup }] };
  const group = convert(bundle, { at: "/entry/0", facts });
  assert.equal(group.version["cascade:patient"], undefined);
  assert.deepEqual(group.notes["/resource/subject/reference"], { "fhirr4:referenceNotToAPatient": "Group/g1" });
});

// The date rule's tests: every table reads a date as Condition/onsetDateTime is read here.

test("Condition/onsetDateTime is onsetDate, typed by how precisely it was written", () => {
  assert.deepEqual(version["cascade:onsetDate"], [`${source.onsetDateTime}^^xsd:date`]);
  assert.equal(notes["/onsetDateTime"], undefined);
  const year = convert(change(source, "onsetDateTime", "2019"));
  assert.deepEqual(year.version["cascade:onsetDate"], ["2019^^xsd:gYear"]);
  const month = convert(change(source, "onsetDateTime", "2019-03"));
  assert.deepEqual(month.version["cascade:onsetDate"], ["2019-03^^xsd:gYearMonth"]);
});

test("Condition/onsetDateTime written to the minute is onsetDate padded to the second, what was written kept", () => {
  const minute = convert(change(source, "onsetDateTime", "2019-03-14T09:30Z"));
  assert.deepEqual(minute.version["cascade:onsetDate"], ["2019-03-14T09:30:00Z^^xsd:dateTime"]);
  const padded = minute.node(minute.version["cascade:paddedDateTime"]);
  assert.deepEqual(padded["cascade:paddedDateTimeProperty"], ["cascade:onsetDate"]);
  assert.deepEqual(padded["cascade:timeAsWritten"], ["2019-03-14T09:30Z"]);
});

test("Condition/onsetDateTime written to the minute with an offset keeps the offset", () => {
  const offset = convert(change(source, "onsetDateTime", "2026-05-01T09:30-05:00"));
  assert.deepEqual(offset.version["cascade:onsetDate"], ["2026-05-01T09:30:00-05:00^^xsd:dateTime"]);
});

test("Condition/onsetDateTime with a fraction of a second and an offset of +00:00 is written with Z", () => {
  const fraction = convert(change(source, "onsetDateTime", "2026-05-01T09:30:15.5+00:00"));
  assert.deepEqual(fraction.version["cascade:onsetDate"], ["2026-05-01T09:30:15.5Z^^xsd:dateTime"]);
});

test("Condition/onsetDateTime of a leap day is carried only in a leap year", () => {
  const leap = convert(change(source, "onsetDateTime", "2000-02-29"));
  assert.deepEqual(leap.version["cascade:onsetDate"], ["2000-02-29^^xsd:date"]);
  assert.equal(convert(change(source, "onsetDateTime", "1900-02-29")).version["cascade:onsetDate"], undefined);
});

test("Condition/onsetDateTime of the year 0000 is not carried", () => {
  assert.equal(convert(change(source, "onsetDateTime", "0000-01-01")).version["cascade:onsetDate"], undefined);
});

test("Condition/onsetDateTime written as an object, not a string, is not carried", () => {
  const object = convert(change(source, "onsetDateTime", { written: "2020-01-01" }));
  assert.equal(object.version["cascade:onsetDate"], undefined);
});

test("Condition/onsetDateTime with a time and no offset is carried with no zone, as written", () => {
  const unzoned = convert(change(source, "onsetDateTime", "2026-05-01T23:00:00"), { facts });
  assert.deepEqual(unzoned.version["cascade:onsetDate"], ["2026-05-01T23:00:00^^xsd:dateTime"]);
});

test("Condition/onsetDateTime with an hour of 24, a minute of 61 or a second of 60 is not carried", () => {
  for (const written of ["2026-05-01T24:00:00Z", "2026-05-01T09:61:00Z", "2026-05-01T23:59:60Z"]) {
    assert.equal(convert(change(source, "onsetDateTime", written)).version["cascade:onsetDate"], undefined, written);
  }
});

test("Condition/_onsetDateTime/extension: a data-absent-reason says why there is no onsetDate", () => {
  const withoutOnset = change(source, "onsetDateTime", undefined);
  const unknown = convert(change(withoutOnset, "_onsetDateTime", { extension: [ABSENT_REASON] }));
  assert.deepEqual(unknown.absent, { "cascade:onsetDate": UNKNOWN });
});

test("Condition/abatementDateTime is abatementDate", () => {
  assert.deepEqual(version["cascade:abatementDate"], [`${source.abatementDateTime}^^xsd:date`]);
});

test("Condition/_abatementDateTime/extension: a data-absent-reason says why there is no abatementDate", () => {
  const withoutAbatement = change(source, "abatementDateTime", undefined);
  const unknown = convert(change(withoutAbatement, "_abatementDateTime", { extension: [ABSENT_REASON] }));
  assert.deepEqual(unknown.absent, { "cascade:abatementDate": UNKNOWN });
});

test("Condition/note/text is addedNoteText, for every note", () => {
  assert.deepEqual(version["cascade:addedNoteText"], ["Controlled on medication.", "Review in spring."]);
});

// What the adapter chooses between, and what it reports and does not carry.

test("A Condition's onsetDateTime that is not a FHIR date is not carried, and is reported at its place", () => {
  const impossible = convert(change(source, "onsetDateTime", "2021-02-30"), { facts });
  assert.equal(impossible.version["cascade:onsetDate"], undefined);
  assert.deepEqual(impossible.notes["/onsetDateTime"], { "fhirr4:dateNotCarried": "2021-02-30" });
});

test("A Condition's abatementDateTime that is not a FHIR date is not carried, and is reported at its place", () => {
  const impossible = convert(change(source, "abatementDateTime", "2021-13-01"), { facts });
  assert.equal(impossible.version["cascade:abatementDate"], undefined);
  assert.deepEqual(impossible.notes["/abatementDateTime"], { "fhirr4:dateNotCarried": "2021-13-01" });
});

test("A Condition's code in data-absent-reason says why there is no conditionCode, and is no code", () => {
  const unknown = { system: "http://terminology.hl7.org/CodeSystem/data-absent-reason", code: "unknown" };
  const absent = convert(change(source, "code.coding", [unknown]));
  assert.equal(absent.version["cascade:conditionCode"], undefined);
  assert.deepEqual(absent.absent, { "cascade:conditionCode": UNKNOWN });
});

test("A Condition's code in v3 NullFlavor says why there is no conditionCode, as the source gave it", () => {
  const unknown = { system: "http://terminology.hl7.org/CodeSystem/v3-NullFlavor", code: "UNK" };
  const absent = convert(change(source, "code.coding", [unknown]));
  assert.deepEqual(absent.absent, { "cascade:conditionCode": "https://ns.cascadeprotocol.org/codes/nullflavor/UNK" });
});

test("A Condition's absent-reason code is no reason beside a real code: the real one is carried, the reason reported", () => {
  const unknown = { system: "http://terminology.hl7.org/CodeSystem/data-absent-reason", code: "unknown" };
  const beside = convert(change(source, "code.coding", [unknown, { system: SNOMED, code: "38341003" }]), { facts });
  assert.deepEqual(beside.version["cascade:conditionCode"], ["http://snomed.info/id/38341003"]);
  assert.deepEqual(beside.absent, {});
  assert.deepEqual(beside.notes["/code/coding/0/code"], { "fhirr4:absentReasonNotCarried": "unknown" });
  assert.deepEqual(beside.notes["/code/coding/0/system"], { "fhirr4:absentReasonNotCarried": unknown.system });
  const extended = convert(change(source, "code", { extension: [ABSENT_REASON], coding: [{ system: SNOMED, code: "38341003" }] }), { facts });
  assert.deepEqual(extended.notes["/code/extension/0/valueCode"], { "fhirr4:absentReasonNotCarried": "unknown" });
});

test("A Condition's data-absent-reason code that the system does not define is reported, not carried", () => {
  const dar = "http://terminology.hl7.org/CodeSystem/data-absent-reason";
  const undefinedReason = convert(change(source, "code.coding", [{ system: dar, code: "made-up" }]), { facts });
  assert.deepEqual(undefinedReason.absent, {});
  assert.deepEqual(undefinedReason.notes["/code/coding/0/code"], { "fhirr4:absentReasonNotCarried": "made-up" });
  assert.deepEqual(undefinedReason.notes["/code/coding/0/system"], { "fhirr4:absentReasonNotCarried": dar });
});

test("A Condition's date absent for a reason the system does not define is reported, not carried", () => {
  const withoutAbatement = change(source, "abatementDateTime", undefined);
  const made = { ...ABSENT_REASON, valueCode: "never-said" };
  const undefinedReason = convert(change(withoutAbatement, "_abatementDateTime", { extension: [made] }), { facts });
  assert.deepEqual(undefinedReason.absent, {});
  const reported = { "fhirr4:absentReasonNotCarried": "never-said" };
  assert.deepEqual(undefinedReason.notes["/_abatementDateTime/extension/0/valueCode"], reported);
});

test("A Condition's code in a system written as its OID or by another name is read as that system", () => {
  const oid = { system: "URN:OID:2.16.840.1.113883.6.96", code: "44054006" };
  const otherName = { system: "http://terminology.hl7.org/CodeSystem/icd10CM", code: "E11.9" };
  const icd9 = { system: "urn:oid:2.16.840.1.113883.6.103", code: "250.00" };
  const written = convert(change(source, "code.coding", [oid, otherName, icd9]));
  assert.deepEqual(written.version["cascade:conditionCode"], [
    "http://snomed.info/id/44054006",
    "https://ns.cascadeprotocol.org/codes/icd10cm/E11.9",
    "https://ns.cascadeprotocol.org/codes/icd9cm/250.00",
  ]);
});

test("A Condition's coding whose system is no absolute URI is not carried, reported at its code and its system", () => {
  const listed = convert(change(source, "code.coding", [{ system: "meridian-problem-list", code: "DM2" }]), { facts });
  assert.equal(listed.version["cascade:conditionCode"], undefined);
  assert.equal(listed.version["cascade:conditionCodeInOtherSystem"], undefined);
  assert.deepEqual(listed.notes["/code/coding/0/code"], { "fhirr4:codingNotCarried": "DM2" });
  assert.deepEqual(listed.notes["/code/coding/0/system"], { "fhirr4:codingNotCarried": "meridian-problem-list" });
});

test("A Condition's category later than the first that has a carried coding is carried; the first is reported", () => {
  const other = { coding: [{ system: "http://example.org/c", code: "x1" }] };
  const later = convert(change(source, "category", [other, source.category[1]]), { facts });
  assert.deepEqual(later.version["cascade:conditionCategory"], [source.category[1].coding[0].code]);
  assert.deepEqual(later.notes["/category/0"], { "fhirr4:conditionOrAllergyCategoryRepeated": "x1" });
});

test("A Condition's category after the first, with a coding of another system, is reported with that code", () => {
  const diagnosis = { coding: [{ system: SNOMED, code: "439401001", display: "Diagnosis" }], text: "Diagnosis" };
  const later = convert(change(source, "category", [source.category[0], diagnosis]), { facts });
  assert.deepEqual(later.version["cascade:conditionCategory"], [source.category[0].coding[0].code]);
  assert.deepEqual(later.notes["/category/1"], { "fhirr4:conditionOrAllergyCategoryRepeated": "439401001" });
});

test("A Condition's category given as text alone is not carried, and is reported holding its text", () => {
  const texted = convert(change(source, "category", [{ text: "Problem" }]), { facts });
  assert.equal(texted.version["cascade:conditionCategory"], undefined);
  assert.deepEqual(texted.notes["/category/0"], { "fhirr4:conditionCategoryOutsideConditionCategorySystem": "Problem" });
});

test("A Condition's category text beside a coding is that coding's label, and is not reported", () => {
  const coding = source.category[0].coding;
  const labelled = convert(change(source, "category", [{ coding, text: "Problem" }]), { facts });
  assert.equal(labelled.notes["/category/0/text"], undefined);
});

test("A Condition's identifier is not carried, and is reported holding its value", () => {
  const identified = convert(change(source, "identifier", [{ system: "urn:oid:1.2.3.4", value: "ID-77" }]), { facts });
  assert.deepEqual(identified.version, version);
  assert.deepEqual(identified.notes["/identifier/0"], { "fhirr4:businessIdentifierNotCarried": "ID-77" });
});

const ASSERTED = "http://hl7.org/fhir/StructureDefinition/condition-assertedDate";
const asserted = (...times) => convert(change(source, "extension", times.map((valueDateTime) => ({ url: ASSERTED, valueDateTime }))), { facts });

test("Condition/extension condition-assertedDate is assertedDate, typed by how precisely it was written", () => {
  assert.deepEqual(asserted("2021-11-05").version["cascade:assertedDate"], ["2021-11-05^^xsd:date"]);
  assert.deepEqual(asserted("2021-11").version["cascade:assertedDate"], ["2021-11^^xsd:gYearMonth"]);
});

test("Condition/extension condition-assertedDate: times that differ, or are no date, are reported and none is carried", () => {
  const two = asserted("2021-11-05", "2021-11-06");
  assert.equal(two.version["cascade:assertedDate"], undefined);
  assert.deepEqual(two.notes["/extension/1/valueDateTime"], { "fhirr4:assertedDateTimesDiffer": "2021-11-06" });
  const impossible = asserted("2021-02-30");
  assert.equal(impossible.version["cascade:assertedDate"], undefined);
  assert.deepEqual(impossible.notes["/extension/0/valueDateTime"], { "fhirr4:dateNotCarried": "2021-02-30" });
});

test("Condition/extension condition-assertedDate with no valueDateTime is reported", () => {
  const empty = convert(change(source, "extension", [{ url: ASSERTED }]), { facts });
  assert.equal(empty.version["cascade:assertedDate"], undefined);
  assert.deepEqual(empty.notes["/extension/0"], { "fhirr4:extensionWithoutDateTime": ASSERTED });
});

test("Condition/recordedDate is recordedDate, typed by how precisely it was written", () => {
  const recorded = convert(change(source, "recordedDate", "2022-01-01"), { facts });
  assert.deepEqual(recorded.version["cascade:recordedDate"], ["2022-01-01^^xsd:date"]);
  assert.equal(recorded.notes["/recordedDate"], undefined);
  const year = convert(change(source, "recordedDate", "2022"));
  assert.deepEqual(year.version["cascade:recordedDate"], ["2022^^xsd:gYear"]);
});

test("Condition/recordedDate written to the minute keeps what was written on its padded node", () => {
  const minute = convert(change(source, "recordedDate", "2022-01-01T09:30Z"));
  assert.deepEqual(minute.version["cascade:recordedDate"], ["2022-01-01T09:30:00Z^^xsd:dateTime"]);
  const padded = minute.node(minute.version["cascade:paddedDateTime"]);
  assert.deepEqual(padded["cascade:paddedDateTimeProperty"], ["cascade:recordedDate"]);
  assert.deepEqual(padded["cascade:timeAsWritten"], ["2022-01-01T09:30Z"]);
});

test("Condition/_recordedDate/extension: a data-absent-reason says why there is no recordedDate", () => {
  const unknown = convert(change(change(source, "recordedDate", undefined), "_recordedDate", { extension: [ABSENT_REASON] }));
  assert.equal(unknown.version["cascade:recordedDate"], undefined);
  assert.deepEqual(unknown.absent, { "cascade:recordedDate": UNKNOWN });
  const written = change(source, "recordedDate", "2022-01-01");
  assert.deepEqual(convert(change(written, "_recordedDate", { extension: [ABSENT_REASON] })).absent, {});
});

test("A Condition's recordedDate that is not a FHIR date is not carried, and is reported at its place", () => {
  const impossible = convert(change(source, "recordedDate", "2022-02-30"), { facts });
  assert.equal(impossible.version["cascade:recordedDate"], undefined);
  assert.deepEqual(impossible.notes["/recordedDate"], { "fhirr4:dateNotCarried": "2022-02-30" });
});

test("A Condition with no id is named by what it holds: same content, same record; other, another", () => {
  const unnamed = change(source, "id", undefined);
  assert.equal(convert(unnamed).record.id, convert(unnamed).record.id);
  assert.notEqual(convert(change(unnamed, "onsetDateTime", "2020-01-01")).record.id, convert(unnamed).record.id);
});

test("A Condition with no id is named by its narrative too: only the narrative differs, another record", () => {
  const unnamed = change(source, "id", undefined);
  assert.notEqual(convert(change(unnamed, "text.div", "<div>Other</div>")).record.id, convert(unnamed).record.id);
});

test("A Condition fetched again, its meta changed, is the same record", () => {
  assert.equal(convert(change(source, "meta.versionId", "99"), { facts }).record.id, record.id);
});
