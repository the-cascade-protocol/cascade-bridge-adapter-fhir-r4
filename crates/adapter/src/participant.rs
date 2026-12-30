//! Who took part, a node each, and where: the reading of a Reference that names a clinician, a
//! role, an organization or a place, and the practitioner records a document holds.

use crate::allergy::says_absence;
use crate::fields::{is_element, listed, refuse_unless, words, write_terms, Terms};
use crate::medication::{write_absence, write_date_on};
use crate::organization::Standings;
use crate::reference::{self, Written};
use crate::rules::{identifier_parts, RepeatedId, NPI, RFC_3986};
use crate::{contained, served, text, top_of, Top, FROM_SERVER};
use cascade_convert::organization::named_on_server;
use cascade_convert::rules::{as_text, items, member};
use cascade_convert::term;
use cascade_convert::{
    literal, normalised_base_url, record_name, write, Ctx, Held, Index, Make, Object, Out, Params,
    Reads, Rule, Source, Subject,
};
use serde_json::Value;
use std::collections::HashMap;

const PRACTITIONER_NAMING_RULE: &str = cascade!("PractitionerNamingRule");
/// The root of a tax id, which many clinicians of one practice share.
const TAX_ID: &str = "urn:oid:2.16.840.1.113883.4.2";
const PROVIDER_TYPES: &str = "http://terminology.hl7.org/CodeSystem/v2-0443";
/// The functions of one who did not do the act: ordering, entering, referring, transcribing.
const DID_NOT_ACT: [&str; 4] = ["OP", "EP", "RP", "TR"];
const DATA_ABSENT_REASON_EXTENSION: &str =
    "http://hl7.org/fhir/StructureDefinition/data-absent-reason";
const DATA_ABSENT_REASON: &str = "http://terminology.hl7.org/CodeSystem/data-absent-reason";

const NOT_CARRIED: &str = fhirr4!("participantNotCarried");
const KIND_NOT_CARRIED: &str = fhirr4!("participantKindNotCarried");
const DID_NOT: &str = fhirr4!("performerDidNotAct");
const FUNCTION_NOT_CARRIED: &str = fhirr4!("participantFunctionNotCarried");
const ORGANIZATION_NOT_CARRIED: &str = fhirr4!("participantOrganizationNotCarried");
const NOT_NAMED: &str = fhirr4!("linkedRecordNotNamed");
const ELEMENT_NOT_READ: &str = fhirr4!("elementNotRead");
const NAME_NOT_CARRIED: &str = fhirr4!("practitionerNameNotCarried");
const IDENTIFIER_NOT_CARRIED: &str = fhirr4!("businessIdentifierNotCarried");
const NOT_MAPPED: &str = fhirr4!("resourceTypeNotMapped");

const PERFORMER: &str = cascade!("performer");
const FOAF_NAME: &str = "http://xmlns.com/foaf/0.1/name";
const ORGANIZATION_NAME: &str = cascade!("participantOrganizationName");

/// Each element of a resource that names who took part, an organization or a place, by the
/// resource's type and the element's members. What a PractitionerRole names is read only where
/// something names the role.
const NAMING: [(&str, &str); 37] = [
    ("Procedure", "performer/actor"),
    ("Procedure", "performer/onBehalfOf"),
    ("Procedure", "recorder"),
    ("Procedure", "asserter"),
    ("Procedure", "location"),
    ("Immunization", "performer/actor"),
    ("Immunization", "manufacturer"),
    ("Immunization", "location"),
    ("MedicationDispense", "performer/actor"),
    ("MedicationDispense", "receiver"),
    ("MedicationDispense", "substitution/responsibleParty"),
    ("MedicationDispense", "location"),
    ("Medication", "manufacturer"),
    ("MedicationRequest", "requester"),
    ("MedicationRequest", "performer"),
    ("MedicationRequest", "recorder"),
    ("MedicationRequest", "reportedReference"),
    ("MedicationRequest", "dispenseRequest/performer"),
    ("MedicationStatement", "informationSource"),
    ("Observation", "performer"),
    ("DiagnosticReport", "performer"),
    ("DiagnosticReport", "resultsInterpreter"),
    ("Condition", "recorder"),
    ("Condition", "asserter"),
    ("AllergyIntolerance", "recorder"),
    ("AllergyIntolerance", "asserter"),
    ("DocumentReference", "author"),
    ("DocumentReference", "authenticator"),
    ("DocumentReference", "custodian"),
    ("Patient", "generalPractitioner"),
    ("Patient", "managingOrganization"),
    ("Encounter", "participant/individual"),
    ("Encounter", "serviceProvider"),
    ("Encounter", "location/location"),
    ("PractitionerRole", "practitioner"),
    ("PractitionerRole", "organization"),
    ("Location", "managingOrganization"),
];

/// The values at a path of members, every list on the way read item by item.
fn at_path<'v>(of: &'v Value, path: &str) -> Vec<&'v Value> {
    path.split('/').fold(vec![of], |held, name| {
        held.into_iter()
            .filter_map(|value| member(value, name))
            .flat_map(|value| match value {
                Value::Array(list) => list.iter().collect(),
                one => vec![one],
            })
            .collect()
    })
}

/// The References of a resource that may name an Organization its records link: those of each
/// element that names who took part, a Location's manager left out, which nothing carries.
pub(crate) fn organization_references(resource: &Value) -> Vec<&Value> {
    let kind = text(resource, "resourceType").unwrap_or_default();
    if kind == "Location" || (kind == "DocumentReference" && !crate::report::is_note(resource)) {
        return Vec::new();
    }
    NAMING
        .iter()
        .filter(|(of, _)| *of == kind)
        .flat_map(|(_, path)| at_path(resource, path))
        .collect()
}

/// Where a Reference is read from: the resource at the top that holds it.
#[derive(Clone, Copy)]
pub(crate) struct Scope<'a> {
    selector: &'a str,
    top: &'a Value,
    /// The entry's `fullUrl`.
    url: Option<&'a str>,
}

