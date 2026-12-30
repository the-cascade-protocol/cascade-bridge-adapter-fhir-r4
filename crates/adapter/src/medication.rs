//! The rules of a medication: a request, a statement of use, a dispense, and the Medication one
//! of them names by reference.

use crate::allergy::says_absence;
use crate::fields::{blank, is_element};
use crate::participant::{write_participant, How, Scope};
use crate::product::{write_product, MEDICATION_MEMBERS};
use crate::report::attribute_to_one_organization;
use crate::values::{
    read_date, write_coding, CodingTo, DATA_ABSENT_REASON, DATA_ABSENT_REASON_EXTENSION,
};
use crate::{contained, quantity, reference, text, top_of, COMPARATORS, SNOMED, UCUM, XSD_DECIMAL};
use cascade_convert::rules::{as_text, items, member, ndc_digits, read_decimal, read_whole_number};
use cascade_convert::term::{self, Term};
use cascade_convert::{
    literal, write, Ctx, Finding, Held, Index, Make, Merged, Object, Out, Params, Reads, Rule,
    Subject,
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
const COUNT_MAX: &str = "https://ns.cascadeprotocol.org/cascade#dosageCountMax";
const DURATION_MAX: &str = "https://ns.cascadeprotocol.org/cascade#dosageDurationMax";
const OFFSET: &str = "https://ns.cascadeprotocol.org/cascade#dosageOffset";
const EVENT: &str = "https://ns.cascadeprotocol.org/cascade#dosageEvent";
const BOUNDS_DURATION: &str = "https://ns.cascadeprotocol.org/cascade#dosageBoundsDuration";
const BOUNDS_RANGE_LOW: &str = "https://ns.cascadeprotocol.org/cascade#dosageBoundsRangeLow";
const BOUNDS_RANGE_HIGH: &str = "https://ns.cascadeprotocol.org/cascade#dosageBoundsRangeHigh";
const TIMING_CODE_TEXT: &str = "https://ns.cascadeprotocol.org/cascade#dosageTimingCodeText";
const RATE_RANGE_LOW: &str = "https://ns.cascadeprotocol.org/cascade#dosageRateRangeLow";
const RATE_RANGE_HIGH: &str = "https://ns.cascadeprotocol.org/cascade#dosageRateRangeHigh";
const DOSE_RATE_TYPE_CODE: &str = "https://ns.cascadeprotocol.org/cascade#dosageDoseRateTypeCode";
const DOSE_RATE_TYPE_CODE_IN_OTHER_SYSTEM: &str =
    "https://ns.cascadeprotocol.org/cascade#dosageDoseRateTypeCodeInOtherSystem";
const MAX_LIFETIME: &str = "https://ns.cascadeprotocol.org/cascade#dosageMaxDosePerLifetime";
const SITE_TEXT: &str = "https://ns.cascadeprotocol.org/cascade#dosageSiteText";
const SITE_CODE: &str = "https://ns.cascadeprotocol.org/cascade#dosageSiteCode";
const SITE_CODE_IN_OTHER_SYSTEM: &str =
    "https://ns.cascadeprotocol.org/cascade#dosageSiteCodeInOtherSystem";
const METHOD_TEXT: &str = "https://ns.cascadeprotocol.org/cascade#dosageMethodText";
const METHOD_CODE: &str = "https://ns.cascadeprotocol.org/cascade#dosageMethodCode";
const METHOD_CODE_IN_OTHER_SYSTEM: &str =
    "https://ns.cascadeprotocol.org/cascade#dosageMethodCodeInOtherSystem";
const ADDITIONAL_INSTRUCTION_TEXT: &str =
    "https://ns.cascadeprotocol.org/cascade#dosageAdditionalInstructionText";
const ADDITIONAL_INSTRUCTION_CODE: &str =
    "https://ns.cascadeprotocol.org/cascade#dosageAdditionalInstructionCode";
const ADDITIONAL_INSTRUCTION_CODE_IN_OTHER_SYSTEM: &str =
    "https://ns.cascadeprotocol.org/cascade#dosageAdditionalInstructionCodeInOtherSystem";
const PATIENT_INSTRUCTION_TEXT: &str =
    "https://ns.cascadeprotocol.org/cascade#dosagePatientInstructionText";
const ABSENT_REASON_NOT_CARRIED: &str =
    "https://ns.cascadeprotocol.org/adapter/fhir-r4/v1-draft#absentReasonNotCarried";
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
const PRIMARY_SOURCE: &str = "https://ns.cascadeprotocol.org/cascade#primarySource";
const VALUE_ABSENT_FOR_REASON: &str = "https://ns.cascadeprotocol.org/cascade#valueAbsentForReason";
const ABSENT_VALUE_PROPERTY: &str = "https://ns.cascadeprotocol.org/cascade#absentValueProperty";
const ABSENT_REASON_CODE: &str = "https://ns.cascadeprotocol.org/cascade#absentReasonCode";
const REPORTED_BOTH_FORMS: &str =
    "https://ns.cascadeprotocol.org/adapter/fhir-r4/v1-draft#medicationReportedBothForms";
const DISPENSE_REQUEST: &str = "https://ns.cascadeprotocol.org/cascade#dispenseRequest";
const DISPENSE_REQUEST_QUANTITY: &str =
    "https://ns.cascadeprotocol.org/cascade#dispenseRequestQuantity";
const NUMBER_OF_REPEATS: &str = "https://ns.cascadeprotocol.org/cascade#numberOfRepeatsAllowed";
const VALIDITY_START: &str =
    "https://ns.cascadeprotocol.org/cascade#dispenseRequestValidityPeriodStart";
const VALIDITY_END: &str =
    "https://ns.cascadeprotocol.org/cascade#dispenseRequestValidityPeriodEnd";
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
const ELEMENT_NOT_READ: &str = fhirr4!("elementNotRead");
const DISPENSE_INTERVAL_NOT_CARRIED: &str = fhirr4!("dispenseIntervalNotCarried");
const INITIAL_FILL_NOT_CARRIED: &str = fhirr4!("initialFillNotCarried");
const DOSE_QUANTITY_NOT_CARRIED: &str =
    "https://ns.cascadeprotocol.org/adapter/fhir-r4/v1-draft#doseQuantityNotCarried";
const DOSE_UNIT_OUTSIDE_UCUM: &str =
    "https://ns.cascadeprotocol.org/adapter/fhir-r4/v1-draft#doseUnitCodeOutsideUcum";
const SUPPLY_DURATION_NOT_CARRIED: &str =
    "https://ns.cascadeprotocol.org/adapter/fhir-r4/v1-draft#expectedSupplyDurationNotCarried";
const SUPPLY_DURATION_BOUND: &str =
    "https://ns.cascadeprotocol.org/adapter/fhir-r4/v1-draft#expectedSupplyDurationBound";
const DISPENSE_REQUEST_QUANTITY_NOT_CARRIED: &str =
    "https://ns.cascadeprotocol.org/adapter/fhir-r4/v1-draft#dispenseRequestQuantityNotCarried";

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
        "dispense-request" => DispenseRequest::make,
        "dispensed-quantity" => DispensedQuantity::make,
        "dispense-performer" => DispensePerformer::make,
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

/// Where a Reference written in the Medication a resource names is read from.
fn scope_of_named<'a>(resource: &Value, ctx: &Ctx<'a>) -> Scope<'a> {
    let entry = reference(resource)
        .map(reference::unversioned)
        .filter(|target| !target.starts_with('#'))
        .and_then(|target| ctx.index.kept::<Medications>()?.one(target, ctx.index))
        .and_then(Scope::of_held);
    entry.unwrap_or_else(|| Scope::of(ctx))
}

