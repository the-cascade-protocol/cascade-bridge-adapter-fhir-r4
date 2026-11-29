// How each field of a FHIR Observation that is a lab result is mapped: a test for each line of vocab/fhir-carried.txt,
// its name starting with that line. `source` is converted once; a test that needs the document to differ converts
// a copy with that one place changed. What an Observation holds that is a variant or a diagnostic implication is
// in observation-genomics.test.mjs.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { change, convert, reportedWithoutRecord } from "../../cascade-bridge-rs/hosts/node/small-tests.mjs";

const source = JSON.parse(readFileSync(new URL("./observation.json", import.meta.url), "utf8"));
const facts = "fixtures/facts/meridian.ttl";
const { version, record, arrival, notes, node } = convert(source, { facts });
const SERVER = "https://fhir.meridian.example/api/FHIR/R4";
const UCUM = "http://unitsofmeasure.org";
const LOINC = "http://loinc.org";
const SNOMED = "http://snomed.info/sct";
const DAR = "http://terminology.hl7.org/CodeSystem/data-absent-reason";
const REFERENCE_RANGE_MEANING = "http://terminology.hl7.org/CodeSystem/referencerange-meaning";
const TIME = "cascade:resultClinicallyRelevantTime";
const NOT_A_LAB_RESULT = "fhirr4:observationNotLabResult";

const changed = (path, value) => convert(change(source, path, value));
const valueless = change(source, "valueQuantity", undefined);
const withValue = (name, value) => convert(change(valueless, name, value));
const nodeOf = ({ version, node }, term) => node(version[term][0]);

test("Observation/id is the record's sourceRecordId, and the end of its sourceUrl", () => {
  assert.deepEqual(record["cascade:sourceRecordId"], [source.id]);
  assert.deepEqual(record["cascade:sourceUrl"], [`${SERVER}/Observation/${source.id}`]);
});

test("Observation/id names the record: another id, another record; the same id, other content, the same", () => {
  assert.notEqual(convert(change(source, "id", "another"), { facts }).record.id, record.id);
  assert.equal(convert(change(source, "status", "amended"), { facts }).record.id, record.id);
});

test("Observation/meta: versionId and lastUpdated are the arrival's pav:version and pav:lastUpdateOn", () => {
  assert.deepEqual(arrival["pav:version"], [source.meta.versionId]);
  assert.deepEqual(arrival["pav:lastUpdateOn"], [`${source.meta.lastUpdated}^^xsd:dateTime`]);
});

test("Observation/identifier/system types the identifier; with none, or none a URI, it is a plain string", () => {
  assert.deepEqual(version["dcterms:identifier"], ["GLU-2026-0414^^https://lab.meridian.example/orders"]);
  assert.deepEqual(changed("identifier[0].system", undefined).version["dcterms:identifier"], ["GLU-2026-0414"]);
  assert.deepEqual(changed("identifier[0].system", "mysys").version["dcterms:identifier"], ["GLU-2026-0414"]);
});

test("Observation/identifier/value is a dcterms:identifier; a blank or missing one is not carried", () => {
  const second = { system: "https://lab.meridian.example/accessions", value: "A-1" };
  assert.deepEqual(changed("identifier[1]", second).version["dcterms:identifier"], [
    "A-1^^https://lab.meridian.example/accessions",
    "GLU-2026-0414^^https://lab.meridian.example/orders",
  ]);
  assert.equal(changed("identifier[0].value", "").version["dcterms:identifier"], undefined);
  assert.equal(changed("identifier[0].value", undefined).version["dcterms:identifier"], undefined);
});

test("Observation/status is workflowStatus", () => {
  assert.deepEqual(version["cascade:workflowStatus"], [source.status]);
});

test("Observation/category/coding/system: a laboratory code of another system makes no lab result, reported", () => {
  const other = change(source, "category[0].coding[0].system", "http://example.org/categories");
  assert.deepEqual(reportedWithoutRecord(other)[""], { [NOT_A_LAB_RESULT]: "laboratory" });
});

test("Observation/category/coding/code: laboratory makes a lab result; any other category makes none, reported", () => {
  assert.deepEqual(record["rdf:type"], ["cascade:LaboratoryTestResult"]);
  const vital = change(source, "category[0].coding[0].code", "vital-signs");
  assert.deepEqual(reportedWithoutRecord(vital)[""], { [NOT_A_LAB_RESULT]: "vital-signs" });
});

test("Observation/code/coding/system: a LOINC or SNOMED CT code is a testCode; another's is kept as it is", () => {
  const acme = { system: "http://acme.example/codes", code: "GLU", display: "Acme glucose" };
  const other = changed("code.coding[1]", acme);
  assert.deepEqual(other.version["cascade:testCode"], ["http://loinc.org/rdf/2345-7"]);
  assert.deepEqual(other.version["cascade:testCodeInOtherSystem"], ["GLU^^http://acme.example/codes"]);
});

