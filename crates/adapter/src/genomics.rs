//! The Genomics Reporting IG's Variant and Diagnostic Implication: what a variant's components
//! state, and what an interpretation says of a variant.

use crate::organization::Standings;
use crate::reference::{self, Server, Written};
use crate::values::read_date;
use crate::{
    codings, first_code, is, regex, text, ATTRIBUTED_TO, FROM_DOCUMENT, FROM_SERVER, GENOMICS,
    LOINC, SPACE,
};
use cascade_convert::rules::{items, member};
use cascade_convert::term;
use cascade_convert::{literal, record_name, Ctx, Make, Out, Params, Reads, Rule};
use regex::Regex;
use serde_json::Value;
use std::collections::BTreeSet;
use std::sync::LazyLock;

pub(crate) fn named(name: &str) -> Option<Make> {
    Some(match name {
        "variant-components" => VariantComponents::make,
        "variant-presence" => VariantPresence::make,
        "components-not-read" => ComponentsNotRead::make,
        "acmg-classification" => Classification::make,
        "day-of" => DayOf::make,
        "subject-variant" => SubjectVariant::make,
        "interpreting-lab" => InterpretingLab::make,
        _ => return None,
    })
}

/// The map from a classification's LOINC answer, in lower case, to ACMG's term.
pub(crate) const ACMG: &str = "acmg-classifications";

const HGVS: &str = "http://varnomen.hgvs.org";
const CLINVAR: &str = "http://www.ncbi.nlm.nih.gov/clinvar";
const HGNC: [&str; 2] = [
    "http://www.genenames.org/geneId",
    "http://www.genenames.org",
];
const HGVS_COMPONENT: &str = "48004-6";
const CLINVAR_COMPONENT: &str = "81252-9";
const GENE_COMPONENT: &str = "48018-6";
const CLASSIFICATION_COMPONENT: &str = "53037-8";

macro_rules! terms {
    ($stem:literal: $($name:ident = $local:literal;)*) => {
        $(const $name: &str = concat!($stem, $local);)*
    };
}

terms! { "https://ns.cascadeprotocol.org/cascade#":
    HGVS_EXPRESSION = "hgvsCodingDnaExpression";
    CLINVAR_ID = "clinvarVariationId";
    GENE_SYMBOL = "geneSymbol";
    ACMG_CLASSIFICATION = "acmgClassification";
    SUBJECT_VARIANT = "subjectVariant";
}

terms! { "https://ns.cascadeprotocol.org/adapter/fhir-r4/v1-draft#":
    HGVS_NOT_CODING = "variantHgvsNotCoding";
    HGVS_NO_REFERENCE = "variantHgvsNoReferenceSequence";
    HGVS_STRIPPED = "variantHgvsGeneOrProtein";
    HGVS_REPEATED = "variantHgvsRepeated";
    DISCRETE_VARIANT_CODE = "variantDiscreteVariantCode";
    CLINVAR_NOT_VARIATION = "variantClinvarNotVariation";
    CLINVAR_REPEATED = "variantClinvarRepeated";
    GENE_REPEATED = "variantGeneRepeated";
    GENE_WITHOUT_SYMBOL = "variantGeneWithoutSymbol";
    COMPONENT_NOT_CARRIED = "observationComponentDataNotCarried";
    CLASSIFICATION = "interpretationClassification";
    VARIANT_LINK = "interpretationVariantLink";
    DERIVED_FROM_NOT_CARRIED = "derivedFromNotCarried";
    ONLY_ONE_ORGANIZATION = "performerCarriedOnlyAsOneOrganizationRecord";
}

const XSD_DATE: &str = "http://www.w3.org/2001/XMLSchema#date";
const XSD_BOOLEAN: &str = "http://www.w3.org/2001/XMLSchema#boolean";

/// Whether a component's code has this LOINC code.
fn is_component(component: &Value, code: &str) -> bool {
    codings(component, "code")
        .iter()
        .any(|coding| is(coding, LOINC, code))
}

