//! The rules of a condition's code, which can name a condition or say there is none known.

use crate::allergy::{own_text, says, says_none_known, Says, NO_CURRENT_PROBLEMS};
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

/// **condition-label.** A Condition's code as **label** reads it. Where its codings say none is
/// known ([`says_none_known`]) no name is written, and a text that names something other than the
/// none-known code is refused at the text under `text-beside`. Where a none-known coding stands
/// beside one that names a condition, the label is read as if it were absent.
struct ConditionLabel {
    label: Box<dyn Rule>,
    text_beside: String,
}

impl ConditionLabel {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        let text_beside = row
            .optional_iri("text-beside")
            .ok_or_else(|| "the rule condition-label needs `text-beside`".to_owned())?;
        Ok(Box::new(ConditionLabel {
            label: Label::make(row)?,
            text_beside,
        }))
    }
}

impl Rule for ConditionLabel {
    fn reads(&self) -> Reads<'_> {
        self.label.reads()
    }

    fn apply<'t>(&'t self, concept: &Value, pointer: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let codings = items(member(concept, "coding"));
        let (set_aside, kept): (Vec<&Value>, Vec<&Value>) = codings
            .iter()
            .partition(|coding| says_here(coding) == Says::NoneKnown);
        if set_aside.is_empty() {
            self.label.apply(concept, pointer, ctx, out);
            return;
        }
        let text = own_text(concept, &set_aside);
        if says_none_known(codings, &NO_CURRENT_PROBLEMS, ctx) {
            if let Some(text) = text {
                out.refuse(&self.text_beside, &format!("{pointer}/text"), literal(text));
            }
            return;
        }
        let mut named = serde_json::Map::new();
        if let Some(text) = text {
            named.insert("text".to_owned(), text.clone());
        }
        let kept = kept.into_iter().cloned().collect();
        named.insert("coding".to_owned(), Value::Array(kept));
        self.label.apply(&Value::Object(named), pointer, ctx, out);
    }
}

/// **condition-coding.** A coding of a Condition's code as **coding** reads it. Where the
/// concept's codings say none is known, a none-known coding is its code's IRI under `none-known`
/// and any other is refused at its code under `beside`. Where a none-known coding stands beside
/// one that names a condition, it is refused at its code under `named-beside`.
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
        let codings = member(ctx.record.resource, "code")
            .map_or(&[][..], |code| items(member(code, "coding")));
        let none_known = says_none_known(codings, &NO_CURRENT_PROBLEMS, ctx);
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
