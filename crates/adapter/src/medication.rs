//! The rules of a medication: a request, a statement of use, a dispense, and the Medication one
//! of them names by reference.

use crate::values::read_date;
use crate::{contained, quantity, reference, text, top_of, COMPARATORS, SNOMED, UCUM, XSD_DECIMAL};
use cascade_convert::rules::{as_text, items, member, ndc_digits, read_decimal, read_whole_number};
use cascade_convert::term::{self, Term};
use cascade_convert::{
    literal, Ctx, Finding, Held, Index, Make, Merged, Object, Out, Params, Reads, Rule, Subject,
};
use regex::Regex;
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::sync::LazyLock;

const CASCADE: &str = "https://ns.cascadeprotocol.org/cascade#";
const RXNORM: &str = "http://www.nlm.nih.gov/research/umls/rxnorm";
const NDC: &str = "http://hl7.org/fhir/sid/ndc";
const COURSE: &str = "http://terminology.hl7.org/CodeSystem/medicationrequest-course-of-therapy";
const INTENTS: [&str; 8] = [
    "proposal",
    "plan",
    "order",
    "original-order",
    "reflex-order",
    "filler-order",
    "instance-order",
    "option",
];
/// What starts the key of a dosage's node; the rest is the dosage's place in its record.
const DOSAGE_KEY: &str = "dosage:";
const TIME_UNITS: [&str; 7] = ["s", "min", "h", "d", "wk", "mo", "a"];
/// FHIR's EventTiming: the codes of `Timing.repeat.when`.
const EVENT_TIMING: [&str; 26] = [
    "MORN",
    "MORN.early",
    "MORN.late",
    "NOON",
    "AFT",
    "AFT.early",
    "AFT.late",
    "EVE",
    "EVE.early",
    "EVE.late",
    "NIGHT",
    "PHS",
    "HS",
    "WAKE",
    "C",
    "CM",
    "CD",
    "CV",
    "AC",
    "ACM",
    "ACD",
    "ACV",
    "PC",
    "PCM",
    "PCD",
    "PCV",
];
const DAYS_OF_WEEK: [&str; 7] = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
const DOSE_RATE_TYPE: &str = "http://terminology.hl7.org/CodeSystem/dose-rate-type";
const XSD_INTEGER: &str = "http://www.w3.org/2001/XMLSchema#integer";
const XSD_BOOLEAN: &str = "http://www.w3.org/2001/XMLSchema#boolean";
const XSD_TIME: &str = "http://www.w3.org/2001/XMLSchema#time";

/// FHIR's `time`: hours, minutes and seconds, a fraction, and no zone.
static TIME: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"^([01][0-9]|2[0-3]):[0-5][0-9]:([0-5][0-9]|60)(\.[0-9]+)?$")
        .expect("a regular expression")
});

const PRESCRIBED_OR_REPORTED: &str = "https://ns.cascadeprotocol.org/cascade#prescribedOrReported";
const DRUG_NAME: &str = "https://ns.cascadeprotocol.org/cascade#drugName";
const RXNORM_CODE: &str = "https://ns.cascadeprotocol.org/cascade#rxNormCode";
const NDC_CODE: &str = "https://ns.cascadeprotocol.org/cascade#ndcCode";
const CODE_IN_OTHER_SYSTEM: &str =
    "https://ns.cascadeprotocol.org/cascade#medicationCodeInOtherSystem";
const USER_SELECTED_CODE: &str = "https://ns.cascadeprotocol.org/cascade#userSelectedCode";
const INTENT: &str = "https://ns.cascadeprotocol.org/cascade#medicationRequestIntent";
const COURSE_OF_THERAPY: &str = "https://ns.cascadeprotocol.org/cascade#courseOfTherapyType";
const STRUCTURED_DOSAGE: &str = "https://ns.cascadeprotocol.org/cascade#structuredDosage";
const DOSAGE_TEXT: &str = "https://ns.cascadeprotocol.org/cascade#dosageInstructionText";
const OWN_TEXT: &str = "https://ns.cascadeprotocol.org/cascade#dosageText";
const SEQUENCE: &str = "https://ns.cascadeprotocol.org/cascade#dosageSequence";
const AS_NEEDED: &str = "https://ns.cascadeprotocol.org/cascade#dosageAsNeeded";
const AS_NEEDED_REASON_CODE: &str =
    "https://ns.cascadeprotocol.org/cascade#dosageAsNeededReasonCode";
const AS_NEEDED_REASON_CODE_IN_OTHER_SYSTEM: &str =
    "https://ns.cascadeprotocol.org/cascade#dosageAsNeededReasonCodeInOtherSystem";
const AS_NEEDED_REASON_TEXT: &str =
    "https://ns.cascadeprotocol.org/cascade#dosageAsNeededReasonText";
const TIMING_CODE: &str = "https://ns.cascadeprotocol.org/cascade#dosageTimingCode";
const TIMING_CODE_IN_OTHER_SYSTEM: &str =
    "https://ns.cascadeprotocol.org/cascade#dosageTimingCodeInOtherSystem";
const REPEAT_FREQUENCY_MAX: &str =
    "https://ns.cascadeprotocol.org/cascade#dosageRepeatFrequencyMax";
const REPEAT_PERIOD_MAX: &str = "https://ns.cascadeprotocol.org/cascade#dosageRepeatPeriodMax";
const WHEN: &str = "https://ns.cascadeprotocol.org/cascade#dosageWhen";
const TIME_OF_DAY: &str = "https://ns.cascadeprotocol.org/cascade#dosageTimeOfDay";
const DAY_OF_WEEK: &str = "https://ns.cascadeprotocol.org/cascade#dosageDayOfWeek";
const COUNT: &str = "https://ns.cascadeprotocol.org/cascade#dosageCount";
const DURATION: &str = "https://ns.cascadeprotocol.org/cascade#dosageDuration";
const DURATION_UNIT: &str = "https://ns.cascadeprotocol.org/cascade#dosageDurationUnit";
const DOSE_RANGE_LOW: &str = "https://ns.cascadeprotocol.org/cascade#dosageDoseRangeLow";
const DOSE_RANGE_HIGH: &str = "https://ns.cascadeprotocol.org/cascade#dosageDoseRangeHigh";
const RATE_QUANTITY: &str = "https://ns.cascadeprotocol.org/cascade#dosageRateQuantity";
const RATE_RATIO_NUMERATOR: &str =
    "https://ns.cascadeprotocol.org/cascade#dosageRateRatioNumerator";
const RATE_RATIO_DENOMINATOR: &str =
    "https://ns.cascadeprotocol.org/cascade#dosageRateRatioDenominator";
const MAX_PERIOD_NUMERATOR: &str =
    "https://ns.cascadeprotocol.org/cascade#dosageMaxDosePerPeriodNumerator";
const MAX_PERIOD_DENOMINATOR: &str =
    "https://ns.cascadeprotocol.org/cascade#dosageMaxDosePerPeriodDenominator";
const MAX_ADMINISTRATION: &str =
    "https://ns.cascadeprotocol.org/cascade#dosageMaxDosePerAdministration";
