// How an Observation that is a vital sign, a social-history item or a panel is carried, and what a component and a
// member of a panel are: a test for each field, its name starting with the field. The document is a Bundle of the
// records of one visit; a test that needs it to differ converts a copy with one place changed. What a lab result holds
// that a vital sign holds too is tested in observation.test.mjs, for the lab result.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { change, convert, reportedWithoutRecord } from "./small-tests.mjs";

const bundle = JSON.parse(readFileSync(new URL("./observation-vital-sign.json", import.meta.url), "utf8"));
const facts = "fixtures/facts/meridian.ttl";
const SERVER = "https://fhir.meridian.example/api/FHIR/R4";
const LOINC = "http://loinc.org";
const SNOMED = "http://snomed.info/sct";
const UCUM = "http://unitsofmeasure.org";
const DAR = "http://terminology.hl7.org/CodeSystem/data-absent-reason";
const NULL_FLAVOR = "http://terminology.hl7.org/CodeSystem/v3-NullFlavor";
const CATEGORY = "http://terminology.hl7.org/CodeSystem/observation-category";
const FLAG = "https://ns.cascadeprotocol.org/codes/observationinterpretation/";
const REASON = "https://ns.cascadeprotocol.org/codes/";
const MEMBER = "obo:RO_0002351";
const COMPONENT = "cascade:component";
const MEMBER_NOT_NAMED = "fhirr4:observationMemberNotNamed";
const COMPONENT_NOT_A_LIST = "fhirr4:observationComponentNotAList";
const CODING_NOT_CARRIED = "fhirr4:codingNotCarried";
const FLAG_NOT_CARRIED = "fhirr4:labResultInterpretationNotCarried";
const NUMBER_REFUSED = "fhirr4:labResultNumberRefused";
const VALUE_CODE_REFUSED = "fhirr4:labResultValueCode";
const ABSENT_REASON_NOT_CARRIED = "fhirr4:absentReasonNotCarried";

const HEART_RATE = 0;
const PRESSURE = 1;
const SMOKING = 2;
const VITALS = 3;
const PANEL = 4;
const GLUCOSE = 5;
const A1C = 6;
const place = (index) => `/entry/${index}`;
const resourceAt = (index) => bundle.entry[index].resource;
const made = (index, document = bundle) => convert(document, { at: place(index), facts });
const withEntry = (index, path, value) => change(bundle, `entry[${index}].resource.${path}`, value);
const recordOf = (index) => made(index).record.id;
// What was reported, by its place in the Observation: a Bundle's entry holds its resource under /resource.
const inResource = (notes) => Object.fromEntries(Object.entries(notes).map(([at, found]) => [at.replace(/^\/resource/, ""), found]));
const notesOf = (result) => inResource(result.notes);
const reportedAt = (document, index) => inResource(reportedWithoutRecord(document, { at: place(index), facts }));
const SYSTOLIC = { code: { coding: [{ system: LOINC, code: "8480-6" }] }, valueQuantity: { value: 120 } };
const DIASTOLIC = { code: { coding: [{ system: LOINC, code: "8462-4" }] }, valueQuantity: { value: 80 } };

// The component nodes of a version, each in the shape of the version, ordered by the code they hold.
const componentsOf = (result) =>
  (result.version[COMPONENT] ?? [])
    .map((name) => result.node(name))
    .sort((a, b) => String(a["cascade:testCode"]).localeCompare(String(b["cascade:testCode"])));
const pressureWith = (...components) => made(PRESSURE, withEntry(PRESSURE, "component", components));
const componentWith = (part) => componentsOf(pressureWith({ ...SYSTOLIC, ...part }))[0];
const quantityOf = (result, holder = result.version) => result.node(holder["cascade:resultQuantity"]);
const quantityNumbers = (quantity) => [quantity["cascade:decimalValue"], quantity["cascade:writtenValue"], quantity["cascade:ucumUnit"]];

test("Observation/category/coding/code: vital-signs makes a cascade:Observation, and social-history one too", () => {
  assert.deepEqual(made(HEART_RATE).record["rdf:type"], ["cascade:Observation"]);
  assert.deepEqual(made(SMOKING).record["rdf:type"], ["cascade:Observation"]);
});

