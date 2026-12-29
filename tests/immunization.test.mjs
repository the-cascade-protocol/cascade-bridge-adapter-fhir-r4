// How each field of a FHIR Immunization is carried: a test for each field,
// its name starting with the field. `source` is converted once; a test that needs the document to
// differ converts a copy with that one place changed.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { change, convert } from "./small-tests.mjs";

const source = JSON.parse(readFileSync(new URL("./immunization.json", import.meta.url), "utf8"));
const facts = "fixtures/facts/meridian.ttl";
const { version, record } = convert(source, { facts });
const CVX = "http://hl7.org/fhir/sid/cvx";
const ABSENT_REASON = { url: "http://hl7.org/fhir/StructureDefinition/data-absent-reason", valueCode: "unknown" };
const UNKNOWN = "https://ns.cascadeprotocol.org/codes/data-absent-reason/unknown";

test("Immunization/status is workflowStatus", () => {
  assert.deepEqual(version["cascade:workflowStatus"], [source.status]);
});

test("Immunization/status of not-done is kept with the vaccination, never read as given", () => {
  const refused = convert(change(source, "status", "not-done"), { facts });
  assert.deepEqual(refused.record["rdf:type"], ["cascade:Vaccination"]);
  assert.deepEqual(refused.version["cascade:workflowStatus"], ["not-done"]);
});

test("Immunization/vaccineCode/coding/system: only a CVX code is carried", () => {
  const snomed = { system: "http://snomed.info/sct", code: "86198006" };
  const other = convert(change(source, "vaccineCode.coding", [snomed]));
  assert.equal(other.version["cascade:vaccineCode"], undefined);
});

test("Immunization/vaccineCode/coding/code is a vaccineCode: the code's term in the CVX table, trimmed", () => {
  assert.deepEqual(version["cascade:vaccineCode"], ["https://ns.cascadeprotocol.org/codes/cvx/158"]);
  const padded = convert(change(source, "vaccineCode.coding", [{ system: CVX, code: " 88 " }]));
  assert.deepEqual(padded.version["cascade:vaccineCode"], ["https://ns.cascadeprotocol.org/codes/cvx/88"]);
});

test("Immunization/vaccineCode/coding/display is vaccineName when there is no text: the first display", () => {
  const displayed = change(source, "vaccineCode.coding", [
    { system: CVX, code: "158", display: "First display" },
    { system: CVX, code: "88", display: "Second display" },
  ]);
  const untexted = change(displayed, "vaccineCode.text", undefined);
  assert.deepEqual(convert(untexted).version["cascade:vaccineName"], ["First display"]);
  const firstWithout = change(untexted, "vaccineCode.coding[0].display", undefined);
  assert.deepEqual(convert(firstWithout).version["cascade:vaccineName"], ["Second display"]);
});

test("Immunization/vaccineCode/text is vaccineName", () => {
  assert.deepEqual(version["cascade:vaccineName"], [source.vaccineCode.text]);
});

test("Immunization/patient/reference to a Group, in a Bundle entry: no link, reported at the entry", () => {
  const toGroup = change(source, "patient.reference", "Group/g1");
  const bundle = { resourceType: "Bundle", type: "collection", entry: [{ resource: toGroup }] };
  const group = convert(bundle, { at: "/entry/0", facts });
  assert.equal(group.version["cascade:patient"], undefined);
  assert.deepEqual(group.notes["/resource/patient/reference"], { "fhirr4:referenceNotToAPatient": "Group/g1" });
});

test("Immunization/occurrenceDateTime is vaccinationOccurrenceTime", () => {
  assert.deepEqual(version["cascade:vaccinationOccurrenceTime"], [`${source.occurrenceDateTime}^^xsd:date`]);
});

test("Immunization/occurrenceDateTime written to the minute keeps what was written on its padded node", () => {
  const minute = convert(change(source, "occurrenceDateTime", "2019-03-14T09:30Z"));
  const padded = minute.node(minute.version["cascade:paddedDateTime"]);
  assert.deepEqual(padded["cascade:paddedDateTimeProperty"], ["cascade:vaccinationOccurrenceTime"]);
  assert.deepEqual(padded["cascade:timeAsWritten"], ["2019-03-14T09:30Z"]);
});