const REPEAT_FREQUENCY: &str = "https://ns.cascadeprotocol.org/cascade#dosageRepeatFrequency";
const REPEAT_PERIOD: &str = "https://ns.cascadeprotocol.org/cascade#dosageRepeatPeriod";
const REPEAT_PERIOD_UNIT: &str = "https://ns.cascadeprotocol.org/cascade#dosageRepeatPeriodUnit";
const ROUTE_CODE: &str = "https://ns.cascadeprotocol.org/cascade#dosageRouteCode";
const ROUTE_CODE_IN_OTHER_SYSTEM: &str =
    "https://ns.cascadeprotocol.org/cascade#dosageRouteCodeInOtherSystem";
const BOUNDS_START: &str = "https://ns.cascadeprotocol.org/cascade#dosageBoundsPeriodStart";
const BOUNDS_END: &str = "https://ns.cascadeprotocol.org/cascade#dosageBoundsPeriodEnd";
const DOSE_QUANTITY: &str = "https://ns.cascadeprotocol.org/cascade#dosageDoseQuantity";
const EXPECTED_SUPPLY_DURATION: &str =
    "https://ns.cascadeprotocol.org/cascade#expectedSupplyDuration";
const PADDED_DATE_TIME: &str = "https://ns.cascadeprotocol.org/cascade#paddedDateTime";
const PADDED_DATE_TIME_PROPERTY: &str =
    "https://ns.cascadeprotocol.org/cascade#paddedDateTimeProperty";
const TIME_AS_WRITTEN: &str = "https://ns.cascadeprotocol.org/cascade#timeAsWritten";
const REFERENCE_UNRESOLVED: &str =
    "https://ns.cascadeprotocol.org/adapter/fhir-r4/v1-draft#medicationReferenceUnresolved";
const INTENT_NOT_MAPPED: &str =
    "https://ns.cascadeprotocol.org/adapter/fhir-r4/v1-draft#medicationRequestIntentNotMapped";
const CODING_NOT_CARRIED: &str =
    "https://ns.cascadeprotocol.org/adapter/fhir-r4/v1-draft#codingNotCarried";
const NDC_NOT_NORMALISED: &str =
    "https://ns.cascadeprotocol.org/adapter/fhir-r4/v1-draft#ndcNotNormalised";
const USER_SELECTED_NOT_CARRIED: &str =
    "https://ns.cascadeprotocol.org/adapter/fhir-r4/v1-draft#userSelectedNotCarried";
const RESOURCE_TYPE_NOT_MAPPED: &str =
    "https://ns.cascadeprotocol.org/adapter/fhir-r4/v1-draft#resourceTypeNotMapped";
const COURSE_NOT_MAPPED: &str =
    "https://ns.cascadeprotocol.org/adapter/fhir-r4/v1-draft#courseOfTherapyTypeNotMapped";
const DOSAGES_IDENTICAL: &str =
    "https://ns.cascadeprotocol.org/adapter/fhir-r4/v1-draft#dosagesIdentical";
const DOSE_AND_RATE_NOT_CARRIED: &str =
    "https://ns.cascadeprotocol.org/adapter/fhir-r4/v1-draft#doseAndRateNotCarried";
const VALUE_NOT_CARRIED: &str =
    "https://ns.cascadeprotocol.org/adapter/fhir-r4/v1-draft#dosageRepeatValueNotCarried";
const AS_NEEDED_BESIDE_REASON: &str =
    "https://ns.cascadeprotocol.org/adapter/fhir-r4/v1-draft#dosageAsNeededBooleanBesideReason";
const NUMBER_NOT_CARRIED: &str =
    "https://ns.cascadeprotocol.org/adapter/fhir-r4/v1-draft#medicationNumberNotCarried";
const PERIOD_UNIT_NOT_CARRIED: &str =
    "https://ns.cascadeprotocol.org/adapter/fhir-r4/v1-draft#dosageRepeatPeriodUnitNotCarried";
const DATE_NOT_CARRIED: &str =
    "https://ns.cascadeprotocol.org/adapter/fhir-r4/v1-draft#dateNotCarried";
const DOSE_QUANTITY_NOT_CARRIED: &str =
    "https://ns.cascadeprotocol.org/adapter/fhir-r4/v1-draft#doseQuantityNotCarried";
const DOSE_UNIT_OUTSIDE_UCUM: &str =
    "https://ns.cascadeprotocol.org/adapter/fhir-r4/v1-draft#doseUnitCodeOutsideUcum";
const SUPPLY_DURATION_NOT_CARRIED: &str =
    "https://ns.cascadeprotocol.org/adapter/fhir-r4/v1-draft#expectedSupplyDurationNotCarried";
const SUPPLY_DURATION_BOUND: &str =
    "https://ns.cascadeprotocol.org/adapter/fhir-r4/v1-draft#expectedSupplyDurationBound";

/// What the converter merging two dosages of one record is reported as: the dosage merged away
/// is at its place in the record, and holds nothing of its own to say.
pub(crate) fn merged_dosages(merge: &Merged) -> Option<Finding> {
    if merge.link != STRUCTURED_DOSAGE {
        return None;
    }
    Some(Finding {
        gap: DOSAGES_IDENTICAL.to_owned(),
        record: merge.record.clone(),
        at: merge.merged.strip_prefix(DOSAGE_KEY)?.to_owned(),
        value: None,
    })
}

pub(crate) fn named(name: &str) -> Option<Make> {
    Some(match name {
        "medication" => Medication::make,
        "medication-held" => MedicationHeld::make,
        "course-of-therapy" => CourseOfTherapy::make,
        "dosages" => Dosages::make,
        "expected-supply-duration" => ExpectedSupplyDuration::make,
        "dispensed-quantity" => DispensedQuantity::make,
        _ => return None,
    })
}

/// Which Medication a reference names, worked out once for the whole document: each top-level
/// Medication under each key a reference could name it by (`Medication/<id>` and its entry's
/// `fullUrl`), and every reference to a Medication the document makes.
#[derive(Default)]
pub(crate) struct Medications {
    /// The selectors of the Medications held under a key.
    held: HashMap<String, Vec<String>>,
    /// References from anywhere in the document to a key of the document.
    named: HashSet<String>,
    /// References by `#` and an id, each with the selector of the top resource it stands in.
    named_within: HashSet<(String, String)>,
}

const REFERRERS: [&str; 3] = [
    "MedicationRequest",
    "MedicationStatement",
    "MedicationDispense",
];

impl Medications {
    /// Reads one top resource, at its selector, and what it contains.
    pub(crate) fn read(&mut self, selector: &str, envelope: &Value, resource: &Value) {
        if text(resource, "resourceType") == Some("Medication") {
            let keys = [
                text(resource, "id").map(|id| format!("Medication/{id}")),
                text(envelope, "fullUrl").map(str::to_owned),
            ];
            for key in keys.into_iter().flatten() {
                self.held.entry(key).or_default().push(selector.to_owned());
            }
        }
        let inside = contained(resource);
        for referrer in std::iter::once(resource).chain(inside.iter().map(|(_, held)| *held)) {
            if !text(referrer, "resourceType").is_some_and(|kind| REFERRERS.contains(&kind)) {
                continue;
            }
            let Some(written) = reference(referrer) else {
                continue;
            };
            let target = reference::unversioned(written).to_owned();
            if target.starts_with('#') {
                self.named_within.insert((selector.to_owned(), target));
            } else {
                self.named.insert(target);
            }
        }
    }

    /// The one Medication held under a key of the document.
    fn one<'a, 'd>(&self, key: &str, index: &'a Index<'d>) -> Option<&'a Held<'d>> {
        match self.held.get(key).map(Vec::as_slice) {
            Some([selector]) => index.at(selector),
            _ => None,
        }
    }
}

