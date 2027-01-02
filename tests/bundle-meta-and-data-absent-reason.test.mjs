// How the pieces that every kind of record shares are carried: a Bundle entry's fullUrl, a resource's meta and
// the data-absent-reason extension. A test for each of their fields, its name starting
// with the field; Patient and AllergyIntolerance entries carry them. `source` is converted a test at a time,
// with the one place that test is about changed. `genderSaying` starts from a Patient without a gender.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { adapterFiles, change, convert, notCarried, reportedWithoutRecord } from "./small-tests.mjs";
import { Adapter } from "../dist/adapter.js";

const source = JSON.parse(readFileSync(new URL("./bundle.json", import.meta.url), "utf8"));
const facts = "fixtures/facts/meridian.ttl";
const SERVER = "https://fhir.meridian.example/api/FHIR/R4";
const ABSENT_REASON = { url: "http://hl7.org/fhir/StructureDefinition/data-absent-reason", valueCode: "unknown" };
const REASONS = "https://ns.cascadeprotocol.org/codes/data-absent-reason";
const AT_PATIENT = { facts, at: "/entry/0" };
const patient = convert(source, { facts, at: "/entry/0" });
const urnAllergy = convert(source, { facts, at: "/entry/1" });
const serverAllergy = convert(source, { facts, at: "/entry/2" });
const withoutGender = change(source, "entry[0].resource.gender", undefined);
const updatedAt = (written) => {
  return convert(change(source, "entry[0].resource.meta.lastUpdated", written), { facts, at: "/entry/0" });
};
const genderSaying = (extension, from = withoutGender) => {
  return convert(change(from, "entry[0].resource._gender", { extension: [extension] }), { facts, at: "/entry/0" });
};

test("Bundle/entry/fullUrl: a urn:uuid says the entry is no server's: its record has no sourceUrl", () => {
  assert.equal(urnAllergy.record["cascade:sourceUrl"], undefined);
  assert.deepEqual(urnAllergy.record["cascade:sourceRecordId"], ["alg-1"]);
});

test("Bundle/entry/fullUrl: the same entry under a server's address has the sourceUrl, and is another record", () => {
  const held = change(source, "entry[1].fullUrl", `${SERVER}/AllergyIntolerance/alg-1`);
  const onServer = convert(held, { facts, at: "/entry/1" });
  assert.deepEqual(onServer.record["cascade:sourceUrl"], [`${SERVER}/AllergyIntolerance/alg-1`]);
  assert.notEqual(onServer.record.id, urnAllergy.record.id);
});

test("Bundle/entry/fullUrl: any other fullUrl, or none, leaves the record named by its server, type and id", () => {
  assert.deepEqual(serverAllergy.record["cascade:sourceUrl"], [`${SERVER}/AllergyIntolerance/alg-2`]);
  const elsewhere = change(source, "entry[2].fullUrl", "https://elsewhere.example/fhir/AllergyIntolerance/zzz");
  assert.equal(convert(elsewhere, { facts, at: "/entry/2" }).record.id, serverAllergy.record.id);
  const unstated = change(source, "entry[2].fullUrl", undefined);
  assert.equal(convert(unstated, { facts, at: "/entry/2" }).record.id, serverAllergy.record.id);
});

test("Bundle/entry/fullUrl: a reference to a urn:uuid links to the Patient entry that has it as its fullUrl", () => {
  assert.deepEqual(urnAllergy.version["cascade:patient"], [patient.record.id]);
});

test("Bundle/entry/fullUrl: a urn:uuid that no entry has links nothing, and is reported at the reference", () => {
  const lost = "urn:uuid:99999999-2222-4333-8444-555555555555";
  const unheld = convert(change(source, "entry[1].resource.patient.reference", lost), { facts, at: "/entry/1" });
  assert.equal(unheld.version["cascade:patient"], undefined);
  assert.deepEqual(unheld.notes["/resource/patient/reference"], { "fhirr4:referenceNotHeld": lost });
});

