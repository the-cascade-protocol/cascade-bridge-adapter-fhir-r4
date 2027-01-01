//! Which kind an Observation is, and what its result holds.

use crate::rules::said;
use crate::values::{
    display, in_r4, is_absence, label, one_or_many, read_date, superseded, write_coding, Coding,
    CodingTo, DATA_ABSENT_REASON, DATA_ABSENT_REASON_EXTENSION,
};
use crate::{
    codings, is, quantity, reference, regex, text, COMPARATORS, LOINC, SNOMED, XSD_DECIMAL,
};
use cascade_convert::rules::{as_text, items, member, read_decimal, SPACE};
use cascade_convert::term;
use cascade_convert::write::local;
use cascade_convert::{literal, CodeSystems, Ctx, Make, Object, Out, Params, Reads, Rule, Subject};
use regex::Regex;
use serde_json::Value;
use std::sync::LazyLock;

const CATEGORIES: &str = "http://terminology.hl7.org/CodeSystem/observation-category";

const KIND: &str = "https://ns.cascadeprotocol.org/cascade#resultValueKind";
const QUANTITY_KIND: &str = "https://ns.cascadeprotocol.org/cascade#QuantityResultValue";
const RATIO_KIND: &str = "https://ns.cascadeprotocol.org/cascade#RatioResultValue";
const RANGE_KIND: &str = "https://ns.cascadeprotocol.org/cascade#RangeResultValue";
const CODED_KIND: &str = "https://ns.cascadeprotocol.org/cascade#CodedResultValue";
const TEXT_KIND: &str = "https://ns.cascadeprotocol.org/cascade#TextResultValue";
const BOOLEAN_KIND: &str = "https://ns.cascadeprotocol.org/cascade#BooleanResultValue";
const DATE_TIME_KIND: &str = "https://ns.cascadeprotocol.org/cascade#DateTimeResultValue";
const TIME_KIND: &str = "https://ns.cascadeprotocol.org/cascade#TimeResultValue";
const PERIOD_KIND: &str = "https://ns.cascadeprotocol.org/cascade#PeriodResultValue";
const SAMPLED_KIND: &str = "https://ns.cascadeprotocol.org/cascade#SampledDataResultValue";
const VALUE_BOOLEAN: &str = "https://ns.cascadeprotocol.org/cascade#resultValueBoolean";
const VALUE_DATE_TIME: &str = "https://ns.cascadeprotocol.org/cascade#resultValueDateTime";
const VALUE_TIME_OF_DAY: &str = "https://ns.cascadeprotocol.org/cascade#resultValueTimeOfDay";
const VALUE_PERIOD_START: &str = "https://ns.cascadeprotocol.org/cascade#resultValuePeriodStart";
const VALUE_PERIOD_END: &str = "https://ns.cascadeprotocol.org/cascade#resultValuePeriodEnd";
const SAMPLED_DATA: &str = "https://ns.cascadeprotocol.org/cascade#sampledData";
const SAMPLED_ORIGIN: &str = "https://ns.cascadeprotocol.org/cascade#sampledDataOrigin";
const SAMPLE_INTERVAL: &str = "https://ns.cascadeprotocol.org/cascade#sampleIntervalMilliseconds";
const SAMPLED_FACTOR: &str = "https://ns.cascadeprotocol.org/cascade#sampledDataFactor";
const SAMPLED_LOWER: &str = "https://ns.cascadeprotocol.org/cascade#sampledDataLowerLimit";
const SAMPLED_UPPER: &str = "https://ns.cascadeprotocol.org/cascade#sampledDataUpperLimit";
const SAMPLED_DIMENSIONS: &str = "https://ns.cascadeprotocol.org/cascade#sampledDataDimensions";
const SAMPLED_VALUES: &str = "https://ns.cascadeprotocol.org/cascade#sampledDataValues";
const PADDED_DATE_TIME: &str = "https://ns.cascadeprotocol.org/cascade#paddedDateTime";
const PADDED_DATE_TIME_PROPERTY: &str =
    "https://ns.cascadeprotocol.org/cascade#paddedDateTimeProperty";
