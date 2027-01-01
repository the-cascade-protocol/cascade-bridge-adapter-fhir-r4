// How each field of a FHIR Condition is carried: a test for each field,
// its name starting with the field. `source` is converted once; a test that needs the document to
// differ converts a copy with that one place changed.
//
// The rows every kind of record has are tested here, once, for every kind: `id`, `meta` and
// `subject/reference`. `patient/reference` is tested with AllergyIntolerance.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { change, convert, notCarried } from "./small-tests.mjs";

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

// HL7's maps of each status list from STU3 to R4 give every code but `unknown` the same code: the ConceptMaps
// `R3-ConditionClinical-R4-ConditionClinical` and `R3-ConditionVerStatus-R4-ConditionVerStatus` of
// github.com/HL7/fhir-cross-version, commit 8113cd23, read 2027-01-01. `relapse` is DSTU2's alone, and no map has it.
test("Condition/clinicalStatus/coding/system: a code under the address FHIR gave it before R4 is R4's code", () => {
  for (const code of ["active", "recurrence", "inactive", "remission", "resolved"]) {
    const earlier = convert(change(source, "clinicalStatus", { coding: [{ system: "http://hl7.org/fhir/condition-clinical", code }] }), { facts });
    assert.deepEqual(earlier.version["cascade:clinicalStatus"], [code]);
    assert.equal(earlier.notes["/clinicalStatus/coding/0/code"], undefined, code);
  }
  for (const code of ["relapse", "gone"]) {
    const earlier = convert(change(source, "clinicalStatus", { coding: [{ system: "http://hl7.org/fhir/condition-clinical", code }] }), { facts });
    assert.equal(earlier.version["cascade:clinicalStatus"], undefined, code);
    assert.deepEqual(earlier.notes["/clinicalStatus/coding/0/code"], { "fhirr4:statusCodeOutsideItsSystem": code });
  }
});