/// A label: a concept's text, else the display of its first coding that has one and does not say
/// why a value is absent.
fn label(concept: Option<&Value>, ctx: &Ctx) -> Option<Term> {
    let concept = concept?;
    let said = |value: &Value| literal(value).filter(|_| !blank(value));
    member(concept, "text").and_then(said).or_else(|| {
        items(member(concept, "coding"))
            .iter()
            .filter(|coding| !says_absence(coding, ctx))
            .find_map(|coding| member(coding, "display").and_then(said))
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
/// - Whether it was prescribed or reported: a statement is `reportedUse`; a request is
///   `prescribed`, a reported one too, since its `intent` (1..1) makes it a request.
/// - For a request, whether its record is the primary one (`cascade:primarySource`): R4's
///   `reported[x]`, "captured as a secondary 'reported' record rather than as an original primary
///   source-of-truth record", says it is not where `reportedBoolean` is true or there is a
///   `reportedReference`, and that it is where `reportedBoolean` is false. It is a choice of one,
///   so both are refused and neither is read. Who reported it is not carried.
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
            "intent",
        ])
    }

    fn apply<'t>(&'t self, resource: &Value, pointer: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        match self.kind {
            Kind::Dispense => {}
            Kind::Statement => out.write(PRESCRIBED_OR_REPORTED, term::text("reportedUse")),
            Kind::Request => {
                out.write(PRESCRIBED_OR_REPORTED, term::text("prescribed"));
                write_primary_source(resource, pointer, out);
            }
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
        let stated = concept.and_then(|concept| member(concept, "text"));
        if let Some(stated) = stated.filter(|stated| blank(stated)) {
            let at = format!("{pointer}/medicationCodeableConcept/text");
            out.refuse(fhirr4!("elementNotRead"), &at, literal(stated));
        }
        let name = label(concept, ctx)
            .or_else(|| label(held.and_then(|held| member(held, "code")), ctx))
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
        if let Some(held) = held {
            let scope = scope_of_named(resource, ctx);
            write_product(held, pointer, true, scope, ctx, out);
        }
    }
}

/// A request's `reported[x]` as whether its record is the primary source, which is its reverse.
fn write_primary_source(request: &Value, pointer: &str, out: &mut Out) {
    let boolean = member(request, "reportedBoolean");
    let reference = member(request, "reportedReference");
    let primary = match (boolean, reference) {
        (Some(boolean), Some(reference)) => {
            let at = format!("{pointer}/reportedBoolean");
            out.refuse(REPORTED_BOTH_FORMS, &at, literal(boolean));
            out.refuse(
                REPORTED_BOTH_FORMS,
                &format!("{pointer}/reportedReference"),
                member(reference, "reference").and_then(literal),
            );
            None
        }
        (None, Some(_)) => Some(false),
        (boolean, None) => match boolean.and_then(as_text).as_deref() {
            Some("true") => Some(false),
            Some("false") => Some(true),
            _ => None,
        },
    };
    if let Some(primary) = primary {
        out.write(
            PRIMARY_SOURCE,
            term::typed(primary.to_string(), XSD_BOOLEAN),
        );
    }
}