fn reference(resource: &Value) -> Option<&str> {
    member(resource, "medicationReference")
        .and_then(|reference| member(reference, "reference"))
        .and_then(Value::as_str)
}

/// The Medications a top resource contains that have this id.
fn contained_of<'d>(top: &'d Value, id: &str) -> Vec<&'d Value> {
    contained(top)
        .into_iter()
        .map(|(_, held)| held)
        .filter(|held| {
            text(held, "resourceType") == Some("Medication") && text(held, "id") == Some(id)
        })
        .collect()
}

/// The Medication a reference names: by `#` and its id, the one the record's top resource
/// contains; else the one the document holds under the reference, a version of it left off.
fn resolved<'d>(written: &str, ctx: &Ctx<'d>) -> Option<&'d Value> {
    let target = reference::unversioned(written);
    if let Some(id) = target.strip_prefix('#') {
        return match contained_of(top_of(ctx.record), id).as_slice() {
            [one] => Some(one),
            _ => None,
        };
    }
    ctx.index
        .kept::<Medications>()?
        .one(target, ctx.index)?
        .value
}

/// A label: a concept's text, else the display of its first coding that has one.
fn label(concept: Option<&Value>) -> Option<Term> {
    let concept = concept?;
    member(concept, "text").and_then(literal).or_else(|| {
        items(member(concept, "coding"))
            .iter()
            .find_map(|coding| member(coding, "display").and_then(literal))
    })
}

/// What a coding of a drug's code is read as.
enum DrugCode {
    /// An RxNorm code or an NDC, as its IRI.
    Listed(&'static str, String),
    /// A code of any other system, typed by the system.
    Other(Term),
    /// An NDC in none of the forms read.
    NdcNotNormalised,
    /// No system read, or no code: `true` where the code is the part to report.
    NotRead { at_code: bool },
    /// A coding of neither system nor code.
    Empty,
}

fn drug_code(coding: &Value, ctx: &Ctx) -> DrugCode {
    let (system_written, code_written) = (member(coding, "system"), member(coding, "code"));
    if system_written.is_none() && code_written.is_none() {
        return DrugCode::Empty;
    }
    let system = system_written
        .and_then(Value::as_str)
        .and_then(|system| ctx.codes.read(system));
    let code = code_written.and_then(as_text).unwrap_or_default();
    let code = code.trim();
    let system_read = system.is_some();
    let Some(system) = system.filter(|_| !code.is_empty()) else {
        return DrugCode::NotRead {
            at_code: system_written.is_none() || (system_read && code_written.is_some()),
        };
    };
    match system.as_str() {
        RXNORM => match ctx.codes.code_iri(RXNORM, code) {
            Some(iri) => DrugCode::Listed(RXNORM_CODE, iri),
            None => DrugCode::Other(term::typed(code, system)),
        },
        NDC => match ndc_digits(code).and_then(|digits| ctx.codes.code_iri(NDC, &digits)) {
            Some(iri) => DrugCode::Listed(NDC_CODE, iri),
            None => DrugCode::NdcNotNormalised,
        },
        _ => DrugCode::Other(term::typed(code, system)),
    }
}

/// Refuses a coding of a drug's code that is not read, at its code or its system.
fn refuse_drug_code(read: &DrugCode, coding: &Value, at: &str, out: &mut Out) {
    match read {
        DrugCode::NdcNotNormalised => out.refuse(
            NDC_NOT_NORMALISED,
            &format!("{at}/code"),
            member(coding, "code").and_then(literal),
        ),
        DrugCode::NotRead { at_code } => {
            let part = if *at_code { "code" } else { "system" };
            out.refuse(
                CODING_NOT_CARRIED,
                &format!("{at}/{part}"),
                member(coding, part).and_then(literal),
            );
        }
        _ => {}
    }
}

/// **medication.** What a request, a statement of use and a dispense say of their drug.
///
/// - Whether it was prescribed or reported, for a `request` or a `statement`: a statement is
///   `reportedUse`, and so is a request whose `reportedBoolean` is true or that has a
///   `reportedReference`; any other request is `prescribed`.
/// - A request's intent, where it is one of R4's eight codes; any other, and none, is refused
///   at the intent.
/// - The drug's name: the text of `medicationCodeableConcept`, else its first coding's
///   display, else the name of the Medication `medicationReference` names, else the
///   reference's display. A reference that names no one Medication is refused.
/// - Each coding of `medicationCodeableConcept`, and of the Medication named: an RxNorm code
///   and an NDC as IRIs, an NDC as Cascade's 11 digits, and a code of any other system as a
///   literal typed by the system. A coding with no system read or no code, and an NDC in no
///   form read, is refused.
/// - The first RxNorm code or NDC marked `userSelected` is the selected code; every other
///   `userSelected` is refused.
struct Medication {
    kind: Kind,
}

#[derive(PartialEq, Eq)]
enum Kind {
    Request,
    Statement,
    Dispense,
}

impl Medication {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        let kind = match row.text("kind")?.as_str() {
            "request" => Kind::Request,
            "statement" => Kind::Statement,
            "dispense" => Kind::Dispense,
            other => {
                return Err(format!(
                    "`kind` is request, statement or dispense, not `{other}`"
                ))
            }
        };
        Ok(Box::new(Medication { kind }))
    }
}

impl Rule for Medication {
    fn reads(&self) -> Reads<'_> {
        Reads::Members(&[
            "medicationCodeableConcept/coding/system",
            "medicationCodeableConcept/coding/code",
            "medicationCodeableConcept/coding/display",
            "medicationCodeableConcept/coding/userSelected",
            "medicationCodeableConcept/text",
            "medicationReference/reference",
            "medicationReference/display",
            "reportedBoolean",
            "reportedReference",
            "intent",
        ])
    }

    fn apply<'t>(&'t self, resource: &Value, pointer: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let reported = member(resource, "reportedBoolean")
            .and_then(as_text)
            .is_some_and(|reported| reported == "true")
            || member(resource, "reportedReference").is_some();
        match self.kind {
            Kind::Dispense => {}
            Kind::Request if !reported => {
                out.write(PRESCRIBED_OR_REPORTED, term::text("prescribed"));
            }
            _ => out.write(PRESCRIBED_OR_REPORTED, term::text("reportedUse")),
        }
        if self.kind == Kind::Request {
            let intent = member(resource, "intent");
            match intent.and_then(Value::as_str) {
                Some(intent) if INTENTS.contains(&intent) => {
                    out.write(INTENT, term::text(intent));
                }
                _ => out.refuse(
                    INTENT_NOT_MAPPED,
                    &format!("{pointer}/intent"),
                    intent.and_then(literal),
                ),
            }
        }

        let concept = member(resource, "medicationCodeableConcept");
        let written = reference(resource);
        let held = written.and_then(|written| resolved(written, ctx));
        if let (Some(written), None) = (written, held) {
            out.refuse(
                REFERENCE_UNRESOLVED,
                &format!("{pointer}/medicationReference/reference"),
                Some(term::text(written)),
            );
        }
        let name = label(concept)
            .or_else(|| label(held.and_then(|held| member(held, "code"))))
            .or_else(|| {
                member(resource, "medicationReference")
                    .and_then(|reference| member(reference, "display"))
                    .and_then(literal)
            });
        if let Some(name) = name {
            out.write(DRUG_NAME, name);
        }

        let mut selected = false;
        let codings = items(concept.and_then(|concept| member(concept, "coding")));
        for (place, coding) in codings.iter().enumerate() {
            let at = format!("{pointer}/medicationCodeableConcept/coding/{place}");
            let read = drug_code(coding, ctx);
            refuse_drug_code(&read, coding, &at, out);
            let marked = member(coding, "userSelected");
            let is_marked = marked
                .and_then(as_text)
                .is_some_and(|marked| marked == "true");
            let mut selects = false;
            match read {
                DrugCode::Listed(property, iri) => {
                    selects = is_marked && !selected;
                    if selects {
                        out.write(USER_SELECTED_CODE, term::iri(iri.clone()));
                    }
                    selected |= is_marked;
                    out.write(property, term::iri(iri));
                }
                DrugCode::Other(code) => out.write(CODE_IN_OTHER_SYSTEM, code),
                _ => {}
            }
            if let (Some(marked), false) = (marked, selects) {
                out.refuse(
                    USER_SELECTED_NOT_CARRIED,
                    &format!("{at}/userSelected"),
                    literal(marked),
                );
            }
        }
        let of_the_held = items(
            held.and_then(|held| member(held, "code"))
                .and_then(|code| member(code, "coding")),
        );
        for coding in of_the_held {
            if member(coding, "system").is_none() || member(coding, "code").is_none() {
                continue;
            }
            match drug_code(coding, ctx) {
                DrugCode::Listed(property, iri) => out.write(property, term::iri(iri)),
                DrugCode::Other(code) => out.write(CODE_IN_OTHER_SYSTEM, code),
                _ => {}
            }
        }
    }
}

