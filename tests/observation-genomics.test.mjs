// How each field of a FHIR Observation that is a genetic variant or a diagnostic implication of the Genomics
// Reporting IG is carried: a test for each field they read, its name starting with the
// field. A lab result's fields are in observation.test.mjs. `variant` and `implication` are each converted once.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { change, convert, reportedWithoutRecord } from "./small-tests.mjs";

const variantSource = JSON.parse(readFileSync(new URL("./observation-variant.json", import.meta.url), "utf8"));
const implicationSource = JSON.parse(
  readFileSync(new URL("./observation-diagnostic-implication.json", import.meta.url), "utf8"),
);
const facts = "fixtures/facts/meridian.ttl";
const variant = convert(variantSource, { facts });
const implication = convert(implicationSource, { facts });
const LOINC = "http://loinc.org";
const SERVER = "https://fhir.meridian.example/api/FHIR/R4";
const NOT_CARRIED = "fhirr4:observationComponentDataNotCarried";
const DATE = "cascade:variantInterpretationDate";
const LINK = "fhirr4:interpretationVariantLink";
const ONLY_ONE_ORGANIZATION = "fhirr4:performerCarriedOnlyAsOneOrganizationRecord";
const CLASSIFICATION = "fhirr4:interpretationClassification";
const COMPONENT_0 = "/component/0/valueCodeableConcept/coding/0";
const IDENTIFIER_NOT_CARRIED = "fhirr4:businessIdentifierNotCarried";
const ABSENT_REASON_URL = "http://hl7.org/fhir/StructureDefinition/data-absent-reason";
const OTHER = "http://example.org/other-system";
const HGVS = "http://varnomen.hgvs.org";
const DNA = "cascade:hgvsCodingDnaExpression";
const NO_REFERENCE = "fhirr4:variantHgvsNoReferenceSequence";
const GENE_WITHOUT_SYMBOL = "fhirr4:variantGeneWithoutSymbol";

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

// A Bundle of entries each held under a urn:uuid, and a read of the record at one of them. `heldWith` is the variant
// and an implication of it whose derivedFrom is `reference`; `performedBy` the implication, then Lab A and Lab B.
const URN = (n) => `urn:uuid:8a1c3e5f-2b4d-4f60-9a7b-1c2d3e4f5a0${n}`;
const SUBJECT_VARIANT = "cascade:subjectVariant";
const ATTRIBUTED = "prov:wasAttributedTo";
const AT_DERIVED = "/resource/derivedFrom/0/reference";
const VARIANT_ID = `Observation/${variantSource.id}`;
const lab = { resourceType: "Observation", id: "lab-1", status: "final", code: { coding: [{ system: LOINC, code: "2345-7" }] } };
const bundleOf = (...entries) => ({ resourceType: "Bundle", type: "collection", entry: entries });
const entryAt = (bundle, n) => convert(bundle, { at: `/entry/${n}`, facts });
const held = (urn, resource) => ({ fullUrl: urn, resource });
const heldWith = (reference, ...others) => {
  const derived = change(implicationSource, "derivedFrom[0].reference", reference);
  return bundleOf(held(URN(1), variantSource), held(URN(2), derived), ...others);
};
const organization = (n, name) => {
  const identifier = [{ system: "urn:oid:2.16.840.1.113883.19.5", value: name }];
  return held(URN(n), { resourceType: "Organization", name, identifier });
};
const performedBy = (...urns) => {
  const performed = change(implicationSource, "performer", urns.map((reference) => ({ reference })));
  return bundleOf(held(URN(2), performed), organization(5, "Lab A"), organization(6, "Lab B"));
};

test("Observation/derivedFrom/reference to the urn:uuid of a variant's entry names that variant", () => {
  const bundle = heldWith(URN(1));
  assert.deepEqual(entryAt(bundle, 1).version[SUBJECT_VARIANT], [entryAt(bundle, 0).record.id]);
});

