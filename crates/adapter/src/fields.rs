//! The rules of what a condition, an allergy, a vaccination and a procedure say of themselves,
//! and of the notes and reasons every kind has. Each reports a value of the wrong JSON type, or an
//! empty one, and writes no node that holds nothing.

use crate::allergy::says_absence;
use crate::medication::{is_ucum_time, write_absence, write_date_on};
use crate::person::{concept_reasons, has_code, reason_iri, refuse_reasons, write_reasons};
use crate::rules::{link, said, Link};
use crate::ucum::is_ucum_unit;
use crate::values::{read_date, write_coding, CodingTo};
use crate::{quantity, text, COMPARATORS, UCUM};
use cascade_convert::rules::{items, member, read_decimal};
use cascade_convert::term::{self, Term};
use cascade_convert::{literal, write, Ctx, Make, Object, Out, Params, Reads, Rule, Subject};
use serde_json::Value;

const ELEMENT_NOT_READ: &str = fhirr4!("elementNotRead");
const CODING_NOT_CARRIED: &str = fhirr4!("codingNotCarried");
const ABSENT_REASON_NOT_CARRIED: &str = fhirr4!("absentReasonNotCarried");
const DATE_NOT_CARRIED: &str = fhirr4!("dateNotCarried");
const AGE_NOT_CARRIED: &str = fhirr4!("ageNotCarried");
const ALLERGY_ABATEMENT: &str =
    "http://hl7.org/fhir/StructureDefinition/allergyintolerance-abatement";
const SUBSTANCE_EXPOSURE_RISK: &str =
    "http://hl7.org/fhir/StructureDefinition/allergyintolerance-substanceExposureRisk";
const XSD_BOOLEAN: &str = "http://www.w3.org/2001/XMLSchema#boolean";
const XSD_INTEGER: &str = "http://www.w3.org/2001/XMLSchema#integer";
const XSD_ANY_URI: &str = "http://www.w3.org/2001/XMLSchema#anyURI";

pub(crate) fn named(name: &str) -> Option<Make> {
    Some(match name {
        "note" => Note::make,
        "concept" => ConceptRule::make,
        "stated-concept" => StatedConcept::make,
        "element" => Element::make,
        "words" => Words::make,
        "flag" => Flag::make,
        "positive-integer" => PositiveInteger::make,
        "list" => List::make,
        "each-among" => EachAmong::make,
        "categories" => Categories::make,
        "record-links" => RecordLinks::make,
        "stated-age" => StatedAge::make,
        "stated-range" => StatedRange::make,
        "stated-period" => StatedPeriod::make,
        "allergy-abatement" => AllergyAbatement::make,
        "condition-stages" => Stages::make,
        "condition-evidence" => Evidence::make,
        "vaccination-protocols" => Protocols::make,
        "vaccination-reactions" => VaccinationReactions::make,
        "focal-devices" => FocalDevices::make,
        _ => return None,
    })
}

/// The items of a list. A value that is no list, and a list of nothing, is refused.
pub(crate) fn listed<'v>(value: &'v Value, at: &str, gap: &str, out: &mut Out) -> &'v [Value] {
    match value.as_array() {
        Some(items) if !items.is_empty() => items,
        _ => {
            out.refuse(gap, at, literal(value));
            &[]
        }
    }
}

/// Whether a value is an object that holds something; one that is not is refused.
pub(crate) fn is_element(value: &Value, at: &str, gap: &str, out: &mut Out) -> bool {
    let held = value.as_object().is_some_and(|members| !members.is_empty());
    if !held {
        out.refuse(gap, at, literal(value));
    }
    held
}

/// Words: a string that is more than white space.
pub(crate) fn words(value: &Value) -> Option<&str> {
    value.as_str().filter(|words| !words.trim().is_empty())
}

/// Writes words on a subject; anything else is refused. Whether they were written.
pub(crate) fn write_words<'t>(
    predicate: &'t str,
    value: &Value,
    at: &str,
    gap: &str,
    on: Subject,
    out: &mut Out<'_, 't>,
) -> bool {
    match words(value) {
        Some(words) => {
            out.write_on(on, predicate, term::text(words));
            true
        }
        None => {
            out.refuse(gap, at, literal(value));
            false
        }
    }
}

/// Writes a JSON boolean on a subject; anything else is refused.
pub(crate) fn write_flag<'t>(
    predicate: &'t str,
    value: &Value,
    at: &str,
    gap: &str,
    on: Subject,
    out: &mut Out<'_, 't>,
) -> bool {
    match value.as_bool() {
        Some(truth) => {
            out.write_on(on, predicate, term::typed(truth.to_string(), XSD_BOOLEAN));
            true
        }
        None => {
            out.refuse(gap, at, literal(value));
            false
        }
    }
}

/// The predicates a concept's codes are written under.
#[derive(Clone, Copy)]
pub(crate) struct Codes<'t> {
    /// Of a code written as an IRI.
    pub iri: &'t str,
    /// Of a code written as a literal typed by its system.
    pub other: &'t str,
    /// Every code is written as such a literal, whatever its system.
    pub typed: bool,
}

/// What of a CodeableConcept is written.
#[derive(Clone, Copy)]
pub(crate) struct Concept<'t, 'g> {
    /// The predicate of its words.
    pub text: Option<&'t str>,
    /// Its `text` alone is its words, never a coding's display.
    pub text_alone: bool,
    /// The predicates of its codes; with none, another row reads them.
    pub codes: Option<Codes<'t>>,
    /// A coding that says why a value is absent is passed over: the caller reads it.
    pub skip_absence: bool,
    pub gap: &'g str,
}

