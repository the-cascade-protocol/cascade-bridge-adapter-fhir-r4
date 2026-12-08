//! The rules FHIR alone needs.

use crate::{
    contained, source_version, text, top_name, top_of, CONTAINED, FROM_DOCUMENT, FROM_SERVER,
};
use cascade_convert::rules::{as_text, items, member};
use cascade_convert::term::{self, Term};
use cascade_convert::{literal, record_name, Ctx, Make, Out, Params, Reads, Rule};
use regex::Regex;
use serde_json::Value;
use std::sync::LazyLock;

const CATEGORY_REPEATED: &str =
    "https://ns.cascadeprotocol.org/adapter/fhir-r4/v1-draft#conditionOrAllergyCategoryRepeated";
const NOT_TO_A_PATIENT: &str =
    "https://ns.cascadeprotocol.org/adapter/fhir-r4/v1-draft#referenceNotToAPatient";
const NOT_HELD: &str = "https://ns.cascadeprotocol.org/adapter/fhir-r4/v1-draft#referenceNotHeld";
const RELATIVE_UNDEFINED: &str =
    "https://ns.cascadeprotocol.org/adapter/fhir-r4/v1-draft#referenceRelativeUndefined";
const BASE_REFUSED: &str =
    "https://ns.cascadeprotocol.org/adapter/fhir-r4/v1-draft#referenceBaseRefused";
const WITHOUT_SERVER: &str =
    "https://ns.cascadeprotocol.org/adapter/fhir-r4/v1-draft#referenceWithoutServer";

pub(crate) fn named(name: &str) -> Option<Make> {
    Some(match name {
        "first-category-in-system" => FirstCategoryInSystem::make,
        "patient-reference" => PatientReference::make,
        "patient-name" => PatientName::make,
        "most-severe" => MostSevere::make,
        "record-reference" => RecordReference::make,
        "business-identifier" => BusinessIdentifier::make,
        "repeated-id" => RepeatedId::make,
        "other-fhir-version" => OtherFhirVersion::make,
        other => {
            return crate::observation::named(other)
                .or_else(|| crate::medication::named(other))
                .or_else(|| crate::report::named(other))
                .or_else(|| crate::organization::named(other))
                .or_else(|| crate::genomics::named(other))
        }
    })
}

/// **first-category-in-system.** The codings of the row's system in the first category that has
/// one are carried. Every other category is refused, holding the code of its first coding, else
/// its text: as repeated where some category was carried, and under the row's gap where none was.
struct FirstCategoryInSystem {
    predicate: String,
    system: String,
    /// The gap of a category where none is of the system.
    outside: String,
}

impl FirstCategoryInSystem {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(FirstCategoryInSystem {
            predicate: row.predicate()?,
            system: row.text("system")?,
            outside: row.gap()?,
        }))
    }

    fn codes(&self, category: &Value) -> Vec<Term> {
        items(member(category, "coding"))
            .iter()
            .filter(|coding| {
                member(coding, "system").and_then(Value::as_str) == Some(self.system.as_str())
            })
            .filter_map(|coding| member(coding, "code").and_then(literal))
            .collect()
    }
}

impl Rule for FirstCategoryInSystem {
    fn reads(&self) -> Reads<'_> {
        Reads::Members(&["coding/system", "coding/code"])
    }

    fn apply<'t>(&'t self, categories: &Value, pointer: &str, _: &Ctx, out: &mut Out<'_, 't>) {
        let categories = items(Some(categories));
        let carried = categories
            .iter()
            .position(|category| !self.codes(category).is_empty());
        for (place, category) in categories.iter().enumerate() {
            if Some(place) == carried {
                for code in self.codes(category) {
                    out.write(&self.predicate, code);
                }
                continue;
            }
            let gap = if carried.is_some() {
                CATEGORY_REPEATED
            } else {
                &self.outside
            };
            let holding = items(member(category, "coding"))
                .first()
                .and_then(|coding| member(coding, "code"))
                .and_then(literal)
                .or_else(|| member(category, "text").and_then(literal));
            out.refuse(gap, &format!("{pointer}/{place}"), holding);
        }
    }
}

