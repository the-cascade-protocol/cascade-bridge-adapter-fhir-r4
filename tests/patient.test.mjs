// How each field of a FHIR Patient is mapped: a test for each line of vocab/fhir-carried.txt,
// its name starting with that line. `source` is converted once; a test that needs the document to
// differ converts a copy with that one place changed.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { change, convert } from "../../cascade-bridge-rs/hosts/node/small-tests.mjs";

const source = JSON.parse(readFileSync(new URL("./patient.json", import.meta.url), "utf8"));
const facts = "fixtures/facts/meridian.ttl";
const { version, record, arrival, notes } = convert(source, { facts });
const SERVER = "https://fhir.meridian.example/api/FHIR/R4";
const ABSENT_REASON = { url: "http://hl7.org/fhir/StructureDefinition/data-absent-reason", valueCode: "unknown" };
const UNKNOWN = "https://ns.cascadeprotocol.org/codes/data-absent-reason/unknown";
const living = change(source, "deceasedDateTime", undefined);

test("Patient/id is the record's sourceRecordId, and the end of its sourceUrl", () => {
  assert.deepEqual(record["cascade:sourceRecordId"], [source.id]);
  assert.deepEqual(record["cascade:sourceUrl"], [`${SERVER}/Patient/${source.id}`]);
});

test("Patient/id names the record: another id, another record; the same id, other content, the same", () => {
  assert.notEqual(convert(change(source, "id", "another"), { facts }).record.id, record.id);
  assert.equal(convert(change(source, "gender", "female"), { facts }).record.id, record.id);
});

test("Patient/meta: versionId and lastUpdated are the arrival's pav:version and pav:lastUpdateOn", () => {
  assert.deepEqual(arrival["pav:version"], [source.meta.versionId]);
  assert.deepEqual(arrival["pav:lastUpdateOn"], [`${source.meta.lastUpdated}^^xsd:dateTime`]);
});

test("Patient/name/use: the first official name is the one carried, wherever it stands", () => {
  assert.equal(source.name[0].use, "usual");
  assert.deepEqual(version["foaf:familyName"], [source.name[1].family]);
});

test("Patient/name/use: of two official names, the first is the one carried", () => {
  const bothOfficial = convert(change(source, "name[0].use", "official"));
  assert.deepEqual(bothOfficial.version["foaf:familyName"], [source.name[0].family]);
});

test("Patient/name/use: with no official name, the first is the one carried", () => {
  const unofficial = convert(change(source, "name[1].use", "nickname"));
  assert.deepEqual(unofficial.version["foaf:familyName"], [source.name[0].family]);
});

test("Patient/name/text is foaf:name; a blank text is not carried", () => {
  assert.deepEqual(version["foaf:name"], [source.name[1].text]);
  const blank = convert(change(source, "name[1].text", "  "));
  assert.equal(blank.version["foaf:name"], undefined);
});

test("Patient/name/family is foaf:familyName; a blank family is not carried", () => {
  assert.deepEqual(version["foaf:familyName"], [source.name[1].family]);
  const blank = convert(change(source, "name[1].family", " "));
  assert.equal(blank.version["foaf:familyName"], undefined);
});

test("Patient/name/given: the first given name that is not blank is foaf:givenName; a later one is reported", () => {
  assert.deepEqual(version["foaf:givenName"], [source.name[1].given[0]]);
  assert.deepEqual(notes["/name/1/given/1"], { "fhirr4:patientNameRepeated": source.name[1].given[1] });
  const blankFirst = convert(change(source, "name[1].given", ["", "Martin", "James"]));
  assert.deepEqual(blankFirst.version["foaf:givenName"], ["Martin"]);
});

test("Patient/gender is administrativeGender when it is male, female, other or unknown; any other is reported", () => {
  assert.deepEqual(version["cascade:administrativeGender"], [source.gender]);
  const nonbinary = convert(change(source, "gender", "nonbinary"), { facts });
  assert.equal(nonbinary.version["cascade:administrativeGender"], undefined);
  assert.deepEqual(nonbinary.notes["/gender"], { "fhirr4:administrativeGenderNotMapped": "nonbinary" });
});

test("Patient/_gender/extension: a data-absent-reason says why there is no administrativeGender", () => {
  const withoutGender = change(source, "gender", undefined);
  const unknown = convert(change(withoutGender, "_gender", { extension: [ABSENT_REASON] }));
  assert.deepEqual(unknown.absent, { "cascade:administrativeGender": UNKNOWN });
});

test("Patient/birthDate is dateOfBirth, typed by how precisely it was written: a day, a month or a year", () => {
  assert.deepEqual(version["cascade:dateOfBirth"], [`${source.birthDate}^^xsd:date`]);
  const month = convert(change(source, "birthDate", "1984-07"));
  assert.deepEqual(month.version["cascade:dateOfBirth"], ["1984-07^^xsd:gYearMonth"]);
  const year = convert(change(source, "birthDate", "1984"));
  assert.deepEqual(year.version["cascade:dateOfBirth"], ["1984^^xsd:gYear"]);
});