/// Writes a CodeableConcept on a subject: its words (its text, else the display of its first
/// coding that has one) and each coding as a code. A concept that is no object, a `text` that is
/// no string or is blank, a `coding` that is no list and a concept that gives nothing are refused.
/// Whether anything was written.
pub(crate) fn write_concept<'t>(
    concept: &Value,
    at: &str,
    to: Concept<'t, '_>,
    on: &Subject,
    ctx: &Ctx,
    out: &mut Out<'_, 't>,
) -> bool {
    if !is_element(concept, at, to.gap, out) {
        return false;
    }
    let mut wrote = false;
    let mut refused = false;
    let mut said = None;
    let stated = member(concept, "text");
    if let Some(stated) = stated.filter(|stated| words(stated).is_none()) {
        out.refuse(to.gap, &format!("{at}/text"), literal(stated));
        refused = true;
    }
    let codings = match member(concept, "coding") {
        Some(Value::Array(codings)) => codings.as_slice(),
        Some(other) => {
            out.refuse(to.gap, &format!("{at}/coding"), literal(other));
            refused = true;
            &[]
        }
        None => &[],
    };
    if let Some(predicate) = to.text {
        let shown = || {
            items(member(concept, "coding"))
                .iter()
                .filter(|coding| !says_absence(coding, ctx))
                .find_map(|coding| member(coding, "display").and_then(words))
                .filter(|_| !to.text_alone)
        };
        said = stated.and_then(words).or_else(shown);
        if let Some(said) = said {
            out.write_on(on.clone(), predicate, term::text(said));
            wrote = true;
        }
    }
    if let Some(codes) = to.codes {
        for (place, coding) in codings.iter().enumerate() {
            let at = format!("{at}/coding/{place}");
            if !coding.is_object() {
                out.refuse(CODING_NOT_CARRIED, &at, literal(coding));
                refused = true;
                continue;
            }
            if to.skip_absence && says_absence(coding, ctx) {
                continue;
            }
            // A display alone is carried only where it is the concept's words. With
            // `text_alone` no display is read, so each is told as not carried.
            let alone = member(coding, "system").is_none() && member(coding, "code").is_none();
            let dropped = member(coding, "display").filter(|shown| {
                alone
                    && to.text.is_some()
                    && !to.text_alone
                    && shown
                        .as_str()
                        .is_none_or(|shown| !shown.trim().is_empty() && said != Some(shown))
            });
            if let Some(dropped) = dropped {
                out.refuse(CODING_NOT_CARRIED, &at, literal(dropped));
                refused = true;
            }
            let code = CodingTo {
                iri: codes.iri,
                other: codes.other,
                only: codes.typed.then_some(""),
                gap: CODING_NOT_CARRIED,
                absent: (!codes.typed).then_some(ABSENT_REASON_NOT_CARRIED),
            };
            if write_coding(coding, &at, &code, &|| on.clone(), ctx, out) {
                wrote = true;
            } else {
                refused |= member(coding, "code").is_some() || member(coding, "system").is_some();
            }
        }
    }
    // Where another row reads the codings, a concept of codings alone gives this one nothing.
    let elsewhere = to.codes.is_none() && !codings.is_empty();
    if !wrote && !refused && !elsewhere {
        let held = stated.and_then(literal);
        out.refuse(to.gap, at, held);
    }
    wrote
}

/// The Quantity that is an age, or a bound of a range of ages, as a node under `on`. A Quantity
/// with no number, a UCUM unit that is none of time, or a comparator that is none of R4's four
/// or stands on a bound, is refused. A unit code of a system other than UCUM, or a UCUM code that
/// is no UCUM unit, is refused beside the node, which keeps the unit as written; with no unit
/// written, the bad UCUM code is the unit as written. Whether the node was written.
pub(crate) fn write_age<'t>(
    predicate: &'t str,
    value: &Value,
    at: &str,
    bound: bool,
    on: &Subject,
    out: &mut Out<'_, 't>,
) -> bool {
    if !is_element(value, at, AGE_NOT_CARRIED, out) {
        return false;
    }
    let number = member(value, "value").filter(|number| number.is_number());
    let read =
        number.and_then(|number| Some((number.to_string(), read_decimal(&number.to_string())?)));
    let Some((written, canonical)) = read else {
        let held = ["value", "unit", "code"]
            .iter()
            .find_map(|name| member(value, name));
        out.refuse(AGE_NOT_CARRIED, at, held.and_then(literal));
        return false;
    };
    let comparator = match member(value, "comparator") {
        None => None,
        Some(comparator) => {
            let read = comparator
                .as_str()
                .filter(|comparator| !bound && COMPARATORS.contains(comparator));
            if read.is_none() {
                out.refuse(
                    AGE_NOT_CARRIED,
                    &format!("{at}/comparator"),
                    literal(comparator),
                );
                return false;
            }
            read
        }
    };
    // A UCUM code that is no unit of time: one of UCUM's units contradicts the age, and one that
    // is none of them is only a bad code, beside the unit's words or in their place.
    let bad = quantity::ucum(value).filter(|code| !code.as_str().is_some_and(is_ucum_time));
    let said = member(value, "unit").and_then(words);
    let bad_words = bad.and_then(words);
    let contradicts = bad_words.is_some_and(is_ucum_unit);
    if contradicts || bad.is_some() && bad_words.or(said).is_none() {
        out.refuse(
            AGE_NOT_CARRIED,
            at,
            member(value, "value").and_then(literal),
        );
        return false;
    }
    let mut quantity = value.clone();
    for name in ["unit", "system", "code"] {
        if let Some(held) = member(value, name).filter(|held| words(held).is_none()) {
            out.refuse(AGE_NOT_CARRIED, &format!("{at}/{name}"), literal(held));
            if let Some(members) = quantity.as_object_mut() {
                members.remove(name);
            }
        }
    }
    if let Some(code) = bad_words {
        out.refuse(
            AGE_NOT_CARRIED,
            &format!("{at}/code"),
            Some(term::text(code)),
        );
        if let Some(members) = quantity.as_object_mut() {
            members.remove("code");
            members
                .entry("unit")
                .or_insert_with(|| Value::String(code.to_owned()));
        }
    }
    let node = format!("{}:{at}", write::local(predicate));
    if let Some(code) =
        member(&quantity, "code").filter(|_| text(&quantity, "system") != Some(UCUM))
    {
        out.refuse(AGE_NOT_CARRIED, &format!("{at}/code"), literal(code));
    }
    out.write_on(on.clone(), predicate, Object::Node(node.clone()));
    quantity::write(&node, &quantity, &written, &canonical, comparator, out);
    true
}

/// A Range of ages: its low and its high bound, each on its own. Whether either was written.
pub(crate) fn write_range<'t>(
    low: &'t str,
    high: &'t str,
    value: &Value,
    at: &str,
    on: &Subject,
    out: &mut Out<'_, 't>,
) -> bool {
    if !is_element(value, at, AGE_NOT_CARRIED, out) {
        return false;
    }
    let (mut bounds, mut wrote) = (false, false);
    for (name, predicate) in [("low", low), ("high", high)] {
        if let Some(bound) = member(value, name) {
            bounds = true;
            wrote |= write_age(predicate, bound, &format!("{at}/{name}"), true, on, out);
        }
    }
    if !bounds {
        out.refuse(AGE_NOT_CARRIED, at, None);
    }
    wrote
}