test("Immunization/_occurrenceDateTime/extension: a data-absent-reason says why there is no occurrence time", () => {
  const withoutTime = change(source, "occurrenceDateTime", undefined);
  const unknown = convert(change(withoutTime, "_occurrenceDateTime", { extension: [ABSENT_REASON] }));
  assert.equal(unknown.version["cascade:vaccinationOccurrenceTime"], undefined);
  assert.deepEqual(unknown.absent, { "cascade:vaccinationOccurrenceTime": UNKNOWN });
});

test("Immunization/recorded is recordedDate, typed by how precisely it was written", () => {
  const recorded = convert(change(source, "recorded", "2026-10-03T11:20:00Z"), { facts });
  assert.deepEqual(recorded.version["cascade:recordedDate"], ["2026-10-03T11:20:00Z^^xsd:dateTime"]);
  const day = convert(change(source, "recorded", "2026-10-03"));
  assert.deepEqual(day.version["cascade:recordedDate"], ["2026-10-03^^xsd:date"]);
});

test("Immunization/_recorded/extension: a data-absent-reason says why there is no recordedDate", () => {
  const unrecorded = change(change(source, "recorded", undefined), "_recorded", { extension: [ABSENT_REASON] });
  assert.deepEqual(convert(unrecorded).absent, { "cascade:recordedDate": UNKNOWN });
});

test("Immunization/recorded that is no date is not carried, and is reported", () => {
  const impossible = convert(change(source, "recorded", "2026-10-32"), { facts });
  assert.equal(impossible.version["cascade:recordedDate"], undefined);
  assert.deepEqual(impossible.notes["/recorded"], { "fhirr4:dateNotCarried": "2026-10-32" });
});

test("Immunization/primarySource is primarySource as it is sent", () => {
  for (const sent of [true, false]) {
    const made = convert(change(source, "primarySource", sent));
    assert.deepEqual(made.version["cascade:primarySource"], [`${sent}^^xsd:boolean`]);
  }
  assert.equal(convert(change(source, "primarySource", undefined)).version["cascade:primarySource"], undefined);
});

test("Immunization/lotNumber is vaccineLotNumber", () => {
  assert.deepEqual(version["cascade:vaccineLotNumber"], [source.lotNumber]);
});

test("Immunization/site/coding/display is vaccinationBodySiteText when there is no text: the first display", () => {
  const displayed = change(source, "site.coding", [{ display: "First display" }, { display: "Second display" }]);
  const untexted = change(displayed, "site.text", undefined);
  assert.deepEqual(convert(untexted).version["cascade:vaccinationBodySiteText"], ["First display"]);
});

test("Immunization/site/text is vaccinationBodySiteText", () => {
  assert.deepEqual(version["cascade:vaccinationBodySiteText"], [source.site.text]);
});

test("Immunization/route/coding/display is vaccinationRouteText when there is no text: the first display", () => {
  const displayed = change(source, "route.coding", [{ display: "First display" }, { display: "Second display" }]);
  const untexted = change(displayed, "route.text", undefined);
  assert.deepEqual(convert(untexted).version["cascade:vaccinationRouteText"], ["First display"]);
});

test("Immunization/route/text is vaccinationRouteText", () => {
  assert.deepEqual(version["cascade:vaccinationRouteText"], [source.route.text]);
});

test("An Immunization's route coding is not carried as a code, and is reported holding its code", () => {
  const coded = convert(change(source, "route.coding[0].code", "IM"), { facts });
  assert.deepEqual(coded.version, version);
  assert.deepEqual(coded.notes["/route/coding/0/code"], { "fhirr4:vaccinationRouteCodingNotCarried": "IM" });
});

test("An immunization's site coding is reported as not carried, holding its code", () => {
  const coded = convert(change(source, "site.coding[0].code", "368208006"), { facts });
  assert.deepEqual(coded.version, version);
  assert.deepEqual(coded.notes["/site/coding/0/code"], { "fhirr4:vaccinationSiteCodingNotCarried": "368208006" });
});

const DOSE = "cascade:vaccineDoseQuantity";
const NOT_CARRIED = "fhirr4:vaccinationDoseQuantityNotCarried";
const OUTSIDE_UCUM = "fhirr4:doseUnitCodeOutsideUcum";
const doseOf = (made) => made.node(made.version[DOSE]);

test("Immunization/doseQuantity is the vaccineDoseQuantity node: the number as written and as a decimal, its UCUM unit and its text", () => {
  const dose = doseOf(convert(source, { facts }));
  assert.equal(version["cascade:vaccineDoseQuantityText"], undefined);
  assert.equal(version[DOSE].length, 1);
  assert.deepEqual([dose["cascade:decimalValue"], dose["cascade:writtenValue"], dose["cascade:ucumUnit"], dose["cascade:unitText"]], [["0.5^^xsd:decimal"], ["0.5"], ["mL"], ["mL"]]);
  assert.equal(dose["cascade:quantityComparator"], undefined);
});

