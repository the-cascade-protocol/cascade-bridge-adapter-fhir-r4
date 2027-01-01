//! The rules that read FHIR's own data types: a date, an instant, a coding, a CodeableConcept,
//! a Quantity, and the reason a value is absent. Each is a name, one sentence and its vectors.

use crate::allergy::says_absence;
use crate::fields::blank;
use cascade_convert::rules::{as_text, items, member, SPACE};
use cascade_convert::term::{self, Term};
use cascade_convert::{literal, write, CodeSystems, Ctx, Make, Out, Params, Reads, Rule, Subject};
use oxsdatatypes::DateTime;
use regex::Regex;
use serde_json::Value;
use std::str::FromStr;
use std::sync::LazyLock;

const XSD: &str = "http://www.w3.org/2001/XMLSchema#";
pub(crate) const DATA_ABSENT_REASON: &str =
    "http://terminology.hl7.org/CodeSystem/data-absent-reason";
pub(crate) const NULL_FLAVOR: &str = "http://terminology.hl7.org/CodeSystem/v3-NullFlavor";
pub(crate) const DATA_ABSENT_REASON_EXTENSION: &str =
    "http://hl7.org/fhir/StructureDefinition/data-absent-reason";

pub(crate) fn named(name: &str) -> Option<Make> {
    Some(match name {
        "iri-in-systems" => IriInSystems::make,
        "label" => Label::make,
        "date" => Date::make,
        "day" => Day::make,
        "not-a-date" => NotADate::make,
        "instant" => Instant::make,
        "coding" => Coding::make,
        "code-in-system" => CodeInSystem::make,
        "absent-reason" => AbsentReason::make,
        _ => return None,
    })
}

/// The name of the map of the codes of a list FHIR wrote under another address before R4, or that
/// HL7 maps to the one R4 uses.
pub(crate) const EARLIER_CODES: &str = "earlier-codes";

/// The system R4 uses for a code written under another address of its list ([`EARLIER_CODES`]),
/// where HL7 gives the code there, which is the same in both.
pub(crate) fn system_in_r4<'a>(system: &str, code: &str, ctx: &'a Ctx) -> Option<&'a str> {
    in_r4(system, code, ctx.codes)
}

/// [`system_in_r4`], for a caller that has only the code systems.
pub(crate) fn in_r4<'a>(system: &str, code: &str, codes: &'a CodeSystems) -> Option<&'a str> {
    let code_in_r4 = codes.mapped(EARLIER_CODES, &format!("{system}|{code}"))?;
    code_in_r4.split_once('#').map(|(system, _)| system)
}

/// A coding's system as it is read and its code without the blanks around it, where it has both.
/// A code under another address of its list is read in R4's ([`system_in_r4`]).
fn read_coding(coding: &Value, codes: &CodeSystems) -> (Option<String>, Option<String>) {
    let system = member(coding, "system")
        .and_then(as_text)
        .and_then(|written| codes.read(&written));
    let code = member(coding, "code").and_then(as_text).and_then(|code| {
        let code = code.trim_matches(SPACE);
        (!code.is_empty()).then(|| code.to_owned())
    });
    if let (Some(earlier), Some(code)) = (&system, &code) {
        if let Some(in_r4) = in_r4(earlier, code, codes) {
            return (Some(in_r4.to_owned()), Some(code.clone()));
        }
    }
    (system, code)
}

/// Whether a coding under another address of its list ([`EARLIER_CODES`]) stands in a concept with
/// codes of R4's own system, and is none of them. R4's are read then, and it is not: an R4 file's
/// own code is never changed by one beside it.
pub(crate) fn superseded(coding: &Value, codings: &[Value], codes: &CodeSystems) -> bool {
    let read = |coding: &Value| {
        let system = member(coding, "system").and_then(Value::as_str)?;
        let code = member(coding, "code").and_then(as_text)?;
        let code = code.trim_matches(SPACE);
        (!code.is_empty()).then_some((codes.read(system)?, code.to_owned()))
    };
    let Some((system, code)) = read(coding) else {
        return false;
    };
    let Some(system_in_r4) = in_r4(&system, &code, codes) else {
        return false;
    };
    let mut own = codings
        .iter()
        .filter_map(read)
        .filter(|(system, _)| system == system_in_r4)
        .peekable();
    own.peek().is_some() && own.all(|(_, one)| one != code)
}

