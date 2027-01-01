//! What a version of FHIR before R4 writes in another form, where R4 gives it a meaning of its
//! own and reading over it would turn the record round: a status as a plain code, and an element
//! beside the status that says the thing did not happen. No document is read as another version's.

use crate::fields::words;
use crate::observation;
use crate::values::{one_or_many, refused_member, superseded, system_in_r4};
use cascade_convert::rules::{as_text, items, member, SPACE};
use cascade_convert::term;
use cascade_convert::{literal, CodeSystems, Ctx, Make, Out, Params, Reads, Rule};
use serde_json::Value;

const NOT_DONE: &str = fhirr4!("notDoneNotCarried");
const REPLACED: &str = fhirr4!("statusReplacedByNotDone");
const WITHDRAWN: &str = "entered-in-error";

pub(crate) fn named(name: &str) -> Option<Make> {
    Some(match name {
        "status-without-code" => StatusWithoutCode::make,
        "event-status" => EventStatus::make,
        "allergy-one-status" => AllergyOneStatus::make,
        "unless-false" => UnlessFalse::make,
        _ => return None,
    })
}

/// **status-without-code.** A status whose codings **code-in-system** has nothing to read in. A
/// string is the code FHIR wrote there before R4: where HL7's map from STU3 gives the code of the
/// row's `earlier` system to its `system`, it is written. Any other string is refused, and so are
/// the words of a status with no code: its text, else each display, else the status itself.
struct StatusWithoutCode {
    predicate: String,
    system: String,
    earlier: String,
    gap: String,
}

impl StatusWithoutCode {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(StatusWithoutCode {
            predicate: row.predicate()?,
            system: row.text("system")?,
            earlier: row.text("earlier")?,
            gap: row.gap()?,
        }))
    }
}

impl Rule for StatusWithoutCode {
    /// What it writes it says with `Out::carried`: a status with a code is another row's.
    fn reads(&self) -> Reads<'_> {
        Reads::Nothing
    }

    fn apply<'t>(&'t self, status: &Value, pointer: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        if let Some(code) = status.as_str() {
            let code = code.trim_matches(SPACE);
            if system_in_r4(&self.earlier, code, ctx) == Some(self.system.as_str()) {
                out.write(&self.predicate, term::text(code));
                out.carried(pointer);
                return;
            }
        }
        let codings = items(member(status, "coding"));
        let has = |name: &str| codings.iter().any(|coding| member(coding, name).is_some());
        if has("code") || has("system") {
            return;
        }
        if let Some(text) = member(status, "text").filter(|text| words(text).is_some()) {
            out.refuse(&self.gap, &format!("{pointer}/text"), literal(text));
        } else if has("display") {
            for (place, coding) in codings.iter().enumerate() {
                if let Some(display) = member(coding, "display") {
                    let at = format!("{pointer}/coding/{place}/display");
                    out.refuse(&self.gap, &at, literal(display));
                }
            }
        } else {
            out.refuse(&self.gap, pointer, literal(status));
        }
    }
}

/// An element STU3 or DSTU2 has beside a status, which R4 says in the status itself.
struct Beside {
    name: &'static str,
    /// Each value that says it did not happen, or that nobody knows, and R4's status for it, by
    /// HL7's maps.
    says: &'static [(&'static str, &'static str)],
    /// The values with which the status stands.
    stands: &'static [&'static str],
}

/// STU3's, by HL7's maps from STU3 to R4:
/// - `src.notGiven where value = true -> tgt.status = 'not-done'`
///   (<https://hl7.org/fhir/R4/immunization-version-maps.html>)
/// - `src.status where (src.notDone = true) -> tgt.status = create('code') as vt, vt.value = 'not-done'`
///   (<https://hl7.org/fhir/R4/procedure-version-maps.html>)
/// - `src.taken where value = 'n' -> tgt.status = 'not-taken'` and `src.taken where value = 'unk' ->
///   tgt.status = 'unknown'` (<https://hl7.org/fhir/R4/medicationstatement-version-maps.html>)
///
/// DSTU2's, by HL7's maps from DSTU2 to STU3, then as STU3's (`input/R2toR3/` of
/// <https://github.com/HL7/fhir-cross-version/tree/8113cd23751e23824816298af4bed8d41018beb0>):
/// - `src.wasNotGiven -> tgt.notGiven` and `src.notPerformed -> tgt.notDone`
/// - `src.wasNotTaken as vt where ($this = true) -> tgt.taken = 'n'`, and `'y'` of false
static BESIDE: [Beside; 6] = [
    not_done("notGiven"),
    not_done("wasNotGiven"),
    not_done("notDone"),
    not_done("notPerformed"),
    Beside {
        name: "taken",
        says: &[("n", "not-taken"), ("unk", "unknown")],
        stands: &["y", "na"],
    },
    Beside {
        name: "wasNotTaken",
        says: &[("true", "not-taken")],
        stands: &["false"],
    },
];

