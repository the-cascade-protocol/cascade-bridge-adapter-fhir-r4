//! The rules of an allergy: its code, which can name a substance or say there is none, and its
//! reactions.

use crate::fields::{listed, write_concept, Codes, Concept};
use crate::medication::{write_absence, write_date_on};
use crate::rules::said;
use crate::values::{is_absence, label, write_coding, CodingTo};
use cascade_convert::rules::{as_text, items, member};
use cascade_convert::term;
use cascade_convert::{literal, Ctx, Make, Object, Out, Params, Reads, Rule, Subject};
use serde_json::Value;

const SNOMED: &str = "http://snomed.info/sct";
/// SNOMED CT's situations that say a person has no known allergy. Each is a statement that there
/// is none, so none is read as an allergen. Every code is listed by itself: nothing is read as
/// none known by its words or by what stands over it.
///
/// - 716186003 and what SNOMED CT has under it (drug, food, environment, latex, animal, insect).
///   FHIR R4's value set of AllergyIntolerance.code takes "concept is-a 716186003 (No known
///   allergy)" among its "negation/exclusion codes to specify the absence of specific types of
///   allergies or intolerances" (<https://hl7.org/fhir/R4/valueset-allergyintolerance-code.html>).
///   US Core 6.1 names 716186003.
/// - 160244002, which SNOMED CT has made inactive: C-CDA's general guidance, "Specific codes are
///   still allowed" to assert no known content, "for example 160244002 No known allergies"
///   (<https://hl7.org/cda/us/ccda/3.0.0/generalguidance.html>).
const NONE_KNOWN: [&str; 8] = [
    "716186003",
    "409137002",
    "429625007",
    "428607008",
    "1003774007",
    "716220001",
    "428197003",
    "160244002",
];
/// SNOMED CT's "No current problems or disability". FHIR R4, Condition, "No Known Problems": "it
/// may be preferred to use a code for "no known problems" (e.g., SNOMED CT: 160245001 ...)"
/// (<https://hl7.org/fhir/R4/condition.html>); C-CDA's general guidance names it too.
pub(crate) const NO_CURRENT_PROBLEMS: [&str; 1] = ["160245001"];
/// SNOMED CT's "Patient not asked": US Core 6.1 AllergyIntolerance.code.
const NOT_ASKED: &str = "1631000175102";