/// The member of a coding at which a [`Coding`] rule that writes the codes of `system` alone, and has
/// no `other`, refuses it: its code, or its system where it has no code. None where the code is
/// written, or the coding has neither.
pub(crate) fn refused_member(
    coding: &Value,
    codings: &[Value],
    system: &str,
    codes: &CodeSystems,
) -> Option<&'static str> {
    if let (Some(read), Some(code)) = read_coding(coding, codes) {
        let is_written = read == system
            && codes.code_iri(&read, &code).is_some()
            && !superseded(coding, codings, codes);
        return (!is_written).then_some("code");
    }
    ["code", "system"]
        .into_iter()
        .find(|name| member(coding, name).is_some())
}

/// [`superseded`], of the coding at `pointer` from the record's resource.
fn superseded_at(coding: &Value, pointer: &str, ctx: &Ctx) -> bool {
    let codings = pointer
        .rsplit_once('/')
        .and_then(|(list, _)| ctx.record.resource.pointer(list));
    superseded(coding, items(codings), ctx.codes)
}

/// The items of a list, or the one object that stands where R4 has a list: an element FHIR gave
/// once before R4.
pub(crate) fn one_or_many(of: Option<&Value>) -> &[Value] {
    match of {
        Some(one @ Value::Object(_)) => std::slice::from_ref(one),
        of => items(of),
    }
}

pub(crate) fn is_absence(system: &str) -> bool {
    system == DATA_ABSENT_REASON || system == NULL_FLAVOR
}

/// Where [`write_coding`] writes a coding, and what it refuses it under.
#[derive(Clone, Copy)]
pub(crate) struct CodingTo<'t, 'a> {
    /// The predicate of a code written as an IRI.
    pub iri: &'t str,
    /// The predicate of a code written as a literal typed by its system.
    pub other: &'t str,
    /// The one system whose codes are written as IRIs, where not every system with an IRI form.
    pub only: Option<&'a str>,
    /// The gap a coding with no system or no code is refused under.
    pub gap: &'a str,
    /// The gap a coding that says why a value is absent is refused under, where it is not a code.
    pub absent: Option<&'a str>,
}

/// A coding as a code of `on`: its code's IRI under the first predicate where its system has an
/// IRI form (and is `only`, where that is given), else a literal typed by its system under the
/// second. One with no system, a system that is no absolute URI, or no code (or only blanks) is
/// refused under `gap`, at its code, or at its system where it is the code that is missing. Where
/// `absent` is given, a coding that says why a value is absent is not a code: it is refused under
/// that gap at its code. Whether a code was written.
pub(crate) fn write_coding<'t>(
    coding: &Value,
    at: &str,
    to: &CodingTo<'t, '_>,
    on: &dyn Fn() -> Subject,
    ctx: &Ctx,
    out: &mut Out<'_, 't>,
) -> bool {
    let CodingTo {
        iri,
        other,
        only,
        gap,
        absent,
    } = *to;
    let (system_written, code_written) = (member(coding, "system"), member(coding, "code"));
    if system_written.is_none() && code_written.is_none() {
        return false;
    }
    let system = system_written
        .and_then(Value::as_str)
        .and_then(|system| ctx.codes.read(system));
    let code = code_written.and_then(as_text).unwrap_or_default();
    let code = code.trim();
    match &system {
        Some(system) if !code.is_empty() => {
            if let Some(gap) = absent.filter(|_| is_absence(system)) {
                out.refuse(gap, &format!("{at}/code"), code_written.and_then(literal));
                return false;
            }
            let code = ctx
                .codes
                .code_iri(system, code)
                .filter(|_| only.is_none_or(|only| only == system));
            match code {
                Some(code) => out.write_on(on(), iri, term::iri(code)),
                None => out.write_on(on(), other, term::typed(code_text(coding), system.clone())),
            }
            true
        }
        _ => {
            let at_code = system_written.is_none() || (system.is_some() && code_written.is_some());
            let part = if at_code { "code" } else { "system" };
            out.refuse(
                gap,
                &format!("{at}/{part}"),
                member(coding, part).and_then(literal),
            );
            if !at_code && !code.is_empty() {
                out.refuse(gap, &format!("{at}/code"), code_written.and_then(literal));
            }
            false
        }
    }
}