impl<'a> Scope<'a> {
    pub(crate) fn of(ctx: &Ctx<'a>) -> Scope<'a> {
        Scope {
            selector: &ctx.record.selector,
            top: top_of(ctx.record),
            url: text(ctx.record.envelope, "fullUrl"),
        }
    }

    /// Of a Reference written in a resource of an entry of its own.
    pub(crate) fn of_held(held: &'a Held<'_>) -> Option<Scope<'a>> {
        Some(found(held)?.scope)
    }

    /// Where the resource at the top stands.
    fn place(self) -> String {
        let step = if self.selector.starts_with("/entry/") {
            "/resource"
        } else {
            ""
        };
        format!("{}{step}", self.selector)
    }
}

/// A resource the document holds.
pub(crate) struct Found<'a> {
    pub(crate) resource: &'a Value,
    pub(crate) place: String,
    scope: Scope<'a>,
}

/// What a Reference names.
#[derive(Default)]
pub(crate) struct Target<'a> {
    pub(crate) kind: Option<String>,
    /// The resources the document holds that it names.
    pub(crate) held: Vec<Found<'a>>,
    /// The caller's server and the id, where the document holds none.
    pub(crate) remote: Option<(String, String)>,
}

fn found<'a>(held: &'a Held<'_>) -> Option<Found<'a>> {
    let resource = held.value?;
    let url = held.under.iter().find(|key| key.contains(':'));
    let scope = Scope {
        selector: &held.selector,
        top: resource,
        url: url.map(String::as_str),
    };
    Some(Found {
        resource,
        place: scope.place(),
        scope,
    })
}

/// The entries the document holds under a URL, where all are of one type. One record is named
/// only where each of them is that record.
fn entry_of<'a>(index: &'a Index<'_>, url: &str, kind: Option<&str>) -> Target<'a> {
    let held: Vec<&Held> = index.under(url).collect();
    let one_kind = held
        .first()
        .map(|first| first.kind)
        .filter(|kind| held.iter().all(|other| other.kind == *kind));
    match one_kind {
        Some(one_kind) => Target {
            kind: Some(one_kind.to_string()),
            held: held.into_iter().filter_map(found).collect(),
            remote: None,
        },
        None => Target {
            kind: kind.map(str::to_owned),
            ..Target::default()
        },
    }
}

/// What a Reference written in `scope` names, `/_history/<version>` at its end not read.
///
/// - `#` and an id: the one resource of that id the top resource contains.
/// - A `urn:uuid:`, or any other URL: the one entry held under it.
/// - `<type>/<id>`, on the caller's server, written alone from an entry not held under a
///   `urn:uuid:` or after the server's base: every resource of that type and id the document
///   holds, else that id on the server. FHIR gives it no meaning where one is held under a
///   `urn:uuid:`.
/// - With no server, an absolute one names the entry held under it; written alone, the entry
///   beside an entry at a RESTful URL, and from an entry with no `fullUrl`, the one resource of
///   that type and id held with none.
pub(crate) fn resolve<'a>(
    written: &str,
    scope: Scope<'a>,
    index: &'a Index<'_>,
    server: Option<&str>,
) -> Target<'a> {
    let bare = reference::unversioned(written);
    match reference::read(written) {
        Written::Contained(id) => {
            let pointers = index
                .kept::<reference::ContainedIds>()
                .map_or(&[][..], |ids| ids.pointers(scope.selector, id));
            let one = match pointers {
                [pointer] => scope.top.pointer(pointer).map(|held| (pointer, held)),
                _ => None,
            };
            match one {
                Some((pointer, resource)) => Target {
                    kind: text(resource, "resourceType").map(str::to_owned),
                    held: vec![Found {
                        resource,
                        // The place is the step as it is written, not as a pointer escapes it.
                        place: format!(
                            "{}{}",
                            scope.place(),
                            pointer.replace("~1", "/").replace("~0", "~")
                        ),
                        scope,
                    }],
                    remote: None,
                },
                None => Target::default(),
            }
        }
        Written::Urn(urn) => entry_of(index, urn, None),
        Written::Typed(typed) => {
            let kind = Some(typed.kind);
            let nothing = Target {
                kind: kind.map(str::to_owned),
                ..Target::default()
            };
            let key = reference::key(typed.kind, typed.id);
            let urn = |url: &str| url.starts_with("urn:uuid:");
            match server {
                Some(server) => {
                    let named = match typed.base {
                        Some(base) => normalised_base_url(base).is_ok_and(|base| base == server),
                        None => {
                            !scope.url.is_some_and(urn)
                                && !index
                                    .under(&key)
                                    .any(|held| held.under.iter().any(|key| urn(key)))
                        }
                    };
                    if !named {
                        return nothing;
                    }
                    let held: Vec<Found> = index
                        .under(&key)
                        .filter(|held| held.kind == typed.kind)
                        .filter_map(found)
                        .collect();
                    let remote = held
                        .is_empty()
                        .then(|| (server.to_owned(), typed.id.to_owned()));
                    let kind = kind.map(str::to_owned);
                    Target { kind, held, remote }
                }
                None if typed.base.is_some() => entry_of(index, bare, kind),
                None => match scope.url.map(reference::read) {
                    Some(Written::Typed(own)) => match own.base {
                        Some(base) => entry_of(index, &format!("{base}/{}", typed.relative), kind),
                        None => nothing,
                    },
                    Some(_) => nothing,
                    None if index.under(&key).all(|held| held.under == [key.as_str()]) => Target {
                        kind: kind.map(str::to_owned),
                        held: index.under(&key).filter_map(found).collect(),
                        remote: None,
                    },
                    None => nothing,
                },
            }
        }
        Written::Other => entry_of(index, bare, None),
    }
}

/// The one value all of these give, where each gives one.
fn agreed(values: impl Iterator<Item = Option<String>>) -> Option<String> {
    let mut values = values;
    let first = values.next()??;
    values
        .all(|one| one.as_ref() == Some(&first))
        .then_some(first)
}