test("Bundle/entry/fullUrl: a Patient/id reference to a Patient entry held under a urn:uuid links nothing", () => {
  assert.equal(source.entry[2].resource.patient.reference, "Patient/pat-1");
  assert.equal(serverAllergy.version["cascade:patient"], undefined);
  const note = { "fhirr4:referenceRelativeUndefined": "Patient/pat-1" };
  assert.deepEqual(serverAllergy.notes["/resource/patient/reference"], note);
});

test("Bundle/entry/fullUrl: a Patient/id reference from a urn:uuid entry to a server Patient links nothing", () => {
  const relative = change(source, "entry[1].resource.patient.reference", "Patient/pat-1");
  const fromUrn = convert(change(relative, "entry[0].fullUrl", `${SERVER}/Patient/pat-1`), { facts, at: "/entry/1" });
  assert.equal(fromUrn.version["cascade:patient"], undefined);
  const note = { "fhirr4:referenceRelativeUndefined": "Patient/pat-1" };
  assert.deepEqual(fromUrn.notes["/resource/patient/reference"], note);
});

test("Bundle/entry/fullUrl: a Patient/id reference to an id nobody holds, with no server known, is reported twice at the reference", () => {
  const lost = change(source, "entry[1].resource.patient.reference", "Patient/nobody");
  const unplaced = convert(lost, { at: "/entry/1" });
  assert.equal(unplaced.version["cascade:patient"], undefined);
  assert.deepEqual(unplaced.notes["/resource/patient/reference"], {
    "fhirr4:referenceRelativeUndefined": "Patient/nobody",
    "fhirr4:referenceWithoutServer": "Patient/nobody",
  });
});

test("Bundle/entry/fullUrl: a Patient entry held under a server address is the one Patient/id names", () => {
  const held = change(source, "entry[0].fullUrl", `${SERVER}/Patient/pat-1`);
  const named = convert(held, { facts, at: "/entry/2" });
  assert.deepEqual(named.version["cascade:patient"], [convert(held, { facts, at: "/entry/0" }).record.id]);
});

// A document from no known server, its entries without a fullUrl: a Patient and two AllergyIntolerances.
const bare = [0, 1, 2].reduce((held, place) => change(held, `entry[${place}].fullUrl`, undefined), source);
const bareWhere = (relative) => {
  const patientIs = change(bare, "entry[1].resource.patient.reference", relative);
  return change(patientIs, "entry[2].resource.patient.reference", relative);
};
// A record is named from its document, so the Patient is asked of the very document that refers to it.
const patientOf = (document) => convert(document, { at: "/entry/0" }).record.id;

test("Bundle/entry/fullUrl: a Patient/id reference, with no server known, links the one Patient held with that id and no fullUrl", () => {
  const document = bareWhere("Patient/pat-1");
  const unplaced = convert(document, { at: "/entry/2" });
  assert.deepEqual(unplaced.version["cascade:patient"], [patientOf(document)]);
  assert.equal(unplaced.notes["/resource/patient/reference"], undefined);
});

test("Bundle/entry/fullUrl: a Patient/id reference, with no server known, links nothing where two Patients of that id are held", () => {
  const twice = change(bareWhere("Patient/pat-1"), "entry[1]", { resource: { resourceType: "Patient", id: "pat-1" } });
  const unplaced = convert(twice, { at: "/entry/2" });
  assert.equal(unplaced.version["cascade:patient"], undefined);
  const note = { "fhirr4:referenceWithoutServer": "Patient/pat-1" };
  assert.deepEqual(unplaced.notes["/resource/patient/reference"], note);
});

test("Bundle/entry/fullUrl: an absolute Patient URL, with no server known, links the one Patient held with that id", () => {
  const url = "https://hospital.example/fhir/Patient/pat-1";
  const document = bareWhere(url);
  const unplaced = convert(document, { at: "/entry/2" });
  assert.deepEqual(unplaced.version["cascade:patient"], [patientOf(document)]);
  assert.equal(unplaced.notes["/resource/patient/reference"], undefined);
});

