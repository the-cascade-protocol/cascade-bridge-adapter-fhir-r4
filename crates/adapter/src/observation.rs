//! Which kind an Observation is, and what its result holds.

use crate::rules::said;
use crate::values::{is_absence, label, write_coding, Coding, CodingTo};
use crate::{codings, is, quantity, reference, COMPARATORS, LOINC, SNOMED};
use cascade_convert::rules::{as_text, items, member, read_decimal, SPACE};
use cascade_convert::term;
use cascade_convert::{literal, CodeSystems, Ctx, Make, Object, Out, Params, Reads, Rule, Subject};
use serde_json::Value;

/// The list of LOINC codes that are vital signs.
pub(crate) const VITAL_SIGNS: &str = "vital-signs";

const CATEGORIES: &str = "http://terminology.hl7.org/CodeSystem/observation-category";

const KIND: &str = "https://ns.cascadeprotocol.org/cascade#resultValueKind";
const QUANTITY_KIND: &str = "https://ns.cascadeprotocol.org/cascade#QuantityResultValue";
const RATIO_KIND: &str = "https://ns.cascadeprotocol.org/cascade#RatioResultValue";
const RANGE_KIND: &str = "https://ns.cascadeprotocol.org/cascade#RangeResultValue";
const CODED_KIND: &str = "https://ns.cascadeprotocol.org/cascade#CodedResultValue";
const TEXT_KIND: &str = "https://ns.cascadeprotocol.org/cascade#TextResultValue";
const VALUE_TEXT: &str = "https://ns.cascadeprotocol.org/cascade#resultValueText";
const UNIT_TEXT_OF_RESULT: &str = "https://ns.cascadeprotocol.org/cascade#resultUnitText";
const VALUE_CODE: &str = "https://ns.cascadeprotocol.org/cascade#resultValueCode";
const RESULT_QUANTITY: &str = "https://ns.cascadeprotocol.org/cascade#resultQuantity";
const NUMERATOR: &str = "https://ns.cascadeprotocol.org/cascade#resultRatioNumerator";
const DENOMINATOR: &str = "https://ns.cascadeprotocol.org/cascade#resultRatioDenominator";
const RANGE_LOW: &str = "https://ns.cascadeprotocol.org/cascade#resultValueRangeLow";
const RANGE_HIGH: &str = "https://ns.cascadeprotocol.org/cascade#resultValueRangeHigh";
const NUMBER_REFUSED: &str =
    "https://ns.cascadeprotocol.org/adapter/fhir-r4/v1-draft#labResultNumberRefused";
const BOUND_WITH_COMPARATOR: &str =
    "https://ns.cascadeprotocol.org/adapter/fhir-r4/v1-draft#labResultBoundWithComparator";
const UNIT_OUTSIDE_UCUM: &str =
    "https://ns.cascadeprotocol.org/adapter/fhir-r4/v1-draft#labResultUnitCodeOutsideUcum";
const VALUE_CODE_REFUSED: &str =
    "https://ns.cascadeprotocol.org/adapter/fhir-r4/v1-draft#labResultValueCode";
pub(crate) fn named(name: &str) -> Option<Make> {
    Some(match name {
        "lab-value" => LabValue::make,
        "reference-range" => ReferenceRange::make,
        "lab-absent-reason" => LabAbsentReason::make,
        "why-not-a-record" => WhyNotARecord::make,
        "components" => Components::make,
        "observation-member" => ObservationMember::make,
        _ => return None,
    })
}

fn in_system(coding: &Value, system: &str) -> bool {
    member(coding, "system").and_then(Value::as_str) == Some(system)
}

/// Whether a category of the Observation is this code of HL7's observation categories.
fn in_category(resource: &Value, code: &str) -> bool {
    items(member(resource, "category"))
        .iter()
        .flat_map(|category| items(member(category, "coding")))
        .any(|coding| is(coding, CATEGORIES, code))
}

fn is_vital_sign(coding: &Value, codes: &CodeSystems) -> bool {
    in_system(coding, LOINC)
        && member(coding, "code")
            .and_then(Value::as_str)
            .is_some_and(|code| codes.is_listed(VITAL_SIGNS, code))
}

/// The kind a category makes: a lab result for laboratory, an observation for vital-signs or
/// social-history, whatever else the Observation's categories are. None for any other.
fn category_kind(resource: &Value) -> Option<&'static str> {
    if in_category(resource, "laboratory") {
        Some("lab-result")
    } else if in_category(resource, "vital-signs") || in_category(resource, "social-history") {
        Some("observation")
    } else {
        None
    }
}

/// The kind of an Observation, as its table's `when` names it. A Variant and a Diagnostic
/// Implication of the Genomics Reporting IG are kinds of their own, whatever their category.
///
/// A category of laboratory makes a lab result, one of vital-signs or social-history an
/// observation, and no other category makes a record. With no category, a LOINC code makes an
/// observation where one it carries is a vital sign's, else a lab result. A panel is of the kind
/// its category or code makes: its members decide nothing.
pub(crate) fn kind(resource: &Value, codes: &CodeSystems) -> &'static str {
    if let Some(genomics) = crate::genomics::kind(resource) {
        return genomics;
    }
    let code = codings(resource, "code");
    let made = if member(resource, "category").is_some() {
        category_kind(resource)
    } else if code.iter().any(|coding| in_system(coding, LOINC)) {
        let vital = code.iter().any(|coding| is_vital_sign(coding, codes));
        Some(if vital { "observation" } else { "lab-result" })
    } else {
        None
    };
    made.unwrap_or("not-a-record")
}

/// Whether an Observation is a record: a lab result, an observation, or a Variant or Diagnostic
/// Implication.
pub(crate) fn is_record(resource: &Value, codes: &CodeSystems) -> bool {
    matches!(kind(resource, codes), "lab-result" | "observation")
        || crate::genomics::is_record(resource)
}