fn code_text(coding: &Value) -> String {
    member(coding, "code")
        .and_then(as_text)
        .map(|code| code.trim().to_owned())
        .unwrap_or_default()
}

/// **iri-in-systems.** A coding in one of the row's `systems`, written exactly, as its code's
/// IRI. A code in any other system, or in none, is refused at the code under the row's
/// `outside`, and a coding with a system and no code at its system under the row's `no-code`,
/// where the row names them.
pub(crate) struct IriInSystems {
    pub(crate) predicate: String,
    pub(crate) systems: Vec<String>,
    pub(crate) outside: Option<String>,
    pub(crate) no_code: Option<String>,
}

impl IriInSystems {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(IriInSystems {
            predicate: row.predicate()?,
            systems: row
                .text("systems")?
                .split_whitespace()
                .map(str::to_owned)
                .collect(),
            outside: row.optional_iri("outside"),
            no_code: row.optional_iri("no-code"),
        }))
    }
}

impl Rule for IriInSystems {
    fn reads(&self) -> Reads<'_> {
        Reads::Members(&["system", "code"])
    }

    fn apply<'t>(&'t self, value: &Value, pointer: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let system = member(value, "system");
        let Some(code) = member(value, "code") else {
            if let (Some(system), Some(gap)) = (system, &self.no_code) {
                out.refuse(gap, &format!("{pointer}/system"), literal(system));
            }
            return;
        };
        let read = system
            .and_then(Value::as_str)
            .filter(|system| self.systems.iter().any(|one| one == system))
            .zip(as_text(code))
            .and_then(|(system, code)| ctx.codes.code_iri(system, code.trim()));
        match (read, &self.outside) {
            (Some(code), _) => out.write(&self.predicate, term::iri(code)),
            (None, Some(gap)) => out.refuse(gap, &format!("{pointer}/code"), literal(code)),
            (None, None) => {}
        }
    }
}

/// **label.** A CodeableConcept's text, else the display of its first coding that has one; an
/// empty one is no label. A coding that says why a value is absent names nothing, so its display is
/// never a label. A value that is no object or holds nothing and a `coding` that is no list are
/// refused. So is a `text` that is no string or is blank, and the display is the label then.
/// With `many`, a list is read one by one, and one concept in its place as a list of one.
pub(crate) struct Label {
    predicate: String,
    many: bool,
    gap: String,
}

impl Label {
    pub(crate) fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(Label {
            predicate: row.predicate()?,
            many: row.optional("many").is_some(),
            gap: row.gap()?,
        }))
    }
}

impl Rule for Label {
    fn reads(&self) -> Reads<'_> {
        Reads::Members(&["text", "coding/display"])
    }

    fn apply<'t>(&'t self, value: &Value, pointer: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        match value.as_array().filter(|_| self.many) {
            Some(concepts) => {
                for (place, concept) in concepts.iter().enumerate() {
                    self.write(concept, &format!("{pointer}/{place}"), ctx, out);
                }
            }
            None => self.write(value, pointer, ctx, out),
        }
    }
}