const TIME_AS_WRITTEN: &str = "https://ns.cascadeprotocol.org/cascade#timeAsWritten";
const XSD_BOOLEAN: &str = "http://www.w3.org/2001/XMLSchema#boolean";
const XSD_INTEGER: &str = "http://www.w3.org/2001/XMLSchema#integer";
const XSD_TIME: &str = "http://www.w3.org/2001/XMLSchema#time";
const VALUE_NOT_READ: &str =
    "https://ns.cascadeprotocol.org/adapter/fhir-r4/v1-draft#observationValueNotRead";
const VALUE_REPEATED: &str =
    "https://ns.cascadeprotocol.org/adapter/fhir-r4/v1-draft#observationValueRepeated";
const SAMPLED_REFUSED: &str =
    "https://ns.cascadeprotocol.org/adapter/fhir-r4/v1-draft#sampledDataNotCarried";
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
        "components" => Components::make,
        "observation-member" => ObservationMember::make,
        _ => return None,
    })
}

/// Whether a category of the Observation is this code of HL7's observation categories, under the
/// address R4 gives them or, where the category has none of R4's there, the one FHIR gave before.
fn in_category(resource: &Value, code: &str, codes: &CodeSystems) -> bool {
    one_or_many(member(resource, "category"))
        .iter()
        .map(|category| items(member(category, "coding")))
        .any(|codings| {
            codings.iter().any(|coding| {
                is(coding, CATEGORIES, code)
                    || text(coding, "code") == Some(code)
                        && text(coding, "system").and_then(|system| in_r4(system, code, codes))
                            == Some(CATEGORIES)
                        && !superseded(coding, codings, codes)
            })
        })
}

/// The kind of an Observation, as its table's `when` names it. A Variant and a Diagnostic
/// Implication of the Genomics Reporting IG are kinds of their own, whatever their category.
///
/// A category of laboratory makes a lab result. Any other Observation is an observation: with
/// another category or none, its source does not say a laboratory generated it (R4's
/// observation-category `laboratory`: "The results of observations generated by laboratories").
/// A panel is of the kind its own category makes: its members decide nothing.
pub(crate) fn kind(resource: &Value, codes: &CodeSystems) -> &'static str {
    if let Some(genomics) = crate::genomics::kind(resource) {
        return genomics;
    }
    if in_category(resource, "laboratory", codes) {
        "lab-result"
    } else {
        "observation"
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

/// **lab-value.** A result's value is of one of the kinds of `cascade:ResultValueKinds`: a
/// valueQuantity or a valueInteger is a quantity, a valueRatio a ratio, a valueRange a range, each number a node of the version
/// keyed by its role in the record (the converter names it by its link and content); a
/// valueCodeableConcept is coded, its SNOMED CT and LOINC codes as IRIs and its text or first
/// display as the value's text, a code in any other system refused; a valueString is text.
/// A valueBoolean is a boolean, false as much as true; a valueDateTime a date-time and a
/// valueTime a time of day, hours, minutes and seconds; a valuePeriod a period of the bounds it
/// states, none of them written where one is no date; a valueSampledData a node of its origin,
/// interval and dimensions, which it must state, and its factor, limits and data. What is not
/// read is refused where it stands, and nothing of it is written. An Observation that states two
/// `value[x]` is not valid R4: each is refused and none is read.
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
        Reads::Members(VALUE_READS)
    }

    fn apply<'t>(&'t self, resource: &Value, pointer: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        write_value(resource, pointer, &Holder::version(), ctx, out);
    }
}