/// What SNOMED CT calls each of those codes, English descriptions of the International Edition
/// 20260701 as the FHIR terminology server (tx.fhir.org/r4) returned them for a `$lookup` of each
/// code on 2026-12-29, and of the last four on 2026-12-31: its preferred term, its fully specified name and each other synonym, the
/// ones SNOMED CT has since made inactive too. A text that is only one of these says nothing
/// beyond the code.
const LABELS: [(&str, &[&str]); 10] = [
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
    (
        "716220001",
        &[
            "No known animal allergy",
            "No known animal allergy (situation)",
            "No past history of animal allergy",
        ],
    ),
    (
        "428197003",
        &[
            "No known insect allergy",
            "No known insect allergy (situation)",
        ],
    ),
    (
        "160244002",
        &[
            "No known allergies",
            "No known allergies (context-dependent category)",
            "NKA - No known allergies",
            "No known allergies (situation)",
        ],
    ),
    (
        "160245001",
        &[
            "No current problems or disability",
            "No current problems or disability (context-dependent category)",
            "No current problems or disability (situation)",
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
const ABSENT_REASON_NOT_CARRIED: &str =
    "https://ns.cascadeprotocol.org/adapter/fhir-r4/v1-draft#absentReasonNotCarried";
const ELEMENT_NOT_READ: &str =
    "https://ns.cascadeprotocol.org/adapter/fhir-r4/v1-draft#elementNotRead";
const SEVERITY_OUTSIDE: &str =
    "https://ns.cascadeprotocol.org/adapter/fhir-r4/v1-draft#allergyReactionSeverityOutsideItsValueSet";
/// FHIR's AllergyIntoleranceSeverity, bound to `AllergyIntolerance.reaction.severity` as required.
const SEVERITIES: [&str; 3] = ["mild", "moderate", "severe"];
/// The concepts of a reaction: each its member, the predicate of its words, of a code written as
/// an IRI and of a code of any other system.
const REACTION_CONCEPTS: [(&str, &str, &str, &str); 2] = [
    (
        "substance",
        "https://ns.cascadeprotocol.org/cascade#reactionSubstanceText",
        "https://ns.cascadeprotocol.org/cascade#reactionSubstanceCode",
        "https://ns.cascadeprotocol.org/cascade#reactionSubstanceCodeInOtherSystem",
    ),
    (
        "exposureRoute",
        "https://ns.cascadeprotocol.org/cascade#reactionExposureRouteText",
        "https://ns.cascadeprotocol.org/cascade#reactionExposureRouteCode",
        "https://ns.cascadeprotocol.org/cascade#reactionExposureRouteCodeInOtherSystem",
    ),
];
/// What starts the key of a reaction's node; the rest is the reaction's place in its record.
const REACTION_KEY: &str = "reaction:";
const XSD_BOOLEAN: &str = "http://www.w3.org/2001/XMLSchema#boolean";
/// HL7's extension that states a substance and whether there is a known risk of a reaction to
/// it, in the place of `AllergyIntolerance.code` (its inv-1).
const EXPOSURE_RISK: &str =
    "http://hl7.org/fhir/StructureDefinition/allergyintolerance-substanceExposureRisk";
const RISKS: &str = "http://terminology.hl7.org/CodeSystem/allerg-intol-substance-exp-risk";
const NO_KNOWN_RISK: &str = "no-known-reaction-risk";

/// The `valueCodeableConcept` of an extension's part of this name, with its place among the parts.
fn part<'v>(extension: &'v Value, name: &str) -> Option<(usize, &'v Value)> {
    items(member(extension, "extension"))
        .iter()
        .enumerate()
        .find(|(_, part)| member(part, "url").and_then(Value::as_str) == Some(name))
        .and_then(|(place, part)| Some((place, member(part, "valueCodeableConcept")?)))
}

fn is_exposure_risk(extension: &Value) -> bool {
    member(extension, "url").and_then(Value::as_str) == Some(EXPOSURE_RISK)
}

/// A concept's `text`, where it is more than white space and is none of what the codings set
/// aside show: a display, or SNOMED CT's own term for the code ([`LABELS`]).
pub(crate) fn own_text<'v>(concept: &'v Value, set_aside: &[&Value]) -> Option<&'v Value> {
    let mut shown: Vec<&str> = Vec::new();
    for coding in set_aside {
        shown.extend(member(coding, "display").and_then(Value::as_str));
        if let Some(code) = member(coding, "code").and_then(as_text) {
            shown.extend(labels(code.trim()));
        }
    }
    said(member(concept, "text")).filter(|text| {
        text.as_str().is_some_and(|text| {
            !shown
                .iter()
                .any(|shown| shown.trim().eq_ignore_ascii_case(text.trim()))
        })
    })
}

/// Whether a substance says what it is: that none is known, or an allergen's name or code. A
/// coding that says the person was not asked, or why a value is absent, gives neither, nor does
/// a text that only repeats it; a code gives one only with a system it can be written under.
fn names_substance(substance: &Value, ctx: &Ctx) -> bool {
    let codings = items(member(substance, "coding"));
    if codings
        .iter()
        .any(|coding| says(coding, &NONE_KNOWN) == Says::NoneKnown)
    {
        return true;
    }
    let (allergens, set_aside): (Vec<&Value>, Vec<&Value>) = codings.iter().partition(|coding| {
        says(coding, &NONE_KNOWN) == Says::Allergen && !says_absence(coding, ctx)
    });
    own_text(substance, &set_aside).is_some()
        || allergens.iter().any(|coding| {
            let system = member(coding, "system")
                .and_then(Value::as_str)
                .and_then(|system| ctx.codes.read(system));
            said(member(coding, "display")).is_some()
                || (system.is_some() && said(member(coding, "code")).is_some())
        })
}