test("Observation/derivedFrom/reference to Observation/<id> of a variant held under a urn:uuid links nothing, and is reported", () => {
  const unlinked = entryAt(heldWith(VARIANT_ID), 1);
  assert.equal(unlinked.version[SUBJECT_VARIANT], undefined);
  assert.deepEqual(unlinked.notes[AT_DERIVED], { [LINK]: VARIANT_ID });
});

test("Observation/derivedFrom/reference to Observation/<id> from an entry on the server links no variant", () => {
  const onServer = change(heldWith(VARIANT_ID), "entry[1].fullUrl", `${SERVER}/Observation/${implicationSource.id}`);
  assert.equal(entryAt(onServer, 1).version[SUBJECT_VARIANT], undefined);
});

test("Observation/derivedFrom/reference to a urn:uuid that no entry holds links nothing, and is reported", () => {
  const unheld = entryAt(heldWith(URN(9)), 1);
  assert.equal(unheld.version[SUBJECT_VARIANT], undefined);
  assert.deepEqual(unheld.notes[AT_DERIVED], { [LINK]: URN(9) });
});

test("Observation/derivedFrom/reference to an Observation that is no variant links nothing, and is reported", () => {
  const toLab = entryAt(heldWith(URN(3), held(URN(3), lab)), 1);
  assert.equal(toLab.version[SUBJECT_VARIANT], undefined);
  assert.deepEqual(toLab.notes[AT_DERIVED], { [LINK]: URN(3) });
});

test("Observation/derivedFrom/reference to a variant beside items it does not read names the variant; they are reported", () => {
  const unread = [{ reference: "MolecularSequence/seq-1" }, { reference: "#seq" }, { identifier: { value: "s-1" } }];
  const beside = convert(change(implicationSource, "derivedFrom", [...implicationSource.derivedFrom, ...unread]), { facts });
  assert.deepEqual(beside.version, implication.version);
  const reported = (value) => ({ "fhirr4:derivedFromNotCarried": value });
  assert.deepEqual(beside.notes["/derivedFrom/1/reference"], reported("MolecularSequence/seq-1"));
  assert.deepEqual(beside.notes["/derivedFrom/2/reference"], reported("#seq"));
  assert.deepEqual(beside.notes["/derivedFrom/3"], reported("s-1"));
  assert.equal(beside.notes["/derivedFrom/0/reference"], undefined);
});

test("Observation/derivedFrom with an identifier and no reference names no variant, and is reported", () => {
  const unnamed = implicationWith("derivedFrom[0]", { identifier: { system: "urn:lab", value: "v-1" } });
  assert.equal(unnamed.version[SUBJECT_VARIANT], undefined);
  assert.deepEqual(unnamed.notes["/derivedFrom/0"], { "fhirr4:derivedFromNotCarried": "v-1" });
  assert.equal(unnamed.notes["/code/coding/0/code"], undefined);
});

test("Observation/performer/reference to the urn:uuid of an Organization's entry is the lab", () => {
  const bundle = performedBy(URN(5));
  assert.deepEqual(entryAt(bundle, 0).version[ATTRIBUTED], [entryAt(bundle, 1).record.id]);
});

const composition = { resourceType: "Composition", custodian: { reference: URN(5) }, author: [{ reference: URN(5) }] };
const document = { ...performedBy(URN(5)), type: "document", entry: [...performedBy(URN(5)).entry, { resource: composition }] };

test("Observation/performer/reference to an Organization the document names as custodian is its one record", () => {
  assert.deepEqual(entryAt(document, 0).version[ATTRIBUTED], [entryAt(document, 1).record.id]);
});

test("Observation/performer/reference to a urn:uuid no entry holds, or a Practitioner, is passed over beside one that is held, and reported", () => {
  const bundle = performedBy(URN(9), URN(5), "Practitioner/p1");
  const attributed = entryAt(bundle, 0);
  assert.deepEqual(attributed.version[ATTRIBUTED], [entryAt(bundle, 1).record.id]);
  assert.deepEqual(attributed.notes["/resource/performer/0/reference"], { [ONLY_ONE_ORGANIZATION]: URN(9) });
  assert.equal(attributed.notes["/resource/performer/1/reference"], undefined);
  assert.deepEqual(attributed.notes["/resource/performer/2/reference"], { [ONLY_ONE_ORGANIZATION]: "Practitioner/p1" });
});