/// What a result's value reads of the Observation, or of a component.
const VALUE_READS: &[&str] = &[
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
    "valueBoolean",
    "valueDateTime",
    "valueTime",
    "valuePeriod/start",
    "valuePeriod/end",
    "valueSampledData/origin/value",
    "valueSampledData/origin/unit",
    "valueSampledData/origin/system",
    "valueSampledData/origin/code",
    "valueSampledData/origin/comparator",
    "valueSampledData/period",
    "valueSampledData/factor",
    "valueSampledData/lowerLimit",
    "valueSampledData/upperLimit",
    "valueSampledData/dimensions",
    "valueSampledData/data",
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
    let stated: Vec<&str> = VALUES
        .into_iter()
        .filter(|name| member(resource, name).is_some())
        .collect();
    if stated.len() > 1 {
        for name in stated {
            let held = Some(term::text(words(resource, name, ctx)));
            out.refuse(VALUE_REPEATED, &format!("{pointer}/{name}"), held);
        }
        return false;
    }
    match stated.first() {
        Some(&"valueBoolean") => return write_boolean(resource, pointer, holder, out),
        Some(&"valueDateTime") => return write_date_time(resource, pointer, holder, out),
        Some(&"valueTime") => return write_time(resource, pointer, holder, out),
        Some(&"valuePeriod") => return write_period(resource, pointer, holder, ctx, out),
        Some(&"valueSampledData") => return write_sampled(resource, pointer, holder, out),
        _ => {}
    }
    let numbers = numbers(resource);
    let refused = numbers.iter().any(Number::is_refused);
    let quantity = member(resource, "valueQuantity");
    let integer = member(resource, "valueInteger");
    let coded = member(resource, "valueCodeableConcept");
    let stated = member(resource, "valueString");
    let string =
        stated.filter(|value| value.as_str().is_some_and(|value| !value.trim().is_empty()));
    if let Some(unread) = stated.filter(|_| string.is_none()) {
        let at = format!("{pointer}/valueString");
        out.refuse(VALUE_NOT_READ, &at, literal(unread));
    }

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
            member(coded, "text")
                .and_then(literal)
                .or_else(|| display(coded, ctx).and_then(literal))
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

/// What a value holds, in words, for a finding.
fn words(resource: &Value, name: &str, ctx: &Ctx) -> String {
    let Some(value) = member(resource, name) else {
        return name.to_owned();
    };
    let of = |holder: &Value, part: &str| member(holder, part).and_then(as_text);
    let quantity = |quantity: &Value| {
        let number = of(quantity, "value")
            .map(|number| format!("{}{number}", of(quantity, "comparator").unwrap_or_default()));
        let unit = of(quantity, "unit").or_else(|| of(quantity, "code"));
        let parts: Vec<String> = number.into_iter().chain(unit).collect();
        (!parts.is_empty()).then(|| parts.join(" "))
    };
    let read = as_text(value).or_else(|| match name {
        "valueQuantity" => quantity(value),
        "valueCodeableConcept" => of(value, "text")
            .or_else(|| display(value, ctx).and_then(as_text))
            .or_else(|| {
                items(member(value, "coding"))
                    .first()
                    .and_then(|coding| of(coding, "code"))
            }),
        "valueRange" => quantity::bounds_as_written(member(value, "low"), member(value, "high")),
        "valueRatio" => {
            let part = |part: &str| member(value, part).and_then(quantity).unwrap_or_default();
            Some(format!("{}:{}", part("numerator"), part("denominator")))
        }
        "valuePeriod" => {
            let bounds: Vec<String> = ["start", "end"]
                .iter()
                .filter_map(|bound| of(value, bound))
                .collect();
            (!bounds.is_empty()).then(|| bounds.join("/"))
        }
        "valueSampledData" => of(value, "data"),
        _ => None,
    });
    read.unwrap_or_else(|| name.to_owned())
}

/// The kind of a value and the one term that holds it.
fn write_kind<'t>(
    holder: &Holder,
    kind: &str,
    (predicate, object): (&'t str, term::Term),
    out: &mut Out<'_, 't>,
) {
    holder.write(out, KIND, term::iri(kind));
    holder.write(out, predicate, object);
}

/// A time of the value that was padded to the second, kept as written on a node of the holder.
fn write_padded<'t>(holder: &Holder, predicate: &'t str, written: &str, out: &mut Out<'_, 't>) {
    let node = holder.key(&format!("padded-{}", local(predicate)));
    holder.write(out, PADDED_DATE_TIME, Object::Node(node.clone()));
    out.write_on(
        Subject::Node(node.clone()),
        PADDED_DATE_TIME_PROPERTY,
        term::iri(predicate),
    );
    out.write_on(Subject::Node(node), TIME_AS_WRITTEN, term::text(written));
}

