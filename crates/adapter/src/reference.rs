//! One reading of a FHIR reference, for every rule that follows one.

use crate::{contained, source_version, text, top_name, top_of, CONTAINED, FROM_DOCUMENT};
use cascade_convert::{normalised_base_url, record_name, Ctx, Held};
use regex::Regex;
use serde_json::Value;
use std::collections::{BTreeSet, HashMap};
use std::sync::LazyLock;

// An id or a version is read at any length: FHIR caps it at 64 characters, and a server that
// sends a longer one names its resource by it all the same.
static HISTORY: LazyLock<Regex> = LazyLock::new(|| crate::regex(r"/_history/[A-Za-z0-9.-]+$"));
static TYPE_AND_ID: LazyLock<Regex> = LazyLock::new(|| {
    crate::regex(r"^(?:([A-Za-z][A-Za-z0-9+.-]*://.*[^/])/+)?(([A-Za-z]+)/([A-Za-z0-9.-]+))$")
});

/// What a reference is written as, `/_history/<version>` at its end not read.
pub(crate) enum Written<'a> {
    /// `#` and the id of a resource the top resource contains.
    Contained(&'a str),
    /// A `urn:uuid:` an entry is held under.
    Urn(&'a str),
    /// `<type>/<id>`, alone or after a server's base.
    Typed(Typed<'a>),
    /// Anything else.
    Other,
}

pub(crate) struct Typed<'a> {
    pub(crate) kind: &'a str,
    pub(crate) id: &'a str,
    /// `<type>/<id>` as written.
    pub(crate) relative: &'a str,
    /// What is written before the type, where anything is.
    pub(crate) base: Option<&'a str>,
}

/// The server a `<type>/<id>` names its resource on. A reference names a resource on one
/// server only: the one the caller says the document came from. The vocabulary's rules name a
/// record by the server its document came from and say nothing of a reference to another, so
/// no rule here names a record on another.
pub(crate) enum Server {
    /// The caller's own server: written alone, or after its base.
    Named(String),
    /// Written after the base of a server that is not the caller's, or where the caller names
    /// none.
    Another,
    /// Written alone, where FHIR gives that no meaning: from an entry held under a `urn:uuid:`,
    /// or to a resource the document holds under one.
    Undefined,
    /// Written after a base that is no server's.
    BaseRefused,
    /// Written alone, and the caller names no server.
    Unknown,
}

/// A reference without `/_history/<version>` at its end.
pub(crate) fn unversioned(written: &str) -> &str {
    HISTORY
        .find(written)
        .map_or(written, |version| &written[..version.start()])
}

pub(crate) fn read(written: &str) -> Written<'_> {
    let bare = unversioned(written);
    if let Some(id) = bare.strip_prefix('#') {
        return Written::Contained(id);
    }
    if bare.starts_with("urn:uuid:") {
        return Written::Urn(bare);
    }
    let Some(parts) = TYPE_AND_ID.captures(bare) else {
        return Written::Other;
    };
    let part = |group: usize| parts.get(group).map_or("", |part| part.as_str());
    Written::Typed(Typed {
        kind: part(3),
        id: part(4),
        relative: part(2),
        base: parts.get(1).map(|base| base.as_str()),
    })
}

/// Whether the record's own entry is held under a `urn:uuid:`.
pub(crate) fn from_urn_entry(ctx: &Ctx) -> bool {
    text(ctx.record.envelope, "fullUrl").is_some_and(|url| url.starts_with("urn:uuid:"))
}

/// Whether the document holds a resource of this type and id under a `urn:uuid:`.
pub(crate) fn held_under_urn(ctx: &Ctx, kind: &str, id: &str) -> bool {
    ctx.index
        .under(&key(kind, id))
        .any(|held| held.under.iter().any(|key| key.starts_with("urn:uuid:")))
}

/// Whether the document holds a resource of this type and id under a `urn:uuid:`, or twice.
pub(crate) fn held_another_way(ctx: &Ctx, kind: &str, id: &str) -> bool {
    held_under_urn(ctx, kind, id) || ctx.index.under(&key(kind, id)).count() > 1
}

