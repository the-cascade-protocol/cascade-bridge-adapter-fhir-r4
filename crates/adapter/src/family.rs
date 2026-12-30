//! What a FamilyMemberHistory says of a relative: status, birth, age and death, and a node for
//! each of the relative's conditions. A relative's facts are written in the relative's own terms,
//! never the person's condition terms.

use crate::fields::{is_element, listed, write_age, write_date, write_range, write_terms};
use crate::fields::{write_words, Terms};
use crate::medication::write_date_on;
use crate::person::{concept_reasons, extension_reasons, says_absent, write_reasons};
use crate::text;
use crate::values::label;
use cascade_convert::rules::{items, member};
use cascade_convert::term::{self, Term};
use cascade_convert::{literal, Ctx, Make, Object, Out, Params, Reads, Rule, Subject};
use serde_json::Value;

const ELEMENT_NOT_READ: &str = fhirr4!("elementNotRead");
const DATE_NOT_CARRIED: &str = fhirr4!("dateNotCarried");
const AGE_NOT_CARRIED: &str = fhirr4!("ageNotCarried");
const ABSENT_REASON_NOT_CARRIED: &str = fhirr4!("absentReasonNotCarried");
const STATUS_NOT_MAPPED: &str = fhirr4!("familyHistoryStatusNotMapped");
const CONDITION_NOT_CARRIED: &str = fhirr4!("familyConditionNotCarried");
const XSD_BOOLEAN: &str = "http://www.w3.org/2001/XMLSchema#boolean";
const STATUSES: [&str; 4] = ["partial", "completed", "entered-in-error", "health-unknown"];
const BORN: [&str; 3] = ["bornDate", "bornPeriod", "bornString"];
const AGE: [&str; 3] = ["ageAge", "ageRange", "ageString"];
const DECEASED: [&str; 5] = [
    "deceasedBoolean",
    "deceasedAge",
    "deceasedRange",
    "deceasedDate",
    "deceasedString",
];
const ONSET: [&str; 4] = ["onsetAge", "onsetRange", "onsetPeriod", "onsetString"];

pub(crate) fn named(name: &str) -> Option<Make> {
    Some(match name {
        "relative" => Relative::make,
        _ => return None,
    })
}

/// **relative.** A FamilyMemberHistory's `status`, its `born[x]`, `age[x]` with `estimatedAge`,
/// and `deceased[x]`, a node for each `condition` that names what it is, and, where none is
/// written, why the conditions are not known. Of two forms of one choice the first that can be
/// written is carried and each other is refused.
struct Relative;

impl Relative {
    fn make(_: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(Relative))
    }
}

