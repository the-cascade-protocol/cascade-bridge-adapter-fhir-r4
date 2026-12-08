//! The Genomics Reporting IG's Variant and Diagnostic Implication: what a variant's components
//! state, and what an interpretation says of a variant.

use crate::organization::Standings;
use crate::rules::server_of;
use crate::{text, FROM_DOCUMENT, FROM_SERVER};
use cascade_convert::rules::{items, member, read_date};
use cascade_convert::term;
use cascade_convert::{literal, record_name, Ctx, Make, Out, Params, Reads, Rule};
use regex::Regex;
use serde_json::Value;
use std::collections::BTreeSet;
use std::sync::LazyLock;

pub(crate) fn named(name: &str) -> Option<Make> {
    Some(match name {
        "variant-components" => VariantComponents::make,
        "variant-not-present" => VariantNotPresent::make,
        "components-not-read" => ComponentsNotRead::make,
        "first-extension-code" => FirstExtensionCode::make,
        "acmg-classification" => Classification::make,
        "interpretation-date" => InterpretationDate::make,
        "subject-variant" => SubjectVariant::make,
        "interpreting-lab" => InterpretingLab::make,
        _ => return None,
    })
}

/// The map from a classification's LOINC answer, in lower case, to ACMG's term.
pub(crate) const ACMG: &str = "acmg-classifications";

const LOINC: &str = "http://loinc.org";
const HGVS: &str = "http://varnomen.hgvs.org";
const CLINVAR: &str = "http://www.ncbi.nlm.nih.gov/clinvar";
const HGNC: [&str; 2] = [
    "http://www.genenames.org/geneId",
    "http://www.genenames.org",
];
const GENOMICS: &str = "http://hl7.org/fhir/uv/genomics-reporting/CodeSystem/tbd-codes-cs";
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
    INTERPRETATION_DATE = "variantInterpretationDate";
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
    NOT_PRESENT = "variantNotPresent";
    COMPONENT_NOT_CARRIED = "observationComponentDataNotCarried";
    CLASSIFICATION = "interpretationClassification";
    VARIANT_LINK = "interpretationVariantLink";
    DERIVED_FROM_NOT_CARRIED = "derivedFromNotCarried";
    ONLY_ONE_ORGANIZATION = "performerCarriedOnlyAsOneOrganizationRecord";
}

const ATTRIBUTED_TO: &str = "http://www.w3.org/ns/prov#wasAttributedTo";
const XSD_DATE: &str = "http://www.w3.org/2001/XMLSchema#date";
const SPACE: [char; 4] = [' ', '\t', '\n', '\r'];

fn regex(pattern: &str) -> Regex {
    Regex::new(pattern).expect("a regular expression")
}

fn codings<'v>(of: &'v Value, concept: &str) -> &'v [Value] {
    items(member(of, concept).and_then(|concept| member(concept, "coding")))
}

fn is(coding: &Value, system: &str, code: &str) -> bool {
    text(coding, "system") == Some(system) && text(coding, "code") == Some(code)
}

/// Whether a component's code has this LOINC code.
fn is_component(component: &Value, code: &str) -> bool {
    codings(component, "code")
        .iter()
        .any(|coding| is(coding, LOINC, code))
}

/// Which kind of genomics Observation one is, as its table's `when` names it: a Diagnostic
/// Implication, by its code; else a Variant, by its LOINC code 69548-6, where its value is
/// Present (LA9633-4) or it has no value, and a variant that is not present where it has
/// another. None for any other Observation.
pub(crate) fn kind(resource: &Value) -> Option<&'static str> {
    let code = codings(resource, "code");
    if code
        .iter()
        .any(|coding| is(coding, GENOMICS, "diagnostic-implication"))
    {
        return Some("interpretation");
    }
    if !code.iter().any(|coding| is(coding, LOINC, "69548-6")) {
        return None;
    }
    let present = codings(resource, "valueCodeableConcept")
        .iter()
        .any(|coding| is(coding, LOINC, "LA9633-4"));
    Some(if present || values(resource).next().is_none() {
        "variant"
    } else {
        "variant-not-present"
    })
}

/// Whether an Observation is a record of the Genomics Reporting IG.
pub(crate) fn is_record(resource: &Value) -> bool {
    matches!(kind(resource), Some("variant" | "interpretation"))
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

/// The code of a CodeableConcept's first coding.
fn first_code(concept: &Value) -> Option<&Value> {
    member(items(member(concept, "coding")).first()?, "code")
}

/// **variant-not-present.** A Variant whose value is not Present is no record: each value it
/// has is reported at the value, holding the code of its first coding, else its text, else the
/// value itself, else its name.
struct VariantNotPresent;

impl VariantNotPresent {
    fn make(_: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(VariantNotPresent))
    }
}