test("Observation/category/coding/code: laboratory makes a lab result, a laboratory category among others too", () => {
  assert.deepEqual(made(GLUCOSE).record["rdf:type"], ["cascade:LaboratoryTestResult"]);
  const both = withEntry(HEART_RATE, "category", [resourceAt(HEART_RATE).category[0], resourceAt(GLUCOSE).category[0]]);
  assert.deepEqual(made(HEART_RATE, both).record["rdf:type"], ["cascade:LaboratoryTestResult"]);
});

test("Observation/category/coding/code: any other category is a cascade:Observation too, stating it", () => {
  for (const code of ["exam", "survey", "imaging", "procedure", "therapy", "activity"]) {
    const other = made(HEART_RATE, withEntry(HEART_RATE, "category[0].coding[0].code", code));
    assert.deepEqual(other.record["rdf:type"], ["cascade:Observation"], code);
    assert.deepEqual(other.version["cascade:observationCategory"], [`${code}^^${CATEGORY}`], code);
  }
});

test("Observation/category/coding: vital-signs and social-history Observations state their category", () => {
  assert.deepEqual(made(HEART_RATE).version["cascade:observationCategory"], [`vital-signs^^${CATEGORY}`]);
  assert.deepEqual(made(SMOKING).version["cascade:observationCategory"], [`social-history^^${CATEGORY}`]);
});

test("Observation/code of a vital sign is its testName and testCode, the code's term in its system", () => {
  const heart = made(HEART_RATE).version;
  assert.deepEqual(heart["cascade:testName"], ["Heart rate"]);
  assert.deepEqual(heart["cascade:testCode"], ["http://loinc.org/rdf/8867-4"]);
});

test("Observation/valueQuantity of a vital sign is a quantity with its UCUM unit", () => {
  const heart = made(HEART_RATE);
  assert.deepEqual(heart.version["cascade:resultValueKind"], ["cascade:QuantityResultValue"]);
  assert.deepEqual(quantityNumbers(quantityOf(heart)), [["72^^xsd:decimal"], ["72"], ["/min"]]);
});

test("Observation/valueQuantity of a vital sign with a unit outside UCUM keeps the unit as text, and reports the code", () => {
  const pounds = withEntry(HEART_RATE, "valueQuantity", { value: 150, unit: "lb", system: "http://example.org/units", code: "lb" });
  const result = made(HEART_RATE, pounds);
  assert.equal(quantityOf(result)["cascade:ucumUnit"], undefined);
  assert.deepEqual(quantityOf(result)["cascade:unitText"], ["lb"]);
  assert.deepEqual(notesOf(result)["/valueQuantity/code"], { "fhirr4:labResultUnitCodeOutsideUcum": "lb" });
});

test("Observation/valueQuantity of a vital sign in UCUM's units of weight and temperature keeps its code", () => {
  const weight = withEntry(HEART_RATE, "valueQuantity", { value: 150, unit: "lb", system: UCUM, code: "[lb_av]" });
  assert.deepEqual(quantityOf(made(HEART_RATE, weight))["cascade:ucumUnit"], ["[lb_av]"]);
  const temperature = withEntry(HEART_RATE, "valueQuantity", { value: 37.2, unit: "C", system: UCUM, code: "Cel" });
  assert.deepEqual(quantityOf(made(HEART_RATE, temperature))["cascade:ucumUnit"], ["Cel"]);
});

test("Observation/valueQuantity/comparator of a vital sign is carried as a lab result's is", () => {
  const above = withEntry(HEART_RATE, "valueQuantity.comparator", ">");
  assert.deepEqual(quantityOf(made(HEART_RATE, above))["cascade:quantityComparator"], [">"]);
  const none = withEntry(HEART_RATE, "valueQuantity.comparator", "~");
  const refused = made(HEART_RATE, none);
  assert.deepEqual(refused.version["cascade:resultValueKind"], ["cascade:TextResultValue"]);
  assert.deepEqual(notesOf(refused)["/valueQuantity/comparator"], { [NUMBER_REFUSED]: "~" });
});