impl Label {
    fn write<'t>(&'t self, value: &Value, pointer: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        if !value.as_object().is_some_and(|members| !members.is_empty()) {
            out.refuse(&self.gap, pointer, literal(value));
            return;
        }
        let stated = member(value, "text");
        let text = stated.filter(|text| text.as_str().is_some_and(|text| !text.trim().is_empty()));
        if let Some(unread) = stated.filter(|_| text.is_none()) {
            out.refuse(&self.gap, &format!("{pointer}/text"), literal(unread));
        }
        if let Some(coding) = member(value, "coding").filter(|coding| !coding.is_array()) {
            out.refuse(&self.gap, &format!("{pointer}/coding"), literal(coding));
        }
        if let Some(label) = text
            .or_else(|| display(value, ctx))
            .filter(|words| words.as_str() != Some(""))
            .and_then(literal)
        {
            out.write(&self.predicate, label);
        }
    }
}

/// The display of a CodeableConcept's first coding that has one and does not say why a value is
/// absent.
pub(crate) fn display<'v>(concept: &'v Value, ctx: &Ctx) -> Option<&'v Value> {
    items(member(concept, "coding"))
        .iter()
        .filter(|coding| !says_absence(coding, ctx))
        .find_map(|coding| member(coding, "display"))
}

/// A CodeableConcept's text, else its [`display`], where it is not empty.
pub(crate) fn label(concept: &Value, ctx: &Ctx) -> Option<Term> {
    let label = member(concept, "text").or_else(|| display(concept, ctx));
    label.filter(|label| !blank(label)).and_then(literal)
}

static DATE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"^(([0-9]{3}[1-9]|[0-9]{2}[1-9]0|[0-9][1-9]00|[1-9]000)(-(0[1-9]|1[0-2])|-((0[13578]|1[02])-(0[1-9]|[12][0-9]|3[01])|(0[469]|11)-(0[1-9]|[12][0-9]|30)|02-(0[1-9]|1[0-9]|2[0-8]))(T([01][0-9]|2[0-3]):[0-5][0-9](:[0-5][0-9]([.][0-9]+)?)?(Z|[+-]((0[0-9]|1[0-3]):[0-5][0-9]|14:00))?)?)?|([0-9]{2}(0[48]|[2468][048]|[13579][26])|(0[48]|[2468][048]|[13579][26])00)-02-29(T([01][0-9]|2[0-3]):[0-5][0-9](:[0-5][0-9]([.][0-9]+)?)?(Z|[+-]((0[0-9]|1[0-3]):[0-5][0-9]|14:00))?)?)$")
        .expect("a regular expression")
});

/// A FHIR date or dateTime as a value typed by how precisely it was written, and whether a time
/// written to the minute was padded to the second. A time is written in its canonical form, with
/// a zone only where one was written.
pub(crate) fn read_date(written: &str) -> Option<(Term, bool)> {
    if !DATE.is_match(written) {
        return None;
    }
    let of = |datatype: &str| term::typed(written, format!("{XSD}{datatype}"));
    Some(match written.len() {
        4 => (of("gYear"), false),
        7 => (of("gYearMonth"), false),
        10 => (of("date"), false),
        _ => {
            let padded = written.as_bytes().get(16) != Some(&b':');
            let read = if padded {
                format!("{}:00{}", &written[..16], &written[16..])
            } else {
                written.to_owned()
            };
            let canonical = DateTime::from_str(&read).ok()?.to_string();
            (term::typed(canonical, format!("{XSD}dateTime")), padded)
        }
    })
}

/// **date.** A FHIR date or dateTime as a value typed by how precisely it was written; a time
/// without seconds is padded and what was written is kept; anything else is refused. With
/// `beside`, the paths of members (names joined by `/`, as for absent-reason), the value is
/// refused too, holding it, under `beside-gap`, where the resource has one of them.
struct Date {
    predicate: String,
    beside: Vec<String>,
    /// The gap a value refused for being beside one of them is reported under.
    beside_gap: String,
    gap: String,
}

