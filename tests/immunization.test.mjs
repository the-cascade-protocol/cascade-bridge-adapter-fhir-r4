// How each field of a FHIR Immunization is carried: a test for each field,
// its name starting with the field. `source` is converted once; a test that needs the document to
// differ converts a copy with that one place changed.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { change, convert, notCarried } from "./small-tests.mjs";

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

test("Immunization/site/coding/display is bodySiteText when there is no text: the first display", () => {
  const displayed = change(source, "site.coding", [{ display: "First display" }, { display: "Second display" }]);
  const untexted = change(displayed, "site.text", undefined);
  assert.deepEqual(convert(untexted).version["cascade:bodySiteText"], ["First display"]);
});

test("Immunization/site/text is bodySiteText", () => {
  assert.deepEqual(version["cascade:bodySiteText"], [source.site.text]);
});

test("Immunization/route/coding/display is vaccinationRouteText when there is no text: the first display", () => {
  const displayed = change(source, "route.coding", [{ display: "First display" }, { display: "Second display" }]);
  const untexted = change(displayed, "route.text", undefined);
  assert.deepEqual(convert(untexted).version["cascade:vaccinationRouteText"], ["First display"]);
});

test("Immunization/route/text is vaccinationRouteText", () => {
  assert.deepEqual(version["cascade:vaccinationRouteText"], [source.route.text]);
});

test("Immunization/route/coding is a vaccinationRouteCode, or one in another system", () => {
  const coding = [{ system: "http://snomed.info/sct", code: "78421000" }, { system: "http://example.org/routes", code: "IM" }];
  const made = convert(change(source, "route.coding", coding), { facts });
  assert.deepEqual(made.version["cascade:vaccinationRouteCode"], ["http://snomed.info/id/78421000"]);
  assert.deepEqual(made.version["cascade:vaccinationRouteCodeInOtherSystem"], ["IM^^http://example.org/routes"]);
  assert.equal(made.notes["/route/coding/0/code"], undefined);
});