test("Observation/performer/reference to the urn:uuids of two Organizations' entries attributes it to none, and is reported, each", () => {
  const two = entryAt(performedBy(URN(5), URN(6)), 0);
  assert.equal(two.version[ATTRIBUTED], undefined);
  assert.deepEqual(two.notes["/resource/performer/0/reference"], { [ONLY_ONE_ORGANIZATION]: URN(5) });
  assert.deepEqual(two.notes["/resource/performer/1/reference"], { [ONLY_ONE_ORGANIZATION]: URN(6) });
});

test("Observation/issued of a diagnostic implication is dct:issued, an instant, and not the variantInterpretationDate", () => {
  assert.deepEqual(implication.version["dcterms:issued"], ["2026-05-03T09:30:00Z^^xsd:dateTime"]);
  assert.deepEqual(implication.version[DATE], ["2026-05-02^^xsd:date"]);
  const fractional = implicationWith("issued", "2026-05-03T09:30:00.25+02:00");
  assert.deepEqual(fractional.version["dcterms:issued"], ["2026-05-03T09:30:00.25+02:00^^xsd:dateTime"]);
});

test("Observation/effectiveDateTime is the variantInterpretationDate, with or without an issued", () => {
  const unissued = convert(change(implicationSource, "issued", undefined));
  assert.deepEqual(unissued.version[DATE], ["2026-05-02^^xsd:date"]);
  assert.equal(unissued.version["dcterms:issued"], undefined);
});

test("Observation/issued with no zone, or to the minute, is not carried as dct:issued, and is reported", () => {
  for (const written of ["2026-05-03T23:30:00", "2026-05-03T23:30Z", "2026-05-03"]) {
    const refused = implicationWith("issued", written);
    assert.equal(refused.version["dcterms:issued"], undefined, written);
    assert.deepEqual(refused.notes["/issued"], { "fhirr4:dateNotCarried": written });
    assert.deepEqual(refused.version[DATE], ["2026-05-02^^xsd:date"]);
  }
});

test("Observation/_issued/extension: a data-absent-reason says why a diagnostic implication has no dct:issued", () => {
  const reason = { url: ABSENT_REASON_URL, valueCode: "unknown" };
  const unissued = change(change(implicationSource, "issued", undefined), "_issued", { extension: [reason] });
  const unknown = "https://ns.cascadeprotocol.org/codes/data-absent-reason/unknown";
  assert.deepEqual(convert(unissued).absent, { "dcterms:issued": unknown });
});

test("Observation/effectivePeriod/start is the variantInterpretationDate where nothing else says it", () => {
  const unissued = change(change(implicationSource, "issued", undefined), "effectiveDateTime", undefined);
  const spanned = convert(change(unissued, "effectivePeriod", { start: "2026-05-01" }));
  assert.deepEqual(spanned.version[DATE], ["2026-05-01^^xsd:date"]);
  assert.equal(convert(unissued).version[DATE], undefined);
});

test("Observation/effectivePeriod/end of a diagnostic implication has no term, and is reported", () => {
  const spanned = implicationWith("effectivePeriod", { start: "2026-05-01", end: "2026-05-04T08:00:00Z" });
  assert.deepEqual(spanned.version[DATE], ["2026-05-02^^xsd:date"]);
  assert.equal(JSON.stringify(spanned.version).includes("2026-05-04"), false);
  assert.deepEqual(spanned.notes["/effectivePeriod/end"], { "fhirr4:variantInterpretationPeriodEndNotCarried": "2026-05-04T08:00:00Z" });
});

test("Observation/performer/reference: the Organization a Bundle holds that it names is the lab", () => {
  const lab = { resourceType: "Organization", id: "org-lab-1", name: "Meridian Lab" };
  const entries = [{ resource: lab }, { resource: implicationSource }];
  const bundle = { resourceType: "Bundle", type: "collection", entry: entries };
  const attributed = convert(bundle, { at: "/entry/1", facts });
  assert.deepEqual(attributed.version["prov:wasAttributedTo"], [convert(lab, { facts }).record.id]);
  assert.equal(implication.version["prov:wasAttributedTo"], undefined);
});

