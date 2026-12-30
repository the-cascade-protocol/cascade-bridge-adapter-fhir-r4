//! What a medication says of the product and of its substitution: the form, ingredients, batch and
//! package amount of the Medication a reference names, and a request's and a dispense's
//! substitution.

use crate::fields::{is_element, listed, refuse_unless, words, write_terms, Terms};
use crate::medication::{write_absence, write_date_on};
use crate::participant::{write_participant, How, Scope};
use crate::values::{label, read_date, DATA_ABSENT_REASON, DATA_ABSENT_REASON_EXTENSION};
use crate::{first_code, quantity, text, UCUM};
use cascade_convert::rules::{as_text, items, member};
use cascade_convert::term::{self, Term};
use cascade_convert::{literal, Ctx, Make, Object, Out, Params, Reads, Rule, Subject};
use serde_json::{json, Value};

const ELEMENT_NOT_READ: &str = fhirr4!("elementNotRead");
const INGREDIENT_NOT_CARRIED: &str = fhirr4!("ingredientNotCarried");
const RATIO_NOT_CARRIED: &str = fhirr4!("ratioNotCarried");
const UNIT_OUTSIDE_UCUM: &str = fhirr4!("doseUnitCodeOutsideUcum");
const XSD_BOOLEAN: &str = "http://www.w3.org/2001/XMLSchema#boolean";

/// What is read of a Medication a reference names.
pub(crate) const MEDICATION_MEMBERS: &[&str] = &[
    "manufacturer/reference",
    "manufacturer/display",
    "manufacturer/type",
    "code/coding/system",
    "code/coding/code",
    "code/coding/display",
    "code/text",
    "form/text",
    "form/coding/system",
    "form/coding/code",
    "form/coding/display",
    "ingredient/itemCodeableConcept/text",
    "ingredient/itemCodeableConcept/coding/system",
    "ingredient/itemCodeableConcept/coding/code",
    "ingredient/itemCodeableConcept/coding/display",
    "ingredient/itemReference/reference",
    "ingredient/itemReference/display",
    "ingredient/isActive",
    "ingredient/strength/numerator/value",
    "ingredient/strength/numerator/comparator",
    "ingredient/strength/numerator/unit",
    "ingredient/strength/numerator/system",
    "ingredient/strength/numerator/code",
    "ingredient/strength/denominator/value",
    "ingredient/strength/denominator/comparator",
    "ingredient/strength/denominator/unit",
    "ingredient/strength/denominator/system",
    "ingredient/strength/denominator/code",
    "batch/lotNumber",
    "batch/expirationDate",
    "amount/numerator/value",
    "amount/numerator/comparator",
    "amount/numerator/unit",
    "amount/numerator/system",
    "amount/numerator/code",
    "amount/denominator/value",
    "amount/denominator/comparator",
    "amount/denominator/unit",
    "amount/denominator/system",
    "amount/denominator/code",
];

pub(crate) fn named(name: &str) -> Option<Make> {
    Some(match name {
        "requested-substitution" => RequestedSubstitution::make,
        "dispensed-substitution" => DispensedSubstitution::make,
        _ => return None,
    })
}