/// The record of the Organization a Reference names.
pub(crate) fn organization_record<'a>(
    written: &str,
    scope: Scope<'a>,
    ctx: &Ctx<'a>,
) -> Option<String> {
    let standings = ctx.index.kept::<Standings>()?;
    let server = ctx.source.facts.server();
    let target = resolve(written, scope, ctx.index, server);
    if target
        .kind
        .as_deref()
        .is_some_and(|kind| kind != "Organization")
    {
        return None;
    }
    if let Some((server, id)) = &target.remote {
        return Some(named_on_server(server, id));
    }
    agreed(
        target
            .held
            .iter()
            .map(|one| standings.linked(&one.place).map(str::to_owned)),
    )
}

/// A HumanName as one string: its `text`, else its prefixes, given names, family name and
/// suffixes as written.
fn composed(name: &Value) -> Option<String> {
    if let Some(stated) = member(name, "text").and_then(words) {
        return Some(stated.to_owned());
    }
    let part = |part: &str| {
        at_path(name, part)
            .into_iter()
            .filter_map(words)
            .collect::<Vec<_>>()
    };
    let (given, family) = (part("given"), part("family"));
    if given.is_empty() && family.is_empty() {
        return None;
    }
    let all = [part("prefix"), given, family, part("suffix")].concat();
    Some(all.join(" "))
}

/// The place in the list of the name a practitioner is shown by, and the name: the official one,
/// else the usual one, else the first neither old nor a maiden name, else the first.
fn chosen_name(practitioner: &Value) -> Option<(usize, String)> {
    let names = items(member(practitioner, "name"));
    let rank = |name: &Value| match text(name, "use") {
        Some("official") => 0,
        Some("usual") => 1,
        Some("old" | "maiden") => 3,
        _ => 2,
    };
    names
        .iter()
        .enumerate()
        .filter_map(|(place, name)| Some((rank(name), place, composed(name)?)))
        .min_by_key(|(rank, place, _)| (*rank, *place))
        .map(|(_, place, name)| (place, name))
}

/// Whether this is an NPI: ten digits, the last the Luhn check digit of the first nine and the
/// constant 24.
fn is_npi(value: &str) -> bool {
    let digits: Option<Vec<u32>> = value.chars().map(|one| one.to_digit(10)).collect();
    let Some([first @ .., check]) = digits.as_deref().filter(|digits| digits.len() == 10) else {
        return false;
    };
    let doubled = |(place, digit): (usize, &u32)| match place % 2 {
        0 => digit * 2 / 10 + digit * 2 % 10,
        _ => *digit,
    };
    let sum: u32 = first.iter().enumerate().map(doubled).sum();
    (sum + 24 + check).is_multiple_of(10)
}

/// The identifier a practitioner a document holds is named by, its datatype and lexical form:
/// vocabulary's PractitionerNamingRule. White space around a value is no part of it. An OID root
/// with no extension, a tax id and what is no NPI under the NPI's system name none, nor do two
/// different NPIs; of what is left, the NPI, else the least by datatype, then form.
fn naming_identifier(practitioner: &Value) -> Option<(String, String)> {
    let mut held: Vec<(String, String)> = items(member(practitioner, "identifier"))
        .iter()
        .filter_map(|identifier| {
            let value = text(identifier, "value")?.trim();
            let mut trimmed = (*identifier).clone();
            trimmed["value"] = Value::from(value);
            let (value, datatype) = identifier_parts(&trimmed)?;
            Some((datatype?, value))
        })
        .filter(|(datatype, value)| {
            datatype != TAX_ID
                && !(datatype == RFC_3986 && value.starts_with("urn:oid:"))
                && (datatype != NPI || is_npi(value))
        })
        .collect();
    held.sort();
    held.dedup();
    if held.iter().filter(|(datatype, _)| datatype == NPI).count() > 1 {
        held.retain(|(datatype, _)| datatype != NPI);
    }
    let npi = held.iter().position(|(datatype, _)| datatype == NPI);
    held.into_iter().nth(npi.unwrap_or(0))
}

/// How the resources that name one do so.
#[derive(Default)]
struct Naming {
    /// One names it with no display, so what it says of itself is read.
    bare: bool,
    displays: Vec<String>,
}

impl Naming {
    fn add(&mut self, display: Option<&str>) {
        match display {
            Some(display) => self.displays.push(display.to_owned()),
            None => self.bare = true,
        }
    }
}

/// What the document holds of who took part.
#[derive(Default)]
pub(crate) struct Parts {
    /// The record of each Practitioner, by its place, and whether it is by its server; none
    /// where it is no record.
    practitioners: HashMap<String, Option<(String, bool)>>,
    /// Each resource a participant or a place names, by its place.
    named: HashMap<String, Naming>,
}

impl Parts {
    pub(crate) fn read(tops: &[Top], index: &Index, source: &Source) -> Parts {
        let mut parts = Parts::default();
        let server = source.facts.server();
        let mut resources: Vec<(Scope, String, &Value)> = Vec::new();
        for top in tops {
            let scope = Scope {
                selector: &top.selector,
                top: top.resource,
                url: text(top.envelope, "fullUrl"),
            };
            let place = format!("{}{}", top.selector, top.step);
            if text(top.resource, "resourceType") == Some("Practitioner") {
                let name = served(source, index, &top.selector, top.envelope, top.resource)
                    .map(|(server, id)| {
                        let inputs = [server, "Practitioner", id];
                        (record_name(FROM_SERVER, &inputs), true)
                    })
                    .or_else(|| named_by_identifier(top.resource));
                parts.practitioners.insert(place.clone(), name);
            }
            resources.push((scope, place.clone(), top.resource));
            for (inside, held) in contained(top.resource) {
                let place = format!("{place}{inside}");
                if text(held, "resourceType") == Some("Practitioner") {
                    let name = named_by_identifier(held);
                    parts.practitioners.insert(place.clone(), name);
                }
                resources.push((scope, place, held));
            }
        }
        let is_role = |held: &Value| text(held, "resourceType") == Some("PractitionerRole");
        for (scope, _, resource) in resources.iter().filter(|(_, _, held)| !is_role(held)) {
            let kind = text(resource, "resourceType").unwrap_or_default();
            if kind == "DocumentReference" && !crate::report::is_note(resource) {
                continue;
            }
            for (_, path) in NAMING.iter().filter(|(of, _)| *of == kind) {
                for value in at_path(resource, path) {
                    parts.name(value, *scope, index, server);
                }
            }
        }
        // A role is read only where something names it, and then what it names is.
        for (scope, place, role) in resources.iter().filter(|(_, _, held)| is_role(held)) {
            if !parts.named.contains_key(place) {
                continue;
            }
            if let Some(value) = member(role, "practitioner") {
                parts.name(value, *scope, index, server);
            }
        }
        parts
    }