test("Observation/subject/reference to a Group links a variant and an implication to no patient, reported at the reference", () => {
  const reported = { "fhirr4:referenceNotToAPatient": "Group/g1" };
  const variant = variantWith("subject.reference", "Group/g1");
  const implication = implicationWith("subject.reference", "Group/g1");
  assert.equal(variant.version["cascade:patient"], undefined);
  assert.equal(implication.version["cascade:patient"], undefined);
  assert.deepEqual(variant.notes["/subject/reference"], reported);
  assert.deepEqual(implication.notes["/subject/reference"], reported);
});

// Beyond the fields: which Observation is a variant, and what two states of one say.

test("A variant's record is a GeneticVariantFinding, a diagnostic implication's a VariantInterpretation", () => {
  assert.deepEqual(variant.record["rdf:type"], ["cascade:GeneticVariantFinding"]);
  assert.deepEqual(implication.record["rdf:type"], ["cascade:VariantInterpretation"]);
});

const PRESENCE = "cascade:variantPresenceCode";
const PRESENCE_REPORTED = "fhirr4:variantPresenceNotCarried";
const answer = (code, system = LOINC) => ({ system, code });
const answered = (...coding) => variantWith("valueCodeableConcept", { coding });

test("Observation/valueCodeableConcept of a variant: each of LOINC's four answers is its variantPresenceCode, and Absent is statedAbsent", () => {
  for (const code of ["LA9633-4", "LA9634-2", "LA18198-4", "LA11884-6"]) {
    const made = answered(answer(code));
    assert.deepEqual(made.record["rdf:type"], ["cascade:GeneticVariantFinding"], code);
    assert.deepEqual(made.version[PRESENCE], [`http://loinc.org/rdf/${code}`], code);
    assert.deepEqual(made.version["cascade:statedAbsent"], code === "LA9634-2" ? ["true^^xsd:boolean"] : undefined, code);
    assert.deepEqual(made.version[DNA], variant.version[DNA], code);
  }
});

test("A variant with no value is a record with no presence, and is not stated absent", () => {
  const unvalued = variantWith("valueCodeableConcept", undefined);
  assert.deepEqual(unvalued.record["rdf:type"], ["cascade:GeneticVariantFinding"]);
  assert.equal(unvalued.version[PRESENCE], undefined);
  assert.equal(unvalued.version["cascade:statedAbsent"], undefined);
});

test("A variant's value in another system, or no answer of presence, writes no presence, and is reported", () => {
  for (const coding of [answer("260415000", "http://snomed.info/sct"), answer("LA6576-8")]) {
    const other = answered(coding);
    assert.equal(other.version[PRESENCE], undefined, coding.code);
    assert.deepEqual(other.notes["/valueCodeableConcept/coding/0/code"], { [PRESENCE_REPORTED]: coding.code });
  }
  const beside = answered(answer("LA9633-4"), answer("2667000", "http://snomed.info/sct"));
  assert.deepEqual(beside.version[PRESENCE], ["http://loinc.org/rdf/LA9633-4"]);
  assert.deepEqual(beside.notes["/valueCodeableConcept/coding/1/code"], { [PRESENCE_REPORTED]: "2667000" });
});

test("A variant's value of two different answers states no presence, and both are reported", () => {
  const two = answered(answer("LA9633-4"), answer("LA9634-2"));
  assert.equal(two.version[PRESENCE], undefined);
  assert.equal(two.version["cascade:statedAbsent"], undefined);
  assert.deepEqual(two.notes["/valueCodeableConcept/coding/0/code"], { [PRESENCE_REPORTED]: "LA9633-4" });
  assert.deepEqual(two.notes["/valueCodeableConcept/coding/1/code"], { [PRESENCE_REPORTED]: "LA9634-2" });
});

