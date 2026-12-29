//! The rules of a medication: a request, a statement of use, a dispense, and the Medication one
//! of them names by reference.

use crate::values::read_date;
use crate::{contained, quantity, reference, text, top_of, COMPARATORS, SNOMED, UCUM, XSD_DECIMAL};
use cascade_convert::rules::{as_text, items, member, ndc_digits, read_decimal, read_whole_number};
use cascade_convert::term::{self, Term};
use cascade_convert::{
    literal, Ctx, Finding, Held, Index, Make, Merged, Object, Out, Params, Reads, Rule, Subject,
};
use serde_json::Value;
use std::collections::{HashMap, HashSet};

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
const DOSAGE_REPEATED: &str =
    "https://ns.cascadeprotocol.org/adapter/fhir-r4/v1-draft#medicationDosageRepeated";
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
/// - The first dosage's text is the version's dosage instruction; a later one's is refused.
/// - Its timing's repeat: a frequency of digits above 0, a period that is a decimal, and a
///   period unit that is one of UCUM's seven units of time.
/// - Its bounds period's start and end, a time without seconds padded and kept as written on a
///   node under the dosage.
/// - Every route code: SNOMED CT's as an IRI, any other system's as a literal typed by it.
/// - Its first dose quantity, a node under the dosage, where it has a number and no
///   comparator; its unit's code outside UCUM is refused at the code. A later dose quantity,
///   and one not carried, is refused at the quantity.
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
            "timing/repeat/boundsPeriod/start",
            "timing/repeat/boundsPeriod/end",
            "timing/repeat/frequency",
            "timing/repeat/period",
            "timing/repeat/periodUnit",
            "route/coding/system",
            "route/coding/code",
            "doseAndRate/doseQuantity/value",
            "doseAndRate/doseQuantity/unit",
            "doseAndRate/doseQuantity/system",
            "doseAndRate/doseQuantity/code",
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
            if let Some(text) = member(dosage, "text") {
                match (place, literal(text)) {
                    (0, Some(text)) => out.write_on(Subject::Version, DOSAGE_TEXT, text),
                    (_, holding) => out.refuse(DOSAGE_REPEATED, &format!("{at}/text"), holding),
                }
            }
            let repeat = member(dosage, "timing").and_then(|timing| member(timing, "repeat"));
            write_repeat(repeat, &node, &at, out);
            write_bounds(repeat, &node, &at, out);
            write_routes(dosage, &node, &at, ctx, out);
            write_doses(dosage, &node, &at, out);
        }
    }
}

/// A dosage's repeat: how often, over what period, in which unit of time.
fn write_repeat(repeat: Option<&Value>, node: &str, at: &str, out: &mut Out) {
    let on = || Subject::Node(node.to_owned());
    let of_repeat = |name: &str| repeat.and_then(|repeat| member(repeat, name));
    if let Some(frequency) = of_repeat("frequency") {
        let read = as_text(frequency).and_then(|written| read_whole_number(&written, 1));
        match read {
            Some(number) => out.write_on(on(), REPEAT_FREQUENCY, number),
            None => out.refuse(
                NUMBER_NOT_CARRIED,
                &format!("{at}/timing/repeat/frequency"),
                literal(frequency),
            ),
        }
    }
    if let Some(period) = of_repeat("period") {
        match as_text(period).and_then(|written| read_decimal(&written)) {
            Some(number) => {
                out.write_on(on(), REPEAT_PERIOD, term::typed(number, XSD_DECIMAL));
            }
            None => out.refuse(
                NUMBER_NOT_CARRIED,
                &format!("{at}/timing/repeat/period"),
                literal(period),
            ),
        }
    }
    if let Some(unit) = of_repeat("periodUnit") {
        match unit.as_str().filter(|unit| TIME_UNITS.contains(unit)) {
            Some(unit) => out.write_on(on(), REPEAT_PERIOD_UNIT, term::text(unit)),
            None => out.refuse(
                PERIOD_UNIT_NOT_CARRIED,
                &format!("{at}/timing/repeat/periodUnit"),
                literal(unit),
            ),
        }
    }
}

/// The start and end of a dosage's bounds period.
fn write_bounds(repeat: Option<&Value>, node: &str, at: &str, out: &mut Out) {
    let on = || Subject::Node(node.to_owned());
    let of_repeat = |name: &str| repeat.and_then(|repeat| member(repeat, name));
    for (side, property) in [("start", BOUNDS_START), ("end", BOUNDS_END)] {
        let Some(when) = of_repeat("boundsPeriod").and_then(|bounds| member(bounds, side)) else {
            continue;
        };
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
                    let place = format!("{at}/timing/repeat/boundsPeriod/{side}");
                    out.refuse(DATE_NOT_CARRIED, &place, Some(written));
                }
            }
        }
    }
}

/// Every code of a dosage's route.
fn write_routes(dosage: &Value, node: &str, at: &str, ctx: &Ctx, out: &mut Out) {
    let on = || Subject::Node(node.to_owned());
    let routes = items(member(dosage, "route").and_then(|route| member(route, "coding")));
    for (nth, coding) in routes.iter().enumerate() {
        let (system_written, code_written) = (member(coding, "system"), member(coding, "code"));
        if system_written.is_none() && code_written.is_none() {
            continue;
        }
        let system = system_written
            .and_then(Value::as_str)
            .and_then(|system| ctx.codes.read(system));
        let code = code_written.and_then(as_text).unwrap_or_default();
        let code = code.trim();
        let coding_at = format!("{at}/route/coding/{nth}");
        match &system {
            Some(system) if !code.is_empty() => {
                let iri = ctx
                    .codes
                    .code_iri(system, code)
                    .filter(|_| system == SNOMED);
                match iri {
                    Some(iri) => out.write_on(on(), ROUTE_CODE, term::iri(iri)),
                    None => out.write_on(
                        on(),
                        ROUTE_CODE_IN_OTHER_SYSTEM,
                        term::typed(code, system.clone()),
                    ),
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
}

/// A dosage's first dose quantity; each other, and one not carried, is refused.
fn write_doses(dosage: &Value, node: &str, at: &str, out: &mut Out) {
    let on = || Subject::Node(node.to_owned());
    let mut first = true;
    for (nth, rate) in items(member(dosage, "doseAndRate")).iter().enumerate() {
        let Some(quantity) = member(rate, "doseQuantity") else {
            continue;
        };
        let dose_at = format!("{at}/doseAndRate/{nth}/doseQuantity");
        let of = |name: &str| member(quantity, name);
        let read = quantity::written(quantity)
            .and_then(|written| Some((read_decimal(&written)?, written)));
        match read.filter(|_| first && of("comparator").is_none()) {
            Some((canonical, written)) => {
                let dose = format!("{node}-dose-quantity");
                out.write_on(on(), DOSE_QUANTITY, Object::Node(dose.clone()));
                quantity::write(&dose, quantity, &written, &canonical, None, out);
                let in_ucum = of("system").and_then(Value::as_str) == Some(UCUM);
                if let Some(code) = of("code").filter(|_| !in_ucum) {
                    out.refuse(
                        DOSE_UNIT_OUTSIDE_UCUM,
                        &format!("{dose_at}/code"),
                        literal(code),
                    );
                }
            }
            None => {
                let order: [&str; 5] = if first {
                    ["comparator", "value", "code", "unit", "system"]
                } else {
                    ["value", "code", "unit", "comparator", "system"]
                };
                if let Some(holding) = order.iter().find_map(|name| of(name)) {
                    out.refuse(DOSE_QUANTITY_NOT_CARRIED, &dose_at, literal(holding));
                }
            }
        }
        first = false;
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
