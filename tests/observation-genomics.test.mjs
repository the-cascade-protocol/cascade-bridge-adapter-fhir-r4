// How each field of a FHIR Observation that is a genetic variant or a diagnostic implication of the Genomics
// Reporting IG is mapped: a test for each line of vocab/fhir-carried.txt they read, its name starting with that
// line. A lab result's fields are in observation.test.mjs. `variant` and `implication` are each converted once.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { change, convert, reportedWithoutRecord } from "../../cascade-bridge-rs/hosts/node/small-tests.mjs";

const variantSource = JSON.parse(readFileSync(new URL("./observation-variant.json", import.meta.url), "utf8"));
const implicationSource = JSON.parse(
  readFileSync(new URL("./observation-diagnostic-implication.json", import.meta.url), "utf8"),
);
const facts = "fixtures/facts/meridian.ttl";
const variant = convert(variantSource, { facts });
const implication = convert(implicationSource, { facts });
const LOINC = "http://loinc.org";
const NOT_CARRIED = "fhirr4:observationComponentDataNotCarried";
const DATE = "cascade:variantInterpretationDate";
const LINK = "fhirr4:interpretationVariantLink";
const CLASSIFICATION = "fhirr4:interpretationClassification";
const COMPONENT_0 = "/component/0/valueCodeableConcept/coding/0";

const variantWith = (path, value) => convert(change(variantSource, path, value), { facts });
const implicationWith = (path, value) => convert(change(implicationSource, path, value), { facts });

test("Observation/id is the sourceRecordId of a variant and of a diagnostic implication", () => {
  assert.deepEqual(variant.record["cascade:sourceRecordId"], [variantSource.id]);
  assert.deepEqual(implication.record["cascade:sourceRecordId"], [implicationSource.id]);
});

test("Observation/status is workflowStatus of a variant and of a diagnostic implication", () => {
  assert.deepEqual(variantWith("status", "amended").version["cascade:workflowStatus"], ["amended"]);
  assert.deepEqual(implicationWith("status", "amended").version["cascade:workflowStatus"], ["amended"]);
});

test("Observation/component/code/coding/system: a component is read only by its LOINC code", () => {
  const other = variantWith("component[0].code.coding[0].system", "http://example.org/codes");
  assert.equal(other.version["cascade:hgvsCodingDnaExpression"], undefined);
  assert.deepEqual(other.version["cascade:geneSymbol"], ["BRCA2"]);
});

test("Observation/component/code/coding/code: 48004-6 is the HGVS, 81252-9 the ClinVar ID, 48018-6 the gene", () => {
  assert.deepEqual(variant.version["cascade:hgvsCodingDnaExpression"], ["NM_000059.3:c.5946del"]);
  assert.deepEqual(variant.version["cascade:clinvarVariationId"], ["90011"]);
  assert.deepEqual(variant.version["cascade:geneSymbol"], ["BRCA2"]);
});

test("Observation/component/code/coding/code 53037-8 is the diagnostic implication's classification", () => {
  assert.deepEqual(implication.version["cascade:acmgClassification"], ["cascade:Pathogenic"]);
  const other = implicationWith("component[0].code.coding[0].code", "99999-9");
  assert.equal(other.version["cascade:acmgClassification"], undefined);
  assert.deepEqual(other.notes["/component/0/code/coding/0/code"], { [NOT_CARRIED]: "99999-9" });
});

test("Observation/component/valueCodeableConcept/coding/system: HGVS's for the HGVS, ClinVar's for its ID", () => {
  const hgvs = variantWith("component[0].valueCodeableConcept.coding[0].system", "http://example.org/hgvs");
  assert.equal(hgvs.version["cascade:hgvsCodingDnaExpression"], undefined);
  assert.deepEqual(hgvs.notes[`${COMPONENT_0}/code`], { [NOT_CARRIED]: "NM_000059.3:c.5946del" });
  const clinvar = variantWith("component[1].valueCodeableConcept.coding[0].system", "http://example.org/clinvar");
  assert.equal(clinvar.version["cascade:clinvarVariationId"], undefined);
});

test("Observation/component/valueCodeableConcept/coding/system: the gene is read in either HGNC system", () => {
  const older = variantWith("component[2].valueCodeableConcept.coding[0].system", "http://www.genenames.org");
  assert.deepEqual(older.version["cascade:geneSymbol"], ["BRCA2"]);
  const other = variantWith("component[2].valueCodeableConcept.coding[0].system", "http://example.org/genes");
  assert.equal(other.version["cascade:geneSymbol"], undefined);
});

test("Observation/component/valueCodeableConcept/coding/system: a classification is read only in LOINC", () => {
  const snomed = implicationWith("component[0].valueCodeableConcept.coding[0].system", "http://snomed.info/sct");
  assert.equal(snomed.version["cascade:acmgClassification"], undefined);
  assert.deepEqual(snomed.notes["/component/0/valueCodeableConcept"], { [CLASSIFICATION]: "LA6668-3" });
});