/// A date of the version, typed by how precisely it was written; anything else is refused.
/// Whether it was written.
pub(crate) fn write_date<'t>(
    predicate: &'t str,
    value: &Value,
    at: &str,
    out: &mut Out<'_, 't>,
) -> bool {
    let Some((read, padded)) = value.as_str().and_then(read_date) else {
        out.refuse(DATE_NOT_CARRIED, at, literal(value));
        return false;
    };
    out.write(predicate, read);
    if padded {
        write::padded_time(predicate, value.as_str().unwrap_or_default(), out);
    }
    true
}

/// A Period: its start and its end, each a date of the version.
fn write_period<'t>(start: &'t str, end: &'t str, value: &Value, at: &str, out: &mut Out<'_, 't>) {
    if !is_element(value, at, ELEMENT_NOT_READ, out) {
        return;
    }
    let mut bounds = false;
    for (name, predicate) in [("start", start), ("end", end)] {
        if let Some(time) = member(value, name) {
            bounds = true;
            write_date(predicate, time, &format!("{at}/{name}"), out);
        }
    }
    if !bounds {
        out.refuse(ELEMENT_NOT_READ, at, None);
    }
}

/// **note.** The text of each Annotation of a list, as the row's predicate. A note that is no
/// object, or whose text is no string or is blank, is refused.
struct Note {
    predicate: String,
    gap: String,
}

impl Note {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(Note {
            predicate: row.predicate()?,
            gap: row.gap()?,
        }))
    }
}

impl Rule for Note {
    fn reads(&self) -> Reads<'_> {
        Reads::Members(&["text"])
    }

    fn apply<'t>(&'t self, notes: &Value, pointer: &str, _: &Ctx, out: &mut Out<'_, 't>) {
        for (place, note) in listed(notes, pointer, &self.gap, out).iter().enumerate() {
            let at = format!("{pointer}/{place}");
            match member(note, "text") {
                Some(said) => {
                    let at = format!("{at}/text");
                    write_words(&self.predicate, said, &at, &self.gap, Subject::Version, out);
                }
                None => out.refuse(&self.gap, &at, literal(note)),
            }
        }
    }
}

/// **concept.** A CodeableConcept, or with `many` each of a list of them: its words as the row's
/// predicate and its codes under `code` and `other`, as [`write_concept`] says. With `words:
/// text` its `text` alone is its words; with no `code`, another row reads its codings; with
/// `typed`, every code is a literal typed by its system, under the row's predicate, and nothing
/// else is written.
struct ConceptRule {
    predicate: String,
    code: Option<String>,
    other: Option<String>,
    many: bool,
    text_alone: bool,
    typed: bool,
    gap: String,
}

impl ConceptRule {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(ConceptRule {
            predicate: row.predicate()?,
            code: row.optional_iri("code"),
            other: row.optional_iri("other"),
            many: row.optional("many").is_some(),
            text_alone: row.optional("words").is_some(),
            typed: row.optional("typed").is_some(),
            gap: row.gap()?,
        }))
    }
}

impl Rule for ConceptRule {
    fn reads(&self) -> Reads<'_> {
        if self.typed {
            Reads::Members(&["coding/system", "coding/code"])
        } else if self.code.is_some() && self.text_alone {
            Reads::Members(&["text", "coding/system", "coding/code"])
        } else if self.code.is_some() {
            Reads::Members(&["text", "coding/display", "coding/system", "coding/code"])
        } else {
            Reads::Members(&["text"])
        }
    }

    fn apply<'t>(&'t self, value: &Value, pointer: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let codes = if self.typed {
            Some(Codes {
                iri: &self.predicate,
                other: &self.predicate,
                typed: true,
            })
        } else {
            self.code
                .as_deref()
                .zip(self.other.as_deref())
                .map(|(iri, other)| Codes {
                    iri,
                    other,
                    typed: false,
                })
        };
        let to = Concept {
            text: (!self.typed).then_some(self.predicate.as_str()),
            text_alone: self.text_alone,
            codes,
            skip_absence: false,
            gap: &self.gap,
        };
        if !self.many {
            write_concept(value, pointer, to, &Subject::Version, ctx, out);
            return;
        }
        for (place, concept) in listed(value, pointer, &self.gap, out).iter().enumerate() {
            let at = format!("{pointer}/{place}");
            write_concept(concept, &at, to, &Subject::Version, ctx, out);
        }
    }
}

/// The terms a concept is written under on one subject.
#[derive(Clone, Copy)]
pub(crate) struct Terms<'t> {
    /// Of its words; with none, it has codes alone.
    pub text: Option<&'t str>,
    /// Of a code written as an IRI.
    pub code: &'t str,
    /// Of a code written as a literal typed by its system.
    pub other: &'t str,
    /// Every code is such a literal.
    pub typed: bool,
    /// The term a coding or an extension that says why a value is absent is written for; with
    /// none, it is refused.
    pub absent: Option<&'t str>,
}

