//! The rules of a condition's code, which can name a condition or say there is none known.

use crate::allergy::{own_text, says, says_none_known, Reading, Says, NO_CURRENT_PROBLEMS};
use crate::values::{Coding, Label};
use cascade_convert::rules::{items, member};
use cascade_convert::term;
use cascade_convert::{literal, Ctx, Make, Out, Params, Reads, Rule};
use serde_json::Value;

const SNOMED: &str = "http://snomed.info/sct";

pub(crate) fn named(name: &str) -> Option<Make> {
    Some(match name {
        "condition-label" => ConditionLabel::make,
        "condition-coding" => ConditionCoding::make,
        _ => return None,
    })
}

fn says_here(coding: &Value) -> Says {
    says(coding, &NO_CURRENT_PROBLEMS)
}

/// **condition-label.** A Condition's code as **label** reads it. Where it says none is known
/// ([`says_none_known`]) no name is written, and words that are not the none-known code's own are
/// refused where they stand under `text-beside`. Where the text, a display or a coding beside the
/// none-known coding names a condition ([`Reading`]), the label is read from what names it, and such words are
/// refused under `named-beside`.
struct ConditionLabel {
    label: Box<dyn Rule>,
    text_beside: String,
    named_beside: String,
}

impl ConditionLabel {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        let mut need = |name: &str| {
            row.optional_iri(name)
                .ok_or_else(|| format!("the rule condition-label needs `{name}`"))
        };
        let text_beside = need("text-beside")?;
        let named_beside = need("named-beside")?;
        Ok(Box::new(ConditionLabel {
            label: Label::make(row)?,
            text_beside,
            named_beside,
        }))
    }
}

impl Rule for ConditionLabel {
    fn reads(&self) -> Reads<'_> {
        self.label.reads()
    }

    fn apply<'t>(&'t self, concept: &Value, pointer: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let Some(reading) = Reading::of(concept, &NO_CURRENT_PROBLEMS, ctx) else {
            self.label.apply(concept, pointer, ctx, out);
            return;
        };
        let set_aside: Vec<&Value> = items(member(concept, "coding"))
            .iter()
            .filter(|coding| says_here(coding) == Says::NoneKnown)
            .collect();
        let text = own_text(concept, &set_aside);
        if reading.says_none_known() {
            reading.refuse_words(text, pointer, &self.text_beside, ctx, out);
            return;
        }
        let text = text.filter(|_| !reading.text_names());
        reading.refuse_words(text, pointer, &self.named_beside, ctx, out);
        self.label
            .apply(&reading.what_is_named(), pointer, ctx, out);
    }
}

/// **condition-coding.** A coding of a Condition's code as **coding** reads it. Where the
/// concept says none is known, a none-known coding is its code's IRI under `none-known` and any
/// other is refused at its code under `beside`. Where a none-known coding stands beside a text
/// or a coding that names a condition, it is refused at its code under `named-beside`.
struct ConditionCoding {
    coding: Box<dyn Rule>,
    none_known: String,
    beside: String,
    named_beside: String,
}

impl ConditionCoding {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        let mut need = |name: &str| {
            row.optional_iri(name)
                .ok_or_else(|| format!("the rule condition-coding needs `{name}`"))
        };
        let none_known = need("none-known")?;
        let beside = need("beside")?;
        let named_beside = need("named-beside")?;
        Ok(Box::new(ConditionCoding {
            coding: Coding::make(row)?,
            none_known,
            beside,
            named_beside,
        }))
    }
}

impl Rule for ConditionCoding {
    fn reads(&self) -> Reads<'_> {
        self.coding.reads()
    }

    fn apply<'t>(&'t self, coding: &Value, pointer: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let none_known = member(ctx.record.resource, "code")
            .is_some_and(|code| says_none_known(code, &NO_CURRENT_PROBLEMS, ctx));
        let says_none = says_here(coding) == Says::NoneKnown;
        let refused = match (none_known, says_none) {
            (true, true) => {
                let iri = member(coding, "code")
                    .and_then(Value::as_str)
                    .and_then(|code| ctx.codes.code_iri(SNOMED, code.trim()));
                if let Some(iri) = iri {
                    out.write(&self.none_known, term::iri(iri));
                }
                return;
            }
            (true, false) => &self.beside,
            (false, true) => &self.named_beside,
            (false, false) => {
                self.coding.apply(coding, pointer, ctx, out);
                return;
            }
        };
        for name in ["code", "system"] {
            if let Some(held) = member(coding, name) {
                out.refuse(refused, &format!("{pointer}/{name}"), literal(held));
                break;
            }
        }
    }
}