/// The product a Medication says it is, written on the version that names it: its form, a node
/// each ingredient, its batch, and its amount as the package amount. With `quiet` nothing is
/// refused: a Medication is no record, so what is not carried of it is refused where it stands.
pub(crate) fn write_product<'a, 't>(
    medication: &Value,
    pointer: &str,
    quiet: bool,
    scope: Scope<'a>,
    ctx: &Ctx<'a>,
    out: &mut Out<'_, 't>,
) {
    if let Some(form) = member(medication, "form") {
        let to = Terms::coded(
            cascade!("medicationFormText"),
            cascade!("medicationFormCode"),
            cascade!("medicationFormCodeInOtherSystem"),
        );
        let at = format!("{pointer}/form");
        write_terms(form, &at, to, &Subject::Version, ctx, quiet, out);
    }
    if let Some(ingredients) = member(medication, "ingredient") {
        let at = format!("{pointer}/ingredient");
        match ingredients.as_array().filter(|list| !list.is_empty()) {
            Some(list) => {
                for (place, ingredient) in list.iter().enumerate() {
                    let at = format!("{at}/{place}");
                    write_ingredient(ingredient, &at, quiet, ctx, out);
                }
            }
            None => refuse_unless(quiet, ELEMENT_NOT_READ, &at, literal(ingredients), out),
        }
    }
    if let Some(batch) = member(medication, "batch") {
        write_batch(batch, &format!("{pointer}/batch"), quiet, ctx, out);
    }
    if let Some(amount) = member(medication, "amount") {
        let terms = [
            (
                cascade!("medicationPackageAmountNumerator"),
                "package-amount-numerator",
            ),
            (
                cascade!("medicationPackageAmountDenominator"),
                "package-amount-denominator",
            ),
        ];
        let at = format!("{pointer}/amount");
        write_ratio(amount, &at, terms, &Subject::Version, quiet, out);
    }
    if let Some(manufacturer) = member(medication, "manufacturer") {
        let how = How {
            predicate: cascade!("manufacturer"),
            actor: None,
            types: None,
            organization: true,
        };
        let at = format!("{pointer}/manufacturer");
        let on = Subject::Version;
        write_participant(manufacturer, &at, &how, &on, scope, quiet, ctx, out);
    }
}

/// An ingredient, a node where it names something: its concept, else the display of its reference.
/// A reference links no record, as a Substance is none.
fn write_ingredient<'t>(
    ingredient: &Value,
    at: &str,
    quiet: bool,
    ctx: &Ctx,
    out: &mut Out<'_, 't>,
) {
    let node = format!("ingredient:{at}");
    let on = Subject::Node(node.clone());
    let concept = member(ingredient, "itemCodeableConcept");
    let mut named = concept.is_some_and(|concept| {
        let to = Terms::coded(
            cascade!("ingredientText"),
            cascade!("ingredientCode"),
            cascade!("ingredientCodeInOtherSystem"),
        );
        let at = format!("{at}/itemCodeableConcept");
        write_terms(concept, &at, to, &on, ctx, quiet, out)
    });
    if let Some(reference) = member(ingredient, "itemReference") {
        let at = format!("{at}/itemReference");
        let display = member(reference, "display");
        match display.and_then(words).filter(|_| concept.is_none()) {
            Some(shown) => {
                out.write_on(on.clone(), cascade!("ingredientText"), term::text(shown));
                named = true;
            }
            None => {
                if let Some(display) = display {
                    let at = format!("{at}/display");
                    refuse_unless(quiet, ELEMENT_NOT_READ, &at, literal(display), out);
                }
            }
        }
        match member(reference, "reference") {
            Some(written) => {
                let at = format!("{at}/reference");
                refuse_unless(quiet, INGREDIENT_NOT_CARRIED, &at, literal(written), out);
            }
            None if display.is_none() => {
                refuse_unless(quiet, INGREDIENT_NOT_CARRIED, &at, literal(reference), out);
            }
            None => {}
        }
    }
    if !named {
        refuse_unless(quiet, INGREDIENT_NOT_CARRIED, at, literal(ingredient), out);
        return;
    }
    out.write_on(Subject::Version, cascade!("ingredient"), Object::Node(node));
    match member(ingredient, "isActive") {
        Some(Value::Bool(active)) => {
            let active = term::typed(active.to_string(), XSD_BOOLEAN);
            out.write_on(on.clone(), cascade!("ingredientIsActive"), active);
        }
        Some(other) => {
            let at = format!("{at}/isActive");
            refuse_unless(quiet, ELEMENT_NOT_READ, &at, literal(other), out);
        }
        None => {}
    }
    if let Some(strength) = member(ingredient, "strength") {
        let terms = [
            (
                cascade!("ingredientStrengthNumerator"),
                "strength-numerator",
            ),
            (
                cascade!("ingredientStrengthDenominator"),
                "strength-denominator",
            ),
        ];
        write_ratio(strength, &format!("{at}/strength"), terms, &on, quiet, out);
    }
}