impl Rule for Relative {
    fn reads(&self) -> Reads<'_> {
        Reads::Members(&[
            "status",
            "bornDate",
            "bornPeriod/start",
            "bornPeriod/end",
            "bornString",
            "ageAge/value",
            "ageAge/comparator",
            "ageAge/unit",
            "ageAge/system",
            "ageAge/code",
            "ageRange/low/value",
            "ageRange/low/comparator",
            "ageRange/low/unit",
            "ageRange/low/system",
            "ageRange/low/code",
            "ageRange/high/value",
            "ageRange/high/comparator",
            "ageRange/high/unit",
            "ageRange/high/system",
            "ageRange/high/code",
            "ageString",
            "estimatedAge",
            "deceasedBoolean",
            "deceasedAge/value",
            "deceasedAge/comparator",
            "deceasedAge/unit",
            "deceasedAge/system",
            "deceasedAge/code",
            "deceasedRange/low/value",
            "deceasedRange/low/comparator",
            "deceasedRange/low/unit",
            "deceasedRange/low/system",
            "deceasedRange/low/code",
            "deceasedRange/high/value",
            "deceasedRange/high/comparator",
            "deceasedRange/high/unit",
            "deceasedRange/high/system",
            "deceasedRange/high/code",
            "deceasedDate",
            "deceasedString",
            "dataAbsentReason/text",
            "dataAbsentReason/coding/system",
            "dataAbsentReason/coding/code",
            "condition/code/text",
            "condition/code/coding/system",
            "condition/code/coding/code",
            "condition/code/coding/display",
            "condition/outcome/text",
            "condition/outcome/coding/system",
            "condition/outcome/coding/code",
            "condition/outcome/coding/display",
            "condition/contributedToDeath",
            "condition/onsetAge/value",
            "condition/onsetAge/comparator",
            "condition/onsetAge/unit",
            "condition/onsetAge/system",
            "condition/onsetAge/code",
            "condition/onsetRange/low/value",
            "condition/onsetRange/low/comparator",
            "condition/onsetRange/low/unit",
            "condition/onsetRange/low/system",
            "condition/onsetRange/low/code",
            "condition/onsetRange/high/value",
            "condition/onsetRange/high/comparator",
            "condition/onsetRange/high/unit",
            "condition/onsetRange/high/system",
            "condition/onsetRange/high/code",
            "condition/onsetPeriod/start",
            "condition/onsetPeriod/end",
            "condition/onsetString",
            "condition/note/text",
        ])
    }

    fn apply<'t>(&'t self, resource: &Value, pointer: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        if let Some(status) = member(resource, "status") {
            match status.as_str().filter(|status| STATUSES.contains(status)) {
                Some(status) => out.write(cascade!("familyHistoryStatus"), term::text(status)),
                None => {
                    let at = format!("{pointer}/status");
                    out.refuse(STATUS_NOT_MAPPED, &at, literal(status));
                }
            }
        }
        write_birth(resource, pointer, ctx, out);
        write_years(resource, pointer, out);
        write_death(resource, pointer, out);
        let written = write_conditions(resource, pointer, ctx, out);
        if let Some(reason) = member(resource, "dataAbsentReason") {
            let at = format!("{pointer}/dataAbsentReason");
            write_why_unknown(reason, &at, written, ctx, out);
        }
    }
}

/// The first of a choice's `forms` that `write` writes; each form stated after it is refused.
/// Whether any was written.
fn choose<'t>(
    of: &Value,
    pointer: &str,
    forms: &[&str],
    out: &mut Out<'_, 't>,
    mut write: impl FnMut(&str, &Value, &str, &mut Out<'_, 't>) -> bool,
) -> bool {
    let mut written = false;
    for name in forms {
        let Some(value) = member(of, name) else {
            continue;
        };
        let at = format!("{pointer}/{name}");
        if written {
            out.refuse(ELEMENT_NOT_READ, &at, held(value));
        } else {
            written = write(name, value, &at, out);
        }
    }
    written
}

/// What a finding holds of a value: itself, else the first of what it says.
fn held(value: &Value) -> Option<Term> {
    literal(value).or_else(|| {
        ["value", "start", "end"]
            .iter()
            .find_map(|name| member(value, name))
            .and_then(literal)
    })
}

/// A `date`, to the day at most, as `predicate` of the version.
fn write_day<'t>(predicate: &'t str, value: &Value, at: &str, out: &mut Out<'_, 't>) -> bool {
    if value.as_str().is_some_and(|written| written.len() > 10) {
        out.refuse(DATE_NOT_CARRIED, at, literal(value));
        return false;
    }
    write_date(predicate, value, at, out)
}

/// A Period's start and end on `on`, or why one is absent. Whether anything was written.
fn write_period<'t>(
    period: &Value,
    at: &str,
    (start, end): (&'t str, &'t str),
    on: &Subject,
    ctx: &Ctx,
    out: &mut Out<'_, 't>,
) -> bool {
    if !is_element(period, at, ELEMENT_NOT_READ, out) {
        return false;
    }
    let mut wrote = false;
    for (name, property) in [("start", start), ("end", end)] {
        let time = member(period, name);
        if let Some(time) = time {
            let at = format!("{at}/{name}");
            wrote |= match on {
                Subject::Node(node) => write_date_on(node, property, time, &at, out),
                _ => write_date(property, time, &at, out),
            };
        }
        if let Some(element) = member(period, &format!("_{name}")) {
            let reasons = extension_reasons(element, &format!("{at}/_{name}"), out);
            wrote |= write_reasons(&reasons, time.is_some(), on, property, ctx, out);
        }
    }
    wrote
}