    fn name(&mut self, value: &Value, scope: Scope, index: &Index, server: Option<&str>) {
        let Some(written) = text(value, "reference") else {
            return;
        };
        let display = member(value, "display").and_then(words);
        for one in resolve(written, scope, index, server).held {
            self.named.entry(one.place).or_default().add(display);
        }
    }

    /// The kind of the Practitioner at a place, as its table's `when` names it.
    pub(crate) fn kind(&self, place: &str) -> &'static str {
        match self.practitioners.get(place) {
            Some(Some((_, true))) => "from-server",
            Some(Some((_, false))) => "named",
            _ => "not-read",
        }
    }

    /// The name of the record the Practitioner at a place is.
    pub(crate) fn record(&self, place: &str) -> Option<&str> {
        let (name, _) = self.practitioners.get(place)?.as_ref()?;
        Some(name)
    }
}

fn named_by_identifier(practitioner: &Value) -> Option<(String, bool)> {
    let (datatype, value) = naming_identifier(practitioner)?;
    let name = record_name(PRACTITIONER_NAMING_RULE, &[&datatype, &value]);
    Some((name, false))
}

/// How an element says who took part.
pub(crate) struct How<'t> {
    pub(crate) predicate: &'t str,
    /// The member of an item that holds the Reference; the item is one where there is none.
    pub(crate) actor: Option<&'static str>,
    /// The member of an item that says what was done in the part.
    pub(crate) types: Option<&'static str>,
    /// Always an organization.
    pub(crate) organization: bool,
}

/// What a participant node says of who it was.
#[derive(Default)]
struct Who {
    name: Option<String>,
    practitioner: Option<String>,
    organization: Option<String>,
    organization_name: Option<String>,
}

/// The clinician a Reference resolves to: its name where the reference gives none, and its record.
fn clinician(target: &Target, ctx: &Ctx) -> (Option<String>, Option<String>) {
    let name = agreed(
        target
            .held
            .iter()
            .map(|one| chosen_name(one.resource).map(|(_, name)| name)),
    );
    let record = match &target.remote {
        Some((server, id)) => Some(record_name(FROM_SERVER, &[server, "Practitioner", id])),
        None => agreed(target.held.iter().map(|one| {
            let parts = ctx.index.kept::<Parts>()?;
            parts.record(&one.place).map(str::to_owned)
        })),
    };
    (name, record)
}

/// An organization a Reference names: its record, and its name as the Reference writes it, else
/// as the Organization does.
fn organization<'a>(
    value: &Value,
    scope: Scope<'a>,
    ctx: &Ctx<'a>,
) -> (Option<String>, Option<String>) {
    let display = member(value, "display").and_then(words);
    let Some(written) = text(value, "reference") else {
        return (None, display.map(str::to_owned));
    };
    let held = || {
        let target = resolve(written, scope, ctx.index, ctx.source.facts.server());
        agreed(target.held.iter().map(|one| {
            member(one.resource, "name")
                .and_then(words)
                .map(str::to_owned)
        }))
    };
    let name = display.map(str::to_owned).or_else(held);
    (organization_record(written, scope, ctx), name)
}

/// Whether a concept holds a coding that is written as a code.
fn writable(concept: &Value, ctx: &Ctx) -> bool {
    items(member(concept, "coding")).iter().any(|coding| {
        !says_absence(coding, ctx)
            && text(coding, "system")
                .and_then(|system| ctx.codes.read(system))
                .is_some()
            && member(coding, "code")
                .and_then(as_text)
                .is_some_and(|code| !code.trim().is_empty())
    })
}

/// Whether a function says its holder did not do the act.
fn did_not_act(concept: &Value, ctx: &Ctx) -> bool {
    match concept {
        Value::Array(list) => list.iter().any(|one| did_not_act(one, ctx)),
        one => {
            let held = member(one, "coding");
            let codings = match held {
                Some(Value::Array(list)) => list.iter().collect(),
                Some(coding) => vec![coding],
                None => Vec::new(),
            };
            codings.iter().any(|coding| {
                text(coding, "system")
                    .and_then(|system| ctx.codes.read(system))
                    .is_some_and(|system| system == PROVIDER_TYPES)
                    && text(coding, "code").is_some_and(|code| DID_NOT_ACT.contains(&code.trim()))
            })
        }
    }
}

/// Whether a Reference holds a data-absent-reason that says why it names no one.
fn says_why_absent(value: &Value, ctx: &Ctx) -> bool {
    items(member(value, "extension")).iter().any(|extension| {
        text(extension, "url") == Some(DATA_ABSENT_REASON_EXTENSION)
            && text(extension, "valueCode")
                .and_then(|code| ctx.codes.code_iri(DATA_ABSENT_REASON, code))
                .is_some_and(|reason| ctx.codes.is_absent_reason(&reason))
    })
}

/// What a finding holds of a Reference that is not carried: what it wrote to say who.
fn held_by(value: &Value) -> Option<term::Term> {
    let identifier = || member(value, "identifier").and_then(|held| member(held, "value"));
    member(value, "reference")
        .or_else(|| member(value, "display"))
        .or_else(identifier)
        .or_else(|| member(value, "type"))
        .and_then(literal)
        .or_else(|| literal(value))
}