static HISTORY: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"/_history/[A-Za-z0-9.-]{1,64}$").expect("a regular expression"));
static RELATIVE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^Patient/[A-Za-z0-9.-]{1,64}$").expect("a regular expression"));
static ABSOLUTE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"^[A-Za-z][A-Za-z0-9+.-]*://[^/]+(/.*)?/Patient/[A-Za-z0-9.-]{1,64}$")
        .expect("a regular expression")
});
static BEFORE_PATIENT: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"/+Patient/[A-Za-z0-9.-]{1,64}$").expect("a regular expression"));
static BASE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
        r"^([A-Za-z][A-Za-z0-9+.-]*)://([A-Za-z0-9._~!$&'()*+,;=-]+|\[[0-9A-Fa-f:.]+\])(?::([0-9]*))?((?:/[A-Za-z0-9._~!$&'()*+,;=:@-]*)*)$",
    )
    .expect("a regular expression")
});

/// The server a reference's base names: scheme and host in lower case, a default port and a
/// port's leading zeros dropped, the path as written. None for a base that is more than scheme,
/// host, port and a path of plain segments, has a dot segment, a bracketed host that is no IPv6
/// address, or a port above 65535.
pub(crate) fn server_of(base: &str) -> Option<String> {
    let parts = BASE.captures(base)?;
    let (scheme, host, path) = (parts[1].to_lowercase(), parts[2].to_lowercase(), &parts[4]);
    if path
        .split('/')
        .any(|segment| segment == "." || segment == "..")
    {
        return None;
    }
    if let Some(address) = host.strip_prefix('[') {
        address
            .trim_end_matches(']')
            .parse::<std::net::Ipv6Addr>()
            .ok()?;
    }
    let port = parts.get(3).map_or("", |port| port.as_str());
    let significant = port.trim_start_matches('0');
    if significant.len() > 5 || significant.parse::<u32>().is_ok_and(|port| port > 65535) {
        return None;
    }
    let port = match (port, significant) {
        ("", _) => String::new(),
        (_, "") => ":0".to_owned(),
        (_, "443") if scheme == "https" => String::new(),
        (_, "80") if scheme == "http" => String::new(),
        (_, port) => format!(":{port}"),
    };
    Some(format!("{scheme}://{host}{port}{path}"))
}

static TO_A_SERVER: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"^[A-Z][A-Za-z]+/[A-Za-z0-9.-]{1,64}(/_history/[A-Za-z0-9.-]{1,64})?$")
        .expect("a regular expression")
});

/// **patient-reference.** The patient a version is about, named as that Patient's record is
/// named.
///
/// - A `urn:uuid:` names the one Patient this document holds under it, by where that stands.
/// - `Patient/<id>` names the Patient of that id on the server the caller says the document came
///   from. FHIR gives it no meaning where the record's own entry, or a Patient of that id, is
///   held under a `urn:uuid:`.
/// - An absolute URL ending `/Patient/<id>` names the Patient of that id on the server before
///   it: scheme and host in lower case, a default port dropped. A base that carries userinfo, a
///   query, an encoding or a dot segment is refused.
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
        let server = ctx.source.facts.server();
        if reference.starts_with("urn:uuid:") {
            let mut patients = ctx
                .index
                .at_url(reference)
                .filter(|held| held.resource_type == "Patient");
            match (patients.next(), patients.next()) {
                (Some(patient), None) => {
                    let name = record_name(FROM_DOCUMENT, &[ctx.source.name, &patient.selector]);
                    out.write(&self.predicate, term::iri(name));
                }
                _ if ctx.index.at_url(reference).next().is_some() => {
                    out.refuse(NOT_TO_A_PATIENT, pointer, holding())
                }
                _ => out.refuse(NOT_HELD, pointer, holding()),
            }
        } else {
            let unversioned = HISTORY.replace(reference, "");
            let relative = RELATIVE.is_match(&unversioned);
            let id = unversioned.rsplit('/').next().unwrap_or_default();
            let own_url = member(ctx.record.envelope, "fullUrl")
                .and_then(Value::as_str)
                .unwrap_or_default();
            let undefined = relative
                && (own_url.starts_with("urn:uuid:")
                    || ctx
                        .index
                        .of_type_and_id("Patient", id)
                        .any(|held| held.url.is_some_and(|url| url.starts_with("urn:uuid:"))));
            let server = if undefined {
                out.refuse(RELATIVE_UNDEFINED, pointer, holding());
                None
            } else if relative {
                server.map(str::to_owned)
            } else if ABSOLUTE.is_match(&unversioned) {
                let base = BEFORE_PATIENT.replace(&unversioned, "");
                let read = server_of(&base);
                if read.is_none() {
                    out.refuse(BASE_REFUSED, pointer, holding());
                }
                read
            } else {
                out.refuse(NOT_TO_A_PATIENT, pointer, holding());
                None
            };
            if let Some(server) = server {
                let name = record_name(FROM_SERVER, &[&server, "Patient", id]);
                out.write(&self.predicate, term::iri(name));
            }
        }
        if server.is_none() && TO_A_SERVER.is_match(reference) {
            out.refuse(WITHOUT_SERVER, pointer, holding());
        }
    }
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
fn said(value: Option<&Value>) -> Option<&Value> {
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

/// **most-severe.** One severity of the reactions is carried: the most severe, `severe` over
/// `moderate` over `mild` over any other word, and the first of those as severe. Each other
/// reaction's severity is refused at the severity, holding it.
struct MostSevere {
    predicate: String,
    gap: String,
}

impl MostSevere {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(MostSevere {
            predicate: row.predicate()?,
            gap: row.gap()?,
        }))
    }
}

