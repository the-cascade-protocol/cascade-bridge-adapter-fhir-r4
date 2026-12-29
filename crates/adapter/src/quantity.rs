//! A Quantity as a node of a version, and the bounds of a range as text.

use crate::{text, COMPARATORS, UCUM};
use cascade_convert::rules::{as_text, member, read_decimal};
use cascade_convert::{literal, Out};
use serde_json::Value;

/// A Quantity's number as the source wrote it.
pub(crate) fn written(quantity: &Value) -> Option<String> {
    member(quantity, "value").and_then(as_text)
}

/// A Quantity's unit code, where its system is UCUM's.
pub(crate) fn ucum(quantity: &Value) -> Option<&Value> {
    member(quantity, "code").filter(|_| text(quantity, "system") == Some(UCUM))
}

/// Writes a number on a node of the version: as the source wrote it, as a canonical decimal,
/// the comparator where the caller carries one, and the unit of the Quantity that holds it, a
/// UCUM code only where its system is UCUM's.
pub(crate) fn write(
    node: &str,
    quantity: &Value,
    written: &str,
    canonical: &str,
    comparator: Option<&str>,
    out: &mut Out,
) {
    let read = cascade_convert::write::Quantity {
        written,
        canonical,
        comparator,
        ucum: ucum(quantity).and_then(literal),
        unit: member(quantity, "unit").and_then(literal),
    };
    cascade_convert::write::quantity(node, read, out);
}

/// The bounds of a range as the source wrote them: `low-high`, `>=low` or `<=high`, and the unit
/// of the low bound, else of the high.
pub(crate) fn bounds_as_written(low: Option<&Value>, high: Option<&Value>) -> Option<String> {
    let value = |of: Option<&Value>| of.and_then(written);
    let unit = |of: Option<&Value>| {
        value(of)
            .and(of)
            .and_then(|quantity| member(quantity, "unit"))
            .and_then(as_text)
    };
    let unit = unit(low).or_else(|| unit(high));
    let (low, high) = (value(low), value(high));
    let bound = |written| (written, false);
    cascade_convert::write::bounds_text(
        low.as_deref().map(bound),
        high.as_deref().map(bound),
        unit.as_deref(),
    )
}

/// [`bounds_as_written`], none where a bound states a comparator: the text would give a closed range
/// for one the source left open at a side (a reference range's fallback text).
pub(crate) fn bounds_as_written_unqualified(
    low: Option<&Value>,
    high: Option<&Value>,
) -> Option<String> {
    let compared =
        |of: Option<&Value>| of.is_some_and(|bound| member(bound, "comparator").is_some());
    if compared(low) || compared(high) {
        return None;
    }
    bounds_as_written(low, high)
}

/// A Quantity of a dosage that can be a node: its number and the comparator it is carried with.
pub(crate) struct Carried {
    pub(crate) written: String,
    pub(crate) canonical: String,
    pub(crate) comparator: Option<String>,
}

/// What of a Quantity a dosage carries: a number that is a decimal, and a comparator only where
/// the quantity may state one (`simple` is FHIR's SimpleQuantity, which may not) and it is one of
/// R4's four. None where the quantity is carried in neither form.
pub(crate) fn carried(quantity: &Value, simple: bool) -> Option<Carried> {
    let written = written(quantity)?;
    let canonical = read_decimal(&written)?;
    let comparator = match member(quantity, "comparator") {
        None => None,
        Some(_) if simple => return None,
        Some(comparator) => Some(
            as_text(comparator).filter(|comparator| COMPARATORS.contains(&comparator.as_str()))?,
        ),
    };
    Some(Carried {
        written,
        canonical,
        comparator,
    })
}