/// Why a property of the holder has no value, as its own node: `reason` under `term`, its code or
/// its words.
fn write_reason<'t>(
    holder: &Holder,
    predicate: &str,
    term: &'t str,
    reason: impl Into<Object>,
    out: &mut Out<'_, 't>,
) {
    let node = holder.key(&format!("absent-{}", local(predicate)));
    holder.write(out, VALUE_ABSENT_FOR_REASON, Object::Node(node.clone()));
    let on = || Subject::Node(node.clone());
    out.write_on(on(), ABSENT_VALUE_PROPERTY, term::iri(predicate));
    out.write_on(on(), term, reason);
}

/// A value that is not in FHIR's form of its type: refused where it stands, holding it.
fn refuse_value(value: &Value, at: &str, name: &str, out: &mut Out) {
    let held = literal(value).or_else(|| Some(term::text(name)));
    out.refuse(VALUE_NOT_READ, at, held);
}

fn write_boolean<'t>(
    resource: &Value,
    pointer: &str,
    holder: &Holder,
    out: &mut Out<'_, 't>,
) -> bool {
    let Some(value) = member(resource, "valueBoolean") else {
        return false;
    };
    let Some(said) = value.as_bool() else {
        refuse_value(
            value,
            &format!("{pointer}/valueBoolean"),
            "valueBoolean",
            out,
        );
        return false;
    };
    let object = term::typed(said.to_string(), XSD_BOOLEAN);
    write_kind(holder, BOOLEAN_KIND, (VALUE_BOOLEAN, object), out);
    true
}

fn write_date_time<'t>(
    resource: &Value,
    pointer: &str,
    holder: &Holder,
    out: &mut Out<'_, 't>,
) -> bool {
    let Some(value) = member(resource, "valueDateTime") else {
        return false;
    };
    let Some((read, padded)) = value.as_str().and_then(read_date) else {
        refuse_value(
            value,
            &format!("{pointer}/valueDateTime"),
            "valueDateTime",
            out,
        );
        return false;
    };
    write_kind(holder, DATE_TIME_KIND, (VALUE_DATE_TIME, read), out);
    if padded {
        let written = value.as_str().unwrap_or_default();
        write_padded(holder, VALUE_DATE_TIME, written, out);
    }
    true
}

/// FHIR's `time`: hours, minutes and seconds, with no day and no zone.
static TIME_OF_DAY: LazyLock<Regex> =
    LazyLock::new(|| regex(r"^([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9](\.[0-9]+)?$"));

fn write_time<'t>(resource: &Value, pointer: &str, holder: &Holder, out: &mut Out<'_, 't>) -> bool {
    let Some(value) = member(resource, "valueTime") else {
        return false;
    };
    let Some(written) = value.as_str().filter(|time| TIME_OF_DAY.is_match(time)) else {
        refuse_value(value, &format!("{pointer}/valueTime"), "valueTime", out);
        return false;
    };
    let object = term::typed(written, XSD_TIME);
    write_kind(holder, TIME_KIND, (VALUE_TIME_OF_DAY, object), out);
    true
}