/// The two parts of a Ratio, each a quantity node under `on`: both, or neither (FHIR's rat-1).
fn write_ratio<'t>(
    ratio: &Value,
    at: &str,
    terms: [(&'t str, &str); 2],
    on: &Subject,
    quiet: bool,
    out: &mut Out<'_, 't>,
) {
    let parts = ["numerator", "denominator"].map(|name| (name, member(ratio, name)));
    let read = parts.map(|(_, part)| part.and_then(|part| quantity::carried(part, false)));
    let [Some(top), Some(bottom)] = read else {
        let mut said = false;
        for (name, part) in parts {
            if let Some(part) = part {
                said = true;
                let held = ["value", "code", "unit", "system"]
                    .iter()
                    .find_map(|name| member(part, name))
                    .and_then(literal)
                    .or_else(|| literal(part));
                let at = format!("{at}/{name}");
                refuse_unless(quiet, RATIO_NOT_CARRIED, &at, held, out);
            }
        }
        if !said {
            refuse_unless(quiet, RATIO_NOT_CARRIED, at, literal(ratio), out);
        }
        return;
    };
    for (((name, part), (predicate, key)), read) in parts.into_iter().zip(terms).zip([top, bottom])
    {
        let Some(part) = part else {
            continue;
        };
        let node = format!("{key}:{at}");
        out.write_on(on.clone(), predicate, Object::Node(node.clone()));
        quantity::write(
            &node,
            part,
            &read.written,
            &read.canonical,
            read.comparator.as_deref(),
            out,
        );
        if let Some(code) = member(part, "code").filter(|_| text(part, "system") != Some(UCUM)) {
            let at = format!("{at}/{name}/code");
            refuse_unless(quiet, UNIT_OUTSIDE_UCUM, &at, literal(code), out);
        }
    }
}

/// A Medication's batch, one node of the version where it states a lot number or an expiration
/// date, or why one is absent.
fn write_batch<'t>(batch: &Value, at: &str, quiet: bool, ctx: &Ctx, out: &mut Out<'_, 't>) {
    if !batch.as_object().is_some_and(|members| !members.is_empty()) {
        refuse_unless(quiet, ELEMENT_NOT_READ, at, literal(batch), out);
        return;
    }
    let node = format!("batch:{at}");
    let mut wrote = false;
    if let Some(lot) = member(batch, "lotNumber") {
        match words(lot) {
            Some(lot) => {
                let on = Subject::Node(node.clone());
                out.write_on(on, cascade!("batchLotNumber"), term::text(lot));
                wrote = true;
            }
            None => {
                let at = format!("{at}/lotNumber");
                refuse_unless(quiet, ELEMENT_NOT_READ, &at, literal(lot), out);
            }
        }
    }
    if let Some(when) = member(batch, "expirationDate") {
        if !quiet || when.as_str().and_then(read_date).is_some() {
            let at = format!("{at}/expirationDate");
            let property = cascade!("batchExpirationDate");
            wrote |= write_date_on(&node, property, when, &at, out);
        }
    }
    for (name, property) in [
        ("lotNumber", cascade!("batchLotNumber")),
        ("expirationDate", cascade!("batchExpirationDate")),
    ] {
        if let Some(element) = member(batch, &format!("_{name}")) {
            let stated = member(batch, name).is_some();
            let at = format!("{at}/_{name}");
            wrote |= absence(&node, property, element, stated, &at, quiet, ctx, out);
        }
    }
    if wrote {
        out.write_on(Subject::Version, cascade!("batch"), Object::Node(node));
    }
}

/// [`write_absence`], or with `quiet` only what it would write.
#[allow(clippy::too_many_arguments)]
fn absence<'t>(
    node: &str,
    property: &'t str,
    element: &Value,
    stated: bool,
    at: &str,
    quiet: bool,
    ctx: &Ctx,
    out: &mut Out<'_, 't>,
) -> bool {
    if !quiet {
        return write_absence(node, property, element, stated, at, ctx, out);
    }
    let defined = items(member(element, "extension")).iter().find(|held| {
        text(held, "url") == Some(DATA_ABSENT_REASON_EXTENSION)
            && member(held, "valueCode")
                .and_then(as_text)
                .and_then(|code| ctx.codes.code_iri(DATA_ABSENT_REASON, &code))
                .is_some_and(|reason| ctx.codes.is_absent_reason(&reason))
    });
    match defined.filter(|_| !stated) {
        Some(held) => {
            let only = json!({ "extension": [held] });
            write_absence(node, property, &only, false, at, ctx, out)
        }
        None => false,
    }
}