impl Date {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(Date {
            predicate: row.predicate()?,
            beside: row
                .optional("beside")
                .map(|names| names.split_whitespace().map(str::to_owned).collect())
                .unwrap_or_default(),
            beside_gap: row.optional_iri("beside-gap").unwrap_or_default(),
            gap: row.gap()?,
        }))
    }
}

impl Rule for Date {
    fn apply<'t>(&'t self, value: &Value, pointer: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let beside = self.beside.iter().any(|path| {
            path.split('/')
                .try_fold(ctx.record.resource, member)
                .is_some()
        });
        if beside {
            if let Some(written) = literal(value) {
                out.refuse(&self.beside_gap, pointer, Some(written));
            }
            return;
        }
        match value.as_str().and_then(read_date) {
            Some((read, padded)) => {
                out.write(&self.predicate, read);
                if padded {
                    let written = value.as_str().unwrap_or_default();
                    write::padded_time(&self.predicate, written, out);
                }
            }
            None => out.refuse(&self.gap, pointer, literal(value)),
        }
    }
}

/// **day.** A FHIR date: a year, a year and month, or a day. A value with a time, or that is no
/// date, is refused.
struct Day {
    predicate: String,
    gap: String,
}

impl Day {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(Day {
            predicate: row.predicate()?,
            gap: row.gap()?,
        }))
    }
}

impl Rule for Day {
    fn apply<'t>(&'t self, value: &Value, pointer: &str, _: &Ctx, out: &mut Out<'_, 't>) {
        let read = value
            .as_str()
            .filter(|written| written.len() <= 10)
            .and_then(read_date);
        match read {
            Some((read, _)) => out.write(&self.predicate, read),
            None => {
                if let Some(written) = literal(value) {
                    out.refuse(&self.gap, pointer, Some(written));
                }
            }
        }
    }
}

/// **not-a-date.** Nothing is written; a value that is no FHIR date or dateTime is refused.
struct NotADate {
    gap: String,
}

impl NotADate {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(NotADate { gap: row.gap()? }))
    }
}

impl Rule for NotADate {
    fn reads(&self) -> Reads<'_> {
        Reads::Nothing
    }

    fn apply<'t>(&'t self, value: &Value, pointer: &str, _: &Ctx, out: &mut Out<'_, 't>) {
        if value.as_str().and_then(read_date).is_none() {
            if let Some(written) = literal(value) {
                out.refuse(&self.gap, pointer, Some(written));
            }
        }
    }
}

static ZONE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(Z|[+-][0-9]{2}:[0-9]{2})$").expect("a regular expression"));

/// A FHIR instant, a time to the second with its zone, as an `xsd:dateTime` in its canonical form.
pub(crate) fn read_instant(written: &str) -> Option<Term> {
    if written.len() <= 10 || !ZONE.is_match(written) {
        return None;
    }
    match read_date(written)? {
        (read, false) => Some(read),
        (_, true) => None,
    }
}

/// **instant.** A FHIR instant as an `xsd:dateTime`, its fraction and offset as written; with
/// `form: canonical`, in its canonical form. A time with no zone is kept as written, and no zone is
/// invented; with `zone: required`, it is refused. A value that holds no time to the second is
/// refused.
struct Instant {
    predicate: String,
    canonical: bool,
    zone_required: bool,
    gap: String,
}

impl Instant {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        let form = row.optional("form");
        if form.as_deref().is_some_and(|form| form != "canonical") {
            return Err("`form` is canonical, or is left out".to_owned());
        }
        let zone = row.optional("zone");
        if zone.as_deref().is_some_and(|zone| zone != "required") {
            return Err("`zone` is required, or is left out".to_owned());
        }
        Ok(Box::new(Instant {
            predicate: row.predicate()?,
            canonical: form.is_some(),
            zone_required: zone.is_some(),
            gap: row.gap()?,
        }))
    }
}