const fn not_done(name: &'static str) -> Beside {
    Beside {
        name,
        says: &[("true", "not-done")],
        stands: &["false"],
    }
}

/// **event-status.** A resource's status as **words** reads it, unless one of the row's `beside`,
/// elements STU3 and DSTU2 have there ([`BESIDE`]), says the thing did not happen: then the status
/// is R4's for that, by the first that says so, and the one stated is refused at its place. A
/// status of entered-in-error stands, since it withdraws the whole record. An element that is not
/// what the status says is refused: one beside entered-in-error, one that says another thing, or a
/// value FHIR does not give it. What is refused is not carried.
struct EventStatus {
    predicate: String,
    beside: Vec<&'static Beside>,
    gap: String,
}

impl EventStatus {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        let beside = row
            .text("beside")?
            .split_whitespace()
            .map(|name| {
                BESIDE
                    .iter()
                    .find(|beside| beside.name == name)
                    .ok_or_else(|| format!("the rule event-status knows no element `{name}`"))
            })
            .collect::<Result<_, _>>()?;
        Ok(Box::new(EventStatus {
            predicate: row.predicate()?,
            beside,
            gap: row.gap()?,
        }))
    }
}

impl Rule for EventStatus {
    /// What it writes it says with `Out::carried`: the rest is refused.
    fn reads(&self) -> Reads<'_> {
        Reads::Nothing
    }

    fn apply<'t>(&'t self, resource: &Value, pointer: &str, _: &Ctx, out: &mut Out<'_, 't>) {
        let at_status = format!("{pointer}/status");
        let status = member(resource, "status");
        let stated = status.and_then(words);
        let beside: Vec<_> = self
            .beside
            .iter()
            .filter_map(|beside| {
                let value = member(resource, beside.name)?;
                let said = as_text(value).unwrap_or_default();
                let mut says = beside.says.iter();
                let in_r4 = says.find(|(one, _)| *one == said).map(|(_, in_r4)| *in_r4);
                Some((
                    beside.name,
                    value,
                    in_r4,
                    beside.stands.contains(&said.as_str()),
                ))
            })
            .collect();
        let not_done = beside
            .iter()
            .find_map(|(_, _, in_r4, _)| *in_r4)
            .filter(|_| stated != Some(WITHDRAWN));
        if let Some(written) = not_done.or(stated) {
            out.write(&self.predicate, term::text(written));
        }
        if let Some(status) = status {
            match stated {
                _ if not_done.is_some() && stated != not_done => {
                    out.refuse(REPLACED, &at_status, literal(status));
                }
                Some(_) => out.carried(&at_status),
                None => out.refuse(&self.gap, &at_status, literal(status)),
            }
        }
        for (name, value, in_r4, stands) in beside {
            let at = format!("{pointer}/{name}");
            let is_read = match not_done {
                Some(_) => in_r4 == not_done,
                None => stands,
            };
            if is_read {
                out.carried(&at);
            } else {
                out.refuse(NOT_DONE, &at, literal(value));
            }
        }
    }
}

/// DSTU2's one status of an allergy, and the clinical and the verification status STU3 has for it,
/// by HL7's map (`AllergyIntolerance.fml` beside those of [`BESIDE`]):
/// - `src.status as v where (($this != 'refuted') and ($this != 'entered-in-error')) ->
///   tgt.clinicalStatus = translate(v, ...)`, by the ConceptMap
///   `R2-AllergyIntoleranceStatus-R3-AllergyClinicalStatus`, which has none for `unconfirmed`
/// - `src.status as v where (($this != 'active') and ($this != 'resolved')) ->
///   tgt.verificationStatus = translate(v, ...)`, by the ConceptMap
///   `R2-AllergyIntoleranceStatus-R3-AllergyVerificationStatus`, which has none for `inactive`
///
/// R4's codes are STU3's, as the adapter's `earlierCodes` say.
static ONE_STATUS: [(&str, Option<&str>, Option<&str>); 7] = [
    ("active", Some("active"), None),
    ("unconfirmed", None, Some("unconfirmed")),
    ("confirmed", Some("active"), Some("confirmed")),
    ("inactive", Some("inactive"), None),
    ("resolved", Some("resolved"), None),
    ("refuted", None, Some("refuted")),
    (WITHDRAWN, None, Some(WITHDRAWN)),
];