test("Bundle/entry/fullUrl: an absolute Patient URL, with no server known, links nothing where the document names two bases", () => {
  const first = "https://hospital.example/fhir/Patient/pat-1";
  const second = "https://clinic.example/fhir/Patient/pat-1";
  const mixed = change(bareWhere(first), "entry[1].resource.patient.reference", second);
  const unplaced = convert(mixed, { at: "/entry/2" });
  assert.equal(unplaced.version["cascade:patient"], undefined);
  assert.deepEqual(unplaced.notes["/resource/patient/reference"], { "fhirr4:referenceToAnotherServer": first });
});

const URL_HELD = "https://hospital.example/fhir/Patient/pat-1";
const sameIdUnderUrl = (document) => {
  const entries = [...document.entry, { fullUrl: URL_HELD, resource: { resourceType: "Patient", id: "pat-1" } }];
  return { ...document, entry: entries };
};

test("Bundle/entry/fullUrl: a Patient/id reference, with no server known, links nothing where another Patient of that id is held under a fullUrl", () => {
  const document = sameIdUnderUrl(bareWhere("Patient/pat-1"));
  const unplaced = convert(document, { at: "/entry/2" });
  assert.equal(unplaced.version["cascade:patient"], undefined);
  assert.deepEqual(unplaced.notes["/resource/patient/reference"], { "fhirr4:referenceWithoutServer": "Patient/pat-1" });
});

test("Bundle/entry/fullUrl: an absolute Patient URL, with no server known, links nothing where one Patient of that id is held under that URL and another with no fullUrl", () => {
  const document = sameIdUnderUrl(bareWhere(URL_HELD));
  const unplaced = convert(document, { at: "/entry/2" });
  assert.equal(unplaced.version["cascade:patient"], undefined);
  assert.deepEqual(unplaced.notes["/resource/patient/reference"], { "fhirr4:referenceToAnotherServer": URL_HELD });
});

test("Bundle/entry/fullUrl: an absolute Patient URL, with no server known, links nothing beside a Patient URL that reads as no id", () => {
  const unread = `https://clinic.example/fhir/Patient/${"a".repeat(65)}`;
  const mixed = change(bareWhere(URL_HELD), "entry[1].resource.patient.reference", unread);
  const unplaced = convert(mixed, { at: "/entry/2" });
  assert.equal(unplaced.version["cascade:patient"], undefined);
});

test("Bundle/entry/fullUrl: an absolute Patient URL, with no server known, links nothing where no Patient of that id is held", () => {
  const unplaced = convert(bareWhere("https://hospital.example/fhir/Patient/nobody"), { at: "/entry/2" });
  assert.equal(unplaced.version["cascade:patient"], undefined);
  const note = { "fhirr4:referenceToAnotherServer": "https://hospital.example/fhir/Patient/nobody" };
  assert.deepEqual(unplaced.notes["/resource/patient/reference"], note);
});

test("Meta/versionId is the arrival's pav:version, as it is for any entry", () => {
  assert.deepEqual(patient.arrival["pav:version"], [source.entry[0].resource.meta.versionId]);
  assert.equal(urnAllergy.arrival["pav:version"], undefined);
});

test("Meta/lastUpdated is the arrival's pav:lastUpdateOn", () => {
  assert.deepEqual(patient.arrival["pav:lastUpdateOn"], ["2026-04-08T13:05:00Z^^xsd:dateTime"]);
});

// What the adapter chooses between, and what it reports and does not carry.

test("A resource's meta/lastUpdated keeps its fraction and offset as written", () => {
  const kept = updatedAt("2026-04-08T13:05:00.250+02:00");
  assert.deepEqual(kept.arrival["pav:lastUpdateOn"], ["2026-04-08T13:05:00.250+02:00^^xsd:dateTime"]);
});

for (const written of ["2026-04-08", "2026-02-30T13:05:00Z"]) {
  test(`A resource's meta/lastUpdated of ${written} is no FHIR instant: not carried, and reported at its place`, () => {
    const unreadable = updatedAt(written);
    assert.equal(unreadable.arrival["pav:lastUpdateOn"], undefined);
    assert.deepEqual(unreadable.notes["/resource/meta/lastUpdated"], { "fhirr4:dateNotCarried": written });
  });
}