/// One who took part, as a node linked from `on` by the element's predicate.
///
/// - A Practitioner: its `foaf:name`, the Reference's display, else the Practitioner's name, and
///   its record where it is one.
/// - A PractitionerRole the document holds: flattened into the node, its practitioner,
///   organization and specialties. It is no record.
/// - An Organization: its record and `participantOrganizationName`, never a `foaf:name`.
/// - A Patient, a RelatedPerson, a Device or any other resource: its display as `foaf:name`, and
///   no record.
/// - A Reference that says no type: its display as `foaf:name`.
/// - A function or a participant's type: `participantTypeCode`, one for each coding.
///
/// An element typed to an organization states an organization's name or an organization, and
/// nothing of a person. A node that would name no one and say nothing of them is not written: a
/// period alone is no participant. With `quiet` nothing is refused. Whether a node was written.
#[allow(clippy::too_many_arguments)]
pub(crate) fn write_participant<'a, 't>(
    item: &Value,
    at: &str,
    how: &How<'t>,
    on: &Subject,
    scope: Scope<'a>,
    quiet: bool,
    ctx: &Ctx<'a>,
    out: &mut Out<'_, 't>,
) -> bool {
    if !item.as_object().is_some_and(|members| !members.is_empty()) {
        refuse_unless(quiet, NOT_CARRIED, at, literal(item), out);
        return false;
    }
    let (actor, actor_at) = match how.actor {
        Some(name) => (member(item, name), format!("{at}/{name}")),
        None => (Some(item), at.to_owned()),
    };
    let types: Vec<(String, &Value)> = how
        .types
        .and_then(|name| {
            let held = member(item, name)?;
            let at = format!("{at}/{name}");
            // A participant's `type` is a list; a performer's `function` is one.
            Some(match held {
                Value::Array(list) if name == "type" && !list.is_empty() => list
                    .iter()
                    .enumerate()
                    .map(|(place, one)| (format!("{at}/{place}"), one))
                    .collect(),
                one => vec![(at, one)],
            })
        })
        .unwrap_or_default();
    if how.predicate == PERFORMER && types.iter().any(|(_, one)| did_not_act(one, ctx)) {
        let held = actor.and_then(held_by);
        refuse_unless(quiet, DID_NOT, at, held, out);
        return false;
    }

    let null = Value::Null;
    let actor = actor.unwrap_or(&null);
    if let Some(held) = (!actor.is_object() && !actor.is_null()).then_some(actor) {
        refuse_unless(quiet, NOT_CARRIED, &actor_at, literal(held), out);
    }
    for part in ["reference", "display"] {
        if let Some(held) = member(actor, part).filter(|held| words(held).is_none()) {
            let at = format!("{actor_at}/{part}");
            refuse_unless(quiet, ELEMENT_NOT_READ, &at, literal(held), out);
        }
    }
    let reference = member(actor, "reference").and_then(words);
    let display = member(actor, "display").and_then(words).map(str::to_owned);
    let server = ctx.source.facts.server();
    let target = reference
        .map(|written| resolve(written, scope, ctx.index, server))
        .unwrap_or_default();
    let kind = target.kind.as_deref().or_else(|| text(actor, "type"));

    let mut who = Who::default();
    let mut role = None;
    let mut not_a_person = false;
    let mut reported = false;
    let report = |gap, held: &str, out: &mut Out<'_, 't>| {
        let at = format!("{actor_at}/reference");
        refuse_unless(quiet, gap, &at, Some(term::text(held)), out);
    };
    match kind {
        Some("Practitioner") if !how.organization => {
            let (name, record) = clinician(&target, ctx);
            who.name = display.or(name);
            who.practitioner = record;
        }
        Some("PractitionerRole") if !how.organization => {
            who.name = display;
            // A role held twice over is one only where both say the same.
            if let Some(first) = target.held.first() {
                if target.held.iter().all(|one| one.resource == first.resource) {
                    role = Some((first.resource, first.scope));
                }
            }
        }
        Some("Organization") => {
            (who.organization, who.organization_name) = organization(actor, scope, ctx);
        }
        None if how.organization => who.organization_name = display,
        None => who.name = display,
        Some(_) if how.organization => {
            refuse_unless(quiet, NOT_CARRIED, &actor_at, held_by(actor), out);
            return false;
        }
        Some(_) => {
            who.name = display;
            not_a_person = true;
        }
    }

    let mut specialties: &[Value] = &[];
    if let Some((held, within)) = role {
        if let Some(value) = member(held, "practitioner") {
            let shown = member(value, "display").and_then(words).map(str::to_owned);
            let written = text(value, "reference");
            let (name, record) = written
                .map(|written| resolve(written, within, ctx.index, server))
                .filter(|target| {
                    target
                        .kind
                        .as_deref()
                        .is_none_or(|kind| kind == "Practitioner")
                })
                .map_or((None, None), |target| clinician(&target, ctx));
            who.name = who.name.or(shown).or(name);
            who.practitioner = record;
        }
        if let Some(value) = member(held, "organization") {
            (who.organization, who.organization_name) = organization(value, within, ctx);
        }
        specialties = items(member(held, "specialty"));
    }
    if let Some(behalf) = member(item, "onBehalfOf") {
        let held_at = format!("{at}/onBehalfOf");
        let (record, name) = organization(behalf, scope, ctx);
        let actor_is_one = kind == Some("Organization");
        if actor_is_one || (record.is_none() && name.is_none()) {
            refuse_unless(
                quiet,
                ORGANIZATION_NOT_CARRIED,
                &held_at,
                held_by(behalf),
                out,
            );
        } else {
            let another = (who.organization.is_some() && who.organization != record)
                || (who.organization_name.is_some() && who.organization.is_none());
            if another {
                let held = who.organization_name.as_deref().map(term::text);
                refuse_unless(quiet, ORGANIZATION_NOT_CARRIED, &actor_at, held, out);
            }
            if record.is_none() {
                if let Some(written) = text(behalf, "reference") {
                    let at = format!("{held_at}/reference");
                    refuse_unless(quiet, NOT_NAMED, &at, Some(term::text(written)), out);
                }
            }
            // The same organization, named again with no name, keeps the one already read.
            let same = record.is_some() && who.organization == record;
            let kept = who.organization_name.take().filter(|_| same);
            (who.organization, who.organization_name) = (record, name.or(kept));
        }
    }

    if let Some(written) = reference {
        let linked = who.practitioner.is_some() || who.organization.is_some();
        // Held by the document, what it says is read, a record or not.
        let unnamed = match kind {
            Some("PractitionerRole") => role.is_none(),
            Some("Practitioner") => !linked && (target.held.is_empty() || target.held.len() > 1),
            _ => !linked && target.held.is_empty(),
        };
        if not_a_person {
            report(KIND_NOT_CARRIED, written, out);
            reported = true;
        } else if unnamed {
            report(NOT_NAMED, written, out);
            reported = true;
        }
    }

    let property = if how.organization {
        ORGANIZATION_NAME
    } else {
        FOAF_NAME
    };
    let absent =
        who.name.is_none() && who.organization_name.is_none() && says_why_absent(actor, ctx);
    let specialty_said = specialties.iter().any(|one| {
        member(one, "text").and_then(words).is_some()
            || writable(one, ctx)
            || crate::values::display(one, ctx).is_some_and(|display| words(display).is_some())
    });
    let said = who.name.is_some()
        || who.practitioner.is_some()
        || who.organization.is_some()
        || who.organization_name.is_some()
        || absent
        || types.iter().any(|(_, one)| writable(one, ctx))
        || specialty_said;
    if !said {
        if !reported {
            let held = held_by(actor).or_else(|| literal(item));
            let place = if actor.is_object() { &actor_at } else { at };
            refuse_unless(quiet, NOT_CARRIED, place, held, out);
        }
        // What the part was goes with the node that is not written.
        for (at, concept) in types.iter().filter(|(place, _)| place.as_str() != at) {
            let held = member(concept, "text")
                .and_then(literal)
                .or_else(|| literal(concept));
            refuse_unless(quiet, NOT_CARRIED, at, held, out);
        }
        return false;
    }

    let node = format!("{}:{at}", write::local(how.predicate));
    let subject = Subject::Node(node.clone());
    out.write_on(on.clone(), how.predicate, Object::Node(node.clone()));
    if let Some(name) = who.name {
        out.write_on(subject.clone(), FOAF_NAME, term::text(name));
    }
    if let Some(record) = who.practitioner {
        let predicate = cascade!("participantPractitioner");
        out.write_on(subject.clone(), predicate, term::iri(record));
    }
    if let Some(record) = who.organization {
        let predicate = cascade!("participantOrganization");
        out.write_on(subject.clone(), predicate, term::iri(record));
    }
    if let Some(name) = who.organization_name {
        out.write_on(subject.clone(), ORGANIZATION_NAME, term::text(name));
    }
    if absent {
        write_absence(&node, property, actor, false, &actor_at, ctx, out);
    }
    for (at, concept) in &types {
        let stated = member(concept, "text").filter(|_| !writable(concept, ctx));
        if let Some(stated) = stated.and_then(words) {
            refuse_unless(
                quiet,
                FUNCTION_NOT_CARRIED,
                at,
                Some(term::text(stated)),
                out,
            );
            continue;
        }
        let terms = Terms {
            text: None,
            code: cascade!("participantTypeCode"),
            other: cascade!("participantTypeCode"),
            typed: true,
            absent: None,
        };
        write_terms(concept, at, terms, &subject, ctx, quiet, out);
    }
    for specialty in specialties {
        let terms = Terms::coded(
            cascade!("specialtyText"),
            cascade!("specialtyCode"),
            cascade!("specialtyCodeInOtherSystem"),
        );
        // Refused at the role, which is read on its own.
        write_terms(specialty, at, terms, &subject, ctx, true, out);
    }
    // Only a visit's participant has a period of its own.
    let timed = how.actor == Some("individual");
    if let Some(period) = member(item, "period").filter(|_| timed) {
        let at = format!("{at}/period");
        if is_element(period, &at, ELEMENT_NOT_READ, out) {
            for (side, property) in [
                ("start", cascade!("participantPeriodStart")),
                ("end", cascade!("participantPeriodEnd")),
            ] {
                let stated = member(period, side);
                if let Some(when) = stated {
                    write_date_on(&node, property, when, &format!("{at}/{side}"), out);
                }
                if let Some(element) = member(period, &format!("_{side}")) {
                    let at = format!("{at}/_{side}");
                    write_absence(&node, property, element, stated.is_some(), &at, ctx, out);
                }
            }
        }
    }
    true
}