impl<'t> Terms<'t> {
    /// Words, a code IRI and a code of another system, the reason it is absent standing for the
    /// code.
    pub(crate) fn coded(text: &'t str, code: &'t str, other: &'t str) -> Terms<'t> {
        Terms {
            text: Some(text),
            code,
            other,
            typed: false,
            absent: Some(code),
        }
    }
}

/// Refuses, unless `quiet`: what is read of a resource for another record is reported where the
/// resource itself is read.
pub(crate) fn refuse_unless(
    quiet: bool,
    gap: &str,
    at: &str,
    holding: Option<Term>,
    out: &mut Out,
) {
    if !quiet {
        out.refuse(gap, at, holding);
    }
}

/// Writes a CodeableConcept on `on`: its words (its text, else the display of its first coding
/// that has one), each coding as a code, and why it holds no code. A concept that is no object or
/// holds nothing, a `text` that is no string or is blank, a `coding` that is no list or is empty,
/// a coding with only a display that is not the words, and a concept that gives nothing are
/// refused. Whether anything was written.
pub(crate) fn write_terms<'t>(
    concept: &Value,
    at: &str,
    to: Terms<'t>,
    on: &Subject,
    ctx: &Ctx,
    quiet: bool,
    out: &mut Out<'_, 't>,
) -> bool {
    if !concept
        .as_object()
        .is_some_and(|members| !members.is_empty())
    {
        refuse_unless(quiet, ELEMENT_NOT_READ, at, literal(concept), out);
        return false;
    }
    let (mut wrote, mut refused) = (false, false);
    let stated = member(concept, "text");
    if let Some(stated) = stated.filter(|stated| words(stated).is_none()) {
        let at = format!("{at}/text");
        refuse_unless(quiet, ELEMENT_NOT_READ, &at, literal(stated), out);
        refused = true;
    }
    let codings = match member(concept, "coding") {
        Some(Value::Array(codings)) if !codings.is_empty() => codings.as_slice(),
        Some(other) => {
            let at = format!("{at}/coding");
            refuse_unless(quiet, ELEMENT_NOT_READ, &at, literal(other), out);
            refused = true;
            &[]
        }
        None => &[],
    };
    // Without a `text`, the words are the first display that says something.
    let mut said = None;
    if let Some(predicate) = to.text {
        let shown = || {
            codings
                .iter()
                .filter(|coding| !says_absence(coding, ctx))
                .find_map(|coding| member(coding, "display").and_then(words))
        };
        said = stated.and_then(words).or_else(shown);
        if let Some(said) = said {
            out.write_on(on.clone(), predicate, term::text(said));
            wrote = true;
        }
    }
    let mut reasons = concept_reasons(concept, at, ctx, out);
    for (place, coding) in codings.iter().enumerate() {
        let at = format!("{at}/coding/{place}");
        if !coding.is_object() {
            refuse_unless(quiet, CODING_NOT_CARRIED, &at, literal(coding), out);
            refused = true;
            continue;
        }
        if says_absence(coding, ctx) {
            continue;
        }
        let code = member(coding, "code");
        if member(coding, "system").is_none() && code.is_none() {
            // A display alone is carried only where it is the concept's words.
            let display = member(coding, "display");
            if said.is_none() || display.and_then(words) != said {
                let held = display.and_then(literal);
                refuse_unless(quiet, CODING_NOT_CARRIED, &at, held, out);
                refused = true;
            }
            continue;
        }
        let writable = text(coding, "system")
            .and_then(|system| ctx.codes.read(system))
            .is_some()
            && code
                .and_then(cascade_convert::rules::as_text)
                .is_some_and(|code| !code.trim().is_empty());
        if writable || !quiet {
            let code = CodingTo {
                iri: to.code,
                other: to.other,
                only: to.typed.then_some(""),
                gap: CODING_NOT_CARRIED,
                absent: None,
            };
            let written = write_coding(coding, &at, &code, &|| on.clone(), ctx, out);
            wrote |= written;
            refused |= !written;
        }
    }
    let stated_code = has_code(concept, ctx);
    let said_why = !reasons.is_empty();
    if quiet {
        reasons.retain(|reason| !stated_code && to.absent.is_some() && reason_iri(reason, ctx));
    }
    match to.absent {
        Some(property) => {
            wrote |= write_reasons(&reasons, stated_code, on, property, ctx, out);
        }
        None => refuse_reasons(&reasons, out),
    }
    if !wrote && !refused && !said_why {
        refuse_unless(quiet, ELEMENT_NOT_READ, at, stated.and_then(literal), out);
    }
    wrote
}

/// **stated-concept.** A CodeableConcept, or with `many` each of a list of them, as [`write_terms`]
/// says: with `code`, its words as the row's predicate and its codes under `code` and `other`;
/// without it, each code a literal typed by its system under the row's predicate, and no words.
/// With `typed`, every code is such a literal. With `absent`, why it holds no code is written for
/// that term; without it, that is refused.
struct StatedConcept {
    text: Option<String>,
    code: String,
    other: String,
    typed: bool,
    absent: Option<String>,
    many: bool,
    gap: String,
}

impl StatedConcept {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        let predicate = row.predicate()?;
        let typed = row.optional("typed").is_some();
        let (text, code, other) = match row.optional_iri("code") {
            Some(code) => {
                let other = row.optional_iri("other").unwrap_or_else(|| code.clone());
                (Some(predicate), code, other)
            }
            None if typed => (None, predicate.clone(), predicate),
            None => return Err("the rule stated-concept needs `code` or `typed`".to_owned()),
        };
        Ok(Box::new(StatedConcept {
            text,
            code,
            other,
            typed,
            absent: row.optional_iri("absent"),
            many: row.optional("many").is_some(),
            gap: row.gap()?,
        }))
    }
}

impl Rule for StatedConcept {
    fn reads(&self) -> Reads<'_> {
        if self.text.is_some() {
            Reads::Members(&["text", "coding/display", "coding/system", "coding/code"])
        } else {
            Reads::Members(&["coding/system", "coding/code"])
        }
    }

    fn apply<'t>(&'t self, value: &Value, pointer: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let to = Terms {
            text: self.text.as_deref(),
            code: &self.code,
            other: &self.other,
            typed: self.typed,
            absent: self.absent.as_deref(),
        };
        let on = Subject::Version;
        if !self.many {
            write_terms(value, pointer, to, &on, ctx, false, out);
            return;
        }
        for (place, concept) in listed(value, pointer, &self.gap, out).iter().enumerate() {
            let at = format!("{pointer}/{place}");
            write_terms(concept, &at, to, &on, ctx, false, out);
        }
    }
}

/// **element.** Nothing is written; a value that is no object or holds nothing, where other rows
/// read its members, is refused.
struct Element {
    gap: String,
}

impl Element {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(Element { gap: row.gap()? }))
    }
}

impl Rule for Element {
    fn reads(&self) -> Reads<'_> {
        Reads::Nothing
    }

    fn apply<'t>(&'t self, value: &Value, pointer: &str, _: &Ctx, out: &mut Out<'_, 't>) {
        is_element(value, pointer, &self.gap, out);
    }
}

/// **words.** A string that is more than white space; anything else is refused.
struct Words {
    predicate: String,
    gap: String,
}

impl Words {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(Words {
            predicate: row.predicate()?,
            gap: row.gap()?,
        }))
    }
}

impl Rule for Words {
    fn apply<'t>(&'t self, value: &Value, pointer: &str, _: &Ctx, out: &mut Out<'_, 't>) {
        let on = Subject::Version;
        write_words(&self.predicate, value, pointer, &self.gap, on, out);
    }
}

/// **flag.** A JSON boolean as an `xsd:boolean`; anything else is refused.
struct Flag {
    predicate: String,
    gap: String,
}

impl Flag {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(Flag {
            predicate: row.predicate()?,
            gap: row.gap()?,
        }))
    }
}