test("A variant's value of text alone, or of another type, writes no presence, and is reported", () => {
  const texted = variantWith("valueCodeableConcept", { text: "Present" });
  assert.equal(texted.version[PRESENCE], undefined);
  assert.deepEqual(texted.notes["/valueCodeableConcept"], { [PRESENCE_REPORTED]: "Present" });
  const stringed = convert(change(change(variantSource, "valueCodeableConcept", undefined), "valueString", "Absent"), { facts });
  assert.equal(stringed.version[PRESENCE], undefined);
  assert.deepEqual(stringed.notes["/valueString"], { [PRESENCE_REPORTED]: "Absent" });
});

test("A variant's value[x] stated twice, of which it is one: both are reported, no presence, not stated absent", () => {
  const absent = { coding: [{ system: LOINC, code: "LA9634-2" }] };
  const both = convert(change(change(variantSource, "valueCodeableConcept", absent), "valueString", "Present"), { facts });
  assert.equal(both.version[PRESENCE], undefined);
  assert.equal(both.version["cascade:statedAbsent"], undefined);
  assert.deepEqual(both.notes["/valueCodeableConcept"], { [PRESENCE_REPORTED]: "LA9634-2" });
  assert.deepEqual(both.notes["/valueString"], { [PRESENCE_REPORTED]: "Present" });
});

test("A variant that states two different HGVS expressions carries none, and reports both", () => {
  const other = { ...variantSource.component[0] };
  other.valueCodeableConcept = { coding: [{ system: "http://varnomen.hgvs.org", code: "NM_000059.3(BRCA2):c.1del" }] };
  const twice = variantWith("component[3]", other);
  const repeated = "fhirr4:variantHgvsRepeated";
  const stripped = "fhirr4:variantHgvsGeneOrProtein";
  assert.equal(twice.version["cascade:hgvsCodingDnaExpression"], undefined);
  assert.deepEqual(twice.notes[`${COMPONENT_0}/code`], { [repeated]: "NM_000059.3:c.5946del" });
  const second = twice.notes["/component/3/valueCodeableConcept/coding/0/code"];
  assert.deepEqual(second, { [repeated]: "NM_000059.3(BRCA2):c.1del", [stripped]: "NM_000059.3(BRCA2):c.1del" });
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
  assert.deepEqual(derived.notes["/derivedFrom/0"], { "fhirr4:derivedFromNotCarried": "Observation/run-1" });
});

// What each component is read by, and what is reported of a component or a coding no row reads.

const coded = (system, code, display) => ({ coding: [{ system, code, display }] });
const allelicState = { code: coded(LOINC, "53034-5"), valueCodeableConcept: coded(LOINC, "LA6706-1", "Heterozygous") };

const unread = variantWith("component[3]", allelicState).notes;

test("A variant's component no row reads is reported at its code, and at its answer's code and display", () => {
  assert.deepEqual(unread["/component/3/code/coding/0/code"], { [NOT_CARRIED]: "53034-5" });
  assert.deepEqual(unread["/component/3/valueCodeableConcept/coding/0/code"], { [NOT_CARRIED]: "LA6706-1" });
  assert.deepEqual(unread["/component/3/valueCodeableConcept/coding/0/display"], { [NOT_CARRIED]: "Heterozygous" });
});

test("A variant's component only a diagnostic implication reads is reported", () => {
  const classified = { code: coded(LOINC, "53037-8"), valueCodeableConcept: coded(LOINC, "LA6668-3") };
  const notes = variantWith("component[3]", classified).notes;
  assert.deepEqual(notes["/component/3/code/coding/0/code"], { [NOT_CARRIED]: "53037-8" });
});

test("A diagnostic implication's component only a variant reads is reported", () => {
  const hgvs = { code: coded(LOINC, "48004-6"), valueCodeableConcept: coded(HGVS, "NM_1.1:c.1del") };
  const notes = implicationWith("component[1]", hgvs).notes;
  assert.deepEqual(notes["/component/1/code/coding/0/code"], { [NOT_CARRIED]: "48004-6" });
});