/// **medication-held.** A Medication is no record. Where a reference of the document names it
/// and no other, each coding of its code that a medication would not carry is refused, as
/// `medication` refuses one; a Medication no reference names is reported whole.
struct MedicationHeld;

impl MedicationHeld {
    fn make(_: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(MedicationHeld))
    }

    fn is_named(resource: &Value, ctx: &Ctx) -> bool {
        let Some(medications) = ctx.index.kept::<Medications>() else {
            return false;
        };
        let record = ctx.record;
        if record.step.contains("/contained/") {
            return text(resource, "id").is_some_and(|id| {
                medications
                    .named_within
                    .contains(&(record.selector.clone(), format!("#{id}")))
                    && contained_of(top_of(record), id).len() == 1
            });
        }
        let keys = [
            text(resource, "id").map(|id| format!("Medication/{id}")),
            text(record.envelope, "fullUrl").map(str::to_owned),
        ];
        keys.into_iter().flatten().any(|key| {
            medications.named.contains(&key) && medications.one(&key, ctx.index).is_some()
        })
    }
}

impl Rule for MedicationHeld {
    fn reads(&self) -> Reads<'_> {
        Reads::Members(&[
            "code/coding/system",
            "code/coding/code",
            "code/coding/display",
            "code/text",
        ])
    }

    fn apply<'t>(&'t self, resource: &Value, pointer: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        if !Self::is_named(resource, ctx) {
            out.refuse(
                RESOURCE_TYPE_NOT_MAPPED,
                pointer,
                Some(term::text("Medication")),
            );
            return;
        }
        let codings = items(member(resource, "code").and_then(|code| member(code, "coding")));
        for (place, coding) in codings.iter().enumerate() {
            let at = format!("{pointer}/code/coding/{place}");
            refuse_drug_code(&drug_code(coding, ctx), coding, &at, out);
        }
    }
}

/// **course-of-therapy.** A request's course of therapy: the code of the first coding in FHIR's
/// course-of-therapy system whose code is `continuous`, `acute` or `seasonal`. Every other
/// coding is refused at its code, holding it, else at its system.
struct CourseOfTherapy;

impl CourseOfTherapy {
    fn make(_: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(CourseOfTherapy))
    }
}

impl Rule for CourseOfTherapy {
    fn reads(&self) -> Reads<'_> {
        Reads::Members(&["system", "code"])
    }

    fn apply<'t>(&'t self, codings: &Value, pointer: &str, _: &Ctx, out: &mut Out<'_, 't>) {
        let mut carried = false;
        for (place, coding) in items(Some(codings)).iter().enumerate() {
            let code = member(coding, "code");
            let is_course = member(coding, "system").and_then(Value::as_str) == Some(COURSE)
                && code
                    .and_then(Value::as_str)
                    .is_some_and(|code| ["continuous", "acute", "seasonal"].contains(&code));
            if is_course && !carried {
                carried = true;
                if let Some(code) = code.and_then(literal) {
                    out.write(COURSE_OF_THERAPY, code);
                }
                continue;
            }
            for part in ["code", "system"] {
                if let Some(held) = member(coding, part) {
                    out.refuse(
                        COURSE_NOT_MAPPED,
                        &format!("{pointer}/{place}/{part}"),
                        literal(held),
                    );
                    break;
                }
            }
        }
    }
}

/// **dosages.** Every dosage is a node of the version, whatever it holds, keyed by its place in
/// the record (the converter names it by what it holds). Dosages that hold the same in every
/// value carried are one node, and the merge is reported as `dosagesIdentical` at the place of
/// the one merged away.
///
/// - Its text is the node's own `dosageText`; the first dosage's is also the version's dosage
///   instruction. Its sequence, a whole number.
/// - As needed: a Boolean, or a reason (each SNOMED CT coding as an IRI, any other as a literal
///   typed by its system, and the text), and a reason is never written beside the Boolean.
/// - Its timing's repeat: a frequency and its maximum, a period and its maximum, both whole
///   numbers above 0 or decimals, a period unit that is one of UCUM's seven units of time, a
///   count, a duration with its unit, the events (`when`), times of day and days of the week.
///   A timing's code, as a route's.
/// - Its bounds period's start and end, a time without seconds padded and kept as written on a
///   node under the dosage.
/// - Every route code: SNOMED CT's as an IRI, any other system's as a literal typed by it.
/// - One `doseAndRate`, the first that is ordered or has no type: its dose quantity or the
///   bounds of its dose range, and its rate quantity or the parts of its rate ratio, each a
///   node under the dosage; each other is reported. A dose or rate quantity with a comparator,
///   a number that is no decimal, or an unusable part of a ratio, is refused at the quantity.
///   A unit's code outside UCUM is refused at the code.
/// - Its maximum dose per period (a ratio) and per administration.
///
/// A value in no form its predicate takes is refused at its place, holding it.
struct Dosages;

impl Dosages {
    fn make(_: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(Dosages))
    }
}

