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
const IDENTIFIER_NOT_CARRIED = "fhirr4:identifierCarriedForLabResultsAndOrganizationsOnly";
const ABSENT_REASON_URL = "http://hl7.org/fhir/StructureDefinition/data-absent-reason";
const OTHER = "http://example.org/other-system";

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

test("A variant's effective time is reported, not carried; so is its issued time", () => {
  const timed = variantWith("effectiveDateTime", "2026-05-01T08:00:00Z");
  assert.deepEqual(timed.notes["/effectiveDateTime"], { "fhirr4:variantTimeNotCarried": "2026-05-01T08:00:00Z" });
  const issued = variantWith("issued", "2026-05-02T09:00:00Z");
  assert.deepEqual(issued.notes["/issued"], { "fhirr4:issuedNotCarried": "2026-05-02T09:00:00Z" });
});

test("A variant's effectiveInstant is reported, not carried", () => {
  const instant = variantWith("effectiveInstant", "2026-09-29T07:30:00Z");
  assert.deepEqual(instant.notes["/effectiveInstant"], { "fhirr4:variantTimeNotCarried": "2026-09-29T07:30:00Z" });
});

test("A variant's effectivePeriod start is reported, not carried", () => {
  const started = variantWith("effectivePeriod", { start: "2026-09-29T07:30:00Z" });
  assert.deepEqual(started.notes["/effectivePeriod/start"], { "fhirr4:variantTimeNotCarried": "2026-09-29T07:30:00Z" });
});

test("A variant's effectivePeriod end alone is not carried, and nothing is reported", () => {
  const ended = variantWith("effectivePeriod", { end: "2026-09-30T07:30:00Z" });
  assert.deepEqual(ended.version, variant.version);
  assert.equal(ended.notes["/effectivePeriod/end"], undefined);
});

test("A variant's effective time that is absent for a reason is reported at the extension, holding the reason", () => {
  const unknown = variantWith("_effectiveDateTime", { extension: [{ url: ABSENT_REASON_URL, valueCode: "unknown" }] });
  assert.deepEqual(unknown.notes["/_effectiveDateTime"], { "fhirr4:variantTimeNotCarried": "unknown" });
});

test("A variant's identifier is not carried, and is reported at the identifier", () => {
  const identifier = [{ system: "urn:oid:1.2.3.4", value: "ID-77" }];
  const identified = variantWith("identifier", identifier);
  assert.deepEqual(identified.notes["/identifier/0"], { [IDENTIFIER_NOT_CARRIED]: "ID-77" });
});

test("A diagnostic implication's identifier is not carried, and is reported at the identifier", () => {
  const identifier = [{ system: "urn:oid:1.2.3.4", value: "ID-77" }];
  const identified = implicationWith("identifier", identifier);
  assert.deepEqual(identified.notes["/identifier/0"], { [IDENTIFIER_NOT_CARRIED]: "ID-77" });
});

test("A variant's performer that is no Organization is reported, not carried", () => {
  const practitioner = variantWith("performer", [{ reference: "Practitioner/p1" }]);
  const note = practitioner.notes["/performer/0"];
  assert.deepEqual(note, { "fhirr4:performerCarriedOnlyAsOneOrganizationRecord": "Practitioner/p1" });
});

test("A variant's interpretation flag is reported, not carried", () => {
  const flag = { system: "http://terminology.hl7.org/CodeSystem/v3-ObservationInterpretation", code: "A" };
  const flagged = variantWith("interpretation", [{ coding: [flag] }]);
  assert.deepEqual(flagged.notes["/interpretation/0"], { "fhirr4:labResultInterpretationNotCarried": "A" });
});

test("A variant's dataAbsentReason is reported, not carried", () => {
  const unknown = { coding: [{ system: "http://terminology.hl7.org/CodeSystem/data-absent-reason", code: "unknown" }] };
  const absent = variantWith("dataAbsentReason", unknown);
  assert.deepEqual(absent.notes["/dataAbsentReason"], { "fhirr4:absentReasonNotCarried": "unknown" });
});

test("A variant's derivedFrom is reported, not carried", () => {
  const derived = variantWith("derivedFrom", [{ reference: "Observation/run-1" }]);
  assert.deepEqual(derived.notes["/derivedFrom/0"], { "fhirr4:variantDerivedFromNotCarried": "Observation/run-1" });
});

// What each component is read by, and what is reported of a component or a coding no mapping reads.

const coded = (system, code, display) => ({ coding: [{ system, code, display }] });
const allelicState = { code: coded(LOINC, "53034-5"), valueCodeableConcept: coded(LOINC, "LA6706-1", "Heterozygous") };

