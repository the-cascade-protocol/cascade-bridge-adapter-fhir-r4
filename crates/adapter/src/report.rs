//! What a diagnostic report and a note or document hold: their attachments and text, the results
//! a report names, and the organization one is attributed to.

use crate::reference::{self, Written};
use crate::rules::{carried_identifier, link, said, write_one_time, Link, ABSOLUTE_URI};
use crate::values::names_text;
use crate::{regex, text, ATTRIBUTED_TO, SPACE};
use cascade_convert::rules::{as_text, items, member, text_from_base64};
use cascade_convert::term;
use cascade_convert::{literal, Ctx, Make, Object, Out, Params, Reads, Rule, Subject};
use regex::Regex;
use serde_json::Value;
use std::sync::LazyLock;

pub(crate) fn named(name: &str) -> Option<Make> {
    Some(match name {
        "attachments" => Attachments::make,
        "narrative-text" => NarrativeText::make,
        "attachment-created" => AttachmentCreated::make,
        "report-result" => ReportResult::make,
        "report-media" => ReportMedia::make,
        "organization-reference" => OrganizationReference::make,
        "not-a-note" => NotANote::make,
        "document-relations" => DocumentRelations::make,
        _ => return None,
    })
}

const XSD_ANY_URI: &str = "http://www.w3.org/2001/XMLSchema#anyURI";
const ATTACHMENT: &str = "https://ns.cascadeprotocol.org/cascade#attachment";
const CONTENT_TYPE: &str = "https://ns.cascadeprotocol.org/cascade#attachmentContentType";
const TITLE: &str = "https://ns.cascadeprotocol.org/cascade#attachmentTitle";
const URL: &str = "https://ns.cascadeprotocol.org/cascade#attachmentUrl";
const NARRATIVE_TEXT: &str = "https://ns.cascadeprotocol.org/cascade#narrativeText";
const DATA_NOT_READ: &str =
    "https://ns.cascadeprotocol.org/adapter/fhir-r4/v1-draft#attachmentDataNotRead";
const TEXT_NOT_CARRIED: &str =
    "https://ns.cascadeprotocol.org/adapter/fhir-r4/v1-draft#textAttachmentNotCarried";
const NARRATIVE: &str = "https://ns.cascadeprotocol.org/adapter/fhir-r4/v1-draft#narrative";

static TEXT_TYPE: LazyLock<Regex> =
    LazyLock::new(|| regex(r"(?i)^[ \t\n\r]*text/(html|plain)[ \t\n\r]*(;.*)?$"));
fn is_blank(text: &str) -> bool {
    text.chars().all(|character| SPACE.contains(&character))
}

/// HTML as text, as the nanohtml2text library reads it: the tag of a line break, a list item
/// or a table's row or cell breaks the line, and a block's leaves an empty line; a link is
/// followed by its address and an image is its alternative text; a script and a style go with
/// what they hold, and every other tag goes; character references are read, and each run of
/// white space becomes one space. White space at either end goes.
fn without_markup(html: &str) -> String {
    nanohtml2text::html2text(html).trim().to_owned()
}

/// An attachment's text, where it is text to read: `text/plain` or `text/html` data, base64 of
/// UTF-8, of no other charset. With it, whether it is HTML.
fn text_of(attachment: &Value) -> Option<(String, bool)> {
    let content_type = text(attachment, "contentType")?;
    let kind = TEXT_TYPE.captures(content_type)?;
    if !names_text(content_type) {
        return None;
    }
    let decoded = text_from_base64(text(attachment, "data")?)?;
    Some((decoded, kind[1].eq_ignore_ascii_case("html")))
}

fn holds_text((text, html): &(String, bool)) -> bool {
    if *html {
        !without_markup(text).is_empty()
    } else {
        !is_blank(text)
    }
}

/// Where a resource's attachments are: the row's `list`, and within each item its `within`.
struct Held {
    list: String,
    within: Option<String>,
}

impl Held {
    fn read(row: &mut Params) -> Result<Self, String> {
        Ok(Held {
            list: row.text("list")?,
            within: row.optional("within"),
        })
    }