/// Each concept of a substitution that is not carried, its type and every reason, as one value.
fn all_words(concepts: [Option<&Value>; 2], ctx: &Ctx) -> Option<Term> {
    let mut said: Vec<Term> = concepts
        .into_iter()
        .flatten()
        .flat_map(|concept| match concept.as_array() {
            Some(list) if !list.is_empty() => list.iter().collect(),
            _ => vec![concept],
        })
        .filter_map(|concept| {
            first_words(Some(concept), ctx).or_else(|| first_code(concept).and_then(literal))
        })
        .collect();
    if said.len() < 2 {
        return said.pop();
    }
    let words = |term: &Term| match term {
        Term::Literal(literal) => literal.value().to_owned(),
        other => other.to_string(),
    };
    Some(term::text(
        said.iter().map(words).collect::<Vec<_>>().join("; "),
    ))
}

/// The words of a reason, or of another concept, that its substitution is not carried with.
fn first_words(concept: Option<&Value>, ctx: &Ctx) -> Option<Term> {
    let concept = concept?;
    let one = concept
        .as_array()
        .and_then(|list| list.first())
        .unwrap_or(concept);
    label(one, ctx).or_else(|| literal(one))
}

/// **requested-substitution.** A request's `substitution`, one node of the version: whether it is
/// allowed, as `allowedBoolean` or as the concept, and why. FHIR's `allowed[x]` is one of the two,
/// so the second is refused. One that says nothing of what is allowed is refused whole.
struct RequestedSubstitution {
    gap: String,
}

impl RequestedSubstitution {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(RequestedSubstitution { gap: row.gap()? }))
    }
}

impl Rule for RequestedSubstitution {
    fn reads(&self) -> Reads<'_> {
        Reads::Members(&[
            "allowedBoolean",
            "allowedCodeableConcept/text",
            "allowedCodeableConcept/coding/system",
            "allowedCodeableConcept/coding/code",
            "allowedCodeableConcept/coding/display",
            "reason/text",
            "reason/coding/system",
            "reason/coding/code",
            "reason/coding/display",
        ])
    }

    fn apply<'t>(&'t self, value: &Value, pointer: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        if !is_element(value, pointer, ELEMENT_NOT_READ, out) {
            return;
        }
        let node = format!("substitution:{pointer}");
        let on = Subject::Node(node.clone());
        let mut allowed = false;
        let boolean = member(value, "allowedBoolean");
        match boolean {
            Some(Value::Bool(said)) => {
                let said = term::typed(said.to_string(), XSD_BOOLEAN);
                out.write_on(on.clone(), cascade!("substitutionAllowed"), said);
                allowed = true;
            }
            Some(other) => {
                let at = format!("{pointer}/allowedBoolean");
                out.refuse(ELEMENT_NOT_READ, &at, literal(other));
            }
            None => {}
        }
        if let Some(element) = member(value, "_allowedBoolean") {
            let at = format!("{pointer}/_allowedBoolean");
            let property = cascade!("substitutionAllowed");
            let stated = boolean.is_some();
            allowed |= write_absence(&node, property, element, stated, &at, ctx, out);
        }
        if let Some(concept) = member(value, "allowedCodeableConcept") {
            let at = format!("{pointer}/allowedCodeableConcept");
            if allowed {
                out.refuse(ELEMENT_NOT_READ, &at, first_words(Some(concept), ctx));
            } else {
                let to = Terms::coded(
                    cascade!("substitutionAllowedText"),
                    cascade!("substitutionAllowedCode"),
                    cascade!("substitutionAllowedCodeInOtherSystem"),
                );
                allowed = write_terms(concept, &at, to, &on, ctx, false, out);
            }
        }
        let reason = member(value, "reason");
        if !allowed {
            out.refuse(&self.gap, pointer, all_words([None, reason], ctx));
            return;
        }
        if let Some(reason) = reason {
            write_reason(reason, &format!("{pointer}/reason"), &on, ctx, out);
        }
        let link = cascade!("requestedSubstitution");
        out.write_on(Subject::Version, link, Object::Node(node));
    }
}