/// A period of the bounds it states. A bound that is no date refuses them all: written without it,
/// the period would be open where the source closed it.
fn write_period<'t>(
    resource: &Value,
    pointer: &str,
    holder: &Holder,
    ctx: &Ctx,
    out: &mut Out<'_, 't>,
) -> bool {
    let Some(period) = member(resource, "valuePeriod") else {
        return false;
    };
    let at = format!("{pointer}/valuePeriod");
    if !period.is_object() {
        refuse_value(period, &at, "valuePeriod", out);
        return false;
    }
    let bounds: Vec<(&str, &'static str, &Value)> =
        [("start", VALUE_PERIOD_START), ("end", VALUE_PERIOD_END)]
            .into_iter()
            .filter_map(|(bound, link)| Some((bound, link, member(period, bound)?)))
            .collect();
    let read: Vec<_> = bounds
        .iter()
        .filter_map(|(_, link, value)| Some((*link, *value, value.as_str().and_then(read_date)?)))
        .collect();
    let mut wrote = false;
    if read.len() < bounds.len() {
        for (bound, _, value) in &bounds {
            refuse_value(value, &format!("{at}/{bound}"), bound, out);
        }
    } else if !read.is_empty() {
        holder.write(out, KIND, term::iri(PERIOD_KIND));
        for (link, value, (object, padded)) in read {
            holder.write(out, link, object);
            if padded {
                write_padded(holder, link, value.as_str().unwrap_or_default(), out);
            }
        }
        wrote = true;
    }
    for (bound, link) in [("_start", VALUE_PERIOD_START), ("_end", VALUE_PERIOD_END)] {
        if member(period, &bound[1..]).is_some() {
            continue;
        }
        let extensions = items(member(period, bound).and_then(|held| member(held, "extension")));
        for (place, extension) in extensions.iter().enumerate() {
            let url = member(extension, "url").and_then(Value::as_str);
            let Some(code) = member(extension, "valueCode")
                .filter(|_| url == Some(DATA_ABSENT_REASON_EXTENSION))
            else {
                continue;
            };
            let reason = as_text(code)
                .and_then(|code| ctx.codes.code_iri(DATA_ABSENT_REASON, &code))
                .filter(|reason| ctx.codes.is_absent_reason(reason));
            match reason {
                Some(reason) => {
                    write_reason(holder, link, ABSENT_REASON_CODE, term::iri(&reason), out);
                    out.carried(&format!("{at}/{bound}/extension/{place}"));
                    wrote = true;
                }
                None => out.refuse(
                    REASON_NOT_CARRIED,
                    &format!("{at}/{bound}/extension/{place}/valueCode"),
                    literal(code),
                ),
            }
        }
    }
    wrote
}

/// What a series of samples states, read whole or not at all.
struct Series<'v> {
    origin: (&'v Value, String, String),
    interval: String,
    dimensions: u64,
    /// The factor and limits it states.
    numbers: Vec<(&'static str, String)>,
    data: Option<term::Term>,
}

/// Each part of a series that cannot be read: its place within `valueSampledData` and what it
/// holds. A part that must be stated and is not stands for the series itself, once.
type Unread = Vec<(String, Option<term::Term>)>;

fn read_series(sampled: &Value) -> Result<Series<'_>, Unread> {
    let mut unread = Unread::new();
    let mut missing = false;
    let decimal = |value: &Value| as_text(value).and_then(|written| read_decimal(&written));

    let origin = member(sampled, "origin");
    missing |= origin.is_none();
    let origin = origin.and_then(|origin| {
        if let Some(comparator) = member(origin, "comparator") {
            unread.push(("/origin/comparator".to_owned(), literal(comparator)));
            return None;
        }
        let read = member(origin, "value")
            .and_then(as_text)
            .and_then(|written| Some((read_decimal(&written)?, written)));
        match read {
            Some((canonical, written)) => Some((origin, written, canonical)),
            None => {
                let held = ["value", "unit", "code"]
                    .iter()
                    .find_map(|part| member(origin, part).and_then(literal));
                let held = held.unwrap_or_else(|| term::text("origin"));
                unread.push(("/origin".to_owned(), Some(held)));
                None
            }
        }
    });
    let interval = member(sampled, "period");
    missing |= interval.is_none();
    let interval = interval.and_then(|period| {
        let read = decimal(period).filter(|read| !read.starts_with('-'));
        if read.is_none() {
            unread.push(("/period".to_owned(), literal(period)));
        }
        read
    });
    let dimensions = member(sampled, "dimensions");
    missing |= dimensions.is_none();
    let dimensions = dimensions.and_then(|dimensions| {
        let read = as_text(dimensions)
            .and_then(|written| written.parse::<u64>().ok())
            .filter(|count| *count > 0);
        if read.is_none() {
            unread.push(("/dimensions".to_owned(), literal(dimensions)));
        }
        read
    });
    let mut numbers = Vec::new();
    for (name, link) in [
        ("factor", SAMPLED_FACTOR),
        ("lowerLimit", SAMPLED_LOWER),
        ("upperLimit", SAMPLED_UPPER),
    ] {
        if let Some(value) = member(sampled, name) {
            match decimal(value) {
                Some(read) => numbers.push((link, read)),
                None => unread.push((format!("/{name}"), literal(value))),
            }
        }
    }
    let data = member(sampled, "data").and_then(|data| {
        let read = data.as_str().filter(|words| !words.is_empty());
        if read.is_none() {
            unread.push(("/data".to_owned(), literal(data)));
        }
        read.and_then(|_| literal(data))
    });
    if missing {
        let held = member(sampled, "data").and_then(literal);
        let held = held.unwrap_or_else(|| term::text("valueSampledData"));
        unread.push((String::new(), Some(held)));
    }
    match (origin, interval, dimensions) {
        (Some(origin), Some(interval), Some(dimensions)) if unread.is_empty() => Ok(Series {
            origin,
            interval,
            dimensions,
            numbers,
            data,
        }),
        _ => Err(unread),
    }
}

/// A series of samples as a node of the holder, with its origin a quantity node under it.
fn write_sampled<'t>(
    resource: &Value,
    pointer: &str,
    holder: &Holder,
    out: &mut Out<'_, 't>,
) -> bool {
    let Some(sampled) = member(resource, "valueSampledData") else {
        return false;
    };
    let at = format!("{pointer}/valueSampledData");
    if !sampled.is_object() {
        refuse_value(sampled, &at, "valueSampledData", out);
        return false;
    }
    let series = match read_series(sampled) {
        Ok(series) => series,
        Err(unread) => {
            for (part, held) in unread {
                out.refuse(SAMPLED_REFUSED, &format!("{at}{part}"), held);
            }
            return false;
        }
    };
    let node = holder.key("sampled-data");
    let link = Object::Node(node.clone());
    holder.write(out, KIND, term::iri(SAMPLED_KIND));
    holder.write(out, SAMPLED_DATA, link);
    let on = || Subject::Node(node.clone());

    let (origin, written, canonical) = series.origin;
    let origin_node = format!("{node}-origin");
    out.write_on(on(), SAMPLED_ORIGIN, Object::Node(origin_node.clone()));
    quantity::write(&origin_node, origin, &written, &canonical, None, out);
    if let (Some(code), None) = (member(origin, "code"), quantity::ucum(origin)) {
        out.refuse(
            UNIT_OUTSIDE_UCUM,
            &format!("{at}/origin/code"),
            literal(code),
        );
    }
    let decimal = |number: String| term::typed(number, XSD_DECIMAL);
    out.write_on(on(), SAMPLE_INTERVAL, decimal(series.interval));
    for (link, number) in series.numbers {
        out.write_on(on(), link, decimal(number));
    }
    out.write_on(
        on(),
        SAMPLED_DIMENSIONS,
        term::typed(series.dimensions.to_string(), XSD_INTEGER),
    );
    if let Some(data) = series.data {
        out.write_on(on(), SAMPLED_VALUES, data);
    }
    true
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
/// reported. Every range is carried and none is picked: FHIR gives each its own appliesTo and age, and which one is the result's is for whoever reads the pod.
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
        let worded = member(range, "text");
        let words = worded.filter(|held| held.as_str().is_some_and(|held| !held.trim().is_empty()));
        if let Some(unread) = worded.filter(|_| words.is_none()) {
            out.refuse(RANGE_NOT_CARRIED, &format!("{at}/text"), literal(unread));
        }
        let text = words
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
const ABSENT_REASON_TEXT: &str = "https://ns.cascadeprotocol.org/cascade#absentReasonText";
const REASON_NOT_CARRIED: &str =
    "https://ns.cascadeprotocol.org/adapter/fhir-r4/v1-draft#absentReasonNotCarried";

/// **lab-absent-reason.** A result's `dataAbsentReason` stands for its value, of whatever kind:
/// each coding whose code its system defines as a reason a value is absent is why the result's
/// value kind is absent. A coding of another system, a code its system does not define, and any
/// coding beside a value the result states, is refused at the coding, holding its code; one with
/// no code, at its system, holding it, else at its display. Its words ([`write_absent`]) say why
/// too, with a code or alone; a text beside a value, or that says nothing, is refused at the text.
struct LabAbsentReason;

impl LabAbsentReason {
    fn make(_: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(LabAbsentReason))
    }
}

