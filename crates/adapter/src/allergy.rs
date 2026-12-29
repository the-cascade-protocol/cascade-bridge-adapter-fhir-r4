//! The rules of an allergy: its code, which can name a substance or say there is none, and its
//! reactions.

use crate::medication::write_date_on;
use crate::rules::said;
use crate::values::{is_absence, write_coding, CodingTo, Label};
use cascade_convert::rules::{as_text, items, member};
use cascade_convert::term;
use cascade_convert::{literal, Ctx, Make, Object, Out, Params, Reads, Rule, Subject};
use serde_json::Value;

const SNOMED: &str = "http://snomed.info/sct";
/// SNOMED CT's situations that say a person has no known allergy: of any kind, to a drug, to a
/// food and to the environment, and cascade-vocabulary#827's "no known latex allergy". US Core 6.1
/// AllergyIntolerance.code names the first.
const NONE_KNOWN: [&str; 5] = [
    "716186003",
    "409137002",
    "429625007",
    "428607008",
    "1003774007",
];
/// SNOMED CT's "Patient not asked": US Core 6.1 AllergyIntolerance.code.
const NOT_ASKED: &str = "1631000175102";

/// What SNOMED CT calls each of those codes, English descriptions of the International Edition
/// 20260701 as the FHIR terminology server (tx.fhir.org/r4) returned them for a `$lookup` of each
/// code on 2026-12-29: its preferred term, its fully specified name and each other synonym, the
/// ones SNOMED CT has since made inactive too. A text that is only one of these says nothing
/// beyond the code.
const LABELS: [(&str, &[&str]); 6] = [
    (
        "716186003",
        &[
            "No known allergy",
            "No known allergy (situation)",
            "NKA - No known allergy",
            "NKA - no known allergy",
        ],
    ),
    (
        "409137002",
        &[
            "No known drug allergy",
            "No known drug allergy (situation)",
            "No known drug allergies",
            "No known drug allergies (context-dependent category)",
            "No known drug allergies (situation)",
            "No known history of drug allergy",
            "No known history of drug allergy (situation)",
            "No known medicine allergy",
            "NKDA - No known drug allergies",
            "NKDA - No known drug allergy",
        ],
    ),
    (
        "429625007",
        &["No known food allergy", "No known food allergy (situation)"],
    ),
    (
        "428607008",
        &[
            "No known environmental allergy",
            "No known environmental allergy (situation)",
        ],
    ),
    (
        "1003774007",
        &[
            "No known Hevea brasiliensis latex allergy",
            "No known Hevea brasiliensis latex allergy (situation)",
        ],
    ),
    (
        NOT_ASKED,
        &[
            "Patient not asked",
            "Patient not asked (contextual qualifier)",
            "Patient not asked (contextual qualifier) (qualifier value)",
        ],
    ),
];

/// The terms SNOMED CT gives a code of [`LABELS`].
fn labels(code: &str) -> &'static [&'static str] {
    LABELS
        .iter()
        .find(|(known, _)| *known == code)
        .map_or(&[], |(_, labels)| labels)
}

const REACTION: &str = "https://ns.cascadeprotocol.org/cascade#reaction";
const MANIFESTATION_TEXT: &str = "https://ns.cascadeprotocol.org/cascade#reactionManifestationText";
const MANIFESTATION_CODE: &str = "https://ns.cascadeprotocol.org/cascade#reactionManifestationCode";
const MANIFESTATION_CODE_IN_OTHER_SYSTEM: &str =
    "https://ns.cascadeprotocol.org/cascade#reactionManifestationCodeInOtherSystem";
const REACTION_SEVERITY: &str = "https://ns.cascadeprotocol.org/cascade#reactionSeverity";
const REACTION_DESCRIPTION: &str = "https://ns.cascadeprotocol.org/cascade#reactionDescription";
const ONSET_DATE: &str = "https://ns.cascadeprotocol.org/cascade#onsetDate";
const ADDED_NOTE_TEXT: &str = "https://ns.cascadeprotocol.org/cascade#addedNoteText";
const CODING_NOT_CARRIED: &str =
    "https://ns.cascadeprotocol.org/adapter/fhir-r4/v1-draft#codingNotCarried";
const ABSENT_REASON_NOT_CARRIED: &str =
    "https://ns.cascadeprotocol.org/adapter/fhir-r4/v1-draft#absentReasonNotCarried";
