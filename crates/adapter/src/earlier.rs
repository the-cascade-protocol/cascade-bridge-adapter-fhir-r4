//! What a version of FHIR before R4 writes in another form, where R4 gives it a meaning of its
//! own and reading over it would turn the record round: a status as a plain code, and an element
//! beside the status that says the thing did not happen. No document is read as another version's.

use crate::fields::words;
use crate::values::system_in_r4;
use cascade_convert::rules::{as_text, items, member, SPACE};
use cascade_convert::term;
use cascade_convert::{literal, Ctx, Make, Out, Params, Reads, Rule};
use serde_json::Value;

const NOT_DONE: &str = fhirr4!("notDoneNotCarried");
const REPLACED: &str = fhirr4!("statusReplacedByNotDone");
const WITHDRAWN: &str = "entered-in-error";

pub(crate) fn named(name: &str) -> Option<Make> {
    Some(match name {
        "status-without-code" => StatusWithoutCode::make,
        "event-status" => EventStatus::make,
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

/// An element STU3 has beside a status, which R4 says in the status itself.
struct Beside {
    /// The status and the element, as the rule reads them.
    reads: [&'static str; 2],
    /// Each value that says it did not happen, or that nobody knows, and R4's status for it, by
    /// HL7's map from STU3 to R4.
    says: &'static [(&'static str, &'static str)],
    /// The values with which the status stands.
    stands: &'static [&'static str],
}

/// - `src.notGiven where value = true -> tgt.status = 'not-done'`
///   (<https://hl7.org/fhir/R4/immunization-version-maps.html>)
/// - `src.status where (src.notDone = true) -> tgt.status = create('code') as vt, vt.value = 'not-done'`
///   (<https://hl7.org/fhir/R4/procedure-version-maps.html>)
/// - `src.taken where value = 'n' -> tgt.status = 'not-taken'` and `src.taken where value = 'unk' ->
///   tgt.status = 'unknown'` (<https://hl7.org/fhir/R4/medicationstatement-version-maps.html>)
static BESIDE: [Beside; 3] = [
    Beside {
        reads: ["status", "notGiven"],
        says: &[("true", "not-done")],
        stands: &["false"],
    },
    Beside {
        reads: ["status", "notDone"],
        says: &[("true", "not-done")],
        stands: &["false"],
    },
    Beside {
        reads: ["status", "taken"],
        says: &[("n", "not-taken"), ("unk", "unknown")],
        stands: &["y", "na"],
    },
];

/// **event-status.** A resource's status as **words** reads it, unless the row's `beside`, an
/// element STU3 has there ([`BESIDE`]), says the thing did not happen: then the status is R4's for
/// that, and the one stated is refused at its place. A status of entered-in-error stands, since it
/// withdraws the whole record, and the element is refused, as is a value STU3 does not give it.
struct EventStatus {
    predicate: String,
    beside: &'static Beside,
    gap: String,
}

impl EventStatus {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        let name = row.text("beside")?;
        let beside = BESIDE
            .iter()
            .find(|beside| beside.reads[1] == name)
            .ok_or_else(|| format!("the rule event-status knows no element `{name}`"))?;
        Ok(Box::new(EventStatus {
            predicate: row.predicate()?,
            beside,
            gap: row.gap()?,
        }))
    }
}

impl Rule for EventStatus {
    fn reads(&self) -> Reads<'_> {
        Reads::Members(&self.beside.reads)
    }

    fn apply<'t>(&'t self, resource: &Value, pointer: &str, _: &Ctx, out: &mut Out<'_, 't>) {
        let [at_status, at_beside] = self.beside.reads.map(|name| format!("{pointer}/{name}"));
        let [status, beside] = self.beside.reads.map(|name| member(resource, name));
        let stated = status.and_then(words);
        let said = beside.and_then(as_text);
        let in_r4 = said.as_deref().and_then(|said| {
            let mut says = self.beside.says.iter();
            says.find(|(value, _)| *value == said)
                .map(|(_, status)| *status)
        });
        if let Some(in_r4) = in_r4.filter(|_| stated != Some(WITHDRAWN)) {
            out.write(&self.predicate, term::text(in_r4));
            if let Some(status) = status.filter(|_| stated != Some(in_r4)) {
                out.refuse(REPLACED, &at_status, literal(status));
            }
            return;
        }
        match (status, stated) {
            (_, Some(stated)) => out.write(&self.predicate, term::text(stated)),
            (Some(status), None) => out.refuse(&self.gap, &at_status, literal(status)),
            (None, None) => {}
        }
        if let Some(beside) = beside {
            let stands = said.is_some_and(|said| self.beside.stands.contains(&said.as_str()));
            if !stands {
                out.refuse(NOT_DONE, &at_beside, literal(beside));
            }
        }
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