    /// Each attachment and its place in the list, from 0.
    fn of<'v>(&self, resource: &'v Value) -> Vec<(usize, &'v Value)> {
        items(member(resource, &self.list))
            .iter()
            .enumerate()
            .filter_map(|(place, item)| match &self.within {
                Some(within) => Some((place, member(item, within)?)),
                None => Some((place, item)),
            })
            .collect()
    }

    /// The first attachment whose text is read and is more than white space.
    fn first_text(&self, resource: &Value) -> Option<(usize, String, bool)> {
        self.of(resource)
            .into_iter()
            .find_map(|(place, attachment)| {
                let read = text_of(attachment).filter(holds_text)?;
                Some((place, read.0, read.1))
            })
    }
}

/// **attachments.** Each attachment of the row's `list` is a node of the version, keyed by
/// its place, with its content type, title and URL as the source wrote them. Its data
/// is not carried. An attachment whose content is not read, any but `text/plain` or `text/html`
/// data, is refused at its data or, given by URL only, at its URL; a text attachment after the
/// first whose text is carried is refused at its data; each holding its content type.
struct Attachments(Held);

impl Attachments {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(Attachments(Held::read(row)?)))
    }
}

impl Rule for Attachments {
    fn apply<'t>(&'t self, resource: &Value, pointer: &str, _: &Ctx, out: &mut Out<'_, 't>) {
        let first = self.0.first_text(resource).map(|(place, _, _)| place);
        let within = match &self.0.within {
            Some(within) => format!("/{within}"),
            None => String::new(),
        };
        for (place, attachment) in self.0.of(resource) {
            let key = format!("{pointer}/{}/{place}{within}", self.0.list);
            let node = || Subject::Node(key.clone());
            out.write_on(Subject::Version, ATTACHMENT, Object::Node(key.clone()));
            for read in ["contentType", "data", "url", "title"] {
                out.carried(&format!("{pointer}/{}/{place}{within}/{read}", self.0.list));
            }
            let said = |name: &str| text(attachment, name).filter(|said| !said.is_empty());
            if let Some(content_type) = said("contentType") {
                out.write_on(node(), CONTENT_TYPE, term::text(content_type));
            }
            if let Some(title) = said("title") {
                out.write_on(node(), TITLE, term::text(title));
            }
            if let Some(url) = said("url") {
                out.write_on(node(), URL, term::typed(url, XSD_ANY_URI));
            }
            let given = member(attachment, "data").is_some();
            let gap = match text_of(attachment) {
                Some(read) => (first.is_some_and(|first| place > first) && holds_text(&read))
                    .then_some(TEXT_NOT_CARRIED),
                None => (given || member(attachment, "url").is_some()).then_some(DATA_NOT_READ),
            };
            if let Some(gap) = gap {
                let at = if given { "data" } else { "url" };
                out.refuse(
                    gap,
                    &format!("{pointer}/{}/{place}{within}/{at}", self.0.list),
                    member(attachment, "contentType").and_then(literal),
                );
            }
        }
    }
}

/// **attachment-created.** When a note was written: the `creation` of the attachments of the
/// row's `list`, as the row's predicate. Times that differ, by what is written, are each reported
/// under `differs` and none is carried.
struct AttachmentCreated {
    predicate: String,
    held: Held,
    differs: String,
}

impl AttachmentCreated {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(AttachmentCreated {
            predicate: row.predicate()?,
            held: Held::read(row)?,
            differs: row
                .optional_iri("differs")
                .ok_or_else(|| "the rule attachment-created needs `differs`".to_owned())?,
        }))
    }
}

impl Rule for AttachmentCreated {
    fn reads(&self) -> Reads<'_> {
        Reads::Members(&[])
    }

    fn apply<'t>(&'t self, resource: &Value, pointer: &str, _: &Ctx, out: &mut Out<'_, 't>) {
        let within = match &self.held.within {
            Some(within) => format!("/{within}"),
            None => String::new(),
        };
        let times: Vec<(String, &Value)> = self
            .held
            .of(resource)
            .into_iter()
            .filter_map(|(place, attachment)| {
                let at = format!("{pointer}/{}/{place}{within}/creation", self.held.list);
                Some((at, member(attachment, "creation")?))
            })
            .collect();
        for (at, _) in &times {
            out.carried(at);
        }
        write_one_time(&self.predicate, &self.differs, &times, out);
    }
}

