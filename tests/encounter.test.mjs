// How each field of a FHIR Encounter is carried: a test for each field, its name starting with the
// field. `bundle` holds a finished visit (entry 0) and what it names, all on the caller's server;
// a test that needs the visit to differ converts a copy with that one place changed.
import assert from "node:assert/strict";
import { test } from "node:test";
import { change, convert } from "./small-tests.mjs";

const facts = "fixtures/facts/meridian.ttl";
const SERVER = "https://fhir.meridian.example/api/FHIR/R4";
const ACT = "http://terminology.hl7.org/CodeSystem/v3-ActCode";
const ROLE_TYPE = "http://terminology.hl7.org/CodeSystem/v3-ParticipationType";
const SNOMED = "http://snomed.info/sct";
const entry = (resource) => ({ fullUrl: `${SERVER}/${resource.resourceType}/${resource.id}`, resource });

const visit = {
  resourceType: "Encounter",
  id: "visit-1",
  status: "finished",
  class: { system: ACT, code: "AMB" },
  type: [{ text: "Office visit", coding: [{ system: SNOMED, code: "185349003" }] }],
  subject: { reference: "Patient/pat-1" },
  participant: [
    {
      type: [{ coding: [{ system: ROLE_TYPE, code: "ATND" }] }],
      individual: { reference: "Practitioner/prac-1", display: "Dr. Tomas Brightwater" },
      period: { start: "2026-03-02", end: "2026-03-02" },
    },
  ],
  period: { start: "2026-03-02T09:00:00Z", end: "2026-03-02T09:30:00Z" },
  reasonCode: [{ text: "Cough" }],
  diagnosis: [{ condition: { reference: "Condition/cond-1" }, rank: 1 }],
  hospitalization: { dischargeDisposition: { text: "Home" } },
  location: [{ location: { reference: "Location/loc-1" } }, { location: { display: "Radiology" } }],
  serviceProvider: { reference: "Organization/org-1" },
  partOf: { reference: "Encounter/stay-1" },
};

const bundle = {
  resourceType: "Bundle",
  type: "collection",
  entry: [
    entry(visit),
    entry({ resourceType: "Practitioner", id: "prac-1", name: [{ family: "Brightwater", given: ["Tomas"] }] }),
    entry({ resourceType: "Location", id: "loc-1", name: "Larkspur Clinic, Room 3" }),
    entry({ resourceType: "Organization", id: "org-1", name: "Larkspur Clinic" }),
    entry({ resourceType: "Encounter", id: "stay-1", status: "in-progress", class: { system: ACT, code: "IMP" } }),
    entry({ resourceType: "Condition", id: "cond-1", subject: { reference: "Patient/pat-1" }, code: { text: "Cough" } }),
    entry(organization("org-2")),
  ],
};

function organization(id) {
  return { resourceType: "Organization", id, name: "Annex" };
}

const read = (document, at = "/entry/0") => convert(document, { at, facts });
const changed = (path, value) => read(change(bundle, `entry[0].resource.${path}`, value));
const made = read(bundle);
const { version, notes, node } = made;
const recordAt = (place) => read(bundle, place).version["prov:specializationOf"][0];
const nodes = (of, term) => (of.version[term] ?? []).map((id) => of.node(id));

test("Encounter/status is the workflowStatus, as written", () => {
  assert.deepEqual(version["cascade:workflowStatus"], ["finished"]);
  assert.equal(version["cascade:planned"], undefined);
});

test("Encounter/status that is no EncounterStatus code is reported, and no status carried", () => {
  const wrong = changed("status", "completed");
  assert.equal(wrong.version["cascade:workflowStatus"], undefined);
  assert.deepEqual(wrong.notes["/resource/status"], { "fhirr4:encounterStatusNotCarried": "completed" });
});