/// Which kind of genomics Observation one is, as its table's `when` names it: a Diagnostic
/// Implication, by its code; else a Variant, by its LOINC code 69548-6, whatever its value.
/// None for any other Observation.
pub(crate) fn kind(resource: &Value) -> Option<&'static str> {
    let code = codings(resource, "code");
    if code
        .iter()
        .any(|coding| is(coding, GENOMICS, "diagnostic-implication"))
    {
        return Some("interpretation");
    }
    code.iter()
        .any(|coding| is(coding, LOINC, "69548-6"))
        .then_some("variant")
}

/// Each `value[x]` member of a resource.
fn values(resource: &Value) -> impl Iterator<Item = (&String, &Value)> {
    resource
        .as_object()
        .into_iter()
        .flatten()
        .filter(|(name, value)| name.starts_with("value") && !value.is_null())
}

static PROTEIN: LazyLock<Regex> = LazyLock::new(|| regex(r"[ \t\n\r]*\(p\..*\)$"));
static GENE: LazyLock<Regex> = LazyLock::new(|| regex(r"^([^:() \t\n\r]+)\([^()]*\):"));
static CODING_EXPRESSION: LazyLock<Regex> = LazyLock::new(|| {
    regex(r"^((NM|NG|XM|NC)_[0-9]+\.[0-9]+|LRG_[0-9]+(t[0-9]+)?):c\.[^ \t\n\r]+$")
});
static OTHER_EXPRESSION: LazyLock<Regex> = LazyLock::new(|| regex(r"(^|:)[gmnopr]\."));
static VERSIONED: LazyLock<Regex> = LazyLock::new(|| regex(r"^(VCV[0-9]+)\.[0-9]+$"));
static VCV: LazyLock<Regex> = LazyLock::new(|| regex(r"^(VCV)?0*"));
static DIGITS: LazyLock<Regex> = LazyLock::new(|| regex(r"^[1-9][0-9]*$"));

/// An HGVS expression without the gene in parentheses and the protein change after it.
fn hgvs_normal(trimmed: &str) -> String {
    let without_protein = PROTEIN.replace(trimmed, "");
    GENE.replace(&without_protein, "$1:").into_owned()
}

/// The digits of a ClinVar variation's code: its version, `VCV` and leading zeros left out.
fn clinvar_digits(written: &str) -> String {
    let unversioned = VERSIONED.replace(written.trim_matches(SPACE), "$1");
    VCV.replace(&unversioned, "").into_owned()
}

/// Each coding of the answers of the components with this LOINC code, with where it stands
/// from the list of components.
fn answers<'v>(
    components: &'v [Value],
    code: &'v str,
) -> impl Iterator<Item = (String, &'v Value)> {
    components
        .iter()
        .enumerate()
        .filter(move |(_, component)| is_component(component, code))
        .flat_map(|(at, component)| {
            codings(component, "valueCodeableConcept")
                .iter()
                .enumerate()
                .map(move |(place, coding)| {
                    (format!("/{at}/valueCodeableConcept/coding/{place}"), coding)
                })
        })
}

/// **variant-components.** What a variant's components state: its HGVS expression, its ClinVar
/// ID and its gene. A value is carried only where the variant states it once: two different
/// values of a field state none, and each is refused as repeated.
///
/// - The HGVS expression is the code, in HGVS's system, of the answer of the component 48004-6,
///   in the vocabulary's normal form: the reference sequence with its version, a colon and
///   `c.`, then the change. The gene in parentheses and the protein change are left out, and
///   the expression is refused for what was left out. One not in that form is not carried, and
///   is refused as no coding expression, or as naming no reference sequence with a version.
/// - The ClinVar ID is the digits of the code, in ClinVar's system, of the answer of the
///   component 81252-9, without `VCV`, its version or leading zeros. A code that is no
///   variation's is refused, and so is a code of another system.
/// - The gene symbol is the display of the answer of the component 48018-6 in either system
///   HGNC is written with. A gene with no display is refused at the coding, holding its code.
///
/// Each refusal is at the code, or the display of a repeated gene, holding it.
struct VariantComponents;

impl VariantComponents {
    fn make(_: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(VariantComponents))
    }
}