impl Rule for Dosages {
    fn reads(&self) -> Reads<'_> {
        Reads::Members(&[
            "text",
            "sequence",
            "asNeededBoolean",
            "asNeededCodeableConcept/coding/system",
            "asNeededCodeableConcept/coding/code",
            "asNeededCodeableConcept/text",
            "timing/code/coding/system",
            "timing/code/coding/code",
            "timing/repeat/boundsPeriod/start",
            "timing/repeat/boundsPeriod/end",
            "timing/repeat/frequency",
            "timing/repeat/frequencyMax",
            "timing/repeat/period",
            "timing/repeat/periodMax",
            "timing/repeat/periodUnit",
            "timing/repeat/count",
            "timing/repeat/duration",
            "timing/repeat/durationUnit",
            "timing/repeat/when",
            "timing/repeat/timeOfDay",
            "timing/repeat/dayOfWeek",
            "route/coding/system",
            "route/coding/code",
            "doseAndRate/doseQuantity/value",
            "doseAndRate/doseQuantity/unit",
            "doseAndRate/doseQuantity/system",
            "doseAndRate/doseQuantity/code",
            "doseAndRate/doseRange/low/value",
            "doseAndRate/doseRange/low/unit",
            "doseAndRate/doseRange/low/system",
            "doseAndRate/doseRange/low/code",
            "doseAndRate/doseRange/high/value",
            "doseAndRate/doseRange/high/unit",
            "doseAndRate/doseRange/high/system",
            "doseAndRate/doseRange/high/code",
            "doseAndRate/rateQuantity/value",
            "doseAndRate/rateQuantity/unit",
            "doseAndRate/rateQuantity/system",
            "doseAndRate/rateQuantity/code",
            "doseAndRate/rateRatio/numerator/value",
            "doseAndRate/rateRatio/numerator/unit",
            "doseAndRate/rateRatio/numerator/system",
            "doseAndRate/rateRatio/numerator/code",
            "doseAndRate/rateRatio/numerator/comparator",
            "doseAndRate/rateRatio/denominator/value",
            "doseAndRate/rateRatio/denominator/unit",
            "doseAndRate/rateRatio/denominator/system",
            "doseAndRate/rateRatio/denominator/code",
            "doseAndRate/rateRatio/denominator/comparator",
            "maxDosePerPeriod/numerator/value",
            "maxDosePerPeriod/numerator/unit",
            "maxDosePerPeriod/numerator/system",
            "maxDosePerPeriod/numerator/code",
            "maxDosePerPeriod/numerator/comparator",
            "maxDosePerPeriod/denominator/value",
            "maxDosePerPeriod/denominator/unit",
            "maxDosePerPeriod/denominator/system",
            "maxDosePerPeriod/denominator/code",
            "maxDosePerPeriod/denominator/comparator",
            "maxDosePerAdministration/value",
            "maxDosePerAdministration/unit",
            "maxDosePerAdministration/system",
            "maxDosePerAdministration/code",
        ])
    }

    fn apply<'t>(&'t self, dosages: &Value, pointer: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        for (place, dosage) in items(Some(dosages)).iter().enumerate() {
            let at = format!("{pointer}/{place}");
            let node = format!("{DOSAGE_KEY}{at}");
            out.write_on(
                Subject::Version,
                STRUCTURED_DOSAGE,
                Object::Node(node.clone()),
            );
            if let Some(text) = member(dosage, "text").and_then(literal) {
                if place == 0 {
                    out.write_on(Subject::Version, DOSAGE_TEXT, text.clone());
                }
                if !matches!(&text, Term::Literal(held) if held.value().is_empty()) {
                    out.write_on(Subject::Node(node.clone()), OWN_TEXT, text);
                }
            }
            write_sequence(dosage, &node, &at, out);
            write_as_needed(dosage, &node, &at, ctx, out);
            let timing = member(dosage, "timing");
            let repeat = timing.and_then(|timing| member(timing, "repeat"));
            write_repeat(repeat, &node, &at, out);
            write_bounds(repeat, &node, &at, out);
            write_codings(
                timing.and_then(|timing| member(timing, "code")),
                &format!("{at}/timing/code"),
                (TIMING_CODE, TIMING_CODE_IN_OTHER_SYSTEM),
                &node,
                ctx,
                out,
            );
            write_codings(
                member(dosage, "route"),
                &format!("{at}/route"),
                (ROUTE_CODE, ROUTE_CODE_IN_OTHER_SYSTEM),
                &node,
                ctx,
                out,
            );
            write_doses(dosage, &node, &at, out);
            write_maximums(dosage, &node, &at, out);
        }
    }
}

/// A dosage's sequence: FHIR's `integer`, as an `xsd:integer`.
fn write_sequence(dosage: &Value, node: &str, at: &str, out: &mut Out) {
    let Some(sequence) = member(dosage, "sequence") else {
        return;
    };
    match as_text(sequence).and_then(|written| read_integer(&written)) {
        Some(number) => out.write_on(Subject::Node(node.to_owned()), SEQUENCE, number),
        None => out.refuse(
            NUMBER_NOT_CARRIED,
            &format!("{at}/sequence"),
            literal(sequence),
        ),
    }
}

/// A FHIR `integer` (a whole number, zero or either sign) as an `xsd:integer`, in its canonical
/// form.
fn read_integer(written: &str) -> Option<Term> {
    let (negative, digits) = match written.as_bytes().first()? {
        b'-' => (true, &written[1..]),
        b'+' => (false, &written[1..]),
        _ => (false, written),
    };
    let whole = !digits.is_empty()
        && digits.bytes().all(|byte| byte.is_ascii_digit())
        && (digits == "0" || !digits.starts_with('0'));
    let zero = digits == "0";
    (whole && !(zero && written.len() > 1)).then(|| {
        let sign = if negative { "-" } else { "" };
        term::typed(format!("{sign}{digits}"), XSD_INTEGER)
    })
}

/// Whether a dosage is as needed: its Boolean, or its reason. A dosage that states a reason is
/// as needed, and states no Boolean beside it; a Boolean beside a reason is reported.
fn write_as_needed(dosage: &Value, node: &str, at: &str, ctx: &Ctx, out: &mut Out) {
    let on = || Subject::Node(node.to_owned());
    let boolean = member(dosage, "asNeededBoolean");
    let concept = member(dosage, "asNeededCodeableConcept");
    let mut reason = false;
    if let Some(concept) = concept {
        reason |= write_codings(
            Some(concept),
            &format!("{at}/asNeededCodeableConcept"),
            (AS_NEEDED_REASON_CODE, AS_NEEDED_REASON_CODE_IN_OTHER_SYSTEM),
            node,
            ctx,
            out,
        );
        let text = member(concept, "text")
            .and_then(literal)
            .filter(|text| !matches!(text, Term::Literal(held) if held.value().is_empty()));
        if let Some(text) = text {
            out.write_on(on(), AS_NEEDED_REASON_TEXT, text);
            reason = true;
        }
    }
    if let (Some(boolean), Some(_)) = (boolean, concept) {
        out.refuse(
            AS_NEEDED_BESIDE_REASON,
            &format!("{at}/asNeededBoolean"),
            literal(boolean),
        );
    }
    // A Boolean that is no JSON boolean is not carried, and is reported (beside a reason it already is).
    if let (Some(boolean), None) = (boolean, concept) {
        if boolean.as_bool().is_none() {
            out.refuse(
                AS_NEEDED_BESIDE_REASON,
                &format!("{at}/asNeededBoolean"),
                literal(boolean),
            );
        }
    }
    // A CodeableConcept is as needed even where none of it is carried.
    let as_needed = match (concept, boolean.and_then(Value::as_bool)) {
        (Some(_), _) => (!reason).then_some(true),
        (None, stated) => stated,
    };
    if let Some(as_needed) = as_needed {
        out.write_on(
            on(),
            AS_NEEDED,
            term::typed(as_needed.to_string(), XSD_BOOLEAN),
        );
    }
}

