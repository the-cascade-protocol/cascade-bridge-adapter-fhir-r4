//! The rules FHIR alone needs.

use crate::reference::{self, PatientBases, Server, Written};
use crate::values::read_date;
use crate::{regex, text, FROM_DOCUMENT, FROM_SERVER};
use cascade_convert::rules::{as_text, items, member};
use cascade_convert::term::{self, Term};
use cascade_convert::{
    literal, normalised_base_url, record_name, write, Ctx, Held, Make, Out, Params, Reads, Rule,
    Subject,
};
use regex::Regex;
use serde_json::Value;
use std::collections::HashSet;
use std::sync::LazyLock;

const DATE_NOT_CARRIED: &str =
    "https://ns.cascadeprotocol.org/adapter/fhir-r4/v1-draft#dateNotCarried";
const NOT_TO_A_PATIENT: &str =
    "https://ns.cascadeprotocol.org/adapter/fhir-r4/v1-draft#referenceNotToAPatient";
const NOT_HELD: &str = "https://ns.cascadeprotocol.org/adapter/fhir-r4/v1-draft#referenceNotHeld";
const RELATIVE_UNDEFINED: &str =
    "https://ns.cascadeprotocol.org/adapter/fhir-r4/v1-draft#referenceRelativeUndefined";
const BASE_REFUSED: &str =
    "https://ns.cascadeprotocol.org/adapter/fhir-r4/v1-draft#referenceBaseRefused";
const ANOTHER_SERVER: &str =
    "https://ns.cascadeprotocol.org/adapter/fhir-r4/v1-draft#referenceToAnotherServer";
const WITHOUT_SERVER: &str =
    "https://ns.cascadeprotocol.org/adapter/fhir-r4/v1-draft#referenceWithoutServer";

pub(crate) fn named(name: &str) -> Option<Make> {
    Some(match name {
        "patient-reference" => PatientReference::make,
        "patient-name" => PatientName::make,
        "record-reference" => RecordReference::make,
        "record-link" => RecordLink::make,
        "specimen-collected" => SpecimenCollected::make,
        "business-identifier" => BusinessIdentifier::make,
        "repeated-id" => RepeatedId::make,
        "other-fhir-version" => OtherFhirVersion::make,
        "document-created" => DocumentCreated::make,
        "extension-date" => ExtensionDate::make,
        other => {
            return crate::observation::named(other)
                .or_else(|| crate::medication::named(other))
                .or_else(|| crate::report::named(other))
                .or_else(|| crate::organization::named(other))
                .or_else(|| crate::genomics::named(other))
                .or_else(|| crate::allergy::named(other))
                .or_else(|| crate::fields::named(other))
        }
    })
}

/// The time a Bundle says it was made, and the place of the one record that states it of the
/// document.
pub(crate) struct Created {
    pub(crate) by: String,
    pub(crate) time: Term,
}

/// **document-created.** The Bundle's `timestamp`, as the time the document was made, stated of
/// the document by the one record that holds it. The Bundle is read when its records are found.
struct DocumentCreated {
    predicate: String,
}

impl DocumentCreated {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(DocumentCreated {
            predicate: row.predicate()?,
        }))
    }
}

impl Rule for DocumentCreated {
    fn reads(&self) -> Reads<'_> {
        Reads::Nothing
    }

    fn apply<'t>(&'t self, _: &Value, _: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        if let Some(created) = ctx.index.kept::<Created>() {
            if created.by == ctx.record.place {
                out.write_on(Subject::Document, &self.predicate, created.time.clone());
            }
        }
    }
}