pub(crate) fn named(name: &str) -> Option<Make> {
    Some(match name {
        "participants" => Participants::make,
        "places" => Places::make,
        "organization-link" => OrganizationLink::make,
        "practitioner-name" => PractitionerName::make,
        "practitioner-held" => PractitionerHeld::make,
        "repeated-clinician" => RepeatedClinician::make,
        "practitioner-role" => RoleHeld::make,
        "location-held" => LocationHeld::make,
        _ => return None,
    })
}

const REFERENCE_MEMBERS: &[&str] = &["reference", "display", "type"];
const PERFORMER_MEMBERS: &[&str] = &[
    "actor/reference",
    "actor/display",
    "actor/type",
    "function/coding/system",
    "function/coding/code",
    "onBehalfOf/reference",
    "onBehalfOf/display",
    "onBehalfOf/type",
];
const ENCOUNTER_MEMBERS: &[&str] = &[
    "individual/reference",
    "individual/display",
    "individual/type",
    "type/coding/system",
    "type/coding/code",
    "period/start",
    "period/end",
];

/// **participants.** The element, or with `many` each of a list, as a participant node under the
/// row's predicate, as [`write_participant`] says. `actor` and `types` are the members of an
/// item that hold the Reference and what was done; with `organization` the element is typed to
/// one. With `beside`, nothing is read where the resource has that member too.
struct Participants {
    predicate: String,
    actor: Option<&'static str>,
    types: Option<&'static str>,
    organization: bool,
    many: bool,
    beside: Option<String>,
    gap: String,
}