impl Rule for VariantComponents {
    fn reads(&self) -> Reads<'_> {
        Reads::Members(&[
            "code/coding/system",
            "code/coding/code",
            "valueCodeableConcept/coding/system",
            "valueCodeableConcept/coding/code",
            "valueCodeableConcept/coding/display",
        ])
    }

    fn apply<'t>(&'t self, components: &Value, pointer: &str, _: &Ctx, out: &mut Out<'_, 't>) {
        let components = items(Some(components));

        let expressions: Vec<(String, &str, String)> = answers(components, HGVS_COMPONENT)
            .filter(|(_, coding)| text(coding, "system") == Some(HGVS))
            .filter_map(|(at, coding)| {
                let written = text(coding, "code")?;
                Some((at, written, hgvs_normal(written.trim_matches(SPACE))))
            })
            .collect();
        for (at, written, normal) in &expressions {
            let at = format!("{pointer}{at}/code");
            let held = || Some(term::text(*written));
            let valid = CODING_EXPRESSION.is_match(normal);
            let repeated = expressions.iter().any(|(_, _, other)| other != normal);
            if valid && !repeated {
                out.write(HGVS_EXPRESSION, term::text(normal.as_str()));
            }
            if !valid {
                let gap = if OTHER_EXPRESSION.is_match(normal) {
                    HGVS_NOT_CODING
                } else {
                    HGVS_NO_REFERENCE
                };
                out.refuse(gap, &at, held());
            }
            if normal != written.trim_matches(SPACE) {
                out.refuse(HGVS_STRIPPED, &at, held());
            }
            if repeated {
                out.refuse(HGVS_REPEATED, &at, held());
            }
        }

        let ids: Vec<(String, &str, Option<String>)> = answers(components, CLINVAR_COMPONENT)
            .filter_map(|(at, coding)| {
                let system = text(coding, "system")?;
                let written = text(coding, "code")?;
                let digits = (system == CLINVAR).then(|| clinvar_digits(written));
                Some((at, written, digits))
            })
            .collect();
        let valid_ids: BTreeSet<&str> = ids
            .iter()
            .filter_map(|(_, _, digits)| digits.as_deref())
            .filter(|digits| DIGITS.is_match(digits))
            .collect();
        for (at, written, digits) in &ids {
            let gap = match digits.as_deref() {
                None => Some(DISCRETE_VARIANT_CODE),
                Some(digits) if !DIGITS.is_match(digits) => Some(CLINVAR_NOT_VARIATION),
                Some(_) if valid_ids.len() > 1 => Some(CLINVAR_REPEATED),
                Some(digits) => {
                    out.write(CLINVAR_ID, term::text(digits));
                    None
                }
            };
            if let Some(gap) = gap {
                let at = format!("{pointer}{at}/code");
                out.refuse(gap, &at, Some(term::text(*written)));
            }
        }

        let genes: Vec<(String, &Value, Option<&str>)> = answers(components, GENE_COMPONENT)
            .filter(|(_, coding)| {
                text(coding, "system").is_some_and(|system| HGNC.contains(&system))
            })
            .map(|(at, coding)| {
                let symbol = text(coding, "display")
                    .map(|display| display.trim_matches(SPACE))
                    .filter(|symbol| !symbol.is_empty());
                (at, coding, symbol)
            })
            .collect();
        let symbols: BTreeSet<&str> = genes.iter().filter_map(|(_, _, symbol)| *symbol).collect();
        for (at, coding, symbol) in &genes {
            let written = member(coding, "display")
                .or_else(|| member(coding, "code"))
                .and_then(literal)
                .or_else(|| Some(term::text("")));
            match symbol {
                Some(symbol) if symbols.len() == 1 => out.write(GENE_SYMBOL, term::text(*symbol)),
                Some(_) => out.refuse(GENE_REPEATED, &format!("{pointer}{at}/display"), written),
                None => out.refuse(GENE_WITHOUT_SYMBOL, &format!("{pointer}{at}"), written),
            }
        }
    }
}