/// **narrative-text.** A report's or a note's text: the first attachment of the row's `list` of
/// type `text/plain` or `text/html` whose text is read and holds more than white space, else
/// the narrative's div where the narrative's status is `additional`, the one status under which
/// R4 lets it hold what the resource's elements do not (`generated` is "entirely generated from
/// the core elements in the content"). HTML loses its markup; plain text is kept as written,
/// trimmed. A div that is not the text read is refused at the div, holding its path.
struct NarrativeText(Held);

impl NarrativeText {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(NarrativeText(Held::read(row)?)))
    }
}

static LAST_INDEX: LazyLock<Regex> = LazyLock::new(|| regex("/[0-9]+$"));

/// The path of the narrative div of the record's resource: where it stands, without its place
/// in a list.
fn div_path(ctx: &Ctx) -> term::Term {
    let step = LAST_INDEX.replace(&ctx.record.step, "");
    term::text(format!("{step}/text/div"))
}

impl Rule for NarrativeText {
    fn reads(&self) -> Reads<'_> {
        Reads::Members(&["text/div", "text/status"])
    }

    fn apply<'t>(&'t self, resource: &Value, pointer: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let attached = self.0.first_text(resource);
        let narrative = member(resource, "text");
        let div = narrative.and_then(|narrative| text(narrative, "div"));
        let additional =
            narrative.and_then(|narrative| text(narrative, "status")) == Some("additional");
        let own = div.filter(|_| additional && attached.is_none());
        let read = match &attached {
            Some((_, text, false)) => Some(text.trim_matches(SPACE).to_owned()),
            Some((_, html, true)) => Some(without_markup(html)),
            None => own.map(without_markup),
        };
        if let Some(read) = read.filter(|read| !read.is_empty()) {
            out.write(NARRATIVE_TEXT, term::text(read));
        }
        if div.is_some() && own.is_none() {
            let at = format!("{pointer}/text/div");
            out.refuse(NARRATIVE, &at, Some(div_path(ctx)));
        }
    }
}

/// **report-result.** The record of the Observation a report's result names, as
/// [`reference::record`] names it. Every Observation is a record: a lab result, an observation,
/// a variant or a diagnostic implication. A result that names none is refused at the reference,
/// holding it.
struct ReportResult {
    predicate: String,
    gap: String,
}

impl ReportResult {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(ReportResult {
            predicate: row.predicate()?,
            gap: row.gap()?,
        }))
    }
}

impl Rule for ReportResult {
    fn apply<'t>(&'t self, value: &Value, pointer: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let Some(written) = value.as_str() else {
            return;
        };
        match reference::record(written, "Observation", &|_| true, ctx) {
            Some(name) => out.write(&self.predicate, term::iri(name)),
            None => out.refuse(&self.gap, pointer, Some(term::text(written))),
        }
    }
}

const MEDIA: &str = "https://ns.cascadeprotocol.org/cascade#media";
const MEDIA_COMMENT: &str = "https://ns.cascadeprotocol.org/cascade#mediaComment";
const MEDIA_LINK: &str = "https://ns.cascadeprotocol.org/cascade#mediaLink";

/// **report-media.** A key image of a report, a `media` item: a node of the version holding its
/// comment and, as written, the reference its link names. A link with no reference is refused at
/// the link, holding its display, else its identifier's value; a `#` reference, which resolves
/// nowhere outside its document, at the link, holding it. A comment that is no string is refused
/// at the comment. An item with neither a comment nor a reference is no node.
struct ReportMedia {
    gap: String,
}

impl ReportMedia {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(ReportMedia { gap: row.gap()? }))
    }
}