test("Observation/component/valueCodeableConcept/coding/code is the HGVS, without its gene and protein change", () => {
  const long = " NM_000059.3(BRCA2):c.5946del (p.Ser1982fs) ";
  const written = variantWith("component[0].valueCodeableConcept.coding[0].code", long);
  assert.deepEqual(written.version["cascade:hgvsCodingDnaExpression"], ["NM_000059.3:c.5946del"]);
  const place = "/component/0/valueCodeableConcept/coding/0/code";
  assert.deepEqual(written.notes[place], { "fhirr4:variantHgvsGeneOrProtein": long });
});

test("Observation/component/valueCodeableConcept/coding/code that is no c. HGVS is not carried, reported", () => {
  const genomic = variantWith("component[0].valueCodeableConcept.coding[0].code", "NM_000059.3:g.5946del");
  assert.equal(genomic.version["cascade:hgvsCodingDnaExpression"], undefined);
  const place = "/component/0/valueCodeableConcept/coding/0/code";
  assert.deepEqual(genomic.notes[place], { "fhirr4:variantHgvsNotCoding": "NM_000059.3:g.5946del" });
});

test("Observation/component/valueCodeableConcept/coding/code is the ClinVar ID: the digits of a VCV code", () => {
  const bare = variantWith("component[1].valueCodeableConcept.coding[0].code", "90011");
  assert.deepEqual(bare.version["cascade:clinvarVariationId"], ["90011"]);
  const versioned = variantWith("component[1].valueCodeableConcept.coding[0].code", "VCV000090011.5");
  assert.deepEqual(versioned.version["cascade:clinvarVariationId"], ["90011"]);
});

test("Observation/component/valueCodeableConcept/coding/code that is a ClinVar RCV is not carried, reported", () => {
  const rcv = variantWith("component[1].valueCodeableConcept.coding[0].code", "RCV000000001");
  assert.equal(rcv.version["cascade:clinvarVariationId"], undefined);
  const place = "/component/1/valueCodeableConcept/coding/0/code";
  assert.deepEqual(rcv.notes[place], { "fhirr4:variantClinvarNotVariation": "RCV000000001" });
});

test("Observation/component/valueCodeableConcept/coding/code of a classification is its answer in ACMG's terms", () => {
  const benign = implicationWith("component[0].valueCodeableConcept.coding[0].code", "LA6675-8");
  assert.deepEqual(benign.version["cascade:acmgClassification"], ["cascade:Benign"]);
  const unknown = implicationWith("component[0].valueCodeableConcept.coding[0].code", "LA00000-0");
  assert.equal(unknown.version["cascade:acmgClassification"], undefined);
  assert.deepEqual(unknown.notes["/component/0/valueCodeableConcept"], { [CLASSIFICATION]: "LA00000-0" });
});

test("Observation/component/valueCodeableConcept/coding/display is the geneSymbol, else the gene is reported", () => {
  assert.deepEqual(variant.version["cascade:geneSymbol"], ["BRCA2"]);
  const undisplayed = variantWith("component[2].valueCodeableConcept.coding[0].display", undefined);
  const withoutSymbol = { "fhirr4:variantGeneWithoutSymbol": "HGNC:1101" };
  assert.equal(undisplayed.version["cascade:geneSymbol"], undefined);
  assert.deepEqual(undisplayed.notes["/component/2/valueCodeableConcept/coding/0"], withoutSymbol);
});

test("Observation/derivedFrom/reference: the variant it names is the record the interpretation is about", () => {
  assert.deepEqual(implication.version["cascade:subjectVariant"], [variant.record.id]);
  const absolute = `https://fhir.meridian.example/api/FHIR/R4/Observation/${variantSource.id}`;
  const byUrl = implicationWith("derivedFrom[0].reference", absolute);
  assert.deepEqual(byUrl.version["cascade:subjectVariant"], [variant.record.id]);
});

test("Observation/derivedFrom/reference to anything but an Observation is no variant, and is reported", () => {
  const document = implicationWith("derivedFrom[0].reference", "DocumentReference/d1");
  assert.equal(document.version["cascade:subjectVariant"], undefined);
  assert.deepEqual(document.notes["/derivedFrom/0/reference"], { [LINK]: "DocumentReference/d1" });
});

test("Observation/derivedFrom/reference: none, or two, name no variant, and are reported", () => {
  const none = implicationWith("derivedFrom", undefined);
  assert.equal(none.version["cascade:subjectVariant"], undefined);
  assert.deepEqual(none.notes["/code/coding/0/code"], { [LINK]: "diagnostic-implication" });
  const two = implicationWith("derivedFrom[1]", { reference: "Observation/var-other" });
  assert.equal(two.version["cascade:subjectVariant"], undefined);
  assert.deepEqual(two.notes["/derivedFrom/1/reference"], { [LINK]: "Observation/var-other" });
});