test("Immunization/doseQuantity/system: a unit code is a ucumUnit only where the system is UCUM's, else it is reported at the code", () => {
  const other = convert(change(source, "doseQuantity.system", "http://example.org/units"), { facts });
  const dose = doseOf(other);
  assert.equal(dose["cascade:ucumUnit"], undefined);
  assert.deepEqual(dose["cascade:unitText"], ["mL"]);
  assert.deepEqual(other.notes["/doseQuantity/code"], { [OUTSIDE_UCUM]: "mL" });
  const unsaid = doseOf(convert(change(source, "doseQuantity.system", undefined), { facts }));
  assert.equal(unsaid["cascade:ucumUnit"], undefined);
});

test("Immunization/doseQuantity/value alone is a node with no unit, written as the source wrote it", () => {
  const dose = doseOf(convert(change(source, "doseQuantity", { value: 2.0 }), { facts }));
  assert.deepEqual([dose["cascade:decimalValue"], dose["cascade:writtenValue"]], [["2^^xsd:decimal"], ["2"]]);
  assert.equal(dose["cascade:unitText"], undefined);
  assert.equal(dose["cascade:ucumUnit"], undefined);
});

test("Immunization/doseQuantity with a comparator is no dose: it is reported at the quantity, holding the comparator", () => {
  const bounded = convert(change(source, "doseQuantity.comparator", ">"), { facts });
  assert.equal(bounded.version[DOSE], undefined);
  assert.deepEqual(bounded.notes["/doseQuantity"], { [NOT_CARRIED]: ">" });
});

test("Immunization/doseQuantity with no number, or none that is a decimal, is no dose: it is reported at the quantity", () => {
  const valueless = convert(change(source, "doseQuantity", { unit: "mL" }), { facts });
  assert.equal(valueless.version[DOSE], undefined);
  assert.deepEqual(valueless.notes["/doseQuantity"], { [NOT_CARRIED]: "mL" });
  const nonsense = convert(change(source, "doseQuantity.value", "half"), { facts });
  assert.equal(nonsense.version[DOSE], undefined);
  assert.deepEqual(nonsense.notes["/doseQuantity"], { [NOT_CARRIED]: "half" });
  const huge = convert(change(source, "doseQuantity.value", 1e25), { facts });
  assert.equal(huge.version[DOSE], undefined);
  assert.deepEqual(huge.notes["/doseQuantity"], { [NOT_CARRIED]: "1e+25" });
});

test("Immunization/doseQuantity that holds nothing writes nothing and reports nothing", () => {
  const empty = convert(change(source, "doseQuantity", {}), { facts });
  assert.equal(empty.version[DOSE], undefined);
  assert.equal(empty.notes["/doseQuantity"], undefined);
});

test("Immunization/note/text is addedNoteText, for every note", () => {
  assert.deepEqual(version["cascade:addedNoteText"], ["Given with the left hand.", "Mild soreness later."]);
});

// What the adapter chooses between, and what it reports and does not carry.

test("An Immunization's occurrenceDateTime that is not a FHIR date is not carried, reported at its place", () => {
  const impossible = convert(change(source, "occurrenceDateTime", "2026-02-30"), { facts });
  assert.equal(impossible.version["cascade:vaccinationOccurrenceTime"], undefined);
  assert.deepEqual(impossible.notes["/occurrenceDateTime"], { "fhirr4:dateNotCarried": "2026-02-30" });
});

test("An Immunization's encounter is not carried", () => {
  const encountered = convert(change(source, "encounter", { reference: "Encounter/enc-1" }), { facts });
  assert.deepEqual(encountered.version, version);
});

test("An Immunization's primarySource is not carried", () => {
  const sourced = convert(change(source, "primarySource", true), { facts });
  assert.deepEqual(sourced.version, version);
});

test("An Immunization with no id is named by what it holds: same content, same record; other, another", () => {
  const unnamed = change(source, "id", undefined);
  assert.equal(convert(unnamed).record.id, convert(unnamed).record.id);
  assert.notEqual(convert(change(unnamed, "lotNumber", "Z1")).record.id, convert(unnamed).record.id);
});