/// **patient-reference.** The patient a version is about, named as that Patient's record is
/// named.
///
/// - A `urn:uuid:` names the one Patient this document holds under it, by where that stands.
/// - `Patient/<id>` names the Patient of that id on the server the caller says the document came
///   from. FHIR gives it no meaning where the record's own entry, or a Patient of that id, is
///   held under a `urn:uuid:`. Where the caller names no server, written alone from an entry
///   with no `fullUrl`, it names the one Patient the document holds with that id and no
///   `fullUrl`; none held, or the id held more than once under any keys, it names none.
/// - An absolute URL ending `/Patient/<id>` names the Patient of that id on the server before
///   it, as every Bridge writes a server's base: scheme and host in lower case, a default port
///   dropped, dot segments resolved. A base that carries userinfo, a query or a fragment is
///   refused. Where the caller names no server, it names the one Patient the document holds
///   with that id and no `fullUrl`, provided the document holds that id once and every absolute
///   Patient reference of the document is written after that one base; otherwise it names none.
/// - `/_history/<version>` after any of them is not read.
///
/// What names no Patient is refused at the reference, holding it. A reference relative to a
/// server, of any type, is also reported where the caller named no server.
struct PatientReference {
    predicate: String,
}

impl PatientReference {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(PatientReference {
            predicate: row.predicate()?,
        }))
    }
}

impl Rule for PatientReference {
    fn apply<'t>(&'t self, value: &Value, pointer: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let Some(reference) = value.as_str() else {
            return;
        };
        let holding = || Some(term::text(reference));
        let written = reference::read(reference);
        let alone = matches!(&written, Written::Typed(typed) if typed.base.is_none());
        let mut linked = false;
        match written {
            Written::Urn(urn) => {
                let mut patients = ctx.index.under(urn).filter(|held| held.kind == "Patient");
                match (patients.next(), patients.next()) {
                    (Some(patient), None) => {
                        out.write(&self.predicate, term::iri(document_name(ctx, patient)));
                    }
                    _ if ctx.index.under(urn).next().is_some() => {
                        out.refuse(NOT_TO_A_PATIENT, pointer, holding())
                    }
                    _ => out.refuse(NOT_HELD, pointer, holding()),
                }
            }
            Written::Typed(typed) if typed.kind == "Patient" => {
                let in_document = || reference::held_without_url(ctx, "Patient", typed.id);
                let no_server = ctx.source.facts.server().is_none();
                match typed.server(ctx) {
                    Server::Named(server) => {
                        let name = record_name(FROM_SERVER, &[&server, "Patient", typed.id]);
                        out.write(&self.predicate, term::iri(name));
                    }
                    Server::Another => {
                        let patient = typed
                            .base
                            .and_then(|base| normalised_base_url(base).ok())
                            .filter(|base| {
                                no_server
                                    && ctx
                                        .index
                                        .kept::<PatientBases>()
                                        .is_some_and(|bases| bases.only(base))
                            })
                            .and_then(|_| in_document());
                        match patient {
                            Some(patient) => {
                                linked = true;
                                out.write(&self.predicate, term::iri(document_name(ctx, patient)));
                            }
                            None => out.refuse(ANOTHER_SERVER, pointer, holding()),
                        }
                    }
                    Server::Undefined => out.refuse(RELATIVE_UNDEFINED, pointer, holding()),
                    Server::BaseRefused => out.refuse(BASE_REFUSED, pointer, holding()),
                    Server::Unknown => {
                        let from_entry_without_url = text(ctx.record.envelope, "fullUrl").is_none();
                        if let Some(patient) = in_document().filter(|_| from_entry_without_url) {
                            linked = true;
                            out.write(&self.predicate, term::iri(document_name(ctx, patient)));
                        }
                    }
                }
            }
            _ => out.refuse(NOT_TO_A_PATIENT, pointer, holding()),
        }
        if alone && ctx.source.facts.server().is_none() && !linked {
            out.refuse(WITHOUT_SERVER, pointer, holding());
        }
    }
}

/// The name of the record of a resource the document holds, by where it stands.
fn document_name(ctx: &Ctx, held: &Held) -> String {
    record_name(FROM_DOCUMENT, &[ctx.source.name, &held.selector])
}

const NAME_REPEATED: &str =
    "https://ns.cascadeprotocol.org/adapter/fhir-r4/v1-draft#patientNameRepeated";