test("Observation/interpretation, status, note, issued, identifier and effectiveDateTime of a vital sign are a lab result's", () => {
  const heart = made(HEART_RATE).version;
  assert.deepEqual(heart["cascade:resultInterpretationCode"], [`${FLAG}N`]);
  assert.deepEqual(heart["cascade:workflowStatus"], ["final"]);
  assert.deepEqual(heart["cascade:addedNoteText"], ["Resting."]);
  assert.deepEqual(heart["dcterms:issued"], ["2026-11-20T09:06:00Z^^xsd:dateTime"]);
  assert.deepEqual(heart["dcterms:identifier"], ["VS-1^^https://clinic.meridian.example/vitals"]);
  assert.equal(heart["cascade:resultClinicallyRelevantTime"].length, 1);
});

test("Observation/referenceRange of a vital sign is a node of its version", () => {
  const heart = made(HEART_RATE);
  const [range] = heart.version["cascade:referenceRange"].map((name) => heart.node(name));
  assert.deepEqual(quantityNumbers(heart.node(range["cascade:referenceRangeLow"])), [["60^^xsd:decimal"], ["60"], ["/min"]]);
  assert.deepEqual(quantityNumbers(heart.node(range["cascade:referenceRangeHigh"])), [["100^^xsd:decimal"], ["100"], ["/min"]]);
});

test("Observation/dataAbsentReason of a vital sign says why it has no value, as a lab result's does", () => {
  const unknown = withEntry(HEART_RATE, "valueQuantity", undefined);
  const absent = made(HEART_RATE, change(unknown, `entry[${HEART_RATE}].resource.dataAbsentReason`, { coding: [{ system: DAR, code: "unknown" }] }));
  assert.deepEqual(absent.absent, { "cascade:resultValueKind": `${REASON}data-absent-reason/unknown` });
  assert.equal(absent.version["cascade:resultValueKind"], undefined);
});

test("Observation/valueCodeableConcept of a social-history item is a coded value: its SNOMED CT code and its display as text", () => {
  const smoking = made(SMOKING).version;
  assert.deepEqual(smoking["cascade:resultValueKind"], ["cascade:CodedResultValue"]);
  assert.deepEqual(smoking["cascade:resultValueCode"], ["http://snomed.info/id/266919005"]);
  assert.deepEqual(smoking["cascade:resultValueText"], ["Never smoker"]);
  assert.deepEqual(smoking["cascade:testCode"], ["http://loinc.org/rdf/72166-2"]);
});

test("Observation/valueCodeableConcept with only text stays a coded value holding its text, with no code", () => {
  const texted = withEntry(SMOKING, "valueCodeableConcept", { text: "Never smoker" });
  const smoking = made(SMOKING, texted).version;
  assert.deepEqual(smoking["cascade:resultValueKind"], ["cascade:CodedResultValue"]);
  assert.deepEqual(smoking["cascade:resultValueText"], ["Never smoker"]);
  assert.equal(smoking["cascade:resultValueCode"], undefined);
});

test("Observation/valueCodeableConcept/coding of a code outside SNOMED CT and LOINC is not carried, and is reported at the code", () => {
  const other = withEntry(SMOKING, "valueCodeableConcept.coding", [{ system: "http://example.org/smoking", code: "never" }]);
  const smoking = made(SMOKING, other);
  assert.equal(smoking.version["cascade:resultValueCode"], undefined);
  assert.deepEqual(notesOf(smoking)["/valueCodeableConcept/coding/0/code"], { [VALUE_CODE_REFUSED]: "never" });
});

test("Observation/hasMember of a vital-signs panel names each member's record, and the panel has no value", () => {
  const vitals = made(VITALS);
  assert.deepEqual(vitals.record["rdf:type"], ["cascade:Observation"]);
  assert.deepEqual(vitals.version[MEMBER], [recordOf(HEART_RATE), recordOf(PRESSURE)].sort());
  assert.equal(vitals.version["cascade:resultValueKind"], undefined);
});

test("Observation/hasMember of a laboratory panel with no value is a lab result with no value, naming each member's record", () => {
  const panel = made(PANEL);
  assert.deepEqual(panel.record["rdf:type"], ["cascade:LaboratoryTestResult"]);
  assert.deepEqual(panel.version[MEMBER], [recordOf(GLUCOSE), recordOf(A1C)].sort());
  assert.equal(panel.version["cascade:resultValueKind"], undefined);
  assert.deepEqual(notesOf(panel), {});
});