test("Observation/code/coding/code is a testCode: the code's term in its system's table, for every coding", () => {
  assert.deepEqual(version["cascade:testCode"], ["http://loinc.org/rdf/2345-7", "http://snomed.info/id/166900001"]);
});

test("Observation/code/coding/code written with spaces around it is the same testCode", () => {
  assert.deepEqual(changed("code.coding[0].code", " 2345-7 ").version["cascade:testCode"], [
    "http://loinc.org/rdf/2345-7",
    "http://snomed.info/id/166900001",
  ]);
});

test("Observation/code/coding/system missing: the coding is not carried, and reported at its code", () => {
  const unsystemed = changed("code.coding[1]", { code: "GLU" });
  assert.deepEqual(unsystemed.version["cascade:testCode"], ["http://loinc.org/rdf/2345-7"]);
  assert.deepEqual(unsystemed.notes["/code/coding/1/code"], { "fhirr4:codingNotCarried": "GLU" });
});

test("Observation/code/coding/display is testName when there is no code/text: the first display", () => {
  const untexted = change(source, "code.text", undefined);
  assert.deepEqual(convert(untexted).version["cascade:testName"], ["Glucose [Mass/volume] in Serum or Plasma"]);
  const firstWithout = change(untexted, "code.coding[0].display", undefined);
  assert.deepEqual(convert(firstWithout).version["cascade:testName"], ["Serum glucose level"]);
});

test("Observation/code/text is testName", () => {
  assert.deepEqual(version["cascade:testName"], [source.code.text]);
});

test("Observation/subject/reference links the lab result to that patient's record", () => {
  const patient = convert({ resourceType: "Patient", id: source.subject.reference.split("/")[1] }, { facts });
  assert.deepEqual(version["cascade:patient"], [patient.record.id]);
});

test("Observation/subject/reference to a Group, in a Bundle entry: no link, reported at the entry", () => {
  const toGroup = change(source, "subject.reference", "Group/g1");
  const bundle = { resourceType: "Bundle", type: "collection", entry: [{ resource: toGroup }] };
  const group = convert(bundle, { at: "/entry/0", facts });
  assert.equal(group.version["cascade:patient"], undefined);
  assert.deepEqual(group.notes["/resource/subject/reference"], { "fhirr4:referenceNotToAPatient": "Group/g1" });
});

test("Observation/effectiveDateTime is resultClinicallyRelevantTime, typed by how precisely it was written", () => {
  assert.deepEqual(version[TIME], [`${source.effectiveDateTime}^^xsd:dateTime`]);
  assert.deepEqual(changed("effectiveDateTime", "2026-04-14").version[TIME], ["2026-04-14^^xsd:date"]);
  assert.deepEqual(changed("effectiveDateTime", "2026-04").version[TIME], ["2026-04^^xsd:gYearMonth"]);
  assert.deepEqual(changed("effectiveDateTime", "2026").version[TIME], ["2026^^xsd:gYear"]);
});

test("Observation/effectiveDateTime written to the minute is padded to the second, keeping what was written", () => {
  const minute = changed("effectiveDateTime", "2026-04-14T08:05-04:00");
  assert.deepEqual(minute.version[TIME], ["2026-04-14T08:05:00-04:00^^xsd:dateTime"]);
  const padded = nodeOf(minute, "cascade:paddedDateTime");
  assert.deepEqual(padded["cascade:timeAsWritten"], ["2026-04-14T08:05-04:00"]);
});

test("Observation/effectiveDateTime that is no date is not carried, and is reported", () => {
  const impossible = changed("effectiveDateTime", "2026-02-30");
  assert.equal(impossible.version[TIME], undefined);
  assert.deepEqual(impossible.notes["/effectiveDateTime"], { "fhirr4:dateNotCarried": "2026-02-30" });
});

test("Observation/_effectiveDateTime/extension: a data-absent-reason says why there is no time", () => {
  const reason = { url: "http://hl7.org/fhir/StructureDefinition/data-absent-reason", valueCode: "unknown" };
  const undated = change(source, "effectiveDateTime", undefined);
  const unknown = convert(change(undated, "_effectiveDateTime", { extension: [reason] }));
  assert.deepEqual(unknown.absent, { [TIME]: "https://ns.cascadeprotocol.org/codes/data-absent-reason/unknown" });
});