const FAMILY_NAME: &str = "http://xmlns.com/foaf/0.1/familyName";
const GIVEN_NAME: &str = "http://xmlns.com/foaf/0.1/givenName";
const NAME: &str = "http://xmlns.com/foaf/0.1/name";

/// **patient-name.** One name is carried: the first whose `use` is `official`, else the first,
/// among the names that say anything. Its family is `foaf:familyName`, its first given name
/// `foaf:givenName`, its text `foaf:name`. A later given name is refused at itself; every other
/// name that says anything is refused whole, holding its text, else its family.
struct PatientName;

impl PatientName {
    fn make(_: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(PatientName))
    }
}

/// A member's text where it is more than white space.
pub(crate) fn said(value: Option<&Value>) -> Option<&Value> {
    value.filter(|value| as_text(value).is_some_and(|text| !text.trim().is_empty()))
}

fn givens(name: &Value) -> impl Iterator<Item = (usize, &Value)> {
    items(member(name, "given"))
        .iter()
        .enumerate()
        .filter(|(_, given)| said(Some(given)).is_some())
}

impl Rule for PatientName {
    fn reads(&self) -> Reads<'_> {
        Reads::Members(&["use", "text", "family", "given"])
    }

    fn apply<'t>(&'t self, names: &Value, pointer: &str, _: &Ctx, out: &mut Out<'_, 't>) {
        let names = items(Some(names));
        let says_anything = |name: &Value| {
            said(member(name, "family")).is_some()
                || said(member(name, "text")).is_some()
                || givens(name).next().is_some()
        };
        let official =
            |name: &Value| member(name, "use").and_then(Value::as_str) == Some("official");
        let saying = || {
            names
                .iter()
                .enumerate()
                .filter(|(_, name)| says_anything(name))
        };
        let carried = saying()
            .find(|(_, name)| official(name))
            .or_else(|| saying().next())
            .map(|(place, _)| place);
        for (place, name) in saying() {
            if Some(place) != carried {
                let holding = member(name, "text")
                    .or_else(|| member(name, "family"))
                    .and_then(literal);
                out.refuse(NAME_REPEATED, &format!("{pointer}/{place}"), holding);
                continue;
            }
            if let Some(family) = said(member(name, "family")).and_then(literal) {
                out.write(FAMILY_NAME, family);
            }
            if let Some(text) = said(member(name, "text")).and_then(literal) {
                out.write(NAME, text);
            }
            for (nth, (given_place, given)) in givens(name).enumerate() {
                match (nth, literal(given)) {
                    (0, Some(given)) => out.write(GIVEN_NAME, given),
                    (_, holding) => out.refuse(
                        NAME_REPEATED,
                        &format!("{pointer}/{place}/given/{given_place}"),
                        holding,
                    ),
                }
            }
        }
    }
}

/// **record-reference.** The record a reference names, of the row's `type`, as
/// [`reference::record`] names it. Any other reference names none and is refused at the
/// reference, holding it.
struct RecordReference {
    predicate: String,
    target: String,
    gap: String,
}

impl RecordReference {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(RecordReference {
            predicate: row.predicate()?,
            target: row.text("type")?,
            gap: row.gap()?,
        }))
    }
}

impl Rule for RecordReference {
    fn apply<'t>(&'t self, value: &Value, pointer: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let Some(written) = value.as_str() else {
            return;
        };
        match reference::record(written, &self.target, &|_| true, ctx) {
            Some(name) => out.write(&self.predicate, term::iri(name)),
            None => out.refuse(&self.gap, pointer, Some(term::text(written))),
        }
    }
}

/// The record places of a document, for a link to a resource the document holds.
pub(crate) struct Records(pub(crate) HashSet<String>);