fn write_reason<'t>(reason: &Value, at: &str, on: &Subject, ctx: &Ctx, out: &mut Out<'_, 't>) {
    let to = Terms::coded(
        cascade!("substitutionReasonText"),
        cascade!("substitutionReasonCode"),
        cascade!("substitutionReasonCodeInOtherSystem"),
    );
    write_terms(reason, at, to, on, ctx, false, out);
}

/// **dispensed-substitution.** A dispense's `substitution`, one node of the version: whether one
/// was made, which FHIR requires, its type and every reason. One that does not say whether one was
/// made is refused whole.
struct DispensedSubstitution {
    gap: String,
}

impl DispensedSubstitution {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(DispensedSubstitution { gap: row.gap()? }))
    }
}

impl Rule for DispensedSubstitution {
    fn reads(&self) -> Reads<'_> {
        Reads::Members(&[
            "wasSubstituted",
            "type/text",
            "type/coding/system",
            "type/coding/code",
            "type/coding/display",
            "reason/text",
            "reason/coding/system",
            "reason/coding/code",
            "reason/coding/display",
            "responsibleParty/reference",
            "responsibleParty/display",
            "responsibleParty/type",
        ])
    }

    fn apply<'t>(&'t self, value: &Value, pointer: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        if !is_element(value, pointer, ELEMENT_NOT_READ, out) {
            return;
        }
        let node = format!("substitution:{pointer}");
        let on = Subject::Node(node.clone());
        let mut said = false;
        let made = member(value, "wasSubstituted");
        match made {
            Some(Value::Bool(made)) => {
                let made = term::typed(made.to_string(), XSD_BOOLEAN);
                out.write_on(on.clone(), cascade!("wasSubstituted"), made);
                said = true;
            }
            Some(other) => {
                let at = format!("{pointer}/wasSubstituted");
                out.refuse(ELEMENT_NOT_READ, &at, literal(other));
            }
            None => {}
        }
        if let Some(element) = member(value, "_wasSubstituted") {
            let at = format!("{pointer}/_wasSubstituted");
            let property = cascade!("wasSubstituted");
            said |= write_absence(&node, property, element, made.is_some(), &at, ctx, out);
        }
        if !said {
            let held = all_words([member(value, "type"), member(value, "reason")], ctx);
            out.refuse(&self.gap, pointer, held);
            return;
        }
        if let Some(kind) = member(value, "type") {
            let to = Terms::coded(
                cascade!("substitutionTypeText"),
                cascade!("substitutionTypeCode"),
                cascade!("substitutionTypeCodeInOtherSystem"),
            );
            let at = format!("{pointer}/type");
            write_terms(kind, &at, to, &on, ctx, false, out);
        }
        if let Some(reasons) = member(value, "reason") {
            let at = format!("{pointer}/reason");
            if reasons.as_array().is_none_or(|list| list.is_empty()) {
                out.refuse(ELEMENT_NOT_READ, &at, literal(reasons));
            }
            for (place, reason) in items(Some(reasons)).iter().enumerate() {
                write_reason(reason, &format!("{at}/{place}"), &on, ctx, out);
            }
        }
        if let Some(parties) = member(value, "responsibleParty") {
            let how = How {
                predicate: cascade!("substitutionResponsibleParty"),
                actor: None,
                types: None,
                organization: false,
            };
            let at = format!("{pointer}/responsibleParty");
            let parties = listed(parties, &at, ELEMENT_NOT_READ, out);
            for (place, party) in parties.iter().enumerate() {
                let at = format!("{at}/{place}");
                let scope = Scope::of(ctx);
                write_participant(party, &at, &how, &on, scope, false, ctx, out);
            }
        }
        let link = cascade!("dispensedSubstitution");
        out.write_on(Subject::Version, link, Object::Node(node));
    }
}