test("Observation/effectivePeriod/start is the time where there is no effectiveDateTime; its end is reported", () => {
  const period = { start: "2026-04-14T08:00:00Z", end: "2026-04-14T09:00:00Z" };
  const undated = change(source, "effectiveDateTime", undefined);
  const spanned = convert(change(undated, "effectivePeriod", period));
  assert.deepEqual(spanned.version[TIME], ["2026-04-14T08:00:00Z^^xsd:dateTime"]);
  assert.deepEqual(spanned.notes["/effectivePeriod/end"], { "fhirr4:effectivePeriodEndNotCarried": period.end });
});

test("Observation/effectiveInstant is resultClinicallyRelevantTime where there is no effectiveDateTime", () => {
  const undated = change(source, "effectiveDateTime", undefined);
  const instant = convert(change(undated, "effectiveInstant", "2026-04-14T08:00:00Z"));
  assert.deepEqual(instant.version[TIME], ["2026-04-14T08:00:00Z^^xsd:dateTime"]);
});

test("Observation/performer/reference: the Organization it names is who the lab result is attributed to", () => {
  const lab = convert({ resourceType: "Organization", id: "org-lab-1" }, { facts });
  assert.deepEqual(version["prov:wasAttributedTo"], [lab.record.id]);
});

test("Observation/valueQuantity/comparator is quantityComparator of the value, where it is one of <, <=, >=, >", () => {
  const below = nodeOf(changed("valueQuantity.comparator", "<"), "cascade:resultQuantity");
  assert.deepEqual(below["cascade:quantityComparator"], ["<"]);
  assert.equal(nodeOf({ version, node }, "cascade:resultQuantity")["cascade:quantityComparator"], undefined);
});

test("Observation/valueQuantity/comparator that is none of the four: the value is text, and it is reported", () => {
  const equal = changed("valueQuantity.comparator", "=");
  assert.deepEqual(equal.version["cascade:resultValueKind"], ["cascade:TextResultValue"]);
  assert.deepEqual(equal.version["cascade:resultValueText"], ["=6.8"]);
  assert.deepEqual(equal.notes["/valueQuantity/comparator"], { "fhirr4:labResultNumberRefused": "=" });
});

test("Observation/valueQuantity/system: the quantity's code is a ucumUnit only where this is UCUM", () => {
  const other = changed("valueQuantity.system", "http://example.org/units");
  assert.equal(nodeOf(other, "cascade:resultQuantity")["cascade:ucumUnit"], undefined);
  assert.deepEqual(other.notes["/valueQuantity/code"], { "fhirr4:labResultUnitCodeOutsideUcum": "mmol/L" });
});

test("Observation/valueQuantity/code is the value's ucumUnit", () => {
  assert.deepEqual(nodeOf({ version, node }, "cascade:resultQuantity")["cascade:ucumUnit"], ["mmol/L"]);
});

test("Quantity/value is the decimalValue of the number, and its writtenValue as the source wrote it", () => {
  const exponent = nodeOf(changed("valueQuantity.value", 1.5e-7), "cascade:resultQuantity");
  assert.deepEqual(exponent["cascade:decimalValue"], ["0.00000015^^xsd:decimal"]);
  assert.deepEqual(exponent["cascade:writtenValue"], ["1.5e-7"]);
  const lab = nodeOf({ version, node }, "cascade:resultQuantity");
  assert.deepEqual([lab["cascade:decimalValue"], lab["cascade:writtenValue"]], [["6.8^^xsd:decimal"], ["6.8"]]);
});

test("Quantity/value that is beyond twenty digits is no number: the value is text, and the number is reported", () => {
  const huge = changed("valueQuantity.value", 1e25);
  assert.equal(huge.version["cascade:resultQuantity"], undefined);
  assert.deepEqual(huge.version["cascade:resultValueText"], ["1e+25"]);
  assert.deepEqual(huge.version["cascade:resultUnitText"], ["mmol/L"]);
  assert.deepEqual(huge.notes["/valueQuantity/value"], { "fhirr4:labResultNumberRefused": "1e+25" });
});

test("Quantity/unit is the unitText of the number", () => {
  assert.deepEqual(nodeOf({ version, node }, "cascade:resultQuantity")["cascade:unitText"], ["mmol/L"]);
});

test("Observation/valueInteger is a quantity of that number", () => {
  const integer = withValue("valueInteger", 12);
  assert.deepEqual(integer.version["cascade:resultValueKind"], ["cascade:QuantityResultValue"]);
  assert.deepEqual(nodeOf(integer, "cascade:resultQuantity")["cascade:decimalValue"], ["12^^xsd:decimal"]);
});

test("Observation/valueString is resultValueText of a text result", () => {
  const text = withValue("valueString", "Positive");
  assert.deepEqual(text.version["cascade:resultValueKind"], ["cascade:TextResultValue"]);
  assert.deepEqual(text.version["cascade:resultValueText"], ["Positive"]);
});