fn write_birth<'t>(resource: &Value, pointer: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
    choose(
        resource,
        pointer,
        &BORN,
        out,
        |name, value, at, out| match name {
            "bornDate" => write_day(cascade!("dateOfBirth"), value, at, out),
            "bornPeriod" => {
                let terms = (cascade!("bornPeriodStart"), cascade!("bornPeriodEnd"));
                write_period(value, at, terms, &Subject::Version, ctx, out)
            }
            _ => write_words(
                cascade!("bornAsWritten"),
                value,
                at,
                ELEMENT_NOT_READ,
                Subject::Version,
                out,
            ),
        },
    );
}

/// `age[x]`, and whether it is estimated, which says nothing of an age that is not written.
fn write_years<'t>(resource: &Value, pointer: &str, out: &mut Out<'_, 't>) {
    let on = Subject::Version;
    let written = choose(
        resource,
        pointer,
        &AGE,
        out,
        |name, value, at, out| match name {
            "ageAge" => write_age(cascade!("relativeAge"), value, at, false, &on, out),
            "ageRange" => write_range(
                cascade!("relativeAgeRangeLow"),
                cascade!("relativeAgeRangeHigh"),
                value,
                at,
                &on,
                out,
            ),
            _ => {
                let predicate = cascade!("relativeAgeText");
                write_words(predicate, value, at, ELEMENT_NOT_READ, on.clone(), out)
            }
        },
    );
    let Some(estimated) = member(resource, "estimatedAge") else {
        return;
    };
    let at = format!("{pointer}/estimatedAge");
    match estimated.as_bool() {
        Some(estimated) if written => {
            let estimated = term::typed(estimated.to_string(), XSD_BOOLEAN);
            out.write(cascade!("relativeAgeIsEstimated"), estimated);
        }
        Some(_) => out.refuse(AGE_NOT_CARRIED, &at, literal(estimated)),
        None => out.refuse(ELEMENT_NOT_READ, &at, literal(estimated)),
    }
}

/// `deceased[x]`. Only `deceasedBoolean` says that the relative is dead: an age or a date of death
/// is written as what it is.
fn write_death<'t>(resource: &Value, pointer: &str, out: &mut Out<'_, 't>) {
    let on = Subject::Version;
    choose(
        resource,
        pointer,
        &DECEASED,
        out,
        |name, value, at, out| match name {
            "deceasedBoolean" => write_flag(cascade!("deceased"), value, at, on.clone(), out),
            "deceasedAge" => write_age(cascade!("ageAtDeath"), value, at, false, &on, out),
            "deceasedRange" => write_range(
                cascade!("ageAtDeathRangeLow"),
                cascade!("ageAtDeathRangeHigh"),
                value,
                at,
                &on,
                out,
            ),
            "deceasedDate" => write_day(cascade!("dateOfDeath"), value, at, out),
            _ => {
                let predicate = cascade!("deceasedText");
                write_words(predicate, value, at, ELEMENT_NOT_READ, on.clone(), out)
            }
        },
    );
}

/// A node for each condition that names what it is. Whether any was written.
fn write_conditions<'t>(resource: &Value, pointer: &str, ctx: &Ctx, out: &mut Out<'_, 't>) -> bool {
    let Some(conditions) = member(resource, "condition") else {
        return false;
    };
    let at = format!("{pointer}/condition");
    let mut any = false;
    for (place, condition) in listed(conditions, &at, ELEMENT_NOT_READ, out)
        .iter()
        .enumerate()
    {
        any |= write_condition(condition, &format!("{at}/{place}"), ctx, out);
    }
    any
}