const TIMESTAMP = "2026-04-08T13:05:00.5+00:00";
const stamped = (type, timestamp = TIMESTAMP) => change(change(source, "type", type), "timestamp", timestamp);

for (const type of ["document", "searchset", "history"]) {
  test(`Bundle/timestamp of a ${type} Bundle is the document's dct:created, canonical, and is not reported`, () => {
    const made = convert(stamped(type), AT_PATIENT);
    assert.deepEqual(made.document.created, ["2026-04-08T13:05:00.5Z^^xsd:dateTime"]);
    assert.deepEqual(made.document.gathered, []);
    assert.equal(notCarried(stamped(type))["Bundle/timestamp"], undefined);
  });
}

const CREATED = "<http://purl.org/dc/terms/created>";
const GATHERED_ON = "<https://ns.cascadeprotocol.org/cascade#gatheredOn>";
const stating = (document, predicate) => {
  const graph = new TextDecoder().decode(new Adapter(adapterFiles()).convert(new TextEncoder().encode(JSON.stringify(document))).graph);
  return graph.split("\n").filter((line) => line.includes(predicate)).length;
};

// A document Bundle's Composition, its first entry, says when the document's author wrote it.
const AUTHORED_ON = "<http://purl.org/pav/authoredOn>";
const written = (date, type = "document", at = 0) => {
  const bundle = stamped(type);
  const composition = { resource: { resourceType: "Composition", id: "c1", status: "final", date } };
  return { ...bundle, entry: bundle.entry.toSpliced(at, 0, composition) };
};
const authoredOn = (document) => {
  const graph = new TextDecoder().decode(new Adapter(adapterFiles()).convert(new TextEncoder().encode(JSON.stringify(document))).graph);
  return graph.split("\n").filter((line) => line.includes(`> ${AUTHORED_ON} `)).map((line) => line.match(/"([^"]*)"/)[1]);
};

test("Composition/date of a document Bundle is when its author wrote the document, as precise as written, beside the day the Bundle was made", () => {
  assert.deepEqual(authoredOn(written("2026-03-05")), ["2026-03-05"]);
  assert.deepEqual(authoredOn(written("2026-03")), ["2026-03"]);
  assert.deepEqual(authoredOn(written("2026-03-05T10:00:00+01:00")), ["2026-03-05T10:00:00+01:00"]);
  assert.equal(stating(written("2026-03-05"), CREATED), 1);
});

test("Composition/date that is none, or of no document Bundle's first entry, says nothing of the document", () => {
  for (const other of [written(undefined), written("soon"), written("2026-03-05", "searchset"), written("2026-03-05", "document", 1)])
    assert.deepEqual(authoredOn(other), []);
});

test("Bundle/timestamp is stated once of the document, by one record", () => {
  assert.equal(stating(stamped("searchset"), CREATED), 1);
});

test("Bundle/timestamp of a collection Bundle is when its records were gathered, stated once, and is no dct:created", () => {
  const gathered = stamped("collection");
  assert.deepEqual(convert(gathered, AT_PATIENT).document.gathered, ["2026-04-08T13:05:00.5Z^^xsd:dateTime"]);
  assert.equal(stating(gathered, GATHERED_ON), 1);
  assert.equal(stating(gathered, CREATED), 0);
  assert.equal(notCarried(gathered)["Bundle/timestamp"], undefined);
});

for (const type of ["batch", "transaction", "batch-response", "transaction-response", "message"]) {
  test(`Bundle/timestamp of a ${type} Bundle is not carried, and is not a date of the document`, () => {
    const unmade = stamped(type);
    const { created, gathered } = convert(unmade, AT_PATIENT).document;
    assert.deepEqual([...created, ...gathered], []);
    assert.deepEqual(notCarried(unmade)["Bundle/timestamp"], { count: 1, first: "/timestamp" });
  });
}