test("Observation/hasMember names a member that is a vital sign, in a laboratory panel too", () => {
  const mixed = withEntry(PANEL, "hasMember[1]", { reference: "Observation/obs-hr" });
  assert.deepEqual(made(PANEL, mixed).version[MEMBER], [recordOf(GLUCOSE), recordOf(HEART_RATE)].sort());
});

test("Observation/hasMember/reference to a resource on another server names no record, and is reported at the reference", () => {
  const elsewhere = withEntry(VITALS, "hasMember[0].reference", "https://other.example/fhir/Observation/obs-hr");
  const vitals = made(VITALS, elsewhere);
  assert.deepEqual(vitals.version[MEMBER], [recordOf(PRESSURE)]);
  assert.deepEqual(notesOf(vitals)["/hasMember/0/reference"], { [MEMBER_NOT_NAMED]: "https://other.example/fhir/Observation/obs-hr" });
});

test("Observation/hasMember/reference to an Observation of any category names its record", () => {
  const exam = withEntry(HEART_RATE, "category[0].coding[0].code", "exam");
  const vitals = made(VITALS, exam);
  assert.deepEqual(vitals.version[MEMBER], [recordOf(PRESSURE), made(HEART_RATE, exam).record.id].sort());
});

test("Observation/hasMember/reference to a variant names no member, and is reported", () => {
  const coding = [{ system: LOINC, code: "69548-6" }];
  const variant = made(VITALS, withEntry(HEART_RATE, "code.coding", coding));
  assert.deepEqual(variant.version[MEMBER], [recordOf(PRESSURE)]);
  assert.deepEqual(notesOf(variant)["/hasMember/0/reference"], { [MEMBER_NOT_NAMED]: "Observation/obs-hr" });
});

test("Observation/hasMember/reference to a resource that is no Observation, or to itself, names no record", () => {
  const other = withEntry(VITALS, "hasMember", [{ reference: "Patient/pat-conformance-1" }, { reference: "Observation/obs-vitals" }]);
  const vitals = made(VITALS, other);
  assert.equal(vitals.version[MEMBER], undefined);
  assert.deepEqual(notesOf(vitals)["/hasMember/0/reference"], { [MEMBER_NOT_NAMED]: "Patient/pat-conformance-1" });
  assert.deepEqual(notesOf(vitals)["/hasMember/1/reference"], { [MEMBER_NOT_NAMED]: "Observation/obs-vitals" });
});

test("Observation/hasMember/reference of a urn:uuid names the one entry held under it", () => {
  const URN = "urn:uuid:5d0f5f0e-2a6c-4c1e-9b1a-000000000001";
  const held = change(withEntry(VITALS, "hasMember", [{ reference: URN }, { reference: "#nobody" }]), `entry[${HEART_RATE}].fullUrl`, URN);
  const vitals = made(VITALS, held);
  assert.deepEqual(vitals.version[MEMBER], [made(HEART_RATE, held).record.id]);
  assert.deepEqual(notesOf(vitals)["/hasMember/1/reference"], { [MEMBER_NOT_NAMED]: "#nobody" });
});

test("Observation/hasMember/reference of '#' and an id names a contained Observation that is a record", () => {
  const contained = { ...resourceAt(HEART_RATE), id: "hr" };
  const panel = { ...resourceAt(VITALS), contained: [contained], hasMember: [{ reference: "#hr" }, { reference: "#missing" }] };
  const result = convert(panel, { facts });
  assert.deepEqual(result.version[MEMBER], [convert(panel, { at: "/contained/0", facts }).record.id]);
  assert.deepEqual(notesOf(result)["/hasMember/1/reference"], { [MEMBER_NOT_NAMED]: "#missing" });
});

test("Observation/hasMember without a reference, or written as no list, names nothing and is not an error", () => {
  const logical = withEntry(VITALS, "hasMember", [{ display: "the heart rate" }, { identifier: { value: "x" } }]);
  assert.equal(made(VITALS, logical).version[MEMBER], undefined);
  const object = withEntry(VITALS, "hasMember", { reference: "Observation/obs-hr" });
  assert.doesNotThrow(() => made(VITALS, object));
});

test("Observation/component of a blood pressure is one node for each component, under the observation's version", () => {
  const pressure = made(PRESSURE);
  assert.equal(pressure.version[COMPONENT].length, 2);
  assert.equal(pressure.version["cascade:testCode"].length, 1);
  assert.equal(pressure.version["cascade:resultValueKind"], undefined);
  assert.equal(pressure.version["cascade:resultInterpretationCode"], undefined);
  assert.deepEqual(notesOf(pressure), {});
});