/// **medication-held.** A Medication is no record. Where a reference of the document names it
/// and no other, each coding of its code that a medication would not carry is refused, as
/// `medication` refuses one, and what of its product is not carried; a Medication no reference
/// names is reported whole. Its product is written by `medication`, on the version that names it.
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
        Reads::Members(MEDICATION_MEMBERS)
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
        write_product(resource, pointer, false, Scope::of(ctx), ctx, out);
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
/// - Its text and its patient instruction, the node's own `dosageText` and
///   `dosagePatientInstructionText`; its sequence, a whole number.
/// - As needed: a Boolean, or a reason (each SNOMED CT coding as an IRI, any other as a literal
///   typed by its system, and the text), and a reason is never written beside the Boolean.
/// - Its timing's repeat: a frequency and its maximum, a period and its maximum, both whole
///   numbers above 0 or decimals, a period unit that is one of UCUM's seven units of time, a
///   count and its maximum (which needs the count), a duration with its unit and its maximum
///   (which needs the duration), an offset in minutes (which needs a when that is none of C, CM,
///   CD and CV), the events (`when`), times of day and days of the week. A timing's code, as a
///   route's, and its text; its events (`timing.event`), each a date typed by its precision.
/// - Its bounds, of the one form it states, a period, a duration or a range, in that order of
///   preference: the period's start and end, a time without seconds padded and kept as written
///   on a node under the dosage; a duration, or the bounds of a range, each a node under the
///   dosage, in a UCUM unit of time.
/// - Every route code: SNOMED CT's as an IRI, any other system's as a literal typed by it. Its
///   site and its method, each as text and codes as a route's, and each of its additional
///   instructions, a text and a code for each, not paired. A coding that says why a value is
///   absent is none of a site, a method, an additional instruction or a dose and rate type.
/// - Its `doseAndRate` entries typed ordered and those with no type: the type as codes, and
///   one dose and one rate combined from the entries, each a quantity or a range (a dose), or a
///   quantity, a ratio or a range (a rate), as nodes under the dosage. Where a typed and an
///   untyped entry both state the dose, or the rate, the typed one is carried and the untyped
///   one's is reported. A dose or a rate two entries state differently, by its written text, is
///   carried from neither, and each is reported; each entry of another type is reported. A dose or rate quantity with a comparator, a number that is no
///   decimal, or an unusable part of a ratio, is refused at the quantity. A unit's code outside
///   UCUM is refused at the code.
/// - Its maximum dose per period (a ratio), per administration and per lifetime.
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
            "patientInstruction",
            "asNeededBoolean",
            "asNeededCodeableConcept/coding/system",
            "asNeededCodeableConcept/coding/code",
            "asNeededCodeableConcept/text",
            "timing/event",
            "timing/code/coding/system",
            "timing/code/coding/code",
            "timing/code/text",
            "timing/repeat/boundsPeriod/start",
            "timing/repeat/boundsPeriod/end",
            "timing/repeat/boundsDuration/value",
            "timing/repeat/boundsDuration/unit",
            "timing/repeat/boundsDuration/system",
            "timing/repeat/boundsDuration/code",
            "timing/repeat/boundsDuration/comparator",
            "timing/repeat/boundsRange/low/value",
            "timing/repeat/boundsRange/low/unit",
            "timing/repeat/boundsRange/low/system",
            "timing/repeat/boundsRange/low/code",
            "timing/repeat/boundsRange/low/comparator",
            "timing/repeat/boundsRange/high/value",
            "timing/repeat/boundsRange/high/unit",
            "timing/repeat/boundsRange/high/system",
            "timing/repeat/boundsRange/high/code",
            "timing/repeat/boundsRange/high/comparator",
            "timing/repeat/frequency",
            "timing/repeat/frequencyMax",
            "timing/repeat/period",
            "timing/repeat/periodMax",
            "timing/repeat/periodUnit",
            "timing/repeat/count",
            "timing/repeat/countMax",
            "timing/repeat/duration",
            "timing/repeat/durationMax",
            "timing/repeat/durationUnit",
            "timing/repeat/when",
            "timing/repeat/offset",
            "timing/repeat/timeOfDay",
            "timing/repeat/dayOfWeek",
            "route/coding/system",
            "route/coding/code",
            "site/coding/system",
            "site/coding/code",
            "site/text",
            "method/coding/system",
            "method/coding/code",
            "method/text",
            "additionalInstruction/coding/system",
            "additionalInstruction/coding/code",
            "additionalInstruction/text",
            "doseAndRate/type/coding/system",
            "doseAndRate/type/coding/code",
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
            "doseAndRate/rateRange/low/value",
            "doseAndRate/rateRange/low/unit",
            "doseAndRate/rateRange/low/system",
            "doseAndRate/rateRange/low/code",
            "doseAndRate/rateRange/high/value",
            "doseAndRate/rateRange/high/unit",
            "doseAndRate/rateRange/high/system",
            "doseAndRate/rateRange/high/code",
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
            "maxDosePerLifetime/value",
            "maxDosePerLifetime/unit",
            "maxDosePerLifetime/system",
            "maxDosePerLifetime/code",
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
                write_text(&node, OWN_TEXT, text, out);
            }
            if let Some(text) = member(dosage, "patientInstruction").and_then(literal) {
                write_text(&node, PATIENT_INSTRUCTION_TEXT, text, out);
            }
            write_sequence(dosage, &node, &at, out);
            write_as_needed(dosage, &node, &at, ctx, out);
            let timing = member(dosage, "timing");
            let repeat = timing.and_then(|timing| member(timing, "repeat"));
            write_repeat(repeat, &node, &at, out);
            write_bounds(repeat, &node, &at, out);
            write_events_of(timing, &node, &at, out);
            let timing_code = timing.and_then(|timing| member(timing, "code"));
            write_codings(
                timing_code,
                &format!("{at}/timing/code"),
                (TIMING_CODE, TIMING_CODE_IN_OTHER_SYSTEM),
                &node,
                ctx,
                out,
            );
            write_concept_text(timing_code, TIMING_CODE_TEXT, &node, out);
            write_codings(
                member(dosage, "route"),
                &format!("{at}/route"),
                (ROUTE_CODE, ROUTE_CODE_IN_OTHER_SYSTEM),
                &node,
                ctx,
                out,
            );
            for (member_name, text, codes) in [
                ("site", SITE_TEXT, (SITE_CODE, SITE_CODE_IN_OTHER_SYSTEM)),
                (
                    "method",
                    METHOD_TEXT,
                    (METHOD_CODE, METHOD_CODE_IN_OTHER_SYSTEM),
                ),
            ] {
                let concept = member(dosage, member_name);
                write_concept_text(concept, text, &node, out);
                write_codings(
                    concept,
                    &format!("{at}/{member_name}"),
                    codes,
                    &node,
                    ctx,
                    out,
                );
            }
            for (nth, concept) in items(member(dosage, "additionalInstruction"))
                .iter()
                .enumerate()
            {
                write_concept_text(Some(concept), ADDITIONAL_INSTRUCTION_TEXT, &node, out);
                write_codings(
                    Some(concept),
                    &format!("{at}/additionalInstruction/{nth}"),
                    (
                        ADDITIONAL_INSTRUCTION_CODE,
                        ADDITIONAL_INSTRUCTION_CODE_IN_OTHER_SYSTEM,
                    ),
                    &node,
                    ctx,
                    out,
                );
            }
            write_doses(dosage, &node, &at, ctx, out);
            write_maximums(dosage, &node, &at, out);
        }
    }
}

/// A text a dosage states, where it is more than nothing.
fn write_text(node: &str, predicate: &'static str, text: Term, out: &mut Out) {
    if !matches!(&text, Term::Literal(held) if held.value().is_empty()) {
        out.write_on(Subject::Node(node.to_owned()), predicate, text);
    }
}