/// LOINC's answer list LL1971-2, whether a variant is present: Present, Absent, No call and
/// Indeterminate.
const PRESENCE: [&str; 4] = ["LA9633-4", "LA9634-2", "LA18198-4", "LA11884-6"];
const ABSENT: &str = "LA9634-2";

/// **variant-presence.** Whether a variant is present: the one answer of LOINC's LL1971-2 its
/// `valueCodeableConcept` states, as the answer's LOINC IRI, and, for Absent, the row's
/// `stated-absent` as true. A variant with no value states neither.
///
/// `value[x]` is a choice of one: where two are stated, both are refused and neither is read.
///
/// A coding that is no such answer is refused at its code, else its system. Two different
/// answers state no presence, and each is refused at its code. A value with no coding, or of
/// another type, is refused at the value, holding its text, else the value, else its name.
struct VariantPresence {
    predicate: String,
    stated_absent: String,
    gap: String,
}

impl VariantPresence {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(VariantPresence {
            predicate: row.predicate()?,
            stated_absent: row
                .optional_iri("stated-absent")
                .ok_or_else(|| "the rule variant-presence needs `stated-absent`".to_owned())?,
            gap: row.gap()?,
        }))
    }
}

impl Rule for VariantPresence {
    fn reads(&self) -> Reads<'_> {
        Reads::Members(&[
            "valueCodeableConcept/coding/system",
            "valueCodeableConcept/coding/code",
        ])
    }

    fn apply<'t>(&'t self, resource: &Value, pointer: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let stated_twice = values(resource).nth(1).is_some();
        for (name, value) in values(resource) {
            let at = format!("{pointer}/{name}");
            let coded = codings(resource, "valueCodeableConcept");
            if stated_twice || name != "valueCodeableConcept" || coded.is_empty() {
                let held = first_code(value)
                    .or_else(|| member(value, "text"))
                    .and_then(literal)
                    .or_else(|| literal(value))
                    .or_else(|| Some(term::text(name.as_str())));
                out.refuse(&self.gap, &at, held);
                continue;
            }
            let answer = |coding: &Value| {
                PRESENCE
                    .into_iter()
                    .find(|answer| is(coding, LOINC, answer))
            };
            let stated: BTreeSet<&str> = coded.iter().filter_map(answer).collect();
            for (place, coding) in coded.iter().enumerate() {
                if stated.len() == 1 && answer(coding).is_some() {
                    continue;
                }
                let part = if member(coding, "code").is_some() {
                    "code"
                } else {
                    "system"
                };
                if let Some(held) = member(coding, part).and_then(literal) {
                    let at = format!("{at}/coding/{place}/{part}");
                    out.refuse(&self.gap, &at, Some(held));
                }
            }
            let mut stated = stated.into_iter();
            if let (Some(answer), None) = (stated.next(), stated.next()) {
                if let Some(iri) = ctx.codes.code_iri(LOINC, answer) {
                    out.write(&self.predicate, term::iri(iri));
                }
                if answer == ABSENT {
                    out.write(&self.stated_absent, term::typed("true", XSD_BOOLEAN));
                }
            }
        }
    }
}

/// **components-not-read.** What a variant's or a diagnostic implication's components give
/// that nothing reads: every coding's code, and a coded answer's display, is reported, but for
/// what the row's `of` reads or refuses itself, and the display beside a code that is read.
///
/// - Of a `variant`: the LOINC code of an HGVS, ClinVar or gene component; the code of an HGVS
///   component's answer in HGVS's system and of a ClinVar component's in any system, with the
///   display of the coding in HGVS's system or in ClinVar's; the display of a gene component's
///   answer in either system HGNC is written with, and its code where it has no display.
/// - Of an `interpretation`: the LOINC code of the classification component, and of its answer
///   that is one of ACMG's five, with that coding's display.
struct ComponentsNotRead {
    on_variant: bool,
}

impl ComponentsNotRead {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        let of = row.text("of")?;
        match of.as_str() {
            "variant" | "interpretation" => Ok(Box::new(ComponentsNotRead {
                on_variant: of == "variant",
            })),
            other => Err(format!("`of` is variant or interpretation, not {other}")),
        }
    }
}