test("Observation/issued is the variantInterpretationDate, typed by how precisely it was written", () => {
  assert.deepEqual(implication.version[DATE], ["2026-05-03^^xsd:date"]);
  assert.deepEqual(implicationWith("issued", "2026-05").version[DATE], ["2026-05^^xsd:gYearMonth"]);
});

test("Observation/effectiveDateTime is the variantInterpretationDate where there is no issued", () => {
  const unissued = change(implicationSource, "issued", undefined);
  assert.deepEqual(convert(unissued).version[DATE], ["2026-05-02^^xsd:date"]);
  assert.deepEqual(convert(change(unissued, "effectiveDateTime", "2026")).version[DATE], ["2026^^xsd:gYear"]);
});

test("Observation/effectivePeriod/start is the variantInterpretationDate where nothing else says it", () => {
  const unissued = change(change(implicationSource, "issued", undefined), "effectiveDateTime", undefined);
  const spanned = convert(change(unissued, "effectivePeriod", { start: "2026-05-01" }));
  assert.deepEqual(spanned.version[DATE], ["2026-05-01^^xsd:date"]);
  assert.equal(convert(unissued).version[DATE], undefined);
});

test("Observation/performer/reference: the Organization a Bundle holds that it names is the lab", () => {
  const lab = { resourceType: "Organization", id: "org-lab-1", name: "Meridian Lab" };
  const entries = [{ resource: lab }, { resource: implicationSource }];
  const bundle = { resourceType: "Bundle", type: "collection", entry: entries };
  const attributed = convert(bundle, { at: "/entry/1", facts });
  assert.deepEqual(attributed.version["prov:wasAttributedTo"], [convert(lab, { facts }).record.id]);
  assert.equal(implication.version["prov:wasAttributedTo"], undefined);
});

// Beyond the list: which Observation is a variant, and what two states of one say.

test("A variant's record is a GeneticVariantFinding, a diagnostic implication's a VariantInterpretation", () => {
  assert.deepEqual(variant.record["rdf:type"], ["cascade:GeneticVariantFinding"]);
  assert.deepEqual(implication.record["rdf:type"], ["cascade:VariantInterpretation"]);
});

test("An Observation coded 69548-6 whose value is not Present is no variant and no lab result", () => {
  const absent = change(variantSource, "valueCodeableConcept.coding[0].code", "LA9634-2");
  assert.throws(() => convert(absent, { facts }), /made no record/);
  assert.throws(() => reportedWithoutRecord(change(absent, "valueCodeableConcept", undefined)), /made a record/);
});

test("A variant that states two different HGVS expressions carries none, and reports both", () => {
  const other = { ...variantSource.component[0] };
  other.valueCodeableConcept = { coding: [{ system: "http://varnomen.hgvs.org", code: "NM_000059.3:c.1del" }] };
  const twice = variantWith("component[3]", other);
  const repeated = "fhirr4:variantHgvsRepeated";
  assert.equal(twice.version["cascade:hgvsCodingDnaExpression"], undefined);
  assert.deepEqual(twice.notes[`${COMPONENT_0}/code`], { [repeated]: "NM_000059.3:c.5946del" });
  const second = twice.notes["/component/3/valueCodeableConcept/coding/0/code"];
  assert.deepEqual(second, { [repeated]: "NM_000059.3:c.1del" });
});

test("A variant that states the same HGVS expression twice carries it", () => {
  const same = variantWith("component[3]", variantSource.component[0]);
  assert.deepEqual(same.version["cascade:hgvsCodingDnaExpression"], ["NM_000059.3:c.5946del"]);
});

test("A variant that states two different genes carries none, and reports both", () => {
  const brca1 = { system: "http://www.genenames.org/geneId", code: "HGNC:1100", display: "BRCA1" };
  const other = { code: variantSource.component[2].code, valueCodeableConcept: { coding: [brca1] } };
  const twice = variantWith("component[3]", other);
  assert.equal(twice.version["cascade:geneSymbol"], undefined);
  const repeated = "fhirr4:variantGeneRepeated";
  assert.deepEqual(twice.notes["/component/2/valueCodeableConcept/coding/0/display"], { [repeated]: "BRCA2" });
  assert.deepEqual(twice.notes["/component/3/valueCodeableConcept/coding/0/display"], { [repeated]: "BRCA1" });
});

test("A variant's effective time is reported, not carried; so are its issued time and the end of its period", () => {
  const timed = variantWith("effectiveDateTime", "2026-05-01T08:00:00Z");
  assert.deepEqual(timed.notes["/effectiveDateTime"], { "fhirr4:variantTimeNotCarried": "2026-05-01T08:00:00Z" });
  const issued = variantWith("issued", "2026-05-02T09:00:00Z");
  assert.deepEqual(issued.notes["/issued"], { "fhirr4:issuedNotCarried": "2026-05-02T09:00:00Z" });
  const period = variantWith("effectivePeriod", { start: "2026-05-01", end: "2026-05-02" });
  assert.deepEqual(period.notes["/effectivePeriod/end"], { "fhirr4:effectivePeriodEndNotCarried": "2026-05-02" });
});