impl Rule for Flag {
    fn apply<'t>(&'t self, value: &Value, pointer: &str, _: &Ctx, out: &mut Out<'_, 't>) {
        let on = Subject::Version;
        write_flag(&self.predicate, value, pointer, &self.gap, on, out);
    }
}

/// **positive-integer.** A whole number from 1, as an `xsd:integer`; anything else is refused.
struct PositiveInteger {
    predicate: String,
    gap: String,
}

impl PositiveInteger {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(PositiveInteger {
            predicate: row.predicate()?,
            gap: row.gap()?,
        }))
    }
}

impl Rule for PositiveInteger {
    fn apply<'t>(&'t self, value: &Value, pointer: &str, _: &Ctx, out: &mut Out<'_, 't>) {
        let on = Subject::Version;
        write_positive(&self.predicate, value, pointer, &self.gap, on, out);
    }
}

/// Writes a whole number from 1 on a subject; anything else is refused. Whether it was written.
pub(crate) fn write_positive<'t>(
    predicate: &'t str,
    value: &Value,
    at: &str,
    gap: &str,
    on: Subject,
    out: &mut Out<'_, 't>,
) -> bool {
    match value.as_u64().filter(|number| *number > 0) {
        Some(number) => {
            out.write_on(on, predicate, term::typed(number.to_string(), XSD_INTEGER));
            true
        }
        None => {
            out.refuse(gap, at, literal(value));
            false
        }
    }
}

/// **list.** Nothing is written; a value that is no list, where FHIR gives its element a list and
/// another row reads its items, is refused.
struct List {
    gap: String,
}

impl List {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(List { gap: row.gap()? }))
    }
}

impl Rule for List {
    fn reads(&self) -> Reads<'_> {
        Reads::Nothing
    }

    fn apply<'t>(&'t self, value: &Value, pointer: &str, _: &Ctx, out: &mut Out<'_, 't>) {
        if !value.is_array() {
            out.refuse(&self.gap, pointer, literal(value));
        }
    }
}

/// **each-among.** Each string of a list that is one of the row's `among`, words apart by spaces,
/// is written; any other value is refused.
struct EachAmong {
    predicate: String,
    among: Vec<String>,
    gap: String,
}

impl EachAmong {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(EachAmong {
            predicate: row.predicate()?,
            among: row
                .text("among")?
                .split_whitespace()
                .map(str::to_owned)
                .collect(),
            gap: row.gap()?,
        }))
    }
}

impl Rule for EachAmong {
    fn apply<'t>(&'t self, value: &Value, pointer: &str, _: &Ctx, out: &mut Out<'_, 't>) {
        for (place, item) in listed(value, pointer, &self.gap, out).iter().enumerate() {
            match item
                .as_str()
                .filter(|word| self.among.iter().any(|one| one == word))
            {
                Some(word) => out.write(&self.predicate, term::text(word)),
                None => out.refuse(&self.gap, &format!("{pointer}/{place}"), literal(item)),
            }
        }
    }
}

/// **categories.** Each coding, in a list of CodeableConcepts, that the row's `among` lists as
/// `system|code`, words apart by spaces, is written as its code. A category with none is refused,
/// holding the code of its first coding, else its text; every other coding of a category that has
/// one is refused at itself.
struct Categories {
    predicate: String,
    among: Vec<(String, String)>,
    gap: String,
}

impl Categories {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        let among = row
            .text("among")?
            .split_whitespace()
            .map(|one| {
                one.split_once('|')
                    .map(|(system, code)| (system.to_owned(), code.to_owned()))
                    .ok_or_else(|| format!("`among` gives each as `system|code`, not `{one}`"))
            })
            .collect::<Result<_, _>>()?;
        Ok(Box::new(Categories {
            predicate: row.predicate()?,
            among,
            gap: row.gap()?,
        }))
    }

    fn code<'v>(&self, coding: &'v Value) -> Option<&'v str> {
        let (system, code) = (text(coding, "system")?, text(coding, "code")?);
        self.among
            .iter()
            .any(|(of, listed)| of == system && listed == code)
            .then_some(code)
    }
}

impl Rule for Categories {
    fn reads(&self) -> Reads<'_> {
        Reads::Members(&["coding/system", "coding/code"])
    }

    fn apply<'t>(&'t self, value: &Value, pointer: &str, _: &Ctx, out: &mut Out<'_, 't>) {
        for (place, category) in listed(value, pointer, &self.gap, out).iter().enumerate() {
            let at = format!("{pointer}/{place}");
            let codings = items(member(category, "coding"));
            if !codings.iter().any(|coding| self.code(coding).is_some()) {
                let holding = codings
                    .first()
                    .and_then(|coding| member(coding, "code"))
                    .and_then(literal)
                    .or_else(|| member(category, "text").and_then(literal))
                    .or_else(|| literal(category));
                out.refuse(&self.gap, &at, holding);
                continue;
            }
            for (nth, coding) in codings.iter().enumerate() {
                match self.code(coding) {
                    Some(code) => out.write(&self.predicate, term::text(code)),
                    None => {
                        let at = format!("{at}/coding/{nth}");
                        let held = member(coding, "code").and_then(literal);
                        out.refuse(&self.gap, &at, held.or_else(|| literal(coding)));
                    }
                }
            }
        }
    }
}

/// **record-links.** Each Reference of a list to a record of one of the row's `types`, or with
/// `*` of any type, as [`link`] reads one.
struct RecordLinks {
    predicate: String,
    types: Vec<String>,
    gap: String,
}

impl RecordLinks {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(RecordLinks {
            predicate: row.predicate()?,
            types: row
                .text("types")?
                .split_whitespace()
                .map(str::to_owned)
                .collect(),
            gap: row.gap()?,
        }))
    }
}

impl Rule for RecordLinks {
    fn reads(&self) -> Reads<'_> {
        Reads::Members(&["reference"])
    }

    fn apply<'t>(&'t self, value: &Value, pointer: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let types: Vec<&str> = self.types.iter().map(String::as_str).collect();
        for (place, reference) in listed(value, pointer, &self.gap, out).iter().enumerate() {
            let at = format!("{pointer}/{place}");
            let to = Link {
                types: &types,
                predicate: &self.predicate,
                gap: &self.gap,
            };
            link(reference, &at, to, Subject::Version, ctx, out);
        }
    }
}

/// **stated-age.** An Age as a quantity node of the version under the row's predicate.
struct StatedAge {
    predicate: String,
}

impl StatedAge {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(StatedAge {
            predicate: row.predicate()?,
        }))
    }
}