/// **allergy-one-status.** An allergy's `status`, which only DSTU2 has, as the verification status
/// and, on the row's `clinical`, the clinical status HL7 maps it to ([`ONE_STATUS`]). Any other
/// value is refused, and so is any beside a `clinicalStatus` or a `verificationStatus`, which stand.
struct AllergyOneStatus {
    verification: String,
    clinical: String,
    gap: String,
}

impl AllergyOneStatus {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(AllergyOneStatus {
            verification: row.predicate()?,
            clinical: row
                .optional_iri("clinical")
                .ok_or("the rule allergy-one-status needs `clinical`")?,
            gap: row.gap()?,
        }))
    }
}

impl Rule for AllergyOneStatus {
    /// What it writes it says with `Out::carried`.
    fn reads(&self) -> Reads<'_> {
        Reads::Nothing
    }

    fn apply<'t>(&'t self, status: &Value, pointer: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let is_stated = ["clinicalStatus", "verificationStatus"]
            .iter()
            .any(|name| member(ctx.record.resource, name).is_some());
        let stated = words(status).filter(|_| !is_stated);
        let Some((_, clinical, verification)) =
            ONE_STATUS.iter().find(|(one, _, _)| Some(*one) == stated)
        else {
            out.refuse(&self.gap, pointer, literal(status));
            return;
        };
        if let Some(clinical) = clinical {
            out.write(&self.clinical, term::text(*clinical));
        }
        if let Some(verification) = verification {
            out.write(&self.verification, term::text(*verification));
        }
        out.carried(pointer);
    }
}

/// The member of a coding, beside the codings of its concept, that is not carried.
type Lost<'a> = &'a dyn Fn(&Value, &[Value]) -> Option<&'static str>;

/// Calls `found` with the member names and the pointer of each code of a status or a category that is
/// not read because its concept has another of R4's own ([`superseded`]), and of each flag of a
/// result or a component that is not read, whatever the reason ([`refused_member`]). The record's
/// rows read the place for any code that stands there, so nothing else says that this one is not
/// carried.
pub(crate) fn codes_not_read(
    resource: &Value,
    codes: &CodeSystems,
    found: &mut dyn FnMut(&str, &str),
) {
    let beside =
        |coding: &Value, codings: &[Value]| superseded(coding, codings, codes).then_some("code");
    let flag = |coding: &Value, codings: &[Value]| {
        refused_member(coding, codings, observation::INTERPRETATION_SYSTEM, codes)
    };
    let mut look = |of: &Value, from: (&str, &str), name: &str, lost: Lost<'_>| {
        let concepts = member(of, name);
        for (nth, concept) in one_or_many(concepts).iter().enumerate() {
            let place = match concepts {
                Some(Value::Array(_)) => format!("/{nth}"),
                _ => String::new(),
            };
            let codings = items(member(concept, "coding"));
            for (at, coding) in codings.iter().enumerate() {
                if let Some(member) = lost(coding, codings) {
                    let (names, pointer) = from;
                    found(
                        &format!("{names}/{name}/coding/{member}"),
                        &format!("{pointer}/{name}{place}/coding/{at}/{member}"),
                    );
                }
            }
        }
    };
    match member(resource, "resourceType").and_then(Value::as_str) {
        Some("AllergyIntolerance" | "Condition") => {
            look(resource, ("", ""), "clinicalStatus", &beside);
            look(resource, ("", ""), "verificationStatus", &beside);
        }
        Some("Observation")
            if matches!(
                observation::kind(resource, codes),
                "lab-result" | "observation"
            ) =>
        {
            look(resource, ("", ""), "category", &beside);
            look(resource, ("", ""), "interpretation", &flag);
            for (nth, part) in items(member(resource, "component")).iter().enumerate() {
                let from = format!("/component/{nth}");
                look(part, ("/component", &from), "interpretation", &flag);
            }
        }
        _ => {}
    }
}

/// **unless-false.** Nothing is written; any value but `false` is refused.
struct UnlessFalse {
    gap: String,
}

impl UnlessFalse {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(UnlessFalse { gap: row.gap()? }))
    }
}

impl Rule for UnlessFalse {
    fn reads(&self) -> Reads<'_> {
        Reads::Nothing
    }

    fn apply<'t>(&'t self, value: &Value, pointer: &str, _: &Ctx, out: &mut Out<'_, 't>) {
        if value.as_bool() != Some(false) {
            out.refuse(&self.gap, pointer, literal(value));
        }
    }
}