/// The place of the extension an allergy is stated absent by: the first substanceExposureRisk
/// whose substance says what it is ([`names_substance`]) and whose risk, in its code system, is no-known-reaction-risk and
/// nothing else. None where the resource has a `code`, which the extension stands in place of.
fn absent_by_exposure(resource: &Value, ctx: &Ctx) -> Option<usize> {
    if member(resource, "code").is_some() {
        return None;
    }
    items(member(resource, "extension"))
        .iter()
        .position(|extension| {
            let risks =
                items(part(extension, "exposureRisk").and_then(|(_, risk)| member(risk, "coding")));
            let risks: Vec<Option<&str>> = risks
                .iter()
                .filter(|coding| member(coding, "system").and_then(Value::as_str) == Some(RISKS))
                .map(|coding| member(coding, "code").and_then(Value::as_str))
                .collect();
            is_exposure_risk(extension)
                && part(extension, "substance")
                    .is_some_and(|(_, substance)| names_substance(substance, ctx))
                && !risks.is_empty()
                && risks.iter().all(|risk| *risk == Some(NO_KNOWN_RISK))
        })
}

pub(crate) fn named(name: &str) -> Option<Make> {
    Some(match name {
        "allergy-code" => AllergyCode::make,
        "reactions" => Reactions::make,
        "exposure-risk" => ExposureRisk::make,
        _ => return None,
    })
}

/// What a coding of an allergy's code says.
#[derive(PartialEq)]
pub(crate) enum Says {
    /// A substance or a condition, or a code this rule does not read as anything else.
    Allergen,
    /// That the person has none known.
    NoneKnown,
    /// That the person was not asked.
    NotAsked,
}

/// What a coding says, where `none_known` are the codes that say none is known.
pub(crate) fn says(coding: &Value, none_known: &[&str]) -> Says {
    let snomed = member(coding, "system").and_then(Value::as_str) == Some(SNOMED);
    let code = member(coding, "code").and_then(as_text);
    match code.as_deref().map(str::trim) {
        Some(code) if snomed && none_known.contains(&code) => Says::NoneKnown,
        Some(NOT_ASKED) if snomed => Says::NotAsked,
        _ => Says::Allergen,
    }
}

/// Whether a coding names a thing by a code of its own: not one of `none_known`, and in a system
/// with an IRI form, so a code system the vocabulary knows. A local system's code is no such
/// one: it cannot be told from the source's own word for none known.
fn names_by_code(coding: &Value, none_known: &[&str], ctx: &Ctx) -> bool {
    let system = member(coding, "system")
        .and_then(Value::as_str)
        .and_then(|system| ctx.codes.read(system));
    let code = member(coding, "code").and_then(as_text);
    says(coding, none_known) == Says::Allergen
        && !says_absence(coding, ctx)
        && system
            .zip(code)
            .is_some_and(|(system, code)| ctx.codes.code_iri(&system, code.trim()).is_some())
}

/// Whether a concept's codings say none is known: one of them is a code of `none_known`, and none
/// beside it names a thing ([`names_by_code`]). A concept that holds both is the thing it names:
/// the adapter's choice, so that a code naming an allergy or a condition is never lost to one
/// that says there is none.
pub(crate) fn says_none_known(codings: &[Value], none_known: &[&str], ctx: &Ctx) -> bool {
    codings
        .iter()
        .any(|coding| says(coding, none_known) == Says::NoneKnown)
        && !codings
            .iter()
            .any(|coding| names_by_code(coding, none_known, ctx))
}

/// **allergy-code.** An allergy's code, read as the substance it names: its text, else the first
/// display, is the row's predicate, and each coding the row's `systems` list is its `code`.
///
/// - A coding that says none known is its code's IRI under `none-known`. Then no name is
///   written, and each coding of a substance is refused at its code, under `beside`.
/// - Where a coding beside it names a substance in a system with an IRI form
///   ([`says_none_known`]), the allergy is that substance's, and the none-known coding is refused
///   at its code under `named-beside`.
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
    name: String,
    code: String,
    other: String,
    no_code: String,
    none_known: String,
    not_asked: String,
    beside: String,
    named_beside: String,
    text_beside: String,
}