for (const written of ["2026-04-08", "2026-04-08T13:05Z", "2026-04-08T13:05:00", "2026-02-30T13:05:00Z", "soon"]) {
  for (const type of ["searchset", "collection"]) {
    test(`Bundle/timestamp of ${written} in a ${type} Bundle is no FHIR instant: no date of the document, and the place is not carried`, () => {
      const unmade = stamped(type, written);
      const { created, gathered } = convert(unmade, AT_PATIENT).document;
      assert.deepEqual([...created, ...gathered], []);
      assert.deepEqual(notCarried(unmade)["Bundle/timestamp"], { count: 1, first: "/timestamp" });
    });
  }
}

test("Bundle/timestamp of a Bundle whose entries are all kinds with no record is not carried", () => {
  const nothing = { resourceType: "Bundle", type: "searchset", timestamp: TIMESTAMP, entry: [{ resource: { resourceType: "Basic", id: "b1" } }] };
  assert.deepEqual(notCarried(nothing)["Bundle/timestamp"], { count: 1, first: "/timestamp" });
});

test("Bundle/timestamp is stated by the first entry that can state it, past one with no record and an organization", () => {
  const passed = [{ resourceType: "Basic", id: "b1" }, { resourceType: "Organization", id: "o1", name: "Clinic" }].map((resource) => ({ resource }));
  const later = { ...stamped("collection"), entry: [...passed, ...source.entry] };
  assert.equal(stating(later, GATHERED_ON), 1);
  assert.equal(notCarried(later)["Bundle/timestamp"], undefined);
});

// This test holds a suspected defect: a blank versionId is carried as written.
test("A resource's meta/versionId is carried as written, a blank one too", () => {
  const blank = convert(change(source, "entry[0].resource.meta.versionId", " "), { at: "/entry/0" });
  assert.deepEqual(blank.arrival["pav:version"], [" "]);
});

const onServer = change(source, "entry[1].fullUrl", `${SERVER}/AllergyIntolerance/alg-1`);
const repeatedType = change(onServer, "entry[2].resource.id", "alg-1");

test("Two entries with one type and id are no server's records: neither has a sourceUrl", () => {
  for (const at of ["/entry/1", "/entry/2"]) {
    assert.equal(convert(repeatedType, { facts, at }).record["cascade:sourceUrl"], undefined);
  }
});

test("Two entries with one type and id are each reported at the id", () => {
  for (const at of ["/entry/1", "/entry/2"]) {
    const reported = convert(repeatedType, { facts, at }).notes["/resource/id"];
    assert.deepEqual(reported, { "fhirr4:resourceIdRepeated": "alg-1" });
  }
});

test("Two entries with one urn:uuid fullUrl are each reported at the fullUrl", () => {
  const urn = source.entry[1].fullUrl;
  const repeated = change(source, "entry[2].fullUrl", urn);
  for (const at of ["/entry/1", "/entry/2"]) {
    assert.deepEqual(convert(repeated, { facts, at }).notes["/fullUrl"], { "fhirr4:resourceIdRepeated": urn });
  }
});

test("DataAbsentReason/valueCode is the reason a value is absent: its IRI in FHIR's data absent reasons", () => {
  const unknown = genderSaying(ABSENT_REASON);
  assert.deepEqual(unknown.absent, { "cascade:administrativeGender": `${REASONS}/unknown` });
  assert.equal(unknown.notes["/resource/_gender/extension/0/valueCode"], undefined);
  const declined = genderSaying({ ...ABSENT_REASON, valueCode: "asked-declined" });
  assert.deepEqual(declined.absent, { "cascade:administrativeGender": `${REASONS}/asked-declined` });
});

test("DataAbsentReason/valueCode that the code system does not define is not carried, and is reported", () => {
  const undefinedReason = genderSaying({ ...ABSENT_REASON, valueCode: "never-said" });
  assert.deepEqual(undefinedReason.absent, {});
  const reported = { "fhirr4:absentReasonNotCarried": "never-said" };
  assert.deepEqual(undefinedReason.notes["/resource/_gender/extension/0/valueCode"], reported);
});

test("DataAbsentReason/valueCode that the code system does not define is not carried on a birth date either", () => {
  const extension = { ...ABSENT_REASON, valueCode: "never-said" };
  const saying = change(source, "entry[0].resource._birthDate", { extension: [extension] });
  const undefinedReason = convert(saying, AT_PATIENT);
  const reported = { "fhirr4:absentReasonNotCarried": "never-said" };
  assert.deepEqual(undefinedReason.absent, {});
  assert.deepEqual(undefinedReason.notes["/resource/_birthDate/extension/0/valueCode"], reported);
});

