//! A Quantity as a node of a version, and the bounds of a range as text.

use crate::{text, UCUM, XSD_DECIMAL};
use cascade_convert::rules::{as_text, member};
use cascade_convert::{literal, term, Out, Subject};
use serde_json::Value;

const DECIMAL_VALUE: &str = "https://ns.cascadeprotocol.org/cascade#decimalValue";
const WRITTEN_VALUE: &str = "https://ns.cascadeprotocol.org/cascade#writtenValue";
const COMPARATOR: &str = "https://ns.cascadeprotocol.org/cascade#quantityComparator";
const UCUM_UNIT: &str = "https://ns.cascadeprotocol.org/cascade#ucumUnit";
const UNIT_TEXT: &str = "https://ns.cascadeprotocol.org/cascade#unitText";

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
    let on = || Subject::Node(node.to_owned());
    out.write_on(on(), DECIMAL_VALUE, term::typed(canonical, XSD_DECIMAL));
    out.write_on(on(), WRITTEN_VALUE, term::text(written));
    if let Some(comparator) = comparator {
        out.write_on(on(), COMPARATOR, term::text(comparator));
    }
    if let Some(code) = ucum(quantity).and_then(literal) {
        out.write_on(on(), UCUM_UNIT, code);
    }
    if let Some(unit) = member(quantity, "unit").and_then(literal) {
        out.write_on(on(), UNIT_TEXT, unit);
    }
}

/// The bounds of a range as the source wrote them: `low-high`, `>=low` or `<=high`, and the unit
/// of the low bound, else of the high.
pub(crate) fn bounds_as_written(low: Option<&Value>, high: Option<&Value>) -> Option<String> {
    let value = |of: Option<&Value>| of.and_then(written);
    let bounds = match (value(low), value(high)) {
        (Some(low), Some(high)) => format!("{low}-{high}"),
        (Some(low), None) => format!(">={low}"),
        (None, Some(high)) => format!("<={high}"),
        (None, None) => return None,
    };
    let unit = |of: Option<&Value>| {
        value(of)
            .and(of)
            .and_then(|quantity| member(quantity, "unit"))
            .and_then(as_text)
    };
    Some(match unit(low).or_else(|| unit(high)) {
        Some(unit) => format!("{bounds} {unit}"),
        None => bounds,
    })
}