impl Participants {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        let (actor, types) = match row.optional("actor").as_deref() {
            None => (None, None),
            Some("actor") => (Some("actor"), Some("function")),
            Some("individual") => (Some("individual"), Some("type")),
            Some(other) => return Err(format!("`actor` is actor or individual, not `{other}`")),
        };
        Ok(Box::new(Participants {
            predicate: row.predicate()?,
            actor,
            types,
            organization: row.optional("organization").is_some(),
            many: row.optional("many").is_some(),
            beside: row.optional("beside"),
            gap: row.gap()?,
        }))
    }
}

impl Rule for Participants {
    fn reads(&self) -> Reads<'_> {
        Reads::Members(match self.actor {
            Some("actor") => PERFORMER_MEMBERS,
            Some(_) => ENCOUNTER_MEMBERS,
            None => REFERENCE_MEMBERS,
        })
    }

    fn apply<'t>(&'t self, value: &Value, pointer: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        if let Some(beside) = &self.beside {
            if member(ctx.record.resource, beside).is_some() {
                return;
            }
        }
        let how = How {
            predicate: &self.predicate,
            actor: self.actor,
            types: self.types,
            organization: self.organization,
        };
        let on = Subject::Version;
        let scope = Scope::of(ctx);
        if !self.many {
            write_participant(value, pointer, &how, &on, scope, false, ctx, out);
            return;
        }
        for (place, item) in listed(value, pointer, &self.gap, out).iter().enumerate() {
            let at = format!("{pointer}/{place}");
            write_participant(item, &at, &how, &on, scope, false, ctx, out);
        }
    }
}

/// **places.** The name of each place, as `cascade:locationName`: the Reference's display, else
/// the name of the Location the document holds. A Location is no record. `each` is the member of
/// an item of a list that holds the Reference. A place with neither is refused.
struct Places {
    predicate: String,
    each: Option<String>,
    gap: String,
}

impl Places {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(Places {
            predicate: row.predicate()?,
            each: row.optional("each"),
            gap: row.gap()?,
        }))
    }

    fn place<'t>(&'t self, item: &Value, at: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        if !is_element(item, at, &self.gap, out) {
            return;
        }
        let display = member(item, "display").and_then(words);
        let held = || {
            let written = member(item, "reference").and_then(words)?;
            let server = ctx.source.facts.server();
            let target = resolve(written, Scope::of(ctx), ctx.index, server);
            agreed(target.held.iter().map(|one| {
                (text(one.resource, "resourceType") == Some("Location"))
                    .then(|| member(one.resource, "name").and_then(words))
                    .flatten()
                    .map(str::to_owned)
            }))
        };
        match display.map(str::to_owned).or_else(held) {
            Some(name) => out.write(&self.predicate, term::text(name)),
            None => out.refuse(&self.gap, at, held_by(item)),
        }
    }
}

impl Rule for Places {
    fn reads(&self) -> Reads<'_> {
        match self.each.as_deref() {
            Some(_) => Reads::Members(&["location/reference", "location/display", "location/type"]),
            None => Reads::Members(REFERENCE_MEMBERS),
        }
    }

    fn apply<'t>(&'t self, value: &Value, pointer: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let Some(each) = &self.each else {
            self.place(value, pointer, ctx, out);
            return;
        };
        for (place, item) in listed(value, pointer, &self.gap, out).iter().enumerate() {
            let at = format!("{pointer}/{place}");
            match member(item, each) {
                Some(held) => self.place(held, &format!("{at}/{each}"), ctx, out),
                None => out.refuse(&self.gap, &at, literal(item)),
            }
        }
    }
}

/// **organization-link.** The record of the Organization a Reference names, as the row's
/// predicate. One that names none is refused.
struct OrganizationLink {
    predicate: String,
    gap: String,
}

impl OrganizationLink {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(OrganizationLink {
            predicate: row.predicate()?,
            gap: row.gap()?,
        }))
    }
}

impl Rule for OrganizationLink {
    fn reads(&self) -> Reads<'_> {
        Reads::Members(&["reference"])
    }

    fn apply<'t>(&'t self, value: &Value, pointer: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let record = text(value, "reference")
            .and_then(|written| organization_record(written, Scope::of(ctx), ctx))
            .filter(|record| *record != ctx.record.name);
        match record {
            Some(record) => out.write(&self.predicate, term::iri(record)),
            None => out.refuse(&self.gap, pointer, held_by(value)),
        }
    }
}

/// Refuses each name of a practitioner but the chosen one.
fn refuse_other_names(practitioner: &Value, chosen: usize, pointer: &str, out: &mut Out) {
    for (place, name) in items(member(practitioner, "name")).iter().enumerate() {
        if place == chosen {
            continue;
        }
        let at = format!("{pointer}/name/{place}");
        let held = composed(name).map(term::text).or_else(|| literal(name));
        out.refuse(NAME_NOT_CARRIED, &at, held);
    }
}

/// **practitioner-name.** A practitioner's `foaf:name`, one of its names as written: the official
/// one, else the usual one, else the first neither old nor a maiden name. Every other is refused.
struct PractitionerName {
    predicate: String,
}

impl PractitionerName {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(PractitionerName {
            predicate: row.predicate()?,
        }))
    }
}

impl Rule for PractitionerName {
    fn reads(&self) -> Reads<'_> {
        Reads::Members(&["text", "family", "given", "prefix", "suffix", "use"])
    }

    fn apply<'t>(&'t self, names: &Value, pointer: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let practitioner = ctx.record.resource;
        let Some(chosen) = chosen_name(practitioner) else {
            out.refuse(NAME_NOT_CARRIED, pointer, literal(names));
            return;
        };
        let (place, name) = chosen;
        out.write(&self.predicate, term::text(name));
        let resource = pointer.strip_suffix("/name").unwrap_or_default();
        refuse_other_names(practitioner, place, resource, out);
    }
}