/// ACMG's term for a coding that is one of the five LOINC answers.
fn acmg<'a>(coding: &Value, ctx: &'a Ctx) -> Option<&'a str> {
    if text(coding, "system") != Some(LOINC) {
        return None;
    }
    let key = cascade_convert::rules::label(text(coding, "code")?);
    ctx.codes.mapped(ACMG, &key)
}

impl Rule for ComponentsNotRead {
    fn reads(&self) -> Reads<'_> {
        Reads::Nothing
    }

    fn apply<'t>(&'t self, components: &Value, pointer: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        const READ_OF_VARIANT: [&str; 3] = [HGVS_COMPONENT, CLINVAR_COMPONENT, GENE_COMPONENT];
        for (at, component) in items(Some(components)).iter().enumerate() {
            let is_one = |code: &str| is_component(component, code);
            let hgvs = self.on_variant && is_one(HGVS_COMPONENT);
            let clinvar = self.on_variant && is_one(CLINVAR_COMPONENT);
            let gene = self.on_variant && is_one(GENE_COMPONENT);
            let classification = !self.on_variant && is_one(CLASSIFICATION_COMPONENT);
            for (place, coding) in codings(component, "code").iter().enumerate() {
                let Some(code) = member(coding, "code") else {
                    continue;
                };
                let read = text(coding, "system") == Some(LOINC)
                    && code.as_str().is_some_and(|code| {
                        if self.on_variant {
                            READ_OF_VARIANT.contains(&code)
                        } else {
                            code == CLASSIFICATION_COMPONENT
                        }
                    });
                if !read {
                    let at = format!("{pointer}/{at}/code/coding/{place}/code");
                    out.refuse(COMPONENT_NOT_CARRIED, &at, literal(code));
                }
            }
            let answer = codings(component, "valueCodeableConcept");
            for (place, coding) in answer.iter().enumerate() {
                let system = text(coding, "system");
                let in_hgnc = system.is_some_and(|system| HGNC.contains(&system));
                let answered = classification && acmg(coding, ctx).is_some();
                let at = format!("{pointer}/{at}/valueCodeableConcept/coding/{place}");
                if let Some(code) = member(coding, "code") {
                    let read = (hgvs && system == Some(HGVS))
                        || (clinvar && system.is_some())
                        || (gene && in_hgnc && member(coding, "display").is_none())
                        || answered;
                    if !read {
                        let at = format!("{at}/code");
                        out.refuse(COMPONENT_NOT_CARRIED, &at, literal(code));
                    }
                }
                if let Some(display) = member(coding, "display") {
                    let read = (gene && in_hgnc)
                        || (hgvs && system == Some(HGVS))
                        || (clinvar && system == Some(CLINVAR))
                        || answered;
                    if !read {
                        let at = format!("{at}/display");
                        out.refuse(COMPONENT_NOT_CARRIED, &at, literal(display));
                    }
                }
            }
        }
    }
}

/// **acmg-classification.** A diagnostic implication's classification: the LOINC answer of the
/// classification component 53037-8, as ACMG's term, carried only where the interpretation
/// states one classification. A classification component with none of the five answers, and
/// each where the interpretation states several different ones, is refused at its value,
/// holding the code of its first coding, else its text.
struct Classification;

impl Classification {
    fn make(_: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(Classification))
    }
}