test("Immunization/site/coding is a bodySiteCode; a code with no system is reported", () => {
  const coded = convert(change(source, "site.coding", [{ system: "http://snomed.info/sct", code: "368208006" }]), { facts });
  assert.deepEqual(coded.version["cascade:bodySiteCode"], ["http://snomed.info/id/368208006"]);
  const unsystemed = convert(change(source, "site.coding", [{ code: "368208006" }]), { facts });
  assert.equal(unsystemed.version["cascade:bodySiteCode"], undefined);
  assert.deepEqual(unsystemed.notes["/site/coding/0/code"], { "fhirr4:codingNotCarried": "368208006" });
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

test("An Immunization with no id is named by what it holds: same content, same record; other, another", () => {
  const unnamed = change(source, "id", undefined);
  assert.equal(convert(unnamed).record.id, convert(unnamed).record.id);
  assert.notEqual(convert(change(unnamed, "lotNumber", "Z1")).record.id, convert(unnamed).record.id);
});

const UNREAD = "fhirr4:elementNotRead";
const SNOMED_SYSTEM = "http://snomed.info/sct";
const made = (name, value) => convert(change(source, name, value), { facts });
const nodesOf = (conversion, term) => (conversion.version[term] ?? []).map((name) => conversion.node(name));
const said = (text, code) => ({ text, coding: [{ system: SNOMED_SYSTEM, code }] });

test("Immunization/vaccineCode/coding of a system other than CVX, or with no system or code, is reported", () => {
  const coding = [{ system: SNOMED_SYSTEM, code: "86198006" }, { code: "158" }, { system: "http://hl7.org/fhir/sid/cvx" }];
  const other = made("vaccineCode.coding", coding);
  assert.equal(other.version["cascade:vaccineCode"], undefined);
  assert.deepEqual(other.notes["/vaccineCode/coding/0/code"], { "fhirr4:codingNotCarried": "86198006" });
  assert.deepEqual(other.notes["/vaccineCode/coding/1/code"], { "fhirr4:codingNotCarried": "158" });
  assert.ok("/vaccineCode/coding/2/system" in other.notes);
});

test("Immunization/identifier is a dcterms:identifier typed by its system; with none it is reported", () => {
  const identified = made("identifier", [{ system: "urn:example", value: "V-1" }, { value: "V-2" }]);
  assert.deepEqual(identified.version["dcterms:identifier"], ["V-1^^urn:example"]);
  assert.deepEqual(identified.notes["/identifier/1"], { "fhirr4:businessIdentifierNotCarried": "V-2" });
});

test("Immunization/reasonCode/text is reasonText, one per reason, and its coding a reasonCode", () => {
  const reasons = made("reasonCode", [said("Travel", "1"), { coding: [{ system: SNOMED_SYSTEM, code: "2", display: "Not words" }] }]);
  assert.deepEqual(reasons.version["cascade:reasonText"], ["Travel"]);
  assert.deepEqual(reasons.version["cascade:reasonCode"], ["http://snomed.info/id/1", "http://snomed.info/id/2"]);
});

test("Immunization/statusReason is statusReasonText and statusReasonCode", () => {
  const refused = made("statusReason", said("Patient refused", "105480006"));
  assert.deepEqual(refused.version["cascade:statusReasonText"], ["Patient refused"]);
  assert.deepEqual(refused.version["cascade:statusReasonCode"], ["http://snomed.info/id/105480006"]);
});

test("Immunization/occurrenceString is vaccinationOccurrenceText", () => {
  const undated = change(source, "occurrenceDateTime", undefined);
  const worded = convert(change(undated, "occurrenceString", "as a child"), { facts });
  assert.deepEqual(worded.version["cascade:vaccinationOccurrenceText"], ["as a child"]);
});

test("Immunization/expirationDate is vaccineExpirationDate", () => {
  assert.deepEqual(made("expirationDate", "2027-01-31").version["cascade:vaccineExpirationDate"], ["2027-01-31^^xsd:date"]);
});

test("Immunization/isSubpotent is subpotent, only where stated and a boolean", () => {
  assert.deepEqual(made("isSubpotent", false).version["cascade:subpotent"], ["false^^xsd:boolean"]);
  assert.equal(version["cascade:subpotent"], undefined);
  const worded = made("isSubpotent", "true");
  assert.equal(worded.version["cascade:subpotent"], undefined);
  assert.deepEqual(worded.notes["/isSubpotent"], { [UNREAD]: "true" });
});

test("Immunization/subpotentReason is subpotentReasonText and code, for every reason", () => {
  const reasons = made("subpotentReason", [said("Cold chain", "1"), said("Partial dose", "2")]);
  assert.deepEqual(reasons.version["cascade:subpotentReasonText"], ["Cold chain", "Partial dose"]);
  assert.equal(reasons.version["cascade:subpotentReasonCode"].length, 2);
});

test("Immunization/reportOrigin is reportOriginText and reportOriginCode", () => {
  const origin = made("reportOrigin", said("Parent's record", "1"));
  assert.deepEqual(origin.version["cascade:reportOriginText"], ["Parent's record"]);
  assert.deepEqual(origin.version["cascade:reportOriginCode"], ["http://snomed.info/id/1"]);
});

test("Immunization/protocolApplied is a protocolApplied node: dose, doses, series and target diseases", () => {
  const protocol = { series: "Primary", doseNumberPositiveInt: 2, seriesDosesString: "annual", targetDisease: [said("Influenza", "6142004")] };
  const [node] = nodesOf(made("protocolApplied", [protocol]), "cascade:protocolApplied");
  assert.deepEqual(node["cascade:doseNumber"], ["2^^xsd:integer"]);
  assert.deepEqual(node["cascade:seriesDoses"], ["annual"]);
  assert.deepEqual(node["cascade:protocolSeries"], ["Primary"]);
  assert.deepEqual(node["cascade:targetDiseaseText"], ["Influenza"]);
  assert.deepEqual(node["cascade:targetDiseaseCode"], ["http://snomed.info/id/6142004"]);
});

test("Immunization/protocolApplied/doseNumberString stays words, though it is a number", () => {
  const [node] = nodesOf(made("protocolApplied", [{ doseNumberString: "2" }]), "cascade:protocolApplied");
  assert.deepEqual(node["cascade:doseNumber"], ["2"]);
});

test("Immunization/protocolApplied/doseNumber absent for a reason is why doseNumber is absent", () => {
  const absent = { extension: [{ url: "http://hl7.org/fhir/StructureDefinition/data-absent-reason", valueCode: "unknown" }] };
  const conversion = made("protocolApplied", [{ _doseNumberPositiveInt: absent }]);
  const [node] = nodesOf(conversion, "cascade:protocolApplied");
  const absence = conversion.node(node["cascade:valueAbsentForReason"]);
  assert.deepEqual(absence["cascade:absentValueProperty"], ["cascade:doseNumber"]);
});

test("Immunization/protocolApplied/authority is reported, not carried", () => {
  const conversion = made("protocolApplied", [{ doseNumberPositiveInt: 1, authority: { display: "CDC" } }]);
  assert.deepEqual(conversion.notes["/protocolApplied/0/authority"], { "fhirr4:protocolAuthorityNotCarried": "CDC" });
});

test("Immunization/protocolApplied: two that differ only in it stay two versions", () => {
  const dosed = (number) => made("protocolApplied", [{ doseNumberPositiveInt: number }]).version.id;
  assert.notEqual(dosed(1), dosed(2));
});

test("Immunization/protocolApplied of a wrong JSON type, or empty, is reported and writes no node", () => {
  const wrong = ["x", [], {}, ["x"], [{}], [{ doseNumberPositiveInt: "2" }], [{ doseNumberPositiveInt: 0 }], [{ doseNumberPositiveInt: 1.5 }],
    [{ doseNumberString: 2 }], [{ series: " " }], [{ targetDisease: "x" }], [{ targetDisease: [{}] }], [{ doseNumberPositiveInt: 1, doseNumberString: "1" }]];
  for (const value of wrong) {
    const conversion = made("protocolApplied", value);
    assert.equal(conversion.version["cascade:protocolApplied"], undefined, JSON.stringify(value));
    assert.ok(Object.keys(conversion.notes).some((place) => place.startsWith("/protocolApplied")), JSON.stringify(value));
  }
});

test("Immunization/reaction is a vaccinationReaction node: date, detail's record and whether self-reported", () => {
  const reaction = { date: "2026-10-03", detail: { reference: "Observation/o1" }, reported: true };
  const [node] = nodesOf(made("reaction", [reaction]), "cascade:vaccinationReaction");
  assert.deepEqual(node["cascade:vaccinationReactionDate"], ["2026-10-03^^xsd:date"]);
  assert.equal(node["cascade:vaccinationReactionDetail"].length, 1);
  assert.deepEqual(node["cascade:vaccinationReactionReported"], ["true^^xsd:boolean"]);
});

test("Immunization/reaction/detail that is a contained resource with no table is reported, not linked", () => {
  const contained = [{ resourceType: "Observation", id: "o1", status: "final", code: { text: "Fever" } }];
  const unlinked = convert(change(change(source, "contained", [{ resourceType: "Basic", id: "o1" }]), "reaction", [{ detail: { reference: "#o1" } }]), { facts });
  assert.equal(unlinked.version["cascade:vaccinationReaction"], undefined);
  assert.ok("/reaction/0/detail/reference" in unlinked.notes);
  const linked = convert(change(change(source, "contained", contained), "reaction", [{ detail: { reference: "#o1" } }]), { facts });
  assert.ok(linked.version["cascade:vaccinationReaction"]);
});

test("Immunization/reaction of a wrong JSON type, or empty, is reported and writes no node", () => {
  for (const value of ["x", [], {}, ["x"], [{}], [{ date: 2026 }], [{ date: { y: 1 } }], [{ detail: "x" }], [{ detail: {} }], [{ reported: "yes" }]]) {
    const conversion = made("reaction", value);
    assert.equal(conversion.version["cascade:vaccinationReaction"], undefined, JSON.stringify(value));
    assert.ok(Object.keys(conversion.notes).some((place) => place.startsWith("/reaction")), JSON.stringify(value));
  }
});

test("Immunization's text fields of a wrong JSON type, or empty, are reported and not written", () => {
  for (const [name, term, value] of [
    ["occurrenceString", "vaccinationOccurrenceText", 7], ["occurrenceString", "vaccinationOccurrenceText", " "],
    ["expirationDate", "vaccineExpirationDate", {}], ["expirationDate", "vaccineExpirationDate", ""],
    ["reportOrigin", "reportOriginText", "parent"], ["reportOrigin", "reportOriginText", {}],
    ["statusReason", "statusReasonText", []], ["subpotentReason", "subpotentReasonText", {}],
    ["reasonCode", "reasonText", "travel"], ["reasonCode", "reasonText", [{ text: 7 }]],
  ]) {
    const conversion = made(name, value);
    assert.equal(conversion.version[`cascade:${term}`], undefined, `${name} ${JSON.stringify(value)}`);
    assert.ok(Object.keys(conversion.notes).some((place) => place.startsWith(`/${name}`)), `${name} ${JSON.stringify(value)}`);
  }
});

test("Immunization/statusReason/coding/display, which no word is read from, is told as not carried", () => {
  const reason = { coding: [{ system: "urn:l", code: "z", display: "Patient refused" }] };
  const left = notCarried(change(source, "statusReason", reason), { facts });
  assert.deepEqual(left["Immunization/statusReason/coding/display"], { count: 1, first: "/statusReason/coding/0/display" });
});

test("Immunization/performer/actor is a participant by performer: its name and its practitioner", () => {
  const made = convert(change(source, "performer", [{ actor: { reference: "Practitioner/p9", display: "Dr. Ana Reyes" } }]), { facts });
  const participant = made.node(made.version["cascade:performer"]);
  assert.deepEqual(participant["foaf:name"], ["Dr. Ana Reyes"]);
  assert.equal(participant["cascade:participantPractitioner"]?.length, 1);
});

test("Immunization/manufacturer is a participant by manufacturer: an organization's name, never a person's", () => {
  const made = convert(change(source, "manufacturer", { display: "Harrow Pharma" }), { facts });
  const participant = made.node(made.version["cascade:manufacturer"]);
  assert.deepEqual(participant["cascade:participantOrganizationName"], ["Harrow Pharma"]);
  assert.equal(participant["foaf:name"], undefined);
});

test("Immunization/location is locationName: the reference's display", () => {
  const made = convert(change(source, "location", { display: "Larkspur Clinic, Room 3" }), { facts });
  assert.deepEqual(made.version["cascade:locationName"], ["Larkspur Clinic, Room 3"]);
});

test("Immunization/encounter is cascade:encounter, whether or not the document holds the visit", () => {
  const made = convert(change(source, "encounter", { reference: "Encounter/gone" }), { facts });
  assert.equal(made.version["cascade:encounter"]?.length, 1);
});

// STU3's Immunization.notGiven, by HL7's map to R4: "src.notGiven where value = true -> tgt.status = 'not-done'",
// hl7.org/fhir/R4/immunization-version-maps.html, read 2027-01-01.
test("Immunization/notGiven of true, as STU3 says it did not happen, is the status not-done, never read as done", () => {
  const earlier = (status, value) => convert(change(change(source, "status", status), "notGiven", value), { facts });
  const undone = earlier("completed", true);
  assert.deepEqual(undone.version["cascade:workflowStatus"], ["not-done"]);
  assert.deepEqual(undone.notes["/status"], { "fhirr4:statusReplacedByNotDone": "completed" });
  assert.deepEqual(earlier(undefined, true).version["cascade:workflowStatus"], ["not-done"]);
  const done = earlier("completed", false);
  assert.deepEqual(done.version["cascade:workflowStatus"], ["completed"]);
  assert.equal(done.notes["/status"], undefined);
  assert.equal(done.notes["/notGiven"], undefined);
});

test("Immunization/notGiven beside a status of entered-in-error leaves the mark, and is reported, as is a value that is no boolean", () => {
  const earlier = (status, value) => convert(change(change(source, "status", status), "notGiven", value), { facts });
  const withdrawn = earlier("entered-in-error", true);
  assert.deepEqual(withdrawn.version["cascade:workflowStatus"], ["entered-in-error"]);
  assert.deepEqual(withdrawn.notes["/notGiven"], { "fhirr4:notDoneNotCarried": "true" });
  const unread = earlier("completed", "yes");
  assert.deepEqual(unread.version["cascade:workflowStatus"], ["completed"]);
  assert.deepEqual(unread.notes["/notGiven"], { "fhirr4:notDoneNotCarried": "yes" });
});

// DSTU2's Immunization.wasNotGiven, by HL7's map to STU3: "src.wasNotGiven -> tgt.notGiven", github.com/HL7/fhir-cross-version,
// commit 8113cd23, input/R2toR3/Immunization.fml, read 2027-01-01; then STU3's, as above.
test("Immunization/wasNotGiven of true, as DSTU2 says it did not happen, is the status not-done, and of false leaves the status", () => {
  const undone = convert(change(source, "wasNotGiven", true), { facts });
  assert.deepEqual(undone.version["cascade:workflowStatus"], ["not-done"]);
  const done = convert(change(source, "wasNotGiven", false), { facts });
  assert.deepEqual(done.version["cascade:workflowStatus"], version["cascade:workflowStatus"]);
  assert.equal(notCarried(change(source, "wasNotGiven", false), { facts })["Immunization/wasNotGiven"], undefined);
});

test("Immunization: what is refused of a status and of notGiven or wasNotGiven beside it is said to be lost", () => {
  const left = (status, name, value) => notCarried(change(change(source, "status", status), name, value), { facts });
  for (const [name, says, odd] of [["notGiven", true, "zz"], ["wasNotGiven", true, "zz"]]) {
    const replaced = left("completed", name, says);
    assert.deepEqual(replaced["Immunization/status"], { count: 1, first: "/status" });
    assert.equal(replaced[`Immunization/${name}`], undefined);
    for (const unread of [left("entered-in-error", name, says), left("completed", name, odd)]) {
      assert.deepEqual(unread[`Immunization/${name}`], { count: 1, first: `/${name}` });
      assert.equal(unread["Immunization/status"], undefined);
    }
    assert.equal(left("not-done", name, says)["Immunization/status"], undefined);
  }
});