impl Rule for MostSevere {
    fn reads(&self) -> Reads<'_> {
        Reads::Members(&["severity"])
    }

    fn apply<'t>(&'t self, reactions: &Value, pointer: &str, _: &Ctx, out: &mut Out<'_, 't>) {
        let rank = |severity: &Value| match severity.as_str() {
            Some("severe") => 3,
            Some("moderate") => 2,
            Some("mild") => 1,
            _ => 0,
        };
        let severities: Vec<(usize, &Value)> = items(Some(reactions))
            .iter()
            .enumerate()
            .filter_map(|(place, reaction)| Some((place, member(reaction, "severity")?)))
            .collect();
        let most = severities.iter().map(|(_, severity)| rank(severity)).max();
        let carried = severities
            .iter()
            .find(|(_, severity)| Some(rank(severity)) == most)
            .map(|(place, _)| *place);
        for (place, severity) in severities {
            let Some(written) = literal(severity) else {
                continue;
            };
            if Some(place) == carried {
                out.write(&self.predicate, written);
            } else {
                out.refuse(
                    &self.gap,
                    &format!("{pointer}/{place}/severity"),
                    Some(written),
                );
            }
        }
    }
}

static TYPE_AND_ID: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"^([A-Za-z]+)/([A-Za-z0-9.-]{1,64})$").expect("a regular expression")
});
static RESTFUL: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"^([A-Za-z][A-Za-z0-9+.-]*://.+)/[A-Za-z]+/[A-Za-z0-9.-]{1,64}$")
        .expect("a regular expression")
});

/// **record-reference.** The record a reference names, of the row's `type`, as that record is
/// named.
///
/// - `#` and an id names the resource of that id the record's top resource contains.
/// - A `urn:uuid:` names the one entry held under it.
/// - `<type>/<id>`, written alone or after the server's base, names that record on the server
///   the caller says the document came from, unless the reference stands in an entry held
///   under a `urn:uuid:` and is written alone, or the document holds that id under a
///   `urn:uuid:` or twice.
/// - With no server, `<type>/<id>` from an entry whose `fullUrl` is a RESTful URL names the one
///   entry held under that URL's base and the reference.
/// - `/_history/<version>` at the end is not read.
///
/// Any other reference names none and is refused at the reference, holding it.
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

    fn named(&self, written: &str, ctx: &Ctx) -> Option<String> {
        let record = ctx.record;
        let top = top_of(record);
        let in_document = |selector: &str| record_name(FROM_DOCUMENT, &[ctx.source.name, selector]);
        if let Some(id) = written.strip_prefix('#') {
            return contained(top)
                .iter()
                .any(|(_, held)| {
                    text(held, "resourceType") == Some(self.target.as_str())
                        && text(held, "id") == Some(id)
                })
                .then(|| {
                    let name = top_name(
                        ctx.source,
                        ctx.index,
                        &record.selector,
                        record.envelope,
                        top,
                    );
                    record_name(CONTAINED, &[&name, source_version(top), id])
                });
        }
        if written.starts_with("urn:uuid:") {
            let mut held = ctx.index.at_url(written);
            return match (held.next(), held.next()) {
                (Some(one), None) if one.resource_type == self.target => {
                    Some(in_document(&one.selector))
                }
                _ => None,
            };
        }
        let server = ctx.source.facts.server();
        let unversioned = HISTORY.replace(written, "");
        let after_server = server.and_then(|server| {
            unversioned
                .strip_prefix(server)
                .and_then(|rest| rest.strip_prefix('/'))
        });
        let relative = after_server.unwrap_or(&unversioned);
        let id = TYPE_AND_ID
            .captures(relative)
            .filter(|parts| parts[1] == self.target)
            .map(|parts| parts.get(2).map_or("", |id| id.as_str()))?;
        let own_url = text(record.envelope, "fullUrl").unwrap_or_default();
        match server {
            None => {
                let base = RESTFUL.captures(own_url)?;
                let sibling = format!("{}/{relative}", &base[1]);
                let mut held = ctx.index.at_url(&sibling);
                match (held.next(), held.next()) {
                    (Some(one), None) if one.resource_type == self.target => {
                        Some(in_document(&one.selector))
                    }
                    _ => None,
                }
            }
            Some(server) => {
                if after_server.is_none() && own_url.starts_with("urn:uuid:") {
                    return None;
                }
                let held: Vec<_> = ctx.index.of_type_and_id(&self.target, id).collect();
                let under_urn = held
                    .iter()
                    .any(|held| held.url.is_some_and(|url| url.starts_with("urn:uuid:")));
                let twice = held
                    .iter()
                    .any(|one| held.iter().any(|other| other.selector != one.selector));
                (!under_urn && !twice)
                    .then(|| record_name(FROM_SERVER, &[server, &self.target, id]))
            }
        }
    }
}