impl Rule for StatedAge {
    fn reads(&self) -> Reads<'_> {
        Reads::Members(&["value", "unit", "system", "code", "comparator"])
    }

    fn apply<'t>(&'t self, value: &Value, pointer: &str, _: &Ctx, out: &mut Out<'_, 't>) {
        let on = Subject::Version;
        write_age(&self.predicate, value, pointer, false, &on, out);
    }
}

/// **stated-range.** A Range of ages: its low bound as a quantity node under the row's predicate
/// and its high under `high`.
struct StatedRange {
    low: String,
    high: String,
}

impl StatedRange {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(StatedRange {
            low: row.predicate()?,
            high: row
                .optional_iri("high")
                .ok_or_else(|| "the rule stated-range needs `high`".to_owned())?,
        }))
    }
}

impl Rule for StatedRange {
    fn reads(&self) -> Reads<'_> {
        Reads::Members(&[
            "low/value",
            "low/unit",
            "low/system",
            "low/code",
            "low/comparator",
            "high/value",
            "high/unit",
            "high/system",
            "high/code",
            "high/comparator",
        ])
    }

    fn apply<'t>(&'t self, value: &Value, pointer: &str, _: &Ctx, out: &mut Out<'_, 't>) {
        let on = Subject::Version;
        write_range(&self.low, &self.high, value, pointer, &on, out);
    }
}

/// **stated-period.** A Period: its start under the row's predicate and its end under `end`, each
/// typed by how precisely it was written.
struct StatedPeriod {
    start: String,
    end: String,
}

impl StatedPeriod {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(StatedPeriod {
            start: row.predicate()?,
            end: row
                .optional_iri("end")
                .ok_or_else(|| "the rule stated-period needs `end`".to_owned())?,
        }))
    }
}

impl Rule for StatedPeriod {
    fn reads(&self) -> Reads<'_> {
        Reads::Members(&["start", "end"])
    }

    fn apply<'t>(&'t self, value: &Value, pointer: &str, _: &Ctx, out: &mut Out<'_, 't>) {
        write_period(&self.start, &self.end, value, pointer, out);
    }
}

/// **allergy-abatement.** The allergyintolerance-abatement extension of the resource: a dateTime
/// as `abatementDate`, an Age or a Range as the ages at abatement, a Period as the abatement
/// period and a string as `abatementText`. FHIR allows one: every later one, and one with no value
/// of those types, is refused.
struct AllergyAbatement;

impl AllergyAbatement {
    fn make(_: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(AllergyAbatement))
    }
}

impl Rule for AllergyAbatement {
    fn reads(&self) -> Reads<'_> {
        Reads::Members(&[])
    }

    fn apply<'t>(&'t self, resource: &Value, pointer: &str, _: &Ctx, out: &mut Out<'_, 't>) {
        let extensions = items(member(resource, "extension"));
        let url = |extension: &Value| text(extension, "url").map(str::to_owned);
        let mut found = extensions
            .iter()
            .enumerate()
            .filter(|(_, extension)| url(extension).as_deref() == Some(ALLERGY_ABATEMENT));
        let Some((place, abatement)) = found.next() else {
            return;
        };
        let at = format!("{pointer}/extension/{place}");
        for (place, _) in found {
            let at = format!("{pointer}/extension/{place}");
            out.refuse(ELEMENT_NOT_READ, &at, Some(term::text(ALLERGY_ABATEMENT)));
        }
        let form = [
            "valueDateTime",
            "valueAge",
            "valueRange",
            "valuePeriod",
            "valueString",
        ]
        .into_iter()
        .find_map(|name| Some((name, member(abatement, name)?)));
        match form {
            Some((name, value)) => {
                let at = format!("{at}/{name}");
                match name {
                    "valueDateTime" => {
                        write_date(cascade!("abatementDate"), value, &at, out);
                    }
                    "valueAge" => {
                        let predicate = cascade!("ageAtAbatement");
                        write_age(predicate, value, &at, false, &Subject::Version, out);
                    }
                    "valueRange" => {
                        write_range(
                            cascade!("ageAtAbatementRangeLow"),
                            cascade!("ageAtAbatementRangeHigh"),
                            value,
                            &at,
                            &Subject::Version,
                            out,
                        );
                    }
                    "valuePeriod" => write_period(
                        cascade!("abatementPeriodStart"),
                        cascade!("abatementPeriodEnd"),
                        value,
                        &at,
                        out,
                    ),
                    _ => {
                        let on = Subject::Version;
                        let predicate = cascade!("abatementText");
                        write_words(predicate, value, &at, ELEMENT_NOT_READ, on, out);
                    }
                }
            }
            None => out.refuse(ELEMENT_NOT_READ, &at, Some(term::text(ALLERGY_ABATEMENT))),
        }
        // Only where every extension is one the allergy's rows read: what is read is told by
        // member names, so saying one was would hide every other.
        let read = |extension: &Value| {
            url(extension)
                .is_some_and(|url| url == ALLERGY_ABATEMENT || url == SUBSTANCE_EXPOSURE_RISK)
        };
        if extensions.iter().all(read) {
            out.carried(&format!("{pointer}/extension"));
        }
    }
}

/// Links a node to the version where something was written on it.
fn link_node<'t>(predicate: &'t str, node: String, wrote: bool, out: &mut Out<'_, 't>) {
    if wrote {
        out.write_on(Subject::Version, predicate, Object::Node(node));
    }
}

/// The references of a member of a node, each as [`link`] reads it. Whether any was written.
fn write_links<'t>(
    value: &Value,
    at: &str,
    to: Link<'t, '_>,
    node: &str,
    ctx: &Ctx,
    out: &mut Out<'_, 't>,
) -> bool {
    let mut wrote = false;
    for (place, reference) in listed(value, at, to.gap, out).iter().enumerate() {
        let at = format!("{at}/{place}");
        let on = Subject::Node(node.to_owned());
        wrote |= link(reference, &at, to, on, ctx, out);
    }
    wrote
}

/// **condition-stages.** Every stage of a condition is a node of the version: its summary and its
/// type, each a concept, and each assessment the record it names.
struct Stages {
    gap: String,
}

impl Stages {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(Stages { gap: row.gap()? }))
    }
}

/// The concept of a node's member: its words and its codes.
fn of_node<'t, 'g>(text: &'t str, code: &'t str, other: &'t str) -> Concept<'t, 'g> {
    Concept {
        text: Some(text),
        text_alone: false,
        codes: Some(Codes {
            iri: code,
            other,
            typed: false,
        }),
        skip_absence: false,
        gap: ELEMENT_NOT_READ,
    }
}

