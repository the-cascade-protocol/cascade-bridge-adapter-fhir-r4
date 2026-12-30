// How each field of a FHIR Patient is carried: a test for each field,
// its name starting with the field. `source` is converted once; a test that needs the document to
// differ converts a copy with that one place changed.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { change, convert } from "./small-tests.mjs";

const source = JSON.parse(readFileSync(new URL("./patient.json", import.meta.url), "utf8"));
const facts = "fixtures/facts/meridian.ttl";
const { version, record, notes } = convert(source, { facts });
const ABSENT_REASON = { url: "http://hl7.org/fhir/StructureDefinition/data-absent-reason", valueCode: "unknown" };
const UNKNOWN = "https://ns.cascadeprotocol.org/codes/data-absent-reason/unknown";
const living = change(source, "deceasedDateTime", undefined);

// The nodes a term of a version links, in the order of what they say, without their names.
const nodesOf = (of, term) =>
  (of.version[term] ?? [])
    .map((id) => {
      const { id: _, ...said } = of.node(id);
      return said;
    })
    .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
// The one node a term links.
function nodeOf(of, term) {
  const nodes = nodesOf(of, term);
  assert.equal(nodes.length, 1, `${term}: ${JSON.stringify(nodes)}`);
  return nodes[0];
}
const patient = (members) => convert({ resourceType: "Patient", id: "p", ...members });

test("Patient/name: every name is a node holding its use; none is on the version, and none is picked", () => {
  const names = nodesOf({ version, node: convert(source, { facts }).node }, "cascade:name");
  assert.deepEqual(names.map((name) => [name["cascade:nameUse"][0], name["foaf:familyName"][0]]).sort(), [
    ["official", "Okafor-Reyes"],
    ["usual", "Okafor"],
  ]);
  assert.equal(version["foaf:familyName"], undefined);
  assert.equal(version["foaf:givenName"], undefined);
  assert.equal(version["foaf:name"], undefined);
});

test("Patient/name/given: the first is foaf:givenName and the others are otherGivenNames in order", () => {
  const made = patient({ name: [{ given: ["Ada", "Ngozi", "B."] }] });
  assert.deepEqual(nodeOf(made, "cascade:name"), {
    "foaf:givenName": ["Ada"],
    "cascade:otherGivenNames": ["Ngozi B."],
  });
});

test("Patient/name/text: a name with only text is a node of its text", () => {
  const made = patient({ name: [{ text: "Ada Okafor" }] });
  assert.deepEqual(nodeOf(made, "cascade:name"), { "foaf:name": ["Ada Okafor"] });
});

test("Patient/name: prefix, suffix, use and period are the name's", () => {
  const name = {
    use: "maiden",
    family: "Obi",
    prefix: ["Dr", "Sir"],
    suffix: ["PhD"],
    period: { start: "2001", end: "2015-05-31" },
  };
  assert.deepEqual(nodeOf(patient({ name: [name] }), "cascade:name"), {
    "foaf:familyName": ["Obi"],
    "cascade:namePrefix": ["Dr Sir"],
    "cascade:nameSuffix": ["PhD"],
    "cascade:nameUse": ["maiden"],
    "cascade:namePeriodStart": ["2001^^xsd:gYear"],
    "cascade:namePeriodEnd": ["2015-05-31^^xsd:date"],
  });
});

test("Patient/name: two official names are two nodes", () => {
  const made = patient({ name: [{ use: "official", family: "A" }, { use: "official", family: "B" }] });
  assert.equal(made.version["cascade:name"].length, 2);
});

test("Patient/name: a name of blank words is no node, and each blank part and its use are reported", () => {
  const made = patient({ name: [{ use: "official", family: " ", given: [""], text: "" }, { family: "Obi" }] });
  assert.deepEqual(nodeOf(made, "cascade:name"), { "foaf:familyName": ["Obi"] });
  assert.deepEqual(made.notes["/name/0"], { "fhirr4:patientNameNotCarried": "official" });
  for (const [part, held] of [["family", " "], ["given/0", ""], ["text", ""]]) {
    assert.deepEqual(made.notes[`/name/0/${part}`], { "fhirr4:elementNotRead": held }, part);
  }
});