impl Rule for ReportMedia {
    fn reads(&self) -> Reads<'_> {
        Reads::Members(&["comment", "link/reference"])
    }

    fn apply<'t>(&'t self, media: &Value, pointer: &str, _: &Ctx, out: &mut Out<'_, 't>) {
        let stated = member(media, "comment");
        let unread = stated.filter(|held| !held.is_string());
        if let Some(held) = unread {
            out.refuse(&self.gap, &format!("{pointer}/comment"), literal(held));
        }
        let comment = said(stated.filter(|held| held.is_string())).and_then(literal);
        let link = member(media, "link");
        let reference = link
            .and_then(|link| said(member(link, "reference")))
            .and_then(as_text);
        if let (None, Some(link)) = (&reference, link) {
            let words = member(link, "display")
                .or_else(|| member(link, "identifier").and_then(|held| member(held, "value")));
            out.refuse(
                &self.gap,
                &format!("{pointer}/link"),
                words.and_then(literal),
            );
        }
        // What a `#` names is in the source document and nowhere the link would be read.
        let inside = |held: &String| held.starts_with('#');
        if let Some(held) = reference.clone().filter(inside) {
            let at = format!("{pointer}/link");
            out.refuse(&self.gap, &at, Some(term::text(held)));
        }
        let reference = reference.filter(|held| !inside(held));
        if comment.is_none() && reference.is_none() {
            if link.is_none() && unread.is_none() {
                out.refuse(
                    &self.gap,
                    pointer,
                    member(media, "comment").and_then(literal),
                );
            }
            return;
        }
        let node = format!("media:{pointer}");
        out.write_on(Subject::Version, MEDIA, Object::Node(node.clone()));
        if let Some(comment) = comment {
            out.write_on(Subject::Node(node.clone()), MEDIA_COMMENT, comment);
        }
        if let Some(reference) = reference {
            let link = term::typed(reference, XSD_ANY_URI);
            out.write_on(Subject::Node(node), MEDIA_LINK, link);
        }
    }
}

pub(crate) const ONLY_ONE_ORGANIZATION: &str =
    "https://ns.cascadeprotocol.org/adapter/fhir-r4/v1-draft#performerCarriedOnlyAsOneOrganizationRecord";

/// **organization-reference.** A record from a server is attributed to the one organization the
/// references of a list name: the record of that Organization on its server, whether or not the
/// document holds it, by `Organization/<id>` written alone or after the server's base, a
/// version at its end not read. None from an entry held under a `urn:uuid:`, to an Organization
/// the document holds under one, or to an id it holds twice; and none where the list names more
/// than one. Each reference the record is not attributed by is refused at the reference,
/// holding it.
struct OrganizationReference;

impl OrganizationReference {
    fn make(_: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(OrganizationReference))
    }
}

impl Rule for OrganizationReference {
    fn reads(&self) -> Reads<'_> {
        Reads::Members(&["reference"])
    }

    fn apply<'t>(&'t self, list: &Value, pointer: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let references: Vec<(String, &str)> = items(Some(list))
            .iter()
            .enumerate()
            .filter_map(|(place, item)| {
                Some((
                    format!("{pointer}/{place}/reference"),
                    text(item, "reference")?,
                ))
            })
            .collect();
        attribute_to_one_organization(&references, ctx, out);
    }
}

/// Attributes the record to the one organization the references name, as **organization-reference**
/// reads them, and refuses each reference the record is not attributed by at its own pointer,
/// holding it. A reference is `(its pointer, as written)`.
pub(crate) fn attribute_to_one_organization<'t>(
    references: &[(String, &str)],
    ctx: &Ctx,
    out: &mut Out<'_, 't>,
) {
    let server = ctx.source.facts.server();
    let id_of = |written: &str| match reference::read(written) {
        Written::Typed(typed) if typed.kind == "Organization" && typed.of(server) => {
            Some(typed.id.to_owned())
        }
        _ => None,
    };
    let mut ids: Vec<String> = references
        .iter()
        .filter_map(|(_, written)| id_of(written))
        .collect();
    ids.sort();
    ids.dedup();
    let attributed = match (server, ids.as_slice()) {
        (Some(server), [id])
            if !reference::from_urn_entry(ctx)
                && !reference::held_another_way(ctx, "Organization", id) =>
        {
            Some((server, id.as_str()))
        }
        _ => None,
    };
    if let Some((server, id)) = attributed {
        out.write(
            ATTRIBUTED_TO,
            term::iri(cascade_convert::organization::named_on_server(server, id)),
        );
    }
    for (at, written) in references {
        let names = attributed.is_some_and(|(_, id)| id_of(written).as_deref() == Some(id));
        if !names {
            out.refuse(ONLY_ONE_ORGANIZATION, at, Some(term::text(*written)));
        }
    }
}

const FORMAT_SYSTEMS: [&str; 3] = [
    "http://terminology.hl7.org/CodeSystem/v3-HL7DocumentFormatCodes",
    "http://ihe.net/fhir/ValueSet/IHE.FormatCode.codesystem",
    "http://ihe.net/fhir/ihe.formatcode.fhir/CodeSystem/formatcode",
];
const TO_CCDA: &str =
    "https://ns.cascadeprotocol.org/adapter/fhir-r4/v1-draft#documentReferenceToCcdaDocument";