/// A dosage's repeat: how often, over what period, in which unit of time, and when.
fn write_repeat(repeat: Option<&Value>, node: &str, at: &str, out: &mut Out) {
    let on = || Subject::Node(node.to_owned());
    let of_repeat = |name: &str| repeat.and_then(|repeat| member(repeat, name));
    let place = |name: &str| format!("{at}/timing/repeat/{name}");
    let whole = |name: &str, predicate: &'static str, out: &mut Out| {
        let Some(number) = of_repeat(name) else {
            return;
        };
        match as_text(number).and_then(|written| read_whole_number(&written, 1)) {
            Some(number) => out.write_on(on(), predicate, number),
            None => out.refuse(NUMBER_NOT_CARRIED, &place(name), literal(number)),
        }
    };
    whole("frequency", REPEAT_FREQUENCY, out);
    whole("frequencyMax", REPEAT_FREQUENCY_MAX, out);
    whole("count", COUNT, out);
    let decimal = |name: &str, out: &mut Out| -> Option<String> {
        let number = of_repeat(name)?;
        let read = as_text(number).and_then(|written| read_decimal(&written));
        if read.is_none() {
            out.refuse(NUMBER_NOT_CARRIED, &place(name), literal(number));
        }
        read
    };
    // A period and its maximum are not negative (FHIR's tim-5).
    let non_negative = |name: &str, out: &mut Out| -> Option<String> {
        let read = decimal(name, out)?;
        if read.starts_with('-') {
            out.refuse(
                NUMBER_NOT_CARRIED,
                &place(name),
                of_repeat(name).and_then(literal),
            );
            return None;
        }
        Some(read)
    };
    let period = non_negative("period", out);
    if let Some(period) = &period {
        out.write_on(on(), REPEAT_PERIOD, term::typed(period, XSD_DECIMAL));
    }
    // A period max has a period (FHIR's tim-6).
    if let Some(max) = non_negative("periodMax", out) {
        if period.is_some() {
            out.write_on(on(), REPEAT_PERIOD_MAX, term::typed(max, XSD_DECIMAL));
        } else {
            out.refuse(
                NUMBER_NOT_CARRIED,
                &place("periodMax"),
                of_repeat("periodMax").and_then(literal),
            );
        }
    }
    let unit_of = |name: &str, out: &mut Out| -> Option<&'static str> {
        let unit = of_repeat(name)?;
        let read = unit
            .as_str()
            .and_then(|unit| TIME_UNITS.iter().copied().find(|held| *held == unit));
        if read.is_none() {
            out.refuse(PERIOD_UNIT_NOT_CARRIED, &place(name), literal(unit));
        }
        read
    };
    if let Some(unit) = unit_of("periodUnit", out) {
        out.write_on(on(), REPEAT_PERIOD_UNIT, term::text(unit));
    }
    // A duration and its unit are both or neither (FHIR's tim-1), and a duration is not negative
    // (tim-4): a part that cannot stand alone is reported.
    let duration = decimal("duration", out);
    let unit = unit_of("durationUnit", out);
    match (
        duration.as_ref().filter(|read| !read.starts_with('-')),
        unit,
    ) {
        (Some(duration), Some(unit)) => {
            out.write_on(on(), DURATION, term::typed(duration, XSD_DECIMAL));
            out.write_on(on(), DURATION_UNIT, term::text(unit));
        }
        _ => {
            if let (Some(held), Some(_)) = (of_repeat("duration"), &duration) {
                out.refuse(NUMBER_NOT_CARRIED, &place("duration"), literal(held));
            }
            if let (Some(held), Some(_)) = (of_repeat("durationUnit"), unit) {
                out.refuse(
                    PERIOD_UNIT_NOT_CARRIED,
                    &place("durationUnit"),
                    literal(held),
                );
            }
        }
    }
    write_events(repeat, node, at, out);
}

/// The events of daily living, times of the day and days of the week a dosage is taken at.
fn write_events(repeat: Option<&Value>, node: &str, at: &str, out: &mut Out) {
    let on = || Subject::Node(node.to_owned());
    let listed = |name: &str| items(repeat.and_then(|repeat| member(repeat, name)));
    let place = |name: &str, nth: usize| format!("{at}/timing/repeat/{name}/{nth}");
    let mut events = false;
    for (nth, event) in listed("when").iter().enumerate() {
        match event.as_str().filter(|event| EVENT_TIMING.contains(event)) {
            Some(event) => {
                events = true;
                out.write_on(on(), WHEN, term::text(event));
            }
            None => out.refuse(VALUE_NOT_CARRIED, &place("when", nth), literal(event)),
        }
    }
    for (nth, day) in listed("dayOfWeek").iter().enumerate() {
        match day.as_str().filter(|day| DAYS_OF_WEEK.contains(day)) {
            Some(day) => out.write_on(on(), DAY_OF_WEEK, term::text(day)),
            None => out.refuse(VALUE_NOT_CARRIED, &place("dayOfWeek", nth), literal(day)),
        }
    }
    for (nth, time) in listed("timeOfDay").iter().enumerate() {
        let written = time.as_str().filter(|written| TIME.is_match(written));
        match written {
            // A time of day beside an event of daily living is none (FHIR's tim-10).
            Some(_) if events => {
                out.refuse(VALUE_NOT_CARRIED, &place("timeOfDay", nth), literal(time));
            }
            // A leap second is one no xsd:time carries.
            Some(written)
                if written
                    .split(':')
                    .nth(2)
                    .is_some_and(|s| s.starts_with("60")) =>
            {
                out.refuse(DATE_NOT_CARRIED, &place("timeOfDay", nth), literal(time));
            }
            Some(written) => out.write_on(on(), TIME_OF_DAY, term::typed(written, XSD_TIME)),
            None => out.refuse(DATE_NOT_CARRIED, &place("timeOfDay", nth), literal(time)),
        }
    }
}

/// The start and end of a dosage's bounds period.
fn write_bounds(repeat: Option<&Value>, node: &str, at: &str, out: &mut Out) {
    let of_repeat = |name: &str| repeat.and_then(|repeat| member(repeat, name));
    for (side, property) in [("start", BOUNDS_START), ("end", BOUNDS_END)] {
        let Some(when) = of_repeat("boundsPeriod").and_then(|bounds| member(bounds, side)) else {
            continue;
        };
        let place = format!("{at}/timing/repeat/boundsPeriod/{side}");
        write_date_on(node, property, when, &place, out);
    }
}

/// A FHIR date or dateTime as a value of a node, typed by how precisely it was written; a time
/// written without seconds is padded and what was written is kept on a node under it. A value
/// that is no date is refused at `place`, holding it.
pub(crate) fn write_date_on<'t>(
    node: &str,
    property: &'t str,
    when: &Value,
    place: &str,
    out: &mut Out<'_, 't>,
) {
    let on = || Subject::Node(node.to_owned());
    match when.as_str().and_then(read_date) {
        Some((read, padded)) => {
            out.write_on(on(), property, read);
            if padded {
                let kept = format!("{node}-padded-{}", &property[CASCADE.len()..]);
                out.write_on(on(), PADDED_DATE_TIME, Object::Node(kept.clone()));
                let kept = || Subject::Node(kept.clone());
                out.write_on(kept(), PADDED_DATE_TIME_PROPERTY, term::iri(property));
                out.write_on(
                    kept(),
                    TIME_AS_WRITTEN,
                    term::text(when.as_str().unwrap_or_default()),
                );
            }
        }
        None => {
            if let Some(written) = literal(when) {
                out.refuse(DATE_NOT_CARRIED, place, Some(written));
            }
        }
    }
}