test("Observation/valueCodeableConcept/coding/system: only SNOMED CT and LOINC codes are carried", () => {
  const acme = { coding: [{ system: "http://acme.example/values", code: "POS", display: "Pos" }] };
  const other = withValue("valueCodeableConcept", acme);
  assert.equal(other.version["cascade:resultValueCode"], undefined);
  assert.deepEqual(other.notes["/valueCodeableConcept/coding/0/code"], { "fhirr4:labResultValueCode": "POS" });
});

test("Observation/valueCodeableConcept/coding/code is a resultValueCode of a coded result", () => {
  const coded = { coding: [{ system: SNOMED, code: "10828004" }, { system: LOINC, code: "LA6576-8" }] };
  const answer = withValue("valueCodeableConcept", coded);
  assert.deepEqual(answer.version["cascade:resultValueKind"], ["cascade:CodedResultValue"]);
  assert.deepEqual(answer.version["cascade:resultValueCode"], [
    "http://loinc.org/rdf/LA6576-8",
    "http://snomed.info/id/10828004",
  ]);
});

test("Observation/valueCodeableConcept/coding/display is resultValueText when there is no text: the first", () => {
  const first = { system: SNOMED, code: "10828004", display: "Positive" };
  const displayed = { coding: [first, { system: LOINC, code: "LA6576-8", display: "Second" }] };
  assert.deepEqual(withValue("valueCodeableConcept", displayed).version["cascade:resultValueText"], ["Positive"]);
});

test("Observation/valueCodeableConcept/text is resultValueText, before any display", () => {
  const texted = { coding: [{ system: SNOMED, code: "10828004", display: "Positive" }], text: "Detected" };
  assert.deepEqual(withValue("valueCodeableConcept", texted).version["cascade:resultValueText"], ["Detected"]);
});

test("Observation/valueRange/low/system: a bound's code is a ucumUnit only where this is UCUM", () => {
  const mg = { value: 1, unit: "mg", system: "http://example.org/units", code: "mg" };
  const range = nodeOf(withValue("valueRange", { low: mg }), "cascade:resultValueRangeLow");
  assert.equal(range["cascade:ucumUnit"], undefined);
  assert.deepEqual(range["cascade:unitText"], ["mg"]);
});

test("Observation/valueRange/low/code is the low bound's ucumUnit", () => {
  const range = { low: { value: 1, system: UCUM, code: "mg" }, high: { value: 5, system: UCUM, code: "mg" } };
  const ranged = withValue("valueRange", range);
  assert.deepEqual(ranged.version["cascade:resultValueKind"], ["cascade:RangeResultValue"]);
  assert.deepEqual(nodeOf(ranged, "cascade:resultValueRangeLow")["cascade:ucumUnit"], ["mg"]);
});

test("Observation/valueRange/high/system: a bound's code is a ucumUnit only where this is UCUM", () => {
  const mg = { value: 5, unit: "mg", system: "http://example.org/units", code: "mg" };
  const range = nodeOf(withValue("valueRange", { high: mg }), "cascade:resultValueRangeHigh");
  assert.equal(range["cascade:ucumUnit"], undefined);
  assert.deepEqual(range["cascade:decimalValue"], ["5^^xsd:decimal"]);
});

test("Observation/valueRange/high/code is the high bound's ucumUnit", () => {
  const range = { low: { value: 1, system: UCUM, code: "mg" }, high: { value: 5, system: UCUM, code: "mg" } };
  assert.deepEqual(nodeOf(withValue("valueRange", range), "cascade:resultValueRangeHigh")["cascade:ucumUnit"], ["mg"]);
});

test("Observation/valueRatio/numerator/comparator is the numerator's quantityComparator", () => {
  const ratio = { numerator: { value: 1, comparator: ">" }, denominator: { value: 128 } };
  const titre = withValue("valueRatio", ratio);
  assert.deepEqual(titre.version["cascade:resultValueKind"], ["cascade:RatioResultValue"]);
  assert.deepEqual(nodeOf(titre, "cascade:resultRatioNumerator")["cascade:quantityComparator"], [">"]);
});

test("Observation/valueRatio/numerator/system: the numerator's code is a ucumUnit only where this is UCUM", () => {
  const other = { value: 1, system: "http://example.org/units", code: "mg" };
  const titre = withValue("valueRatio", { numerator: other, denominator: { value: 128 } });
  assert.equal(nodeOf(titre, "cascade:resultRatioNumerator")["cascade:ucumUnit"], undefined);
});

test("Observation/valueRatio/numerator/code is the numerator's ucumUnit", () => {
  const ratio = { numerator: { value: 1, system: UCUM, code: "mg" }, denominator: { value: 128 } };
  assert.deepEqual(nodeOf(withValue("valueRatio", ratio), "cascade:resultRatioNumerator")["cascade:ucumUnit"], ["mg"]);
});