test("Observation/component/code is each component's testCode and testName", () => {
  const [diastolic, systolic] = componentsOf(made(PRESSURE));
  assert.deepEqual(diastolic["cascade:testCode"], ["http://loinc.org/rdf/8462-4"]);
  assert.deepEqual(diastolic["cascade:testName"], ["Diastolic blood pressure"]);
  assert.deepEqual(systolic["cascade:testCode"], ["http://loinc.org/rdf/8480-6"]);
  assert.deepEqual(systolic["cascade:testName"], ["Systolic blood pressure"]);
});

test("Observation/component/valueQuantity is the component's value, its own quantity node", () => {
  const pressure = made(PRESSURE);
  const [diastolic, systolic] = componentsOf(pressure);
  assert.deepEqual(systolic["cascade:resultValueKind"], ["cascade:QuantityResultValue"]);
  assert.deepEqual(quantityNumbers(quantityOf(pressure, systolic)), [["128^^xsd:decimal"], ["128"], ["mm[Hg]"]]);
  assert.deepEqual(quantityNumbers(quantityOf(pressure, diastolic)), [["82^^xsd:decimal"], ["82"], ["mm[Hg]"]]);
});

test("Observation/component/interpretation is each component's own resultInterpretationCode", () => {
  const [diastolic, systolic] = componentsOf(made(PRESSURE));
  assert.deepEqual(systolic["cascade:resultInterpretationCode"], [`${FLAG}H`]);
  assert.deepEqual(diastolic["cascade:resultInterpretationCode"], [`${FLAG}N`]);
});

test("Observation/component/interpretation under the address FHIR gave before R4 is R4's flag, and one HL7 maps to none is reported", () => {
  const earlier = (code) => ({ ...SYSTOLIC, interpretation: [{ coding: [{ system: "http://hl7.org/fhir/v2/0078", code }] }] });
  assert.deepEqual(componentWith(earlier("HH"))["cascade:resultInterpretationCode"], [`${FLAG}HH`]);
  assert.equal(notesOf(pressureWith(earlier("HH")))["/component/0/interpretation/0/coding/0/code"], undefined);
  assert.equal(componentWith(earlier("TOX"))["cascade:resultInterpretationCode"], undefined);
  assert.deepEqual(notesOf(pressureWith(earlier("TOX")))["/component/0/interpretation/0/coding/0/code"], { [FLAG_NOT_CARRIED]: "TOX" });
});

test("Observation/component/interpretation of HL7 v2's table 0078 under R4's address is v3's flag", () => {
  const flags = { interpretation: [{ coding: [{ system: "http://terminology.hl7.org/CodeSystem/v2-0078", code: "HH" }] }] };
  assert.deepEqual(componentWith(flags)["cascade:resultInterpretationCode"], [`${FLAG}HH`]);
  const reported = notesOf(pressureWith({ ...SYSTOLIC, ...flags }));
  assert.equal(reported["/component/0/interpretation/0/coding/0/code"], undefined);
});

test("Observation/component/interpretation in a system HL7 maps to no v3 flag is no code, and is reported; its words are kept", () => {
  const local = componentWith({ interpretation: [{ coding: [{ system: "http://example.org/flags", code: "H" }] }, { text: "High" }] });
  assert.equal(local["cascade:resultInterpretationCode"], undefined);
  assert.deepEqual(local["cascade:resultInterpretationText"], ["High"]);
  const reported = notesOf(pressureWith({ ...SYSTOLIC, interpretation: [{ coding: [{ system: "http://example.org/flags", code: "H" }] }] }));
  assert.deepEqual(reported["/component/0/interpretation/0/coding/0/code"], { [FLAG_NOT_CARRIED]: "H" });
});

test("Observation/component/referenceRange is a node of the component, not inherited by it, and the observation's is not the component's", () => {
  const pressure = made(PRESSURE);
  assert.equal(pressure.version["cascade:referenceRange"], undefined);
  const [diastolic, systolic] = componentsOf(pressure);
  assert.equal(diastolic["cascade:referenceRange"], undefined);
  const [range] = systolic["cascade:referenceRange"].map((name) => pressure.node(name));
  assert.deepEqual(range["cascade:referenceRangeText"], ["Below 120"]);
  assert.deepEqual(quantityNumbers(pressure.node(range["cascade:referenceRangeHigh"])), [["120^^xsd:decimal"], ["120"], ["mm[Hg]"]]);
});