/// How the document names the resource at the record's place, if it does.
fn naming<'a>(ctx: &'a Ctx) -> Option<&'a Naming> {
    let place = format!("{}{}", ctx.record.selector, ctx.record.step);
    ctx.index.kept::<Parts>()?.named.get(&place)
}

/// **repeated-clinician.** An id another resource has, reported for a Practitioner not named by
/// its server, whose tables have none of the rows every kind has.
struct RepeatedClinician;

impl RepeatedClinician {
    fn make(_: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(RepeatedClinician))
    }
}

impl Rule for RepeatedClinician {
    fn apply<'t>(&'t self, resource: &Value, pointer: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let place = format!("{}{}", ctx.record.selector, ctx.record.step);
        let parts = ctx.index.kept::<Parts>();
        if parts.is_some_and(|parts| parts.kind(&place) != "from-server") {
            RepeatedId.apply(resource, pointer, ctx, out);
        }
    }
}

/// Says a resource that is no record and that nothing names is not carried, and that nothing in
/// it is to be told of further.
fn refuse_whole(resource: &Value, pointer: &str, out: &mut Out) {
    for name in resource
        .as_object()
        .into_iter()
        .flatten()
        .map(|(name, _)| name)
    {
        out.carried(&format!("{pointer}/{name}"));
    }
    out.refuse(
        NOT_MAPPED,
        pointer,
        member(resource, "resourceType").and_then(literal),
    );
}

/// **practitioner-held.** A Practitioner with no identifier to be named by is no record: the
/// participants that name it carry its name. One nothing names is refused whole; of one that is
/// named, its identifiers are refused, and its name where no participant states it.
struct PractitionerHeld;

impl PractitionerHeld {
    fn make(_: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(PractitionerHeld))
    }
}

impl Rule for PractitionerHeld {
    fn reads(&self) -> Reads<'_> {
        Reads::Members(&[
            "name/text",
            "name/family",
            "name/given",
            "name/prefix",
            "name/suffix",
            "name/use",
            "identifier/system",
            "identifier/value",
        ])
    }

    fn apply<'t>(&'t self, resource: &Value, pointer: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let Some(naming) = naming(ctx) else {
            refuse_whole(resource, pointer, out);
            return;
        };
        if let Some((place, name)) = chosen_name(resource) {
            if !naming.bare && !naming.displays.contains(&name) {
                let at = format!("{pointer}/name/{place}");
                out.refuse(NAME_NOT_CARRIED, &at, Some(term::text(name)));
            }
            refuse_other_names(resource, place, pointer, out);
        }
        for (place, identifier) in items(member(resource, "identifier")).iter().enumerate() {
            let held = member(identifier, "value")
                .and_then(literal)
                .or_else(|| literal(identifier));
            out.refuse(
                IDENTIFIER_NOT_CARRIED,
                &format!("{pointer}/identifier/{place}"),
                held,
            );
        }
    }
}

/// **practitioner-role.** A PractitionerRole is no record: a participant that names it takes its
/// practitioner, organization and specialties. One nothing names is refused whole; of one that
/// is named, what of those is not carried is refused.
struct RoleHeld;

impl RoleHeld {
    fn make(_: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(RoleHeld))
    }
}

impl Rule for RoleHeld {
    fn reads(&self) -> Reads<'_> {
        Reads::Members(&[
            "practitioner/reference",
            "practitioner/display",
            "organization/reference",
            "organization/display",
            "specialty/text",
            "specialty/coding/system",
            "specialty/coding/code",
            "specialty/coding/display",
        ])
    }

    fn apply<'t>(&'t self, resource: &Value, pointer: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        if naming(ctx).is_none() {
            refuse_whole(resource, pointer, out);
            return;
        }
        let server = ctx.source.facts.server();
        for (name, kind) in [
            ("practitioner", "Practitioner"),
            ("organization", "Organization"),
        ] {
            let Some(value) = member(resource, name) else {
                continue;
            };
            let Some(written) = text(value, "reference") else {
                if member(value, "display").and_then(words).is_none() {
                    let at = format!("{pointer}/{name}");
                    out.refuse(NOT_NAMED, &at, held_by(value));
                }
                continue;
            };
            let target = resolve(written, Scope::of(ctx), ctx.index, server);
            let of_it = target.kind.as_deref().is_none_or(|one| one == kind);
            if !of_it || (target.held.is_empty() && target.remote.is_none()) {
                let at = format!("{pointer}/{name}/reference");
                out.refuse(NOT_NAMED, &at, Some(term::text(written)));
            }
        }
        let Some(specialties) = member(resource, "specialty") else {
            return;
        };
        let at = format!("{pointer}/specialty");
        // What is written here is of no record, and is dropped: only what is refused is told.
        for (place, specialty) in listed(specialties, &at, ELEMENT_NOT_READ, out)
            .iter()
            .enumerate()
        {
            let terms = Terms::coded(
                cascade!("specialtyText"),
                cascade!("specialtyCode"),
                cascade!("specialtyCodeInOtherSystem"),
            );
            let at = format!("{at}/{place}");
            let on = Subject::Node("role".to_owned());
            write_terms(specialty, &at, terms, &on, ctx, false, out);
        }
    }
}

/// **location-held.** A Location is no record: a place that names it takes its name. One nothing
/// names is refused whole, and its name where each place that names it states another.
struct LocationHeld;

impl LocationHeld {
    fn make(_: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(LocationHeld))
    }
}

impl Rule for LocationHeld {
    fn reads(&self) -> Reads<'_> {
        Reads::Members(&["name"])
    }

    fn apply<'t>(&'t self, resource: &Value, pointer: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let Some(naming) = naming(ctx) else {
            refuse_whole(resource, pointer, out);
            return;
        };
        let Some(name) = member(resource, "name") else {
            return;
        };
        let read = words(name)
            .filter(|name| naming.bare || naming.displays.iter().any(|display| display == name));
        if read.is_none() {
            out.refuse(ELEMENT_NOT_READ, &format!("{pointer}/name"), literal(name));
        }
    }
}