impl Rule for Classification {
    fn reads(&self) -> Reads<'_> {
        Reads::Members(&[
            "code/coding/system",
            "code/coding/code",
            "valueCodeableConcept/coding/system",
            "valueCodeableConcept/coding/code",
            "valueCodeableConcept/coding/display",
        ])
    }

    fn apply<'t>(&'t self, components: &Value, pointer: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let stated: Vec<(usize, &Value, Vec<&str>)> = items(Some(components))
            .iter()
            .enumerate()
            .filter(|(_, component)| is_component(component, CLASSIFICATION_COMPONENT))
            .filter_map(|(at, component)| {
                let value = member(component, "valueCodeableConcept")?;
                let answers = items(member(value, "coding"))
                    .iter()
                    .filter_map(|coding| acmg(coding, ctx))
                    .collect();
                Some((at, value, answers))
            })
            .collect();
        let distinct: BTreeSet<&str> = stated
            .iter()
            .flat_map(|(_, _, answers)| answers.iter().copied())
            .collect();
        if let (Some(sole), 1) = (distinct.first(), distinct.len()) {
            out.write(ACMG_CLASSIFICATION, term::iri(*sole));
        }
        for (at, value, answers) in &stated {
            if answers.is_empty() || distinct.len() > 1 {
                let held = first_code(value)
                    .or_else(|| member(value, "text"))
                    .and_then(literal)
                    .or_else(|| Some(term::text("")));
                let at = format!("{pointer}/{at}/valueCodeableConcept");
                out.refuse(CLASSIFICATION, &at, held);
            }
        }
    }
}

/// **day-of.** The day of a FHIR date or time, as written by the source's own clock. A time is
/// its day; a year or a month is typed by its precision. One that is no date writes nothing.
struct DayOf {
    predicate: String,
}

impl DayOf {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(DayOf {
            predicate: row.predicate()?,
        }))
    }
}

impl Rule for DayOf {
    fn apply<'t>(&'t self, written: &Value, _: &str, _: &Ctx, out: &mut Out<'_, 't>) {
        let Some((written, (read, _))) = written
            .as_str()
            .and_then(|written| Some((written, read_date(written)?)))
        else {
            return;
        };
        if written.len() > 10 {
            out.write(&self.predicate, term::typed(&written[..10], XSD_DATE));
        } else {
            out.write(&self.predicate, read);
        }
    }
}

/// What a `derivedFrom` reference names.
enum Target {
    /// A variant's record, by its name.
    Variant(String),
    /// Something a reference of these forms can name that is no variant's record.
    Other,
    /// A reference of a form that is not read.
    Unread,
}

/// **subject-variant.** The variant a diagnostic implication is about: the record of the one
/// Observation its `derivedFrom` names.
///
/// - A `urn:uuid:` names the one entry held under it, where that is a variant.
/// - `Observation/<id>` names that record on the server the caller says the document came
///   from, and an absolute URL ending so the record on the server before it, whether or not
///   the document holds it; one the document holds must be a variant. `Observation/<id>` from
///   an entry held under a `urn:uuid:`, or to an Observation held under one, names none.
/// - `/_history/<version>` at the end is not read.
///
/// The interpretation has no link where `derivedFrom` names no variant, more than one, or
/// anything else beside one: each reference is then refused at the reference, holding it, or,
/// where there is no `derivedFrom`, each code of the IG's own system at the code. A reference
/// of another form is refused beside a link, and an item with no reference always, at the
/// item, holding its identifier's value, else its display.
struct SubjectVariant;

impl SubjectVariant {
    fn make(_: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(SubjectVariant))
    }

    fn target(written: &str, ctx: &Ctx) -> Target {
        let is_variant = |held: &cascade_convert::Held| {
            held.kind == "Observation"
                && held
                    .value
                    .is_some_and(|resource| kind(resource) == Some("variant"))
        };
        match reference::read(written) {
            Written::Urn(urn) => match reference::entry(ctx, urn) {
                Some(one) if is_variant(one) => Target::Variant(record_name(
                    FROM_DOCUMENT,
                    &[ctx.source.name, &one.selector],
                )),
                _ => Target::Other,
            },
            Written::Typed(typed) if typed.kind == "Observation" => {
                let Server::Named(on) = typed.server(ctx) else {
                    return Target::Other;
                };
                let mut held = ctx
                    .index
                    .under(&crate::reference::key("Observation", typed.id))
                    .peekable();
                if held.peek().is_some() && !held.any(is_variant) {
                    return Target::Other;
                }
                Target::Variant(record_name(FROM_SERVER, &[&on, "Observation", typed.id]))
            }
            _ => Target::Unread,
        }
    }
}