/// The text of a CodeableConcept as a text of the dosage.
fn write_concept_text(concept: Option<&Value>, predicate: &'static str, node: &str, out: &mut Out) {
    if let Some(text) = concept
        .and_then(|concept| member(concept, "text"))
        .and_then(literal)
    {
        write_text(node, predicate, text, out);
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
    // Whether a whole number of 1 or more was written.
    let whole = |name: &str, predicate: &'static str, out: &mut Out| -> bool {
        let Some(number) = of_repeat(name) else {
            return false;
        };
        match as_text(number).and_then(|written| read_whole_number(&written, 1)) {
            Some(number) => {
                out.write_on(on(), predicate, number);
                true
            }
            None => {
                out.refuse(NUMBER_NOT_CARRIED, &place(name), literal(number));
                false
            }
        }
    };
    whole("frequency", REPEAT_FREQUENCY, out);
    whole("frequencyMax", REPEAT_FREQUENCY_MAX, out);
    // A count max has a count (FHIR's tim-8).
    let counted = whole("count", COUNT, out);
    if counted {
        whole("countMax", COUNT_MAX, out);
    } else if let Some(max) = of_repeat("countMax") {
        out.refuse(NUMBER_NOT_CARRIED, &place("countMax"), literal(max));
    }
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
    let mut durated = false;
    match (
        duration.as_ref().filter(|read| !read.starts_with('-')),
        unit,
    ) {
        (Some(duration), Some(unit)) => {
            out.write_on(on(), DURATION, term::typed(duration, XSD_DECIMAL));
            out.write_on(on(), DURATION_UNIT, term::text(unit));
            durated = true;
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
    // A duration max has a duration (FHIR's tim-7), not negative as the duration is, in its unit.
    if let Some(max) = non_negative("durationMax", out) {
        if durated {
            out.write_on(on(), DURATION_MAX, term::typed(max, XSD_DECIMAL));
        } else {
            out.refuse(
                NUMBER_NOT_CARRIED,
                &place("durationMax"),
                of_repeat("durationMax").and_then(literal),
            );
        }
    }
    let whens = write_events(repeat, node, at, out);
    write_offset(repeat, &whens, node, at, out);
}

/// A dosage's offset, in minutes: a whole number from 0 to 2147483647 (FHIR's unsignedInt), with a
/// when that is carried and is none of C, CM, CD and CV (FHIR's tim-9).
fn write_offset(repeat: Option<&Value>, whens: &[&str], node: &str, at: &str, out: &mut Out) {
    let Some(offset) = repeat.and_then(|repeat| member(repeat, "offset")) else {
        return;
    };
    let written = as_text(offset);
    let number = written
        .as_deref()
        .and_then(|written| read_whole_number(written, 0).map(|read| (read, written)))
        .filter(|(_, written)| {
            written
                .trim_start_matches('0')
                .parse::<u64>()
                .map_or(written.bytes().all(|byte| byte == b'0'), |number| {
                    number <= 2_147_483_647
                })
        });
    let timed = !whens.is_empty()
        && !whens
            .iter()
            .any(|when| ["C", "CM", "CD", "CV"].contains(when));
    match number {
        Some((read, _)) if timed => out.write_on(Subject::Node(node.to_owned()), OFFSET, read),
        _ => out.refuse(
            NUMBER_NOT_CARRIED,
            &format!("{at}/timing/repeat/offset"),
            literal(offset),
        ),
    }
}

/// The events of daily living, times of the day and days of the week a dosage is taken at; the
/// events of daily living that were carried.
fn write_events<'a>(
    repeat: Option<&'a Value>,
    node: &str,
    at: &str,
    out: &mut Out,
) -> Vec<&'a str> {
    let on = || Subject::Node(node.to_owned());
    let listed = |name: &str| items(repeat.and_then(|repeat| member(repeat, name)));
    let place = |name: &str, nth: usize| format!("{at}/timing/repeat/{name}/{nth}");
    let mut whens = Vec::new();
    for (nth, event) in listed("when").iter().enumerate() {
        match event.as_str().filter(|event| EVENT_TIMING.contains(event)) {
            Some(event) => {
                whens.push(event);
                out.write_on(on(), WHEN, term::text(event));
            }
            None => out.refuse(VALUE_NOT_CARRIED, &place("when", nth), literal(event)),
        }
    }
    let events = !whens.is_empty();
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
    whens
}

/// The specific times a dosage is taken at (`timing.event`), each a date or dateTime typed by its
/// precision. A time written short of the second is padded and what was written kept, unless the
/// dosage states more than one event: a padded time names the property and not one of its values,
/// so such a time is refused.
fn write_events_of(timing: Option<&Value>, node: &str, at: &str, out: &mut Out) {
    let listed = items(timing.and_then(|timing| member(timing, "event")));
    let read = |event: &Value| event.as_str().and_then(read_date);
    let several = listed.iter().filter(|event| read(event).is_some()).count() > 1;
    for (nth, event) in listed.iter().enumerate() {
        let place = format!("{at}/timing/event/{nth}");
        if several && read(event).is_some_and(|(_, padded)| padded) {
            out.refuse(DATE_NOT_CARRIED, &place, literal(event));
        } else {
            write_date_on(node, EVENT, event, &place, out);
        }
    }
}

/// A dosage's bounds, of the one form it states: a period (its start and end), a duration or a
/// range of durations, FHIR's `bounds[x]`, which is one of them. Each form after the first is
/// refused, holding what it states first. A form that is empty, or refused whole, is not the one
/// carried.
fn write_bounds(repeat: Option<&Value>, node: &str, at: &str, out: &mut Out) {
    let of_repeat = |name: &str| repeat.and_then(|repeat| member(repeat, name));
    let period = of_repeat("boundsPeriod").filter(|period| {
        ["start", "end"]
            .iter()
            .any(|side| member(period, side).is_some())
    });
    let duration = of_repeat("boundsDuration").filter(|duration| first_stated(duration).is_some());
    let range = of_repeat("boundsRange").filter(|range| {
        ["low", "high"]
            .iter()
            .any(|side| member(range, side).is_some())
    });
    let mut carried = false;
    for (name, form) in [
        ("boundsPeriod", period),
        ("boundsDuration", duration),
        ("boundsRange", range),
    ] {
        let Some(form) = form else {
            continue;
        };
        let form_at = format!("{at}/timing/repeat/{name}");
        if carried {
            let holding = match name {
                "boundsDuration" => first_stated(form).and_then(literal),
                "boundsPeriod" => ["start", "end"]
                    .iter()
                    .find_map(|side| member(form, side))
                    .and_then(literal),
                _ => held_in(form),
            };
            out.refuse(VALUE_NOT_CARRIED, &form_at, holding);
            continue;
        }
        let written = match name {
            "boundsPeriod" => {
                let mut written = false;
                for (side, property) in [("start", BOUNDS_START), ("end", BOUNDS_END)] {
                    if let Some(when) = member(form, side) {
                        written |=
                            write_date_on(node, property, when, &format!("{form_at}/{side}"), out);
                    }
                }
                written
            }
            "boundsDuration" => write_time_quantity(
                BOUNDS_DURATION,
                "bounds-duration",
                form,
                false,
                node,
                &form_at,
                out,
            ),
            _ => {
                let mut written = false;
                for (side, link, key) in [
                    ("low", BOUNDS_RANGE_LOW, "bounds-range-low"),
                    ("high", BOUNDS_RANGE_HIGH, "bounds-range-high"),
                ] {
                    if let Some(bound) = member(form, side) {
                        let bound_at = format!("{form_at}/{side}");
                        written |=
                            write_time_quantity(link, key, bound, true, node, &bound_at, out);
                    }
                }
                written
            }
        };
        carried = written;
    }
}