test("A data-absent-reason beside a gender is not carried, and is reported: the value is carried alone", () => {
  const beside = genderSaying(ABSENT_REASON, source);
  assert.deepEqual(beside.version["cascade:administrativeGender"], ["female"]);
  assert.deepEqual(beside.absent, {});
  const reported = { "fhirr4:absentReasonNotCarried": "unknown" };
  assert.deepEqual(beside.notes["/resource/_gender/extension/0/valueCode"], reported);
});

test("A data-absent-reason beside a birth date is not carried, and is reported at the extension's code", () => {
  const dated = change(source, "entry[0].resource.birthDate", "1970-01-01");
  const beside = convert(change(dated, "entry[0].resource._birthDate", { extension: [ABSENT_REASON] }), AT_PATIENT);
  assert.deepEqual(beside.version["cascade:dateOfBirth"], ["1970-01-01^^xsd:date"]);
  const reported = { "fhirr4:absentReasonNotCarried": "unknown" };
  assert.deepEqual(beside.absent, {});
  assert.deepEqual(beside.notes["/resource/_birthDate/extension/0/valueCode"], reported);
});

test("An extension of another url is no data-absent-reason", () => {
  const elsewhere = genderSaying({ url: "http://example.org/why", valueCode: "unknown" });
  assert.deepEqual(elsewhere.absent, {});
});

// Beyond the fields: how the Bundle itself is read.

const idless = (n) => change(source, `entry[${n}].resource.id`, undefined);
const twins = change(change(idless(1), "entry[2]", source.entry[1]), "entry[2].resource.id", undefined);

test("Two entries of one allergy with no id are two records, named from the document and their places", () => {
  const [first, second] = ["/entry/1", "/entry/2"].map((at) => convert(twins, { facts, at }).record.id);
  assert.notEqual(first, second);
});

test("Entries of different types holding one id repeat nothing: neither is reported at the id", () => {
  const shared = convert(change(source, "entry[1].resource.id", "pat-1"), { facts, at: "/entry/1" });
  assert.equal(shared.notes["/resource/id"], undefined);
});

test("Entries of one type holding the ids x and X repeat nothing: ids are case-sensitive, neither is reported at the id", () => {
  const cased = change(change(onServer, "entry[1].resource.id", "x"), "entry[2].resource.id", "X");
  const reported = ["/entry/1", "/entry/2"].map((at) => convert(cased, { facts, at }).notes["/resource/id"]);
  assert.deepEqual(reported, [undefined, undefined]);
});

const outcome = { resource: { resourceType: "OperationOutcome", issue: [] }, search: { mode: "outcome" } };
const searchset = change(change(source, "type", "searchset"), "entry[1]", outcome);

test("A searchset's OperationOutcome entry is no record", () => {
  assert.doesNotThrow(() => reportedWithoutRecord(searchset, { facts, at: "/entry/1" }));
});

test("A searchset's matches are records, as a collection's entries are", () => {
  const match = convert(searchset, { facts, at: "/entry/2" });
  assert.deepEqual(match.record["cascade:sourceUrl"], [`${SERVER}/AllergyIntolerance/alg-2`]);
});

test("A resource of a type no row reads is no record, and its meta/lastUpdated is not reported", () => {
  const unread = { resourceType: "Basic", id: "b1", meta: { lastUpdated: "2026-05-04T08:45" } };
  assert.equal(reportedWithoutRecord(unread, { facts })["/meta/lastUpdated"], undefined);
});

test("Bundle/entry/request and search are not reported: they are the entry's, not the resource's", () => {
  const requested = change(source, "entry[1].request", { method: "POST", url: "AllergyIntolerance" });
  const searched = change(requested, "entry[1].search", { mode: "match" });
  assert.deepEqual(convert(searched, { facts, at: "/entry/1" }).notes, {});
});