/// The format codes of a DocumentReference that say its content is a structured C-CDA document.
fn ccda_formats(resource: &Value) -> impl Iterator<Item = &Value> {
    items(member(resource, "content"))
        .iter()
        .filter_map(|content| member(content, "format"))
        .filter(|format| {
            text(format, "system").is_some_and(|system| FORMAT_SYSTEMS.contains(&system))
        })
        .filter_map(|format| member(format, "code"))
        .filter(|code| {
            code.as_str()
                .is_some_and(|code| code.starts_with("urn:hl7-org:sdwg:ccda-structuredBody:"))
        })
}

/// Whether a DocumentReference is a note or document: every one, but one whose content is a
/// structured C-CDA document. That document is a source of its own, and its records are its
/// entries.
pub(crate) fn is_note(resource: &Value) -> bool {
    ccda_formats(resource).next().is_none()
}

/// **not-a-note.** A DocumentReference whose content is a structured C-CDA document is reported
/// at the resource, holding the format code that says so, and its narrative div, which nothing
/// reads, at the div, holding its path.
struct NotANote;

impl NotANote {
    fn make(_: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(NotANote))
    }
}

impl Rule for NotANote {
    fn apply<'t>(&'t self, resource: &Value, pointer: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        for code in ccda_formats(resource) {
            out.refuse(TO_CCDA, pointer, literal(code));
        }
        if member(resource, "text").is_some_and(|narrative| member(narrative, "div").is_some()) {
            let at = format!("{pointer}/text/div");
            out.refuse(NARRATIVE, &at, Some(div_path(ctx)));
        }
    }
}

/// **document-relations.** Each of a DocumentReference's `relatesTo` that replaces or appends
/// another document: a link to its record where the target's reference names one, else the
/// target's identifier. One with another code, or whose target gives neither, is refused.
struct DocumentRelations {
    gap: String,
}

impl DocumentRelations {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(DocumentRelations { gap: row.gap()? }))
    }
}

impl Rule for DocumentRelations {
    fn reads(&self) -> Reads<'_> {
        Reads::Members(&[
            "code",
            "target/reference",
            "target/identifier/system",
            "target/identifier/value",
        ])
    }

    fn apply<'t>(&'t self, relations: &Value, pointer: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let Some(relations) = relations.as_array().filter(|list| !list.is_empty()) else {
            out.refuse(&self.gap, pointer, literal(relations));
            return;
        };
        for (place, relation) in relations.iter().enumerate() {
            let at = format!("{pointer}/{place}");
            let code = member(relation, "code");
            let (linked, identified) = match code.and_then(Value::as_str) {
                Some("replaces") => (
                    "http://purl.org/dc/terms/replaces",
                    cascade!("replacesDocumentIdentifier"),
                ),
                Some("appends") => (cascade!("appends"), cascade!("appendsToDocumentIdentifier")),
                _ => {
                    out.refuse(&self.gap, &at, code.and_then(literal));
                    continue;
                }
            };
            let Some(target) = member(relation, "target") else {
                out.refuse(&self.gap, &at, code.and_then(literal));
                continue;
            };
            let at = format!("{at}/target");
            let identifier = member(target, "identifier");
            // Only an identifier that dct:identifier could hold: a value and an absolute system.
            let typed = identifier.filter(|held| {
                text(held, "system").is_some_and(|system| ABSOLUTE_URI.is_match(system))
                    && text(held, "value").is_some_and(|value| !value.trim().is_empty())
            });
            let written = member(target, "reference").is_some();
            let named = written && {
                let to = Link {
                    types: &["DocumentReference"],
                    predicate: linked,
                    gap: &self.gap,
                };
                link(target, &at, to, Subject::Version, ctx, out)
            };
            match typed.and_then(carried_identifier) {
                Some(identifier) if !named => out.write(identified, identifier),
                _ => {
                    if let Some(identifier) = identifier {
                        let held = member(identifier, "value").and_then(literal);
                        out.refuse(&self.gap, &format!("{at}/identifier"), held);
                    } else if !written {
                        let shown = member(target, "display").and_then(literal);
                        out.refuse(&self.gap, &at, shown.or_else(|| literal(target)));
                    }
                }
            }
        }
    }
}
