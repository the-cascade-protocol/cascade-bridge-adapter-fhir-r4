//! Which kind an Observation is, and what its result holds.

use crate::{codings, is, quantity, COMPARATORS, LOINC, SNOMED};
use cascade_convert::rules::{as_text, items, member, read_decimal};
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
        "why-not-a-lab-result" => WhyNotALabResult::make,
        _ => return None,
    })
}

fn in_system(coding: &Value, system: &str) -> bool {
    member(coding, "system").and_then(Value::as_str) == Some(system)
}

fn is_laboratory(resource: &Value) -> bool {
    items(member(resource, "category"))
        .iter()
        .flat_map(|category| items(member(category, "coding")))
        .any(|coding| is(coding, CATEGORIES, "laboratory"))
}

fn is_vital_sign(coding: &Value, codes: &CodeSystems) -> bool {
    in_system(coding, LOINC)
        && member(coding, "code")
            .and_then(Value::as_str)
            .is_some_and(|code| codes.is_listed(VITAL_SIGNS, code))
}

/// The kind of an Observation, as its table's `when` names it. A Variant and a Diagnostic
/// Implication of the Genomics Reporting IG are kinds of their own, whatever their category.
///
/// A category of laboratory makes a lab result; another category makes none. With no category, a
/// LOINC code makes one unless a LOINC code it carries is a vital sign's. An Observation with
/// members is a panel, and no panel is a lab result.
pub(crate) fn kind(resource: &Value, codes: &CodeSystems) -> &'static str {
    if let Some(genomics) = crate::genomics::kind(resource) {
        return genomics;
    }
    let code = codings(resource, "code");
    let lab = if member(resource, "category").is_some() {
        is_laboratory(resource)
    } else {
        code.iter().any(|coding| in_system(coding, LOINC))
            && !code.iter().any(|coding| is_vital_sign(coding, codes))
    };
    if lab && member(resource, "hasMember").is_none() {
        "lab-result"
    } else {
        "not-a-lab-result"
    }
}

/// Whether an Observation is a record: a lab result, or a Variant or Diagnostic Implication.
pub(crate) fn is_record(resource: &Value, codes: &CodeSystems) -> bool {
    kind(resource, codes) == "lab-result" || crate::genomics::is_record(resource)
}

/// **why-not-a-lab-result.** An Observation that is no lab result is reported, at the resource,
/// once for each thing that decided it: the code of each category coding, and the text of a
/// category with no coding, where it has categories and none is laboratory; with no category,
/// each vital sign's LOINC code; with no category and no LOINC code, its type; and each member
/// of a panel that would otherwise be a lab result.
struct WhyNotALabResult {
    gap: String,
}

impl WhyNotALabResult {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(WhyNotALabResult { gap: row.gap()? }))
    }
}

impl Rule for WhyNotALabResult {
    fn reads(&self) -> Reads<'_> {
        Reads::Nothing
    }

    fn apply<'t>(&'t self, resource: &Value, pointer: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let categories = member(resource, "category");
        let laboratory = is_laboratory(resource);
        let code = codings(resource, "code");
        let loinc = code.iter().any(|coding| in_system(coding, LOINC));
        let mut decided: Vec<&Value> = Vec::new();
        if categories.is_some() && !laboratory {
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
        if categories.is_none() {
            let vital_signs = code
                .iter()
                .filter(|coding| is_vital_sign(coding, ctx.codes));
            decided.extend(vital_signs.filter_map(|coding| member(coding, "code")));
            if !loinc {
                decided.extend(member(resource, "resourceType"));
            }
        }
        if laboratory || (categories.is_none() && loinc) {
            let members = items(member(resource, "hasMember")).iter();
            decided.extend(members.filter_map(|part| member(part, "reference")));
        }
        for held in decided.into_iter().filter_map(literal) {
            out.refuse(&self.gap, pointer, Some(held));
        }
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
        Reads::Members(&[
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
        ])
    }

    fn apply<'t>(&'t self, resource: &Value, pointer: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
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
        if let Some(kind) = kind {
            out.write(KIND, term::iri(kind));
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
            out.write(VALUE_TEXT, text);
        }
        if let Some(quantity) = quantity.filter(|_| refused) {
            let unit = member(quantity, "unit").or_else(|| member(quantity, "code"));
            if let Some(unit) = unit.and_then(literal) {
                out.write(UNIT_TEXT_OF_RESULT, unit);
            }
        }
        if let Some(integer) = integer.filter(|_| refused) {
            out.refuse(
                NUMBER_REFUSED,
                &format!("{pointer}/valueInteger"),
                literal(integer),
            );
        }

        write_codes(resource, pointer, ctx, out);
        write_numbers(&numbers, refused, pointer, out);
    }
}