impl AllergyCode {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(AllergyCode::read(row)?))
    }

    fn read(row: &mut Params) -> Result<AllergyCode, String> {
        let mut need = |name: &str| {
            row.optional_iri(name)
                .ok_or_else(|| format!("the rule allergy-code needs `{name}`"))
        };
        let code = need("code")?;
        let none_known = need("none-known")?;
        let not_asked = need("not-asked")?;
        let beside = need("beside")?;
        let named_beside = need("named-beside")?;
        let text_beside = need("text-beside")?;
        let other = need("other")?;
        let no_code = need("no-code")?;
        Ok(AllergyCode {
            name: row.predicate()?,
            code,
            other,
            no_code,
            none_known,
            not_asked,
            beside,
            named_beside,
            text_beside,
        })
    }
}

impl Rule for AllergyCode {
    fn reads(&self) -> Reads<'_> {
        Reads::Members(&["text", "coding/display", "coding/system", "coding/code"])
    }

    fn apply<'t>(&'t self, concept: &Value, pointer: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        if !concept
            .as_object()
            .is_some_and(|members| !members.is_empty())
        {
            out.refuse(&self.no_code, pointer, literal(concept));
            return;
        }
        let stated = member(concept, "text")
            .filter(|text| text.as_str().is_none_or(|text| text.trim().is_empty()));
        if let Some(stated) = stated {
            out.refuse(&self.no_code, &format!("{pointer}/text"), literal(stated));
        }
        if let Some(coding) = member(concept, "coding").filter(|coding| !coding.is_array()) {
            out.refuse(&self.no_code, &format!("{pointer}/coding"), literal(coding));
        }
        let codings = items(member(concept, "coding"));
        let says: Vec<Says> = codings
            .iter()
            .map(|coding| says(coding, &NONE_KNOWN))
            .collect();
        let none_known = says_none_known(codings, &NONE_KNOWN, ctx);
        let set_aside: Vec<&Value> = codings
            .iter()
            .zip(&says)
            .filter(|(_, says)| **says != Says::Allergen)
            .map(|(coding, _)| coding)
            .collect();
        let text = own_text(concept, &set_aside);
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
            if let Some(text) = text.filter(|text| text.is_string()) {
                named.insert("text".to_owned(), text.clone());
            }
            named.insert("coding".to_owned(), Value::Array(kept));
            if let Some(name) = label(&Value::Object(named), ctx) {
                out.write(&self.name, name);
            }
        }
        for (place, (coding, says)) in codings.iter().zip(&says).enumerate() {
            let at = format!("{pointer}/coding/{place}");
            let code = member(coding, "code").and_then(as_text);
            match says {
                Says::NoneKnown if !none_known => {
                    let held = member(coding, "code").and_then(literal);
                    out.refuse(&self.named_beside, &format!("{at}/code"), held);
                }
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

/// **exposure-risk.** The substanceExposureRisk extension at no-known-reaction-risk, "No known
/// risk of allergy or intolerance reaction upon exposure to the specified substance": the
/// allergy to it is absent. Its substance is read as **allergy-code** reads a code, and the row's
/// `stated-absent` is true, unless the substance's own coding already says none is known.
///
/// FHIR allows one such extension, and none beside a `code`. Every other one, and one of any
/// other risk or whose substance gives no allergen name or code and does not say none is known,
/// is refused under `refused` at the extension, holding its risk.
struct ExposureRisk {
    substance: AllergyCode,
    stated_absent: String,
    refused: String,
}

impl ExposureRisk {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        let mut need = |name: &str| {
            row.optional_iri(name)
                .ok_or_else(|| format!("the rule exposure-risk needs `{name}`"))
        };
        let stated_absent = need("stated-absent")?;
        let refused = need("refused")?;
        Ok(Box::new(ExposureRisk {
            substance: AllergyCode::read(row)?,
            stated_absent,
            refused,
        }))
    }
}

impl Rule for ExposureRisk {
    fn reads(&self) -> Reads<'_> {
        Reads::Members(&[])
    }

    fn apply<'t>(&'t self, resource: &Value, pointer: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let extensions = items(member(resource, "extension"));
        let absent = absent_by_exposure(resource, ctx);
        for (place, extension) in extensions.iter().enumerate() {
            if !is_exposure_risk(extension) || Some(place) == absent {
                continue;
            }
            let risk = part(extension, "exposureRisk").map(|(_, risk)| risk);
            let held = risk
                .and_then(crate::first_code)
                .or_else(|| risk.and_then(|risk| member(risk, "text")))
                .and_then(literal)
                .or_else(|| Some(term::text(EXPOSURE_RISK)));
            out.refuse(&self.refused, &format!("{pointer}/extension/{place}"), held);
        }
        let Some(place) = absent else {
            return;
        };
        let mut said_by_code = false;
        if let Some((part, substance)) = part(&extensions[place], "substance") {
            let codings = items(member(substance, "coding"));
            said_by_code = says_none_known(codings, &NONE_KNOWN, ctx);
            let at = format!("{pointer}/extension/{place}/extension/{part}/valueCodeableConcept");
            self.substance.apply(substance, &at, ctx, out);
        }
        if !said_by_code {
            out.write(&self.stated_absent, term::typed("true", XSD_BOOLEAN));
        }
        // Only where this is the one extension: what is read is told by member names, so saying
        // it was read would hide every other.
        if extensions.len() == 1 {
            out.carried(&format!("{pointer}/extension"));
        }
    }
}

