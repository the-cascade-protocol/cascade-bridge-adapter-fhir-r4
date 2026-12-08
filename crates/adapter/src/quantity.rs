//! A Quantity as a node of a version, and the bounds of a range as text.

use crate::{text, UCUM};
use cascade_convert::rules::{as_text, member};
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