test("Encounter/status planned: planned, its start as plannedTime, no period, its end reported", () => {
  const planned = changed("status", "planned");
  assert.deepEqual(planned.version["cascade:workflowStatus"], ["planned"]);
  assert.deepEqual(planned.version["cascade:planned"], ["true^^xsd:boolean"]);
  assert.deepEqual(planned.version["cascade:plannedTime"], ["2026-03-02T09:00:00Z^^xsd:dateTime"]);
  assert.equal(planned.version["cascade:encounterPeriodStart"], undefined);
  assert.equal(planned.version["cascade:encounterPeriodEnd"], undefined);
  assert.deepEqual(planned.notes["/resource/period/end"], { "fhirr4:plannedVisitEndNotCarried": "2026-03-02T09:30:00Z" });
});

test("Encounter/status cancelled keeps the period", () => {
  const cancelled = changed("status", "cancelled");
  assert.deepEqual(cancelled.version["cascade:encounterPeriodStart"], ["2026-03-02T09:00:00Z^^xsd:dateTime"]);
  assert.equal(cancelled.version["cascade:planned"], undefined);
});

test("Encounter/period is the start and the end of the visit", () => {
  assert.deepEqual(version["cascade:encounterPeriodStart"], ["2026-03-02T09:00:00Z^^xsd:dateTime"]);
  assert.deepEqual(version["cascade:encounterPeriodEnd"], ["2026-03-02T09:30:00Z^^xsd:dateTime"]);
});

test("Encounter/period/end alone is the end alone", () => {
  const ended = changed("period", { end: "2026-03-02" });
  assert.equal(ended.version["cascade:encounterPeriodStart"], undefined);
  assert.deepEqual(ended.version["cascade:encounterPeriodEnd"], ["2026-03-02^^xsd:date"]);
});

test("Encounter/class is encounterClassCode, typed by its own system", () => {
  assert.deepEqual(version["cascade:encounterClassCode"], [`AMB^^${ACT}`]);
  const other = changed("class", { system: "http://example.org/classes", code: "WALKIN" });
  assert.deepEqual(other.version["cascade:encounterClassCode"], ["WALKIN^^http://example.org/classes"]);
});

test("Encounter/class that gives no code is reported", () => {
  const bare = changed("class", { display: "Ambulatory" });
  assert.equal(bare.version["cascade:encounterClassCode"], undefined);
  assert.deepEqual(bare.notes["/resource/class"], { "fhirr4:encounterClassNotCarried": "Ambulatory" });
});

test("Encounter/type is its words and its code", () => {
  assert.deepEqual(version["cascade:encounterTypeName"], ["Office visit"]);
  assert.deepEqual(version["cascade:encounterTypeCode"], ["http://snomed.info/id/185349003"]);
});

test("Encounter/reasonCode is the reason's words", () => {
  assert.deepEqual(version["cascade:reasonText"], ["Cough"]);
});

test("Encounter/hospitalization/dischargeDisposition is the discharge disposition's words", () => {
  assert.deepEqual(version["cascade:encounterDischargeDispositionText"], ["Home"]);
});

test("Encounter/diagnosis/condition links the condition's record", () => {
  assert.deepEqual(version["cascade:encounterDiagnosis"], [recordAt("/entry/5")]);
});

test("Encounter/diagnosis/condition that names a Procedure is reported, and no diagnosis", () => {
  const procedure = changed("diagnosis[0].condition.reference", "Procedure/proc-1");
  assert.equal(procedure.version["cascade:encounterDiagnosis"], undefined);
  assert.deepEqual(procedure.notes["/resource/diagnosis/0/condition/reference"], {
    "fhirr4:linkedRecordNotNamed": "Procedure/proc-1",
  });
});

test("Encounter/participant/individual is a participant: its name, its practitioner, its type and period", () => {
  const [participant, ...more] = nodes(made, "cascade:encounterParticipant");
  assert.equal(more.length, 0);
  assert.deepEqual(participant["foaf:name"], ["Dr. Tomas Brightwater"]);
  assert.deepEqual(participant["cascade:participantPractitioner"], [recordAt("/entry/1")]);
  assert.deepEqual(participant["cascade:participantTypeCode"], [`ATND^^${ROLE_TYPE}`]);
  assert.deepEqual(participant["cascade:participantPeriodStart"], ["2026-03-02^^xsd:date"]);
  assert.deepEqual(participant["cascade:participantPeriodEnd"], ["2026-03-02^^xsd:date"]);
});