test("Observation/valueRatio/denominator/comparator is the denominator's quantityComparator", () => {
  const ratio = { numerator: { value: 1 }, denominator: { value: 128, comparator: "<" } };
  const denominator = nodeOf(withValue("valueRatio", ratio), "cascade:resultRatioDenominator");
  assert.deepEqual(denominator["cascade:quantityComparator"], ["<"]);
});

test("Observation/valueRatio/denominator/system: the denominator's code is a ucumUnit only where this is UCUM", () => {
  const other = { value: 128, system: "http://example.org/units", code: "mL" };
  const titre = withValue("valueRatio", { numerator: { value: 1 }, denominator: other });
  assert.equal(nodeOf(titre, "cascade:resultRatioDenominator")["cascade:ucumUnit"], undefined);
});

test("Observation/valueRatio/denominator/code is the denominator's ucumUnit", () => {
  const ratio = { numerator: { value: 1 }, denominator: { value: 128, system: UCUM, code: "mL" } };
  const denominator = nodeOf(withValue("valueRatio", ratio), "cascade:resultRatioDenominator");
  assert.deepEqual(denominator["cascade:ucumUnit"], ["mL"]);
});

test("Observation/dataAbsentReason/coding/system: only a code of FHIR's data absent reasons says why", () => {
  const other = { coding: [{ system: "http://example.org/reasons", code: "unknown" }] };
  const unsaid = withValue("dataAbsentReason", other);
  assert.deepEqual(unsaid.absent, {});
  assert.deepEqual(unsaid.notes["/dataAbsentReason/coding/0"], { "fhirr4:absentReasonNotCarried": "unknown" });
});

test("Observation/dataAbsentReason/coding/code is why there is no value, as the result's resultValueKind", () => {
  const unknown = withValue("dataAbsentReason", { coding: [{ system: DAR, code: "unknown" }] });
  const why = "https://ns.cascadeprotocol.org/codes/data-absent-reason/unknown";
  assert.deepEqual(unknown.absent, { "cascade:resultValueKind": why });
  assert.equal(unknown.version["cascade:resultValueKind"], undefined);
});

test("Observation/interpretation/coding/system: only a flag of HL7's v3 ObservationInterpretation is carried", () => {
  const v2 = changed("interpretation[0].coding[0].system", "http://terminology.hl7.org/CodeSystem/v2-0078");
  assert.equal(v2.version["cascade:resultInterpretationCode"], undefined);
  assert.deepEqual(v2.notes["/interpretation/0/coding/0/code"], { "fhirr4:labResultInterpretationNotCarried": "H" });
});

test("Observation/interpretation/coding/code is a resultInterpretationCode, for every flag, its case kept", () => {
  assert.deepEqual(version["cascade:resultInterpretationCode"], [
    "https://ns.cascadeprotocol.org/codes/observationinterpretation/H",
  ]);
  const lowerCase = { system: source.interpretation[0].coding[0].system, code: "a" };
  const flags = changed("interpretation[0].coding[1]", lowerCase);
  assert.deepEqual(flags.version["cascade:resultInterpretationCode"], [
    "https://ns.cascadeprotocol.org/codes/observationinterpretation/H",
    "https://ns.cascadeprotocol.org/codes/observationinterpretation/a",
  ]);
});

test("Observation/note/text is addedNoteText", () => {
  assert.deepEqual(version["cascade:addedNoteText"], ["Drawn after a twelve hour fast."]);
  assert.deepEqual(changed("note[1]", { text: "Repeat in a week." }).version["cascade:addedNoteText"], [
    "Drawn after a twelve hour fast.",
    "Repeat in a week.",
  ]);
});

test("Observation/referenceRange/text is referenceRangeText; the first range's alone is carried", () => {
  assert.deepEqual(version["cascade:referenceRangeText"], ["3.9 to 5.5 mmol/L"]);
  const second = changed("referenceRange[1]", { text: "Second" });
  assert.deepEqual(second.version["cascade:referenceRangeText"], ["3.9 to 5.5 mmol/L"]);
  assert.deepEqual(second.notes["/referenceRange/1/text"], { "fhirr4:labResultRangeRepeated": "Second" });
});

test("Observation/referenceRange/low/system: a bound's code is a ucumUnit only where this is UCUM", () => {
  const other = changed("referenceRange[0].low.system", "http://example.org/units");
  assert.equal(nodeOf(other, "cascade:referenceRangeLow")["cascade:ucumUnit"], undefined);
  assert.deepEqual(other.notes["/referenceRange/0/low/code"], { "fhirr4:labResultUnitCodeOutsideUcum": "mmol/L" });
});