test("Patient/name: a use alone, a blank suffix and a use FHIR does not give are reported with no name", () => {
  const made = patient({ name: [{ use: "old" }, { use: "bogus", family: "", suffix: [" "] }] });
  assert.equal(made.version["cascade:name"], undefined);
  assert.deepEqual(made.notes["/name/0"], { "fhirr4:patientNameNotCarried": "old" });
  assert.deepEqual(made.notes["/name/1"], { "fhirr4:patientNameNotCarried": "bogus" });
  assert.deepEqual(made.notes["/name/1/suffix/0"], { "fhirr4:elementNotRead": " " });
});

test("Patient/contact: a name that gives nothing is reported, though it makes no contact", () => {
  const made = patient({ contact: [{ name: { use: "old" } }, { name: { family: "" } }] });
  assert.equal(made.version["cascade:contactParty"], undefined);
  assert.deepEqual(made.notes["/contact/0/name"], { "fhirr4:patientNameNotCarried": "old" });
  assert.deepEqual(made.notes["/contact/1/name/family"], { "fhirr4:elementNotRead": "" });
});

test("Patient/name: a name with a suffix and no name is no node, and is reported", () => {
  const made = patient({ name: [{ suffix: ["Jr"] }] });
  assert.equal(made.version["cascade:name"], undefined);
  assert.deepEqual(made.notes["/name/0"], { "fhirr4:patientNameNotCarried": "Jr" });
});

test("Patient/name: a use FHIR does not give is reported, and the name is kept", () => {
  const made = patient({ name: [{ family: "Obi", use: "legal" }] });
  assert.deepEqual(nodeOf(made, "cascade:name"), { "foaf:familyName": ["Obi"] });
  assert.deepEqual(made.notes["/name/0/use"], { "fhirr4:contactCodeNotMapped": "legal" });
});

test("Patient/name: a part of the wrong JSON type and an empty name are reported", () => {
  const made = patient({ name: [{ family: 7, text: "Obi" }, {}] });
  assert.deepEqual(nodeOf(made, "cascade:name"), { "foaf:name": ["Obi"] });
  assert.deepEqual(made.notes["/name/0/family"], { "fhirr4:elementNotRead": "7" });
  assert.ok("fhirr4:elementNotRead" in made.notes["/name/1"]);
});