impl Rule for LabAbsentReason {
    fn reads(&self) -> Reads<'_> {
        Reads::Members(&["text", "coding/system", "coding/code"])
    }

    fn apply<'t>(&'t self, reason: &Value, pointer: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        write_absent(
            ctx.record.resource,
            reason,
            pointer,
            &Holder::version(),
            ctx,
            out,
        );
    }
}

/// Writes why a result has no value, from its `dataAbsentReason`, which stands at `pointer`;
/// `result` is the Observation or the component whose value it is. Its words are its text or, where
/// it has none, each display of a code that is not carried. Whether a reason was written.
fn write_absent<'t>(
    result: &Value,
    concept: &Value,
    pointer: &str,
    holder: &Holder,
    ctx: &Ctx,
    out: &mut Out<'_, 't>,
) -> bool {
    if !concept.is_object() {
        out.refuse(REASON_NOT_CARRIED, pointer, literal(concept));
        return false;
    }
    if let Some(held) = member(concept, "coding").filter(|held| !held.is_array()) {
        let at = format!("{pointer}/coding");
        out.refuse(REASON_NOT_CARRIED, &at, literal(held));
    }
    let with_value = VALUES.iter().any(|name| member(result, name).is_some());
    let codings = items(member(concept, "coding"));
    let words = |held: Option<&Value>| {
        said(held)
            .filter(|held| held.is_string() && !with_value)
            .and_then(literal)
    };
    let mut wrote = false;
    let text = words(member(concept, "text"));
    let has_text = text.is_some();
    if let Some(text) = text {
        wrote = true;
        write_reason(holder, KIND, ABSENT_REASON_TEXT, text, out);
    } else if let Some(text) = member(concept, "text") {
        out.refuse(
            REASON_NOT_CARRIED,
            &format!("{pointer}/text"),
            literal(text),
        );
    }
    for (place, coding) in codings.iter().enumerate() {
        let code = member(coding, "code");
        let reason = member(coding, "system")
            .and_then(Value::as_str)
            .and_then(|system| ctx.codes.read(system))
            .zip(code.and_then(as_text))
            .and_then(|(system, code)| ctx.codes.code_iri(&system, &code))
            .filter(|reason| !with_value && ctx.codes.is_absent_reason(reason));
        match reason {
            Some(reason) => {
                wrote = true;
                write_reason(holder, KIND, ABSENT_REASON_CODE, term::iri(&reason), out);
            }
            None => {
                let (part, held) = match code {
                    Some(code) => (String::new(), literal(code)),
                    None => ["system", "display"]
                        .iter()
                        .find_map(|name| {
                            let held = member(coding, name).and_then(literal)?;
                            Some((format!("/{name}"), Some(held)))
                        })
                        .unwrap_or_default(),
                };
                let at = format!("{pointer}/coding/{place}{part}");
                out.refuse(REASON_NOT_CARRIED, &at, held);
                if let Some(display) = words(member(coding, "display")).filter(|_| !has_text) {
                    wrote = true;
                    write_reason(holder, KIND, ABSENT_REASON_TEXT, display, out);
                    out.carried(&format!("{pointer}/coding/{place}/display"));
                }
            }
        }
    }
    wrote
}