test("Observation/referenceRange/low/code is the low bound's ucumUnit, and its value the decimalValue", () => {
  const low = nodeOf({ version, node }, "cascade:referenceRangeLow");
  assert.deepEqual([low["cascade:ucumUnit"], low["cascade:decimalValue"]], [["mmol/L"], ["3.9^^xsd:decimal"]]);
});

test("Observation/referenceRange/high/system: a bound's code is a ucumUnit only where this is UCUM", () => {
  const other = changed("referenceRange[0].high.system", "http://example.org/units");
  assert.equal(nodeOf(other, "cascade:referenceRangeHigh")["cascade:ucumUnit"], undefined);
  assert.deepEqual(other.notes["/referenceRange/0/high/code"], { "fhirr4:labResultUnitCodeOutsideUcum": "mmol/L" });
});

test("Observation/referenceRange/high/code is the high bound's ucumUnit, and its value the decimalValue", () => {
  const high = nodeOf({ version, node }, "cascade:referenceRangeHigh");
  assert.deepEqual([high["cascade:ucumUnit"], high["cascade:decimalValue"]], [["mmol/L"], ["5.5^^xsd:decimal"]]);
});

test("Observation/referenceRange/type/coding/system: a type of another system names no normal range", () => {
  const normal = { coding: [{ system: "http://example.org/meanings", code: "normal" }] };
  const critical = { coding: [{ system: REFERENCE_RANGE_MEANING, code: "critical" }] };
  const bounds = { low: { value: 1, system: UCUM, code: "mmol/L" }, high: { value: 2, system: UCUM, code: "mmol/L" } };
  const typedNormalElsewhere = change(source, "referenceRange[0].type", normal);
  const ranged = convert(change(typedNormalElsewhere, "referenceRange[1]", { ...bounds, type: critical }));
  assert.equal(ranged.version["cascade:referenceRangeLow"], undefined);
  assert.equal(ranged.version["cascade:referenceRangeHigh"], undefined);
});

test("Observation/referenceRange/type/coding/code: of several ranges, the one typed normal gives the bounds", () => {
  const critical = { coding: [{ system: REFERENCE_RANGE_MEANING, code: "critical" }] };
  const normal = { coding: [{ system: REFERENCE_RANGE_MEANING, code: "normal" }] };
  const bounds = { low: { value: 1, system: UCUM, code: "mmol/L" }, high: { value: 2, system: UCUM, code: "mmol/L" } };
  const second = { ...bounds, type: normal };
  const ranged = convert(change(change(source, "referenceRange[0].type", critical), "referenceRange[1]", second));
  assert.deepEqual(nodeOf(ranged, "cascade:referenceRangeLow")["cascade:decimalValue"], ["1^^xsd:decimal"]);
  assert.deepEqual(nodeOf(ranged, "cascade:referenceRangeHigh")["cascade:decimalValue"], ["2^^xsd:decimal"]);
});

// Beyond the list: what the mapping decides that the list does not say.

test("An Observation with no category is a lab result when it has a LOINC code that is no vital sign's", () => {
  assert.deepEqual(changed("category", undefined).version["cascade:testCode"], version["cascade:testCode"]);
  const heartRate = change(change(source, "category", undefined), "code.coding[0].code", "8867-4");
  assert.deepEqual(reportedWithoutRecord(heartRate)[""], { [NOT_A_LAB_RESULT]: "8867-4" });
});

test("An Observation with no category and no LOINC code is no lab result, and is reported by its type", () => {
  const snomed = change(source, "code.coding", [{ system: SNOMED, code: "166900001" }]);
  const uncategorised = reportedWithoutRecord(change(snomed, "category", undefined));
  assert.deepEqual(uncategorised[""], { [NOT_A_LAB_RESULT]: "Observation" });
});

test("An Observation with members is a panel, no lab result, and is reported with its member", () => {
  const panel = change(source, "hasMember", [{ reference: "Observation/x" }]);
  assert.deepEqual(reportedWithoutRecord(panel)[""], { [NOT_A_LAB_RESULT]: "Observation/x" });
});

test("An Observation with a laboratory category among others is a lab result", () => {
  const vital = change(source, "category[0].coding[0].code", "vital-signs").category[0];
  const both = changed("category", [vital, source.category[0]]);
  assert.deepEqual(both.version["cascade:testCode"], version["cascade:testCode"]);
});

test("An Observation with no id is named by what it holds: same content, same record; other, another", () => {
  const unnamed = change(source, "id", undefined);
  assert.equal(convert(unnamed).record.id, convert(unnamed).record.id);
  assert.notEqual(convert(change(unnamed, "valueQuantity.value", 7)).record.id, convert(unnamed).record.id);
});

