//! Which Organization is a record, and what its version holds.
//!
//! An Organization from a server is a record, named by its server and id. Any other is a record
//! only where a document names it: the custodian or an author of a document's Composition, or
//! the performer of a Diagnostic Implication. It is then named by an identifier, never by its
//! id, which only the document gives it.

use crate::reference::{self, Written};
use crate::rules::{carried_identifier, identifier_type, NPI, NPI_OID, RFC_3986};
use crate::{contained, genomics, regex, text};
use cascade_convert::literal;
use cascade_convert::organization::{
    document_roles, duplicates, named_by_identifier, named_on_server, AUTHOR_ROLE, CUSTODIAN_ROLE,
};
use cascade_convert::rules::{items, member};
use cascade_convert::term;
use cascade_convert::{Ctx, Make, Out, Params, Reads, Rule};
use regex::Regex;
use serde_json::Value;
use std::collections::{BTreeSet, HashMap};
use std::sync::LazyLock;

pub(crate) fn named(name: &str) -> Option<Make> {
    Some(match name {
        "part-of" => PartOf::make,
        "reported" => Reported::make,
        "document-roles" => DocumentRoles::make,
        "duplicate-organization" => Duplicate::make,
        _ => return None,
    })
}

static OID: LazyLock<Regex> = LazyLock::new(|| regex(r"^urn:oid:[0-2](\.(0|[1-9][0-9]*))+$"));
static UUID: LazyLock<Regex> = LazyLock::new(|| {
    regex(r"^urn:uuid:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")
});

/// The identifier an Organization a document names is named by: of its identifiers that are an
/// NPI, or whose system is an OID or a UUID, or a URI that is one, the NPI, else the least by
/// system, then value, so the order they are listed in never changes it.
fn naming_identifier(organization: &Value) -> Option<(String, String)> {
    items(member(organization, "identifier"))
        .iter()
        .filter_map(|identifier| {
            let system = identifier_type(text(identifier, "system")?);
            let system = system.as_str();
            let value = text(identifier, "value").filter(|value| !value.is_empty())?;
            let names = system == NPI
                || OID.is_match(system)
                || UUID.is_match(system)
                || (system == RFC_3986
                    && value != NPI_OID
                    && (OID.is_match(value) || UUID.is_match(value)));
            names.then(|| (u8::from(system != NPI), system.to_owned(), value.to_owned()))
        })
        .min_by(|one, other| {
            let key =
                |(rank, system, value): &(u8, String, String)| format!("{rank}{system} {value}");
            key(one).cmp(&key(other))
        })
        .map(|(_, system, value)| (system, value))
}

/// The members of each item of an Organization's list that its version carries.
const CARRIED: [(&str, &[&str]); 3] = [
    (
        "address",
        &[
            "use",
            "type",
            "text",
            "line",
            "city",
            "district",
            "state",
            "postalCode",
            "country",
            "period",
        ],
    ),
    ("telecom", &["system", "value", "use", "rank", "period"]),
    ("type", &["text", "coding"]),
];

/// What an Organization holds that its version carries, or is told of, an item at a time.
fn content(organization: &Value) -> BTreeSet<String> {
    let name = text(organization, "name")
        .filter(|name| !name.is_empty())
        .map(|name| format!("name {name}"));
    let identifiers = items(member(organization, "identifier"))
        .iter()
        .filter_map(carried_identifier)
        .map(|identifier| format!("identifier {identifier}"));
    let listed = CARRIED.into_iter().flat_map(|(list, members)| {
        items(member(organization, list))
            .iter()
            .filter_map(move |item| {
                let held: Vec<String> = members
                    .iter()
                    .filter_map(|name| Some((name, member(item, name)?)))
                    .filter(|(_, value)| value.as_str().is_none_or(|one| !one.trim().is_empty()))
                    .map(|(name, value)| format!("{name} {value}"))
                    .collect();
                (!held.is_empty()).then(|| format!("{list} {}", held.join(" ")))
            })
    });
    let part_of = member(organization, "partOf")
        .and_then(|part_of| text(part_of, "reference"))
        .map(|reference| format!("partOf {}", reference::unversioned(reference)));
    let untold = ["contact", "alias"].into_iter().flat_map(|list| {
        items(member(organization, list))
            .iter()
            .filter(|item| item.as_str().is_none_or(|one| !one.trim().is_empty()))
            .map(move |item| format!("{list} {item}"))
    });
    name.into_iter()
        .chain(identifiers)
        .chain(listed)
        .chain(part_of)
        .chain(untold)
        .collect()
}