/// UCUM's units of time: the second with each metric prefix, and the minute, hour, day, week,
/// month and year with their calendar variants.
pub(crate) fn is_ucum_time(code: &str) -> bool {
    const PREFIXES: [&str; 21] = [
        "", "Y", "Z", "E", "P", "T", "G", "M", "k", "h", "da", "d", "c", "m", "u", "n", "p", "f",
        "a", "z", "y",
    ];
    const OTHERS: [&str; 12] = [
        "min", "h", "d", "wk", "mo", "a", "mo_j", "mo_g", "mo_s", "a_j", "a_g", "a_t",
    ];
    OTHERS.contains(&code)
        || code
            .strip_suffix('s')
            .is_some_and(|prefix| PREFIXES.contains(&prefix))
}

/// A quantity of a dosage that is a length of time (FHIR's Duration, drt-1: a code, and it of
/// UCUM's units of time) as a node under it. One that is not is refused at the quantity, holding
/// the value that stopped it.
fn write_time_quantity(
    link: &'static str,
    key: &str,
    quantity: &Value,
    simple: bool,
    node: &str,
    at: &str,
    out: &mut Out,
) -> bool {
    let timed = quantity::ucum(quantity)
        .and_then(Value::as_str)
        .is_some_and(is_ucum_time);
    match quantity::carried(quantity, simple) {
        Some(read) if timed => {
            put_quantity(link, key, quantity, &read, node, at, out);
            true
        }
        _ => {
            refuse_quantity(quantity, at, out);
            false
        }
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
) -> bool {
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
            true
        }
        None => {
            out.refuse(DATE_NOT_CARRIED, place, literal(when));
            false
        }
    }
}

/// Every coding of a CodeableConcept as a code of the dosage: SNOMED CT's as an IRI under the
/// first predicate, any other system's as a literal typed by it under the second. A coding in a
/// system that says why a value is absent is refused, as the codings of an allergy are: a dosage's
/// route, timing code, as-needed reason, site, method and additional instruction state a thing,
/// never why they state none. Whether any was written.
fn write_codings(
    concept: Option<&Value>,
    concept_at: &str,
    codes: (&'static str, &'static str),
    node: &str,
    ctx: &Ctx,
    out: &mut Out,
) -> bool {
    write_codings_absent(
        concept,
        concept_at,
        codes,
        Some(ABSENT_REASON_NOT_CARRIED),
        node,
        ctx,
        out,
    )
}

