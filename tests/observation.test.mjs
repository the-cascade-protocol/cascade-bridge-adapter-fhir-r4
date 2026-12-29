// How each field of a FHIR Observation that is a lab result is carried: a test for each field,
// its name starting with the field. `source` is converted once; a test that needs the document to differ converts
// a copy with that one place changed. `changed` converts without `facts`, so its `version` is the lab result's alone;
// a test that reads the record or the link to a patient or an organization passes `{ facts }`. What an Observation
// holds that is a variant or a diagnostic implication is in observation-genomics.test.mjs.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { change, convert, reportedWithoutRecord } from "./small-tests.mjs";

const source = JSON.parse(readFileSync(new URL("./observation.json", import.meta.url), "utf8"));
const facts = "fixtures/facts/meridian.ttl";
const { version, record, arrival, notes, node } = convert(source, { facts });
const SERVER = "https://fhir.meridian.example/api/FHIR/R4";
const UCUM = "http://unitsofmeasure.org";
const NOT_UCUM = "http://example.org/units";
const LOINC = "http://loinc.org";
const SNOMED = "http://snomed.info/sct";
const DAR = "http://terminology.hl7.org/CodeSystem/data-absent-reason";
const NULL_FLAVOR = "http://terminology.hl7.org/CodeSystem/v3-NullFlavor";
const V3_FLAGS = "http://terminology.hl7.org/CodeSystem/v3-ObservationInterpretation";
const REFERENCE_RANGE_MEANING = "http://terminology.hl7.org/CodeSystem/referencerange-meaning";
const FLAG = "https://ns.cascadeprotocol.org/codes/observationinterpretation/";
const REASON = "https://ns.cascadeprotocol.org/codes/";
const TIME = "cascade:resultClinicallyRelevantTime";
const END = "cascade:resultClinicallyRelevantEndTime";
const TEST_CODE = "cascade:testCode";
const NOT_A_LAB_RESULT = "fhirr4:observationNotLabResult";
const ONLY_ONE_ORGANIZATION = "fhirr4:performerCarriedOnlyAsOneOrganizationRecord";
const COMPONENT_NOT_CARRIED = "fhirr4:observationComponentDataNotCarried";
const OUTSIDE_UCUM = "fhirr4:labResultUnitCodeOutsideUcum";
const NUMBER_REFUSED = "fhirr4:labResultNumberRefused";
const BOUND_COMPARATOR = "fhirr4:labResultBoundWithComparator";
const ELSEWHERE = "https://other.example/fhir/Organization/org-lab-1";
const TEST_CODES = ["http://loinc.org/rdf/2345-7", "http://snomed.info/id/166900001"];
const ORDER = "GLU-2026-0414^^https://lab.meridian.example/orders";
const BOUNDS = { low: { value: 1, system: UCUM, code: "mmol/L" }, high: { value: 2, system: UCUM, code: "mmol/L" } };
const MG_RANGE = { low: { value: 1, system: UCUM, code: "mg" }, high: { value: 5, system: UCUM, code: "mg" } };
const CODED = { coding: [{ system: SNOMED, code: "10828004" }, { system: LOINC, code: "LA6576-8" }] };
const POSITIVE = { system: SNOMED, code: "10828004", display: "Positive" };
const SECOND = { system: LOINC, code: "LA6576-8", display: "Second" };
const SYSTOLIC = { code: { coding: [{ system: LOINC, code: "8480-6" }] }, valueQuantity: { value: 120 } };

const text = JSON.stringify(source);
const changed = (path, value) => convert(change(source, path, value));
const valueless = change(source, "valueQuantity", undefined);
const withValue = (name, value) => convert(change(valueless, name, value));
const nodeOf = (result, term) => result.node(result.version[term]);
const quantity = node(version["cascade:resultQuantity"]);
const undated = change(source, "effectiveDateTime", undefined);
const uncategorised = change(source, "category", undefined);
const vitalSigns = change(source, "category[0].coding[0].code", "vital-signs");
const exam = change(source, "category[0].coding[0].code", "exam");
const toGroup = change(source, "subject.reference", "Group/g1");
const textless = change(source, "code.text", undefined);
const rangeTextless = change(source, "referenceRange[0].text", undefined);
const rfc3986 = change(source, "identifier[0].system", "urn:ietf:rfc:3986");
const meaning = (code, system = REFERENCE_RANGE_MEANING) => ({ coding: [{ system, code }] });
const huge = changed("valueQuantity.value", 1e25);
const bigInteger = withValue("valueInteger", 1e25);
const beside = convert(change(source, "performer[1]", { reference: "Practitioner/p1" }), { facts });
const two = changed("performer[1]", { reference: "Organization/org-lab-2" });

const comparatorOf = (comparator) =>
  nodeOf(changed("valueQuantity.comparator", comparator), "cascade:resultQuantity")["cascade:quantityComparator"];
const idOf = (document) => convert(document, { facts }).record.id;
const identifiedBy = (system) => changed("identifier[0].system", system).version["dcterms:identifier"];
const performedBy = (reference, options) => convert(change(source, "performer[0].reference", reference), options);
const reasonCoded = (system, code) => withValue("dataAbsentReason", { coding: [{ system, code }] });
const ratio = (numerator, denominator) => withValue("valueRatio", { numerator, denominator });

const MEANING = "https://ns.cascadeprotocol.org/codes/referencerange-meaning/";
const INTERPRETATION = "http://terminology.hl7.org/CodeSystem/v3-ObservationInterpretation";
const ABSENT_REASON = "fhirr4:absentReasonNotCarried";
const NO_CODING = "fhirr4:codingNotCarried";
const TYPE_CODE_UNLISTED = "fhirr4:referenceRangeCodingNotCarried";
const RANGE_REFUSED = "fhirr4:referenceRangeNotCarried";
const BOUND_NO_NUMBER = "fhirr4:referenceRangeBoundWithoutNumber";
const NOT_A_LIST = "fhirr4:labResultReferenceRangeNotAList";
const RANGE = "cascade:referenceRange";
// The range nodes of a lab result's version, each in the shape of `version`, ordered by what they say so that a test does
// not rely on a node's name.
const rangesOf = (made) =>
  (made.version[RANGE] ?? [])
    .map((name) => made.node(name))
    .sort((a, b) => JSON.stringify([a["cascade:referenceRangeText"], a["cascade:referenceRangeTypeCode"]]).localeCompare(JSON.stringify([b["cascade:referenceRangeText"], b["cascade:referenceRangeTypeCode"]])));
const partOf = (made, range, term) => made.node(range[term]);
const rangeNotes = (made) => Object.fromEntries(Object.entries(made.notes).filter(([place]) => place.startsWith("/referenceRange")));
const typedBy = (system, code) => ({ coding: [{ system, code }] });
const MMOL = { system: UCUM, code: "mmol/L" };
const potassium = [
  { low: { value: 3.5, ...MMOL }, high: { value: 5.1, ...MMOL }, type: typedBy(REFERENCE_RANGE_MEANING, "normal"), text: "3.5 to 5.1 mmol/L" },
  { low: { value: 6.0, ...MMOL }, type: typedBy(INTERPRETATION, "HH"), text: "Above 6.0 mmol/L" },
];

test("Observation/identifier/system types the identifier; with none, or none a URI, it is a plain string", () => {
  assert.deepEqual(version["dcterms:identifier"], [ORDER]);
  assert.deepEqual(identifiedBy(undefined), ["GLU-2026-0414"]);
  assert.deepEqual(identifiedBy("mysys"), ["GLU-2026-0414"]);
});

test("Observation/identifier/system types each identifier by its own, in a sorted list", () => {
  assert.equal(source.identifier.length, 1);
  const second = changed("identifier[1]", { system: "https://lab.meridian.example/accessions", value: "A-1" });
  assert.deepEqual(second.version["dcterms:identifier"], ["A-1^^https://lab.meridian.example/accessions", ORDER]);
});