/// The one resource of this type and id the document holds, and it with no `fullUrl`: none where
/// the document holds that type and id more than once, under any keys.
pub(crate) fn held_without_url<'a>(ctx: &Ctx<'a>, kind: &str, id: &str) -> Option<&'a Held<'a>> {
    let key = key(kind, id);
    if ctx.index.under(&key).count() > 1 {
        return None;
    }
    let mut held = ctx
        .index
        .under(&key)
        .filter(|held| held.kind == kind && held.under == [key.as_str()]);
    match (held.next(), held.next()) {
        (Some(one), None) => Some(one),
        _ => None,
    }
}

/// The servers the document's absolute references to a Patient are written after; a reference
/// with `/Patient/` in it that is read as no Patient's refuses them all.
#[derive(Default)]
pub(crate) struct PatientBases {
    bases: BTreeSet<String>,
    refused: bool,
}

impl PatientBases {
    /// Reads every `reference` of the document.
    pub(crate) fn read(document: &Value) -> Self {
        let mut bases = PatientBases::default();
        bases.walk(document);
        bases
    }

    fn walk(&mut self, value: &Value) {
        match value {
            Value::Object(members) => {
                for (name, member) in members {
                    match member.as_str() {
                        Some(written) if name == "reference" => self.note(written),
                        _ => self.walk(member),
                    }
                }
            }
            Value::Array(items) => items.iter().for_each(|item| self.walk(item)),
            _ => {}
        }
    }

    fn note(&mut self, written: &str) {
        match read(written) {
            Written::Typed(Typed {
                kind: "Patient",
                base: Some(base),
                ..
            }) => match normalised_base_url(base) {
                Ok(base) => {
                    self.bases.insert(base);
                }
                Err(_) => self.refused = true,
            },
            Written::Typed(Typed {
                kind: "Patient", ..
            })
            | Written::Contained(_)
            | Written::Urn(_) => {}
            // A reference that names a Patient by a path this reading cannot take apart.
            _ => self.refused |= written.contains("/Patient/"),
        }
    }

    /// Whether every absolute Patient reference of the document is written after this base.
    pub(crate) fn only(&self, base: &str) -> bool {
        !self.refused && self.bases.len() == 1 && self.bases.contains(base)
    }
}

/// What a resource of a type and an id is held under in the document's index.
pub(crate) fn key(kind: &str, id: &str) -> String {
    format!("{kind}/{id}")
}

/// The one entry the document holds under a URL.
pub(crate) fn entry<'a>(ctx: &Ctx<'a>, url: &str) -> Option<&'a Held<'a>> {
    let mut held = ctx.index.under(url);
    match (held.next(), held.next()) {
        (Some(one), None) => Some(one),
        _ => None,
    }
}

impl Typed<'_> {
    /// The server the reference names its resource on: the one the caller says the document
    /// came from, where the reference is written alone or after that server's base, as every
    /// Bridge writes a server's base.
    pub(crate) fn server(&self, ctx: &Ctx) -> Server {
        let own = ctx.source.facts.server();
        match self.base {
            Some(base) => match normalised_base_url(base) {
                Err(_) => Server::BaseRefused,
                Ok(base) if own == Some(base.as_str()) => Server::Named(base),
                Ok(_) => Server::Another,
            },
            None if from_urn_entry(ctx) || held_under_urn(ctx, self.kind, self.id) => {
                Server::Undefined
            }
            None => match own {
                Some(server) => Server::Named(server.to_owned()),
                None => Server::Unknown,
            },
        }
    }

    /// Whether the reference names a resource on the caller's own server that the document
    /// does not hold another way: written alone from an entry not held under a
    /// `urn:uuid:`, or after that server's base, and the document holds that type and id
    /// neither under a `urn:uuid:` nor twice.
    pub(crate) fn on(&self, ctx: &Ctx) -> bool {
        matches!(self.server(ctx), Server::Named(_)) && !held_another_way(ctx, self.kind, self.id)
    }

    /// Whether the reference is written alone, or after this server's base.
    pub(crate) fn of(&self, server: Option<&str>) -> bool {
        self.base.is_none_or(|base| {
            server.is_some_and(|server| normalised_base_url(base).is_ok_and(|base| base == server))
        })
    }
}

/// The ids of what each top resource contains, under the top resource's selector: each with the
/// JSON Pointers from the top resource to the resources of that id. Read once, so that following
/// a `#` reference does not walk everything contained.
#[derive(Default)]
pub(crate) struct ContainedIds(HashMap<String, HashMap<String, Vec<String>>>);