/// **why-not-a-record.** An Observation that is no record is reported, at the resource, once for
/// each thing that decided it: the code of each category coding, and the text of a category with
/// no coding, where it has categories and none makes a record; with no category and no LOINC
/// code, its type.
struct WhyNotARecord {
    gap: String,
}

impl WhyNotARecord {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(WhyNotARecord { gap: row.gap()? }))
    }
}

impl Rule for WhyNotARecord {
    fn reads(&self) -> Reads<'_> {
        Reads::Nothing
    }

    fn apply<'t>(&'t self, resource: &Value, pointer: &str, _: &Ctx, out: &mut Out<'_, 't>) {
        let categories = member(resource, "category");
        let mut decided: Vec<&Value> = Vec::new();
        if categories.is_some() && category_kind(resource).is_none() {
            for category in items(categories) {
                match member(category, "coding") {
                    Some(codings) => decided.extend(
                        items(Some(codings))
                            .iter()
                            .filter_map(|coding| member(coding, "code")),
                    ),
                    None => decided.extend(member(category, "text")),
                }
            }
        }
        let loinc = codings(resource, "code")
            .iter()
            .any(|coding| in_system(coding, LOINC));
        if categories.is_none() && !loinc {
            decided.extend(member(resource, "resourceType"));
        }
        for held in decided.into_iter().filter_map(literal) {
            out.refuse(&self.gap, pointer, Some(held));
        }
    }
}

/// What the statements of a result are about: the version of a record, or one of its components.
struct Holder {
    subject: Subject,
    /// What starts the key of each node under it.
    keys: String,
}

impl Holder {
    fn version() -> Holder {
        Holder {
            subject: Subject::Version,
            keys: String::new(),
        }
    }

    /// A component of the version, by the key its node is written under.
    fn component(key: &str) -> Holder {
        Holder {
            keys: format!("{key}-"),
            subject: Subject::Node(key.to_owned()),
        }
    }

    /// The key of a node under the holder, told from every other of the record's by its name.
    fn key(&self, name: &str) -> String {
        format!("{}{name}", self.keys)
    }

    fn write<'t>(&self, out: &mut Out<'_, 't>, predicate: &'t str, object: impl Into<Object>) {
        out.write_on(self.subject.clone(), predicate, object);
    }
}

/// One number a result states.
struct Number<'v> {
    /// The Quantity that holds it, or a valueInteger itself.
    quantity: &'v Value,
    written: Option<String>,
    /// A bound of a range, which carries no comparator.
    bound: bool,
    /// What its node is named, and the predicate that links the version to it.
    role: &'static str,
    link: &'static str,
    /// Where the Quantity stands; none for a valueInteger, which the rule reports itself.
    place: Option<&'static str>,
}

impl Number<'_> {
    fn comparator(&self) -> Option<String> {
        member(self.quantity, "comparator").and_then(as_text)
    }

    /// A number that is no decimal, or carries a comparator it may not.
    fn is_refused(&self) -> bool {
        self.written.as_ref().is_some_and(|written| {
            read_decimal(written).is_none()
                || self.comparator().is_some_and(|comparator| {
                    self.bound || !COMPARATORS.contains(&comparator.as_str())
                })
        })
    }
}

/// Where a result may state a number.
struct Place {
    holder: &'static str,
    part: Option<&'static str>,
    bound: bool,
    role: &'static str,
    link: &'static str,
    at: &'static str,
}

const QUANTITIES: [Place; 5] = [
    Place {
        holder: "valueQuantity",
        part: None,
        bound: false,
        role: "value",
        link: RESULT_QUANTITY,
        at: "/valueQuantity",
    },
    Place {
        holder: "valueRatio",
        part: Some("numerator"),
        bound: false,
        role: "numerator",
        link: NUMERATOR,
        at: "/valueRatio/numerator",
    },
    Place {
        holder: "valueRatio",
        part: Some("denominator"),
        bound: false,
        role: "denominator",
        link: DENOMINATOR,
        at: "/valueRatio/denominator",
    },
    Place {
        holder: "valueRange",
        part: Some("low"),
        bound: true,
        role: "range-low",
        link: RANGE_LOW,
        at: "/valueRange/low",
    },
    Place {
        holder: "valueRange",
        part: Some("high"),
        bound: true,
        role: "range-high",
        link: RANGE_HIGH,
        at: "/valueRange/high",
    },
];

fn numbers(resource: &Value) -> Vec<Number<'_>> {
    let mut numbers = Vec::new();
    for at in QUANTITIES {
        let quantity = member(resource, at.holder)
            .and_then(|holder| at.part.map_or(Some(holder), |part| member(holder, part)));
        if let Some(quantity) = quantity {
            numbers.push(Number {
                quantity,
                written: member(quantity, "value").and_then(as_text),
                bound: at.bound,
                role: at.role,
                link: at.link,
                place: Some(at.at),
            });
        }
    }
    if let Some(integer) = member(resource, "valueInteger") {
        numbers.push(Number {
            quantity: integer,
            written: as_text(integer),
            bound: false,
            role: "value",
            link: RESULT_QUANTITY,
            place: None,
        });
    }
    numbers
}

/// A refused value's numbers as the source wrote them.
fn as_written(resource: &Value) -> Option<String> {
    let value = |of: Option<&Value>| of.and_then(quantity::written);
    if let Some(quantity) = member(resource, "valueQuantity") {
        let comparator = member(quantity, "comparator")
            .and_then(as_text)
            .unwrap_or_default();
        return Some(format!("{comparator}{}", value(Some(quantity))?));
    }
    if let Some(integer) = member(resource, "valueInteger") {
        return as_text(integer);
    }
    if let Some(ratio) = member(resource, "valueRatio") {
        let part = |name: &str| value(member(ratio, name)).unwrap_or_default();
        return Some(format!("{}:{}", part("numerator"), part("denominator")));
    }
    let range = member(resource, "valueRange")?;
    quantity::bounds_as_written(member(range, "low"), member(range, "high"))
}

