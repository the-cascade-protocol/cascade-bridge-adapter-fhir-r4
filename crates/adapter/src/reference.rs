//! One reading of a FHIR reference, for every rule that follows one.

use crate::{contained, source_version, text, top_name, top_of, CONTAINED, FROM_DOCUMENT};
use cascade_convert::{normalised_base_url, record_name, Ctx, Held};
use regex::Regex;
use serde_json::Value;
use std::sync::LazyLock;

static HISTORY: LazyLock<Regex> = LazyLock::new(|| crate::regex(r"/_history/[A-Za-z0-9.-]{1,64}$"));
static TYPE_AND_ID: LazyLock<Regex> = LazyLock::new(|| {
    crate::regex(r"^(?:([A-Za-z][A-Za-z0-9+.-]*://.*[^/])/+)?(([A-Za-z]+)/([A-Za-z0-9.-]{1,64}))$")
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

/// The server a `<type>/<id>` names its resource on.
pub(crate) enum Server {
    Named(String),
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
        .of_type_and_id(kind, id)
        .any(|held| held.url.is_some_and(|url| url.starts_with("urn:uuid:")))
}

/// Whether the document holds a resource of this type and id under a `urn:uuid:`, or twice.
pub(crate) fn held_another_way(ctx: &Ctx, kind: &str, id: &str) -> bool {
    held_under_urn(ctx, kind, id) || ctx.index.of_type_and_id(kind, id).count() > 1
}

/// The one entry the document holds under a URL.
pub(crate) fn entry<'a>(ctx: &Ctx<'a>, url: &str) -> Option<&'a Held<'a>> {
    let mut held = ctx.index.at_url(url);
    match (held.next(), held.next()) {
        (Some(one), None) => Some(one),
        _ => None,
    }
}

impl Typed<'_> {
    /// The server the reference names its resource on: the one written before the type, as
    /// every Bridge writes a server's base; written alone, the one the caller says the document
    /// came from.
    pub(crate) fn server(&self, ctx: &Ctx) -> Server {
        match self.base {
            Some(base) => normalised_base_url(base).map_or(Server::BaseRefused, Server::Named),
            None if from_urn_entry(ctx) || held_under_urn(ctx, self.kind, self.id) => {
                Server::Undefined
            }
            None => match ctx.source.facts.server() {
                Some(server) => Server::Named(server.to_owned()),
                None => Server::Unknown,
            },
        }
    }

    /// Whether the reference names a resource on the caller's own server that the document
    /// does not hold another way: written alone from an entry not held under a
    /// `urn:uuid:`, or after that server's base, and the document holds that type and id
    /// neither under a `urn:uuid:` nor twice.
    pub(crate) fn on(&self, server: &str, ctx: &Ctx) -> bool {
        self.of(Some(server))
            && !(self.base.is_none() && from_urn_entry(ctx))
            && !held_another_way(ctx, self.kind, self.id)
    }

    /// Whether the reference is written alone, or after this server's base.
    pub(crate) fn of(&self, server: Option<&str>) -> bool {
        self.base.is_none_or(|base| {
            server.is_some_and(|server| normalised_base_url(base).is_ok_and(|base| base == server))
        })
    }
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
        (held.resource_type == kind && held.resource.is_none_or(is))
            .then(|| record_name(FROM_DOCUMENT, &[ctx.source.name, &held.selector]))
    };
    match read(written) {
        Written::Contained(id) => contained(top_of(ctx.record))
            .iter()
            .any(|(_, held)| text(held, "id") == Some(id) && of_kind(held))
            .then(|| contained_name(id, ctx)),
        Written::Urn(urn) => entry(ctx, urn).and_then(in_document),
        Written::Typed(typed) if typed.kind == kind => match ctx.source.facts.server() {
            Some(server) => {
                let all_records = ctx
                    .index
                    .of_type_and_id(kind, typed.id)
                    .all(|held| held.resource.is_none_or(is));
                (typed.on(server, ctx) && all_records)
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