impl Rule for Instant {
    fn apply<'t>(&'t self, value: &Value, pointer: &str, _: &Ctx, out: &mut Out<'_, 't>) {
        match value
            .as_str()
            .filter(|written| written.len() > 10)
            .filter(|written| !self.zone_required || ZONE.is_match(written))
            .and_then(|written| Some((written, read_date(written)?)))
        {
            Some((_, (read, false))) if self.canonical => out.write(&self.predicate, read),
            Some((written, (_, false))) => {
                out.write(
                    &self.predicate,
                    term::typed(written, format!("{XSD}dateTime")),
                );
            }
            _ => {
                if let Some(written) = literal(value) {
                    out.refuse(&self.gap, pointer, Some(written));
                }
            }
        }
    }
}

/// **coding.** A coding as an IRI where its system has an IRI form, else as a literal typed by its
/// system on the row's `other` predicate. One with no system, or a code of blanks, is refused at
/// its code; one with no code, at its system; one whose system is no absolute URI, at its system
/// and at its code. A coding that says why a value is absent is not a code.
///
/// A row may narrow this. With `iris`, only the systems it lists are written as IRIs. With no
/// `other`, a code in a system that is not written as an IRI is refused at its code. With
/// `reasons: as-codes`, a coding that says why a value is absent is read as any other; with
/// `reasons` a gap, it is refused at its code under that gap.
///
/// A code under another address of its list is read as R4's, unless the concept has another of R4's
/// own there: then it is refused at its code.
pub(crate) struct Coding {
    predicate: String,
    iris: Option<Vec<String>>,
    other: Option<String>,
    reasons_are_codes: bool,
    /// The gap a coding that says why a value is absent is refused under.
    reasons_refused: Option<String>,
    gap: String,
}

impl Coding {
    pub(crate) fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        let reasons = row.optional_iri("reasons");
        let reasons_are_codes = reasons.as_deref() == Some("as-codes");
        Ok(Box::new(Coding {
            predicate: row.predicate()?,
            iris: row
                .optional("iris")
                .map(|systems| systems.split_whitespace().map(str::to_owned).collect()),
            other: row.optional_iri("other"),
            reasons_are_codes,
            reasons_refused: reasons.filter(|_| !reasons_are_codes),
            gap: row.gap()?,
        }))
    }

    /// A coding rule of a code that is written on a node of the version, by the same reading as
    /// the row's: a coding that says why a value is absent is read as any other code. `iris`
    /// are the systems written as IRIs; with no `other`, a code of any other system is refused.
    pub(crate) fn of(predicate: &str, iris: &[&str], other: Option<&str>, gap: &str) -> Coding {
        Coding {
            predicate: predicate.to_owned(),
            iris: Some(iris.iter().map(|system| (*system).to_owned()).collect()),
            other: other.map(str::to_owned),
            reasons_are_codes: true,
            reasons_refused: None,
            gap: gap.to_owned(),
        }
    }

    /// Reads a coding, writing its code on `on`, or where that is none, where the row writes.
    /// Whether it wrote a code.
    pub(crate) fn write_on<'t>(
        &'t self,
        value: &Value,
        pointer: &str,
        on: Option<&Subject>,
        ctx: &Ctx,
        out: &mut Out<'_, 't>,
    ) -> bool {
        let put = |out: &mut Out<'_, 't>, predicate: &'t str, object: Term| match on {
            Some(subject) => out.write_on(subject.clone(), predicate, object),
            None => out.write(predicate, object),
        };
        let system = member(value, "system");
        let code = member(value, "code");
        let (read, code_read) = read_coding(value, ctx.codes);
        if let (Some(system), Some(code)) = (&read, &code_read) {
            if superseded_at(value, pointer, ctx) {
                let code = member(value, "code").and_then(literal);
                out.refuse(&self.gap, &format!("{pointer}/code"), code);
                return false;
            }
            if is_absence(system) && !self.reasons_are_codes {
                if let Some(gap) = &self.reasons_refused {
                    let code = member(value, "code").and_then(literal);
                    out.refuse(gap, &format!("{pointer}/code"), code);
                }
                return false;
            }
            let as_iri = self
                .iris
                .as_ref()
                .is_none_or(|systems| systems.contains(system));
            return match (
                ctx.codes.code_iri(system, code).filter(|_| as_iri),
                &self.other,
            ) {
                (Some(code), _) => {
                    put(out, &self.predicate, term::iri(code));
                    true
                }
                (None, Some(other)) => {
                    put(out, other, term::typed(code.clone(), system.clone()));
                    true
                }
                (None, None) => {
                    out.refuse(
                        &self.gap,
                        &format!("{pointer}/code"),
                        member(value, "code").and_then(literal),
                    );
                    false
                }
            };
        }
        if system.is_none() && code.is_none() {
            return false;
        }
        if system.is_none() || (read.is_some() && code.is_some()) {
            out.refuse(
                &self.gap,
                &format!("{pointer}/code"),
                code.and_then(literal),
            );
        } else {
            out.refuse(
                &self.gap,
                &format!("{pointer}/system"),
                system.and_then(literal),
            );
            if code_read.is_some() {
                out.refuse(
                    &self.gap,
                    &format!("{pointer}/code"),
                    code.and_then(literal),
                );
            }
        }
        false
    }
}