/// **lab-value.** A result's value is of one of five kinds: a valueQuantity or a valueInteger is
/// a quantity, a valueRatio a ratio, a valueRange a range, each number a node of the version
/// keyed by its role in the record (the converter names it by its link and content); a
/// valueCodeableConcept is coded, its SNOMED CT and LOINC codes as IRIs and its text or first
/// display as the value's text, a code in any other system refused; a valueString is text.
///
/// A number is written twice: as the source wrote it, and as a canonical decimal. Its unit is a
/// UCUM unit only where its system is UCUM's; a unit code of another system is refused. A value
/// holding a number that is no decimal, a comparator that is none of FHIR's four, or a comparator
/// on a bound of a range, is text instead: its numbers as the source wrote them and a quantity's
/// unit as its text, no node written for any of its numbers, and what was wrong refused where it
/// stands.
struct LabValue;

impl LabValue {
    fn make(_: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(LabValue))
    }
}

impl Rule for LabValue {
    fn reads(&self) -> Reads<'_> {
        Reads::Members(&VALUE_READS)
    }

    fn apply<'t>(&'t self, resource: &Value, pointer: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        write_value(resource, pointer, &Holder::version(), ctx, out);
    }
}

/// What a result's value reads of the Observation, or of a component.
const VALUE_READS: [&str; 29] = [
    "valueQuantity/value",
    "valueQuantity/unit",
    "valueQuantity/comparator",
    "valueQuantity/system",
    "valueQuantity/code",
    "valueCodeableConcept/coding/system",
    "valueCodeableConcept/coding/code",
    "valueCodeableConcept/coding/display",
    "valueCodeableConcept/text",
    "valueString",
    "valueInteger",
    "valueRange/low/value",
    "valueRange/low/unit",
    "valueRange/low/system",
    "valueRange/low/code",
    "valueRange/high/value",
    "valueRange/high/unit",
    "valueRange/high/system",
    "valueRange/high/code",
    "valueRatio/numerator/value",
    "valueRatio/numerator/unit",
    "valueRatio/numerator/comparator",
    "valueRatio/numerator/system",
    "valueRatio/numerator/code",
    "valueRatio/denominator/value",
    "valueRatio/denominator/unit",
    "valueRatio/denominator/comparator",
    "valueRatio/denominator/system",
    "valueRatio/denominator/code",
];

/// Writes a result's value: of the Observation, or of one of its components. Whether anything
/// was written.
fn write_value<'t>(
    resource: &Value,
    pointer: &str,
    holder: &Holder,
    ctx: &Ctx,
    out: &mut Out<'_, 't>,
) -> bool {
    let numbers = numbers(resource);
    let refused = numbers.iter().any(Number::is_refused);
    let quantity = member(resource, "valueQuantity");
    let integer = member(resource, "valueInteger");
    let coded = member(resource, "valueCodeableConcept");
    let string = member(resource, "valueString");

    let kind = if refused {
        Some(TEXT_KIND)
    } else if quantity.is_some() || integer.is_some() {
        Some(QUANTITY_KIND)
    } else if member(resource, "valueRatio").is_some() {
        Some(RATIO_KIND)
    } else if member(resource, "valueRange").is_some() {
        Some(RANGE_KIND)
    } else if coded.is_some() {
        Some(CODED_KIND)
    } else {
        string.map(|_| TEXT_KIND)
    };
    let mut wrote = kind.is_some();
    if let Some(kind) = kind {
        holder.write(out, KIND, term::iri(kind));
    }
    let text = if refused {
        as_written(resource).map(term::text)
    } else {
        string.and_then(literal).or_else(|| {
            let coded = coded?;
            member(coded, "text").and_then(literal).or_else(|| {
                items(member(coded, "coding"))
                    .iter()
                    .find_map(|coding| member(coding, "display").and_then(literal))
            })
        })
    };
    if let Some(text) = text {
        wrote = true;
        holder.write(out, VALUE_TEXT, text);
    }
    if let Some(quantity) = quantity.filter(|_| refused) {
        let unit = member(quantity, "unit").or_else(|| member(quantity, "code"));
        if let Some(unit) = unit.and_then(literal) {
            holder.write(out, UNIT_TEXT_OF_RESULT, unit);
        }
    }
    if let Some(integer) = integer.filter(|_| refused) {
        out.refuse(
            NUMBER_REFUSED,
            &format!("{pointer}/valueInteger"),
            literal(integer),
        );
    }

    wrote |= write_codes(resource, pointer, holder, ctx, out);
    write_numbers(&numbers, refused, pointer, holder, out);
    wrote
}

/// A coded value's codes: SNOMED CT's and LOINC's as IRIs, any other refused at the code.
/// Whether a code was written.
fn write_codes(resource: &Value, pointer: &str, holder: &Holder, ctx: &Ctx, out: &mut Out) -> bool {
    let mut wrote = false;
    for (place, coding) in codings(resource, "valueCodeableConcept").iter().enumerate() {
        let Some(written) = member(coding, "code").and_then(as_text) else {
            continue;
        };
        let code = written.trim_matches(SPACE);
        let system = member(coding, "system")
            .and_then(Value::as_str)
            .filter(|system| [SNOMED, LOINC].contains(system))
            .filter(|_| !code.is_empty());
        match system.and_then(|system| ctx.codes.code_iri(system, code)) {
            Some(code) => {
                wrote = true;
                holder.write(out, VALUE_CODE, term::iri(code));
            }
            None => out.refuse(
                VALUE_CODE_REFUSED,
                &format!("{pointer}/valueCodeableConcept/coding/{place}/code"),
                Some(term::text(written)),
            ),
        }
    }
    wrote
}

