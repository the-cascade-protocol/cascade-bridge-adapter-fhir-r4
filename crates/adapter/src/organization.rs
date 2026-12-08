//! Which Organization is a record, and what its version holds.
//!
//! An Organization from a server is a record, named by its server and id. Any other is a record
//! only where a document names it: the custodian or an author of a document's Composition, or
//! the performer of a Diagnostic Implication. It is then named by an identifier, never by its
//! id, which only the document gives it.

use crate::{contained, report::organization_name, text};
use cascade_convert::rules::{items, member};
use cascade_convert::term;
use cascade_convert::{record_name, Ctx, Make, Object, Out, Params, Reads, Rule, Subject};
use regex::Regex;
use serde_json::Value;
use std::collections::{BTreeSet, HashMap};
use std::sync::LazyLock;

pub(crate) fn named(name: &str) -> Option<Make> {
    Some(match name {
        "organization-identifier" => Identifier::make,
        "postal-address" => PostalAddress::make,
        "document-roles" => DocumentRoles::make,
        "duplicate-organization" => Duplicate::make,
        "not-mapped" => NotMapped::make,
        _ => return None,
    })
}

const NAMING: &str = "https://ns.cascadeprotocol.org/cascade#OrganizationNamingRule";
const NPI_OID: &str = "urn:oid:2.16.840.1.113883.4.6";
const NPI: &str = "http://hl7.org/fhir/sid/us-npi";
const RFC_3986: &str = "urn:ietf:rfc:3986";
const GENOMICS: &str = "http://hl7.org/fhir/uv/genomics-reporting/CodeSystem/tbd-codes-cs";
const CUSTODIAN: &str = "https://ns.cascadeprotocol.org/cascade#CustodianRole";
const AUTHOR: &str = "https://ns.cascadeprotocol.org/cascade#AuthorRole";

fn regex(pattern: &str) -> Regex {
    Regex::new(pattern).expect("a regular expression")
}

static HISTORY: LazyLock<Regex> = LazyLock::new(|| regex(r"/_history/[A-Za-z0-9.-]{1,64}$"));
static OID: LazyLock<Regex> = LazyLock::new(|| regex(r"^urn:oid:[0-2](\.(0|[1-9][0-9]*))+$"));
static UUID: LazyLock<Regex> = LazyLock::new(|| {
    regex(r"^urn:uuid:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")
});

/// An identifier's system as it types the value: the NPI's OID is the NPI's URI.
fn kept_system(system: &str) -> &str {
    if system == NPI_OID {
        NPI
    } else {
        system
    }
}