/// What an Organization is to the document.
pub(crate) enum Standing {
    /// A record named by its server and id, and the roles the document names it in.
    FromServer {
        name: String,
        roles: Vec<&'static str>,
    },
    /// From a server, with an id another Organization of the document has: no record.
    Repeated,
    /// A record named by its identifier, whose version this Organization gives.
    Named {
        name: String,
        roles: Vec<&'static str>,
    },
    /// One whose record another Organization gives the version of: the identifier the record
    /// is named by, and what this one holds that the version does not carry.
    Duplicate {
        system: String,
        value: String,
        more: bool,
    },
}

struct Found<'d> {
    place: String,
    /// The top resource it stands in, or is.
    container: String,
    resource: &'d Value,
    is_contained: bool,
    url: Option<&'d str>,
    /// Where it stands among the document's Organizations: its entry, then its place within it.
    rank: String,
}

struct Reference {
    target: String,
    /// What it is read against, as [`scope_of`] says.
    scope: String,
    role: Option<&'static str>,
}

/// Every Organization of the document and every reference that can make one a record, read one
/// top resource at a time.
#[derive(Default)]
pub(crate) struct Organizations<'d> {
    found: Vec<Found<'d>>,
    references: Vec<Reference>,
}

/// Each Organization a reference names, with the roles the references name it in.
type Naming = HashMap<usize, Vec<&'static str>>;

/// What a reference, `/_history/<version>` not read, is read against: the top resource holding
/// it for one by `#`, its entry's `fullUrl` for a relative one, else nothing.
pub(crate) fn scope_of<'a>(target: &str, container: &'a str, url: Option<&'a str>) -> &'a str {
    match reference::read(target) {
        Written::Contained(_) => container,
        Written::Typed(typed) if typed.base.is_none() => url.unwrap_or_default(),
        _ => "",
    }
}

/// The roles the references name some of the Organizations in.
fn roles_of(naming: &Naming, among: &[usize]) -> Vec<&'static str> {
    let mut roles: Vec<&'static str> = among
        .iter()
        .filter_map(|at| naming.get(at))
        .flatten()
        .copied()
        .collect();
    roles.sort_unstable();
    roles.dedup();
    roles
}

/// Where each Organization is found, under each way a reference names one, so that a reference
/// does not walk them all. A contained one has no `fullUrl` and is under its container and id.
#[derive(Default)]
struct ByName<'d> {
    id: HashMap<&'d str, Vec<usize>>,
    url: HashMap<&'d str, Vec<usize>>,
    contained: HashMap<(String, &'d str), Vec<usize>>,
}

/// The one at a name, where it has one.
fn only(places: Option<&Vec<usize>>) -> Option<usize> {
    match places.map(Vec::as_slice) {
        Some([one]) => Some(*one),
        _ => None,
    }
}

/// What each Organization of the document is, by its place, and the name of the record each
/// reference to one names, by what the reference says and what it is read against.
#[derive(Default)]
pub(crate) struct Standings {
    at: HashMap<String, Standing>,
    /// The name of the record a reference to the Organization at each place names.
    linked: HashMap<String, String>,
    named: HashMap<(String, String), String>,
}

impl<'d> Organizations<'d> {
    /// Reads one top resource, at its selector, and what it contains.
    pub(crate) fn read(
        &mut self,
        selector: &str,
        step: &str,
        envelope: &'d Value,
        resource: &'d Value,
    ) {
        let container = format!("{selector}{step}");
        let entry = selector.strip_prefix("/entry/").unwrap_or_default();
        let inside = contained(resource);
        let url = text(envelope, "fullUrl");
        let all = std::iter::once((String::new(), resource, 0)).chain(
            inside
                .iter()
                .enumerate()
                .map(|(at, (step, held))| (step.clone(), *held, at + 1)),
        );
        for (inner, held, at) in all {
            let is_contained = at > 0;
            match text(held, "resourceType") {
                Some("Organization") => self.found.push(Found {
                    place: format!("{container}{inner}"),
                    container: container.clone(),
                    resource: held,
                    is_contained,
                    url: url.filter(|_| !is_contained),
                    rank: format!("{entry:0>10}{at:0>10}"),
                }),
                Some("Composition")
                    if !is_contained && (step.is_empty() || selector == "/entry/0") =>
                {
                    if let Some(custodian) = member(held, "custodian") {
                        self.refer(custodian, &container, url, Some(CUSTODIAN_ROLE));
                    }
                    for author in items(member(held, "author")) {
                        self.refer(author, &container, url, Some(AUTHOR_ROLE));
                    }
                }
                Some("Observation") if genomics::kind(held) == Some("interpretation") => {
                    for performer in items(member(held, "performer")) {
                        self.refer(performer, &container, url, None);
                    }
                }
                _ => {}
            }
            for reference in crate::participant::organization_references(held) {
                self.refer(reference, &container, url, None);
            }
        }
    }