/// Each number of a value: its node where the value is read, and what is wrong with it where
/// it stands.
fn write_numbers(numbers: &[Number], refused: bool, pointer: &str, holder: &Holder, out: &mut Out) {
    for number in numbers {
        let decimal = number.written.as_deref().and_then(read_decimal);
        let comparator = number.comparator();
        let unit_code = member(number.quantity, "code");
        let ucum = quantity::ucum(number.quantity);
        if let (false, Some(written), Some(decimal)) = (refused, &number.written, &decimal) {
            let node = holder.key(number.role);
            holder.write(out, number.link, Object::Node(node.clone()));
            quantity::write(
                &node,
                number.quantity,
                written,
                decimal,
                comparator.as_deref(),
                out,
            );
        }
        let Some(place) = number.place else {
            continue;
        };
        if let (Some(written), None) = (&number.written, &decimal) {
            let held = Some(term::text(written.as_str()));
            out.refuse(NUMBER_REFUSED, &format!("{pointer}{place}/value"), held);
        }
        if let (Some(code), None) = (unit_code, ucum) {
            out.refuse(
                UNIT_OUTSIDE_UCUM,
                &format!("{pointer}{place}/code"),
                literal(code),
            );
        }
        if let Some(comparator) = &comparator {
            let gap = if number.bound {
                Some(BOUND_WITH_COMPARATOR)
            } else {
                (!COMPARATORS.contains(&comparator.as_str())).then_some(NUMBER_REFUSED)
            };
            if let Some(gap) = gap {
                let held = Some(term::text(comparator.as_str()));
                out.refuse(gap, &format!("{pointer}{place}/comparator"), held);
            }
        }
    }
}

const RANGE_MEANING: &str = "http://terminology.hl7.org/CodeSystem/referencerange-meaning";
/// The name of the list of the codes of `referencerange-meaning` a coding may carry.
pub(crate) const RANGE_MEANING_CODES: &str = "referencerange-meaning";
const REFERENCE_RANGE: &str = "https://ns.cascadeprotocol.org/cascade#referenceRange";
const RANGE_TEXT: &str = "https://ns.cascadeprotocol.org/cascade#referenceRangeText";
const REFERENCE_LOW: &str = "https://ns.cascadeprotocol.org/cascade#referenceRangeLow";
const REFERENCE_HIGH: &str = "https://ns.cascadeprotocol.org/cascade#referenceRangeHigh";
const AGE_LOW: &str = "https://ns.cascadeprotocol.org/cascade#referenceRangeAgeLow";
const AGE_HIGH: &str = "https://ns.cascadeprotocol.org/cascade#referenceRangeAgeHigh";
const TYPE_CODE: &str = "https://ns.cascadeprotocol.org/cascade#referenceRangeTypeCode";
const TYPE_CODE_OTHER: &str =
    "https://ns.cascadeprotocol.org/cascade#referenceRangeTypeCodeInOtherSystem";
const TYPE_TEXT: &str = "https://ns.cascadeprotocol.org/cascade#referenceRangeTypeText";
const APPLIES_CODE: &str = "https://ns.cascadeprotocol.org/cascade#referenceRangeAppliesToCode";
const APPLIES_CODE_OTHER: &str =
    "https://ns.cascadeprotocol.org/cascade#referenceRangeAppliesToCodeInOtherSystem";
const APPLIES_TEXT: &str = "https://ns.cascadeprotocol.org/cascade#referenceRangeAppliesToText";
const RANGE_NOT_A_LIST: &str =
    "https://ns.cascadeprotocol.org/adapter/fhir-r4/v1-draft#labResultReferenceRangeNotAList";
const RANGE_CODING_NOT_CARRIED: &str =
    "https://ns.cascadeprotocol.org/adapter/fhir-r4/v1-draft#referenceRangeCodingNotCarried";
const RANGE_NOT_CARRIED: &str =
    "https://ns.cascadeprotocol.org/adapter/fhir-r4/v1-draft#referenceRangeNotCarried";
const BOUND_WITHOUT_NUMBER: &str =
    "https://ns.cascadeprotocol.org/adapter/fhir-r4/v1-draft#referenceRangeBoundWithoutNumber";
const CODING_NOT_CARRIED: &str =
    "https://ns.cascadeprotocol.org/adapter/fhir-r4/v1-draft#codingNotCarried";
const ABSENT_REASON_NOT_CARRIED: &str =
    "https://ns.cascadeprotocol.org/adapter/fhir-r4/v1-draft#absentReasonNotCarried";
/// What starts the key of a range's node; the rest is the range's place in its record.
const RANGE_KEY: &str = "reference-range:";