impl Rule for VariantNotPresent {
    fn reads(&self) -> Reads<'_> {
        Reads::Members(&[
            "valueCodeableConcept/coding/system",
            "valueCodeableConcept/coding/code",
        ])
    }

    fn apply<'t>(&'t self, resource: &Value, pointer: &str, _: &Ctx, out: &mut Out<'_, 't>) {
        for (name, value) in values(resource) {
            let held = first_code(value)
                .or_else(|| member(value, "text"))
                .and_then(literal)
                .or_else(|| literal(value))
                .or_else(|| Some(term::text(name.as_str())));
            out.refuse(NOT_PRESENT, &format!("{pointer}/{name}"), held);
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
    let key = text(coding, "code")?.trim_matches(SPACE).to_lowercase();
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

/// **first-extension-code.** Nothing is written; an element's extensions are reported under
/// the row's gap at the element, holding the `valueCode` of its first extension.
struct FirstExtensionCode {
    gap: String,
}

impl FirstExtensionCode {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(FirstExtensionCode { gap: row.gap()? }))
    }
}

impl Rule for FirstExtensionCode {
    fn apply<'t>(&'t self, element: &Value, pointer: &str, _: &Ctx, out: &mut Out<'_, 't>) {
        let held = items(member(element, "extension"))
            .first()
            .and_then(|extension| member(extension, "valueCode"))
            .and_then(literal);
        out.refuse(&self.gap, pointer, held);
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

/// **interpretation-date.** The day a variant was interpreted, by the source's own clock, as
/// written: its `issued`, else its effective time. A time is its day; a year or a month is
/// typed by its precision. One that is no date writes nothing.
struct InterpretationDate;

impl InterpretationDate {
    fn make(_: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(InterpretationDate))
    }
}

impl Rule for InterpretationDate {
    fn reads(&self) -> Reads<'_> {
        Reads::Members(&[
            "issued",
            "effectiveDateTime",
            "effectivePeriod/start",
            "effectiveInstant",
        ])
    }

    fn apply<'t>(&'t self, resource: &Value, _: &str, _: &Ctx, out: &mut Out<'_, 't>) {
        let period_start =
            || member(resource, "effectivePeriod").and_then(|period| member(period, "start"));
        let written = member(resource, "issued")
            .or_else(|| member(resource, "effectiveDateTime"))
            .or_else(period_start)
            .or_else(|| member(resource, "effectiveInstant"))
            .and_then(Value::as_str);
        let Some((written, (read, _))) =
            written.and_then(|written| Some((written, read_date(written)?)))
        else {
            return;
        };
        if written.len() > 10 {
            out.write(INTERPRETATION_DATE, term::typed(&written[..10], XSD_DATE));
        } else {
            out.write(INTERPRETATION_DATE, read);
        }
    }
}

static HISTORY: LazyLock<Regex> = LazyLock::new(|| regex(r"/_history/[A-Za-z0-9.-]{1,64}$"));
static RELATIVE: LazyLock<Regex> = LazyLock::new(|| regex(r"^Observation/([A-Za-z0-9.-]{1,64})$"));
static ABSOLUTE: LazyLock<Regex> = LazyLock::new(|| {
    regex(r"^[A-Za-z][A-Za-z0-9+.-]*://[^/]+(/.*)?/Observation/([A-Za-z0-9.-]{1,64})$")
});
static BEFORE_OBSERVATION: LazyLock<Regex> =
    LazyLock::new(|| regex(r"/+Observation/[A-Za-z0-9.-]{1,64}$"));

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
            held.resource_type == "Observation"
                && held
                    .resource
                    .is_some_and(|resource| kind(resource) == Some("variant"))
        };
        if written.starts_with("urn:uuid:") {
            let mut held = ctx.index.at_url(written);
            return match (held.next(), held.next()) {
                (Some(one), None) if is_variant(one) => Target::Variant(record_name(
                    FROM_DOCUMENT,
                    &[ctx.source.name, &one.selector],
                )),
                _ => Target::Other,
            };
        }
        let bare = HISTORY.replace(written, "");
        let server = ctx.source.facts.server();
        let (on, id) = if let Some(parts) = RELATIVE.captures(&bare) {
            let id = parts.get(1).map_or("", |id| id.as_str());
            let own_url = text(ctx.record.envelope, "fullUrl").unwrap_or_default();
            let under_urn = ctx
                .index
                .of_type_and_id("Observation", id)
                .any(|held| held.url.is_some_and(|url| url.starts_with("urn:uuid:")));
            if own_url.starts_with("urn:uuid:") || under_urn {
                return Target::Other;
            }
            (server.map(str::to_owned), id)
        } else if let Some(parts) = ABSOLUTE.captures(&bare) {
            let base = BEFORE_OBSERVATION.replace(&bare, "");
            (server_of(&base), parts.get(2).map_or("", |id| id.as_str()))
        } else {
            return Target::Unread;
        };
        let Some(on) = on else {
            return Target::Other;
        };
        let held: Vec<_> = ctx
            .index
            .of_type_and_id("Observation", id)
            .filter(|_| server == Some(on.as_str()))
            .collect();
        if !held.is_empty() && !held.iter().any(|held| is_variant(held)) {
            return Target::Other;
        }
        Target::Variant(record_name(FROM_SERVER, &[&on, "Observation", id]))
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
                let target = HISTORY.replace(written, "");
                let scope = if target.starts_with('#') {
                    container.as_str()
                } else {
                    ""
                };
                let lab = standings.and_then(|standings| standings.named_by(&target, scope));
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
