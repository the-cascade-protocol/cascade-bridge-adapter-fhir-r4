//! The rule for an allergy's code, which can name a substance or say there is none.

use crate::values::{IriInSystems, Label};
use cascade_convert::rules::{as_text, items, member};
use cascade_convert::term;
use cascade_convert::{literal, Ctx, Make, Out, Params, Reads, Rule};
use serde_json::Value;

const SNOMED: &str = "http://snomed.info/sct";
/// SNOMED CT's four situations that say a person has no known allergy: of any kind, to a drug,
/// to a food and to the environment. US Core 6.1 AllergyIntolerance.code names the first.
const NONE_KNOWN: [&str; 4] = ["716186003", "409137002", "429625007", "428607008"];
/// SNOMED CT's "Patient not asked": US Core 6.1 AllergyIntolerance.code.
const NOT_ASKED: &str = "1631000175102";

pub(crate) fn named(name: &str) -> Option<Make> {
    Some(match name {
        "allergy-code" => AllergyCode::make,
        _ => return None,
    })
}

/// What a coding of an allergy's code says.
#[derive(PartialEq)]
enum Says {
    /// A substance, or a code this rule does not read as anything else.
    Allergen,
    /// That the person has none known.
    NoneKnown,
    /// That the person was not asked.
    NotAsked,
}

fn says(coding: &Value) -> Says {
    let snomed = member(coding, "system").and_then(Value::as_str) == Some(SNOMED);
    let code = member(coding, "code").and_then(as_text);
    match code.as_deref().map(str::trim) {
        Some(code) if snomed && NONE_KNOWN.contains(&code) => Says::NoneKnown,
        Some(NOT_ASKED) if snomed => Says::NotAsked,
        _ => Says::Allergen,
    }
}

/// **allergy-code.** An allergy's code, read as the substance it names: its text, else the first
/// display, is the row's predicate, and each coding the row's `systems` list is its `code`.
///
/// - A coding that says none known is its code's IRI under `none-known`. Then no name is
///   written, and each coding that names a substance is refused at its code, under `beside`.
/// - A coding that says the person was not asked is refused at its code under `not-asked`, and no
///   name is written: it states neither an allergen nor that none is known.
/// - `outside` and `no-code` are those of the coding of a substance, as `iri-in-systems` says.
struct AllergyCode {
    name: Label,
    code: IriInSystems,
    none_known: String,
    not_asked: String,
    beside: String,
}

impl AllergyCode {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        let mut need = |name: &str| {
            row.optional_iri(name)
                .ok_or_else(|| format!("the rule allergy-code needs `{name}`"))
        };
        let code = need("code")?;
        let none_known = need("none-known")?;
        let not_asked = need("not-asked")?;
        let beside = need("beside")?;
        let systems = need("systems")?;
        let outside = need("outside")?;
        let no_code = need("no-code")?;
        Ok(Box::new(AllergyCode {
            name: Label {
                predicate: row.predicate()?,
            },
            code: IriInSystems {
                predicate: code,
                systems: systems.split_whitespace().map(str::to_owned).collect(),
                outside: Some(outside),
                no_code: Some(no_code),
            },
            none_known,
            not_asked,
            beside,
        }))
    }
}

impl Rule for AllergyCode {
    fn reads(&self) -> Reads<'_> {
        Reads::Members(&["text", "coding/display", "coding/system", "coding/code"])
    }

    fn apply<'t>(&'t self, concept: &Value, pointer: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let codings = items(member(concept, "coding"));
        let says: Vec<Says> = codings.iter().map(says).collect();
        let none_known = says.contains(&Says::NoneKnown);
        if !none_known && !says.contains(&Says::NotAsked) {
            self.name.apply(concept, pointer, ctx, out);
        }
        for (place, (coding, says)) in codings.iter().zip(&says).enumerate() {
            let at = format!("{pointer}/coding/{place}");
            let code = member(coding, "code").and_then(as_text);
            match says {
                Says::NoneKnown => {
                    let iri = code.and_then(|code| ctx.codes.code_iri(SNOMED, code.trim()));
                    if let Some(iri) = iri {
                        out.write(&self.none_known, term::iri(iri));
                    }
                }
                Says::NotAsked => {
                    let held = member(coding, "code").and_then(literal);
                    out.refuse(&self.not_asked, &format!("{at}/code"), held);
                }
                Says::Allergen if none_known => {
                    for name in ["code", "system"] {
                        if let Some(held) = member(coding, name) {
                            out.refuse(&self.beside, &format!("{at}/{name}"), literal(held));
                            break;
                        }
                    }
                }
                Says::Allergen => self.code.apply(coding, &at, ctx, out),
            }
        }
    }
}