impl Rule for SubjectVariant {
    fn reads(&self) -> Reads<'_> {
        Reads::Members(&["derivedFrom/reference"])
    }

    fn apply<'t>(&'t self, resource: &Value, pointer: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let derived = items(member(resource, "derivedFrom"));
        let targets: Vec<Option<(&str, Target)>> = derived
            .iter()
            .map(|item| {
                let written = text(item, "reference")?;
                Some((written, Self::target(written, ctx)))
            })
            .collect();
        let variants: BTreeSet<&str> = targets
            .iter()
            .flatten()
            .filter_map(|(_, target)| match target {
                Target::Variant(name) => Some(name.as_str()),
                _ => None,
            })
            .collect();
        let others = targets
            .iter()
            .flatten()
            .any(|(_, target)| matches!(target, Target::Other));
        let linked = variants.len() == 1 && !others;
        if let (true, Some(variant)) = (linked, variants.first()) {
            out.write(SUBJECT_VARIANT, term::iri(*variant));
        }
        for (place, (item, target)) in derived.iter().zip(&targets).enumerate() {
            let at = format!("{pointer}/derivedFrom/{place}");
            match target {
                Some((written, target)) => {
                    let gap = match (linked, target) {
                        (true, Target::Unread) => Some(DERIVED_FROM_NOT_CARRIED),
                        (true, _) => None,
                        (false, _) => Some(VARIANT_LINK),
                    };
                    if let Some(gap) = gap {
                        let at = format!("{at}/reference");
                        out.refuse(gap, &at, Some(term::text(*written)));
                    }
                }
                None => {
                    let held = member(item, "identifier")
                        .and_then(|identifier| member(identifier, "value"))
                        .or_else(|| member(item, "display"))
                        .and_then(literal);
                    out.refuse(DERIVED_FROM_NOT_CARRIED, &at, held);
                }
            }
        }
        if derived.is_empty() {
            for (place, coding) in codings(resource, "code").iter().enumerate() {
                if text(coding, "system") == Some(GENOMICS) {
                    if let Some(code) = member(coding, "code") {
                        let at = format!("{pointer}/code/coding/{place}/code");
                        out.refuse(VARIANT_LINK, &at, literal(code));
                    }
                }
            }
        }
    }
}

/// **interpreting-lab.** A diagnostic implication is attributed to the record of the one
/// Organization its performers name: one of the document, by `#` and its id within the
/// resource holding it, an entry by its `fullUrl`, or by its type and id, that is from a
/// server or has an identifier to be named by. Where the performers name no record, or more
/// than one, it is attributed to none. Each performer's reference that does not name the
/// record it is attributed to is refused at the reference, holding it.
struct InterpretingLab;

impl InterpretingLab {
    fn make(_: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(InterpretingLab))
    }
}

impl Rule for InterpretingLab {
    fn reads(&self) -> Reads<'_> {
        Reads::Members(&["reference"])
    }

    fn apply<'t>(&'t self, performers: &Value, pointer: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let record = ctx.record;
        let top_step = record.step.split("/contained/").next().unwrap_or_default();
        let container = format!("{}{top_step}", record.selector);
        let standings = ctx.index.kept::<Standings>();
        let named: Vec<(usize, &str, Option<&str>)> = items(Some(performers))
            .iter()
            .enumerate()
            .filter_map(|(place, performer)| {
                let written = text(performer, "reference")?;
                let target = reference::unversioned(written);
                let scope = if target.starts_with('#') {
                    container.as_str()
                } else {
                    ""
                };
                let lab = standings.and_then(|standings| standings.named_by(target, scope));
                Some((place, written, lab))
            })
            .collect();
        let labs: BTreeSet<&str> = named.iter().filter_map(|(_, _, lab)| *lab).collect();
        let attributed = labs.len() == 1;
        if let (true, Some(lab)) = (attributed, labs.first()) {
            out.write(ATTRIBUTED_TO, term::iri(*lab));
        }
        for (place, written, lab) in named {
            if !attributed || lab.is_none() {
                let at = format!("{pointer}/{place}/reference");
                out.refuse(ONLY_ONE_ORGANIZATION, &at, Some(term::text(written)));
            }
        }
    }
}