test("Observation/component/referenceRange refused is reported at the component's range, as the observation's is", () => {
  const range = [{ high: { value: 120, comparator: "<" } }];
  const reported = notesOf(pressureWith({ ...SYSTOLIC, referenceRange: range }));
  assert.deepEqual(reported["/component/0/referenceRange/0/high/comparator"], { "fhirr4:labResultBoundWithComparator": "<" });
});

test("Observation/component/dataAbsentReason says why the component has no value, on a node of the component", () => {
  const pressure = pressureWith({ code: SYSTOLIC.code, dataAbsentReason: { coding: [{ system: DAR, code: "not-performed" }] } });
  const [systolic] = componentsOf(pressure);
  assert.equal(systolic["cascade:resultValueKind"], undefined);
  const why = pressure.node(systolic["cascade:valueAbsentForReason"]);
  assert.deepEqual(why["cascade:absentValueProperty"], ["cascade:resultValueKind"]);
  assert.deepEqual(why["cascade:absentReasonCode"], [`${REASON}data-absent-reason/not-performed`]);
  assert.equal(pressure.version["cascade:valueAbsentForReason"], undefined);
});

test("Observation/component/dataAbsentReason/text is the component's reason in words, and the component is kept for it", () => {
  const pressure = pressureWith({ code: SYSTOLIC.code, dataAbsentReason: { text: "Cuff too small" } });
  const why = pressure.node(componentsOf(pressure)[0]["cascade:valueAbsentForReason"]);
  assert.deepEqual(why["cascade:absentValueProperty"], ["cascade:resultValueKind"]);
  assert.deepEqual(why["cascade:absentReasonText"], ["Cuff too small"]);
  assert.equal(pressure.version["cascade:valueAbsentForReason"], undefined);
});

test("Observation/component/dataAbsentReason in NullFlavor is read; another system's, and any beside a value, is reported at the coding", () => {
  const nullFlavor = pressureWith({ code: SYSTOLIC.code, dataAbsentReason: { coding: [{ system: NULL_FLAVOR, code: "OTH" }] } });
  assert.deepEqual(nullFlavor.node(componentsOf(nullFlavor)[0]["cascade:valueAbsentForReason"])["cascade:absentReasonCode"], [`${REASON}nullflavor/OTH`]);
  const other = pressureWith({ code: SYSTOLIC.code, dataAbsentReason: { coding: [{ system: "http://example.org/reasons", code: "unknown" }] } });
  assert.equal(componentsOf(other)[0]["cascade:valueAbsentForReason"], undefined);
  assert.deepEqual(notesOf(other)["/component/0/dataAbsentReason/coding/0"], { [ABSENT_REASON_NOT_CARRIED]: "unknown" });
  const beside = pressureWith({ ...SYSTOLIC, dataAbsentReason: { coding: [{ system: DAR, code: "unknown" }] } });
  assert.equal(componentsOf(beside)[0]["cascade:valueAbsentForReason"], undefined);
  assert.deepEqual(notesOf(beside)["/component/0/dataAbsentReason/coding/0"], { [ABSENT_REASON_NOT_CARRIED]: "unknown" });
});

test("Observation/component/valueCodeableConcept is a coded value of the component, with its text alone where it has no code", () => {
  const sitting = { coding: [{ system: SNOMED, code: "33586001", display: "Sitting position" }] };
  const coded = componentWith({ valueQuantity: undefined, valueCodeableConcept: sitting });
  assert.deepEqual(coded["cascade:resultValueKind"], ["cascade:CodedResultValue"]);
  assert.deepEqual(coded["cascade:resultValueCode"], ["http://snomed.info/id/33586001"]);
  assert.deepEqual(coded["cascade:resultValueText"], ["Sitting position"]);
  const texted = componentWith({ valueQuantity: undefined, valueCodeableConcept: { text: "Sitting" } });
  assert.deepEqual(texted["cascade:resultValueKind"], ["cascade:CodedResultValue"]);
  assert.deepEqual(texted["cascade:resultValueText"], ["Sitting"]);
  assert.equal(texted["cascade:resultValueCode"], undefined);
});