/// The identifier an Organization a document names is named by: of its identifiers that are an
/// NPI, or whose system is an OID or a UUID, or a URI that is one, the NPI, else the least by
/// system, then value, so the order they are listed in never changes it.
fn naming_identifier(organization: &Value) -> Option<(String, String)> {
    items(member(organization, "identifier"))
        .iter()
        .filter_map(|identifier| {
            let system = kept_system(text(identifier, "system")?);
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

/// An address as text: its text, or else its first four lines, then city, state, postal code
/// and country, one to a line.
fn address(postal: &Value) -> Option<String> {
    if let Some(whole) = text(postal, "text").filter(|whole| !whole.is_empty()) {
        return Some(whole.to_owned());
    }
    let lines = items(member(postal, "line"))
        .iter()
        .take(4)
        .map(Value::as_str);
    let parts = ["city", "state", "postalCode", "country"]
        .into_iter()
        .map(|part| text(postal, part));
    let joined: Vec<&str> = lines.chain(parts).flatten().collect();
    let joined = joined.join("\n");
    (!joined.is_empty()).then_some(joined)
}

/// An identifier with a value as it is carried: the value, and the system that types it.
fn identifier(identifier: &Value) -> Option<(Option<&str>, &str)> {
    let value = text(identifier, "value").filter(|value| !value.is_empty())?;
    Some((text(identifier, "system").map(kept_system), value))
}

/// What an Organization's version would carry, an item at a time.
fn content(organization: &Value) -> BTreeSet<String> {
    let name = text(organization, "name")
        .filter(|name| !name.is_empty())
        .map(|name| format!("name {name}"));
    let identifiers = items(member(organization, "identifier"))
        .iter()
        .filter_map(identifier)
        .map(|(system, value)| format!("identifier {} {value}", system.unwrap_or_default()));
    let addresses = items(member(organization, "address"))
        .iter()
        .filter_map(address)
        .map(|address| format!("address {address}"));
    name.into_iter()
        .chain(identifiers)
        .chain(addresses)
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
    /// The top resource a reference by `#` is read within.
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

/// What each Organization of the document is, by its place, and the name of the record each
/// reference to one names, by what the reference says and the resource it is read within.
#[derive(Default)]
pub(crate) struct Standings {
    at: HashMap<String, Standing>,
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
                    url: text(envelope, "fullUrl").filter(|_| !is_contained),
                    rank: format!("{entry:0>10}{at:0>10}"),
                }),
                Some("Composition")
                    if !is_contained && (step.is_empty() || selector == "/entry/0") =>
                {
                    if let Some(custodian) = member(held, "custodian") {
                        self.refer(custodian, &container, Some(CUSTODIAN));
                    }
                    for author in items(member(held, "author")) {
                        self.refer(author, &container, Some(AUTHOR));
                    }
                }
                Some("Observation") if is_diagnostic_implication(held) => {
                    for performer in items(member(held, "performer")) {
                        self.refer(performer, &container, None);
                    }
                }
                _ => {}
            }
        }
    }

    fn refer(&mut self, reference: &Value, container: &str, role: Option<&'static str>) {
        let Some(written) = text(reference, "reference") else {
            return;
        };
        let target = HISTORY.replace(written, "").into_owned();
        let scope = if target.starts_with('#') {
            container.to_owned()
        } else {
            String::new()
        };
        self.references.push(Reference {
            target,
            scope,
            role,
        });
    }

    /// The one Organization a reference names: by `#` and its id within the resource holding
    /// it, an entry by its `fullUrl`, or by its type and id.
    fn resolved(&self, reference: &Reference) -> Option<usize> {
        let mut holding = self.found.iter().enumerate().filter(|(_, found)| {
            let id = text(found.resource, "id");
            if found.is_contained {
                found.container == reference.scope
                    && id.is_some_and(|id| reference.target.strip_prefix('#') == Some(id))
            } else {
                reference.scope.is_empty()
                    && (id.is_some_and(|id| {
                        reference.target.strip_prefix("Organization/") == Some(id)
                    }) || found.url == Some(reference.target.as_str()))
            }
        });
        match (holding.next(), holding.next()) {
            (Some((at, _)), None) => Some(at),
            _ => None,
        }
    }

    /// Works out what each Organization is, once every top resource is read.
    pub(crate) fn settle(&self, server: Option<&str>) -> Standings {
        // Each reference that names one Organization, with the role it names it in.
        let naming: Vec<(usize, Option<&'static str>)> = self
            .references
            .iter()
            .filter_map(|reference| Some((self.resolved(reference)?, reference.role)))
            .collect();
        let roles_of = |among: &dyn Fn(usize) -> bool| {
            let mut roles: Vec<&'static str> = naming
                .iter()
                .filter(|(at, _)| among(*at))
                .filter_map(|(_, role)| *role)
                .collect();
            roles.sort_unstable();
            roles.dedup();
            roles
        };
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
                let repeated = self.found.iter().any(|other| {
                    !other.is_contained
                        && other.place != found.place
                        && text(other.resource, "id") == Some(id)
                });
                let name = organization_name(&server, id);
                names.insert(at, name.clone());
                let is = if repeated {
                    Standing::Repeated
                } else {
                    Standing::FromServer {
                        name,
                        roles: roles_of(&|named| named == at),
                    }
                };
                standing.insert(found.place.clone(), is);
            } else if naming.iter().any(|(named, _)| *named == at) {
                if let Some(identifier) = naming_identifier(found.resource) {
                    named.entry(identifier).or_default().push(at);
                }
            }
        }
        for ((system, value), members) in named {
            // The version is read from the one a custodian names, else from the first.
            let kept = *members
                .iter()
                .min_by_key(|at| {
                    let custodian = naming
                        .iter()
                        .any(|(named, role)| named == *at && *role == Some(CUSTODIAN));
                    (!custodian, &self.found[**at].rank, &self.found[**at].place)
                })
                .expect("a group has a member");
            let carried = content(self.found[kept].resource);
            for at in &members {
                let found = &self.found[*at];
                names.insert(*at, record_name(NAMING, &[&system, &value]));
                let is = if *at == kept {
                    Standing::Named {
                        name: record_name(NAMING, &[&system, &value]),
                        roles: roles_of(&|named| members.contains(&named)),
                    }
                } else {
                    Standing::Duplicate {
                        system: system.clone(),
                        value: value.clone(),
                        more: !content(found.resource).is_subset(&carried),
                    }
                };
                standing.insert(found.place.clone(), is);
            }
        }
        let named = self
            .references
            .iter()
            .filter_map(|reference| {
                let name = names.get(&self.resolved(reference)?)?;
                Some((
                    (reference.target.clone(), reference.scope.clone()),
                    name.clone(),
                ))
            })
            .collect();
        Standings {
            at: standing,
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
    /// a version, and the top resource it is read within where it begins `#`, else nothing.
    pub(crate) fn named_by(&self, target: &str, scope: &str) -> Option<&str> {
        let name = self.named.get(&(target.to_owned(), scope.to_owned()))?;
        Some(name.as_str())
    }

    /// The name of the record the Organization at a place is.
    pub(crate) fn name(&self, place: &str) -> Option<&str> {
        match self.at(place)? {
            Standing::FromServer { name, .. } | Standing::Named { name, .. } => Some(name),
            _ => None,
        }
    }
}