    fn refer(
        &mut self,
        reference: &Value,
        container: &str,
        url: Option<&str>,
        role: Option<&'static str>,
    ) {
        let Some(written) = text(reference, "reference") else {
            return;
        };
        let target = reference::unversioned(written).to_owned();
        let scope = scope_of(&target, container, url).to_owned();
        self.references.push(Reference {
            target,
            scope,
            role,
        });
    }

    fn by_name(&self) -> ByName<'d> {
        let mut by = ByName::default();
        for (at, found) in self.found.iter().enumerate() {
            let id = text(found.resource, "id");
            if found.is_contained {
                if let Some(id) = id {
                    let key = (found.container.clone(), id);
                    by.contained.entry(key).or_default().push(at);
                }
                continue;
            }
            if let Some(id) = id {
                by.id.entry(id).or_default().push(at);
            }
            if let Some(url) = found.url {
                by.url.entry(url).or_default().push(at);
            }
        }
        by
    }

    /// The one Organization a reference names: by `#` and its id within the resource holding
    /// it, an entry by its `fullUrl`, or by its type and id.
    ///
    /// A relative reference names the entry at the base of the referring entry's `fullUrl`.
    /// Where the caller names a server, or the referring entry has no `fullUrl` to give a base,
    /// it else names the one Organization of that id. Otherwise it names no other.
    fn resolved(&self, reference: &Reference, by: &ByName, served: bool) -> Option<usize> {
        let scope = reference.scope.as_str();
        match reference::read(&reference.target) {
            Written::Contained(id) => only(by.contained.get(&(scope.to_owned(), id))),
            Written::Typed(typed) if typed.base.is_none() && typed.kind == "Organization" => {
                let beside = match reference::read(scope) {
                    Written::Typed(own) => own
                        .base
                        .and_then(|base| by.url.get(format!("{base}/{}", typed.relative).as_str())),
                    _ => None,
                };
                let ids = by.id.get(typed.id);
                if served || scope.is_empty() {
                    only(beside).or_else(|| only(ids))
                } else {
                    only(beside)
                }
            }
            _ => only(by.url.get(reference.target.as_str())),
        }
    }

    /// What each of the Organizations a document names by one identifier is: the one a
    /// custodian names, else the first, gives the record's version, and each other is a
    /// duplicate of it.
    fn settle_named(
        &self,
        system: &str,
        value: &str,
        members: &[usize],
        naming: &Naming,
        names: &mut HashMap<usize, String>,
        standing: &mut HashMap<String, Standing>,
    ) {
        let elements: Vec<_> = members
            .iter()
            .map(|at| {
                let custodian = naming
                    .get(at)
                    .is_some_and(|roles| roles.contains(&CUSTODIAN_ROLE));
                let found = &self.found[*at];
                (
                    (!custodian, &found.rank, &found.place),
                    content(found.resource),
                )
            })
            .collect();
        let Some((kept, holding_more)) = duplicates(&elements) else {
            return;
        };
        for (place, at) in members.iter().enumerate() {
            let found = &self.found[*at];
            names.insert(*at, named_by_identifier(system, value));
            let is = if place == kept {
                Standing::Named {
                    name: named_by_identifier(system, value),
                    roles: roles_of(naming, members),
                }
            } else {
                Standing::Duplicate {
                    system: system.to_owned(),
                    value: value.to_owned(),
                    more: holding_more.contains(&place),
                }
            };
            standing.insert(found.place.clone(), is);
        }
    }

    /// Works out what each Organization is, once every top resource is read.
    pub(crate) fn settle(&self, server: Option<&str>) -> Standings {
        let by = self.by_name();
        // The Organization each reference names, read once.
        let resolved: Vec<Option<usize>> = self
            .references
            .iter()
            .map(|reference| self.resolved(reference, &by, server.is_some()))
            .collect();
        let mut naming = Naming::new();
        for (reference, at) in self.references.iter().zip(&resolved) {
            if let Some(at) = at {
                naming.entry(*at).or_default().extend(reference.role);
            }
        }
        let from_server = |found: &Found<'d>| -> Option<(String, &'d str)> {
            let id = text(found.resource, "id")?;
            let served =
                !found.is_contained && !found.url.is_some_and(|url| url.starts_with("urn:uuid:"));
            served.then_some((server?.to_owned(), id))
        };
        // The Organizations a document names by an identifier, under that identifier.
        let mut named: HashMap<(String, String), Vec<usize>> = HashMap::new();
        let mut standing = HashMap::new();
        // The name of the record each Organization would be, a record or not.
        let mut names: HashMap<usize, String> = HashMap::new();
        for (at, found) in self.found.iter().enumerate() {
            if let Some((server, id)) = from_server(found) {
                let repeated = by.id.get(id).is_some_and(|ids| ids.len() > 1);
                let name = named_on_server(&server, id);
                names.insert(at, name.clone());
                let is = if repeated {
                    Standing::Repeated
                } else {
                    Standing::FromServer {
                        name,
                        roles: roles_of(&naming, &[at]),
                    }
                };
                standing.insert(found.place.clone(), is);
            } else if naming.contains_key(&at) {
                if let Some(identifier) = naming_identifier(found.resource) {
                    named.entry(identifier).or_default().push(at);
                }
            }
        }
        for ((system, value), members) in named {
            self.settle_named(
                &system,
                &value,
                &members,
                &naming,
                &mut names,
                &mut standing,
            );
        }
        let named = self
            .references
            .iter()
            .zip(&resolved)
            .filter_map(|(reference, at)| {
                let name = names.get(&(*at)?)?;
                Some((
                    (reference.target.clone(), reference.scope.clone()),
                    name.clone(),
                ))
            })
            .collect();
        let linked = names
            .into_iter()
            .map(|(at, name)| (self.found[at].place.clone(), name))
            .collect();
        Standings {
            at: standing,
            linked,
            named,
        }
    }
}