const COMPONENT_LINK: &str = "https://ns.cascadeprotocol.org/cascade#component";
const TEST_NAME: &str = "https://ns.cascadeprotocol.org/cascade#testName";
const TEST_CODE: &str = "https://ns.cascadeprotocol.org/cascade#testCode";
const TEST_CODE_OTHER: &str = "https://ns.cascadeprotocol.org/cascade#testCodeInOtherSystem";
const INTERPRETATION_CODE: &str = "https://ns.cascadeprotocol.org/cascade#resultInterpretationCode";
const INTERPRETATION_TEXT: &str = "https://ns.cascadeprotocol.org/cascade#resultInterpretationText";
pub(crate) const INTERPRETATION_SYSTEM: &str =
    "http://terminology.hl7.org/CodeSystem/v3-ObservationInterpretation";
const INTERPRETATION_NOT_CARRIED: &str =
    "https://ns.cascadeprotocol.org/adapter/fhir-r4/v1-draft#labResultInterpretationNotCarried";
const COMPONENT_NOT_A_LIST: &str =
    "https://ns.cascadeprotocol.org/adapter/fhir-r4/v1-draft#observationComponentNotAList";
const COMPONENT_READS: &[&str] = &[
    "code/text",
    "code/coding/display",
    "code/coding/system",
    "code/coding/code",
    "interpretation/coding/system",
    "interpretation/coding/code",
    "dataAbsentReason/text",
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
    "valueBoolean",
    "valueDateTime",
    "valueTime",
    "valuePeriod/start",
    "valuePeriod/end",
    "valueSampledData/origin/value",
    "valueSampledData/origin/unit",
    "valueSampledData/origin/system",
    "valueSampledData/origin/code",
    "valueSampledData/origin/comparator",
    "valueSampledData/period",
    "valueSampledData/factor",
    "valueSampledData/lowerLimit",
    "valueSampledData/upperLimit",
    "valueSampledData/dimensions",
    "valueSampledData/data",
    "interpretation/text",
    "interpretation/coding/display",
];