test("A variant's component code in another system, beside the LOINC code it is read by, is reported", () => {
  const beside = variantWith("component[0].code.coding[1]", { system: OTHER, code: "dna-change" });
  assert.deepEqual(beside.notes["/component/0/code/coding/1/code"], { [NOT_CARRIED]: "dna-change" });
  assert.deepEqual(beside.version[DNA], variant.version[DNA]);
});

const REGISTRY = { system: OTHER, code: "REG-7", display: "Registry seven" };
const registeredVariant = variantWith("component[1].valueCodeableConcept.coding[1]", REGISTRY);
const registered = registeredVariant.notes;
const REGISTERED_AT = "/component/1/valueCodeableConcept/coding/1";

test("A variant's answer in another system, beside the one it is read by, is reported at its display", () => {
  assert.deepEqual(registered[`${REGISTERED_AT}/display`], { [NOT_CARRIED]: "Registry seven" });
});

test("A variant's answer in another system, beside the one it is read by, is reported at its code", () => {
  assert.deepEqual(registered[`${REGISTERED_AT}/code`], { "fhirr4:variantDiscreteVariantCode": "REG-7" });
  assert.deepEqual(registeredVariant.version["cascade:clinvarVariationId"], ["90011"]);
});

test("A diagnostic implication's classification in another system, beside LOINC's, is reported", () => {
  const snomed = { system: "http://snomed.info/sct", code: "30807003", display: "Pathogenic" };
  const beside = implicationWith("component[0].valueCodeableConcept.coding[1]", snomed);
  assert.deepEqual(beside.notes["/component/0/valueCodeableConcept/coding/1/code"], { [NOT_CARRIED]: "30807003" });
});

test("A variant's HGVS with no reference sequence is not carried, and is reported", () => {
  const bare = variantWith("component[0].valueCodeableConcept.coding[0].code", "c.2042C>T");
  assert.equal(bare.version[DNA], undefined);
  assert.deepEqual(bare.notes[`${COMPONENT_0}/code`], { [NO_REFERENCE]: "c.2042C>T" });
});

test("A variant's HGVS whose reference sequence has no version is not carried, and is reported", () => {
  const unversioned = variantWith("component[0].valueCodeableConcept.coding[0].code", "NM_000249:c.2042C>T");
  assert.equal(unversioned.version[DNA], undefined);
  assert.deepEqual(unversioned.notes[`${COMPONENT_0}/code`], { [NO_REFERENCE]: "NM_000249:c.2042C>T" });
});

const CLINVAR_TWICE = {
  code: variantSource.component[1].code,
  valueCodeableConcept: coded("http://www.ncbi.nlm.nih.gov/clinvar", "90012"),
};
const clinvarTwice = variantWith("component[3]", CLINVAR_TWICE);

test("A variant that states two ClinVar IDs carries none, and reports the second", () => {
  assert.equal(clinvarTwice.version["cascade:clinvarVariationId"], undefined);
  const note = clinvarTwice.notes["/component/3/valueCodeableConcept/coding/0/code"];
  assert.deepEqual(note, { "fhirr4:variantClinvarRepeated": "90012" });
});

test("A variant's gene whose display is only white space has no symbol, and is reported", () => {
  const blank = variantWith("component[2].valueCodeableConcept.coding[0].display", "   ");
  assert.equal(blank.version["cascade:geneSymbol"], undefined);
  assert.deepEqual(blank.notes["/component/2/valueCodeableConcept/coding/0"], { [GENE_WITHOUT_SYMBOL]: "   " });
});


test("Observation/issued of a diagnostic implication that is no date is not carried, and is reported", () => {
  const impossible = implicationWith("issued", "2025-02-29T12:00:00Z");
  assert.equal(impossible.version["dcterms:issued"], undefined);
  assert.deepEqual(impossible.notes["/issued"], { "fhirr4:dateNotCarried": "2025-02-29T12:00:00Z" });
});

const twin = { resource: variantSource };
const noServer = { resourceType: "Bundle", type: "transaction", entry: [twin, twin] };

test("A variant from no server is named from its document and its place: two like ones are two records", () => {
  assert.notEqual(convert(noServer, { at: "/entry/0" }).record.id, convert(noServer, { at: "/entry/1" }).record.id);
});