/// A range's bounds as FHIR names them (`low`, `high`), the key of each bound's node and the
/// link that carries it.
type Sides = [(&'static str, &'static str, &'static str); 2];
const BOUNDS: Sides = [
    ("low", "low", REFERENCE_LOW),
    ("high", "high", REFERENCE_HIGH),
];
const AGES: Sides = [("low", "age-low", AGE_LOW), ("high", "age-high", AGE_HIGH)];

/// **reference-range.** Every reference range of a lab result is a node of the version, linked
/// by `cascade:referenceRange` and keyed by its place in the record (the converter names it by
/// what it holds). Ranges that hold the same in every value are one node, and the merge is not
/// reported. The row rule, which range is the result's own, is the vocabulary's: none is picked.
///
/// - Its text is the node's `referenceRangeText`; where it has none, its bounds as the source
///   wrote them, `low-high`, `>=low` or `<=high`, and the unit of the low bound, else of the high.
/// - Its `low` and `high` are quantity nodes under it, `referenceRangeLow` and `referenceRangeHigh`;
///   its `age` is the same, `referenceRangeAgeLow` and `referenceRangeAgeHigh`. A bound is a
///   SimpleQuantity: a number that is no decimal is refused at the number, a comparator at the
///   comparator, a unit code outside UCUM at the code. Neither of the two bounds of a range or of
///   an age is written where either holds a number that is no decimal, or a comparator: one
///   bound alone would say a range is open that the source closed.
/// - Each coding of its `type` is a `referenceRangeTypeCode` IRI where its system has an IRI form,
///   else a `referenceRangeTypeCodeInOtherSystem` literal typed by its system, the source's own
///   code in its own system. A coding of `referencerange-meaning` whose code HL7 does not define
///   is refused at the code, holding it. The text of `type` is the `referenceRangeTypeText`.
///   A range with no `type` has no type term, and one whose `type` is text only has the text
///   alone: nothing here reads either as normal.
/// - Each coding of each `appliesTo` is a `referenceRangeAppliesToCode` IRI or a
///   `referenceRangeAppliesToCodeInOtherSystem` literal, and each text of one is a
///   `referenceRangeAppliesToText`. A coding in `referencerange-meaning` is refused at the code,
///   holding it: that system says what a range is, not whom it is for.
/// - A coding in a system that says why a value is absent, or with no system or no code, is refused
///   at the code, as an allergy's is.
/// - A range whose stated `type`, `appliesTo` concept or `age` yields nothing (every coding of the
///   type or concept refused and no text; an age bound that is refused) is refused whole, no node,
///   and reported once at the range: written without it, it would read as the normal range for
///   everyone, which the source did not state. A type or concept with one coding carried, or with
///   text, is not refused for its other codings: those are reported at their code.
/// - A bound with a unit, system or code and no number is reported at the bound.
///
/// A `referenceRange` that is not a list is refused at the `referenceRange`, holding nothing.
struct ReferenceRange;

impl ReferenceRange {
    fn make(_: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(ReferenceRange))
    }
}

impl Rule for ReferenceRange {
    fn reads(&self) -> Reads<'_> {
        Reads::Members(&RANGE_READS)
    }

    fn apply<'t>(&'t self, ranges: &Value, pointer: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        write_ranges(ranges, pointer, &Holder::version(), ctx, out);
    }
}

/// What a reference range reads of its list's items.
const RANGE_READS: [&str; 27] = [
    "low/value",
    "low/unit",
    "low/system",
    "low/code",
    "low/comparator",
    "high/value",
    "high/unit",
    "high/system",
    "high/code",
    "high/comparator",
    "type/coding/system",
    "type/coding/code",
    "type/text",
    "appliesTo/coding/system",
    "appliesTo/coding/code",
    "appliesTo/text",
    "age/low/value",
    "age/low/unit",
    "age/low/system",
    "age/low/code",
    "age/low/comparator",
    "age/high/value",
    "age/high/unit",
    "age/high/system",
    "age/high/code",
    "age/high/comparator",
    "text",
];

/// Writes the reference ranges of a lab result, an observation or a component as nodes of
/// `holder`. Whether any was written.
fn write_ranges<'t>(
    ranges: &Value,
    pointer: &str,
    holder: &Holder,
    ctx: &Ctx,
    out: &mut Out<'_, 't>,
) -> bool {
    let Some(ranges) = ranges.as_array() else {
        out.refuse(RANGE_NOT_A_LIST, pointer, None);
        return false;
    };
    let mut any = false;
    for (place, range) in ranges.iter().enumerate() {
        let at = format!("{pointer}/{place}");
        let node = format!("{RANGE_KEY}{at}");
        if !qualifiers_carried(range, ctx) {
            out.refuse(RANGE_NOT_CARRIED, &at, None);
            continue;
        }
        let (low, high) = (member(range, "low"), member(range, "high"));
        let text = said(member(range, "text"))
            .and_then(literal)
            .or_else(|| quantity::bounds_as_written_unqualified(low, high).map(term::text));
        let mut wrote = text.is_some();
        if let Some(text) = text {
            out.write_on(Subject::Node(node.clone()), RANGE_TEXT, text);
        }
        wrote |= write_bounds(range, &at, &node, BOUNDS, out);
        if let Some(age) = member(range, "age") {
            wrote |= write_bounds(age, &format!("{at}/age"), &node, AGES, out);
        }
        wrote |= write_type(range, &at, &node, ctx, out);
        wrote |= write_applies_to(range, &at, &node, ctx, out);
        if wrote {
            holder.write(out, REFERENCE_RANGE, Object::Node(node));
            any = true;
        }
    }
    any
}

/// The two bounds of a range, or of its age: each a quantity node under the range, both or
/// neither. Whether a bound is written, and what is refused of it, is [`write_bound`]'s. Whether
/// anything was written.
fn write_bounds(holder: &Value, at: &str, node: &str, sides: Sides, out: &mut Out) -> bool {
    let bounds_read = bounds_carried(holder, sides);
    let mut wrote = false;
    for (side, key, link) in sides {
        if let Some(quantity) = member(holder, side) {
            let at = format!("{at}/{side}");
            wrote |= write_bound(quantity, &at, node, (key, link), bounds_read, out);
        }
    }
    wrote
}

/// Whether neither bound of `holder` is refused: a number that is no decimal, or a comparator.
fn bounds_carried(holder: &Value, sides: Sides) -> bool {
    sides.iter().all(|(side, _, _)| {
        let quantity = member(holder, side);
        match quantity.and_then(quantity::written) {
            Some(number) => {
                read_decimal(&number).is_some()
                    && quantity.is_none_or(|quantity| member(quantity, "comparator").is_none())
            }
            None => true,
        }
    })
}