/// **components.** Each component of an Observation is a node of its version under
/// `cascade:component`, with what a component holds of its own: its code (`testName`, and
/// `testCode` or `testCodeInOtherSystem` as the Observation's are), its value of one of the kinds
/// of `cascade:ResultValueKinds`, its interpretation flags and words, why its value is absent, and its reference ranges, each as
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
        Reads::Members(COMPONENT_READS)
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
            if let Some(name) = code.and_then(|code| label(code, ctx)) {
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
            let flags = member(component, "interpretation");
            for (nth, flag) in one_or_many(flags).iter().enumerate() {
                let at = match flags {
                    Some(Value::Array(_)) => format!("{at}/interpretation/{nth}"),
                    _ => format!("{at}/interpretation"),
                };
                if let Some(words) = label(flag, ctx) {
                    holder.write(out, INTERPRETATION_TEXT, words);
                    wrote = true;
                }
                for (of, coding) in items(member(flag, "coding")).iter().enumerate() {
                    let at = format!("{at}/coding/{of}");
                    wrote |=
                        self.interpretation
                            .write_on(coding, &at, Some(&holder.subject), ctx, out);
                }
            }
            if let Some(ranges) = member(component, "referenceRange") {
                wrote |= write_ranges(ranges, &format!("{at}/referenceRange"), &holder, ctx, out);
            }
            if let Some(reason) = member(component, "dataAbsentReason") {
                let at = format!("{at}/dataAbsentReason");
                wrote |= write_absent(component, reason, &at, &holder, ctx, out);
            }
            if wrote {
                out.write_on(Subject::Version, COMPONENT_LINK, Object::Node(key));
            }
        }
    }
}

/// **observation-member.** The record of the lab result or observation a panel's member names,
/// as [`reference::record`] names it. An Observation the document holds is named only where it
/// is one of those: never a variant or a diagnostic implication. Any other member, and the panel
/// itself, names none and is refused at the reference, holding it.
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