test("Observation/identifier/value is a dcterms:identifier; a blank or missing one is not carried", () => {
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

test("Observation/category/coding/code: laboratory makes a lab result; vital-signs an observation; another category none, reported", () => {
  assert.deepEqual(record["rdf:type"], ["cascade:LaboratoryTestResult"]);
  assert.deepEqual(convert(vitalSigns).record["rdf:type"], ["cascade:Observation"]);
  assert.deepEqual(reportedWithoutRecord(exam)[""], { [NOT_A_LAB_RESULT]: "exam" });
});

test("Observation/code/coding/system: a LOINC or SNOMED CT code is a testCode; another's is kept as it is", () => {
  const other = changed("code.coding[1]", { system: "http://acme.example/codes", code: "GLU" });
  assert.deepEqual(other.version[TEST_CODE], ["http://loinc.org/rdf/2345-7"]);
  assert.deepEqual(other.version["cascade:testCodeInOtherSystem"], ["GLU^^http://acme.example/codes"]);
});

test("Observation/code/coding/code is a testCode: the code's term in its system's table, for every coding", () => {
  assert.deepEqual(version[TEST_CODE], TEST_CODES);
});

test("Observation/code/coding/code written with spaces around it is the same testCode", () => {
  assert.deepEqual(changed("code.coding[0].code", " 2345-7 ").version[TEST_CODE], TEST_CODES);
});

test("Observation/code/coding/system missing: the coding is not carried, and reported at its code", () => {
  const unsystemed = changed("code.coding[1]", { code: "GLU" });
  assert.deepEqual(unsystemed.version[TEST_CODE], ["http://loinc.org/rdf/2345-7"]);
  assert.deepEqual(unsystemed.notes["/code/coding/1/code"], { "fhirr4:codingNotCarried": "GLU" });
});

test("Observation/code/coding/display is testName when there is no code/text: the first display", () => {
  assert.deepEqual(convert(textless).version["cascade:testName"], ["Glucose [Mass/volume] in Serum or Plasma"]);
});

test("Observation/code/coding/display is testName when there is no code/text: the first that there is", () => {
  const firstWithout = convert(change(textless, "code.coding[0].display", undefined));
  assert.deepEqual(firstWithout.version["cascade:testName"], ["Serum glucose level"]);
});

test("Observation/code/text is testName", () => {
  assert.deepEqual(version["cascade:testName"], [source.code.text]);
});

test("Observation/subject/reference to a Group: no link, reported", () => {
  const group = convert(toGroup, { facts });
  assert.equal(group.version["cascade:patient"], undefined);
  assert.deepEqual(group.notes["/subject/reference"], { "fhirr4:referenceNotToAPatient": "Group/g1" });
});

test("Observation/subject/reference in a Bundle entry: the entry's resource is a lab result", () => {
  const entry = convert({ resourceType: "Bundle", entry: [{ resource: toGroup }] }, { at: "/entry/0", facts });
  assert.deepEqual(entry.version["cascade:testName"], version["cascade:testName"]);
});

test("Observation/effectiveDateTime is resultClinicallyRelevantTime", () => {
  assert.deepEqual(version[TIME], [`${source.effectiveDateTime}^^xsd:dateTime`]);
});

test("Observation/effectiveDateTime written to the minute keeps what was written on its padded node", () => {
  const minute = changed("effectiveDateTime", "2026-04-14T08:05-04:00");
  assert.deepEqual(nodeOf(minute, "cascade:paddedDateTime")["cascade:timeAsWritten"], ["2026-04-14T08:05-04:00"]);
});

test("Observation/effectiveDateTime with a time and no offset keeps its time and day as written, with no zone invented", () => {
  assert.deepEqual(changed("effectiveDateTime", "2025-03-04T23:30:00").version[TIME], ["2025-03-04T23:30:00^^xsd:dateTime"]);
  const minute = changed("effectiveDateTime", "2025-03-04T09:30");
  assert.deepEqual(minute.version[TIME], ["2025-03-04T09:30:00^^xsd:dateTime"]);
  assert.deepEqual(nodeOf(minute, "cascade:paddedDateTime")["cascade:timeAsWritten"], ["2025-03-04T09:30"]);
});

test("Observation/effectiveDateTime that is no date is not carried, and is reported", () => {
  const impossible = changed("effectiveDateTime", "2026-02-30");
  assert.equal(impossible.version[TIME], undefined);
  assert.deepEqual(impossible.notes["/effectiveDateTime"], { "fhirr4:dateNotCarried": "2026-02-30" });
});

test("Observation/_effectiveDateTime/extension: a data-absent-reason says why there is no time", () => {
  const reason = { url: "http://hl7.org/fhir/StructureDefinition/data-absent-reason", valueCode: "unknown" };
  const unknown = convert(change(undated, "_effectiveDateTime", { extension: [reason] }));
  assert.deepEqual(unknown.absent, { [TIME]: `${REASON}data-absent-reason/unknown` });
});

test("Observation/effectivePeriod/start is the time where there is no effectiveDateTime", () => {
  const spanned = convert(change(undated, "effectivePeriod", { start: "2026-04-14T08:00:00Z" }));
  assert.deepEqual(spanned.version[TIME], ["2026-04-14T08:00:00Z^^xsd:dateTime"]);
});

test("Observation/effectivePeriod/end is resultClinicallyRelevantEndTime, typed by how precisely it was written", () => {
  const spanned = convert(change(undated, "effectivePeriod", { start: "2026-04-14T08:00:00Z", end: "2026-04-14T09:00:00Z" }), { facts });
  assert.deepEqual(spanned.version[END], ["2026-04-14T09:00:00Z^^xsd:dateTime"]);
  assert.deepEqual(spanned.version[TIME], ["2026-04-14T08:00:00Z^^xsd:dateTime"]);
  assert.equal(spanned.notes["/effectivePeriod/end"], undefined);
  const day = convert(change(undated, "effectivePeriod", { end: "2026-04-15" }));
  assert.deepEqual(day.version[END], ["2026-04-15^^xsd:date"]);
});

test("Observation/effectivePeriod/end written to the minute keeps what was written on its padded node", () => {
  const minute = convert(change(undated, "effectivePeriod", { end: "2026-04-14T09:00Z" }));
  assert.deepEqual(minute.version[END], ["2026-04-14T09:00:00Z^^xsd:dateTime"]);
  const padded = minute.node(minute.version["cascade:paddedDateTime"]);
  assert.deepEqual(padded["cascade:paddedDateTimeProperty"], [END]);
  assert.deepEqual(padded["cascade:timeAsWritten"], ["2026-04-14T09:00Z"]);
});

test("Observation/effectivePeriod/_end/extension: a data-absent-reason says why there is no resultClinicallyRelevantEndTime", () => {
  const reason = { url: "http://hl7.org/fhir/StructureDefinition/data-absent-reason", valueCode: "unknown" };
  const open = change(undated, "effectivePeriod", { start: "2026-04-14T08:00:00Z", _end: { extension: [reason] } });
  assert.deepEqual(convert(open).absent, { [END]: `${REASON}data-absent-reason/unknown` });
  const closed = change(undated, "effectivePeriod", { end: "2026-04-14T09:00:00Z", _end: { extension: [reason] } });
  assert.deepEqual(convert(closed).absent, {});
});

test("Observation/effectivePeriod/end that is no date is not carried, and is reported", () => {
  const impossible = convert(change(undated, "effectivePeriod", { end: "2026-02-30" }));
  assert.equal(impossible.version[END], undefined);
  assert.deepEqual(impossible.notes["/effectivePeriod/end"], { "fhirr4:dateNotCarried": "2026-02-30" });
});

test("A lab result's effectivePeriod start beside an effectiveDateTime is reported as not carried, holding it", () => {
  const both = convert(change(source, "effectivePeriod", { start: "2026-04-14T08:00:00Z" }), { facts });
  assert.equal(JSON.stringify(both.version).includes("2026-04-14T08:00:00Z"), false);
  const reported = { "fhirr4:labResultEffectivePeriodStartBesideDateTime": "2026-04-14T08:00:00Z" };
  assert.deepEqual(both.notes["/effectivePeriod/start"], reported);
});

test("A lab result's effectivePeriod end beside an effectiveDateTime is reported as not carried, holding it", () => {
  const both = convert(change(source, "effectivePeriod", { start: "2026-04-15T08:00:00Z", end: "2026-04-16T08:00:00Z" }), { facts });
  assert.equal(both.version[END], undefined);
  const reported = { "fhirr4:labResultEffectivePeriodStartBesideDateTime": "2026-04-16T08:00:00Z" };
  assert.deepEqual(both.notes["/effectivePeriod/end"], reported);
});

test("Observation/effectiveInstant is resultClinicallyRelevantTime where there is no effectiveDateTime", () => {
  const instant = convert(change(undated, "effectiveInstant", "2026-04-14T08:00:00Z"));
  assert.deepEqual(instant.version[TIME], ["2026-04-14T08:00:00Z^^xsd:dateTime"]);
});

test("Observation/performer/reference: the Organization it names is who the lab result is attributed to", () => {
  const lab = convert({ resourceType: "Organization", id: "org-lab-1" }, { facts });
  assert.deepEqual(version["prov:wasAttributedTo"], [lab.record.id]);
});

test("Observation/valueQuantity/comparator is quantityComparator of the value, where it is one of <, <=, >=, >", () => {
  for (const comparator of ["<", "<=", ">=", ">"]) {
    assert.deepEqual(comparatorOf(comparator), [comparator]);
  }
});

test("Observation/valueQuantity/comparator missing: the value has no quantityComparator", () => {
  assert.equal(quantity["cascade:quantityComparator"], undefined);
});

test("Observation/valueQuantity/comparator that is none of the four: the value is text, and it is reported", () => {
  const equal = changed("valueQuantity.comparator", "=");
  assert.deepEqual(equal.version["cascade:resultValueText"], ["=6.8"]);
  assert.deepEqual(equal.notes["/valueQuantity/comparator"], { [NUMBER_REFUSED]: "=" });
});

test("Observation/valueQuantity/system: the quantity's code is a ucumUnit only where this is UCUM", () => {
  const other = changed("valueQuantity.system", NOT_UCUM);
  assert.equal(nodeOf(other, "cascade:resultQuantity")["cascade:ucumUnit"], undefined);
  assert.deepEqual(other.notes["/valueQuantity/code"], { [OUTSIDE_UCUM]: "mmol/L" });
});

test("Observation/valueQuantity/code is the value's ucumUnit", () => {
  assert.deepEqual(quantity["cascade:ucumUnit"], ["mmol/L"]);
});

test("Quantity/value is the decimalValue of the number, and its writtenValue", () => {
  assert.deepEqual(quantity["cascade:decimalValue"], ["6.8^^xsd:decimal"]);
  assert.deepEqual(quantity["cascade:writtenValue"], ["6.8"]);
});

test("Quantity/value written with an exponent is the decimalValue of the number, its writtenValue as written", () => {
  const exponent = nodeOf(convert(text.replace('"value":6.8', '"value":6.20E3')), "cascade:resultQuantity");
  assert.deepEqual(exponent["cascade:decimalValue"], ["6200^^xsd:decimal"]);
  assert.deepEqual(exponent["cascade:writtenValue"], ["6.20E3"]);
});

test("Quantity/value of a bound is the decimalValue of the number, its writtenValue as written", () => {
  const made = convert(text.replace('"value":3.9', '"value":4.0e3'));
  const bound = partOf(made, rangesOf(made)[0], "cascade:referenceRangeLow");
  assert.deepEqual(bound["cascade:decimalValue"], ["4000^^xsd:decimal"]);
  assert.deepEqual(bound["cascade:writtenValue"], ["4.0e3"]);
});

test("Quantity/value that is beyond twenty digits is no number: the value is text", () => {
  assert.equal(huge.version["cascade:resultQuantity"], undefined);
  assert.deepEqual(huge.version["cascade:resultValueText"], ["1e+25"]);
});

test("Quantity/value that is beyond twenty digits keeps the unit as text, and the number is reported", () => {
  assert.deepEqual(huge.version["cascade:resultUnitText"], ["mmol/L"]);
  assert.deepEqual(huge.notes["/valueQuantity/value"], { [NUMBER_REFUSED]: "1e+25" });
});

test("Quantity/unit is the unitText of the number", () => {
  assert.deepEqual(quantity["cascade:unitText"], ["mmol/L"]);
});

test("Observation/valueInteger is a quantity of that number", () => {
  const integer = withValue("valueInteger", 12);
  assert.deepEqual(integer.version["cascade:resultValueKind"], ["cascade:QuantityResultValue"]);
  const number = nodeOf(integer, "cascade:resultQuantity");
  assert.deepEqual(number["cascade:decimalValue"], ["12^^xsd:decimal"]);
  assert.equal(number["cascade:unitText"], undefined);
  assert.equal(number["cascade:ucumUnit"], undefined);
  assert.equal(integer.notes["/valueInteger"], undefined);
});

test("Observation/valueInteger that is beyond twenty digits is no number: text, and reported", () => {
  assert.deepEqual(bigInteger.version["cascade:resultValueText"], ["1e+25"]);
  assert.deepEqual(bigInteger.notes["/valueInteger"], { [NUMBER_REFUSED]: "1e+25" });
});

test("Observation/valueString is resultValueText of a text result", () => {
  const answer = withValue("valueString", "Positive");
  assert.deepEqual(answer.version["cascade:resultValueKind"], ["cascade:TextResultValue"]);
  assert.deepEqual(answer.version["cascade:resultValueText"], ["Positive"]);
});

test("Observation/valueCodeableConcept/coding/system: only SNOMED CT and LOINC codes are carried", () => {
  const other = withValue("valueCodeableConcept", { coding: [{ system: "http://acme.example/values", code: "POS" }] });
  assert.equal(other.version["cascade:resultValueCode"], undefined);
  assert.deepEqual(other.notes["/valueCodeableConcept/coding/0/code"], { "fhirr4:labResultValueCode": "POS" });
});

test("Observation/valueCodeableConcept/coding/code of blanks is no code, and one written with spaces around it is the code", () => {
  const blank = withValue("valueCodeableConcept", { coding: [{ system: SNOMED, code: " " }, { system: SNOMED, code: " 10828004 " }] });
  assert.deepEqual(blank.version["cascade:resultValueCode"], ["http://snomed.info/id/10828004"]);
  assert.deepEqual(blank.notes["/valueCodeableConcept/coding/0/code"], { "fhirr4:labResultValueCode": " " });
});

test("Observation/valueCodeableConcept/coding/code makes the result a coded result", () => {
  const answer = withValue("valueCodeableConcept", CODED);
  assert.deepEqual(answer.version["cascade:resultValueKind"], ["cascade:CodedResultValue"]);
});

test("Observation/valueCodeableConcept/coding/code is a resultValueCode of the result, for every coding", () => {
  const codes = ["http://loinc.org/rdf/LA6576-8", "http://snomed.info/id/10828004"];
  assert.deepEqual(withValue("valueCodeableConcept", CODED).version["cascade:resultValueCode"], codes);
});

test("Observation/valueCodeableConcept/coding/display is resultValueText when there is no text: the first", () => {
  const displayed = withValue("valueCodeableConcept", { coding: [POSITIVE, SECOND] });
  assert.deepEqual(displayed.version["cascade:resultValueText"], ["Positive"]);
});

test("Observation/valueCodeableConcept/text is resultValueText, before any display", () => {
  const texted = withValue("valueCodeableConcept", { coding: [POSITIVE], text: "Detected" });
  assert.deepEqual(texted.version["cascade:resultValueText"], ["Detected"]);
});

test("Observation/valueRange/low/system: a bound's code is a ucumUnit only where this is UCUM", () => {
  const range = withValue("valueRange", { low: { value: 1, unit: "mg", system: NOT_UCUM, code: "mg" } });
  assert.equal(nodeOf(range, "cascade:resultValueRangeLow")["cascade:ucumUnit"], undefined);
  assert.deepEqual(nodeOf(range, "cascade:resultValueRangeLow")["cascade:unitText"], ["mg"]);
});

test("Observation/valueRange/low/code is the low bound's ucumUnit", () => {
  const ranged = withValue("valueRange", MG_RANGE);
  assert.deepEqual(ranged.version["cascade:resultValueKind"], ["cascade:RangeResultValue"]);
  assert.deepEqual(nodeOf(ranged, "cascade:resultValueRangeLow")["cascade:ucumUnit"], ["mg"]);
});

test("Observation/valueRange/high/system: a bound's code is a ucumUnit only where this is UCUM", () => {
  const other = withValue("valueRange", { high: { value: 5, system: NOT_UCUM, code: "mg" } });
  assert.equal(nodeOf(other, "cascade:resultValueRangeHigh")["cascade:ucumUnit"], undefined);
  assert.deepEqual(other.notes["/valueRange/high/code"], { [OUTSIDE_UCUM]: "mg" });
});

test("Observation/valueRange/high/code is the high bound's ucumUnit, and its value the decimalValue", () => {
  const bound = nodeOf(withValue("valueRange", MG_RANGE), "cascade:resultValueRangeHigh");
  assert.deepEqual(bound["cascade:ucumUnit"], ["mg"]);
  assert.deepEqual(bound["cascade:decimalValue"], ["5^^xsd:decimal"]);
});

test("Observation/valueRatio/numerator/comparator is the numerator's quantityComparator", () => {
  const titre = ratio({ value: 1, comparator: ">" }, { value: 128 });
  assert.deepEqual(titre.version["cascade:resultValueKind"], ["cascade:RatioResultValue"]);
  assert.deepEqual(nodeOf(titre, "cascade:resultRatioNumerator")["cascade:quantityComparator"], [">"]);
});

test("Observation/valueRatio/numerator/comparator that is none of the four is reported", () => {
  const titre = ratio({ value: 1, comparator: "=" }, { value: 128 });
  assert.deepEqual(titre.notes["/valueRatio/numerator/comparator"], { [NUMBER_REFUSED]: "=" });
});

test("Observation/valueRatio/numerator/system: the numerator's code is a ucumUnit only where this is UCUM", () => {
  const titre = ratio({ value: 1, system: NOT_UCUM, code: "mg" }, { value: 128 });
  assert.equal(nodeOf(titre, "cascade:resultRatioNumerator")["cascade:ucumUnit"], undefined);
  assert.deepEqual(titre.notes["/valueRatio/numerator/code"], { [OUTSIDE_UCUM]: "mg" });
});

test("Observation/valueRatio/numerator/code is the numerator's ucumUnit", () => {
  const titre = ratio({ value: 1, system: UCUM, code: "mg" }, { value: 128 });
  assert.deepEqual(nodeOf(titre, "cascade:resultRatioNumerator")["cascade:ucumUnit"], ["mg"]);
});

test("Observation/valueRatio/denominator/comparator is the denominator's quantityComparator", () => {
  const titre = ratio({ value: 1 }, { value: 128, comparator: "<" });
  assert.deepEqual(nodeOf(titre, "cascade:resultRatioDenominator")["cascade:quantityComparator"], ["<"]);
});

test("Observation/valueRatio/denominator/comparator that is none of the four is reported", () => {
  const titre = ratio({ value: 1 }, { value: 128, comparator: "=" });
  assert.deepEqual(titre.notes["/valueRatio/denominator/comparator"], { [NUMBER_REFUSED]: "=" });
});

test("Observation/valueRatio/denominator/system: the denominator's code is a ucumUnit only where this is UCUM", () => {
  const titre = ratio({ value: 1 }, { value: 128, system: NOT_UCUM, code: "mL" });
  assert.equal(nodeOf(titre, "cascade:resultRatioDenominator")["cascade:ucumUnit"], undefined);
  assert.deepEqual(titre.notes["/valueRatio/denominator/code"], { [OUTSIDE_UCUM]: "mL" });
});

test("Observation/valueRatio/denominator/code is the denominator's ucumUnit", () => {
  const titre = ratio({ value: 1 }, { value: 128, system: UCUM, code: "mL" });
  assert.deepEqual(nodeOf(titre, "cascade:resultRatioDenominator")["cascade:ucumUnit"], ["mL"]);
});

test("Observation/valueRange/high/code: a comparator on the bound is reported", () => {
  const range = withValue("valueRange", { low: { value: 1 }, high: { value: 5, comparator: "<" } });
  assert.equal(range.notes["/valueRange/high/comparator"][BOUND_COMPARATOR], "<");
});

test("Observation/dataAbsentReason/coding/system: a code of another system says nothing, and is reported", () => {
  const unsaid = reasonCoded("http://example.org/reasons", "unknown");
  assert.deepEqual(unsaid.absent, {});
  assert.deepEqual(unsaid.notes["/dataAbsentReason/coding/0"], { "fhirr4:absentReasonNotCarried": "unknown" });
});

test("Observation/dataAbsentReason/coding/system: a code of HL7 v3's NullFlavor says why, as FHIR's do", () => {
  const unsaid = reasonCoded(NULL_FLAVOR, "OTH");
  assert.deepEqual(unsaid.absent, { "cascade:resultValueKind": `${REASON}nullflavor/OTH` });
});

test("Observation/dataAbsentReason/coding/code is why there is no value, as the result's resultValueKind", () => {
  const unknown = reasonCoded(DAR, "unknown");
  assert.deepEqual(unknown.absent, { "cascade:resultValueKind": `${REASON}data-absent-reason/unknown` });
  assert.equal(unknown.version["cascade:resultValueKind"], undefined);
});

test("Observation/interpretation/coding/system: only a flag of HL7's v3 ObservationInterpretation is carried", () => {
  const v2 = changed("interpretation[0].coding[0].system", "http://terminology.hl7.org/CodeSystem/v2-0078");
  assert.equal(v2.version["cascade:resultInterpretationCode"], undefined);
  assert.deepEqual(v2.notes["/interpretation/0/coding/0/code"], { "fhirr4:labResultInterpretationNotCarried": "H" });
});

test("Observation/interpretation/coding/code is a resultInterpretationCode", () => {
  assert.deepEqual(version["cascade:resultInterpretationCode"], [`${FLAG}H`]);
});

test("Observation/interpretation/coding/code is a resultInterpretationCode of its case as written", () => {
  const lowerCase = changed("interpretation[0].coding[1]", { system: V3_FLAGS, code: "a" });
  assert.deepEqual(lowerCase.version["cascade:resultInterpretationCode"], [`${FLAG}H`, `${FLAG}a`]);
});

test("Observation/note/text is addedNoteText", () => {
  assert.deepEqual(version["cascade:addedNoteText"], ["Drawn after a twelve hour fast."]);
});

test("Observation/note/text of each note is an addedNoteText", () => {
  assert.equal(source.note.length, 1);
  const both = changed("note[1]", { text: "Repeat in a week." });
  assert.deepEqual(both.version["cascade:addedNoteText"], ["Drawn after a twelve hour fast.", "Repeat in a week."]);
});

// A reference range is a node of the version, whatever its type; FHIR's text of what `type` says is
// "If this element is not present then the normal range is assumed", and the row rule is the vocabulary's.

test("Observation/referenceRange is a cascade:referenceRange node holding its text, its type code and its bounds, and the version holds none of them", () => {
  for (const term of ["cascade:referenceRangeText", "cascade:referenceRangeLow", "cascade:referenceRangeHigh", "cascade:referenceRangeTypeCode"]) {
    assert.equal(version[term], undefined, term);
  }
  const [range] = rangesOf({ version, node });
  assert.equal(version[RANGE].length, 1);
  assert.deepEqual(range["cascade:referenceRangeText"], ["3.9 to 5.5 mmol/L"]);
  assert.deepEqual(range["cascade:referenceRangeTypeCode"], [`${MEANING}normal`]);
  const low = node(range["cascade:referenceRangeLow"]);
  assert.deepEqual([low["cascade:decimalValue"], low["cascade:writtenValue"], low["cascade:ucumUnit"], low["cascade:unitText"]], [["3.9^^xsd:decimal"], ["3.9"], ["mmol/L"], ["mmol/L"]]);
  const high = node(range["cascade:referenceRangeHigh"]);
  assert.deepEqual([high["cascade:decimalValue"], high["cascade:writtenValue"], high["cascade:ucumUnit"]], [["5.5^^xsd:decimal"], ["5.5"], ["mmol/L"]]);
});

test("Observation/referenceRange of a normal range and a critical one is two nodes, each with its type and bounds, and nothing is reported", () => {
  const made = changed("referenceRange", potassium);
  const [normal, critical] = rangesOf(made);
  assert.equal(rangesOf(made).length, 2);
  assert.deepEqual(rangeNotes(made), {});
  assert.deepEqual(normal["cascade:referenceRangeTypeCode"], [`${MEANING}normal`]);
  assert.deepEqual(partOf(made, normal, "cascade:referenceRangeHigh")["cascade:decimalValue"], ["5.1^^xsd:decimal"]);
  assert.deepEqual(critical["cascade:referenceRangeTypeCode"], [`${FLAG}HH`]);
  assert.deepEqual(partOf(made, critical, "cascade:referenceRangeLow")["cascade:decimalValue"], ["6^^xsd:decimal"]);
  assert.equal(critical["cascade:referenceRangeHigh"], undefined);
  assert.equal(made.version["cascade:referenceRangeText"], undefined);
});

test("Observation/referenceRange/high of a range after the first is a number of its node, not a gap", () => {
  const made = changed("referenceRange", [source.referenceRange[0], { high: { value: 2.8, ...MMOL }, type: typedBy(INTERPRETATION, "LL") }]);
  const lows = rangesOf(made).map((range) => range["cascade:referenceRangeHigh"] && partOf(made, range, "cascade:referenceRangeHigh")["cascade:decimalValue"]);
  assert.deepEqual(lows.sort(), [["2.8^^xsd:decimal"], ["5.5^^xsd:decimal"]]);
  assert.deepEqual(rangeNotes(made), {});
});

test("Observation/referenceRange/appliesTo and age are carried by each range: two normal ranges of a child's hemoglobin are two nodes", () => {
  const grams = { system: UCUM, code: "g/dL" };
  const years = { system: UCUM, code: "a", unit: "years" };
  const girl = { low: { value: 11.5, ...grams }, high: { value: 15.5, ...grams }, appliesTo: [{ coding: [{ system: SNOMED, code: "248152002" }], text: "Female" }], age: { low: { value: 1, ...years }, high: { value: 12, ...years } } };
  const boy = { low: { value: 12.5, ...grams }, high: { value: 16.5, ...grams }, appliesTo: [{ coding: [{ system: SNOMED, code: "248153007" }, { system: "http://example.org/populations", code: "M" }] }], age: { low: { value: 1, ...years }, high: { value: 12, ...years } } };
  const made = changed("referenceRange", [girl, boy]);
  assert.deepEqual(rangeNotes(made), {});
  const [first, second] = rangesOf(made).sort((a, b) => (a["cascade:referenceRangeAppliesToText"] ? -1 : 1));
  assert.deepEqual(first["cascade:referenceRangeAppliesToCode"], ["http://snomed.info/id/248152002"]);
  assert.deepEqual(first["cascade:referenceRangeAppliesToText"], ["Female"]);
  assert.deepEqual(second["cascade:referenceRangeAppliesToCode"], ["http://snomed.info/id/248153007"]);
  assert.deepEqual(second["cascade:referenceRangeAppliesToCodeInOtherSystem"], ["M^^http://example.org/populations"]);
  assert.equal(second["cascade:referenceRangeAppliesToText"], undefined);
  for (const range of [first, second]) {
    const ageLow = partOf(made, range, "cascade:referenceRangeAgeLow");
    assert.deepEqual([ageLow["cascade:decimalValue"], ageLow["cascade:ucumUnit"], ageLow["cascade:unitText"]], [["1^^xsd:decimal"], ["a"], ["years"]]);
    assert.deepEqual(partOf(made, range, "cascade:referenceRangeAgeHigh")["cascade:decimalValue"], ["12^^xsd:decimal"]);
  }
  assert.deepEqual(partOf(made, first, "cascade:referenceRangeLow")["cascade:decimalValue"], ["11.5^^xsd:decimal"]);
});

test("Observation/referenceRange/appliesTo of several is each one's text and codes, an AND", () => {
  const pregnant = { coding: [{ system: SNOMED, code: "77386006" }], text: "Pregnant" };
  const female = { coding: [{ system: SNOMED, code: "248152002" }], text: "Female" };
  const [range] = rangesOf(changed("referenceRange", [{ ...BOUNDS, appliesTo: [pregnant, female] }]));
  assert.deepEqual(range["cascade:referenceRangeAppliesToCode"], ["http://snomed.info/id/248152002", "http://snomed.info/id/77386006"]);
  assert.deepEqual(range["cascade:referenceRangeAppliesToText"], ["Female", "Pregnant"]);
});

test("Observation/referenceRange of the same range twice is one node, and nothing is reported", () => {
  const twice = changed("referenceRange", [source.referenceRange[0], structuredClone(source.referenceRange[0])]);
  assert.equal(twice.version[RANGE].length, 1);
  assert.deepEqual(rangeNotes(twice), {});
  const differing = changed("referenceRange", [source.referenceRange[0], { ...source.referenceRange[0], text: "Other words" }]);
  assert.equal(rangesOf(differing).length, 2);
});

test("Observation/referenceRange/type of a lone critical range is a range of that type, and the version states none as the range", () => {
  const lone = changed("referenceRange", [potassium[1]]);
  const [range] = rangesOf(lone);
  assert.equal(lone.version[RANGE].length, 1);
  assert.deepEqual(range["cascade:referenceRangeTypeCode"], [`${FLAG}HH`]);
  assert.deepEqual(range["cascade:referenceRangeText"], ["Above 6.0 mmol/L"]);
  for (const term of ["cascade:referenceRangeText", "cascade:referenceRangeLow", "cascade:referenceRangeHigh"]) assert.equal(lone.version[term], undefined, term);
});

test("Observation/referenceRange/type absent writes no type, a typed range is typed by every coding, and a type with only text holds that text", () => {
  const [untyped] = rangesOf(changed("referenceRange", [BOUNDS]));
  for (const term of ["cascade:referenceRangeTypeCode", "cascade:referenceRangeTypeCodeInOtherSystem", "cascade:referenceRangeTypeText"]) assert.equal(untyped[term], undefined, term);
  const coded = { coding: [{ system: REFERENCE_RANGE_MEANING, code: "normal" }, { system: INTERPRETATION, code: "N" }, { system: "http://example.org/meanings", code: "n" }], text: "Normal" };
  const [both] = rangesOf(changed("referenceRange", [{ ...BOUNDS, type: coded }]));
  assert.deepEqual(both["cascade:referenceRangeTypeCode"], [`${FLAG}N`, `${MEANING}normal`]);
  assert.deepEqual(both["cascade:referenceRangeTypeCodeInOtherSystem"], ["n^^http://example.org/meanings"]);
  assert.deepEqual(both["cascade:referenceRangeTypeText"], ["Normal"]);
});

test("Observation/referenceRange/type/text alone is the range's type text, and no type code: it is not read as normal", () => {
  const [range] = rangesOf(changed("referenceRange", [{ ...BOUNDS, type: { text: "Normal" } }]));
  assert.deepEqual(range["cascade:referenceRangeTypeText"], ["Normal"]);
  assert.equal(range["cascade:referenceRangeTypeCode"], undefined);
  assert.equal(range["cascade:referenceRangeTypeCodeInOtherSystem"], undefined);
});

test("Observation/referenceRange/type/text that is blank, and a type that holds nothing, write no type", () => {
  for (const type of [{ text: " " }, { text: "" }, {}, { coding: [] }]) {
    const [range] = rangesOf(changed("referenceRange", [{ ...BOUNDS, type }]));
    assert.equal(range["cascade:referenceRangeTypeText"], undefined, JSON.stringify(type));
    assert.equal(range["cascade:referenceRangeTypeCode"], undefined, JSON.stringify(type));
  }
});

test("Observation/referenceRange/type/coding/code of a critical range (a code HL7's referencerange-meaning does not list) alone refuses the range whole, and is reported at the range", () => {
  const made = changed("referenceRange", [{ low: { value: 6, ...MMOL }, type: typedBy(REFERENCE_RANGE_MEANING, "critical") }]);
  assert.equal(made.version[RANGE], undefined);
  assert.deepEqual(rangeNotes(made), { "/referenceRange/0": { [RANGE_REFUSED]: undefined } });
});

test("Observation/referenceRange/type/coding/code of a code HL7's referencerange-meaning does not list beside a carried coding is reported at its code, and the range is written typed by the other", () => {
  const typed = { coding: [{ system: REFERENCE_RANGE_MEANING, code: "critical" }, { system: INTERPRETATION, code: "LL" }] };
  const made = changed("referenceRange", [{ ...BOUNDS, type: typed }]);
  const [range] = rangesOf(made);
  assert.deepEqual(range["cascade:referenceRangeTypeCode"], [`${FLAG}LL`]);
  assert.equal(range["cascade:referenceRangeTypeCodeInOtherSystem"], undefined);
  assert.deepEqual(rangeNotes(made), { "/referenceRange/0/type/coding/0/code": { [TYPE_CODE_UNLISTED]: "critical" } });
  assert.deepEqual(partOf(made, range, "cascade:referenceRangeLow")["cascade:decimalValue"], ["1^^xsd:decimal"]);
  const texted = changed("referenceRange", [{ ...BOUNDS, type: { ...typedBy(REFERENCE_RANGE_MEANING, "critical"), text: "Critical" } }]);
  assert.deepEqual(rangesOf(texted)[0]["cascade:referenceRangeTypeText"], ["Critical"]);
  assert.equal(rangesOf(texted)[0]["cascade:referenceRangeTypeCode"], undefined);
  assert.ok(texted.notes["/referenceRange/0/type/coding/0/code"][TYPE_CODE_UNLISTED]);
});

test("Observation/referenceRange/type/coding/code of a code HL7's referencerange-meaning lists is a type code; any other code of it refuses a range typed by it alone", () => {
  const listed = ["normal", "recommended", "treatment", "therapeutic", "pre", "post", "pre-puberty", "follicular", "midcycle", "luteal", "postmenopausal"];
  for (const code of listed) {
    const [kept] = rangesOf(changed("referenceRange", [{ ...BOUNDS, type: typedBy(REFERENCE_RANGE_MEANING, code) }]));
    assert.deepEqual(kept["cascade:referenceRangeTypeCode"], [`${MEANING}${code}`], code);
  }
  for (const code of ["type", "endocrine", "Normal", "critical"]) {
    const refused = changed("referenceRange", [{ ...BOUNDS, type: typedBy(REFERENCE_RANGE_MEANING, code) }]);
    assert.equal(refused.version[RANGE], undefined, code);
  }
});

test("Observation/referenceRange/type/coding of a coding that says why a value is absent is no type code: a range typed by it alone is refused whole, else it is reported at the code", () => {
  for (const [system, code] of [[DAR, "unknown"], [NULL_FLAVOR, "UNK"]]) {
    const made = changed("referenceRange", [{ ...BOUNDS, type: { coding: [{ system, code, display: "Unknown" }] } }]);
    assert.equal(made.version[RANGE], undefined, system);
    assert.deepEqual(rangeNotes(made), { "/referenceRange/0": { [RANGE_REFUSED]: undefined } }, system);
    const beside = changed("referenceRange", [{ ...BOUNDS, type: { coding: [{ system, code }, { system: INTERPRETATION, code: "L" }] } }]);
    assert.deepEqual(rangesOf(beside)[0]["cascade:referenceRangeTypeCode"], [`${FLAG}L`], system);
    assert.deepEqual(beside.notes["/referenceRange/0/type/coding/0/code"], { [ABSENT_REASON]: code }, system);
  }
});

test("Observation/referenceRange/type/coding with no system, no code or a code of blanks is no type code: alone it refuses the range whole, beside a carried one it is reported at the coding", () => {
  for (const coding of [{ code: "n" }, { system: REFERENCE_RANGE_MEANING }, { system: REFERENCE_RANGE_MEANING, code: "  " }]) {
    const made = changed("referenceRange", [{ ...BOUNDS, type: { coding: [coding] } }]);
    assert.equal(made.version[RANGE], undefined, JSON.stringify(coding));
    assert.deepEqual(rangeNotes(made), { "/referenceRange/0": { [RANGE_REFUSED]: undefined } }, JSON.stringify(coding));
  }
  const made = changed("referenceRange", [{ ...BOUNDS, type: { coding: [{ code: "n" }, { system: INTERPRETATION, code: "L" }] } }]);
  assert.deepEqual(rangesOf(made)[0]["cascade:referenceRangeTypeCode"], [`${FLAG}L`]);
  assert.deepEqual(made.notes["/referenceRange/0/type/coding/0/code"], { [NO_CODING]: "n" });
});

test("Observation/referenceRange/appliesTo/coding of a coding that says why a value is absent, or of referencerange-meaning, is no applies-to code: a concept of it alone refuses the range whole", () => {
  for (const [system, code] of [[DAR, "unknown"], [NULL_FLAVOR, "UNK"], [REFERENCE_RANGE_MEANING, "normal"]]) {
    const made = changed("referenceRange", [{ ...BOUNDS, appliesTo: [{ coding: [{ system, code }] }] }]);
    assert.equal(made.version[RANGE], undefined, system);
    assert.deepEqual(rangeNotes(made), { "/referenceRange/0": { [RANGE_REFUSED]: undefined } }, system);
  }
  const beside = changed("referenceRange", [{ ...BOUNDS, appliesTo: [{ coding: [{ system: REFERENCE_RANGE_MEANING, code: "normal" }, { system: SNOMED, code: "248152002" }] }] }]);
  assert.deepEqual(rangesOf(beside)[0]["cascade:referenceRangeAppliesToCode"], ["http://snomed.info/id/248152002"]);
  assert.deepEqual(beside.notes["/referenceRange/0/appliesTo/0/coding/0/code"], { [TYPE_CODE_UNLISTED]: "normal" });
  const texted = changed("referenceRange", [{ ...BOUNDS, appliesTo: [{ coding: [{ system: DAR, code: "unknown" }], text: "Adults" }] }]);
  assert.deepEqual(rangesOf(texted)[0]["cascade:referenceRangeAppliesToText"], ["Adults"]);
});

test("Observation/referenceRange/appliesTo of several refuses the range whole where any one concept is not carried; a concept of blanks states nothing", () => {
  const female = { coding: [{ system: SNOMED, code: "248152002" }] };
  const made = changed("referenceRange", [{ ...BOUNDS, appliesTo: [female, { coding: [{ system: SNOMED }, { code: "F" }] }] }]);
  assert.equal(made.version[RANGE], undefined);
  assert.deepEqual(rangeNotes(made), { "/referenceRange/0": { [RANGE_REFUSED]: undefined } });
  const blank = changed("referenceRange", [{ ...BOUNDS, appliesTo: [female, { text: " " }, {}] }]);
  assert.equal(rangesOf(blank).length, 1);
  assert.deepEqual(rangeNotes(blank), {});
});

test("Observation/referenceRange/text is the range's own text; with none, its bounds as written and the unit of the low bound, else the high", () => {
  const [texted] = rangesOf({ version, node });
  assert.deepEqual(texted["cascade:referenceRangeText"], ["3.9 to 5.5 mmol/L"]);
  assert.deepEqual(rangesOf(convert(rangeTextless))[0]["cascade:referenceRangeText"], ["3.9-5.5 mmol/L"]);
  const lowOnly = convert(change(rangeTextless, "referenceRange[0].high", undefined));
  assert.deepEqual(rangesOf(lowOnly)[0]["cascade:referenceRangeText"], [">=3.9 mmol/L"]);
  const highOnly = convert(change(rangeTextless, "referenceRange[0].low", undefined));
  assert.deepEqual(rangesOf(highOnly)[0]["cascade:referenceRangeText"], ["<=5.5 mmol/L"]);
  const blank = convert(change(source, "referenceRange[0].text", "  "));
  assert.deepEqual(rangesOf(blank)[0]["cascade:referenceRangeText"], ["3.9-5.5 mmol/L"]);
});

test("Observation/referenceRange/low/system: a bound's code is a ucumUnit only where this is UCUM, in each range", () => {
  const other = changed("referenceRange[0].low.system", NOT_UCUM);
  assert.equal(partOf(other, rangesOf(other)[0], "cascade:referenceRangeLow")["cascade:ucumUnit"], undefined);
  assert.deepEqual(other.notes["/referenceRange/0/low/code"], { [OUTSIDE_UCUM]: "mmol/L" });
  const second = changed("referenceRange", [source.referenceRange[0], { low: { value: 1, system: NOT_UCUM, code: "mg" }, type: typedBy(INTERPRETATION, "L") }]);
  assert.deepEqual(second.notes["/referenceRange/1/low/code"], { [OUTSIDE_UCUM]: "mg" });
  assert.deepEqual(Object.keys(rangeNotes(second)), ["/referenceRange/1/low/code"]);
});

test("Observation/referenceRange/high/system: a bound's code is a ucumUnit only where this is UCUM", () => {
  const other = changed("referenceRange[0].high.system", NOT_UCUM);
  assert.equal(partOf(other, rangesOf(other)[0], "cascade:referenceRangeHigh")["cascade:ucumUnit"], undefined);
  assert.deepEqual(other.notes["/referenceRange/0/high/code"], { [OUTSIDE_UCUM]: "mmol/L" });
});

test("Observation/referenceRange/low/comparator: a bound with a comparator carries neither bound's number of its range, and is reported; another range is not affected", () => {
  const compared = changed("referenceRange", [{ ...source.referenceRange[0], low: { value: 3.9, comparator: ">", ...MMOL } }, potassium[0]]);
  const ranges = rangesOf(compared);
  const [bare, whole] = ranges.sort((a, b) => (a["cascade:referenceRangeLow"] ? 1 : -1));
  assert.equal(bare["cascade:referenceRangeLow"], undefined);
  assert.equal(bare["cascade:referenceRangeHigh"], undefined);
  assert.deepEqual(bare["cascade:referenceRangeText"], ["3.9 to 5.5 mmol/L"]);
  assert.ok(whole["cascade:referenceRangeLow"] && whole["cascade:referenceRangeHigh"]);
  assert.deepEqual(compared.notes["/referenceRange/0/low/comparator"], { [BOUND_COMPARATOR]: ">" });
  assert.equal(compared.notes["/referenceRange/1"], undefined);
});

test("Observation/referenceRange/text with none and a comparator on a bound writes no text from the bounds, and is reported", () => {
  const made = changed("referenceRange", [{ low: { value: 3, comparator: ">", ...MMOL }, high: { value: 5, ...MMOL }, type: typedBy(REFERENCE_RANGE_MEANING, "normal") }]);
  const [range] = rangesOf(made);
  assert.equal(range["cascade:referenceRangeText"], undefined);
  assert.deepEqual(range["cascade:referenceRangeTypeCode"], [`${MEANING}normal`]);
  assert.deepEqual(made.notes["/referenceRange/0/low/comparator"], { [BOUND_COMPARATOR]: ">" });
  const open = changed("referenceRange", [{ low: { value: 3, ...MMOL }, type: typedBy(REFERENCE_RANGE_MEANING, "normal") }]);
  assert.deepEqual(rangesOf(open)[0]["cascade:referenceRangeText"], [">=3"]);
});

test("Observation/referenceRange/high/value that is no decimal carries neither bound of its range, and is reported at the number", () => {
  const made = changed("referenceRange", [{ low: { value: 3.9, ...MMOL }, high: { value: 1e25, ...MMOL } }]);
  const [range] = rangesOf(made);
  assert.equal(range["cascade:referenceRangeLow"], undefined);
  assert.equal(range["cascade:referenceRangeHigh"], undefined);
  assert.deepEqual(made.notes["/referenceRange/0/high/value"], { [NUMBER_REFUSED]: "1e+25" });
});

test("Observation/referenceRange/age/low is a SimpleQuantity node of the range; an age with a comparator or a number that is no decimal refuses the range whole, reported at the range", () => {
  const years = { system: UCUM, code: "a" };
  const compared = changed("referenceRange", [{ ...BOUNDS, age: { low: { value: 18, comparator: ">=", ...years }, high: { value: 65, ...years } } }]);
  assert.equal(compared.version[RANGE], undefined);
  assert.deepEqual(rangeNotes(compared), { "/referenceRange/0": { [RANGE_REFUSED]: undefined } });
  const no = changed("referenceRange", [{ ...BOUNDS, age: { low: { value: 18, ...years }, high: { value: "many", system: NOT_UCUM, code: "x" } } }]);
  assert.equal(no.version[RANGE], undefined);
  assert.deepEqual(rangeNotes(no), { "/referenceRange/0": { [RANGE_REFUSED]: undefined } });
  const one = changed("referenceRange", [{ ...BOUNDS, age: { low: { value: 18, ...years } } }]);
  assert.deepEqual(partOf(one, rangesOf(one)[0], "cascade:referenceRangeAgeLow")["cascade:decimalValue"], ["18^^xsd:decimal"]);
  assert.equal(rangesOf(one)[0]["cascade:referenceRangeAgeHigh"], undefined);
});

test("Observation/referenceRange that states nothing is no node and no finding: an empty object, a type or appliesTo of blanks, a bound of blanks", () => {
  const nothing = [{}, { type: { text: " " } }, { appliesTo: [{ text: "" }] }, { low: {} }, { age: { low: {} } }, { low: { unit: " " } }];
  const made = changed("referenceRange", nothing);
  assert.equal(made.version[RANGE], undefined);
  assert.deepEqual(rangeNotes(made), {});
});

test("Observation/referenceRange/low/unit of a bound with a unit and no number is reported at the bound, as is an age bound's; the range's text and other bound are kept", () => {
  const made = changed("referenceRange", [{ text: "a", low: { unit: "mg" }, age: { high: { unit: "a" } } }]);
  assert.deepEqual(rangesOf(made)[0]["cascade:referenceRangeText"], ["a"]);
  assert.deepEqual(rangeNotes(made), { "/referenceRange/0/low": { [BOUND_NO_NUMBER]: undefined }, "/referenceRange/0/age/high": { [BOUND_NO_NUMBER]: undefined } });
  const alone = changed("referenceRange", [{ low: { unit: "mg" } }]);
  assert.equal(alone.version[RANGE], undefined);
  assert.deepEqual(rangeNotes(alone), { "/referenceRange/0/low": { [BOUND_NO_NUMBER]: undefined } });
});

// What the adapter decides of the whole resource.

test("An Observation's referenceRange written as one object, not a list, is one finding at its place and no range; the rest is converted", () => {
  const unlisted = changed("referenceRange", { text: "a", low: { value: 1 }, type: { text: "Normal" } });
  assert.equal(unlisted.version[RANGE], undefined);
  assert.equal(unlisted.version["cascade:referenceRangeText"], undefined);
  assert.deepEqual(unlisted.version[TEST_CODE], version[TEST_CODE]);
  assert.deepEqual(rangeNotes(unlisted), { "/referenceRange": { [NOT_A_LIST]: undefined } });
});

test("An Observation's referenceRange that is a string, a number or a boolean is reported and no range, and an empty list is neither", () => {
  for (const held of ["a", 4, true]) {
    assert.deepEqual(rangeNotes(changed("referenceRange", held)), { "/referenceRange": { [NOT_A_LIST]: undefined } }, String(held));
  }
  const empty = changed("referenceRange", []);
  assert.equal(empty.version[RANGE], undefined);
  assert.deepEqual(rangeNotes(empty), {});
});

test("An Observation with no category is a lab result when it has a LOINC code that is no vital sign's, else an observation", () => {
  assert.deepEqual(convert(uncategorised).record["rdf:type"], ["cascade:LaboratoryTestResult"]);
  assert.deepEqual(convert(uncategorised).version[TEST_CODE], version[TEST_CODE]);
  const heartRate = convert(change(uncategorised, "code.coding[0].code", "8867-4"));
  assert.deepEqual(heartRate.record["rdf:type"], ["cascade:Observation"]);
});

test("An Observation with no category and no LOINC code is no lab result, and is reported by its type", () => {
  const snomed = change(uncategorised, "code.coding", [{ system: SNOMED, code: "166900001" }]);
  assert.deepEqual(reportedWithoutRecord(snomed)[""], { [NOT_A_LAB_RESULT]: "Observation" });
});

test("An Observation with members in the laboratory category is a lab result: its kind follows its category, not its members", () => {
  const panel = convert(change(source, "hasMember", [{ reference: "Observation/x" }]), { facts });
  assert.deepEqual(panel.record["rdf:type"], ["cascade:LaboratoryTestResult"]);
  assert.deepEqual(panel.version["obo:RO_0002351"].length, 1);
});

test("An Observation with a laboratory category among others is a lab result", () => {
  const both = changed("category", [vitalSigns.category[0], source.category[0]]);
  assert.deepEqual(both.version[TEST_CODE], version[TEST_CODE]);
});

test("An Observation with no id is named by what it holds: same content, same record; other, another", () => {
  const unnamed = change(source, "id", undefined);
  assert.equal(idOf(unnamed), idOf(unnamed));
  assert.notEqual(idOf(change(unnamed, "valueQuantity.value", 7)), idOf(unnamed));
});

test("An Observation's effectiveDateTime is read before its effectivePeriod and its effectiveInstant", () => {
  const withPeriod = change(source, "effectivePeriod", { start: "2026-01-01" });
  assert.deepEqual(convert(withPeriod).version[TIME], version[TIME]);
  assert.deepEqual(changed("effectiveInstant", "2026-02-02").version[TIME], version[TIME]);
});

test("Observation/issued is dct:issued, an instant", () => {
  assert.deepEqual(version["dcterms:issued"], [`${source.issued}^^xsd:dateTime`]);
  assert.equal(notes["/issued"], undefined);
  const fractional = changed("issued", "2026-04-14T16:20:00.5+02:00");
  assert.deepEqual(fractional.version["dcterms:issued"], ["2026-04-14T16:20:00.5+02:00^^xsd:dateTime"]);
});

test("Observation/issued without its seconds, with no zone, or as a day only is not carried, and is reported", () => {
  for (const written of ["2026-04-14T16:20Z", "2026-04-14T16:20:00", "2026-04-14"]) {
    const refused = changed("issued", written);
    assert.equal(refused.version["dcterms:issued"], undefined, written);
    assert.deepEqual(refused.notes["/issued"], { "fhirr4:dateNotCarried": written });
  }
  const impossible = changed("issued", "2026-02-30T10:00:00Z");
  assert.deepEqual(impossible.notes["/issued"], { "fhirr4:dateNotCarried": "2026-02-30T10:00:00Z" });
});

test("Observation/_issued/extension: a data-absent-reason says why there is no dct:issued", () => {
  const reason = { url: "http://hl7.org/fhir/StructureDefinition/data-absent-reason", valueCode: "unknown" };
  const unissued = change(change(source, "issued", undefined), "_issued", { extension: [reason] });
  assert.deepEqual(convert(unissued).absent, { "dcterms:issued": `${REASON}data-absent-reason/unknown` });
  assert.deepEqual(convert(change(source, "_issued", { extension: [reason] })).absent, {});
});

test("An Observation's performer that is no Organization is reported", () => {
  assert.equal(source.performer.length, 1);
  assert.deepEqual(beside.notes["/performer/1/reference"], { [ONLY_ONE_ORGANIZATION]: "Practitioner/p1" });
});

test("An Observation's performer that is no Organization leaves the Organization beside it attributing", () => {
  assert.deepEqual(beside.version["prov:wasAttributedTo"], version["prov:wasAttributedTo"]);
});

test("An Observation's performers that name two Organizations attribute it to none, and are each reported", () => {
  assert.equal(two.version["prov:wasAttributedTo"], undefined);
  assert.deepEqual(two.notes["/performer/0/reference"], { [ONLY_ONE_ORGANIZATION]: "Organization/org-lab-1" });
  assert.deepEqual(two.notes["/performer/1/reference"], { [ONLY_ONE_ORGANIZATION]: "Organization/org-lab-2" });
});

test("An Observation's performer on a server of its own names no Organization, and is reported", () => {
  const named = performedBy(ELSEWHERE, { facts });
  assert.equal(named.version["prov:wasAttributedTo"], undefined);
  assert.deepEqual(named.notes["/performer/0/reference"], { [ONLY_ONE_ORGANIZATION]: ELSEWHERE });
});

test("An Observation's performer with no server known names no Organization, and is reported", () => {
  const reported = { [ONLY_ONE_ORGANIZATION]: "Organization/org-lab-1" };
  assert.equal(convert(source).version["prov:wasAttributedTo"], undefined);
  assert.deepEqual(convert(source).notes["/performer/0/reference"], reported);
});

// The lab result among the entries of a Bundle; `held` are Organization entries before it.
const bundleOf = (...held) => {
  const entries = [...held, { fullUrl: `${SERVER}/Observation/${source.id}`, resource: source }];
  return { resourceType: "Bundle", type: "collection", entry: entries };
};
const performedIn = (...held) => convert(bundleOf(...held), { at: `/entry/${held.length}`, facts });
const labNamed = (fullUrl, name) => ({ fullUrl, resource: { resourceType: "Organization", id: "org-lab-1", name } });
const URN = "urn:uuid:3c7e9a41-5b2d-4f86-9e1a-7d4c2b8f6a05";
const LAB_URL = `${SERVER}/Organization/org-lab-1`;
const labsTwice = [labNamed(LAB_URL, "A"), labNamed(LAB_URL, "B")];

test("An Observation's performer that names an Organization held under a urn:uuid names none, and is reported", () => {
  const reported = { [ONLY_ONE_ORGANIZATION]: "Organization/org-lab-1" };
  assert.equal(performedIn(labNamed(URN, "Lab")).version["prov:wasAttributedTo"], undefined);
  assert.deepEqual(performedIn(labNamed(URN, "Lab")).notes["/resource/performer/0/reference"], reported);
});

test("An Organization held under a urn:uuid that nothing names by it is no record, and is reported whole", () => {
  const reported = reportedWithoutRecord(bundleOf(labNamed(URN, "Lab")), { at: "/entry/0", facts });
  assert.deepEqual(reported, { "/resource": { "fhirr4:resourceTypeNotMapped": "Organization" } });
});

test("An Observation's performer that names an id two Organizations of its Bundle hold names none, and is reported", () => {
  const reported = { [ONLY_ONE_ORGANIZATION]: "Organization/org-lab-1" };
  assert.equal(performedIn(...labsTwice).version["prov:wasAttributedTo"], undefined);
  assert.deepEqual(performedIn(...labsTwice).notes["/resource/performer/0/reference"], reported);
});

test("Two Organizations of one Bundle with one id are no record, and each reports the id", () => {
  const reported = reportedWithoutRecord(bundleOf(...labsTwice), { at: "/entry/1", facts });
  assert.deepEqual(reported, { "/resource/id": { "fhirr4:resourceIdRepeated": "org-lab-1" } });
});

const containedLab = { resourceType: "Organization", id: "lab", name: "Contained Lab" };
const performedByContained = convert(change(change(source, "contained", [containedLab]), "performer[0].reference", "#lab"), { facts });

test("An Observation's performer that is a contained Organization names no Organization, and is reported", () => {
  assert.equal(performedByContained.version["prov:wasAttributedTo"], undefined);
  assert.deepEqual(performedByContained.notes["/performer/0/reference"], { [ONLY_ONE_ORGANIZATION]: "#lab" });
});

test("An Observation's contained Organization is no record, and is reported at its place", () => {
  assert.deepEqual(performedByContained.notes["/contained/0"], { "fhirr4:resourceTypeNotMapped": "Organization" });
});

test("An Observation's performer reference that is a version of the Organization names the Organization", () => {
  const versioned = performedBy(`${SERVER}/Organization/org-lab-1/_history/3`, { facts });
  assert.deepEqual(versioned.version["prov:wasAttributedTo"], version["prov:wasAttributedTo"]);
});

test("An Observation's urn:oid: identifier system is written in lower case", () => {
  assert.deepEqual(identifiedBy("URN:OID:1.2.3.4"), ["GLU-2026-0414^^urn:oid:1.2.3.4"]);
});

test("An Observation's identifier system that is the NPI's OID is the NPI's URI", () => {
  assert.deepEqual(identifiedBy("urn:oid:2.16.840.1.113883.4.6"), ["GLU-2026-0414^^http://hl7.org/fhir/sid/us-npi"]);
});

test("An Observation's dataAbsentReason beside a value is not carried, and is reported at its coding", () => {
  const both = changed("dataAbsentReason", { coding: [{ system: DAR, code: "unknown" }] });
  assert.deepEqual(both.absent, {});
  assert.deepEqual(both.version["cascade:resultValueKind"], ["cascade:QuantityResultValue"]);
  assert.deepEqual(both.notes["/dataAbsentReason/coding/0"], { "fhirr4:absentReasonNotCarried": "unknown" });
});

test("An Observation's valueRange with a comparator on a bound is text of both bounds, and is reported", () => {
  const range = withValue("valueRange", { low: { value: 1, comparator: ">" }, high: { value: 5 } });
  assert.deepEqual(range.version["cascade:resultValueText"], ["1-5"]);
  assert.deepEqual(range.notes["/valueRange/low/comparator"][BOUND_COMPARATOR], ">");
});

test("An Observation's valueRange with one bound is a range of that bound", () => {
  const above = withValue("valueRange", { low: { value: 1, unit: "mg" } });
  assert.deepEqual(above.version["cascade:resultValueKind"], ["cascade:RangeResultValue"]);
  assert.equal(above.version["cascade:resultValueRangeHigh"], undefined);
});

test("An Observation's note author and time are not carried", () => {
  const signed = changed("note[0]", { text: "One.", authorString: "Dr Rao", time: "2026-04-14T10:00:00Z" });
  assert.equal(JSON.stringify(signed.version).includes("Dr Rao"), false);
  assert.equal(JSON.stringify(signed.version).includes("2026-04-14T10:00:00Z"), false);
});

test("An Observation's identifier of the system urn:ietf:rfc:3986 is its value, a urn:oid: in lower case", () => {
  const oid = convert(change(rfc3986, "identifier[0].value", "URN:OID:1.2.3"));
  assert.deepEqual(oid.version["dcterms:identifier"], ["urn:oid:1.2.3^^urn:ietf:rfc:3986"]);
});

test("An Observation's identifier of the system urn:ietf:rfc:3986 is its value, a urn:uuid: in lower case", () => {
  const uuid = convert(change(rfc3986, "identifier[0].value", "urn:uuid:0F8FAD5B-D9CB-469F-A165-70867728950E"));
  const lowered = "urn:uuid:0f8fad5b-d9cb-469f-a165-70867728950e^^urn:ietf:rfc:3986";
  assert.deepEqual(uuid.version["dcterms:identifier"], [lowered]);
});

test("An Observation's performer reference that is a URL on its own server names the Organization", () => {
  const absolute = performedBy(`${SERVER}/Organization/org-lab-1`, { facts });
  assert.deepEqual(absolute.version["prov:wasAttributedTo"], version["prov:wasAttributedTo"]);
});

test("An Observation's interpretation in two elements gives every flag", () => {
  assert.equal(source.interpretation.length, 1);
  const both = changed("interpretation[1]", { coding: [{ system: V3_FLAGS, code: "A" }] });
  assert.deepEqual(both.version["cascade:resultInterpretationCode"], [`${FLAG}A`, `${FLAG}H`]);
});

test("An Observation's interpretation text is not carried", () => {
  assert.equal(JSON.stringify(changed("interpretation[0].text", "Needs repeat").version).includes("Needs repeat"), false);
});

test("An Observation's dataAbsentReason text is not carried", () => {
  const unsaid = withValue("dataAbsentReason", { text: "Not done", coding: [{ system: DAR, code: "unknown" }] });
  assert.equal(JSON.stringify(unsaid.version).includes("Not done"), false);
});

test("An Observation that is no lab result reports each component's code, not carried", () => {
  const pressure = reportedWithoutRecord(change(exam, "component", [SYSTOLIC]));
  assert.deepEqual(pressure["/component/0/code/coding/0/code"], { [COMPONENT_NOT_CARRIED]: "8480-6" });
});

const MEAN_CODE = { coding: [{ system: LOINC, code: "8478-0" }, { system: SNOMED, code: "6797001" }] };

test("An Observation that is no lab result reports each coding of a component's code", () => {
  const reported = reportedWithoutRecord(change(exam, "component", [{ ...SYSTOLIC, code: MEAN_CODE }]));
  assert.deepEqual(reported["/component/0/code/coding/0/code"], { [COMPONENT_NOT_CARRIED]: "8478-0" });
  assert.deepEqual(reported["/component/0/code/coding/1/code"], { [COMPONENT_NOT_CARRIED]: "6797001" });
});

const SITTING = { coding: [{ system: SNOMED, code: "33586001", display: "Sitting position" }] };
const ANSWER_AT = "/component/0/valueCodeableConcept/coding/0";
const SITTING_SYSTOLIC = { ...SYSTOLIC, valueCodeableConcept: SITTING };
const answered = reportedWithoutRecord(change(exam, "component", [SITTING_SYSTOLIC]));

test("An Observation that is no lab result reports the code of each coding of a component's answer", () => {
  assert.deepEqual(answered[`${ANSWER_AT}/code`], { [COMPONENT_NOT_CARRIED]: "33586001" });
});

test("An Observation that is no lab result reports the display of each coding of a component's answer", () => {
  assert.deepEqual(answered[`${ANSWER_AT}/display`], { [COMPONENT_NOT_CARRIED]: "Sitting position" });
});

const QUANTITY = { value: 90, comparator: "<", unit: "mmHg", system: UCUM, code: "mm[Hg]" };
const VALUES = [{ valueQuantity: QUANTITY }, { valueString: "seventy-six" }, { valueRange: { low: QUANTITY } }];
const reportedForEachValue = VALUES.map((value) => {
  const reported = reportedWithoutRecord(change(exam, "component", [{ code: SYSTOLIC.code, ...value }]));
  return Object.keys(reported).filter(Boolean);
});

test("An Observation that is no lab result reports a component at its code alone, whatever its value", () => {
  assert.deepEqual(reportedForEachValue, VALUES.map(() => ["/component/0/code/coding/0/code"]));
});

const POSTURE = { code: { text: "Posture" }, valueCodeableConcept: { text: "Sitting" } };
const TEXTED = { code: { ...SYSTOLIC.code, text: "Systolic" }, valueQuantity: SYSTOLIC.valueQuantity };

test("An Observation that is no lab result reports no component's text, beside a coding or alone", () => {
  const reported = reportedWithoutRecord(change(exam, "component", [POSTURE, TEXTED]));
  assert.deepEqual(Object.keys(reported).filter(Boolean), ["/component/1/code/coding/0/code"]);
});

test("An Observation's flag in the system v3's OID names is read as that system's", () => {
  const oid = changed("interpretation[0].coding[0].system", "urn:oid:2.16.840.1.113883.5.83");
  assert.deepEqual(oid.version["cascade:resultInterpretationCode"], [`${FLAG}H`]);
});

test("An Observation's flag in the system v2's FHIR URL names is read as that system's, and not carried", () => {
  const v2 = changed("interpretation[0].coding[0].system", "http://hl7.org/fhir/v2/0078");
  assert.equal(v2.version["cascade:resultInterpretationCode"], undefined);
  assert.deepEqual(v2.notes["/interpretation/0/coding/0/code"], { "fhirr4:labResultInterpretationNotCarried": "H" });
});

test("An Observation's contained resource held under a key, not in a list, is carried at /contained/ and the key, its date finding there", () => {
  const keyed = change(source, "contained", { k: { ...source, effectiveDateTime: "2026-02-31" } });
  assert.deepEqual(convert(keyed, { at: "/contained/k" }).version[TEST_CODE], version[TEST_CODE]);
  assert.deepEqual(convert(keyed).notes["/contained/k/effectiveDateTime"], { "fhirr4:dateNotCarried": "2026-02-31" });
});

test("An Observation that is no record has no meta/lastUpdated reported: nothing maps an arrival of it", () => {
  const undated = change(exam, "meta.lastUpdated", "2026-05-04");
  assert.equal(reportedWithoutRecord(undated)["/meta/lastUpdated"], undefined);
});