/// Whether a range's stated type, each stated `appliesTo` concept and stated age can be carried: a
/// range for which one cannot is refused whole.
fn qualifiers_carried(range: &Value, ctx: &Ctx) -> bool {
    let concept_carried = |concept: &Value, typing: bool| {
        let codings = items(member(concept, "coding"));
        let stated = said(member(concept, "text")).is_some()
            || codings.iter().any(|coding| {
                member(coding, "system").is_some() || member(coding, "code").is_some()
            });
        !stated
            || said(member(concept, "text")).and_then(literal).is_some()
            || codings
                .iter()
                .any(|coding| coding_carried(coding, typing, ctx))
    };
    if member(range, "type").is_some_and(|kind| !concept_carried(kind, true)) {
        return false;
    }
    if items(member(range, "appliesTo"))
        .iter()
        .any(|concept| !concept_carried(concept, false))
    {
        return false;
    }
    member(range, "age").is_none_or(|age| {
        let stated = AGES
            .iter()
            .any(|(side, _, _)| member(age, side).and_then(quantity::written).is_some());
        !stated || bounds_carried(age, AGES)
    })
}

/// Whether [`write_range_coding`] writes this coding.
fn coding_carried(coding: &Value, typing: bool, ctx: &Ctx) -> bool {
    let system = member(coding, "system")
        .and_then(Value::as_str)
        .and_then(|system| ctx.codes.read(system));
    let code = member(coding, "code").and_then(as_text);
    let code = code
        .as_deref()
        .map(str::trim)
        .filter(|code| !code.is_empty());
    let (Some(system), Some(code)) = (system, code) else {
        return false;
    };
    if is_absence(&system) {
        return false;
    }
    system != RANGE_MEANING || (typing && ctx.codes.is_listed(RANGE_MEANING_CODES, code))
}

/// One bound of a reference range or of its age: its node under the range where the bounds are
/// read, and what is refused of it where it stands. Whether the node was written.
fn write_bound(
    quantity: &Value,
    at: &str,
    range: &str,
    (key, link): (&str, &'static str),
    carried: bool,
    out: &mut Out,
) -> bool {
    let number = quantity::written(quantity);
    let decimal = number.as_deref().and_then(read_decimal);
    let comparator = member(quantity, "comparator");
    let unit_code = member(quantity, "code");
    let ucum = quantity::ucum(quantity);
    let mut wrote = false;
    if number.is_none() && !is_blank(quantity) {
        out.refuse(BOUND_WITHOUT_NUMBER, at, None);
    }
    if let (true, None, Some(number), Some(decimal)) = (carried, comparator, &number, &decimal) {
        let name = format!("{range}-{key}");
        out.write_on(
            Subject::Node(range.to_owned()),
            link,
            Object::Node(name.clone()),
        );
        quantity::write(&name, quantity, number, decimal, None, out);
        wrote = true;
    }
    if let (Some(number), None) = (&number, &decimal) {
        let held = Some(term::text(number.as_str()));
        out.refuse(NUMBER_REFUSED, &format!("{at}/value"), held);
    }
    if let (Some(code), None) = (unit_code, ucum) {
        out.refuse(UNIT_OUTSIDE_UCUM, &format!("{at}/code"), literal(code));
    }
    if let Some(comparator) = comparator {
        out.refuse(
            BOUND_WITH_COMPARATOR,
            &format!("{at}/comparator"),
            literal(comparator),
        );
    }
    wrote
}

/// Whether a bound holds no unit, system, code or comparator at all: it stated nothing.
fn is_blank(quantity: &Value) -> bool {
    ["unit", "system", "code", "comparator"]
        .iter()
        .all(|name| said(member(quantity, name)).is_none())
}

/// A coding of a reference range, written on the range's node: as a code IRI under `iri` where its
/// system has an IRI form, else a literal under `other`. A coding of `referencerange-meaning` is
/// written only for a type (`typing`) and only for a code HL7 defines: it is refused at the code
/// otherwise. Whether a code was written.
fn write_range_coding(
    coding: &Value,
    at: &str,
    node: &str,
    (iri, other): (&'static str, &'static str),
    typing: bool,
    ctx: &Ctx,
    out: &mut Out,
) -> bool {
    let in_meaning = member(coding, "system")
        .and_then(as_text)
        .and_then(|system| ctx.codes.read(&system))
        .is_some_and(|system| system == RANGE_MEANING);
    let code = member(coding, "code").and_then(as_text);
    let code = code
        .as_deref()
        .map(str::trim)
        .filter(|code| !code.is_empty());
    if let (true, Some(code)) = (in_meaning, code) {
        if !typing || !ctx.codes.is_listed(RANGE_MEANING_CODES, code) {
            let held = member(coding, "code").and_then(literal);
            out.refuse(RANGE_CODING_NOT_CARRIED, &format!("{at}/code"), held);
            return false;
        }
    }
    write_coding(
        coding,
        at,
        &CodingTo {
            iri,
            other,
            only: None,
            gap: CODING_NOT_CARRIED,
            absent: Some(ABSENT_REASON_NOT_CARRIED),
        },
        &|| Subject::Node(node.to_owned()),
        ctx,
        out,
    )
}

/// A range's `type`: each coding, and its text. Whether anything was written.
fn write_type(range: &Value, at: &str, node: &str, ctx: &Ctx, out: &mut Out) -> bool {
    let Some(kind) = member(range, "type") else {
        return false;
    };
    let mut wrote = false;
    for (place, coding) in items(member(kind, "coding")).iter().enumerate() {
        let at = format!("{at}/type/coding/{place}");
        let to = (TYPE_CODE, TYPE_CODE_OTHER);
        wrote |= write_range_coding(coding, &at, node, to, true, ctx, out);
    }
    if let Some(text) = said(member(kind, "text")).and_then(literal) {
        out.write_on(Subject::Node(node.to_owned()), TYPE_TEXT, text);
        wrote = true;
    }
    wrote
}

/// A range's `appliesTo`: each coding of each concept, and each concept's text. Whether anything
/// was written.
fn write_applies_to(range: &Value, at: &str, node: &str, ctx: &Ctx, out: &mut Out) -> bool {
    let mut wrote = false;
    for (place, concept) in items(member(range, "appliesTo")).iter().enumerate() {
        for (nth, coding) in items(member(concept, "coding")).iter().enumerate() {
            let at = format!("{at}/appliesTo/{place}/coding/{nth}");
            let to = (APPLIES_CODE, APPLIES_CODE_OTHER);
            wrote |= write_range_coding(coding, &at, node, to, false, ctx, out);
        }
        if let Some(text) = said(member(concept, "text")).and_then(literal) {
            out.write_on(Subject::Node(node.to_owned()), APPLIES_TEXT, text);
            wrote = true;
        }
    }
    wrote
}

const VALUES: [&str; 11] = [
    "valueQuantity",
    "valueRatio",
    "valueRange",
    "valueCodeableConcept",
    "valueString",
    "valueInteger",
    "valueBoolean",
    "valueTime",
    "valueDateTime",
    "valuePeriod",
    "valueSampledData",
];
const VALUE_ABSENT_FOR_REASON: &str = "https://ns.cascadeprotocol.org/cascade#valueAbsentForReason";
const ABSENT_VALUE_PROPERTY: &str = "https://ns.cascadeprotocol.org/cascade#absentValueProperty";
const ABSENT_REASON_CODE: &str = "https://ns.cascadeprotocol.org/cascade#absentReasonCode";
const REASON_NOT_CARRIED: &str =
    "https://ns.cascadeprotocol.org/adapter/fhir-r4/v1-draft#absentReasonNotCarried";

/// **lab-absent-reason.** A result's `dataAbsentReason` stands for its value, of whatever kind:
/// each coding whose code its system defines as a reason a value is absent is why the result's
/// value kind is absent. A coding of another system, a code its system does not define, and any
/// coding beside a value the result states, is refused at the coding, holding its code.
struct LabAbsentReason;

impl LabAbsentReason {
    fn make(_: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(LabAbsentReason))
    }
}