impl Rule for Stages {
    fn reads(&self) -> Reads<'_> {
        Reads::Members(&[
            "summary/text",
            "summary/coding/display",
            "summary/coding/system",
            "summary/coding/code",
            "type/text",
            "type/coding/display",
            "type/coding/system",
            "type/coding/code",
            "assessment/reference",
        ])
    }

    fn apply<'t>(&'t self, stages: &Value, pointer: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        for (place, stage) in listed(stages, pointer, &self.gap, out).iter().enumerate() {
            let at = format!("{pointer}/{place}");
            if !is_element(stage, &at, &self.gap, out) {
                continue;
            }
            let node = format!("stage:{at}");
            let on = Subject::Node(node.clone());
            let mut wrote = false;
            for (name, to) in [
                (
                    "summary",
                    of_node(
                        cascade!("stageSummaryText"),
                        cascade!("stageSummaryCode"),
                        cascade!("stageSummaryCodeInOtherSystem"),
                    ),
                ),
                (
                    "type",
                    of_node(
                        cascade!("stageTypeText"),
                        cascade!("stageTypeCode"),
                        cascade!("stageTypeCodeInOtherSystem"),
                    ),
                ),
            ] {
                if let Some(concept) = member(stage, name) {
                    wrote |= write_concept(concept, &format!("{at}/{name}"), to, &on, ctx, out);
                }
            }
            if let Some(assessments) = member(stage, "assessment") {
                let to = Link {
                    types: &["ClinicalImpression", "DiagnosticReport", "Observation"],
                    predicate: cascade!("stageAssessment"),
                    gap: fhirr4!("linkedRecordNotNamed"),
                };
                let at = format!("{at}/assessment");
                wrote |= write_links(assessments, &at, to, &node, ctx, out);
            }
            link_node(cascade!("stage"), node, wrote, out);
        }
    }
}

/// **condition-evidence.** Every piece of a condition's evidence is a node of the version: each
/// of its codes a concept, and each detail the record it names.
struct Evidence {
    gap: String,
}

impl Evidence {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(Evidence { gap: row.gap()? }))
    }
}

impl Rule for Evidence {
    fn reads(&self) -> Reads<'_> {
        Reads::Members(&[
            "code/text",
            "code/coding/display",
            "code/coding/system",
            "code/coding/code",
            "detail/reference",
        ])
    }

    fn apply<'t>(&'t self, evidence: &Value, pointer: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        for (place, piece) in listed(evidence, pointer, &self.gap, out).iter().enumerate() {
            let at = format!("{pointer}/{place}");
            if !is_element(piece, &at, &self.gap, out) {
                continue;
            }
            let node = format!("evidence:{at}");
            let on = Subject::Node(node.clone());
            let mut wrote = false;
            if let Some(codes) = member(piece, "code") {
                let at = format!("{at}/code");
                for (nth, concept) in listed(codes, &at, &self.gap, out).iter().enumerate() {
                    let to = of_node(
                        cascade!("evidenceText"),
                        cascade!("evidenceCode"),
                        cascade!("evidenceCodeInOtherSystem"),
                    );
                    wrote |= write_concept(concept, &format!("{at}/{nth}"), to, &on, ctx, out);
                }
            }
            if let Some(details) = member(piece, "detail") {
                let to = Link {
                    types: &["*"],
                    predicate: cascade!("evidenceDetail"),
                    gap: fhirr4!("linkedRecordNotNamed"),
                };
                let at = format!("{at}/detail");
                wrote |= write_links(details, &at, to, &node, ctx, out);
            }
            link_node(cascade!("evidence"), node, wrote, out);
        }
    }
}

/// **vaccination-protocols.** Every protocol of a vaccination is a node of the version. Its dose
/// number and its series' doses are each a positive integer or the words it is written in, never a
/// number read out of words; a dose number may be absent for a reason. Its series is words, each
/// target disease a concept, and its authority is reported.
struct Protocols {
    gap: String,
}

impl Protocols {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(Protocols { gap: row.gap()? }))
    }
}

/// `<name>PositiveInt` or `<name>String` of a protocol on its node; both at once is neither.
/// Whether it was written.
fn write_dose<'t>(
    protocol: &Value,
    name: &str,
    predicate: &'t str,
    at: &str,
    node: &str,
    gap: &str,
    out: &mut Out<'_, 't>,
) -> bool {
    let (number, string) = (format!("{name}PositiveInt"), format!("{name}String"));
    let on = Subject::Node(node.to_owned());
    match (member(protocol, &number), member(protocol, &string)) {
        (Some(one), Some(other)) => {
            out.refuse(gap, &format!("{at}/{number}"), literal(one));
            out.refuse(gap, &format!("{at}/{string}"), literal(other));
            false
        }
        (Some(value), None) => {
            let read = value
                .is_u64()
                .then(|| value.as_u64())
                .flatten()
                .filter(|number| *number > 0);
            match read {
                Some(read) => {
                    out.write_on(on, predicate, term::typed(read.to_string(), XSD_INTEGER));
                    true
                }
                None => {
                    out.refuse(gap, &format!("{at}/{number}"), literal(value));
                    false
                }
            }
        }
        (None, Some(value)) => {
            write_words(predicate, value, &format!("{at}/{string}"), gap, on, out)
        }
        (None, None) => false,
    }
}