impl ContainedIds {
    /// The pointers to the resources of this id the top resource at `selector` contains.
    pub(crate) fn pointers(&self, selector: &str, id: &str) -> &[String] {
        self.0
            .get(selector)
            .and_then(|ids| ids.get(id))
            .map_or(&[], Vec::as_slice)
    }

    pub(crate) fn read(&mut self, selector: &str, top: &Value) {
        for (step, held) in contained(top) {
            let Some(id) = text(held, "id") else { continue };
            // A step's last part is a place, or a member name, which a pointer escapes.
            let name = step.trim_start_matches("/contained/");
            let pointer = format!("/contained/{}", name.replace('~', "~0").replace('/', "~1"));
            self.0
                .entry(selector.to_owned())
                .or_default()
                .entry(id.to_owned())
                .or_default()
                .push(pointer);
        }
    }
}

/// The resources of this id the record's top resource contains, in the order it holds them: by
/// [`ContainedIds`] where the adapter read the document's, else (a rule run on its own) by
/// walking them.
pub(crate) fn contained_of<'a>(id: &str, ctx: &Ctx<'a>) -> Vec<&'a Value> {
    let top = top_of(ctx.record);
    let Some(ids) = ctx.index.kept::<ContainedIds>() else {
        let held = contained(top).into_iter().map(|(_, held)| held);
        return held.filter(|held| text(held, "id") == Some(id)).collect();
    };
    let pointers = ids.0.get(&ctx.record.selector).and_then(|ids| ids.get(id));
    pointers
        .into_iter()
        .flatten()
        .filter_map(|pointer| top.pointer(pointer))
        .collect()
}

/// The name of the record of a resource the record's top resource contains.
fn contained_name(id: &str, ctx: &Ctx) -> String {
    let record = ctx.record;
    let top = top_of(record);
    let name = top_name(
        ctx.source,
        ctx.index,
        &record.selector,
        record.envelope,
        top,
    );
    record_name(CONTAINED, &[&name, source_version(top), id])
}

/// The record of a type a reference names, as that record is named. `is` says whether a
/// resource of the type is a record.
///
/// - `#` and an id names the resource of that id the record's top resource contains.
/// - A `urn:uuid:` names the one entry held under it.
/// - `<type>/<id>`, written alone from an entry not held under a `urn:uuid:`, or after the
///   server's base, names that record on the server the caller says the document came from,
///   whether or not the document holds it, unless it holds that id under a `urn:uuid:` or twice.
/// - With no server, `<type>/<id>` from an entry whose `fullUrl` is a RESTful URL names the one
///   entry held under that URL's base and the reference.
/// - `/_history/<version>` at the end is not read.
pub(crate) fn record(
    written: &str,
    kind: &str,
    is: &dyn Fn(&Value) -> bool,
    ctx: &Ctx,
) -> Option<String> {
    let of_kind = |resource: &Value| text(resource, "resourceType") == Some(kind) && is(resource);
    let in_document = |held: &Held| {
        (held.kind == kind && held.value.is_none_or(is))
            .then(|| record_name(FROM_DOCUMENT, &[ctx.source.name, &held.selector]))
    };
    match read(written) {
        Written::Contained(id) => contained_of(id, ctx)
            .into_iter()
            .any(of_kind)
            .then(|| contained_name(id, ctx)),
        Written::Urn(urn) => entry(ctx, urn).and_then(in_document),
        Written::Typed(typed) if typed.kind == kind => match ctx.source.facts.server() {
            Some(server) => {
                let all_records = ctx
                    .index
                    .under(&key(kind, typed.id))
                    .all(|held| held.value.is_none_or(is));
                (typed.on(ctx) && all_records)
                    .then(|| record_name(crate::FROM_SERVER, &[server, kind, typed.id]))
            }
            None => {
                let own_url = text(ctx.record.envelope, "fullUrl").unwrap_or_default();
                let (None, Written::Typed(own)) = (typed.base, read(own_url)) else {
                    return None;
                };
                let sibling = format!("{}/{}", own.base?, typed.relative);
                entry(ctx, &sibling).and_then(in_document)
            }
        },
        _ => None,
    }
}