test("An Observation's effectiveDateTime is read before its effectivePeriod and its effectiveInstant", () => {
  const withPeriod = change(source, "effectivePeriod", { start: "2026-01-01" });
  assert.deepEqual(convert(withPeriod).version[TIME], version[TIME]);
  assert.deepEqual(changed("effectiveInstant", "2026-02-02").version[TIME], version[TIME]);
});

test("An Observation's issued time is reported, not carried", () => {
  assert.deepEqual(notes["/issued"], { "fhirr4:issuedNotCarried": source.issued });
});

test("An Observation's performer that is no Organization is reported; an Organization beside it attributes", () => {
  const practitioner = change(source, "performer[1]", { reference: "Practitioner/p1" });
  const attributed = convert(practitioner, { facts });
  const only = "fhirr4:performerCarriedOnlyAsOneOrganizationRecord";
  assert.deepEqual(attributed.version["prov:wasAttributedTo"], version["prov:wasAttributedTo"]);
  assert.deepEqual(attributed.notes["/performer/1/reference"], { [only]: "Practitioner/p1" });
});

test("An Observation's performers that name two Organizations attribute it to none, and each is reported", () => {
  const two = changed("performer[1]", { reference: "Organization/org-lab-2" });
  const only = "fhirr4:performerCarriedOnlyAsOneOrganizationRecord";
  assert.equal(two.version["prov:wasAttributedTo"], undefined);
  assert.deepEqual(two.notes["/performer/0/reference"], { [only]: "Organization/org-lab-1" });
  assert.deepEqual(two.notes["/performer/1/reference"], { [only]: "Organization/org-lab-2" });
});

test("An Observation's performer on a server of its own, or with no server known, names no Organization", () => {
  const elsewhere = change(source, "performer[0].reference", "https://other.example/fhir/Organization/org-lab-1");
  const only = "fhirr4:performerCarriedOnlyAsOneOrganizationRecord";
  const named = convert(elsewhere, { facts });
  assert.equal(named.version["prov:wasAttributedTo"], undefined);
  assert.deepEqual(named.notes["/performer/0/reference"], { [only]: elsewhere.performer[0].reference });
  assert.equal(convert(source).version["prov:wasAttributedTo"], undefined);
});

test("An Observation's performer reference that is a version of the Organization names the Organization", () => {
  const versioned = change(source, "performer[0].reference", `${SERVER}/Organization/org-lab-1/_history/3`);
  assert.deepEqual(convert(versioned, { facts }).version["prov:wasAttributedTo"], version["prov:wasAttributedTo"]);
});

test("An Observation's urn:oid: identifier system is written in lower case, and the NPI's OID as the NPI's URI", () => {
  const oid = changed("identifier[0].system", "URN:OID:1.2.3.4");
  assert.deepEqual(oid.version["dcterms:identifier"], ["GLU-2026-0414^^urn:oid:1.2.3.4"]);
  const npi = changed("identifier[0].system", "urn:oid:2.16.840.1.113883.4.6");
  assert.deepEqual(npi.version["dcterms:identifier"], ["GLU-2026-0414^^http://hl7.org/fhir/sid/us-npi"]);
});

test("An Observation's dataAbsentReason beside a value is neither carried nor reported", () => {
  const reason = { coding: [{ system: DAR, code: "unknown" }] };
  const both = changed("dataAbsentReason", reason);
  assert.deepEqual(both.absent, {});
  assert.deepEqual(both.version["cascade:resultValueKind"], ["cascade:QuantityResultValue"]);
});

test("An Observation's valueRange with a comparator on a bound is text of both bounds, and is reported", () => {
  const range = { low: { value: 1, comparator: ">" }, high: { value: 5 } };
  const text = withValue("valueRange", range);
  assert.deepEqual(text.version["cascade:resultValueText"], ["1-5"]);
  assert.deepEqual(text.notes["/valueRange/low/comparator"]["fhirr4:labResultBoundWithComparator"], ">");
});

test("An Observation's valueRange with one bound is a range of that bound", () => {
  const above = withValue("valueRange", { low: { value: 1, unit: "mg" } });
  assert.deepEqual(above.version["cascade:resultValueKind"], ["cascade:RangeResultValue"]);
  assert.equal(above.version["cascade:resultValueRangeHigh"], undefined);
});

test("An Observation's referenceRange with no text is written from its bounds and their unit", () => {
  const untexted = change(source, "referenceRange[0].text", undefined);
  assert.deepEqual(convert(untexted).version["cascade:referenceRangeText"], ["3.9-5.5 mmol/L"]);
  const lowOnly = change(untexted, "referenceRange[0].high", undefined);
  assert.deepEqual(convert(lowOnly).version["cascade:referenceRangeText"], [">=3.9 mmol/L"]);
  const highOnly = change(untexted, "referenceRange[0].low", undefined);
  assert.deepEqual(convert(highOnly).version["cascade:referenceRangeText"], ["<=5.5 mmol/L"]);
});