impl Rule for Protocols {
    fn reads(&self) -> Reads<'_> {
        Reads::Members(&[
            "series",
            "doseNumberPositiveInt",
            "doseNumberString",
            "seriesDosesPositiveInt",
            "seriesDosesString",
            "targetDisease/text",
            "targetDisease/coding/display",
            "targetDisease/coding/system",
            "targetDisease/coding/code",
        ])
    }

    fn apply<'t>(&'t self, protocols: &Value, pointer: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        for (place, protocol) in listed(protocols, pointer, &self.gap, out)
            .iter()
            .enumerate()
        {
            let at = format!("{pointer}/{place}");
            if !is_element(protocol, &at, &self.gap, out) {
                continue;
            }
            let node = format!("protocol-applied:{at}");
            let on = Subject::Node(node.clone());
            let gap = self.gap.as_str();
            let dose = cascade!("doseNumber");
            let mut wrote = write_dose(protocol, "doseNumber", dose, &at, &node, gap, out);
            let stated = ["doseNumberPositiveInt", "doseNumberString"]
                .iter()
                .any(|name| member(protocol, name).is_some());
            for name in ["_doseNumberPositiveInt", "_doseNumberString"] {
                if let Some(element) = member(protocol, name) {
                    let at = format!("{at}/{name}");
                    if is_element(element, &at, gap, out) {
                        wrote |= write_absence(&node, dose, element, stated, &at, ctx, out);
                    }
                }
            }
            let doses = cascade!("seriesDoses");
            wrote |= write_dose(protocol, "seriesDoses", doses, &at, &node, gap, out);
            if let Some(series) = member(protocol, "series") {
                let at = format!("{at}/series");
                let series_predicate = cascade!("protocolSeries");
                wrote |= write_words(series_predicate, series, &at, gap, on.clone(), out);
            }
            if let Some(diseases) = member(protocol, "targetDisease") {
                let at = format!("{at}/targetDisease");
                for (nth, concept) in listed(diseases, &at, gap, out).iter().enumerate() {
                    let to = of_node(
                        cascade!("targetDiseaseText"),
                        cascade!("targetDiseaseCode"),
                        cascade!("targetDiseaseCodeInOtherSystem"),
                    );
                    wrote |= write_concept(concept, &format!("{at}/{nth}"), to, &on, ctx, out);
                }
            }
            if let Some(authority) = member(protocol, "authority") {
                let held = ["display", "reference"]
                    .iter()
                    .find_map(|name| member(authority, name))
                    .unwrap_or(authority);
                let at = format!("{at}/authority");
                out.refuse(fhirr4!("protocolAuthorityNotCarried"), &at, literal(held));
            }
            link_node(cascade!("protocolApplied"), node, wrote, out);
        }
    }
}

/// **vaccination-reactions.** Every reaction recorded with a vaccination is a node of the
/// version: its date, the record its detail names and whether it was self-reported.
struct VaccinationReactions {
    gap: String,
}

impl VaccinationReactions {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(VaccinationReactions { gap: row.gap()? }))
    }
}

impl Rule for VaccinationReactions {
    fn reads(&self) -> Reads<'_> {
        Reads::Members(&["date", "detail/reference", "reported"])
    }

    fn apply<'t>(&'t self, reactions: &Value, pointer: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        for (place, reaction) in listed(reactions, pointer, &self.gap, out)
            .iter()
            .enumerate()
        {
            let at = format!("{pointer}/{place}");
            if !is_element(reaction, &at, &self.gap, out) {
                continue;
            }
            let node = format!("vaccination-reaction:{at}");
            let on = Subject::Node(node.clone());
            let mut wrote = false;
            if let Some(date) = member(reaction, "date") {
                let at = format!("{at}/date");
                let predicate = cascade!("vaccinationReactionDate");
                wrote |= write_date_on(&node, predicate, date, &at, out);
            }
            if let Some(detail) = member(reaction, "detail") {
                let to = Link {
                    types: &["Observation"],
                    predicate: cascade!("vaccinationReactionDetail"),
                    gap: fhirr4!("linkedRecordNotNamed"),
                };
                let at = format!("{at}/detail");
                wrote |= link(detail, &at, to, on.clone(), ctx, out);
            }
            if let Some(reported) = member(reaction, "reported") {
                let at = format!("{at}/reported");
                let predicate = cascade!("vaccinationReactionReported");
                wrote |= write_flag(predicate, reported, &at, &self.gap, on, out);
            }
            link_node(cascade!("vaccinationReaction"), node, wrote, out);
        }
    }
}

/// **focal-devices.** Every focal device of a procedure is a node of the version: its action, a
/// concept; of what was manipulated, the display as its words and the reference as written. The
/// link names no record. A `#` reference, which resolves nowhere outside its document, is refused.
struct FocalDevices {
    gap: String,
}

impl FocalDevices {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(FocalDevices { gap: row.gap()? }))
    }
}

impl Rule for FocalDevices {
    fn reads(&self) -> Reads<'_> {
        Reads::Members(&[
            "action/text",
            "action/coding/display",
            "action/coding/system",
            "action/coding/code",
            "manipulated/display",
            "manipulated/reference",
        ])
    }

    fn apply<'t>(&'t self, devices: &Value, pointer: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        for (place, device) in listed(devices, pointer, &self.gap, out).iter().enumerate() {
            let at = format!("{pointer}/{place}");
            if !is_element(device, &at, &self.gap, out) {
                continue;
            }
            let node = format!("focal-device:{at}");
            let on = Subject::Node(node.clone());
            let mut wrote = false;
            if let Some(action) = member(device, "action") {
                let to = of_node(
                    cascade!("focalDeviceActionText"),
                    cascade!("focalDeviceActionCode"),
                    cascade!("focalDeviceActionCodeInOtherSystem"),
                );
                wrote |= write_concept(action, &format!("{at}/action"), to, &on, ctx, out);
            }
            if let Some(manipulated) = member(device, "manipulated") {
                wrote |=
                    self.write_manipulated(manipulated, &format!("{at}/manipulated"), &on, out);
            }
            link_node(cascade!("focalDevice"), node, wrote, out);
        }
    }
}

impl FocalDevices {
    fn write_manipulated<'t>(
        &'t self,
        manipulated: &Value,
        at: &str,
        on: &Subject,
        out: &mut Out<'_, 't>,
    ) -> bool {
        if !is_element(manipulated, at, &self.gap, out) {
            return false;
        }
        let mut wrote = false;
        if let Some(display) = member(manipulated, "display") {
            let at = format!("{at}/display");
            let predicate = cascade!("focalDeviceText");
            wrote |= write_words(predicate, display, &at, &self.gap, on.clone(), out);
        }
        match member(manipulated, "reference") {
            Some(reference) => {
                let at = format!("{at}/reference");
                let link = said(Some(reference))
                    .and_then(Value::as_str)
                    .filter(|written| !written.starts_with('#'));
                match link {
                    Some(written) => {
                        let written = term::typed(written, XSD_ANY_URI);
                        out.write_on(on.clone(), cascade!("focalDeviceLink"), written);
                        wrote = true;
                    }
                    None => out.refuse(&self.gap, &at, literal(reference)),
                }
            }
            None if member(manipulated, "display").is_none() => {
                let held: Option<Term> = member(manipulated, "identifier")
                    .and_then(|identifier| member(identifier, "value"))
                    .and_then(literal);
                out.refuse(&self.gap, at, held);
            }
            None => {}
        }
        wrote
    }
}