/// Whether a coding is in a system that says why a value is absent: its display says that and
/// not what the manifestation was.
pub(crate) fn says_absence(coding: &Value, ctx: &Ctx) -> bool {
    member(coding, "system")
        .and_then(as_text)
        .and_then(|system| ctx.codes.read(&system))
        .is_some_and(|system| is_absence(&system))
}

/// **reactions.** Every reaction is a node of the version, linked by `cascade:reaction` and
/// keyed by its place in the record (the converter names it by what it holds). Reactions that
/// hold the same in every value are one node, and the merge is not reported.
///
/// - What a manifestation, a note or a description is and gives nothing is refused.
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
/// - Its substance and its exposure route are each a concept: words and codes of the node.
/// - A data-absent-reason on its onset, where it has none, is why the node's `onsetDate` is
///   absent.
/// - A reaction that is no object or holds nothing is refused, and no node is written that would
///   hold nothing.
///
/// - A manifestation with no text (or one of white space) has its first coding that has a display
///   as its text, as an allergy's code does: the words are all the source gave. The display of a
///   coding that says why a value is absent is not read: it is refused with the coding.
/// - An allergy that says none is known, or is stated absent by its substanceExposureRisk, has
///   no reaction: R4's `reaction` is an "adverse reaction event linked to exposure to the
///   identified substance", and it identifies none that there is an allergy to. Its reactions
///   are not written, and are refused together at `reaction` under `beside`, holding nothing.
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
            "substance/text",
            "substance/coding/display",
            "substance/coding/system",
            "substance/coding/code",
            "exposureRoute/text",
            "exposureRoute/coding/display",
            "exposureRoute/coding/system",
            "exposureRoute/coding/code",
        ])
    }

    fn apply<'t>(&'t self, reactions: &Value, pointer: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let none_known = member(ctx.record.resource, "code")
            .map(|code| items(member(code, "coding")))
            .is_some_and(|codings| says_none_known(codings, &NONE_KNOWN, ctx));
        if none_known || absent_by_exposure(ctx.record.resource, ctx).is_some() {
            out.refuse(&self.beside, pointer, None);
            return;
        }
        let reactions = listed(reactions, pointer, ELEMENT_NOT_READ, out);
        for (place, reaction) in reactions.iter().enumerate() {
            let at = format!("{pointer}/{place}");
            if !reaction
                .as_object()
                .is_some_and(|members| !members.is_empty())
            {
                out.refuse(ELEMENT_NOT_READ, &at, literal(reaction));
                continue;
            }
            let node = format!("{REACTION_KEY}{at}");
            let on = || Subject::Node(node.clone());
            let mut wrote = false;
            if let Some(manifestations) = member(reaction, "manifestation") {
                let at = format!("{at}/manifestation");
                let manifestations = listed(manifestations, &at, ELEMENT_NOT_READ, out);
                for (nth, manifestation) in manifestations.iter().enumerate() {
                    let to = Concept {
                        text: Some(MANIFESTATION_TEXT),
                        text_alone: false,
                        codes: Some(Codes {
                            iri: MANIFESTATION_CODE,
                            other: MANIFESTATION_CODE_IN_OTHER_SYSTEM,
                            typed: false,
                        }),
                        skip_absence: false,
                        gap: ELEMENT_NOT_READ,
                    };
                    let at = format!("{at}/{nth}");
                    wrote |= write_concept(manifestation, &at, to, &on(), ctx, out);
                }
            }
            if let Some(severity) = member(reaction, "severity") {
                if severity
                    .as_str()
                    .is_some_and(|word| SEVERITIES.contains(&word))
                {
                    if let Some(written) = literal(severity) {
                        out.write_on(on(), REACTION_SEVERITY, written);
                        wrote = true;
                    }
                } else {
                    let at = format!("{at}/severity");
                    out.refuse(SEVERITY_OUTSIDE, &at, literal(severity));
                }
            }
            let onset = member(reaction, "onset");
            if let Some(onset) = onset {
                wrote |= write_date_on(&node, ONSET_DATE, onset, &format!("{at}/onset"), out);
            }
            if let Some(element) = member(reaction, "_onset") {
                let at = format!("{at}/_onset");
                if element
                    .as_object()
                    .is_some_and(|members| !members.is_empty())
                {
                    let stated = onset.is_some();
                    wrote |= write_absence(&node, ONSET_DATE, element, stated, &at, ctx, out);
                } else {
                    out.refuse(ELEMENT_NOT_READ, &at, literal(element));
                }
            }
            for (name, text, iri, other) in REACTION_CONCEPTS {
                let Some(concept) = member(reaction, name) else {
                    continue;
                };
                let to = Concept {
                    text: Some(text),
                    text_alone: false,
                    codes: Some(Codes {
                        iri,
                        other,
                        typed: false,
                    }),
                    skip_absence: false,
                    gap: ELEMENT_NOT_READ,
                };
                let at = format!("{at}/{name}");
                wrote |= write_concept(concept, &at, to, &on(), ctx, out);
            }
            if let Some(description) = member(reaction, "description") {
                match said(Some(description)).and_then(literal) {
                    Some(written) => {
                        out.write_on(on(), REACTION_DESCRIPTION, written);
                        wrote = true;
                    }
                    None => {
                        let at = format!("{at}/description");
                        out.refuse(ELEMENT_NOT_READ, &at, literal(description));
                    }
                }
            }
            if let Some(notes) = member(reaction, "note") {
                let at = format!("{at}/note");
                let notes = listed(notes, &at, ELEMENT_NOT_READ, out);
                for (nth, note) in notes.iter().enumerate() {
                    let Some(held) = member(note, "text") else {
                        out.refuse(ELEMENT_NOT_READ, &format!("{at}/{nth}"), literal(note));
                        continue;
                    };
                    match said(Some(held)).and_then(as_text) {
                        Some(text) => {
                            out.write_on(on(), ADDED_NOTE_TEXT, term::text(text));
                            wrote = true;
                        }
                        None => {
                            let at = format!("{at}/{nth}/text");
                            out.refuse(ELEMENT_NOT_READ, &at, literal(held));
                        }
                    }
                }
            }
            if wrote {
                out.write_on(Subject::Version, REACTION, Object::Node(node.clone()));
            }
        }
    }
}