fn is_diagnostic_implication(observation: &Value) -> bool {
    items(member(observation, "code").and_then(|code| member(code, "coding")))
        .iter()
        .any(|coding| {
            text(coding, "system") == Some(GENOMICS)
                && text(coding, "code") == Some("diagnostic-implication")
        })
}

/// What the document says of the record's Organization.
fn standing<'a>(ctx: &'a Ctx) -> Option<&'a Standing> {
    let place = format!("{}{}", ctx.record.selector, ctx.record.step);
    ctx.index.kept::<Standings>()?.at(&place)
}

/// **organization-identifier.** An identifier with a value, as the value typed by its system,
/// the NPI's OID as the NPI's URI; with no system, a plain string.
struct Identifier {
    predicate: String,
}

impl Identifier {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(Identifier {
            predicate: row.predicate()?,
        }))
    }
}

impl Rule for Identifier {
    fn reads(&self) -> Reads<'_> {
        Reads::Members(&["system", "value"])
    }

    fn apply<'t>(&'t self, value: &Value, _: &str, _: &Ctx, out: &mut Out<'_, 't>) {
        match identifier(value) {
            Some((Some(system), value)) if term::is_iri(system) => {
                out.write(&self.predicate, term::typed(value, system));
            }
            Some((None, value)) => out.write(&self.predicate, term::text(value)),
            _ => {}
        }
    }
}

/// **postal-address.** An address as text: its text, or else its first four lines, then city,
/// state, postal code and country, one to a line. One with none of them is no address.
struct PostalAddress {
    predicate: String,
}

impl PostalAddress {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(PostalAddress {
            predicate: row.predicate()?,
        }))
    }
}

impl Rule for PostalAddress {
    fn reads(&self) -> Reads<'_> {
        Reads::Members(&["text", "line", "city", "state", "postalCode", "country"])
    }

    fn apply<'t>(&'t self, postal: &Value, _: &str, _: &Ctx, out: &mut Out<'_, 't>) {
        if let Some(address) = address(postal) {
            out.write(&self.predicate, term::text(address));
        }
    }
}

const GENERATED_BY: &str = "http://www.w3.org/ns/prov#wasGeneratedBy";
const ATTRIBUTED_TO: &str = "http://www.w3.org/ns/prov#wasAttributedTo";
const ASSOCIATION: &str = "http://www.w3.org/ns/prov#qualifiedAssociation";
const AGENT: &str = "http://www.w3.org/ns/prov#agent";
const HAD_ROLE: &str = "http://www.w3.org/ns/prov#hadRole";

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
        let record = || term::iri(ctx.record.name.as_str());
        for role in roles {
            let local = role.rsplit('#').next().unwrap_or(role);
            let writing = format!("writing as {local}");
            let association = format!("association as {local}");
            out.write_on(Subject::Document, ATTRIBUTED_TO, record());
            out.write_on(
                Subject::Document,
                GENERATED_BY,
                Object::Unnamed(writing.clone()),
            );
            out.write_on(
                Subject::Unnamed(writing),
                ASSOCIATION,
                Object::Unnamed(association.clone()),
            );
            out.write_on(Subject::Unnamed(association.clone()), AGENT, record());
            out.write_on(Subject::Unnamed(association), HAD_ROLE, term::iri(*role));
        }
    }
}

const DUPLICATE: &str =
    "https://ns.cascadeprotocol.org/adapter/fhir-r4/v1-draft#duplicateOrganizationNotCarried";

/// **duplicate-organization.** An Organization whose record another gives the version of,
/// holding a name, an identifier or an address that version does not carry, is refused at the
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

const NOT_MAPPED: &str =
    "https://ns.cascadeprotocol.org/adapter/fhir-r4/v1-draft#resourceTypeNotMapped";

/// **not-mapped.** A resource the adapter makes no record of is reported whole, holding its type.
struct NotMapped;

impl NotMapped {
    fn make(_: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(NotMapped))
    }
}

impl Rule for NotMapped {
    fn apply<'t>(&'t self, resource: &Value, pointer: &str, _: &Ctx, out: &mut Out<'_, 't>) {
        let kind = text(resource, "resourceType").map(term::text);
        out.refuse(NOT_MAPPED, pointer, kind);
    }
}