fn write_codings_absent(
    concept: Option<&Value>,
    concept_at: &str,
    (snomed, other): (&'static str, &'static str),
    absent: Option<&str>,
    node: &str,
    ctx: &Ctx,
    out: &mut Out,
) -> bool {
    let on = || Subject::Node(node.to_owned());
    let mut written = false;
    let codings = items(concept.and_then(|concept| member(concept, "coding")));
    for (nth, coding) in codings.iter().enumerate() {
        written |= write_coding(
            coding,
            &format!("{concept_at}/coding/{nth}"),
            &CodingTo {
                iri: snomed,
                other,
                only: Some(SNOMED),
                gap: CODING_NOT_CARRIED,
                absent,
            },
            &on,
            ctx,
            out,
        );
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

/// What a quantity, a range or a ratio states, as one text to compare: its numbers as written,
/// so "1.0" and "1" are two statements.
fn stated(of: &Value) -> String {
    match of {
        Value::Object(members) => {
            let mut parts: Vec<String> = ["comparator", "unit", "system", "code"]
                .iter()
                .filter_map(|name| {
                    members
                        .get(*name)
                        .and_then(as_text)
                        .map(|held| format!("{name}={held}"))
                })
                .collect();
            if let Some(number) = members.get("value").and_then(as_text) {
                parts.push(format!("value={number}"));
            }
            for side in ["low", "high", "numerator", "denominator"] {
                if let Some(part) = members.get(side) {
                    parts.push(format!("{side}=({})", stated(part)));
                }
            }
            parts.join(",")
        }
        other => other.to_string(),
    }
}

/// An entry's dose, or its rate: the one of `forms` it states, with what it states.
fn form_of<'v>(entry: &'v Value, forms: &[&'static str]) -> Option<(&'static str, &'v Value)> {
    forms
        .iter()
        .find_map(|name| member(entry, name).map(|held| (*name, held)))
}

/// A dosage's `doseAndRate`. FHIR's entries each have a type, and an entry with none is ordered.
/// The typed entries carried are those typed ordered (the first's kind); each other typed entry,
/// a calculated one say, is reported whole. An entry with no type is carried element by element:
/// its dose, or its rate, is carried unless a typed entry carried states that element, and then
/// the typed one is carried and the untyped one's is reported at it.
/// Among the entries that carry an element, one dose and one rate are combined: what each states
/// is combined, and one stated by two entries differently, by its written text, is carried from
/// neither and reported at each. A dose is a quantity or a range; a rate is a quantity, a ratio
/// or a range.
fn write_doses(dosage: &Value, node: &str, at: &str, ctx: &Ctx, out: &mut Out) {
    let entries = items(member(dosage, "doseAndRate"));
    let untyped = |entry: &Value| member(entry, "type").is_none();
    let mut typed = Vec::new();
    let mut loose = Vec::new();
    for (nth, entry) in entries.iter().enumerate() {
        let entry_at = format!("{at}/doseAndRate/{nth}");
        if untyped(entry) {
            loose.push((entry, entry_at));
        } else if is_ordered(entry) {
            typed.push((entry, entry_at));
        } else {
            out.refuse(DOSE_AND_RATE_NOT_CARRIED, &entry_at, type_code(entry));
        }
    }
    const DOSES: [&str; 2] = ["doseQuantity", "doseRange"];
    const RATES: [&str; 3] = ["rateQuantity", "rateRatio", "rateRange"];
    // The places of the entries whose dose or rate the dosage carries.
    let mut carriers = HashSet::new();
    for forms in [DOSES.as_slice(), RATES.as_slice()] {
        let by_type = stating_in(&typed, forms);
        let by_none = stating_in(&loose, forms);
        let stating = if by_type.is_empty() {
            by_none
        } else {
            for (entry, entry_at, _, _) in &by_none {
                refuse_forms(entry, entry_at, forms, out);
            }
            by_type
        };
        let Some((entry, entry_at, _, held)) = stating.first() else {
            continue;
        };
        let alike = stating
            .iter()
            .all(|(_, _, name, other)| *name == stating[0].2 && stated(other) == stated(held));
        if alike {
            if write_form(entry, entry_at, forms, node, out) {
                carriers.extend(stating.iter().map(|(_, at, _, _)| at.clone()));
            }
            for (other, other_at, first, _) in &stating[1..] {
                for name in forms.iter().filter(|name| *name != first) {
                    if let Some(held) = member(other, name) {
                        refuse_other_form(held, &format!("{other_at}/{name}"), out);
                    }
                }
            }
        } else {
            for (entry, entry_at, _, _) in &stating {
                refuse_forms(entry, entry_at, forms, out);
            }
        }
    }
    // A type is the kind of a dose or rate that is carried. An entry that states neither is told
    // whole, its type with it; one whose dose or rate is not carried is told there.
    for (entry, entry_at) in &typed {
        if carriers.contains(entry_at) {
            write_codings_absent(
                member(entry, "type"),
                &format!("{entry_at}/type"),
                (DOSE_RATE_TYPE_CODE, DOSE_RATE_TYPE_CODE_IN_OTHER_SYSTEM),
                Some(ABSENT_REASON_NOT_CARRIED),
                node,
                ctx,
                out,
            );
        } else if form_of(entry, &DOSES).is_none() && form_of(entry, &RATES).is_none() {
            out.refuse(DOSE_AND_RATE_NOT_CARRIED, entry_at, type_code(entry));
        }
    }
}

/// The first code of a `doseAndRate` entry's type, for a gap to hold.
fn type_code(entry: &Value) -> Option<Term> {
    let codings = member(entry, "type").and_then(|kind| member(kind, "coding"));
    items(codings)
        .iter()
        .find_map(|coding| member(coding, "code"))
        .and_then(literal)
}

/// Every form of a dose, or of a rate, that an entry states, where none of them is carried.
fn refuse_forms(entry: &Value, entry_at: &str, forms: &[&str], out: &mut Out) {
    for name in forms {
        if let Some(held) = member(entry, name) {
            let at = format!("{entry_at}/{name}");
            out.refuse(DOSE_AND_RATE_NOT_CARRIED, &at, whole_value(held));
        }
    }
}

/// What a dose or a rate states as one value: a quantity as its comparator, number and unit
/// (else code), a range as its bounds and unit, a ratio as its two quantities; else the first
/// thing it states.
fn whole_value(held: &Value) -> Option<Term> {
    let quantity = |of: &Value| {
        let number = quantity::written(of)?;
        let comparator = member(of, "comparator")
            .and_then(as_text)
            .unwrap_or_default();
        Some(
            match member(of, "unit")
                .or_else(|| member(of, "code"))
                .and_then(as_text)
            {
                Some(unit) => format!("{comparator}{number} {unit}"),
                None => format!("{comparator}{number}"),
            },
        )
    };
    let ratio = || {
        let part = |name| member(held, name).and_then(quantity);
        Some(format!("{}/{}", part("numerator")?, part("denominator")?))
    };
    quantity(held)
        .or_else(|| quantity::bounds_as_written(member(held, "low"), member(held, "high")))
        .or_else(ratio)
        .map(term::text)
        .or_else(|| held_in(held))
        .or_else(|| first_stated(held).and_then(literal))
}

/// A form stated beside the one that is carried.
fn refuse_other_form(held: &Value, at: &str, out: &mut Out) {
    out.refuse(
        DOSE_QUANTITY_NOT_CARRIED,
        at,
        held_in(held).or_else(|| first_stated(held).and_then(literal)),
    );
}

/// The entries among `of` that state a dose, or a rate: each with its place, the form and what it holds.
fn stating_in<'v>(
    of: &[(&'v Value, String)],
    forms: &[&'static str],
) -> Vec<(&'v Value, String, &'static str, &'v Value)> {
    of.iter()
        .filter_map(|(entry, entry_at)| {
            form_of(entry, forms).map(|(name, held)| (*entry, entry_at.clone(), name, held))
        })
        .collect()
}

/// The dose or the rate one `doseAndRate` entry states: of its `forms`, the first it states is
/// carried, and each other is reported, never carried beside it.
fn write_form(
    entry: &Value,
    entry_at: &str,
    forms: &[&'static str],
    node: &str,
    out: &mut Out,
) -> bool {
    let Some((first, _)) = form_of(entry, forms) else {
        return false;
    };
    let mut wrote = false;
    for name in forms {
        let Some(held) = member(entry, name) else {
            continue;
        };
        let form_at = format!("{entry_at}/{name}");
        if *name != first {
            refuse_other_form(held, &form_at, out);
            continue;
        }
        wrote = match *name {
            "doseQuantity" => {
                write_quantity(DOSE_QUANTITY, "dose-quantity", held, node, &form_at, out)
            }
            "rateQuantity" => {
                write_quantity(RATE_QUANTITY, "rate-quantity", held, node, &form_at, out)
            }
            "doseRange" => write_range(
                [
                    (DOSE_RANGE_LOW, "dose-range-low"),
                    (DOSE_RANGE_HIGH, "dose-range-high"),
                ],
                held,
                node,
                &form_at,
                out,
            ),
            "rateRange" => write_range(
                [
                    (RATE_RANGE_LOW, "rate-range-low"),
                    (RATE_RANGE_HIGH, "rate-range-high"),
                ],
                held,
                node,
                &form_at,
                out,
            ),
            _ => write_ratio(
                (RATE_RATIO_NUMERATOR, "rate-ratio-numerator"),
                (RATE_RATIO_DENOMINATOR, "rate-ratio-denominator"),
                held,
                node,
                &form_at,
                out,
            ),
        }
    }
    wrote
}

/// The bounds of a range, each a quantity node under the dosage with no comparator.
fn write_range(
    [low, high]: [(&'static str, &str); 2],
    range: &Value,
    node: &str,
    at: &str,
    out: &mut Out,
) -> bool {
    let mut wrote = false;
    for (side, (link, key)) in [("low", low), ("high", high)] {
        if let Some(bound) = member(range, side) {
            wrote |= write_quantity(link, key, bound, node, &format!("{at}/{side}"), out);
        }
    }
    wrote
}

/// A dosage's maximum dose per period, a ratio, and per administration and per lifetime, each a quantity.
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
    if let Some(quantity) = member(dosage, "maxDosePerLifetime") {
        write_quantity(
            MAX_LIFETIME,
            "max-dose-per-lifetime",
            quantity,
            node,
            &format!("{at}/maxDosePerLifetime"),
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
) -> bool {
    let Some(read) = quantity::carried(quantity, true) else {
        refuse_quantity(quantity, at, out);
        return false;
    };
    put_quantity(link, key, quantity, &read, node, at, out);
    true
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
) -> bool {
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
            true
        }
        _ => {
            for name in ["numerator", "denominator"] {
                if let Some(quantity) = part(name) {
                    refuse_quantity(quantity, &format!("{at}/{name}"), out);
                }
            }
            false
        }
    }
}

/// **dispense-request.** A request's `dispenseRequest`, one node of the version under
/// `cascade:dispenseRequest`, holding what of these it gives: `numberOfRepeatsAllowed`, a whole
/// number; the start and end of its validity period, each a date; its expected supply duration,
/// a quantity node only in one of UCUM's seven units of time; and `dispenseRequestQuantity`, a
/// quantity node as **dispensed-quantity** reads one, which may state no comparator. A dispense
/// request that gives nothing carried is no node.
struct DispenseRequest;

impl DispenseRequest {
    fn make(_: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(DispenseRequest))
    }
}

impl Rule for DispenseRequest {
    fn reads(&self) -> Reads<'_> {
        Reads::Members(&[
            "numberOfRepeatsAllowed",
            "validityPeriod/start",
            "validityPeriod/end",
            "expectedSupplyDuration/value",
            "expectedSupplyDuration/comparator",
            "expectedSupplyDuration/unit",
            "expectedSupplyDuration/system",
            "expectedSupplyDuration/code",
            "quantity/value",
            "quantity/comparator",
            "quantity/unit",
            "quantity/system",
            "quantity/code",
            "dispenseInterval/value",
            "dispenseInterval/comparator",
            "dispenseInterval/unit",
            "dispenseInterval/system",
            "dispenseInterval/code",
            "initialFill/duration/value",
            "initialFill/duration/comparator",
            "initialFill/duration/unit",
            "initialFill/duration/system",
            "initialFill/duration/code",
            "initialFill/quantity/value",
            "initialFill/quantity/comparator",
            "initialFill/quantity/unit",
            "initialFill/quantity/system",
            "initialFill/quantity/code",
            "performer/reference",
            "performer/display",
            "performer/type",
        ])
    }

    fn apply<'t>(&'t self, request: &Value, pointer: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        if !is_element(request, pointer, ELEMENT_NOT_READ, out) {
            return;
        }
        let node = format!("dispense-request:{pointer}");
        let mut wrote = false;
        if let Some(repeats) = member(request, "numberOfRepeatsAllowed") {
            if let Some(written) = as_text(repeats) {
                match read_whole_number(&written, 0) {
                    Some(number) => {
                        out.write_on(Subject::Node(node.clone()), NUMBER_OF_REPEATS, number);
                        wrote = true;
                    }
                    None => out.refuse(
                        NUMBER_NOT_CARRIED,
                        &format!("{pointer}/numberOfRepeatsAllowed"),
                        literal(repeats),
                    ),
                }
            }
        }
        if let Some(period) = member(request, "validityPeriod") {
            for (side, property) in [("start", VALIDITY_START), ("end", VALIDITY_END)] {
                if let Some(when) = member(period, side) {
                    let at = format!("{pointer}/validityPeriod/{side}");
                    wrote |= write_date_on(&node, property, when, &at, out);
                }
                let at = format!("{pointer}/validityPeriod/_{side}");
                let stated = member(period, side).is_some();
                if let Some(element) = member(period, &format!("_{side}")) {
                    wrote |= write_absence(&node, property, element, stated, &at, ctx, out);
                }
            }
        }
        if let Some(duration) = member(request, "expectedSupplyDuration") {
            let at = format!("{pointer}/expectedSupplyDuration");
            wrote |= write_supply_duration(&node, duration, &at, out);
        }
        if let Some(quantity) = member(request, "quantity") {
            let at = format!("{pointer}/quantity");
            let to = QuantityNode {
                subject: Subject::Node(node.clone()),
                predicate: DISPENSE_REQUEST_QUANTITY,
                gap: DISPENSE_REQUEST_QUANTITY_NOT_CARRIED,
                node: format!("{node}/quantity"),
                time_only: false,
            };
            wrote |= write_quantity_node(to, quantity, &at, out);
        }
        if let Some(interval) = member(request, "dispenseInterval") {
            let at = format!("{pointer}/dispenseInterval");
            wrote |= write_interval(&node, interval, &at, out);
        }
        if let Some(fill) = member(request, "initialFill") {
            let at = format!("{pointer}/initialFill");
            wrote |= write_initial_fill(&node, fill, &at, out);
        }
        if let Some(performer) = member(request, "performer") {
            let how = How {
                predicate: cascade!("intendedDispenser"),
                actor: None,
                types: None,
                organization: true,
            };
            let at = format!("{pointer}/performer");
            let on = Subject::Node(node.clone());
            let scope = Scope::of(ctx);
            wrote |= write_participant(performer, &at, &how, &on, scope, false, ctx, out);
        }
        if wrote {
            out.write_on(Subject::Version, DISPENSE_REQUEST, Object::Node(node));
        }
    }
}

/// A dispense request's minimum interval between dispenses, a quantity node of the request, only
/// in a UCUM unit of time. Whether it was written.
fn write_interval<'t>(request: &str, interval: &Value, at: &str, out: &mut Out<'_, 't>) -> bool {
    if !is_element(interval, at, DISPENSE_INTERVAL_NOT_CARRIED, out) {
        return false;
    }
    let timed = quantity::ucum(interval)
        .and_then(Value::as_str)
        .is_some_and(is_ucum_time);
    if !timed {
        let held = first_stated(interval).and_then(literal);
        out.refuse(DISPENSE_INTERVAL_NOT_CARRIED, at, held);
        return false;
    }
    let to = QuantityNode {
        subject: Subject::Node(request.to_owned()),
        predicate: cascade!("dispenseInterval"),
        gap: DISPENSE_INTERVAL_NOT_CARRIED,
        node: format!("{request}/interval"),
        time_only: false,
    };
    write_quantity_node(to, interval, at, out)
}

/// A dispense request's first fill, one node of the request: how long it is expected to last, in
/// one of UCUM's seven units of time, and how much is supplied, each where it is stated. Whether
/// the node was written.
fn write_initial_fill<'t>(request: &str, fill: &Value, at: &str, out: &mut Out<'_, 't>) -> bool {
    if !is_element(fill, at, INITIAL_FILL_NOT_CARRIED, out) {
        return false;
    }
    let node = format!("{request}/initial-fill");
    let mut wrote = false;
    for (name, predicate, time_only) in [
        ("duration", cascade!("initialFillDuration"), true),
        ("quantity", cascade!("initialFillQuantity"), false),
    ] {
        let Some(quantity) = member(fill, name) else {
            continue;
        };
        let at = format!("{at}/{name}");
        if is_element(quantity, &at, INITIAL_FILL_NOT_CARRIED, out) {
            let to = QuantityNode {
                subject: Subject::Node(node.clone()),
                predicate,
                gap: INITIAL_FILL_NOT_CARRIED,
                node: format!("{node}/{name}"),
                time_only,
            };
            wrote |= write_quantity_node(to, quantity, &at, out);
        }
    }
    if wrote {
        let link = cascade!("initialFill");
        out.write_on(Subject::Node(request.to_owned()), link, Object::Node(node));
    }
    wrote
}

/// Why a node has no value for `property`: the data-absent-reason on the primitive's `element`, a
/// node under it. A reason its system does not define, one beside a `stated` value and any after
/// the first is refused. Whether it was written.
pub(crate) fn write_absence<'t>(
    node: &str,
    property: &'t str,
    element: &Value,
    stated: bool,
    at: &str,
    ctx: &Ctx,
    out: &mut Out<'_, 't>,
) -> bool {
    let extensions = items(member(element, "extension"));
    let is_reason = |extension: &Value| {
        text(extension, "url") == Some(DATA_ABSENT_REASON_EXTENSION)
            && member(extension, "valueCode").is_some()
    };
    let mut written = false;
    for (place, extension) in extensions.iter().enumerate() {
        let Some(code) = member(extension, "valueCode").filter(|_| is_reason(extension)) else {
            continue;
        };
        let reason = as_text(code)
            .and_then(|code| ctx.codes.code_iri(DATA_ABSENT_REASON, &code))
            .filter(|reason| !stated && !written && ctx.codes.is_absent_reason(reason));
        let Some(reason) = reason else {
            out.refuse(
                ABSENT_REASON_NOT_CARRIED,
                &format!("{at}/extension/{place}/valueCode"),
                literal(code),
            );
            continue;
        };
        let kept = format!("{node}-absent-{}", write::local(property));
        let on = || Subject::Node(kept.clone());
        out.write_on(
            Subject::Node(node.to_owned()),
            VALUE_ABSENT_FOR_REASON,
            Object::Node(kept.clone()),
        );
        out.write_on(on(), ABSENT_VALUE_PROPERTY, term::iri(property));
        out.write_on(on(), ABSENT_REASON_CODE, term::iri(reason));
        written = true;
    }
    // Only where every extension is a reason: what is read is told by member names, so reading
    // one would hide the others.
    if extensions.iter().all(is_reason) {
        out.carried(&format!("{at}/extension"));
    }
    written
}