test("Observation/component/valueCodeableConcept/coding of another system, or a blank code, is reported at the code", () => {
  const other = pressureWith({ code: SYSTOLIC.code, valueCodeableConcept: { coding: [{ system: "http://example.org/p", code: "sit" }, { system: SNOMED, code: " " }] } });
  assert.equal(componentsOf(other)[0]["cascade:resultValueCode"], undefined);
  assert.deepEqual(notesOf(other)["/component/0/valueCodeableConcept/coding/0/code"], { [VALUE_CODE_REFUSED]: "sit" });
  assert.deepEqual(notesOf(other)["/component/0/valueCodeableConcept/coding/1/code"], { [VALUE_CODE_REFUSED]: " " });
});

test("Observation/component/valueString, valueInteger, valueRange and valueRatio are the component's value of their kind", () => {
  assert.deepEqual(componentWith({ valueQuantity: undefined, valueString: "weak" })["cascade:resultValueKind"], ["cascade:TextResultValue"]);
  assert.deepEqual(componentWith({ valueQuantity: undefined, valueInteger: 3 })["cascade:resultValueKind"], ["cascade:QuantityResultValue"]);
  const range = pressureWith({ ...SYSTOLIC, valueQuantity: undefined, valueRange: { low: { value: 1 }, high: { value: 2 } } });
  const [ranged] = componentsOf(range);
  assert.deepEqual(ranged["cascade:resultValueKind"], ["cascade:RangeResultValue"]);
  assert.deepEqual(quantityNumbers(range.node(ranged["cascade:resultValueRangeLow"]))[0], ["1^^xsd:decimal"]);
  const ratio = pressureWith({ ...SYSTOLIC, valueQuantity: undefined, valueRatio: { numerator: { value: 1 }, denominator: { value: 128 } } });
  const [ratioed] = componentsOf(ratio);
  assert.deepEqual(ratioed["cascade:resultValueKind"], ["cascade:RatioResultValue"]);
  assert.deepEqual(ratio.node(ratioed["cascade:resultRatioDenominator"])["cascade:decimalValue"], ["128^^xsd:decimal"]);
});

test("Observation/component/valueQuantity that is no number is text, reported at the number inside the component", () => {
  const huge = pressureWith({ ...SYSTOLIC, valueQuantity: { value: 1e25, unit: "mmHg" } });
  const [systolic] = componentsOf(huge);
  assert.deepEqual(systolic["cascade:resultValueKind"], ["cascade:TextResultValue"]);
  assert.deepEqual(systolic["cascade:resultUnitText"], ["mmHg"]);
  assert.equal(systolic["cascade:resultQuantity"], undefined);
  assert.deepEqual(notesOf(huge)["/component/0/valueQuantity/value"], { [NUMBER_REFUSED]: "1e+25" });
});

test("Observation/component/valueQuantity of a unit outside UCUM keeps the unit as text, and reports the code at the component", () => {
  const unit = pressureWith({ ...SYSTOLIC, valueQuantity: { value: 5, unit: "tabs", system: "http://example.org/units", code: "tab" } });
  assert.equal(quantityOf(unit, componentsOf(unit)[0])["cascade:ucumUnit"], undefined);
  assert.deepEqual(notesOf(unit)["/component/0/valueQuantity/code"], { "fhirr4:labResultUnitCodeOutsideUcum": "tab" });
});

test("Observation/component/code/coding of another system is testCodeInOtherSystem; one with no system or a blank code is reported at the coding", () => {
  const other = componentsOf(pressureWith({ code: { coding: [{ system: LOINC, code: "8480-6" }, { system: "http://acme.example/codes", code: "SYS" }] } }));
  assert.deepEqual(other[0]["cascade:testCodeInOtherSystem"], ["SYS^^http://acme.example/codes"]);
  const blank = pressureWith({ code: { coding: [{ system: LOINC, code: "8480-6" }, { code: "SYS" }, { system: LOINC, code: "  " }] } });
  assert.deepEqual(notesOf(blank)["/component/0/code/coding/1/code"], { [CODING_NOT_CARRIED]: "SYS" });
  assert.equal(notesOf(blank)["/component/0/code/coding/2/code"][CODING_NOT_CARRIED], "  ");
  assert.equal(componentsOf(blank)[0]["cascade:testCode"].length, 1);
});