/// Whether what a `#` or `urn:uuid:` reference names is a record, and not a resource of a kind
/// with no table, which the link would not resolve to. Any other reference is taken as naming one.
fn is_record(written: &str, ctx: &Ctx) -> bool {
    let Some(records) = ctx.index.kept::<Records>() else {
        return true;
    };
    match reference::read(written) {
        Written::Contained(id) => crate::contained(crate::top_of(ctx.record))
            .iter()
            .filter(|(_, held)| text(held, "id") == Some(id))
            .any(|(inside, _)| {
                let step = if ctx.record.step.starts_with("/resource") {
                    "/resource"
                } else {
                    ""
                };
                records
                    .0
                    .contains(&format!("{}{step}{inside}", ctx.record.selector))
            }),
        Written::Urn(urn) => {
            reference::entry(ctx, urn).is_some_and(|held| records.0.contains(&held.selector))
        }
        _ => true,
    }
}

/// What a link to a record is read as: the types it may name (`*` is any), the predicate it is
/// written as and the gap a Reference that names no such record is reported under.
#[derive(Clone, Copy)]
pub(crate) struct Link<'t, 'g> {
    pub types: &'g [&'g str],
    pub predicate: &'t str,
    pub gap: &'g str,
}

/// The record a Reference names, of one of its link's types, as [`reference::record`] names
/// it, whether or not the document holds it, written on `on`. One that names no
/// such record is refused at its `reference`, holding it; a `#` or `urn:uuid:` one that names a
/// resource that is no record is refused so too. A Reference with no `reference`, and a value
/// that is no object, at itself, holding its display, else its identifier's value. Whether it was
/// written.
pub(crate) fn link<'t>(
    value: &Value,
    at: &str,
    to: Link<'t, '_>,
    on: Subject,
    ctx: &Ctx,
    out: &mut Out<'_, 't>,
) -> bool {
    let Link {
        types,
        predicate,
        gap,
    } = to;
    let Some(written) = member(value, "reference").and_then(Value::as_str) else {
        if let Some(held) = member(value, "reference") {
            out.refuse(gap, &format!("{at}/reference"), literal(held));
            return false;
        }
        let words = member(value, "display")
            .or_else(|| member(value, "identifier").and_then(|held| member(held, "value")))
            .and_then(literal)
            .or_else(|| literal(value));
        out.refuse(gap, at, words);
        return false;
    };
    let kind = match reference::read(written) {
        Written::Typed(typed) => Some(typed.kind.to_owned()),
        Written::Urn(urn) => reference::entry(ctx, urn).map(|held| held.kind.to_owned()),
        Written::Contained(id) => crate::contained(crate::top_of(ctx.record))
            .iter()
            .find(|(_, held)| text(held, "id") == Some(id))
            .and_then(|(_, held)| text(held, "resourceType").map(str::to_owned)),
        Written::Other => None,
    };
    let name = kind
        .filter(|kind| types.iter().any(|one| *one == "*" || one == kind))
        .filter(|_| is_record(written, ctx))
        .and_then(|kind| {
            let is =
                |resource: &Value| kind != "DocumentReference" || crate::report::is_note(resource);
            reference::record(written, &kind, &is, ctx)
        });
    match name {
        Some(name) => {
            out.write_on(on, predicate, term::iri(name));
            true
        }
        None => {
            let at = format!("{at}/reference");
            out.refuse(gap, &at, Some(term::text(written)));
            false
        }
    }
}

/// **record-link.** A Reference to a record of one of the row's `types`, as [`link`] reads one.
struct RecordLink {
    predicate: String,
    types: Vec<String>,
    gap: String,
}

impl RecordLink {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(RecordLink {
            predicate: row.predicate()?,
            types: row
                .text("types")?
                .split_whitespace()
                .map(str::to_owned)
                .collect(),
            gap: row.gap()?,
        }))
    }
}

impl Rule for RecordLink {
    fn reads(&self) -> Reads<'_> {
        Reads::Members(&["reference"])
    }

    fn apply<'t>(&'t self, value: &Value, pointer: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let types: Vec<&str> = self.types.iter().map(String::as_str).collect();
        let to = Link {
            types: &types,
            predicate: &self.predicate,
            gap: &self.gap,
        };
        link(value, pointer, to, Subject::Version, ctx, out);
    }
}