impl Standings {
    /// What the Organization at a place is; none for one the adapter does not read.
    pub(crate) fn at(&self, place: &str) -> Option<&Standing> {
        self.at.get(place)
    }

    /// The table of the Organization at a place, as its `when` names it.
    pub(crate) fn kind(&self, place: &str) -> &'static str {
        match self.at(place) {
            Some(Standing::FromServer { .. }) => "from-server",
            Some(Standing::Repeated) => "repeated",
            Some(Standing::Named { .. }) => "named",
            Some(Standing::Duplicate { .. }) => "duplicate",
            None => "not-read",
        }
    }

    /// The name of the record of the one Organization a reference names: what it says, without
    /// a version, and what it is read against, as [`scope_of`] says.
    pub(crate) fn named_by(&self, target: &str, scope: &str) -> Option<&str> {
        let name = self.named.get(&(target.to_owned(), scope.to_owned()))?;
        Some(name.as_str())
    }

    /// The name of the record a reference to the Organization at a place names: its own, the
    /// one it is a duplicate of, or, for an id a server's document repeats, that id's.
    pub(crate) fn linked(&self, place: &str) -> Option<&str> {
        self.linked.get(place).map(String::as_str)
    }

    /// The name of the record the Organization at a place is.
    pub(crate) fn name(&self, place: &str) -> Option<&str> {
        match self.at(place)? {
            Standing::FromServer { name, .. } | Standing::Named { name, .. } => Some(name),
            _ => None,
        }
    }
}

/// What the document says of the record's Organization.
fn standing<'a>(ctx: &'a Ctx) -> Option<&'a Standing> {
    let place = format!("{}{}", ctx.record.selector, ctx.record.step);
    ctx.index.kept::<Standings>()?.at(&place)
}

/// **document-roles.** For each role a document's Composition names the Organization in, its
/// custodian or an author: the role on an association of an act that generated the document,
/// and the record as what the document was attributed to.
struct DocumentRoles;

impl DocumentRoles {
    fn make(_: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(DocumentRoles))
    }
}

impl Rule for DocumentRoles {
    fn apply<'t>(&'t self, _: &Value, _: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let roles = match standing(ctx) {
            Some(Standing::FromServer { roles, .. } | Standing::Named { roles, .. }) => roles,
            _ => return,
        };
        document_roles(&ctx.record.name, roles, out);
    }
}

const DUPLICATE: &str =
    "https://ns.cascadeprotocol.org/adapter/fhir-r4/v1-draft#duplicateOrganizationNotCarried";