/// A coded value's codes: SNOMED CT's and LOINC's as IRIs, any other refused at the code.
fn write_codes(resource: &Value, pointer: &str, ctx: &Ctx, out: &mut Out) {
    for (place, coding) in codings(resource, "valueCodeableConcept").iter().enumerate() {
        let Some(code) = member(coding, "code").and_then(as_text) else {
            continue;
        };
        let system = member(coding, "system")
            .and_then(Value::as_str)
            .filter(|system| [SNOMED, LOINC].contains(system));
        match system.and_then(|system| ctx.codes.code_iri(system, &code)) {
            Some(code) => out.write(VALUE_CODE, term::iri(code)),
            None => out.refuse(
                VALUE_CODE_REFUSED,
                &format!("{pointer}/valueCodeableConcept/coding/{place}/code"),
                Some(term::text(code)),
            ),
        }
    }
}

/// Each number of a value: its node where the value is read, and what is wrong with it where
/// it stands.
fn write_numbers(numbers: &[Number], refused: bool, pointer: &str, out: &mut Out) {
    for number in numbers {
        let decimal = number.written.as_deref().and_then(read_decimal);
        let comparator = number.comparator();
        let unit_code = member(number.quantity, "code");
        let ucum = quantity::ucum(number.quantity);
        if let (false, Some(written), Some(decimal)) = (refused, &number.written, &decimal) {
            out.write_on(
                Subject::Version,
                number.link,
                Object::Node(number.role.to_owned()),
            );
            quantity::write(
                number.role,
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
const RANGE_TEXT: &str = "https://ns.cascadeprotocol.org/cascade#referenceRangeText";
const REFERENCE_LOW: &str = "https://ns.cascadeprotocol.org/cascade#referenceRangeLow";
const REFERENCE_HIGH: &str = "https://ns.cascadeprotocol.org/cascade#referenceRangeHigh";
const RANGE_REPEATED: &str =
    "https://ns.cascadeprotocol.org/adapter/fhir-r4/v1-draft#labResultRangeRepeated";

/// **reference-range.** A lab result's reference ranges, of which one is carried: the one that
/// is normal where no other is, or the only range. A range is normal where its type is
/// `normal`, or where it has no type: "If this element is not present then the normal range is
/// assumed" (`Observation.referenceRange.type`). Of several with not exactly one normal, none is
/// carried.
///
/// - The text is the carried range's text; where it has none, its bounds as the source wrote
///   them, `low-high`, `>=low` or `<=high`, and the unit of the low bound, else of the high.
/// - Its bounds are quantity nodes, `reference-low` and `reference-high`, and neither is
///   written where either holds a number that is no decimal, or a comparator.
/// - Of any other range, the text is refused at the text and each bound at its number.
/// - Of every bound: a number that is no decimal is refused at the number, a comparator at the
///   comparator, and a unit code outside UCUM at the code.
struct ReferenceRange;

impl ReferenceRange {
    fn make(_: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(ReferenceRange))
    }
}

impl Rule for ReferenceRange {
    fn reads(&self) -> Reads<'_> {
        Reads::Members(&[
            "low/value",
            "low/unit",
            "low/system",
            "low/code",
            "high/value",
            "high/unit",
            "high/system",
            "high/code",
            "type/coding/system",
            "type/coding/code",
            "text",
        ])
    }

    fn apply<'t>(&'t self, ranges: &Value, pointer: &str, _: &Ctx, out: &mut Out<'_, 't>) {
        let ranges = items(Some(ranges));
        let normal = |range: &Value| match member(range, "type") {
            None => true,
            Some(kind) => items(member(kind, "coding"))
                .iter()
                .any(|coding| is(coding, RANGE_MEANING, "normal")),
        };
        let normals: Vec<usize> = (0..ranges.len())
            .filter(|place| normal(&ranges[*place]))
            .collect();
        let carried = match (ranges.len(), normals.as_slice()) {
            (1, _) => Some(0),
            (_, [only]) => Some(*only),
            _ => None,
        };
        let written = |quantity: Option<&Value>| quantity.and_then(quantity::written);
        const SIDES: [(&str, &str, &str); 2] = [
            ("low", "reference-low", REFERENCE_LOW),
            ("high", "reference-high", REFERENCE_HIGH),
        ];

        if let Some(chosen) = carried.map(|place| &ranges[place]) {
            let (low, high) = (member(chosen, "low"), member(chosen, "high"));
            let text = member(chosen, "text")
                .and_then(literal)
                .or_else(|| quantity::bounds_as_written(low, high).map(term::text));
            if let Some(text) = text {
                out.write(RANGE_TEXT, text);
            }
        }

        for (place, range) in ranges.iter().enumerate() {
            let at = format!("{pointer}/{place}");
            let is_carried = carried == Some(place);
            if !is_carried {
                if let Some(text) = member(range, "text") {
                    out.refuse(RANGE_REPEATED, &format!("{at}/text"), literal(text));
                }
            }
            let bounds_read = SIDES.iter().all(|(side, _, _)| {
                let quantity = member(range, side);
                match written(quantity) {
                    Some(number) => {
                        read_decimal(&number).is_some()
                            && quantity
                                .is_none_or(|quantity| member(quantity, "comparator").is_none())
                    }
                    None => true,
                }
            });
            for (side, role, link) in SIDES {
                if let Some(quantity) = member(range, side) {
                    let carry = is_carried && bounds_read;
                    write_bound(quantity, &at, (side, role, link), carry, !is_carried, out);
                }
            }
        }
    }
}

/// One bound of a reference range: its node where the range's bounds are carried, and what is
/// refused of it where it stands. `repeated` says the range is one whose bounds are not read.
fn write_bound(
    quantity: &Value,
    at: &str,
    (side, role, link): (&str, &'static str, &'static str),
    carried: bool,
    repeated: bool,
    out: &mut Out,
) {
    let number = quantity::written(quantity);
    let decimal = number.as_deref().and_then(read_decimal);
    let comparator = member(quantity, "comparator");
    let unit_code = member(quantity, "code");
    let ucum = quantity::ucum(quantity);
    if let Some(number) = number.as_deref().filter(|_| repeated) {
        let held = Some(term::text(number));
        out.refuse(RANGE_REPEATED, &format!("{at}/{side}/value"), held);
    }
    if let (true, None, Some(number), Some(decimal)) = (carried, comparator, &number, &decimal) {
        out.write_on(Subject::Version, link, Object::Node(role.to_owned()));
        quantity::write(role, quantity, number, decimal, None, out);
    }
    if let (Some(number), None) = (&number, &decimal) {
        let held = Some(term::text(number.as_str()));
        out.refuse(NUMBER_REFUSED, &format!("{at}/{side}/value"), held);
    }
    if let (Some(code), None) = (unit_code, ucum) {
        out.refuse(
            UNIT_OUTSIDE_UCUM,
            &format!("{at}/{side}/code"),
            literal(code),
        );
    }
    if let Some(comparator) = comparator {
        out.refuse(
            BOUND_WITH_COMPARATOR,
            &format!("{at}/{side}/comparator"),
            literal(comparator),
        );
    }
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

/// **lab-absent-reason.** A lab result's `dataAbsentReason` stands for its value, of whatever
/// kind: each coding whose code its system defines as a reason a value is absent is why the
/// result's value kind is absent. A coding of another system, a code its system does not
/// define, and any coding beside a value the result states, is refused at the coding, holding
/// its code.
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
        const NODE: &str = "absent-resultValueKind";
        let with_value = VALUES
            .iter()
            .any(|name| member(ctx.record.resource, name).is_some());
        for (place, coding) in items(Some(codings)).iter().enumerate() {
            let code = member(coding, "code");
            let reason = member(coding, "system")
                .and_then(Value::as_str)
                .zip(code.and_then(as_text))
                .and_then(|(system, code)| ctx.codes.code_iri(system, &code))
                .filter(|reason| !with_value && ctx.codes.is_absent_reason(reason));
            match reason {
                Some(reason) => {
                    let node = || Subject::Node(NODE.to_owned());
                    out.write_on(
                        Subject::Version,
                        VALUE_ABSENT_FOR_REASON,
                        Object::Node(NODE.to_owned()),
                    );
                    out.write_on(node(), ABSENT_VALUE_PROPERTY, term::iri(KIND));
                    out.write_on(node(), ABSENT_REASON_CODE, term::iri(reason));
                }
                None => out.refuse(
                    REASON_NOT_CARRIED,
                    &format!("{pointer}/{place}"),
                    code.and_then(literal),
                ),
            }
        }
    }
}