test("Patient/name/extension: a data-absent-reason says why there is no name", () => {
  const made = patient({ name: [{ extension: [ABSENT_REASON] }] });
  assert.equal(made.version["cascade:name"], undefined);
  assert.deepEqual(made.absent, { "cascade:name": UNKNOWN });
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

test("Patient/birthDate is dateOfBirth", () => {
  assert.deepEqual(version["cascade:dateOfBirth"], [`${source.birthDate}^^xsd:date`]);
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

test("Patient/deceasedDateTime says the person died: deceased true, and dateOfDeath", () => {
  assert.deepEqual(version["cascade:deceased"], ["true^^xsd:boolean"]);
  assert.deepEqual(version["cascade:dateOfDeath"], [`${source.deceasedDateTime}^^xsd:dateTime`]);
});

test("A Patient that states neither deceased element states nothing about death", () => {
  const unstated = convert(living);
  assert.equal(unstated.version["cascade:deceased"], undefined);
  assert.equal(unstated.version["cascade:dateOfDeath"], undefined);
});

test("A Patient's deceasedDateTime written to the minute keeps what was written on its padded node", () => {
  const minute = convert(change(source, "deceasedDateTime", "2026-03-01T09:30Z"));
  const padded = minute.node(minute.version["cascade:paddedDateTime"]);
  assert.deepEqual(padded["cascade:timeAsWritten"], ["2026-03-01T09:30Z"]);
  assert.deepEqual(padded["cascade:paddedDateTimeProperty"], ["cascade:dateOfDeath"]);
});

test("A Patient's birthDate that is not a FHIR date is not carried, and is reported at its place", () => {
  const impossible = convert(change(source, "birthDate", "1984-02-30"), { facts });
  assert.equal(impossible.version["cascade:dateOfBirth"], undefined);
  assert.deepEqual(impossible.notes["/birthDate"], { "fhirr4:dateNotCarried": "1984-02-30" });
});

test("A Patient's birthDate with a time is no FHIR date: not carried, and reported at its place", () => {
  const timed = convert(change(source, "birthDate", "1984-07-01T10:00:00Z"), { facts });
  assert.equal(timed.version["cascade:dateOfBirth"], undefined);
  assert.deepEqual(timed.notes["/birthDate"], { "fhirr4:dateNotCarried": "1984-07-01T10:00:00Z" });
});

test("A Patient's deceasedDateTime that is not a FHIR date is not carried, and is reported at its place", () => {
  const impossible = convert(change(source, "deceasedDateTime", "2026-13-01"), { facts });
  assert.equal(impossible.version["cascade:dateOfDeath"], undefined);
  assert.deepEqual(impossible.notes["/deceasedDateTime"], { "fhirr4:dateNotCarried": "2026-13-01" });
});

test("Patient/identifier is dct:identifier typed by its system; one with no system is reported", () => {
  const made = patient({ identifier: [{ system: "http://example.org/mrn", value: "MRN-1" }, { value: "MRN-2" }] });
  assert.deepEqual(made.version["dcterms:identifier"], ["MRN-1^^http://example.org/mrn"]);
  assert.deepEqual(made.notes["/identifier/1"], { "fhirr4:businessIdentifierNotCarried": "MRN-2" });
});

test("Patient/identifier: a value that is no list, and an empty identifier, are reported", () => {
  assert.ok("fhirr4:businessIdentifierNotCarried" in patient({ identifier: "MRN" }).notes["/identifier"]);
  assert.ok("fhirr4:businessIdentifierNotCarried" in patient({ identifier: [{}] }).notes["/identifier/0"]);
});

test("Patient/address: each is a node of its parts as written, its lines one string", () => {
  const home = {
    use: "home",
    type: "physical",
    text: "41 Larkspur Row, Fenwick",
    line: ["41 Larkspur Row", "Flat 2", "Block C", "East", "North"],
    city: "Fenwick",
    district: "Knox",
    state: "ME",
    postalCode: "04099",
    country: "US",
    period: { start: "2018-01-01", end: "2020-01-01" },
  };
  const made = patient({ address: [home, { city: "Portsmouth" }] });
  assert.deepEqual(nodesOf(made, "cascade:address"), [
    {
      "vcard:street-address": ["41 Larkspur Row\nFlat 2\nBlock C\nEast\nNorth"],
      "vcard:locality": ["Fenwick"],
      "cascade:addressDistrict": ["Knox"],
      "vcard:region": ["ME"],
      "vcard:postal-code": ["04099"],
      "vcard:country-name": ["US"],
      "cascade:addressText": ["41 Larkspur Row, Fenwick"],
      "cascade:addressUse": ["home"],
      "cascade:addressType": ["physical"],
      "cascade:addressPeriodStart": ["2018-01-01^^xsd:date"],
      "cascade:addressPeriodEnd": ["2020-01-01^^xsd:date"],
    },
    { "vcard:locality": ["Portsmouth"] },
  ]);
});

test("Patient/address: a part of the wrong JSON type and an empty address are reported", () => {
  const made = patient({ address: [{ city: "Fenwick", state: 4 }, {}] });
  assert.deepEqual(nodeOf(made, "cascade:address"), { "vcard:locality": ["Fenwick"] });
  assert.deepEqual(made.notes["/address/0/state"], { "fhirr4:elementNotRead": "4" });
  assert.ok("fhirr4:elementNotRead" in made.notes["/address/1"]);
});

test("Patient/telecom: each is a node of its system, value, use, rank and period", () => {
  const phone = { system: "phone", value: "(555) 555-0148", use: "mobile", rank: 1, period: { start: "2019" } };
  assert.deepEqual(nodeOf(patient({ telecom: [phone] }), "cascade:contactPoint"), {
    "cascade:contactPointSystem": ["phone"],
    "cascade:contactPointValue": ["(555) 555-0148"],
    "cascade:contactPointUse": ["mobile"],
    "cascade:contactPointRank": ["1^^xsd:integer"],
    "cascade:contactPointPeriodStart": ["2019^^xsd:gYear"],
  });
});

test("Patient/telecom: a value with no system is reported and makes no node (cpt-2)", () => {
  const made = patient({ telecom: [{ value: "555-0100", use: "home" }] });
  assert.equal(made.version["cascade:contactPoint"], undefined);
  assert.deepEqual(made.notes["/telecom/0"], { "fhirr4:contactPointWithoutSystem": "555-0100" });
});

test("Patient/telecom: a rank that is no positive number and an empty contact point are reported", () => {
  const made = patient({ telecom: [{ system: "fax", rank: "1" }, {}] });
  assert.deepEqual(nodeOf(made, "cascade:contactPoint"), { "cascade:contactPointSystem": ["fax"] });
  assert.deepEqual(made.notes["/telecom/0/rank"], { "fhirr4:elementNotRead": "1" });
  assert.ok("fhirr4:elementNotRead" in made.notes["/telecom/1"]);
});

const BCP47 = "urn:ietf:bcp:47";
const spoken = (code) => ({ language: { coding: [{ system: BCP47, code }] } });

test("Patient/communication: each is a node of its language tag and whether it is preferred", () => {
  const made = patient({ communication: [{ ...spoken("es-MX"), preferred: true }, spoken("en")] });
  const tag = (node) => node["dcterms:language"][0];
  assert.deepEqual(nodesOf(made, "cascade:communication").sort((a, b) => tag(a).localeCompare(tag(b))), [
    { "dcterms:language": ["en"] },
    { "cascade:languagePreferred": ["true^^xsd:boolean"], "dcterms:language": ["es-MX"] },
  ]);
});

test("Patient/communication/language with no BCP 47 tag makes no node, and its words are reported", () => {
  const made = patient({ communication: [{ language: { text: "Spanish" }, preferred: true }] });
  assert.equal(made.version["cascade:communication"], undefined);
  assert.deepEqual(made.notes["/communication/0/language/text"], { "fhirr4:languageNotCarried": "Spanish" });
  assert.deepEqual(made.notes["/communication/0/preferred"], { "fhirr4:languageNotCarried": "true" });
});

test("Patient/communication/language: a data-absent-reason says why there is none", () => {
  const made = patient({ communication: [{ language: { extension: [ABSENT_REASON] } }] });
  const node = made.node(made.version["cascade:communication"]);
  const absent = made.node(node["cascade:valueAbsentForReason"]);
  assert.deepEqual(absent["cascade:absentValueProperty"], ["dcterms:language"]);
  assert.deepEqual(absent["cascade:absentReasonCode"], [UNKNOWN]);
});

test("Patient/communication: the patient-proficiency extension is reported", () => {
  const url = "http://hl7.org/fhir/StructureDefinition/patient-proficiency";
  const made = patient({ communication: [{ ...spoken("es"), extension: [{ url }] }] });
  assert.deepEqual(made.notes["/communication/0/extension/0"], { "fhirr4:patientProficiencyNotCarried": url });
});

test("Patient/communication: a value that is no list and an empty communication are reported", () => {
  assert.ok("fhirr4:elementNotRead" in patient({ communication: "es" }).notes["/communication"]);
  assert.ok("fhirr4:elementNotRead" in patient({ communication: [{}] }).notes["/communication/0"]);
});

const MARITAL = "http://terminology.hl7.org/CodeSystem/v3-MaritalStatus";
const NULL_FLAVOR = "http://terminology.hl7.org/CodeSystem/v3-NullFlavor";

test("Patient/maritalStatus is its words and its codes", () => {
  const made = patient({ maritalStatus: { coding: [{ system: MARITAL, code: "M" }], text: "Married" } });
  assert.deepEqual(made.version["cascade:maritalStatusText"], ["Married"]);
  assert.deepEqual(made.version["cascade:maritalStatusCodeInOtherSystem"], [`M^^${MARITAL}`]);
});

test("Patient/maritalStatus: a null flavor says why there is no code; beside a code it is reported", () => {
  const unknown = patient({ maritalStatus: { coding: [{ system: NULL_FLAVOR, code: "UNK" }] } });
  assert.deepEqual(unknown.absent, {
    "cascade:maritalStatusCode": "https://ns.cascadeprotocol.org/codes/nullflavor/UNK",
  });
  assert.equal(unknown.version["cascade:maritalStatusCodeInOtherSystem"], undefined);
  const both = patient({
    maritalStatus: { coding: [{ system: MARITAL, code: "M" }, { system: NULL_FLAVOR, code: "UNK" }] },
  });
  assert.deepEqual(both.absent, {});
  assert.deepEqual(both.notes["/maritalStatus/coding/1/code"], { "fhirr4:absentReasonNotCarried": "UNK" });
});

test("Patient/maritalStatus: a value of the wrong JSON type and an empty one are reported", () => {
  assert.ok("fhirr4:elementNotRead" in patient({ maritalStatus: "M" }).notes["/maritalStatus"]);
  assert.ok("fhirr4:elementNotRead" in patient({ maritalStatus: {} }).notes["/maritalStatus"]);
});

test("Patient/multipleBirthBoolean is multipleBirth", () => {
  const made = patient({ multipleBirthBoolean: false });
  assert.deepEqual(made.version["cascade:multipleBirth"], ["false^^xsd:boolean"]);
});

test("Patient/multipleBirthInteger is birthOrder and states no boolean", () => {
  const made = patient({ multipleBirthInteger: 2 });
  assert.deepEqual(made.version["cascade:birthOrder"], ["2^^xsd:integer"]);
  assert.equal(made.version["cascade:multipleBirth"], undefined);
});

test("Patient/multipleBirth: a value of the wrong JSON type, or none, is reported", () => {
  assert.ok("fhirr4:elementNotRead" in patient({ multipleBirthBoolean: "no" }).notes["/multipleBirthBoolean"]);
  assert.ok("fhirr4:elementNotRead" in patient({ multipleBirthInteger: 0 }).notes["/multipleBirthInteger"]);
  assert.ok("fhirr4:elementNotRead" in patient({ multipleBirthInteger: "" }).notes["/multipleBirthInteger"]);
});

const ROLE = "http://terminology.hl7.org/CodeSystem/v3-RoleCode";
const ROLE_CLASS = "http://terminology.hl7.org/CodeSystem/v2-0131";

test("Patient/contact: a node of its relationships, its period, and its name, address and telecom under it", () => {
  const made = patient({
    contact: [
      {
        relationship: [{ coding: [{ system: ROLE_CLASS, code: "C" }] }, { coding: [{ system: ROLE, code: "MTH" }], text: "Mum" }],
        name: { family: "Shaw", given: ["Rosa"] },
        address: { text: "1 Elm St" },
        telecom: [{ system: "phone", value: "555-0149" }],
        period: { start: "2020" },
      },
    ],
  });
  const party = made.node(made.version["cascade:contactParty"]);
  assert.deepEqual(party["cascade:relationshipToSubject"], [`C^^${ROLE_CLASS}`, `MTH^^${ROLE}`]);
  assert.deepEqual(party["cascade:relationshipToSubjectText"], ["Mum"]);
  assert.deepEqual(party["cascade:contactPartyPeriodStart"], ["2020^^xsd:gYear"]);
  assert.deepEqual(made.node(party["cascade:name"])["foaf:familyName"], ["Shaw"]);
  assert.deepEqual(made.node(party["cascade:address"])["cascade:addressText"], ["1 Elm St"]);
  assert.deepEqual(made.node(party["cascade:contactPoint"])["cascade:contactPointValue"], ["555-0149"]);
  assert.equal(made.version["cascade:name"], undefined);
});

test("Patient/contact: its gender and organization are reported, and make no node alone", () => {
  const made = patient({ contact: [{ gender: "female", organization: { display: "Clinic" } }] });
  assert.equal(made.version["cascade:contactParty"], undefined);
  assert.deepEqual(made.notes["/contact/0/gender"], { "fhirr4:contactPersonNotCarried": "female" });
  assert.deepEqual(made.notes["/contact/0/organization"], { "fhirr4:contactPersonNotCarried": "Clinic" });
});

test("Patient/contact: a part of the wrong JSON type and an empty contact are reported", () => {
  const made = patient({ contact: [{ name: "Rosa" }, {}] });
  assert.equal(made.version["cascade:contactParty"], undefined);
  assert.deepEqual(made.notes["/contact/0/name"], { "fhirr4:elementNotRead": "Rosa" });
  assert.ok("fhirr4:elementNotRead" in made.notes["/contact/1"]);
});

const US_CORE = "http://hl7.org/fhir/us/core/StructureDefinition/";
const CDC = "urn:oid:2.16.840.1.113883.6.238";
const coding = (code, system = CDC) => ({ system, code });
const category = (url, ...parts) => patient({ extension: [{ url: US_CORE + url, extension: parts }] });

for (const [url, link, code, text] of [
  ["us-core-race", "cascade:race", "cascade:raceCode", "cascade:raceText"],
  ["us-core-ethnicity", "cascade:ethnicity", "cascade:ethnicityCode", "cascade:ethnicityText"],
]) {
  test(`Patient/extension ${url}: every ombCategory and detailed code, and the text, on one node`, () => {
    const made = category(
      url,
      { url: "ombCategory", valueCoding: coding("2106-3") },
      { url: "detailed", valueCoding: coding("2108-9") },
      { url: "text", valueString: "White, European" },
    );
    assert.deepEqual(nodeOf(made, link), {
      [code]: [`2106-3^^${CDC}`, `2108-9^^${CDC}`],
      [text]: ["White, European"],
    });
  });

  test(`Patient/extension ${url}: UNK says why there is no code, beside a detailed code too`, () => {
    const made = category(
      url,
      { url: "ombCategory", valueCoding: coding("UNK", NULL_FLAVOR) },
      { url: "detailed", valueCoding: coding("2108-9") },
    );
    const node = made.node(made.version[link]);
    assert.deepEqual(node[code], [`2108-9^^${CDC}`]);
    const absent = made.node(node["cascade:valueAbsentForReason"]);
    assert.deepEqual(absent["cascade:absentValueProperty"], [code]);
    assert.deepEqual(absent["cascade:absentReasonCode"], ["https://ns.cascadeprotocol.org/codes/nullflavor/UNK"]);
  });

  test(`Patient/extension ${url}: a part of the wrong JSON type and an empty one are reported`, () => {
    const made = category(url, { url: "text", valueString: 5 }, {});
    assert.equal(made.version[link], undefined);
    assert.deepEqual(made.notes["/extension/0/extension/0/valueString"], { "fhirr4:elementNotRead": "5" });
    assert.ok("fhirr4:elementNotRead" in made.notes["/extension/0/extension/1"]);
  });
}

const TRIBE = "http://terminology.hl7.org/CodeSystem/v3-TribalEntityUS";

test("Patient/extension us-core-tribal-affiliation: a node of the tribe and whether enrolled, one for each", () => {
  const tribe = (code, name, enrolled) => ({
    url: US_CORE + "us-core-tribal-affiliation",
    extension: [
      { url: "tribalAffiliation", valueCodeableConcept: { coding: [{ system: TRIBE, code }], text: name } },
      { url: "isEnrolled", valueBoolean: enrolled },
    ],
  });
  const made = patient({ extension: [tribe("1", "A Nation", false), tribe("2", "B Band", true)] });
  assert.deepEqual(nodesOf(made, "cascade:tribalAffiliation"), [
    {
      "cascade:tribalAffiliationCodeInOtherSystem": [`1^^${TRIBE}`],
      "cascade:tribalAffiliationText": ["A Nation"],
      "cascade:tribalEnrolled": ["false^^xsd:boolean"],
    },
    {
      "cascade:tribalAffiliationCodeInOtherSystem": [`2^^${TRIBE}`],
      "cascade:tribalAffiliationText": ["B Band"],
      "cascade:tribalEnrolled": ["true^^xsd:boolean"],
    },
  ]);
});

test("Patient/extension us-core-tribal-affiliation: a wrong JSON type and an empty concept are reported", () => {
  const made = category(
    "us-core-tribal-affiliation",
    { url: "tribalAffiliation", valueCodeableConcept: {} },
    { url: "isEnrolled", valueBoolean: "yes" },
  );
  assert.equal(made.version["cascade:tribalAffiliation"], undefined);
  assert.ok("fhirr4:elementNotRead" in made.notes["/extension/0/extension/0/valueCodeableConcept"]);
  assert.ok("fhirr4:elementNotRead" in made.notes["/extension/0/extension/1/valueBoolean"]);
});

const identity = (concept) => patient({ extension: [{ url: US_CORE + "us-core-genderIdentity", valueCodeableConcept: concept }] });
const SNOMED = "http://snomed.info/sct";

test("Patient/extension us-core-genderIdentity: each code typed by its system, and its text", () => {
  const made = identity({ coding: [{ system: SNOMED, code: "446141000124107" }], text: "Female" });
  assert.deepEqual(made.version["cascade:genderIdentity"], [`446141000124107^^${SNOMED}`]);
  assert.deepEqual(made.version["cascade:genderIdentityText"], ["Female"]);
  assert.equal(made.version["cascade:administrativeGender"], undefined);
});

test("Patient/extension us-core-genderIdentity: asked-declined says why, and may stand beside a code", () => {
  const reason = { system: "http://terminology.hl7.org/CodeSystem/data-absent-reason", code: "asked-declined" };
  const declined = "https://ns.cascadeprotocol.org/codes/data-absent-reason/asked-declined";
  assert.deepEqual(identity({ coding: [reason] }).absent, { "cascade:genderIdentity": declined });
  const both = identity({ coding: [reason, { system: SNOMED, code: "446141000124107" }] });
  assert.deepEqual(both.absent, { "cascade:genderIdentity": declined });
  assert.equal(both.version["cascade:genderIdentity"].length, 1);
});

test("Patient/extension us-core-genderIdentity: a wrong JSON type and an empty concept are reported", () => {
  assert.ok("fhirr4:elementNotRead" in identity("female").notes["/extension/0/valueCodeableConcept"]);
  assert.ok("fhirr4:elementNotRead" in identity({}).notes["/extension/0/valueCodeableConcept"]);
});

test("A Patient with no id is named by what it holds: same content, same record; other, another", () => {
  const unnamed = change(source, "id", undefined);
  assert.equal(convert(unnamed).record.id, convert(unnamed).record.id);
  assert.notEqual(convert(change(unnamed, "birthDate", "1990-01-01")).record.id, convert(unnamed).record.id);
});

const coded = (url, code) => patient({ extension: [{ url: US_CORE + url, valueCode: code }] });
const GENDER = "http://terminology.hl7.org/CodeSystem/v3-AdministrativeGender";

test("Patient/extension us-core-sex: its code typed by the system its value set gives it", () => {
  for (const code of ["248153007", "248152002", "184115007", "33791000087105"]) {
    assert.deepEqual(coded("us-core-sex", code).version["cascade:sex"], [`${code}^^${SNOMED}`]);
  }
});

test("Patient/extension us-core-sex: asked-declined says why there is no sex", () => {
  const made = coded("us-core-sex", "asked-declined");
  assert.equal(made.version["cascade:sex"], undefined);
  assert.deepEqual(made.absent, {
    "cascade:sex": "https://ns.cascadeprotocol.org/codes/data-absent-reason/asked-declined",
  });
});

test("Patient/extension us-core-birthsex: F and M are administrative gender codes", () => {
  for (const code of ["F", "M"]) {
    const made = coded("us-core-birthsex", code);
    assert.deepEqual(made.version["cascade:birthSex"], [`${code}^^${GENDER}`]);
    assert.equal(made.version["cascade:administrativeGender"], undefined);
  }
});

test("Patient/extension us-core-birthsex: ASKU, UNK and OTH say why there is no birth sex", () => {
  for (const code of ["ASKU", "UNK", "OTH"]) {
    const made = coded("us-core-birthsex", code);
    assert.equal(made.version["cascade:birthSex"], undefined);
    assert.deepEqual(made.absent, {
      "cascade:birthSex": `https://ns.cascadeprotocol.org/codes/nullflavor/${code}`,
    });
  }
});

test("Patient/extension us-core-sex: a code of no value set, a wrong JSON type and an empty one are reported", () => {
  assert.deepEqual(coded("us-core-sex", "female").notes["/extension/0/valueCode"], {
    "fhirr4:sexCodeNotMapped": "female",
  });
  assert.ok("fhirr4:elementNotRead" in coded("us-core-birthsex", 1).notes["/extension/0/valueCode"]);
  assert.ok("fhirr4:elementNotRead" in coded("us-core-sex", "").notes["/extension/0/valueCode"]);
});

test("Patient/gender is never read as sex or birth sex", () => {
  const made = patient({ gender: "female" });
  assert.equal(made.version["cascade:sex"], undefined);
  assert.equal(made.version["cascade:birthSex"], undefined);
});

// HL7 writes its two systems of absent values under other URIs too; each is read as the system itself.
const DAR = "http://terminology.hl7.org/CodeSystem/data-absent-reason";
const OTHER_URIS = [
  ["http://hl7.org/fhir/v3/NullFlavor", NULL_FLAVOR, "UNK"],
  ["urn:oid:2.16.840.1.113883.5.1008", NULL_FLAVOR, "UNK"],
  ["URN:OID:2.16.840.1.113883.5.1008", NULL_FLAVOR, "UNK"],
  ["http://hl7.org/fhir/data-absent-reason", DAR, "unknown"],
];
const ABSENCES = [
  ["race", (held) => category("us-core-race", { url: "ombCategory", valueCoding: held })],
  ["genderIdentity", (held) => identity({ coding: [held] })],
  ["maritalStatus", (held) => patient({ maritalStatus: { coding: [held] } })],
  ["language", (held) => patient({ communication: [{ language: { coding: [held] } }] })],
];
for (const [name, made] of ABSENCES) {
  test(`Patient/${name}: a null flavor or data absent reason under another URI is that system's`, () => {
    // Without the record's own names, which are the document's: each node is what it says.
    const said = ({ version: { id: _, "prov:specializationOf": __, ...version }, absent, notes, node }) => {
      const of = (value) => {
        if (!value.startsWith("ni:")) return value;
        const { id: _, ...held } = node(value);
        return Object.fromEntries(Object.entries(held).map(([term, values]) => [term, values.map(of)]));
      };
      return { absent, notes, version: Object.entries(version).map(([term, values]) => [term, values.map(of)]) };
    };
    for (const [uri, system, code] of OTHER_URIS) {
      assert.deepEqual(said(made({ system: uri, code })), said(made({ system, code })), uri);
    }
  });
}

test("Patient/generalPractitioner is a participant by generalPractitioner: its name and its practitioner", () => {
  const made = convert(change(source, "generalPractitioner", [{ reference: "Practitioner/p9", display: "Dr. Ana Reyes" }]), { facts });
  const participant = made.node(made.version["cascade:generalPractitioner"]);
  assert.deepEqual(participant["foaf:name"], ["Dr. Ana Reyes"]);
  assert.equal(participant["cascade:participantPractitioner"]?.length, 1);
});

test("Patient/managingOrganization links the organization's record", () => {
  const made = convert(change(source, "managingOrganization", { reference: "Organization/o9" }), { facts });
  assert.equal(made.version["cascade:managingOrganization"]?.length, 1);
});