/// **specimen-collected.** When a specimen was collected, `collection.collected[x]`: its
/// `collectedDateTime`, else the start of its `collectedPeriod`, whose end is refused under the
/// row's gap, as is a `collection` or a `collectedPeriod` that is no object. A specimen that states both is not valid R4: each is refused and neither is read.
struct SpecimenCollected {
    predicate: String,
    gap: String,
}

impl SpecimenCollected {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(SpecimenCollected {
            predicate: row.predicate()?,
            gap: row.gap()?,
        }))
    }
}

impl Rule for SpecimenCollected {
    fn reads(&self) -> Reads<'_> {
        Reads::Members(&[
            "collection/collectedDateTime",
            "collection/collectedPeriod/start",
            "collection/collectedPeriod/end",
        ])
    }

    fn apply<'t>(&'t self, resource: &Value, pointer: &str, _: &Ctx, out: &mut Out<'_, 't>) {
        let collection = member(resource, "collection");
        if let Some(held) = collection.filter(|held| !held.is_object()) {
            let at = format!("{pointer}/collection");
            out.refuse(&self.gap, &at, literal(held));
            return;
        }
        let moment = collection.and_then(|held| member(held, "collectedDateTime"));
        let period = collection.and_then(|held| member(held, "collectedPeriod"));
        if let Some(held) = period.filter(|held| !held.is_object()) {
            let at = format!("{pointer}/collection/collectedPeriod");
            out.refuse(&self.gap, &at, literal(held));
        }
        let bound = |name: &str| {
            let time = period.and_then(|period| member(period, name))?;
            Some((format!("{pointer}/collection/collectedPeriod/{name}"), time))
        };
        let moment = moment.map(|time| (format!("{pointer}/collection/collectedDateTime"), time));
        if moment.is_some() && period.is_some() {
            for (at, time) in moment.into_iter().chain(bound("start")).chain(bound("end")) {
                out.refuse(&self.gap, &at, literal(time));
            }
            return;
        }
        let collected: Vec<(String, &Value)> =
            moment.or_else(|| bound("start")).into_iter().collect();
        write_one_time(&self.predicate, &self.gap, &collected, out);
        if let Some((at, end)) = bound("end") {
            out.refuse(&self.gap, &at, literal(end));
        }
    }
}

pub(crate) const NPI_OID: &str = "urn:oid:2.16.840.1.113883.4.6";
pub(crate) const NPI: &str = "http://hl7.org/fhir/sid/us-npi";
pub(crate) const RFC_3986: &str = "urn:ietf:rfc:3986";
static ABSOLUTE_URI: LazyLock<Regex> = LazyLock::new(|| regex(r"^[A-Za-z][A-Za-z0-9+.-]*:"));

/// A text beginning `prefix`, in any case, with the prefix in lower case.
fn folded_prefix(text: &str, prefix: &str) -> Option<String> {
    let head = text.get(..prefix.len())?;
    head.eq_ignore_ascii_case(prefix)
        .then(|| format!("{prefix}{}", &text[prefix.len()..]))
}

/// An identifier's system as the datatype its value is typed by: `urn:oid:` in lower case, a
/// `urn:uuid:` wholly so, and the NPI's OID as the NPI's URI.
pub(crate) fn identifier_type(system: &str) -> String {
    let folded = folded_prefix(system, "urn:oid:")
        .or_else(|| folded_prefix(system, "urn:uuid:").map(|uuid| uuid.to_lowercase()))
        .unwrap_or_else(|| system.to_owned());
    if folded == NPI_OID {
        NPI.to_owned()
    } else {
        folded
    }
}