test("An Observation's referenceRange bound with a comparator carries neither bound's number, and is reported", () => {
  const compared = changed("referenceRange[0].low.comparator", ">");
  assert.equal(compared.version["cascade:referenceRangeLow"], undefined);
  assert.equal(compared.version["cascade:referenceRangeHigh"], undefined);
  assert.deepEqual(compared.notes["/referenceRange/0/low/comparator"]["fhirr4:labResultBoundWithComparator"], ">");
});

test("An Observation's note author and time are reported, and the note's text is carried", () => {
  const signed = changed("note[0]", { text: "One.", authorString: "Dr Rao", time: "2026-04-14T10:00:00Z" });
  assert.deepEqual(signed.version["cascade:addedNoteText"], ["One."]);
  assert.deepEqual(signed.notes["/note/0/authorString"], { "cascade:SourcePathNotAccounted": "/note/authorString" });
  assert.deepEqual(signed.notes["/note/0/time"], { "cascade:SourcePathNotAccounted": "/note/time" });
});

test("An Observation's identifier of the system urn:ietf:rfc:3986 is its value, in lower case where a urn", () => {
  const rfc = change(source, "identifier[0].system", "urn:ietf:rfc:3986");
  const oid = convert(change(rfc, "identifier[0].value", "URN:OID:1.2.3")).version["dcterms:identifier"];
  assert.deepEqual(oid, ["urn:oid:1.2.3^^urn:ietf:rfc:3986"]);
  const uuid = convert(change(rfc, "identifier[0].value", "urn:uuid:0F8FAD5B-D9CB-469F-A165-70867728950E"));
  const lowered = "urn:uuid:0f8fad5b-d9cb-469f-a165-70867728950e^^urn:ietf:rfc:3986";
  assert.deepEqual(uuid.version["dcterms:identifier"], [lowered]);
});

test("An Observation's performer reference that is a URL on its own server names the Organization", () => {
  const absolute = change(source, "performer[0].reference", `${SERVER}/Organization/org-lab-1`);
  assert.deepEqual(convert(absolute, { facts }).version["prov:wasAttributedTo"], version["prov:wasAttributedTo"]);
});

test("An Observation's interpretation in two elements gives every flag", () => {
  const abnormal = { coding: [{ system: source.interpretation[0].coding[0].system, code: "A" }] };
  assert.deepEqual(changed("interpretation[1]", abnormal).version["cascade:resultInterpretationCode"], [
    "https://ns.cascadeprotocol.org/codes/observationinterpretation/A",
    "https://ns.cascadeprotocol.org/codes/observationinterpretation/H",
  ]);
});

test("An Observation's interpretation text and dataAbsentReason text are reported, not carried", () => {
  const texted = changed("interpretation[0].text", "High");
  assert.deepEqual(texted.notes["/interpretation/0/text"], { "fhirr4:codedValueText": "/interpretation/text" });
  const reason = { text: "Not done", coding: [{ system: DAR, code: "unknown" }] };
  const unsaid = withValue("dataAbsentReason", reason);
  assert.deepEqual(unsaid.notes["/dataAbsentReason/text"], { "fhirr4:codedValueText": "/dataAbsentReason/text" });
});

test("An Observation that is no lab result reports each component's code and value, not carried", () => {
  const code = { coding: [{ system: LOINC, code: "8480-6" }] };
  const vital = change(source, "category[0].coding[0].code", "vital-signs");
  const pressure = reportedWithoutRecord(change(vital, "component", [{ code, valueQuantity: { value: 120 } }]));
  const notCarried = "fhirr4:observationComponentDataNotCarried";
  assert.deepEqual(pressure["/component/0/code/coding/0/code"], { [notCarried]: "8480-6" });
  assert.deepEqual(pressure["/component/0/valueQuantity/value"], { [notCarried]: "/component/valueQuantity/value" });
});

test("An Observation's flag in the system v3's OID names, or v2's FHIR URL, is read as that system's", () => {
  const oid = changed("interpretation[0].coding[0].system", "urn:oid:2.16.840.1.113883.5.83");
  assert.deepEqual(oid.version["cascade:resultInterpretationCode"], [
    "https://ns.cascadeprotocol.org/codes/observationinterpretation/H",
  ]);
  const v2 = changed("interpretation[0].coding[0].system", "http://hl7.org/fhir/v2/0078");
  assert.equal(v2.version["cascade:resultInterpretationCode"], undefined);
  assert.deepEqual(v2.notes["/interpretation/0/coding/0/code"], { "fhirr4:labResultInterpretationNotCarried": "H" });
});