impl Rule for Coding {
    fn reads(&self) -> Reads<'_> {
        Reads::Members(&["system", "code"])
    }

    fn apply<'t>(&'t self, value: &Value, pointer: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        if !value.is_object() {
            out.refuse(&self.gap, pointer, literal(value));
            return;
        }
        self.write_on(value, pointer, None, ctx, out);
    }
}

/// **code-in-system.** The code of a coding of the row's system; a code of another system, or of
/// none, is refused, as is a coding with a system and no code, at its system, and a value that is
/// no object. A code under the address the system had before R4 is the system's ([`system_in_r4`]),
/// unless the concept has another of the system's own.
struct CodeInSystem {
    predicate: String,
    system: String,
    gap: String,
}

impl CodeInSystem {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(CodeInSystem {
            predicate: row.predicate()?,
            system: row.text("system")?,
            gap: row.gap()?,
        }))
    }
}

impl Rule for CodeInSystem {
    fn reads(&self) -> Reads<'_> {
        Reads::Members(&["system", "code"])
    }

    fn apply<'t>(&'t self, value: &Value, pointer: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        if !value.is_object() {
            out.refuse(&self.gap, pointer, literal(value));
            return;
        }
        let Some(code) = member(value, "code").and_then(literal) else {
            if let Some(system) = member(value, "system") {
                out.refuse(&self.gap, &format!("{pointer}/system"), literal(system));
            }
            return;
        };
        let system = member(value, "system").and_then(Value::as_str);
        let in_r4 = || {
            let code = member(value, "code").and_then(Value::as_str)?;
            system_in_r4(system?, code, ctx)
        };
        let own = Some(self.system.as_str());
        if system == own || (in_r4() == own && !superseded_at(value, pointer, ctx)) {
            out.write(&self.predicate, code);
        } else {
            out.refuse(&self.gap, &format!("{pointer}/code"), Some(code));
        }
    }
}

/// **absent-reason.** Why the row's predicate has no value: a data-absent-reason or NullFlavor
/// code its system defines, read only where the concept has no other coding; else refused.
/// With `beside`, the paths of the members that would hold the value, each member names joined by
/// `/`, a reason is also refused where the resource has one of them.
struct AbsentReason {
    /// The members of the resource that hold the value the reason stands for.
    beside: Vec<String>,
    /// The property whose value is absent.
    property: String,
    gap: String,
}