impl Rule for LabAbsentReason {
    fn reads(&self) -> Reads<'_> {
        Reads::Members(&["system", "code"])
    }

    fn apply<'t>(&'t self, codings: &Value, pointer: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        write_absent(
            ctx.record.resource,
            codings,
            pointer,
            &Holder::version(),
            ctx,
            out,
        );
    }
}

/// Writes why a result has no value, from the codings of its `dataAbsentReason`; `result` is the
/// Observation or the component whose value it is. Whether a reason was written.
fn write_absent<'t>(
    result: &Value,
    codings: &Value,
    pointer: &str,
    holder: &Holder,
    ctx: &Ctx,
    out: &mut Out<'_, 't>,
) -> bool {
    let node = holder.key("absent-resultValueKind");
    let with_value = VALUES.iter().any(|name| member(result, name).is_some());
    let mut wrote = false;
    for (place, coding) in items(Some(codings)).iter().enumerate() {
        let code = member(coding, "code");
        let reason = member(coding, "system")
            .and_then(Value::as_str)
            .zip(code.and_then(as_text))
            .and_then(|(system, code)| ctx.codes.code_iri(system, &code))
            .filter(|reason| !with_value && ctx.codes.is_absent_reason(reason));
        match reason {
            Some(reason) => {
                wrote = true;
                holder.write(out, VALUE_ABSENT_FOR_REASON, Object::Node(node.clone()));
                let on = || Subject::Node(node.clone());
                out.write_on(on(), ABSENT_VALUE_PROPERTY, term::iri(KIND));
                out.write_on(on(), ABSENT_REASON_CODE, term::iri(reason));
            }
            None => out.refuse(
                REASON_NOT_CARRIED,
                &format!("{pointer}/{place}"),
                code.and_then(literal),
            ),
        }
    }
    wrote
}

const COMPONENT_LINK: &str = "https://ns.cascadeprotocol.org/cascade#component";
const TEST_NAME: &str = "https://ns.cascadeprotocol.org/cascade#testName";
const TEST_CODE: &str = "https://ns.cascadeprotocol.org/cascade#testCode";
const TEST_CODE_OTHER: &str = "https://ns.cascadeprotocol.org/cascade#testCodeInOtherSystem";
const INTERPRETATION_CODE: &str = "https://ns.cascadeprotocol.org/cascade#resultInterpretationCode";
const INTERPRETATION_SYSTEM: &str =
    "http://terminology.hl7.org/CodeSystem/v3-ObservationInterpretation";
const INTERPRETATION_NOT_CARRIED: &str =
    "https://ns.cascadeprotocol.org/adapter/fhir-r4/v1-draft#labResultInterpretationNotCarried";
const COMPONENT_NOT_A_LIST: &str =
    "https://ns.cascadeprotocol.org/adapter/fhir-r4/v1-draft#observationComponentNotAList";