fn write_condition<'t>(condition: &Value, at: &str, ctx: &Ctx, out: &mut Out<'_, 't>) -> bool {
    let node = format!("family-condition:{at}");
    let on = Subject::Node(node.clone());
    let named = member(condition, "code").is_some_and(|code| {
        let to = Terms::coded(
            cascade!("familyConditionText"),
            cascade!("familyConditionCode"),
            cascade!("familyConditionCodeInOtherSystem"),
        );
        write_terms(code, &format!("{at}/code"), to, &on, ctx, false, out)
    });
    if !named {
        let code = member(condition, "code").and_then(|code| label(code, ctx));
        out.refuse(
            CONDITION_NOT_CARRIED,
            at,
            code.or_else(|| literal(condition)),
        );
        return false;
    }
    let link = cascade!("familyMemberCondition");
    out.write_on(Subject::Version, link, Object::Node(node.clone()));
    if let Some(outcome) = member(condition, "outcome") {
        let to = Terms::coded(
            cascade!("familyConditionOutcomeText"),
            cascade!("familyConditionOutcomeCode"),
            cascade!("familyConditionOutcomeCodeInOtherSystem"),
        );
        let at = format!("{at}/outcome");
        write_terms(outcome, &at, to, &on, ctx, false, out);
    }
    if let Some(contributed) = member(condition, "contributedToDeath") {
        let at = format!("{at}/contributedToDeath");
        let predicate = cascade!("contributedToDeath");
        write_flag(predicate, contributed, &at, on.clone(), out);
    }
    choose(
        condition,
        at,
        &ONSET,
        out,
        |name, value, at, out| match name {
            "onsetAge" => write_age(cascade!("ageAtOnset"), value, at, false, &on, out),
            "onsetRange" => write_range(
                cascade!("ageAtOnsetRangeLow"),
                cascade!("ageAtOnsetRangeHigh"),
                value,
                at,
                &on,
                out,
            ),
            "onsetPeriod" => {
                let terms = (cascade!("onsetPeriodStart"), cascade!("onsetPeriodEnd"));
                write_period(value, at, terms, &on, ctx, out)
            }
            _ => {
                let predicate = cascade!("onsetText");
                write_words(predicate, value, at, ELEMENT_NOT_READ, on.clone(), out)
            }
        },
    );
    if let Some(notes) = member(condition, "note") {
        let at = format!("{at}/note");
        for (place, note) in listed(notes, &at, ELEMENT_NOT_READ, out).iter().enumerate() {
            let at = format!("{at}/{place}");
            match member(note, "text") {
                Some(said) => {
                    let at = format!("{at}/text");
                    let predicate = cascade!("addedNoteText");
                    write_words(predicate, said, &at, ELEMENT_NOT_READ, on.clone(), out);
                }
                None => out.refuse(ELEMENT_NOT_READ, &at, literal(note)),
            }
        }
    }
    true
}

/// `dataAbsentReason`: why the conditions are not known, where it gives a reason of FHIR's data
/// absent reasons or v3 NullFlavor. Its words, and a code of another system, are refused.
fn write_why_unknown<'t>(
    concept: &Value,
    at: &str,
    stated: bool,
    ctx: &Ctx,
    out: &mut Out<'_, 't>,
) {
    if !is_element(concept, at, ELEMENT_NOT_READ, out) {
        return;
    }
    if let Some(said) = member(concept, "text") {
        out.refuse(
            ABSENT_REASON_NOT_CARRIED,
            &format!("{at}/text"),
            literal(said),
        );
    }
    let codings = member(concept, "coding");
    if let Some(other) = codings.filter(|one| one.as_array().is_none_or(|list| list.is_empty())) {
        let at = format!("{at}/coding");
        out.refuse(ELEMENT_NOT_READ, &at, literal(other));
    }
    for (place, coding) in items(codings).iter().enumerate() {
        if !says_absent(coding, ctx) {
            let at = format!("{at}/coding/{place}/code");
            let code = text(coding, "code").map(term::text);
            out.refuse(ABSENT_REASON_NOT_CARRIED, &at, code);
        }
    }
    let reasons = concept_reasons(concept, at, ctx, out);
    let property = cascade!("familyMemberCondition");
    write_reasons(&reasons, stated, &Subject::Version, property, ctx, out);
}

fn write_flag<'t>(
    predicate: &'t str,
    value: &Value,
    at: &str,
    on: Subject,
    out: &mut Out<'_, 't>,
) -> bool {
    crate::fields::write_flag(predicate, value, at, ELEMENT_NOT_READ, on, out)
}