test("Condition/verificationStatus/coding/system: a code under the address FHIR gave it before R4 is R4's code", () => {
  for (const code of ["provisional", "differential", "confirmed", "refuted", "entered-in-error"]) {
    const earlier = convert(change(source, "verificationStatus", { coding: [{ system: "http://hl7.org/fhir/condition-ver-status", code }] }), { facts });
    assert.deepEqual(earlier.version["cascade:verificationStatus"], [code]);
    assert.equal(earlier.notes["/verificationStatus/coding/0/code"], undefined, code);
  }
  for (const code of ["unknown", "unconfirmed"]) {
    const earlier = convert(change(source, "verificationStatus", { coding: [{ system: "http://hl7.org/fhir/condition-ver-status", code }] }), { facts });
    assert.equal(earlier.version["cascade:verificationStatus"], undefined, code);
    assert.deepEqual(earlier.notes["/verificationStatus/coding/0/code"], { "fhirr4:statusCodeOutsideItsSystem": code });
  }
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

test("Condition/category/coding/code: every condition category is a conditionCategory", () => {
  assert.deepEqual(version["cascade:conditionCategory"], ["encounter-diagnosis", "problem-list-item"]);
  assert.equal(notes["/category/1"], undefined);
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

test("A Condition's category of another system beside a carried one is reported, not carried", () => {
  const other = { coding: [{ system: "http://example.org/c", code: "x1" }] };
  const later = convert(change(source, "category", [other, source.category[1]]), { facts });
  assert.deepEqual(later.version["cascade:conditionCategory"], [source.category[1].coding[0].code]);
  assert.deepEqual(later.notes["/category/0"], { "fhirr4:conditionCategoryOutsideConditionCategorySystem": "x1" });
});

test("A Condition's category coding of another system, beside a carried coding, is reported at the coding", () => {
  const coding = [source.category[0].coding[0], { system: SNOMED, code: "439401001" }];
  const both = convert(change(source, "category", [{ coding }]), { facts });
  assert.deepEqual(both.version["cascade:conditionCategory"], [coding[0].code]);
  const reported = { "fhirr4:conditionCategoryOutsideConditionCategorySystem": "439401001" };
  assert.deepEqual(both.notes["/category/0/coding/1"], reported);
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

test("Condition/identifier is a dcterms:identifier typed by its system, for every identifier", () => {
  const identifiers = [{ system: "urn:oid:1.2.3.4", value: "ID-77" }, { system: "http://example.org/ids", value: "B-2" }];
  const identified = convert(change(source, "identifier", identifiers), { facts });
  assert.deepEqual(identified.version["dcterms:identifier"], ["B-2^^http://example.org/ids", "ID-77^^urn:oid:1.2.3.4"]);
  assert.equal(identified.notes["/identifier/0"], undefined);
});

test("Condition/identifier with no system, or none that is an absolute URI, or no value is reported, not written", () => {
  const identifiers = [{ value: "ID-77" }, { system: "local", value: "ID-78" }, { system: "http://example.org/ids" }, "ID-79"];
  const identified = convert(change(source, "identifier", identifiers), { facts });
  assert.equal(identified.version["dcterms:identifier"], undefined);
  const gap = "fhirr4:businessIdentifierNotCarried";
  assert.deepEqual(identified.notes["/identifier/0"], { [gap]: "ID-77" });
  assert.deepEqual(identified.notes["/identifier/1"], { [gap]: "ID-78" });
  assert.deepEqual(identified.notes["/identifier/2"], { [gap]: "http://example.org/ids" });
  assert.deepEqual(identified.notes["/identifier/3"], { [gap]: "ID-79" });
});

test("Condition/identifier: two conditions that differ only in it stay two versions of the record", () => {
  const numbered = (value) => convert(change(source, "identifier", [{ system: "urn:example", value }]), { facts });
  assert.notEqual(numbered("1").version.id, numbered("2").version.id);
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

const UNREAD = "fhirr4:elementNotRead";
const nodesOf = (made, term) => (made.version[term] ?? []).map((name) => made.node(name));
const without = (document, name) => change(document, name, undefined);
const undated = without(without(source, "onsetDateTime"), "abatementDateTime");
const UCUM = "http://unitsofmeasure.org";
const years = (value) => ({ value, unit: "a", system: UCUM, code: "a" });

test("Condition/category/coding/code of US Core's health-concern and screening assessments is a conditionCategory", () => {
  const usCore = "http://hl7.org/fhir/us/core/CodeSystem/";
  const categories = [
    { coding: [{ system: `${usCore}condition-category`, code: "health-concern" }] },
    { coding: [{ system: `${usCore}us-core-category`, code: "sdoh" }] },
    { coding: [{ system: `${usCore}us-core-category`, code: "clinical-test" }] },
  ];
  const made = convert(change(source, "category", categories), { facts });
  assert.deepEqual(made.version["cascade:conditionCategory"], ["health-concern", "sdoh"]);
  const reported = { "fhirr4:conditionCategoryOutsideConditionCategorySystem": "clinical-test" };
  assert.deepEqual(made.notes["/category/2"], reported);
});

test("Condition/severity is conditionSeverityText and conditionSeverityCode", () => {
  const severity = { coding: [{ system: SNOMED, code: "24484000", display: "Severe" }] };
  const made = convert(change(source, "severity", severity), { facts });
  assert.deepEqual(made.version["cascade:conditionSeverityText"], ["Severe"]);
  assert.deepEqual(made.version["cascade:conditionSeverityCode"], ["http://snomed.info/id/24484000"]);
});

test("Condition/severity of a system with no IRI form is a conditionSeverityCodeInOtherSystem", () => {
  const severity = { coding: [{ system: "http://example.org/severity", code: "3" }] };
  const made = convert(change(source, "severity", severity), { facts });
  assert.deepEqual(made.version["cascade:conditionSeverityCodeInOtherSystem"], ["3^^http://example.org/severity"]);
});

test("Condition/bodySite is bodySiteText and bodySiteCode, for every site", () => {
  const sites = [{ coding: [{ system: SNOMED, code: "368208006" }], text: "Left arm" }, { text: "Right hand" }];
  const made = convert(change(source, "bodySite", sites), { facts });
  assert.deepEqual(made.version["cascade:bodySiteText"], ["Left arm", "Right hand"]);
  assert.deepEqual(made.version["cascade:bodySiteCode"], ["http://snomed.info/id/368208006"]);
});

test("Condition/stage is a stage node: its summary, its type and each assessment's record", () => {
  const stage = {
    summary: { text: "Stage 2", coding: [{ system: SNOMED, code: "258219007" }] },
    type: { text: "Clinical stage" },
    assessment: [{ reference: "Observation/o1" }, { reference: "DiagnosticReport/r1" }],
  };
  const made = convert(change(source, "stage", [stage]), { facts });
  const [node] = nodesOf(made, "cascade:stage");
  assert.deepEqual(node["cascade:stageSummaryText"], ["Stage 2"]);
  assert.deepEqual(node["cascade:stageSummaryCode"], ["http://snomed.info/id/258219007"]);
  assert.deepEqual(node["cascade:stageTypeText"], ["Clinical stage"]);
  assert.equal(node["cascade:stageAssessment"].length, 2);
  assert.ok(node["cascade:stageAssessment"].every((link) => link.startsWith("urn:uuid:")));
});

test("Condition/stage and Condition/evidence: two conditions that differ only in them stay two versions", () => {
  for (const [name, value] of [["stage", "summary"], ["evidence", "code"]]) {
    const said = (text) => (value === "code" ? [{ code: [{ text }] }] : [{ summary: { text } }]);
    const [one, other] = ["I", "II"].map((text) => convert(change(source, name, said(text)), { facts }));
    assert.notEqual(one.version.id, other.version.id, name);
  }
});

test("Condition/evidence is an evidence node: each code, and each detail's record of any kind", () => {
  const evidence = [{ code: [{ text: "Raised pressure" }, { text: "Headache" }], detail: [{ reference: "Observation/o1" }, { reference: "Procedure/p1" }] }];
  const made = convert(change(source, "evidence", evidence), { facts });
  const [node] = nodesOf(made, "cascade:evidence");
  assert.deepEqual(node["cascade:evidenceText"], ["Headache", "Raised pressure"]);
  assert.equal(node["cascade:evidenceDetail"].length, 2);
});

test("Condition/evidence/detail is written to a resource with no table that is contained or an entry", () => {
  const contained = [{ resourceType: "ServiceRequest", id: "sr1", status: "active" }];
  const document = change(change(source, "contained", contained), "evidence", [{ detail: [{ reference: "#sr1" }] }]);
  const inside = convert(document, { facts });
  assert.equal(nodesOf(inside, "cascade:evidence")[0]["cascade:evidenceDetail"].length, 1);
  assert.equal(inside.notes["/evidence/0/detail/0/reference"], undefined);
  const urn = "urn:uuid:5d0f5f0e-2a6c-4c1e-9b1a-000000000002";
  const bundle = { resourceType: "Bundle", type: "collection", entry: [
    { resource: { ...source, evidence: [{ detail: [{ reference: urn }] }] } },
    { fullUrl: urn, resource: { resourceType: "QuestionnaireResponse", id: "q1", status: "completed" } },
  ] };
  const held = convert(bundle, { at: "/entry/0", facts });
  assert.equal(nodesOf(held, "cascade:evidence")[0]["cascade:evidenceDetail"].length, 1);
  assert.equal(held.notes["/evidence/0/detail/0/reference"], undefined);
});

test("Condition/evidence/detail that resolves to nothing is reported, and no link is written", () => {
  for (const reference of ["#none", "urn:uuid:5d0f5f0e-2a6c-4c1e-9b1a-000000000003"]) {
    const made = convert(change(source, "evidence", [{ detail: [{ reference }] }]), { facts });
    assert.equal(made.version["cascade:evidence"], undefined, reference);
    assert.deepEqual(made.notes["/evidence/0/detail/0/reference"], { "fhirr4:linkedRecordNotNamed": reference });
  }
});

test("A contained resource of a kind with no table is told as not carried", () => {
  const contained = [{ resourceType: "ServiceRequest", id: "sr1", status: "active" }];
  const left = notCarried(change(source, "contained", contained), { facts });
  assert.deepEqual(left.ServiceRequest, { count: 1, first: "/contained/0" });
});

for (const [prefix, name] of [["onset", "onset"], ["abatement", "abatement"]]) {
  const Name = name[0].toUpperCase() + name.slice(1);
  const dated = (member, value) => convert(change(undated, `${prefix}${member}`, value), { facts });

  test(`Condition/${prefix}Age is an ageAt${Name} quantity node`, () => {
    const made = dated("Age", { ...years(42), comparator: ">" });
    const [age] = nodesOf(made, `cascade:ageAt${Name}`);
    assert.deepEqual(age["cascade:decimalValue"], ["42^^xsd:decimal"]);
    assert.deepEqual(age["cascade:ucumUnit"], ["a"]);
    assert.deepEqual(age["cascade:quantityComparator"], [">"]);
  });

  test(`Condition/${prefix}Range is the ageAt${Name}RangeLow and RangeHigh nodes`, () => {
    const made = dated("Range", { low: years(40), high: years(50) });
    assert.deepEqual(nodesOf(made, `cascade:ageAt${Name}RangeLow`)[0]["cascade:decimalValue"], ["40^^xsd:decimal"]);
    assert.deepEqual(nodesOf(made, `cascade:ageAt${Name}RangeHigh`)[0]["cascade:decimalValue"], ["50^^xsd:decimal"]);
  });

  test(`Condition/${prefix}Period is ${name}PeriodStart and ${name}PeriodEnd, typed as written`, () => {
    const made = dated("Period", { start: "2020", end: "2021-03" });
    assert.deepEqual(made.version[`cascade:${name}PeriodStart`], ["2020^^xsd:gYear"]);
    assert.deepEqual(made.version[`cascade:${name}PeriodEnd`], ["2021-03^^xsd:gYearMonth"]);
  });

  test(`Condition/${prefix}String is ${name}Text`, () => {
    const made = dated("String", "in childhood");
    assert.deepEqual(made.version[`cascade:${name}Text`], ["in childhood"]);
  });

  test(`Condition/${prefix}[x] of a wrong JSON type, or empty, is reported and writes no node`, () => {
    for (const [member, value, at] of [
      ["Age", {}, ""], ["Age", "42", ""], ["Age", { unit: "a" }, ""], ["Range", {}, ""], ["Range", { low: {} }, "/low"],
      ["Period", {}, ""], ["Period", "2020", ""], ["Period", { start: 2020 }, "/start"], ["String", "  ", ""], ["String", 7, ""],
    ]) {
      const made = dated(member, value);
      assert.ok(made.notes[`/${prefix}${member}${at}`], `${member} ${JSON.stringify(value)}`);
      assert.deepEqual(made.version, convert(undated, { facts }).version, `${member} ${JSON.stringify(value)}`);
    }
  });
}

test("Condition/onsetRange/low with a comparator is reported, and no node is written", () => {
  const made = convert(change(undated, "onsetRange", { low: { ...years(40), comparator: "<" } }), { facts });
  assert.equal(made.version["cascade:ageAtOnsetRangeLow"], undefined);
  assert.deepEqual(made.notes["/onsetRange/low/comparator"], { "fhirr4:ageNotCarried": "<" });
});

test("Condition/note/text of a wrong JSON type, or empty, is reported and writes no addedNoteText", () => {
  for (const [note, at] of [[{ text: 7 }, "/note/0/text"], [{ text: " " }, "/note/0/text"], [{}, "/note/0"], ["said", "/note/0"]]) {
    const made = convert(change(source, "note", [note]), { facts });
    assert.equal(made.version["cascade:addedNoteText"], undefined);
    assert.ok(made.notes[at]?.[UNREAD] !== undefined || at in made.notes, JSON.stringify(note));
  }
  for (const note of [[], "said", {}]) assert.ok("/note" in convert(change(source, "note", note), { facts }).notes);
});

test("Condition's coded fields of a wrong JSON type, or empty, are reported and write no node", () => {
  const empty = convert(change(change(source, "category", undefined), "note", undefined), { facts });
  for (const name of ["severity", "bodySite", "stage", "evidence"]) {
    const wrong = name === "severity" ? ["severe", {}, { text: 7 }, { coding: "x" }] : ["x", [], {}, ["x"], [{}]];
    for (const value of wrong) {
      const made = convert(change(source, name, value), { facts });
      const at = Object.keys(made.notes).filter((place) => place.startsWith(`/${name}`));
      assert.ok(at.length > 0, `${name} ${JSON.stringify(value)}`);
      for (const term of ["cascade:stage", "cascade:evidence", "cascade:bodySiteText", "cascade:conditionSeverityText"]) {
        assert.equal(made.version[term], empty.version[term], `${name} ${JSON.stringify(value)} ${term}`);
      }
    }
  }
});

test("Condition/code that is no object, or whose text is no string, is reported", () => {
  const wrong = convert(change(source, "code", "Hypertension"), { facts });
  assert.equal(wrong.version["cascade:conditionName"], undefined);
  assert.deepEqual(wrong.notes["/code"], { [UNREAD]: "Hypertension" });
  const numbered = convert(change(source, "code.text", 7), { facts });
  assert.deepEqual(numbered.version["cascade:conditionName"], [source.code.coding[0].display]);
  assert.equal(numbered.notes["/code/text"][UNREAD], "7");
});

test("Condition/onsetDateTime that is no string is reported", () => {
  const made = convert(change(source, "onsetDateTime", { value: "2021" }), { facts });
  assert.equal(made.version["cascade:onsetDate"], undefined);
  assert.ok("/onsetDateTime" in made.notes);
});

test("Condition/onsetAge and abatementRange with a UCUM code of no unit of time and no unit in words keep the code as the unit written, and report it", () => {
  const coded = (value) => ({ value, system: UCUM, code: "mg" });
  const made = convert(change(change(undated, "onsetAge", coded(40)), "abatementRange", { low: coded(41) }), { facts });
  for (const term of ["cascade:ageAtOnset", "cascade:ageAtAbatementRangeLow"]) {
    const age = made.node(made.version[term]);
    assert.deepEqual([age["cascade:unitText"], age["cascade:ucumUnit"]], [["mg"], undefined], term);
  }
  assert.deepEqual(made.notes["/onsetAge/code"], { "fhirr4:ageNotCarried": "mg" });
  assert.deepEqual(made.notes["/abatementRange/low/code"], { "fhirr4:ageNotCarried": "mg" });
});

test("Condition/onsetAge with a unit in words and no UCUM code keeps the unit as written", () => {
  const made = convert(change(undated, "onsetAge", { value: 40, unit: "years" }), { facts });
  const age = made.node(made.version["cascade:ageAtOnset"]);
  assert.deepEqual(age["cascade:unitText"], ["years"]);
  assert.equal(age["cascade:ucumUnit"], undefined);
});

test("Condition/code/text that is blank is reported, and the first display is the condition's name", () => {
  for (const text of ["", " ", 7]) {
    const made = convert(change(source, "code", { text, coding: [{ system: "http://snomed.info/sct", code: "1", display: "Asthma" }] }), { facts });
    assert.deepEqual(made.version["cascade:conditionName"], ["Asthma"], JSON.stringify(text));
    assert.ok("/code/text" in made.notes, JSON.stringify(text));
  }
});

test("Condition/severity/coding with only a display, beside other words, is reported at the coding", () => {
  const worded = convert(change(source, "severity", { text: "T", coding: [{ display: "D" }] }), { facts });
  assert.deepEqual(worded.notes["/severity/coding/0"], { "fhirr4:codingNotCarried": "D" });
  const second = convert(change(source, "severity", { coding: [{ display: "D" }, { display: "E" }] }), { facts });
  assert.equal(second.notes["/severity/coding/0"], undefined);
  assert.deepEqual(second.notes["/severity/coding/1"], { "fhirr4:codingNotCarried": "E" });
});

test("Condition/code: a null flavor's display under another URI names no condition, as under its own", () => {
  const named = (system) =>
    convert(change(source, "code", { coding: [{ system, code: "UNK", display: "unknown" }] }), { facts }).version["cascade:conditionName"];
  for (const system of ["http://terminology.hl7.org/CodeSystem/v3-NullFlavor", "http://hl7.org/fhir/v3/NullFlavor"]) {
    assert.equal(named(system), undefined, system);
  }
});

test("Condition/recorder is a participant by recorder: its name and its practitioner", () => {
  const made = convert(change(source, "recorder", { reference: "Practitioner/p9", display: "Dr. Ana Reyes" }), { facts });
  const participant = made.node(made.version["cascade:recorder"]);
  assert.deepEqual(participant["foaf:name"], ["Dr. Ana Reyes"]);
  assert.equal(participant["cascade:participantPractitioner"]?.length, 1);
});

test("Condition/asserter is a participant by asserter: its name and its practitioner", () => {
  const made = convert(change(source, "asserter", { reference: "Practitioner/p9", display: "Dr. Ana Reyes" }), { facts });
  const participant = made.node(made.version["cascade:asserter"]);
  assert.deepEqual(participant["foaf:name"], ["Dr. Ana Reyes"]);
  assert.equal(participant["cascade:participantPractitioner"]?.length, 1);
});

test("Condition/encounter is cascade:encounter, whether or not the document holds the visit", () => {
  const made = convert(change(source, "encounter", { reference: "Encounter/gone" }), { facts });
  assert.equal(made.version["cascade:encounter"]?.length, 1);
});

test("Condition/encounter that names an EpisodeOfCare is no visit, and is reported", () => {
  const made = convert(change(source, "encounter", { reference: "EpisodeOfCare/e1" }), { facts });
  assert.equal(made.version["cascade:encounter"], undefined);
  assert.deepEqual(made.notes["/encounter/reference"], { "fhirr4:linkedRecordNotNamed": "EpisodeOfCare/e1" });
});

test("Condition/onsetAge with a UCUM code that is no UCUM unit keeps the number and the unit's words, and reports the code", () => {
  for (const [code, unit, words] of [["yr", "years", "years"], ["years", "years", "years"], ["yr", undefined, "yr"]]) {
    const coded = { value: 45, unit, system: UCUM, code };
    const made = convert(change(change(undated, "onsetAge", coded), "abatementRange", { high: coded }), { facts });
    for (const term of ["cascade:ageAtOnset", "cascade:ageAtAbatementRangeHigh"]) {
      const age = made.node(made.version[term]);
      assert.deepEqual(age["cascade:decimalValue"], ["45^^xsd:decimal"]);
      assert.deepEqual(age["cascade:unitText"], [words]);
      assert.equal(age["cascade:ucumUnit"], undefined);
    }
    assert.deepEqual(made.notes["/onsetAge/code"], { "fhirr4:ageNotCarried": code });
    assert.deepEqual(made.notes["/abatementRange/high/code"], { "fhirr4:ageNotCarried": code });
  }
});

test("Condition/onsetAge with a UCUM unit of no time keeps the number and the unit's words, and reports the code", () => {
  for (const code of ["kg", "mm[Hg]", "%", "/min"]) {
    const made = convert(change(undated, "onsetAge", { value: 45, unit: "years", system: UCUM, code }), { facts });
    const age = made.node(made.version["cascade:ageAtOnset"]);
    assert.deepEqual([age["cascade:unitText"], age["cascade:ucumUnit"]], [["years"], undefined], code);
    assert.deepEqual(made.notes["/onsetAge/code"], { "fhirr4:ageNotCarried": code });
  }
  const blank = convert(change(undated, "onsetAge", { value: 45, system: UCUM, code: " " }), { facts });
  assert.equal(blank.version["cascade:ageAtOnset"], undefined);
});

// SNOMED CT's "No current problems or disability": FHIR R4, Condition, "No Known Problems", and the general
// guidance of C-CDA.
const NONE = { system: SNOMED, code: "160245001", display: "No current problems or disability" };
const coded = (coding, text) => convert(change(source, "code", { coding, text }), { facts });

test("Condition/code/coding/code: 160245001 is none known, with no condition's name or code", () => {
  for (const text of [undefined, NONE.display, "No current problems or disability (situation)"]) {
    const made = coded([NONE], text);
    assert.deepEqual(made.version["cascade:noneKnownCode"], ["http://snomed.info/id/160245001"], text);
    assert.equal(made.version["cascade:conditionName"], undefined, text);
    assert.equal(made.version["cascade:conditionCode"], undefined, text);
    assert.equal(made.notes["/code/text"], undefined, text);
  }
});

// FHIR R4, datatypes.html, "Using Text in CodeableConcept": "When none of the coding elements is marked as user
// selected, the text (if present) is the preferred source of meaning."
const LOCAL = "http://example.org/codes";

test("Condition/code: words that are not a known way to say none known keep the condition and its name", () => {
  for (const [coding, text] of [
    [[NONE], "Asthma"],
    [[{ ...NONE, display: "Asthma" }], "Asthma"],
    [[NONE, { system: LOCAL, code: "AST", display: "Asthma" }], undefined],
    [[NONE, { system: LOCAL, code: "AST", display: "Asthma", userSelected: true }], "No known problems"],
    [[NONE, { system: SNOMED, code: "55607006", display: "Asthma" }], undefined],
  ]) {
    const made = coded(coding, text);
    const label = JSON.stringify([coding, text]);
    assert.equal(made.version["cascade:noneKnownCode"], undefined, label);
    assert.deepEqual(made.version["cascade:conditionName"], ["Asthma"], label);
    assert.deepEqual(made.notes["/code/coding/0/code"], { "fhirr4:noneKnownCodingBesideNamed": "160245001" }, label);
  }
});

test("Condition/code: words that say none known, beside 160245001, leave it none known and are reported", () => {
  const made = coded([NONE, { system: LOCAL, code: "1", display: "No known problems" }], "None");
  assert.deepEqual(made.version["cascade:noneKnownCode"], ["http://snomed.info/id/160245001"]);
  assert.equal(made.version["cascade:conditionCodeInOtherSystem"], undefined);
  assert.equal(made.version["cascade:conditionName"], undefined);
  assert.deepEqual(made.notes["/code/text"], { "fhirr4:conditionTextBesideNoneKnown": "None" });
  assert.deepEqual(made.notes["/code/coding/1/code"], { "fhirr4:conditionCodingBesideNoneKnown": "1" });
});

// SNOMED CT's names of codes that name no one condition, read with $lookup on tx.fhir.org, 2026-12-31.
test("Condition/code/coding/code: a code that names no one condition, beside 160245001, leaves it none known", () => {
  for (const [code, display] of [["55607006", "Problem"], ["64572001", "Disease"], ["160244002", "No known allergies"], ["373572006", "Clinical finding absent"], ["787481004", "No known medications"]]) {
    for (const shown of [display, undefined, "No known problems"]) {
      const made = coded([NONE, { system: SNOMED, code, display: shown }], "No known problems");
      assert.deepEqual(made.version["cascade:noneKnownCode"], ["http://snomed.info/id/160245001"], `${code} ${shown}`);
      assert.equal(made.version["cascade:conditionCode"], undefined, code);
      assert.equal(made.version["cascade:conditionName"], undefined, code);
      assert.deepEqual(made.notes["/code/coding/1/code"], { "fhirr4:conditionCodingBesideNoneKnown": code }, code);
    }
  }
});

test("Condition/code/coding/display: a display of 160245001 that says nothing is reported", () => {
  const made = coded([{ ...NONE, display: "Unknown" }], undefined);
  assert.deepEqual(made.version["cascade:noneKnownCode"], ["http://snomed.info/id/160245001"]);
  assert.deepEqual(made.notes["/code/coding/0/display"], { "fhirr4:conditionTextBesideNoneKnown": "Unknown" });
});

test("Condition/code/coding/code: a code that names a condition is never read as none known", () => {
  const made = coded([NONE, { system: SNOMED, code: "195967001", display: "Asthma" }], NONE.display);
  assert.equal(made.version["cascade:noneKnownCode"], undefined);
  assert.deepEqual(made.version["cascade:conditionCode"], ["http://snomed.info/id/195967001"]);
  assert.deepEqual(made.version["cascade:conditionName"], ["Asthma"]);
  assert.deepEqual(made.notes["/code/coding/0/code"], { "fhirr4:noneKnownCodingBesideNamed": "160245001" });
});

test("Condition/code/coding/system: 160245001 of another system than SNOMED CT is a condition's code", () => {
  const made = coded([{ system: "http://example.org/codes", code: "160245001" }], undefined);
  assert.equal(made.version["cascade:noneKnownCode"], undefined);
  assert.deepEqual(made.version["cascade:conditionCodeInOtherSystem"], ["160245001^^http://example.org/codes"]);
});

test("Condition/code/coding/code: 160245001 beside refuted, entered-in-error or resolved keeps the status as stated", () => {
  for (const [element, system, word] of [["verificationStatus", "ver-status", "refuted"], ["verificationStatus", "ver-status", "entered-in-error"], ["clinicalStatus", "clinical", "resolved"]]) {
    const status = { coding: [{ system: `http://terminology.hl7.org/CodeSystem/condition-${system}`, code: word }] };
    const made = convert(change(change(source, "code", { coding: [NONE] }), element, status), { facts });
    assert.deepEqual(made.version["cascade:noneKnownCode"], ["http://snomed.info/id/160245001"], word);
    assert.deepEqual(made.version[`cascade:${element}`], [word], word);
  }
});

// STU3 gives a status as a plain code. HL7's map: "vt.coding as c, c.system = '...', c.code = vs",
// hl7.org/fhir/R4/condition-version-maps.html, read 2027-01-01.
test("Condition/clinicalStatus and verificationStatus as a plain code, as FHIR wrote them before R4, are R4's", () => {
  const CODES = { clinicalStatus: ["active", "recurrence", "inactive", "remission", "resolved"], verificationStatus: ["provisional", "differential", "confirmed", "refuted", "entered-in-error"] };
  for (const [element, codes] of Object.entries(CODES)) {
    for (const code of codes) {
      const earlier = convert(change(source, element, code), { facts });
      assert.deepEqual(earlier.version[`cascade:${element}`], [code]);
      assert.equal(earlier.notes[`/${element}`], undefined, code);
      assert.equal(notCarried(change(source, element, code))[`Condition/${element}`], undefined, code);
    }
  }
});

test("Condition/clinicalStatus and verificationStatus that give no code are never silent: each is reported where it stands", () => {
  const noted = (element, value) => {
    const made = convert(change(source, element, value), { facts });
    assert.equal(made.version[`cascade:${element}`], undefined);
    return Object.fromEntries(Object.entries(made.notes).filter(([at]) => at.startsWith(`/${element}`)));
  };
  for (const [element, code] of [["clinicalStatus", "relapse"], ["verificationStatus", "unknown"], ["verificationStatus", "Refuted"]]) {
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
test("Condition/verificationStatus: a code under the older address is not read beside another of R4's own, and is said to be lost", () => {
  const coding = [
    { system: "http://terminology.hl7.org/CodeSystem/condition-ver-status", code: "confirmed" },
    { system: "http://hl7.org/fhir/condition-ver-status", code: "entered-in-error" },
  ];
  const document = change(source, "verificationStatus", { coding });
  const both = convert(document, { facts });
  assert.deepEqual(both.version["cascade:verificationStatus"], ["confirmed"]);
  assert.deepEqual(both.notes["/verificationStatus/coding/1/code"], { "fhirr4:statusCodeOutsideItsSystem": "entered-in-error" });
  const left = notCarried(document, { facts })["Condition/verificationStatus/coding/code"];
  assert.deepEqual(left, { count: 1, first: "/verificationStatus/coding/1/code" });
});