test("Observation/component/code/coding of a data-absent-reason system is read as a code of its system, as the observation's is", () => {
  const observation = made(HEART_RATE, withEntry(HEART_RATE, "code.coding", [{ system: DAR, code: "unknown" }]));
  const component = componentsOf(pressureWith({ ...SYSTOLIC, code: { coding: [{ system: DAR, code: "unknown" }] } }))[0];
  assert.deepEqual(component["cascade:testCodeInOtherSystem"], observation.version["cascade:testCodeInOtherSystem"]);
});

test("Observation/component/code/text is the component's testName, before any display", () => {
  assert.deepEqual(componentsOf(pressureWith({ ...SYSTOLIC, code: { text: "Systolic", coding: SYSTOLIC.code.coding } }))[0]["cascade:testName"], ["Systolic"]);
});

test("Observation/component of two components that say the same in every value is one node, and nothing is reported", () => {
  const twice = pressureWith(SYSTOLIC, { ...SYSTOLIC });
  assert.equal(twice.version[COMPONENT].length, 1);
  assert.deepEqual(notesOf(twice), {});
  const differing = pressureWith(SYSTOLIC, { ...SYSTOLIC, valueQuantity: { value: 121 } });
  assert.equal(differing.version[COMPONENT].length, 2);
});

test("Observation/component is named by its content, whatever its place: the same two components in the other order are the same nodes", () => {
  const forward = pressureWith(SYSTOLIC, DIASTOLIC).version[COMPONENT];
  const backward = pressureWith(DIASTOLIC, SYSTOLIC).version[COMPONENT];
  assert.deepEqual(forward, backward);
});

test("Observation/component that holds nothing carried is no node, and a component that is not an object is none", () => {
  assert.equal(pressureWith({}, "x", 4).version[COMPONENT], undefined);
});

test("Observation/component written as no list is reported at the component, and nothing of it is carried", () => {
  const object = made(PRESSURE, withEntry(PRESSURE, "component", SYSTOLIC));
  assert.equal(object.version[COMPONENT], undefined);
  assert.deepEqual(notesOf(object)["/component"], { [COMPONENT_NOT_A_LIST]: undefined });
  assert.deepEqual(notesOf(made(PRESSURE, withEntry(PRESSURE, "component", "systolic")))["/component"], { [COMPONENT_NOT_A_LIST]: undefined });
});

test("Observation/component of a lab result is a component node, and no component data is reported", () => {
  const a1c = made(A1C);
  const [fasting] = componentsOf(a1c);
  assert.equal(a1c.version[COMPONENT].length, 1);
  assert.deepEqual(fasting["cascade:testName"], ["Fasting"]);
  assert.deepEqual(quantityNumbers(quantityOf(a1c, fasting)), [["8^^xsd:decimal"], ["8"], ["h"]]);
  assert.deepEqual(notesOf(a1c), {});
});

test("Observation/component/extension is no component's data: it is not carried, and no node is made for it", () => {
  const extended = pressureWith({ ...SYSTOLIC, extension: [{ url: "http://example.org/x", valueBoolean: true }] });
  assert.equal(extended.version[COMPONENT].length, 1);
});

test("DiagnosticReport/result/reference to a vital sign or a panel names its record, as to any record", () => {
  const report = { resourceType: "DiagnosticReport", id: "r1", status: "final", code: { text: "Visit" }, result: [{ reference: "Observation/obs-hr" }, { reference: "Observation/obs-panel" }] };
  const document = { ...bundle, entry: [...bundle.entry, { fullUrl: `${SERVER}/DiagnosticReport/r1`, resource: report }] };
  const named = convert(document, { at: place(bundle.entry.length), facts });
  assert.deepEqual(named.version[MEMBER], [recordOf(HEART_RATE), recordOf(PANEL)].sort());
});

test("Observation/interpretation in a system HL7 maps to no v3 flag reports a vital sign's code at the code, as a lab result's", () => {
  const local = withEntry(HEART_RATE, "interpretation[0].coding[0].system", "http://example.org/flags");
  assert.deepEqual(notesOf(made(HEART_RATE, local))["/interpretation/0/coding/0/code"], { [FLAG_NOT_CARRIED]: "N" });
});