/// A dispense request's expected supply duration, a quantity node of the request: only in one of
/// UCUM's seven units of time, with a number, and with its comparator where it is one of R4's
/// four. One that is none of these is refused at the duration, holding the value that stopped
/// it. A comparator is also refused at the comparator, since no end can be read from a bound.
/// Whether it was written.
fn write_supply_duration<'t>(
    request: &str,
    quantity: &Value,
    pointer: &str,
    out: &mut Out<'_, 't>,
) -> bool {
    let node = format!("{request}/expected-supply-duration");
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
            Subject::Node(request.to_owned()),
            EXPECTED_SUPPLY_DURATION,
            Object::Node(node.clone()),
        );
        let written = quantity::written(quantity).unwrap_or_default();
        let comparator = comparator.and_then(as_text);
        quantity::write(
            &node,
            quantity,
            &written,
            &canonical,
            comparator.as_deref(),
            out,
        );
        return true;
    }
    false
}

/// **dispensed-quantity.** A quantity of a dispense or of a vaccine's dose, a node of the version keyed by the row's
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
        Reads::Members(&["value", "unit", "system", "code", "comparator"])
    }

    fn apply<'t>(&'t self, quantity: &Value, pointer: &str, _: &Ctx, out: &mut Out<'_, 't>) {
        let to = QuantityNode {
            subject: Subject::Version,
            predicate: &self.predicate,
            gap: &self.gap,
            node: self.node.clone(),
            time_only: self.time_only,
        };
        write_quantity_node(to, quantity, pointer, out);
    }
}