impl AbsentReason {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(AbsentReason {
            property: row.predicate()?,
            beside: row
                .optional("beside")
                .map(|names| names.split_whitespace().map(str::to_owned).collect())
                .unwrap_or_default(),
            gap: row.gap()?,
        }))
    }

    /// Writes the reason where it is one and the concept holds no value beside it.
    fn carried<'t>(
        &'t self,
        system: &str,
        code: &str,
        with_value: bool,
        ctx: &Ctx,
        out: &mut Out<'_, 't>,
    ) -> bool {
        match ctx.codes.code_iri(system, code) {
            Some(reason) if !with_value && ctx.codes.is_absent_reason(&reason) => {
                write::absent_reason(&self.property, &reason, out);
                true
            }
            _ => false,
        }
    }
}

impl Rule for AbsentReason {
    fn reads(&self) -> Reads<'_> {
        Reads::Members(&["extension", "coding/system", "coding/code"])
    }

    fn apply<'t>(&'t self, value: &Value, pointer: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let codings = items(member(value, "coding"));
        let both = |coding: &Value| match read_coding(coding, ctx.codes) {
            (Some(system), Some(code)) => Some((system, code)),
            _ => None,
        };
        let with_value = codings
            .iter()
            .filter_map(both)
            .any(|(system, _)| !is_absence(&system))
            || self.beside.iter().any(|path| {
                path.split('/')
                    .try_fold(ctx.record.resource, member)
                    .is_some()
            });
        for (place, coding) in codings.iter().enumerate() {
            let Some((system, code)) = both(coding).filter(|(system, _)| is_absence(system)) else {
                continue;
            };
            if !self.carried(&system, &code, with_value, ctx, out) {
                out.refuse(
                    &self.gap,
                    &format!("{pointer}/coding/{place}/code"),
                    Some(term::text(code)),
                );
                out.refuse(
                    &self.gap,
                    &format!("{pointer}/coding/{place}/system"),
                    member(coding, "system").and_then(literal),
                );
            }
        }
        for (place, extension) in items(member(value, "extension")).iter().enumerate() {
            if member(extension, "url").and_then(Value::as_str)
                != Some(DATA_ABSENT_REASON_EXTENSION)
            {
                continue;
            }
            let Some(code) = member(extension, "valueCode") else {
                continue;
            };
            let carried = as_text(code)
                .is_some_and(|code| self.carried(DATA_ABSENT_REASON, &code, with_value, ctx, out));
            if !carried {
                out.refuse(
                    &self.gap,
                    &format!("{pointer}/extension/{place}/valueCode"),
                    literal(code),
                );
            }
        }
    }
}

/// Whether a media type names the type `text`, with no `charset` parameter other than UTF-8.
pub(crate) fn names_text(media_type: &str) -> bool {
    let utf_8 = |charset: &str| {
        let value = charset.trim_matches(SPACE);
        let unquoted = match value.strip_prefix('"') {
            Some(inside) => inside.strip_suffix('"'),
            None => Some(value),
        };
        unquoted.is_some_and(|charset| charset.eq_ignore_ascii_case("utf-8"))
    };
    let mut parts = media_type.split(';');
    let essence = parts.next().unwrap_or_default().trim_matches(SPACE);
    essence
        .split_once('/')
        .is_some_and(|(kind, _)| kind.eq_ignore_ascii_case("text"))
        && parts.all(|parameter| match parameter.split_once('=') {
            Some((name, value)) if name.trim_matches(SPACE).eq_ignore_ascii_case("charset") => {
                utf_8(value)
            }
            _ => true,
        })
}

#[cfg(test)]
mod tests {
    use super::names_text;

    #[test]
    fn a_media_type_names_text_unless_its_charset_is_not_utf_8() {
        for (media_type, text) in [
            ("text/plain", true),
            (" TEXT/html ; charset=\"UTF-8\"", true),
            ("text/plain; charset=iso-8859-1", false),
            ("text/plain; charset=\"utf-8", false),
            ("application/pdf", false),
        ] {
            assert_eq!(names_text(media_type), text, "{media_type}");
        }
    }
}