test("A variant's component no mapping reads is reported at its code, and at its answer's code and display", () => {
  const notes = variantWith("component[3]", allelicState).notes;
  assert.deepEqual(notes["/component/3/code/coding/0/code"], { [NOT_CARRIED]: "53034-5" });
  assert.deepEqual(notes["/component/3/valueCodeableConcept/coding/0/code"], { [NOT_CARRIED]: "LA6706-1" });
  assert.deepEqual(notes["/component/3/valueCodeableConcept/coding/0/display"], { [NOT_CARRIED]: "Heterozygous" });
});

test("A variant's component of a system no mapping knows is reported like any other it does not read", () => {
  const zed = { code: coded(OTHER, "zz-1"), valueCodeableConcept: coded(OTHER, "zz-answer") };
  const notes = variantWith("component[3]", zed).notes;
  assert.deepEqual(notes["/component/3/code/coding/0/code"], { [NOT_CARRIED]: "zz-1" });
});

test("A variant's component only a diagnostic implication reads is reported", () => {
  const classified = { code: coded(LOINC, "53037-8"), valueCodeableConcept: coded(LOINC, "LA6668-3") };
  const notes = variantWith("component[3]", classified).notes;
  assert.deepEqual(notes["/component/3/code/coding/0/code"], { [NOT_CARRIED]: "53037-8" });
});

test("A diagnostic implication's component only a variant reads is reported", () => {
  const answer = coded("http://varnomen.hgvs.org", "NM_1.1:c.1del");
  const hgvs = { code: coded(LOINC, "48004-6"), valueCodeableConcept: answer };
  const notes = implicationWith("component[1]", hgvs).notes;
  assert.deepEqual(notes["/component/1/code/coding/0/code"], { [NOT_CARRIED]: "48004-6" });
});

test("A variant's component code in another system, beside the LOINC code it is read by, is reported", () => {
  const beside = variantWith("component[0].code.coding[1]", { system: OTHER, code: "dna-change" });
  assert.deepEqual(beside.notes["/component/0/code/coding/1/code"], { [NOT_CARRIED]: "dna-change" });
  const dna = "cascade:hgvsCodingDnaExpression";
  assert.deepEqual(beside.version[dna], variant.version[dna]);
});

test("A variant's answer in another system, beside the one it is read by, is reported at its code and display", () => {
  const registry = { system: OTHER, code: "REG-7", display: "Registry seven" };
  const beside = variantWith("component[1].valueCodeableConcept.coding[1]", registry);
  const place = "/component/1/valueCodeableConcept/coding/1";
  assert.deepEqual(beside.notes[`${place}/display`], { [NOT_CARRIED]: "Registry seven" });
  assert.deepEqual(beside.notes[`${place}/code`], { "fhirr4:variantDiscreteVariantCode": "REG-7" });
});

test("A diagnostic implication's classification in another system, beside LOINC's, is reported", () => {
  const snomed = { system: "http://snomed.info/sct", code: "30807003", display: "Pathogenic" };
  const beside = implicationWith("component[0].valueCodeableConcept.coding[1]", snomed);
  assert.deepEqual(beside.notes["/component/0/valueCodeableConcept/coding/1/code"], { [NOT_CARRIED]: "30807003" });
});

test("A variant's HGVS with no reference sequence is not carried, and is reported", () => {
  const bare = variantWith("component[0].valueCodeableConcept.coding[0].code", "c.2042C>T");
  assert.equal(bare.version["cascade:hgvsCodingDnaExpression"], undefined);
  assert.deepEqual(bare.notes[`${COMPONENT_0}/code`], { "fhirr4:variantHgvsNoReferenceSequence": "c.2042C>T" });
});

test("A variant's HGVS whose reference sequence has no version is not carried, and is reported", () => {
  const unversioned = variantWith("component[0].valueCodeableConcept.coding[0].code", "NM_000249:c.2042C>T");
  assert.equal(unversioned.version["cascade:hgvsCodingDnaExpression"], undefined);
  const note = unversioned.notes[`${COMPONENT_0}/code`];
  assert.deepEqual(note, { "fhirr4:variantHgvsNoReferenceSequence": "NM_000249:c.2042C>T" });
});

test("A variant that states two ClinVar IDs carries none, and reports both", () => {
  const clinvar = coded("http://www.ncbi.nlm.nih.gov/clinvar", "90012");
  const second = { code: variantSource.component[1].code, valueCodeableConcept: clinvar };
  const twice = variantWith("component[3]", second);
  assert.equal(twice.version["cascade:clinvarVariationId"], undefined);
  const note = twice.notes["/component/3/valueCodeableConcept/coding/0/code"];
  assert.deepEqual(note, { "fhirr4:variantClinvarRepeated": "90012" });
});

test("A variant's gene whose display is only white space has no symbol, and is reported", () => {
  const blank = variantWith("component[2].valueCodeableConcept.coding[0].display", "   ");
  assert.equal(blank.version["cascade:geneSymbol"], undefined);
  const note = blank.notes["/component/2/valueCodeableConcept/coding/0"];
  assert.deepEqual(note, { "fhirr4:variantGeneWithoutSymbol": "   " });
});