impl Rule for RecordReference {
    fn apply<'t>(&'t self, value: &Value, pointer: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let Some(written) = value.as_str() else {
            return;
        };
        match self.named(written, ctx) {
            Some(name) => out.write(&self.predicate, term::iri(name)),
            None => out.refuse(&self.gap, pointer, Some(term::text(written))),
        }
    }
}

const NPI_OID: &str = "urn:oid:2.16.840.1.113883.4.6";
const NPI: &str = "http://hl7.org/fhir/sid/us-npi";
static ABSOLUTE_URI: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^[A-Za-z][A-Za-z0-9+.-]*:").expect("a regular expression"));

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

/// **business-identifier.** An identifier with a value, as the value typed by its system: a
/// `urn:oid:` system in lower case, a `urn:uuid:` one wholly so, and the NPI's OID as the NPI's
/// URI. A value of the system `urn:ietf:rfc:3986` that is a `urn:uuid:` is in lower case, and
/// one that is a `urn:oid:` has that in lower case. With no system, or one that is no absolute
/// URI, the value is a plain string; a system no IRI may be gives nothing.
struct BusinessIdentifier {
    predicate: String,
}

impl BusinessIdentifier {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(BusinessIdentifier {
            predicate: row.predicate()?,
        }))
    }
}

impl Rule for BusinessIdentifier {
    fn reads(&self) -> Reads<'_> {
        Reads::Members(&["system", "value"])
    }

    fn apply<'t>(&'t self, identifier: &Value, _: &str, _: &Ctx, out: &mut Out<'_, 't>) {
        let Some(value) = member(identifier, "value")
            .and_then(Value::as_str)
            .filter(|value| !value.is_empty())
        else {
            return;
        };
        let system = member(identifier, "system")
            .and_then(Value::as_str)
            .filter(|system| ABSOLUTE_URI.is_match(system));
        let Some(system) = system else {
            out.write(&self.predicate, term::text(value));
            return;
        };
        let text = if system == "urn:ietf:rfc:3986" {
            folded_prefix(value, "urn:uuid:")
                .map(|uuid| uuid.to_lowercase())
                .or_else(|| folded_prefix(value, "urn:oid:"))
                .unwrap_or_else(|| value.to_owned())
        } else {
            value.to_owned()
        };
        let datatype = identifier_type(system);
        if term::is_iri(&datatype) {
            out.write(&self.predicate, term::typed(text, datatype));
        }
    }
}

const ID_REPEATED: &str =
    "https://ns.cascadeprotocol.org/adapter/fhir-r4/v1-draft#resourceIdRepeated";

const REPORTED_WHEN_REPEATED: [&str; 10] = [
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
            if ctx.index.of_type_and_id(kind, id).any(elsewhere) {
                out.refuse(ID_REPEATED, &format!("{pointer}/id"), Some(term::text(id)));
            }
        }
        if let Some(url) =
            text(record.envelope, "fullUrl").filter(|url| url.starts_with("urn:uuid:"))
        {
            if ctx.index.at_url(url).any(elsewhere) {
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