const COMPONENT_READS: [&str; 64] = [
    "code/text",
    "code/coding/display",
    "code/coding/system",
    "code/coding/code",
    "interpretation/coding/system",
    "interpretation/coding/code",
    "dataAbsentReason/coding/system",
    "dataAbsentReason/coding/code",
    "valueQuantity/value",
    "valueQuantity/unit",
    "valueQuantity/comparator",
    "valueQuantity/system",
    "valueQuantity/code",
    "valueCodeableConcept/coding/system",
    "valueCodeableConcept/coding/code",
    "valueCodeableConcept/coding/display",
    "valueCodeableConcept/text",
    "valueString",
    "valueInteger",
    "valueRange/low/value",
    "valueRange/low/unit",
    "valueRange/low/system",
    "valueRange/low/code",
    "valueRange/high/value",
    "valueRange/high/unit",
    "valueRange/high/system",
    "valueRange/high/code",
    "valueRatio/numerator/value",
    "valueRatio/numerator/unit",
    "valueRatio/numerator/comparator",
    "valueRatio/numerator/system",
    "valueRatio/numerator/code",
    "valueRatio/denominator/value",
    "valueRatio/denominator/unit",
    "valueRatio/denominator/comparator",
    "valueRatio/denominator/system",
    "valueRatio/denominator/code",
    "referenceRange/low/value",
    "referenceRange/low/unit",
    "referenceRange/low/system",
    "referenceRange/low/code",
    "referenceRange/low/comparator",
    "referenceRange/high/value",
    "referenceRange/high/unit",
    "referenceRange/high/system",
    "referenceRange/high/code",
    "referenceRange/high/comparator",
    "referenceRange/type/coding/system",
    "referenceRange/type/coding/code",
    "referenceRange/type/text",
    "referenceRange/appliesTo/coding/system",
    "referenceRange/appliesTo/coding/code",
    "referenceRange/appliesTo/text",
    "referenceRange/age/low/value",
    "referenceRange/age/low/unit",
    "referenceRange/age/low/system",
    "referenceRange/age/low/code",
    "referenceRange/age/low/comparator",
    "referenceRange/age/high/value",
    "referenceRange/age/high/unit",
    "referenceRange/age/high/system",
    "referenceRange/age/high/code",
    "referenceRange/age/high/comparator",
    "referenceRange/text",
];

/// **components.** Each component of an Observation is a node of its version under
/// `cascade:component`, with what a component holds of its own: its code (`testName`, and
/// `testCode` or `testCodeInOtherSystem` as the Observation's are), its value of one of the five
/// kinds, its interpretation flags, why its value is absent, and its reference ranges, each as
/// the Observation's are written, on the component's node. Nothing is inherited from the
/// Observation, and nothing else of a component is carried. Two components that say the same in
/// every value are one node, and that is not reported. A component that gives nothing carried is
/// no node. A `component` that is no list is refused at the `component`, holding nothing.
struct Components {
    code: Coding,
    interpretation: Coding,
}

impl Components {
    fn make(_: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(Components {
            code: Coding::of(
                TEST_CODE,
                &[LOINC, SNOMED],
                Some(TEST_CODE_OTHER),
                CODING_NOT_CARRIED,
            ),
            interpretation: Coding::of(
                INTERPRETATION_CODE,
                &[INTERPRETATION_SYSTEM],
                None,
                INTERPRETATION_NOT_CARRIED,
            ),
        }))
    }
}

impl Rule for Components {
    fn reads(&self) -> Reads<'_> {
        Reads::Members(&COMPONENT_READS)
    }

    fn apply<'t>(&'t self, list: &Value, pointer: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let Some(list) = list.as_array() else {
            out.refuse(COMPONENT_NOT_A_LIST, pointer, None);
            return;
        };
        for (place, component) in list.iter().enumerate().filter(|(_, held)| held.is_object()) {
            let at = format!("{pointer}/{place}");
            let key = format!("component-{place}");
            let holder = Holder::component(&key);
            let mut wrote = false;
            let code = member(component, "code");
            if let Some(name) = code.and_then(label) {
                holder.write(out, TEST_NAME, name);
                wrote = true;
            }
            for (nth, coding) in items(code.and_then(|code| member(code, "coding")))
                .iter()
                .enumerate()
            {
                let at = format!("{at}/code/coding/{nth}");
                wrote |= self
                    .code
                    .write_on(coding, &at, Some(&holder.subject), ctx, out);
            }
            wrote |= write_value(component, &at, &holder, ctx, out);
            for (nth, flag) in items(member(component, "interpretation"))
                .iter()
                .enumerate()
            {
                for (of, coding) in items(member(flag, "coding")).iter().enumerate() {
                    let at = format!("{at}/interpretation/{nth}/coding/{of}");
                    wrote |=
                        self.interpretation
                            .write_on(coding, &at, Some(&holder.subject), ctx, out);
                }
            }
            if let Some(ranges) = member(component, "referenceRange") {
                wrote |= write_ranges(ranges, &format!("{at}/referenceRange"), &holder, ctx, out);
            }
            if let Some(codings) =
                member(component, "dataAbsentReason").and_then(|reason| member(reason, "coding"))
            {
                let at = format!("{at}/dataAbsentReason/coding");
                wrote |= write_absent(component, codings, &at, &holder, ctx, out);
            }
            if wrote {
                out.write_on(Subject::Version, COMPONENT_LINK, Object::Node(key));
            }
        }
    }
}

/// **observation-member.** The record of the lab result or observation a panel's member names,
/// as [`reference::record`] names it. An Observation the document holds is named only where it
/// is one of those: never an Observation that is no record, a variant or a diagnostic
/// implication. Any other member, and the panel itself, names none and is refused at the
/// reference, holding it.
struct ObservationMember {
    predicate: String,
    gap: String,
}

impl ObservationMember {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(ObservationMember {
            predicate: row.predicate()?,
            gap: row.gap()?,
        }))
    }
}

impl Rule for ObservationMember {
    fn apply<'t>(&'t self, value: &Value, pointer: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let Some(written) = value.as_str() else {
            return;
        };
        let is_member =
            |resource: &Value| matches!(kind(resource, ctx.codes), "lab-result" | "observation");
        match reference::record(written, "Observation", &is_member, ctx) {
            Some(name) if name != ctx.record.name => out.write(&self.predicate, term::iri(name)),
            _ => out.refuse(&self.gap, pointer, Some(term::text(written))),
        }
    }
}