test("Patient/_birthDate/extension: a data-absent-reason says why there is no dateOfBirth", () => {
  const withoutBirthDate = change(source, "birthDate", undefined);
  const unknown = convert(change(withoutBirthDate, "_birthDate", { extension: [ABSENT_REASON] }));
  assert.deepEqual(unknown.absent, { "cascade:dateOfBirth": UNKNOWN });
});

test("Patient/deceasedBoolean is deceased, true or false", () => {
  const dead = convert(change(living, "deceasedBoolean", true));
  const alive = convert(change(living, "deceasedBoolean", false));
  assert.deepEqual(dead.version["cascade:deceased"], ["true^^xsd:boolean"]);
  assert.deepEqual(alive.version["cascade:deceased"], ["false^^xsd:boolean"]);
});

test("Patient/deceasedDateTime says the person died: deceased true, and dateOfDeath typed by its precision", () => {
  assert.deepEqual(version["cascade:deceased"], ["true^^xsd:boolean"]);
  assert.deepEqual(version["cascade:dateOfDeath"], [`${source.deceasedDateTime}^^xsd:dateTime`]);
  const day = convert(change(source, "deceasedDateTime", "2026-03-01"));
  assert.deepEqual(day.version["cascade:dateOfDeath"], ["2026-03-01^^xsd:date"]);
});

// Beyond the list: what the mapping chooses between, and what it reports and does not carry.

test("A Patient's name with nothing in it is no name: it never shadows one that has something", () => {
  const emptyOfficial = change(source, "name[1]", { use: "official", family: " ", given: [""], text: "" });
  const carried = convert(emptyOfficial, { facts });
  assert.deepEqual(carried.version["foaf:familyName"], [source.name[0].family]);
  assert.equal(carried.notes["/name/1"], undefined);
});

test("A Patient's names after the carried one are reported at the name, by its text", () => {
  assert.deepEqual(notes["/name/0"], { "fhirr4:patientNameRepeated": source.name[0].text });
});

test("A Patient's name with no text is reported by its family", () => {
  const untexted = convert(change(source, "name[0].text", undefined), { facts });
  assert.deepEqual(untexted.notes["/name/0"], { "fhirr4:patientNameRepeated": source.name[0].family });
});

test("A Patient that states neither deceased element states nothing about death", () => {
  const unstated = convert(living);
  assert.equal(unstated.version["cascade:deceased"], undefined);
  assert.equal(unstated.version["cascade:dateOfDeath"], undefined);
});

test("A Patient's deceasedDateTime to the minute is padded to the second, and what was written is kept", () => {
  const minute = convert(change(source, "deceasedDateTime", "2026-03-01T09:30Z"));
  assert.deepEqual(minute.version["cascade:dateOfDeath"], ["2026-03-01T09:30:00Z^^xsd:dateTime"]);
  const padded = minute.node(minute.version["cascade:paddedDateTime"]);
  assert.deepEqual(padded["cascade:timeAsWritten"], ["2026-03-01T09:30Z"]);
  assert.deepEqual(padded["cascade:paddedDateTimeProperty"], ["cascade:dateOfDeath"]);
});

test("A Patient's birthDate that is not a FHIR date is not carried, and is reported at its place", () => {
  const impossible = convert(change(source, "birthDate", "1984-02-30"), { facts });
  assert.equal(impossible.version["cascade:dateOfBirth"], undefined);
  assert.deepEqual(impossible.notes["/birthDate"], { "fhirr4:dateNotCarried": "1984-02-30" });
});

test("A Patient's deceasedDateTime that is not a FHIR date is not carried, and is reported at its place", () => {
  const impossible = convert(change(source, "deceasedDateTime", "2026-13-01"), { facts });
  assert.equal(impossible.version["cascade:dateOfDeath"], undefined);
  assert.deepEqual(impossible.notes["/deceasedDateTime"], { "fhirr4:dateNotCarried": "2026-13-01" });
});

test("A Patient's identifier is not carried", () => {
  const mrn = convert(change(source, "identifier", [{ system: "http://example.org/mrn", value: "MRN-1" }]), { facts });
  assert.deepEqual(mrn.version, convert(change(source, "identifier", undefined), { facts }).version);
});

test("A Patient's address is not carried", () => {
  const home = convert(change(source, "address", [{ text: "1 Main Street" }]), { facts });
  assert.deepEqual(home.version, convert(change(source, "address", undefined), { facts }).version);
});

test("A Patient's telecom is not carried", () => {
  const phone = convert(change(source, "telecom", [{ system: "phone", value: "555-0100" }]), { facts });
  assert.deepEqual(phone.version, convert(change(source, "telecom", undefined), { facts }).version);
});

test("A Patient with no id is named by what it holds: same content, same record; other, another", () => {
  const unnamed = change(source, "id", undefined);
  assert.equal(convert(unnamed).record.id, convert(unnamed).record.id);
  assert.notEqual(convert(change(unnamed, "birthDate", "1990-01-01")).record.id, convert(unnamed).record.id);
});