const SEVERITY_OUTSIDE: &str =
    "https://ns.cascadeprotocol.org/adapter/fhir-r4/v1-draft#allergyReactionSeverityOutsideItsValueSet";
/// FHIR's AllergyIntoleranceSeverity, bound to `AllergyIntolerance.reaction.severity` as required.
const SEVERITIES: [&str; 3] = ["mild", "moderate", "severe"];
/// What starts the key of a reaction's node; the rest is the reaction's place in its record.
const REACTION_KEY: &str = "reaction:";

pub(crate) fn named(name: &str) -> Option<Make> {
    Some(match name {
        "allergy-code" => AllergyCode::make,
        "reactions" => Reactions::make,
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
/// - A text that names something other than the none-known coding itself is refused at its `text`
///   under `text-beside`: none known has no allergen name to hold it. What a coding says is named
///   by its display and by SNOMED CT's own terms for its code ([`LABELS`]).
/// - A coding that says the person was not asked is refused at its code under `not-asked` and set
///   aside: it states neither an allergen nor that none is known. The text and every other coding
///   are read as if it were absent, except a text that only repeats its display.
/// - A coding of a substance is its IRI under `code` where its system has an IRI form, else a
///   literal typed by its system under `other`. One with no system, or a system that is no
///   absolute URI, or no code, is refused under `no-code`: at its code, or at its system where
///   it is the code that is missing.
struct AllergyCode {
    name: Label,
    code: String,
    other: String,
    no_code: String,
    none_known: String,
    not_asked: String,
    beside: String,
    text_beside: String,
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
        let text_beside = need("text-beside")?;
        let other = need("other")?;
        let no_code = need("no-code")?;
        Ok(Box::new(AllergyCode {
            name: Label {
                predicate: row.predicate()?,
            },
            code,
            other,
            no_code,
            none_known,
            not_asked,
            beside,
            text_beside,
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
        let mut set_aside: Vec<&str> = Vec::new();
        for (coding, _) in codings
            .iter()
            .zip(&says)
            .filter(|(_, says)| **says != Says::Allergen)
        {
            set_aside.extend(member(coding, "display").and_then(Value::as_str));
            if let Some(code) = member(coding, "code").and_then(as_text) {
                set_aside.extend(labels(code.trim()));
            }
        }
        let set_aside: Vec<&str> = set_aside.into_iter().map(str::trim).collect();
        let text = member(concept, "text").filter(|text| {
            text.as_str().is_some_and(|text| {
                let text = text.trim();
                !text.is_empty()
                    && !set_aside
                        .iter()
                        .any(|shown| shown.eq_ignore_ascii_case(text))
            })
        });
        if none_known {
            if let Some(text) = text {
                out.refuse(&self.text_beside, &format!("{pointer}/text"), literal(text));
            }
        } else {
            let kept: Vec<Value> = codings
                .iter()
                .zip(&says)
                .filter(|(_, says)| **says == Says::Allergen)
                .map(|(coding, _)| (*coding).clone())
                .collect();
            let mut named = serde_json::Map::new();
            if let Some(text) = text {
                named.insert("text".to_owned(), text.clone());
            }
            named.insert("coding".to_owned(), Value::Array(kept));
            self.name.apply(&Value::Object(named), pointer, ctx, out);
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
                Says::Allergen => {
                    write_coding(
                        coding,
                        &at,
                        &CodingTo {
                            iri: &self.code,
                            other: &self.other,
                            only: None,
                            gap: &self.no_code,
                            absent: Some(ABSENT_REASON_NOT_CARRIED),
                        },
                        &|| Subject::Version,
                        ctx,
                        out,
                    );
                }
            }
        }
    }
}

/// Whether a coding is in a system that says why a value is absent: its display says that and
/// not what the manifestation was.
fn says_absence(coding: &Value, ctx: &Ctx) -> bool {
    member(coding, "system")
        .and_then(as_text)
        .and_then(|system| ctx.codes.read(&system))
        .is_some_and(|system| is_absence(&system))
}

/// **reactions.** Every reaction is a node of the version, linked by `cascade:reaction` and
/// keyed by its place in the record (the converter names it by what it holds). Reactions that
/// hold the same in every value are one node, and the merge is not reported.
///
/// - Each manifestation's text, where it is more than white space, is the node's
///   `reactionManifestationText`; each coding of a manifestation is a `reactionManifestationCode`
///   IRI where its system has an IRI form, else a `reactionManifestationCodeInOtherSystem`
///   literal typed by its system. A coding with no system, no code or a system that is no
///   absolute URI is refused at its code, else at its system.
/// - Its severity, one of mild, moderate and severe (FHIR binds it as required), is the node's
///   `reactionSeverity`; any other word is refused at the severity, holding it.
/// - Its onset, typed by how precisely it was written, is the node's `onsetDate`; a value that is
///   no date is refused at the onset.
/// - Its description, where it is more than white space, is the node's `reactionDescription`.
/// - Each of its notes' text, where it is more than white space, is the node's `addedNoteText`.
///
/// - A manifestation with no text (or one of white space) has its first coding that has a display
///   as its text, as an allergy's code does: the words are all the source gave. The display of a
///   coding that says why a value is absent is not read: it is refused with the coding.
/// - An allergy that says none is known has no reaction (cascade-vocabulary M26): its reactions
///   are not written, and are refused together at `reaction` under `beside`, holding nothing.
///
/// Its substance and exposure route are not read.
struct Reactions {
    beside: String,
}

impl Reactions {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        let beside = row
            .optional_iri("beside")
            .ok_or_else(|| "the rule reactions needs `beside`".to_owned())?;
        Ok(Box::new(Reactions { beside }))
    }
}

impl Rule for Reactions {
    fn reads(&self) -> Reads<'_> {
        Reads::Members(&[
            "manifestation/text",
            "manifestation/coding/display",
            "manifestation/coding/system",
            "manifestation/coding/code",
            "severity",
            "onset",
            "description",
            "note/text",
        ])
    }

    fn apply<'t>(&'t self, reactions: &Value, pointer: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let none_known = member(ctx.record.resource, "code")
            .map(|code| items(member(code, "coding")))
            .is_some_and(|codings| codings.iter().any(|coding| says(coding) == Says::NoneKnown));
        if none_known {
            out.refuse(&self.beside, pointer, None);
            return;
        }
        for (place, reaction) in items(Some(reactions)).iter().enumerate() {
            let at = format!("{pointer}/{place}");
            let node = format!("{REACTION_KEY}{at}");
            let on = || Subject::Node(node.clone());
            out.write_on(Subject::Version, REACTION, Object::Node(node.clone()));
            for (nth, manifestation) in items(member(reaction, "manifestation")).iter().enumerate()
            {
                let described = || {
                    items(member(manifestation, "coding"))
                        .iter()
                        .filter(|coding| !says_absence(coding, ctx))
                        .find_map(|coding| said(member(coding, "display")))
                };
                let text = said(member(manifestation, "text")).or_else(described);
                if let Some(text) = text.and_then(literal) {
                    out.write_on(on(), MANIFESTATION_TEXT, text);
                }
                for (code, coding) in items(member(manifestation, "coding")).iter().enumerate() {
                    write_coding(
                        coding,
                        &format!("{at}/manifestation/{nth}/coding/{code}"),
                        &CodingTo {
                            iri: MANIFESTATION_CODE,
                            other: MANIFESTATION_CODE_IN_OTHER_SYSTEM,
                            only: None,
                            gap: CODING_NOT_CARRIED,
                            absent: Some(ABSENT_REASON_NOT_CARRIED),
                        },
                        &on,
                        ctx,
                        out,
                    );
                }
            }
            if let Some(severity) = member(reaction, "severity") {
                if severity
                    .as_str()
                    .is_some_and(|word| SEVERITIES.contains(&word))
                {
                    if let Some(written) = literal(severity) {
                        out.write_on(on(), REACTION_SEVERITY, written);
                    }
                } else if let Some(held) = literal(severity) {
                    out.refuse(SEVERITY_OUTSIDE, &format!("{at}/severity"), Some(held));
                }
            }
            if let Some(onset) = member(reaction, "onset") {
                write_date_on(&node, ONSET_DATE, onset, &format!("{at}/onset"), out);
            }
            if let Some(description) = said(member(reaction, "description")).and_then(literal) {
                out.write_on(on(), REACTION_DESCRIPTION, description);
            }
            for note in items(member(reaction, "note")) {
                if let Some(text) = said(member(note, "text")).and_then(as_text) {
                    out.write_on(on(), ADDED_NOTE_TEXT, term::text(text));
                }
            }
        }
    }
}