/// Every coding of a CodeableConcept as a code of the dosage: SNOMED CT's as an IRI under the
/// first predicate, any other system's as a literal typed by it under the second. Whether any
/// was written.
fn write_codings(
    concept: Option<&Value>,
    concept_at: &str,
    (snomed, other): (&'static str, &'static str),
    node: &str,
    ctx: &Ctx,
    out: &mut Out,
) -> bool {
    let on = || Subject::Node(node.to_owned());
    let mut written = false;
    let codings = items(concept.and_then(|concept| member(concept, "coding")));
    for (nth, coding) in codings.iter().enumerate() {
        let (system_written, code_written) = (member(coding, "system"), member(coding, "code"));
        if system_written.is_none() && code_written.is_none() {
            continue;
        }
        let system = system_written
            .and_then(Value::as_str)
            .and_then(|system| ctx.codes.read(system));
        let code = code_written.and_then(as_text).unwrap_or_default();
        let code = code.trim();
        let coding_at = format!("{concept_at}/coding/{nth}");
        match &system {
            Some(system) if !code.is_empty() => {
                written = true;
                let iri = ctx
                    .codes
                    .code_iri(system, code)
                    .filter(|_| system == SNOMED);
                match iri {
                    Some(iri) => out.write_on(on(), snomed, term::iri(iri)),
                    None => out.write_on(on(), other, term::typed(code, system.clone())),
                }
            }
            _ => {
                let at_code =
                    system_written.is_none() || (system.is_some() && code_written.is_some());
                let part = if at_code { "code" } else { "system" };
                out.refuse(
                    CODING_NOT_CARRIED,
                    &format!("{coding_at}/{part}"),
                    member(coding, part).and_then(literal),
                );
                if !at_code && !code.is_empty() {
                    out.refuse(
                        CODING_NOT_CARRIED,
                        &format!("{coding_at}/code"),
                        code_written.and_then(literal),
                    );
                }
            }
        }
    }
    written
}

/// Whether a `doseAndRate` is typed as the ordered one.
fn is_ordered(entry: &Value) -> bool {
    member(entry, "type").is_some_and(|kind| {
        items(member(kind, "coding")).iter().any(|coding| {
            text(coding, "system") == Some(DOSE_RATE_TYPE)
                && text(coding, "code") == Some("ordered")
        })
    })
}

/// A dosage's one `doseAndRate`, the first that is ordered, else the first with no type: its dose as a
/// quantity or a range, and its rate as a quantity or a ratio. Each other, and what a quantity
/// or a ratio holds that is not carried, is reported.
fn write_doses(dosage: &Value, node: &str, at: &str, out: &mut Out) {
    let entries = items(member(dosage, "doseAndRate"));
    let carried = entries.iter().position(is_ordered).or_else(|| {
        entries
            .iter()
            .position(|entry| member(entry, "type").is_none())
    });
    for (nth, entry) in entries.iter().enumerate() {
        let entry_at = format!("{at}/doseAndRate/{nth}");
        if Some(nth) != carried {
            let kind = member(entry, "type")
                .and_then(|kind| member(kind, "coding"))
                .and_then(|codings| items(Some(codings)).iter().find_map(|c| member(c, "code")))
                .and_then(literal);
            out.refuse(DOSE_AND_RATE_NOT_CARRIED, &entry_at, kind);
            continue;
        }
        let in_entry = |name: &str| member(entry, name);
        if let Some(dose) = in_entry("doseQuantity") {
            write_quantity(
                DOSE_QUANTITY,
                "dose-quantity",
                dose,
                node,
                &format!("{entry_at}/doseQuantity"),
                out,
            );
        }
        if let Some(range) = in_entry("doseRange") {
            let range_at = format!("{entry_at}/doseRange");
            if in_entry("doseQuantity").is_some() {
                // A dose is a quantity or a range, never both.
                out.refuse(DOSE_QUANTITY_NOT_CARRIED, &range_at, held_in(range));
            } else {
                for (side, link, key) in [
                    ("low", DOSE_RANGE_LOW, "dose-range-low"),
                    ("high", DOSE_RANGE_HIGH, "dose-range-high"),
                ] {
                    if let Some(bound) = member(range, side) {
                        write_quantity(link, key, bound, node, &format!("{range_at}/{side}"), out);
                    }
                }
            }
        }
        if let Some(rate) = in_entry("rateQuantity") {
            write_quantity(
                RATE_QUANTITY,
                "rate-quantity",
                rate,
                node,
                &format!("{entry_at}/rateQuantity"),
                out,
            );
        }
        if let Some(ratio) = in_entry("rateRatio") {
            let ratio_at = format!("{entry_at}/rateRatio");
            if in_entry("rateQuantity").is_some() {
                // A rate is a quantity or a ratio, never both.
                out.refuse(DOSE_QUANTITY_NOT_CARRIED, &ratio_at, held_in(ratio));
            } else {
                write_ratio(
                    (RATE_RATIO_NUMERATOR, "rate-ratio-numerator"),
                    (RATE_RATIO_DENOMINATOR, "rate-ratio-denominator"),
                    ratio,
                    node,
                    &ratio_at,
                    out,
                );
            }
        }
    }
}

/// A dosage's maximum dose per period, a ratio, and per administration, a quantity.
fn write_maximums(dosage: &Value, node: &str, at: &str, out: &mut Out) {
    if let Some(ratio) = member(dosage, "maxDosePerPeriod") {
        write_ratio(
            (MAX_PERIOD_NUMERATOR, "max-dose-per-period-numerator"),
            (MAX_PERIOD_DENOMINATOR, "max-dose-per-period-denominator"),
            ratio,
            node,
            &format!("{at}/maxDosePerPeriod"),
            out,
        );
    }
    if let Some(quantity) = member(dosage, "maxDosePerAdministration") {
        write_quantity(
            MAX_ADMINISTRATION,
            "max-dose-per-administration",
            quantity,
            node,
            &format!("{at}/maxDosePerAdministration"),
            out,
        );
    }
}

/// The first thing a quantity states, for a gap to hold.
fn first_stated(quantity: &Value) -> Option<&Value> {
    let order = ["comparator", "value", "code", "unit", "system"];
    order.iter().find_map(|name| member(quantity, name))
}

/// The first value a range or a ratio holds, for a gap to hold.
fn held_in(of: &Value) -> Option<Term> {
    ["low", "numerator", "high", "denominator"]
        .iter()
        .find_map(|side| member(of, side).and_then(first_stated))
        .and_then(literal)
}

/// A quantity of a dosage as a node under it, a SimpleQuantity: with no comparator. One that is
/// not carried is refused at the quantity, holding the value that stopped it.
fn write_quantity(
    link: &'static str,
    key: &str,
    quantity: &Value,
    node: &str,
    at: &str,
    out: &mut Out,
) {
    let Some(read) = quantity::carried(quantity, true) else {
        refuse_quantity(quantity, at, out);
        return;
    };
    put_quantity(link, key, quantity, &read, node, at, out);
}

fn put_quantity(
    link: &'static str,
    key: &str,
    quantity: &Value,
    read: &quantity::Carried,
    node: &str,
    at: &str,
    out: &mut Out,
) {
    let name = format!("{node}-{key}");
    out.write_on(
        Subject::Node(node.to_owned()),
        link,
        Object::Node(name.clone()),
    );
    quantity::write(
        &name,
        quantity,
        &read.written,
        &read.canonical,
        read.comparator.as_deref(),
        out,
    );
    let in_ucum = member(quantity, "system").and_then(Value::as_str) == Some(UCUM);
    if let Some(code) = member(quantity, "code").filter(|_| !in_ucum) {
        out.refuse(DOSE_UNIT_OUTSIDE_UCUM, &format!("{at}/code"), literal(code));
    }
}