/// An identifier with a value, as it is carried: the value typed by its system. A `urn:oid:`
/// system is in lower case, a `urn:uuid:` one wholly so, and the NPI's OID is the NPI's URI. A
/// value of the system `urn:ietf:rfc:3986` that is a `urn:uuid:` is in lower case, and one that
/// is a `urn:oid:` has that in lower case. With no system, or one that is no absolute URI, the
/// value is a plain string; a system no IRI may be gives nothing.
pub(crate) fn carried_identifier(identifier: &Value) -> Option<Term> {
    let value = text(identifier, "value").filter(|value| !value.is_empty())?;
    let Some(system) = text(identifier, "system").filter(|system| ABSOLUTE_URI.is_match(system))
    else {
        return Some(term::text(value));
    };
    let text = if system == RFC_3986 {
        folded_prefix(value, "urn:uuid:")
            .map(|uuid| uuid.to_lowercase())
            .or_else(|| folded_prefix(value, "urn:oid:"))
            .unwrap_or_else(|| value.to_owned())
    } else {
        value.to_owned()
    };
    let datatype = identifier_type(system);
    term::is_iri(&datatype).then(|| term::typed(text, datatype))
}

/// **business-identifier.** An identifier with a value, as [`carried_identifier`] writes it.
/// With `many`, the value is the list of them, and one that is not carried is refused: no object,
/// a value that is no string or is blank, or a system no IRI may be. With `system: required`,
/// only an identifier whose system is an absolute URI is carried: one with none is refused.
struct BusinessIdentifier {
    predicate: String,
    many: bool,
    system_required: bool,
    gap: String,
}

impl BusinessIdentifier {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(BusinessIdentifier {
            predicate: row.predicate()?,
            many: row.optional("many").is_some(),
            system_required: row.optional("system").is_some(),
            gap: row.gap()?,
        }))
    }
}

impl Rule for BusinessIdentifier {
    fn reads(&self) -> Reads<'_> {
        Reads::Members(&["system", "value"])
    }

    fn apply<'t>(&'t self, value: &Value, pointer: &str, _: &Ctx, out: &mut Out<'_, 't>) {
        if !self.many {
            if let Some(carried) = carried_identifier(value) {
                out.write(&self.predicate, carried);
            }
            return;
        }
        let listed = crate::fields::listed(value, pointer, &self.gap, out);
        for (place, identifier) in listed.iter().enumerate() {
            let at = format!("{pointer}/{place}");
            let stated = member(identifier, "value");
            let given = stated
                .and_then(Value::as_str)
                .filter(|given| !given.trim().is_empty());
            let typed = text(identifier, "system").is_some_and(|one| ABSOLUTE_URI.is_match(one));
            let carried = given
                .filter(|_| typed || !self.system_required)
                .and_then(|_| carried_identifier(identifier));
            match carried {
                Some(carried) => out.write(&self.predicate, carried),
                None => {
                    let held = stated
                        .or_else(|| member(identifier, "system"))
                        .and_then(literal)
                        .or_else(|| literal(identifier));
                    out.refuse(&self.gap, &at, held);
                }
            }
        }
    }
}

const ID_REPEATED: &str =
    "https://ns.cascadeprotocol.org/adapter/fhir-r4/v1-draft#resourceIdRepeated";

const REPORTED_WHEN_REPEATED: [&str; 11] = [
    "AllergyIntolerance",
    "Condition",
    "Immunization",
    "Procedure",
    "Patient",
    "MedicationRequest",
    "MedicationStatement",
    "MedicationDispense",
    "Observation",
    "Organization",
    "Specimen",
];

/// **repeated-id.** A top resource whose type and id another top resource has is reported at
/// its id, and one whose entry's `urn:uuid:` `fullUrl` another entry has, at the `fullUrl`.
struct RepeatedId;

impl RepeatedId {
    fn make(_: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(RepeatedId))
    }
}

