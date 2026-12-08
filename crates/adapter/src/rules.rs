//! The rules FHIR alone needs.

use crate::{FROM_DOCUMENT, FROM_SERVER};
use cascade_convert::rules::{items, member};
use cascade_convert::term::{self, Term};
use cascade_convert::{literal, record_name, Ctx, Make, Out, Params, Rule};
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
        other => return crate::observation::named(other),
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