test("Encounter/participant/individual with no display takes the Practitioner's name", () => {
  const bare = changed("participant[0].individual.display", undefined);
  assert.deepEqual(nodes(bare, "cascade:encounterParticipant")[0]["foaf:name"], ["Tomas Brightwater"]);
});

test("Encounter/participant of a period alone is no participant, and is reported", () => {
  const timed = changed("participant", [{ period: { start: "2026-03-02" } }]);
  assert.equal(timed.version["cascade:encounterParticipant"], undefined);
  assert.ok("fhirr4:participantNotCarried" in (timed.notes["/resource/participant/0"] ?? {}));
});

test("Encounter/participant/individual that is a RelatedPerson keeps its name and links no record", () => {
  const relative = changed("participant[0].individual", { reference: "RelatedPerson/rel-1", display: "Ana Reyes" });
  const [participant] = nodes(relative, "cascade:encounterParticipant");
  assert.deepEqual(participant["foaf:name"], ["Ana Reyes"]);
  assert.equal(participant["cascade:participantPractitioner"], undefined);
  assert.deepEqual(relative.notes["/resource/participant/0/individual/reference"], {
    "fhirr4:participantKindNotCarried": "RelatedPerson/rel-1",
  });
});

test("Encounter/location is the name of each place: the Location's, or the reference's display", () => {
  assert.deepEqual(version["cascade:locationName"], ["Larkspur Clinic, Room 3", "Radiology"]);
});

test("Encounter/serviceProvider is what the visit is attributed to, and no place", () => {
  assert.deepEqual(version["prov:wasAttributedTo"], [recordAt("/entry/3")]);
  const unplaced = changed("location", undefined);
  assert.equal(unplaced.version["cascade:locationName"], undefined);
});

test("Encounter/partOf names the stay the visit is part of", () => {
  assert.deepEqual(version["dcterms:isPartOf"], [recordAt("/entry/4")]);
  assert.equal(notes["/resource/partOf/reference"], undefined);
});

test("Encounter/participant/individual is read by the visit's own node", () => {
  assert.deepEqual(node(version["cascade:encounterParticipant"])["foaf:name"], ["Dr. Tomas Brightwater"]);
});

test("Encounter/partOf that names the visit itself is reported, however it is written", () => {
  for (const reference of ["Encounter/visit-1", `${SERVER}/Encounter/visit-1`, "Encounter/visit-1/_history/2"]) {
    const self = changed("partOf", { reference });
    assert.equal(self.version["dcterms:isPartOf"], undefined, reference);
    assert.deepEqual(self.notes["/resource/partOf/reference"], { "fhirr4:linkedRecordNotNamed": reference });
  }
  const urn = "urn:uuid:aaaaaaaa-1111-4111-8111-111111111111";
  const held = change(change(bundle, "entry[0].fullUrl", urn), "entry[0].resource.partOf", { reference: urn });
  assert.equal(read(held).version["dcterms:isPartOf"], undefined);
});

test("Encounter/period of a planned visit that says why its start is absent says so of plannedTime", () => {
  const reason = { extension: [{ url: "http://hl7.org/fhir/StructureDefinition/data-absent-reason", valueCode: "unknown" }] };
  const planned = read(change(change(bundle, "entry[0].resource.status", "planned"), "entry[0].resource.period", { _start: reason, _end: reason }));
  assert.deepEqual(planned.absent, { "cascade:plannedTime": "https://ns.cascadeprotocol.org/codes/data-absent-reason/unknown" });
  assert.ok("fhirr4:plannedVisitEndNotCarried" in (planned.notes["/resource/period/_end"] ?? {}));
});