/// **duplicate-organization.** An Organization whose record another gives the version of,
/// holding something that version does not carry, is refused at the
/// Organization, holding the identifier the record is named by, typed by its system.
struct Duplicate;

impl Duplicate {
    fn make(_: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(Duplicate))
    }
}

impl Rule for Duplicate {
    fn apply<'t>(&'t self, _: &Value, pointer: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        if let Some(Standing::Duplicate {
            system,
            value,
            more: true,
        }) = standing(ctx)
        {
            let held = term::typed(value.as_str(), system.as_str());
            out.refuse(DUPLICATE, pointer, Some(held));
        }
    }
}

const NOT_NAMED: &str = fhirr4!("linkedRecordNotNamed");

/// Where the resource held at a selector stands, as the standings are kept.
fn place_of(selector: &str) -> String {
    if selector.starts_with("/entry/") {
        format!("{selector}/resource")
    } else {
        selector.to_owned()
    }
}

/// The name of the record of the Organization a reference names, where it names one: a
/// contained one or one the document holds by the record it is, and one on the caller's server
/// that the document does not hold by its server and id.
fn organization_named(written: &str, ctx: &Ctx) -> Option<String> {
    let standings = ctx.index.kept::<Standings>()?;
    let of_entry = |url: &str| {
        let held = reference::entry(ctx, url)?;
        standings
            .linked(&place_of(&held.selector))
            .map(str::to_owned)
    };
    match reference::read(written) {
        Written::Contained(id) => {
            let step = if ctx.record.step.starts_with("/resource") {
                "/resource"
            } else {
                ""
            };
            let pointer = ctx
                .index
                .kept::<reference::ContainedIds>()?
                .pointers(&ctx.record.selector, id)
                .first()?;
            let inside = pointer.replace("~1", "/").replace("~0", "~");
            let place = format!("{}{step}{inside}", ctx.record.selector);
            standings.linked(&place).map(str::to_owned)
        }
        Written::Urn(urn) => of_entry(urn),
        Written::Typed(typed) if typed.kind == "Organization" => match ctx.source.facts.server() {
            // An id the server's document repeats is still that id's record.
            Some(server)
                if matches!(typed.server(ctx), reference::Server::Named(_))
                    && !reference::held_under_urn(ctx, "Organization", typed.id) =>
            {
                let key = reference::key("Organization", typed.id);
                let mut held = ctx.index.under(&key);
                match held.next() {
                    Some(held) => standings
                        .linked(&place_of(&held.selector))
                        .map(str::to_owned),
                    None => Some(named_on_server(server, typed.id)),
                }
            }
            Some(_) => None,
            None => {
                let own = text(ctx.record.envelope, "fullUrl")?;
                let (None, Written::Typed(own)) = (typed.base, reference::read(own)) else {
                    return None;
                };
                of_entry(&format!("{}/{}", own.base?, typed.relative))
            }
        },
        _ => None,
    }
}

/// **part-of.** The record of the Organization a Reference names, as an Organization's record is
/// named. One that names none is refused, at its `reference` where it has one.
struct PartOf {
    predicate: String,
}

impl PartOf {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(PartOf {
            predicate: row.predicate()?,
        }))
    }
}

impl Rule for PartOf {
    fn reads(&self) -> Reads<'_> {
        Reads::Members(&["reference"])
    }

    fn apply<'t>(&'t self, value: &Value, pointer: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let Some(written) = text(value, "reference") else {
            let held = member(value, "display")
                .or_else(|| member(value, "identifier").and_then(|held| member(held, "value")))
                .and_then(literal)
                .or_else(|| literal(value));
            out.refuse(NOT_NAMED, pointer, held);
            return;
        };
        match organization_named(written, ctx).filter(|name| *name != ctx.record.name) {
            Some(name) => out.write(&self.predicate, term::iri(name)),
            None => {
                let at = format!("{pointer}/reference");
                out.refuse(NOT_NAMED, &at, Some(term::text(written)));
            }
        }
    }
}

/// **reported.** Nothing is written; the value is read, and reported under the row's gap.
struct Reported {
    gap: String,
}

impl Reported {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(Reported { gap: row.gap()? }))
    }
}

impl Rule for Reported {
    fn apply<'t>(&'t self, value: &Value, pointer: &str, _: &Ctx, out: &mut Out<'_, 't>) {
        out.refuse(&self.gap, pointer, literal(value));
    }
}