impl Rule for RepeatedId {
    fn apply<'t>(&'t self, resource: &Value, pointer: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let record = ctx.record;
        let kind = text(resource, "resourceType").unwrap_or_default();
        if record.step.contains("/contained/") || !REPORTED_WHEN_REPEATED.contains(&kind) {
            return;
        }
        let elsewhere = |held: &cascade_convert::Held| held.selector != record.selector;
        if let (Some(kind), Some(id)) = (text(resource, "resourceType"), text(resource, "id")) {
            if ctx
                .index
                .under(&crate::reference::key(kind, id))
                .any(elsewhere)
            {
                out.refuse(ID_REPEATED, &format!("{pointer}/id"), Some(term::text(id)));
            }
        }
        if let Some(url) =
            text(record.envelope, "fullUrl").filter(|url| url.starts_with("urn:uuid:"))
        {
            if ctx.index.under(url).any(elsewhere) {
                out.refuse_beside(ID_REPEATED, "/fullUrl", Some(term::text(url)));
            }
        }
    }
}

/// **other-fhir-version.** Nothing is written; the document is reported under the row's gap,
/// holding each FHIR version its caller says it is of that is not R4.
struct OtherFhirVersion {
    gap: String,
}

impl OtherFhirVersion {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(OtherFhirVersion { gap: row.gap()? }))
    }
}

impl Rule for OtherFhirVersion {
    fn reads(&self) -> Reads<'_> {
        Reads::Nothing
    }

    fn apply<'t>(&'t self, _: &Value, pointer: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        for stated in crate::other_versions(ctx.source) {
            out.refuse(&self.gap, pointer, Some(term::text(stated)));
        }
    }
}

/// The one time of these, each where it stands, as `predicate`; or each reported under
/// `differs` where they differ by what is written, and none carried. One that is no date is
/// refused.
pub(crate) fn write_one_time<'t>(
    predicate: &'t str,
    differs: &str,
    times: &[(String, &Value)],
    out: &mut Out<'_, 't>,
) {
    if times.windows(2).any(|pair| pair[0].1 != pair[1].1) {
        for (at, time) in times {
            out.refuse(differs, at, literal(time));
        }
        return;
    }
    let Some((at, time)) = times.first() else {
        return;
    };
    let Some((read, padded)) = time.as_str().and_then(read_date) else {
        out.refuse(DATE_NOT_CARRIED, at, literal(time));
        return;
    };
    out.write(predicate, read);
    if padded {
        write::padded_time(predicate, time.as_str().unwrap_or_default(), out);
    }
}

/// **extension-date.** The `valueDateTime` of the resource's extensions of the row's `url`, as
/// the row's predicate. Times that differ are each reported under `differs` and none is carried.
/// An extension of the URL with no `valueDateTime` is reported under `empty`, holding the URL.
struct ExtensionDate {
    predicate: String,
    url: String,
    differs: String,
    empty: String,
}

impl ExtensionDate {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        let url = row.text("url")?;
        let mut need = |name: &str| {
            row.optional_iri(name)
                .ok_or_else(|| format!("the rule extension-date needs `{name}`"))
        };
        let differs = need("differs")?;
        let empty = need("empty")?;
        Ok(Box::new(ExtensionDate {
            predicate: row.predicate()?,
            url,
            differs,
            empty,
        }))
    }
}

impl Rule for ExtensionDate {
    fn reads(&self) -> Reads<'_> {
        Reads::Members(&[])
    }

    fn apply<'t>(&'t self, resource: &Value, pointer: &str, _: &Ctx, out: &mut Out<'_, 't>) {
        let extensions = items(member(resource, "extension"));
        let mut times: Vec<(String, &Value)> = Vec::new();
        for (place, extension) in extensions.iter().enumerate() {
            if member(extension, "url").and_then(Value::as_str) != Some(self.url.as_str()) {
                continue;
            }
            let at = format!("{pointer}/extension/{place}");
            match member(extension, "valueDateTime") {
                Some(time) => times.push((format!("{at}/valueDateTime"), time)),
                None => out.refuse(&self.empty, &at, Some(term::text(self.url.as_str()))),
            }
        }
        // Only where every extension was read: what is read is told by member names, so saying
        // one was would hide every other.
        if times.len() == extensions.len() && !times.is_empty() {
            out.carried(&format!("{pointer}/extension"));
        }
        write_one_time(&self.predicate, &self.differs, &times, out);
    }
}