/// Where a quantity node is linked from and under which predicate, its key, the gap it is
/// refused under, and whether only a unit of time will do.
struct QuantityNode<'t, 'g> {
    subject: Subject,
    predicate: &'t str,
    gap: &'g str,
    node: String,
    time_only: bool,
}

/// Writes a quantity as **dispensed-quantity** says, or refuses it. Whether it was written.
fn write_quantity_node<'t>(
    to: QuantityNode<'t, '_>,
    quantity: &Value,
    pointer: &str,
    out: &mut Out<'_, 't>,
) -> bool {
    let of = |name: &str| member(quantity, name);
    let in_ucum = of("system").and_then(Value::as_str) == Some(UCUM) && of("code").is_some();
    let is_time = of("code")
        .and_then(Value::as_str)
        .is_some_and(|code| TIME_UNITS.contains(&code));
    let unit_read = !to.time_only || (in_ucum && is_time);
    let read =
        quantity::written(quantity).and_then(|written| Some((read_decimal(&written)?, written)));
    match read.filter(|_| unit_read && of("comparator").is_none()) {
        Some((canonical, written)) => {
            out.write_on(to.subject, to.predicate, Object::Node(to.node.clone()));
            quantity::write(&to.node, quantity, &written, &canonical, None, out);
            if let Some(code) = of("code").filter(|_| !to.time_only && !in_ucum) {
                out.refuse(
                    DOSE_UNIT_OUTSIDE_UCUM,
                    &format!("{pointer}/code"),
                    literal(code),
                );
            }
            true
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
            let says_anything = first(&["comparator", "value", "code", "unit", "system"]).is_some();
            if says_anything {
                out.refuse(to.gap, pointer, holding.and_then(literal));
            }
            false
        }
    }
}

/// **dispense-performer.** A dispense is attributed to the one organization its performers'
/// actors name, as a lab result is by its performers (**organization-reference**): a dispense
/// states at most one, so none where the actors name more than one. Who took part is each
/// performer's participant node.
struct DispensePerformer;

impl DispensePerformer {
    fn make(_: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(DispensePerformer))
    }
}

impl Rule for DispensePerformer {
    fn reads(&self) -> Reads<'_> {
        Reads::Members(&["actor/reference"])
    }

    fn apply<'t>(&'t self, performers: &Value, _: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let references: Vec<&str> = items(Some(performers))
            .iter()
            .filter_map(|performer| text(member(performer, "actor")?, "reference"))
            .collect();
        attribute_to_one_organization(&references, ctx, out);
    }
}