/// Refuses a quantity of a dosage that is not carried, holding the first thing it states.
fn refuse_quantity(quantity: &Value, at: &str, out: &mut Out) {
    if let Some(holding) = first_stated(quantity) {
        out.refuse(DOSE_QUANTITY_NOT_CARRIED, at, literal(holding));
    }
}

/// The two parts of a ratio, each a quantity node under the dosage: both, or neither (FHIR's
/// rat-1 and the vocabulary's). Where either is not carried, each part there is is refused.
fn write_ratio(
    (numerator_link, numerator_key): (&'static str, &str),
    (denominator_link, denominator_key): (&'static str, &str),
    ratio: &Value,
    node: &str,
    at: &str,
    out: &mut Out,
) {
    let part = |name: &str| member(ratio, name);
    let read =
        |name: &str| part(name).map(|quantity| (quantity, quantity::carried(quantity, false)));
    match (read("numerator"), read("denominator")) {
        (Some((top, Some(top_read))), Some((bottom, Some(bottom_read)))) => {
            put_quantity(
                numerator_link,
                numerator_key,
                top,
                &top_read,
                node,
                &format!("{at}/numerator"),
                out,
            );
            put_quantity(
                denominator_link,
                denominator_key,
                bottom,
                &bottom_read,
                node,
                &format!("{at}/denominator"),
                out,
            );
        }
        _ => {
            for name in ["numerator", "denominator"] {
                if let Some(quantity) = part(name) {
                    refuse_quantity(quantity, &format!("{at}/{name}"), out);
                }
            }
        }
    }
}

/// **expected-supply-duration.** A request's expected supply duration, a quantity node
/// keyed `expected-supply-duration`: only in one of UCUM's seven units of time, with a number, and
/// with its comparator where it is one of R4's four. One that is none of these is refused at
/// the duration, holding the value that stopped it. A comparator is also refused at the
/// comparator, since no end can be read from a bound.
struct ExpectedSupplyDuration;

impl ExpectedSupplyDuration {
    fn make(_: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(ExpectedSupplyDuration))
    }
}

impl Rule for ExpectedSupplyDuration {
    fn reads(&self) -> Reads<'_> {
        Reads::Members(&["value", "comparator", "unit", "system", "code"])
    }

    fn apply<'t>(&'t self, quantity: &Value, pointer: &str, _: &Ctx, out: &mut Out<'_, 't>) {
        const NODE: &str = "expected-supply-duration";
        let of = |name: &str| member(quantity, name);
        let is_time = of("code")
            .and_then(Value::as_str)
            .is_some_and(|code| TIME_UNITS.contains(&code));
        let in_ucum = is_time && of("system").and_then(Value::as_str) == Some(UCUM);
        let comparator = of("comparator");
        let comparator_read = comparator.is_none_or(|comparator| {
            comparator
                .as_str()
                .is_some_and(|comparator| COMPARATORS.contains(&comparator))
        });
        let canonical = of("value")
            .and_then(as_text)
            .and_then(|written| read_decimal(&written));
        if let Some(comparator) = comparator {
            out.refuse(
                SUPPLY_DURATION_BOUND,
                &format!("{pointer}/comparator"),
                literal(comparator),
            );
            if !comparator_read {
                out.refuse(SUPPLY_DURATION_NOT_CARRIED, pointer, literal(comparator));
            }
        }
        let refused = if in_ucum {
            match of("value") {
                Some(_) => canonical.is_none(),
                None => comparator_read,
            }
        } else {
            ["code", "unit", "value", "system"]
                .iter()
                .any(|name| of(name).is_some())
        };
        if refused {
            let holding = if in_ucum {
                of("value").or_else(|| of("code"))
            } else if is_time {
                of("system")
            } else {
                of("code").or_else(|| of("unit")).or_else(|| of("system"))
            };
            out.refuse(
                SUPPLY_DURATION_NOT_CARRIED,
                pointer,
                holding.and_then(literal),
            );
        }
        if let Some(canonical) = canonical.filter(|_| in_ucum && comparator_read) {
            out.write_on(
                Subject::Version,
                EXPECTED_SUPPLY_DURATION,
                Object::Node(NODE.to_owned()),
            );
            let written = quantity::written(quantity).unwrap_or_default();
            let comparator = comparator.and_then(as_text);
            quantity::write(
                NODE,
                quantity,
                &written,
                &canonical,
                comparator.as_deref(),
                out,
            );
        }
    }
}

/// **dispensed-quantity.** A quantity of a dispense, a node of the version keyed by the row's
/// `node`: its number as written and as a decimal, its unit text, and its unit code where its
/// system is UCUM's. With `unit: time`, only in one of UCUM's seven units of time. A quantity
/// with a comparator, or with no number, is none: it is refused at the quantity, holding the
/// value that stopped it. A carried quantity's unit code outside UCUM is refused at the code.
struct DispensedQuantity {
    predicate: String,
    gap: String,
    node: String,
    time_only: bool,
}

impl DispensedQuantity {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        let time_only = match row.optional("unit").as_deref() {
            None => false,
            Some("time") => true,
            Some(other) => return Err(format!("`unit` is `time` or left out, not `{other}`")),
        };
        Ok(Box::new(DispensedQuantity {
            predicate: row.predicate()?,
            gap: row.gap()?,
            node: row.text("node")?,
            time_only,
        }))
    }
}

impl Rule for DispensedQuantity {
    fn reads(&self) -> Reads<'_> {
        Reads::Members(&["value", "unit", "system", "code"])
    }

    fn apply<'t>(&'t self, quantity: &Value, pointer: &str, _: &Ctx, out: &mut Out<'_, 't>) {
        let of = |name: &str| member(quantity, name);
        let in_ucum = of("system").and_then(Value::as_str) == Some(UCUM) && of("code").is_some();
        let is_time = of("code")
            .and_then(Value::as_str)
            .is_some_and(|code| TIME_UNITS.contains(&code));
        let unit_read = !self.time_only || (in_ucum && is_time);
        let read = quantity::written(quantity)
            .and_then(|written| Some((read_decimal(&written)?, written)));
        match read.filter(|_| unit_read && of("comparator").is_none()) {
            Some((canonical, written)) => {
                out.write_on(
                    Subject::Version,
                    &self.predicate,
                    Object::Node(self.node.clone()),
                );
                quantity::write(&self.node, quantity, &written, &canonical, None, out);
                if let Some(code) = of("code").filter(|_| !self.time_only && !in_ucum) {
                    out.refuse(
                        DOSE_UNIT_OUTSIDE_UCUM,
                        &format!("{pointer}/code"),
                        literal(code),
                    );
                }
            }
            None => {
                let first = |names: &[&str]| names.iter().find_map(|name| of(name));
                let holding = of("comparator").or_else(|| {
                    if unit_read {
                        first(&["value", "code", "unit", "system"])
                    } else if is_time {
                        of("system")
                    } else {
                        first(&["code", "unit", "system"])
                    }
                });
                let says_anything =
                    first(&["comparator", "value", "code", "unit", "system"]).is_some();
                if says_anything {
                    out.refuse(&self.gap, pointer, holding.and_then(literal));
                }
            }
        }
    }
}
