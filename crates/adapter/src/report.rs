//! What a diagnostic report and a note or document hold: their attachments and text, the results
//! a report names, and the organization one is attributed to.

use crate::{
    contained, observation, source_version, text, top_name, top_of, CONTAINED, FROM_DOCUMENT,
    FROM_SERVER,
};
use cascade_convert::rules::{items, member, names_text, text_from_base64};
use cascade_convert::term;
use cascade_convert::{literal, record_name, Ctx, Make, Object, Out, Params, Reads, Rule, Subject};
use regex::Regex;
use serde_json::Value;
use std::sync::LazyLock;

pub(crate) fn named(name: &str) -> Option<Make> {
    Some(match name {
        "attachments" => Attachments::make,
        "narrative-text" => NarrativeText::make,
        "report-result" => ReportResult::make,
        "organization-reference" => OrganizationReference::make,
        "not-a-note" => NotANote::make,
        "first-code-or-text" => FirstCodeOrText::make,
        "context-part" => ContextPart::make,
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

fn regex(pattern: &str) -> Regex {
    Regex::new(pattern).expect("a regular expression")
}

static TEXT_TYPE: LazyLock<Regex> =
    LazyLock::new(|| regex(r"(?i)^[ \t\n\r]*text/(html|plain)[ \t\n\r]*(;.*)?$"));
static BLANK_MARKUP: LazyLock<Regex> =
    LazyLock::new(|| regex(r"<[^>]*>|&nbsp;|&#160;|&#[xX][aA]0;"));
static BLOCK_TAG: LazyLock<Regex> = LazyLock::new(|| {
    regex(
        r"(?i)<[ \t\n\r]*/?[ \t\n\r]*(p|div|br|li|tr|td|th|h[1-6]|table|thead|tbody|tfoot|ul|ol|dl|dt|dd|pre|blockquote|caption)([ \t\n\r/][^>]*)?>",
    )
});
static TAG: LazyLock<Regex> = LazyLock::new(|| regex(r"<[^>]*>"));
static REFERENCES: LazyLock<[(Regex, &str); 7]> = LazyLock::new(|| {
    [
        (regex(r"&lt;|&#60;|&#[xX]3[cC];"), "<"),
        (regex(r"&gt;|&#62;|&#[xX]3[eE];"), ">"),
        (regex(r"&quot;|&#34;|&#[xX]22;"), "\""),
        (regex(r"&apos;|&#39;|&#[xX]27;"), "'"),
        (regex(r"&nbsp;|&#160;|&#[xX][aA]0;"), " "),
        (regex(r"&#8212;|&#[xX]2014;"), "\u{2014}"),
        (regex(r"&#8211;|&#[xX]2013;"), "\u{2013}"),
    ]
});
static AMPERSAND: LazyLock<Regex> = LazyLock::new(|| regex(r"&amp;|&#38;|&#[xX]26;"));
static SPACES: LazyLock<Regex> = LazyLock::new(|| regex("[ \t\r\u{a0}]+"));
static AROUND_BREAK: LazyLock<Regex> = LazyLock::new(|| regex(" ?\n ?"));
static BREAKS: LazyLock<Regex> = LazyLock::new(|| regex("\n+"));
static ENDS: LazyLock<Regex> = LazyLock::new(|| regex("^\n|\n$|^ | $"));

const SPACE: [char; 4] = [' ', '\t', '\n', '\r'];

fn is_blank(text: &str) -> bool {
    text.chars().all(|character| SPACE.contains(&character))
}

/// HTML as text: a tag of a block, a line or a cell breaks the line and any other tag goes; the
/// five entities of XML, `&nbsp;`, and the numeric references of those characters, of the
/// no-break space and of the en and em dashes are read; each line's runs of white space become
/// one space, and empty lines go.
pub(crate) fn without_markup(html: &str) -> String {
    let broken = BLOCK_TAG.replace_all(html, "&#10;");
    let mut text = TAG.replace_all(&broken, "").into_owned();
    for (reference, character) in REFERENCES.iter() {
        text = reference.replace_all(&text, *character).into_owned();
    }
    let text = text.replace("&#10;", "\n");
    let text = AMPERSAND.replace_all(&text, "&");
    let text = SPACES.replace_all(&text, " ");
    let text = AROUND_BREAK.replace_all(&text, "\n");
    let text = BREAKS.replace_all(&text, "\n");
    ENDS.replace_all(&text, "").into_owned()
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
        !is_blank(&BLANK_MARKUP.replace_all(text, ""))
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

/// **attachments.** Each attachment of the row's `list` is a node `attachment-n`, n its place
/// in the list from 1, with its content type, title and URL as the source wrote them. Its data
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
            let name = format!("attachment-{}", place + 1);
            let node = || Subject::Node(name.clone());
            out.write_on(Subject::Version, ATTACHMENT, Object::Node(name.clone()));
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

/// **narrative-text.** A report's or a note's text: the first attachment of the row's `list` of
/// type `text/plain` or `text/html` whose text is read and holds more than white space, else
/// the narrative's div. HTML loses its markup; plain text is kept as written, trimmed. A div
/// beside the attachment read is refused at the div, holding its path.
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
        Reads::Members(&["text/div"])
    }

    fn apply<'t>(&'t self, resource: &Value, pointer: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let attached = self.0.first_text(resource);
        let div = member(resource, "text").and_then(|narrative| text(narrative, "div"));
        let read = match (&attached, div) {
            (Some((_, text, false)), _) => Some(text.trim_matches(SPACE).to_owned()),
            (Some((_, html, true)), _) => Some(without_markup(html)),
            (None, Some(div)) => Some(without_markup(div)),
            (None, None) => None,
        };
        if let Some(read) = read.filter(|read| !read.is_empty()) {
            out.write(NARRATIVE_TEXT, term::text(read));
        }
        if attached.is_some() && div.is_some() {
            let at = format!("{pointer}/text/div");
            out.refuse(NARRATIVE, &at, Some(div_path(ctx)));
        }
    }
}

static HISTORY: LazyLock<Regex> = LazyLock::new(|| regex(r"/_history/[A-Za-z0-9.-]{1,64}$"));
static OBSERVATION: LazyLock<Regex> =
    LazyLock::new(|| regex(r"^Observation/([A-Za-z0-9.-]{1,64})$"));
static ORGANIZATION: LazyLock<Regex> =
    LazyLock::new(|| regex(r"^Organization/([A-Za-z0-9.-]{1,64})$"));

/// A reference without a version at its end, and without the server's base where it begins
/// with it; and whether it began with it.
fn relative(written: &str, server: Option<&str>) -> (String, bool) {
    let unversioned = HISTORY.replace(written, "");
    let after = server.and_then(|server| {
        unversioned
            .strip_prefix(server)
            .and_then(|rest| rest.strip_prefix('/'))
    });
    match after {
        Some(after) => (after.to_owned(), true),
        None => (unversioned.into_owned(), false),
    }
}

/// Whether the document holds a resource of this type and id under a `urn:uuid:`, or twice.
fn held_under_urn_or_twice(ctx: &Ctx, kind: &str, id: &str) -> bool {
    let held: Vec<_> = ctx.index.of_type_and_id(kind, id).collect();
    held.len() > 1
        || held
            .iter()
            .any(|held| held.url.is_some_and(|url| url.starts_with("urn:uuid:")))
}

/// **report-result.** The record of the Observation a report's result names.
///
/// - `#` and an id names the Observation of that id the record's top resource contains.
/// - A `urn:uuid:` names the one entry held under it.
/// - `Observation/<id>`, written after the server's base, or alone from an entry not held under
///   a `urn:uuid:`, names that record on the server the caller says the document came from,
///   whether or not the document holds it, unless it holds that id under a `urn:uuid:` or twice.
/// - `/_history/<version>` at the end is not read.
///
/// An Observation the document holds is named only where it is a record: never a panel, a vital
/// sign or another Observation that is none. Any other result names none and is refused at the
/// reference, holding it.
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

    fn named(&self, written: &str, ctx: &Ctx) -> Option<String> {
        let record = ctx.record;
        let top = top_of(record);
        let is_record = |resource: &Value| {
            text(resource, "resourceType") == Some("Observation")
                && observation::is_record(resource, ctx.codes)
        };
        if let Some(id) = written.strip_prefix('#') {
            let (_, held) = contained(top)
                .into_iter()
                .find(|(_, held)| text(held, "id") == Some(id))?;
            return is_record(held).then(|| {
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
                (Some(one), None) if one.resource.is_some_and(is_record) => Some(record_name(
                    FROM_DOCUMENT,
                    &[ctx.source.name, &one.selector],
                )),
                _ => None,
            };
        }
        let server = ctx.source.facts.server()?;
        let (relative, absolute) = relative(written, Some(server));
        let own_url = text(record.envelope, "fullUrl").unwrap_or_default();
        if !absolute && own_url.starts_with("urn:uuid:") {
            return None;
        }
        let id = &OBSERVATION.captures(&relative)?[1];
        let all_records = ctx
            .index
            .of_type_and_id("Observation", id)
            .all(|held| held.resource.is_some_and(is_record));
        (all_records && !held_under_urn_or_twice(ctx, "Observation", id))
            .then(|| record_name(FROM_SERVER, &[server, "Observation", id]))
    }
}

impl Rule for ReportResult {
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

const ORGANIZATION_NAMING: &str = "https://ns.cascadeprotocol.org/cascade#OrganizationNamingRule";
const ATTRIBUTED_TO: &str = "http://www.w3.org/ns/prov#wasAttributedTo";
const ONLY_ONE_ORGANIZATION: &str =
    "https://ns.cascadeprotocol.org/adapter/fhir-r4/v1-draft#performerCarriedOnlyAsOneOrganizationRecord";

/// The name of the record of an Organization on a server.
pub(crate) fn organization_name(server: &str, id: &str) -> String {
    record_name(ORGANIZATION_NAMING, &[server, "Organization", id])
}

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
        let server = ctx.source.facts.server();
        let references: Vec<(usize, &str)> = items(Some(list))
            .iter()
            .enumerate()
            .filter_map(|(place, item)| Some((place, text(item, "reference")?)))
            .collect();
        let id_of = |written: &str| {
            let (relative, _) = relative(written, server);
            ORGANIZATION
                .captures(&relative)
                .map(|parts| parts[1].to_owned())
        };
        let mut ids: Vec<String> = references
            .iter()
            .filter_map(|(_, written)| id_of(written))
            .collect();
        ids.sort();
        ids.dedup();
        let own_url = text(ctx.record.envelope, "fullUrl").unwrap_or_default();
        let attributed = match (server, ids.as_slice()) {
            (Some(server), [id])
                if !own_url.starts_with("urn:uuid:")
                    && !held_under_urn_or_twice(ctx, "Organization", id) =>
            {
                Some((server, id.as_str()))
            }
            _ => None,
        };
        if let Some((server, id)) = attributed {
            out.write(ATTRIBUTED_TO, term::iri(organization_name(server, id)));
        }
        for (place, written) in references {
            let names = attributed.is_some_and(|(_, id)| id_of(written).as_deref() == Some(id));
            if !names {
                out.refuse(
                    ONLY_ONE_ORGANIZATION,
                    &format!("{pointer}/{place}/reference"),
                    Some(term::text(written)),
                );
            }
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

/// The code of a CodeableConcept's first coding.
fn first_code(concept: &Value) -> Option<&Value> {
    member(items(member(concept, "coding")).first()?, "code")
}

/// **first-code-or-text.** Nothing is written; a CodeableConcept is reported under the row's
/// gap, holding the code of its first coding, else its text; with `text: no`, never its text.
struct FirstCodeOrText {
    gap: String,
    or_text: bool,
}

impl FirstCodeOrText {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(FirstCodeOrText {
            or_text: row.optional("text").as_deref() != Some("no"),
            gap: row.gap()?,
        }))
    }
}

impl Rule for FirstCodeOrText {
    fn apply<'t>(&'t self, concept: &Value, pointer: &str, _: &Ctx, out: &mut Out<'_, 't>) {
        let held = first_code(concept).or_else(|| member(concept, "text").filter(|_| self.or_text));
        out.refuse(&self.gap, pointer, held.and_then(literal));
    }
}

/// **context-part.** Nothing is written; each member of a note's context but its period is
/// reported under the row's gap at the member, holding its reference, else its first item's,
/// else the code of its first coding, else of its first item's first coding.
struct ContextPart {
    gap: String,
}

impl ContextPart {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(ContextPart { gap: row.gap()? }))
    }
}

impl Rule for ContextPart {
    fn apply<'t>(&'t self, context: &Value, pointer: &str, _: &Ctx, out: &mut Out<'_, 't>) {
        let Some(members) = context.as_object() else {
            return;
        };
        for (name, part) in members {
            if name == "period" || part.is_null() {
                continue;
            }
            let first = items(Some(part)).first();
            let held = member(part, "reference")
                .or_else(|| first.and_then(|item| member(item, "reference")))
                .or_else(|| first_code(part))
                .or_else(|| first.and_then(first_code));
            out.refuse(
                &self.gap,
                &format!("{pointer}/{name}"),
                held.and_then(literal),
            );
        }
    }
}
