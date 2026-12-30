//! What a patient and an organization say of themselves: names, addresses, contact points,
//! identifiers' languages, contact parties and the US Core patient extensions. Each reports a
//! value of the wrong JSON type, or an empty one, and writes no node that holds nothing.

use crate::fields::{
    is_element, listed, words, write_concept, write_flag, write_positive, write_words, Codes,
    Concept,
};
use crate::medication::{write_absence, write_date_on};
use crate::text;
use crate::values::{
    is_absence, write_coding, CodingTo, DATA_ABSENT_REASON, DATA_ABSENT_REASON_EXTENSION,
    NULL_FLAVOR,
};
use cascade_convert::rules::{as_text, items, member};
use cascade_convert::term;
use cascade_convert::{literal, write, Ctx, Make, Object, Out, Params, Reads, Rule, Subject};
use serde_json::Value;

const ELEMENT_NOT_READ: &str = fhirr4!("elementNotRead");
const ABSENT_REASON_NOT_CARRIED: &str = fhirr4!("absentReasonNotCarried");
const CODING_NOT_CARRIED: &str = fhirr4!("codingNotCarried");
const CODE_NOT_MAPPED: &str = fhirr4!("contactCodeNotMapped");
const NO_SYSTEM: &str = fhirr4!("contactPointWithoutSystem");
const NAMES_NOTHING: &str = fhirr4!("patientNameNotCarried");
const LANGUAGE_NOT_CARRIED: &str = fhirr4!("languageNotCarried");
const PROFICIENCY_NOT_CARRIED: &str = fhirr4!("patientProficiencyNotCarried");
const PART_NOT_CARRIED: &str = fhirr4!("extensionPartNotCarried");
const CONTACT_NOT_CARRIED: &str = fhirr4!("contactPersonNotCarried");
const SEX_NOT_MAPPED: &str = fhirr4!("sexCodeNotMapped");

const VALUE_ABSENT_FOR_REASON: &str = cascade!("valueAbsentForReason");
const ABSENT_VALUE_PROPERTY: &str = cascade!("absentValueProperty");
const ABSENT_REASON_CODE: &str = cascade!("absentReasonCode");
const DCT_LANGUAGE: &str = "http://purl.org/dc/terms/language";
const BCP_47: &str = "urn:ietf:bcp:47";

macro_rules! us_core {
    ($local:literal) => {
        concat!("http://hl7.org/fhir/us/core/StructureDefinition/", $local)
    };
}
const RACE: &str = us_core!("us-core-race");
const ETHNICITY: &str = us_core!("us-core-ethnicity");
const TRIBAL_AFFILIATION: &str = us_core!("us-core-tribal-affiliation");
const GENDER_IDENTITY: &str = us_core!("us-core-genderIdentity");
const SEX: &str = us_core!("us-core-sex");
const BIRTH_SEX: &str = us_core!("us-core-birthsex");
const ADMINISTRATIVE_GENDER: &str = "http://terminology.hl7.org/CodeSystem/v3-AdministrativeGender";

/// A code of a US Core extension whose value is a code with no system: the system its value set
/// gives it, and whether it says why there is no value.
type Listed = (&'static str, &'static str, bool);

// Value set 2.16.840.1.113762.1.4.1240.3, which US Core 6.1 binds `us-core-sex` to, in its
// 20230628 expansion (read 2026-12-29).
const SEX_CODES: [Listed; 5] = [
    ("248153007", crate::SNOMED, false),
    ("248152002", crate::SNOMED, false),
    ("184115007", crate::SNOMED, false),
    ("33791000087105", crate::SNOMED, false),
    ("asked-declined", DATA_ABSENT_REASON, true),
];
// http://hl7.org/fhir/us/core/STU6.1/ValueSet-birthsex.html (read 2026-12-29).
const BIRTH_SEX_CODES: [Listed; 5] = [
    ("F", ADMINISTRATIVE_GENDER, false),
    ("M", ADMINISTRATIVE_GENDER, false),
    ("ASKU", NULL_FLAVOR, true),
    ("UNK", NULL_FLAVOR, true),
    // v3-NullFlavor files OTH under NI "NoInformation": a null flavor, as ASKU and UNK are.
    ("OTH", NULL_FLAVOR, true),
];
const PROFICIENCY: &str = "http://hl7.org/fhir/StructureDefinition/patient-proficiency";

macro_rules! vcard {
    ($local:literal) => {
        concat!("http://www.w3.org/2006/vcard/ns#", $local)
    };
}
macro_rules! foaf {
    ($local:literal) => {
        concat!("http://xmlns.com/foaf/0.1/", $local)
    };
}

pub(crate) fn named(name: &str) -> Option<Make> {
    Some(match name {
        "patient-name" => PatientName::make,
        "addresses" => Addresses::make,
        "contact-points" => ContactPoints::make,
        "communications" => Communications::make,
        "marital-status" => MaritalStatus::make,
        "organization-types" => OrganizationTypes::make,
        "us-core-patient" => UsCorePatient::make,
        "contact-parties" => ContactParties::make,
        _ => return None,
    })
}

/// Makes a rule that takes nothing from its row.
macro_rules! unit_rule {
    ($rule:ident) => {
        struct $rule;

        impl $rule {
            fn make(_: &mut Params) -> Result<Box<dyn Rule>, String> {
                Ok(Box::new($rule))
            }
        }
    };
}

/// Links a node under `parent`, where something was written on it.
fn link<'t>(parent: &Subject, predicate: &'t str, node: String, out: &mut Out<'_, 't>) {
    out.write_on(parent.clone(), predicate, Object::Node(node));
}

/// Words of a member of an element, written on a node.
fn say<'t>(
    element: &Value,
    name: &str,
    predicate: &'t str,
    at: &str,
    node: &Subject,
    out: &mut Out<'_, 't>,
) -> bool {
    member(element, name).is_some_and(|value| {
        let at = format!("{at}/{name}");
        write_words(predicate, value, &at, ELEMENT_NOT_READ, node.clone(), out)
    })
}

/// The strings of a member that is a list of them, those that say something; any other item is
/// refused.
fn strings<'v>(element: &'v Value, name: &str, at: &str, out: &mut Out) -> Vec<&'v str> {
    let Some(value) = member(element, name) else {
        return Vec::new();
    };
    let at = format!("{at}/{name}");
    listed(value, &at, ELEMENT_NOT_READ, out)
        .iter()
        .enumerate()
        .filter_map(|(place, item)| {
            let said = words(item);
            if said.is_none() {
                out.refuse(ELEMENT_NOT_READ, &format!("{at}/{place}"), literal(item));
            }
            said
        })
        .collect()
}

/// A member that is one of the codes `among` lists, apart by spaces.
fn code_among<'t>(
    element: &Value,
    name: &str,
    among: &str,
    predicate: &'t str,
    at: &str,
    node: &Subject,
    out: &mut Out<'_, 't>,
) -> bool {
    let Some(value) = member(element, name) else {
        return false;
    };
    match value
        .as_str()
        .filter(|code| among.split(' ').any(|one| one == *code))
    {
        Some(code) => {
            out.write_on(node.clone(), predicate, term::text(code));
            true
        }
        None => {
            let gap = if value.is_string() {
                CODE_NOT_MAPPED
            } else {
                ELEMENT_NOT_READ
            };
            out.refuse(gap, &format!("{at}/{name}"), literal(value));
            false
        }
    }
}

/// The `period` of an element: its start and its end on a node, each a date or why it has none.
fn write_node_period<'t>(
    element: &Value,
    at: &str,
    node: &str,
    (start, end): (&'t str, &'t str),
    ctx: &Ctx,
    out: &mut Out<'_, 't>,
) -> bool {
    let Some(period) = member(element, "period") else {
        return false;
    };
    let at = format!("{at}/period");
    if !is_element(period, &at, ELEMENT_NOT_READ, out) {
        return false;
    }
    let (mut wrote, mut bounds) = (false, false);
    for (name, predicate) in [("start", start), ("end", end)] {
        let time = member(period, name);
        if let Some(time) = time {
            bounds = true;
            wrote |= write_date_on(node, predicate, time, &format!("{at}/{name}"), out);
        }
        let primitive = format!("_{name}");
        if let Some(element) = member(period, &primitive) {
            bounds = true;
            let at = format!("{at}/{primitive}");
            if is_element(element, &at, ELEMENT_NOT_READ, out) {
                wrote |= write_absence(node, predicate, element, time.is_some(), &at, ctx, out);
            }
        }
    }
    if !bounds {
        out.refuse(ELEMENT_NOT_READ, &at, None);
    }
    wrote
}

/// Why a value is absent, as a source says it: a coding of a data absent reason or a null
/// flavor, or a data-absent-reason extension.
pub(crate) struct Reason<'v> {
    system: String,
    code: &'v Value,
    /// Where the code stands.
    at: String,
}

/// The system of a coding, as it is read.
fn system_of(coding: &Value, ctx: &Ctx) -> Option<String> {
    ctx.codes.read(text(coding, "system")?)
}

/// Whether a coding says why a value is absent.
pub(crate) fn says_absent(coding: &Value, ctx: &Ctx) -> bool {
    system_of(coding, ctx).is_some_and(|system| is_absence(&system))
}

/// The reason a coding gives, where it is one.
fn coding_reason<'v>(coding: &'v Value, at: &str, ctx: &Ctx) -> Option<Reason<'v>> {
    let system = system_of(coding, ctx).filter(|system| is_absence(system))?;
    let (code, at) = match member(coding, "code") {
        Some(code) => (code, format!("{at}/code")),
        None => (coding, at.to_owned()),
    };
    Some(Reason { system, code, at })
}

/// The reasons the data-absent-reason extensions of an element give. What is read is told by
/// member names, so its extensions are read only where every one is a reason.
pub(crate) fn extension_reasons<'v>(
    element: &'v Value,
    at: &str,
    out: &mut Out,
) -> Vec<Reason<'v>> {
    let extensions = items(member(element, "extension"));
    let reasons: Vec<Reason> = extensions
        .iter()
        .enumerate()
        .filter(|(_, extension)| text(extension, "url") == Some(DATA_ABSENT_REASON_EXTENSION))
        .filter_map(|(place, extension)| {
            Some(Reason {
                system: DATA_ABSENT_REASON.to_owned(),
                code: member(extension, "valueCode")?,
                at: format!("{at}/extension/{place}/valueCode"),
            })
        })
        .collect();
    if !extensions.is_empty() && reasons.len() == extensions.len() {
        out.carried(&format!("{at}/extension"));
    }
    reasons
}

/// The reasons a CodeableConcept gives, in its codings and its extensions.
pub(crate) fn concept_reasons<'v>(
    concept: &'v Value,
    at: &str,
    ctx: &Ctx,
    out: &mut Out,
) -> Vec<Reason<'v>> {
    let codings = items(member(concept, "coding"));
    let mut reasons: Vec<Reason> = codings
        .iter()
        .enumerate()
        .filter_map(|(place, coding)| coding_reason(coding, &format!("{at}/coding/{place}"), ctx))
        .collect();
    reasons.extend(extension_reasons(concept, at, out));
    reasons
}

/// Writes why a property of a subject, the version or a node, has no value. A reason its system
/// does not define, and one beside a `stated` value, is refused. Whether any was written.
pub(crate) fn write_reasons<'t>(
    reasons: &[Reason],
    stated: bool,
    on: &Subject,
    property: &'t str,
    ctx: &Ctx,
    out: &mut Out<'_, 't>,
) -> bool {
    let mut written = false;
    for held in reasons {
        let reason = as_text(held.code)
            .and_then(|code| ctx.codes.code_iri(&held.system, code.trim()))
            .filter(|reason| !stated && ctx.codes.is_absent_reason(reason));
        let Some(reason) = reason else {
            out.refuse(ABSENT_REASON_NOT_CARRIED, &held.at, literal(held.code));
            continue;
        };
        written = true;
        match on {
            Subject::Node(node) => {
                let kept = format!("{node}-absent-{}", write::local(property));
                link(on, VALUE_ABSENT_FOR_REASON, kept.clone(), out);
                let kept = Subject::Node(kept);
                out.write_on(kept.clone(), ABSENT_VALUE_PROPERTY, term::iri(property));
                out.write_on(kept, ABSENT_REASON_CODE, term::iri(reason));
            }
            _ => write::absent_reason(property, &reason, out),
        }
    }
    written
}

/// Whether a reason is one its system defines.
pub(crate) fn reason_iri(held: &Reason, ctx: &Ctx) -> bool {
    as_text(held.code)
        .and_then(|code| ctx.codes.code_iri(&held.system, code.trim()))
        .is_some_and(|reason| ctx.codes.is_absent_reason(&reason))
}

/// Refuses every reason: what holds it has no place for why a value is absent.
pub(crate) fn refuse_reasons(reasons: &[Reason], out: &mut Out) {
    for held in reasons {
        out.refuse(ABSENT_REASON_NOT_CARRIED, &held.at, literal(held.code));
    }
}

/// Whether a concept holds a coding that is a code.
pub(crate) fn has_code(concept: &Value, ctx: &Ctx) -> bool {
    items(member(concept, "coding")).iter().any(|coding| {
        !says_absent(coding, ctx)
            && system_of(coding, ctx).is_some()
            && member(coding, "code")
                .and_then(as_text)
                .is_some_and(|code| !code.trim().is_empty())
    })
}

/// Writes what of a CodeableConcept is not why a value is absent: a concept that says only that
/// writes nothing here.
fn write_stated<'t>(
    concept: &Value,
    reasons: &[Reason],
    at: &str,
    to: Concept<'t, '_>,
    on: &Subject,
    ctx: &Ctx,
    out: &mut Out<'_, 't>,
) -> bool {
    let only_reasons = !reasons.is_empty()
        && member(concept, "text").is_none()
        && member(concept, "coding").is_none_or(|codings| {
            codings
                .as_array()
                .is_some_and(|codings| codings.iter().all(|one| says_absent(one, ctx)))
        });
    !only_reasons && write_concept(concept, at, to, on, ctx, out)
}

/// The concept of a member of a patient or an organization: its words and its codes, of a
/// listed system as IRIs.
fn coded<'t, 'g>(text: &'t str, iri: &'t str, other: &'t str) -> Concept<'t, 'g> {
    Concept {
        text: Some(text),
        text_alone: false,
        codes: Some(Codes {
            iri,
            other,
            typed: false,
        }),
        skip_absence: true,
        gap: ELEMENT_NOT_READ,
    }
}

/// The concept of a term that holds each code as a literal typed by its system.
fn typed_codes<'t, 'g>(text: &'t str, code: &'t str) -> Concept<'t, 'g> {
    Concept {
        text: Some(text),
        text_alone: false,
        codes: Some(Codes {
            iri: code,
            other: code,
            typed: true,
        }),
        skip_absence: true,
        gap: ELEMENT_NOT_READ,
    }
}

/// A HumanName as a `cascade:name` node under `parent`. A name of no family, given name or text
/// is no name: what else it states is refused. Whether a node was written.
fn write_name<'t>(
    name: &Value,
    at: &str,
    parent: &Subject,
    ctx: &Ctx,
    out: &mut Out<'_, 't>,
) -> bool {
    if !is_element(name, at, ELEMENT_NOT_READ, out) {
        return false;
    }
    let says = |part: &str| member(name, part).and_then(words).is_some();
    if !says("family")
        && !says("text")
        && !items(member(name, "given"))
            .iter()
            .any(|given| words(given).is_some())
    {
        refuse_name_parts(name, at, out);
        return false;
    }
    let node = format!("name:{at}");
    let on = Subject::Node(node.clone());
    let given = strings(name, "given", at, out);
    if let Some((first, others)) = given.split_first() {
        out.write_on(on.clone(), foaf!("givenName"), term::text(*first));
        if !others.is_empty() {
            let others = term::text(others.join(" "));
            out.write_on(on.clone(), cascade!("otherGivenNames"), others);
        }
    }
    say(name, "family", foaf!("familyName"), at, &on, out);
    say(name, "text", foaf!("name"), at, &on, out);
    for (part, predicate) in [
        ("prefix", cascade!("namePrefix")),
        ("suffix", cascade!("nameSuffix")),
    ] {
        let parts = strings(name, part, at, out);
        if !parts.is_empty() {
            out.write_on(on.clone(), predicate, term::text(parts.join(" ")));
        }
    }
    let uses = "usual official temp nickname anonymous old maiden";
    code_among(name, "use", uses, cascade!("nameUse"), at, &on, out);
    let period = (cascade!("namePeriodStart"), cascade!("namePeriodEnd"));
    write_node_period(name, at, &node, period, ctx, out);
    link(parent, cascade!("name"), node, out);
    true
}

/// Of a name that says no name: a part of the wrong JSON type, each blank part, and a prefix,
/// a suffix, a period or a use it states, are refused.
fn refuse_name_parts(name: &Value, at: &str, out: &mut Out) {
    for part in ["family", "text", "use"] {
        let unread =
            |value: &&Value| !value.is_string() || (part != "use" && words(value).is_none());
        if let Some(value) = member(name, part).filter(unread) {
            out.refuse(ELEMENT_NOT_READ, &format!("{at}/{part}"), literal(value));
        }
    }
    for part in ["given", "prefix", "suffix"] {
        let Some(value) = member(name, part) else {
            continue;
        };
        let strings = value
            .as_array()
            .is_some_and(|list| !list.is_empty() && list.iter().all(Value::is_string));
        if !strings {
            out.refuse(ELEMENT_NOT_READ, &format!("{at}/{part}"), literal(value));
            continue;
        }
        for (place, one) in items(Some(value)).iter().enumerate() {
            if words(one).is_none() {
                let at = format!("{at}/{part}/{place}");
                out.refuse(ELEMENT_NOT_READ, &at, literal(one));
            }
        }
    }
    let held = ["prefix", "suffix"]
        .iter()
        .find_map(|part| {
            items(member(name, part))
                .iter()
                .find(|one| words(one).is_some())
        })
        .or_else(|| {
            let period = member(name, "period")?;
            member(period, "start")
                .or_else(|| member(period, "end"))
                .or(Some(period))
        })
        .or_else(|| member(name, "use").filter(|used| words(used).is_some()));
    if let Some(held) = held {
        out.refuse(NAMES_NOTHING, at, literal(held));
    }
}

const NAME_PARTS: [&str; 8] = [
    "use",
    "text",
    "family",
    "given",
    "prefix",
    "suffix",
    "period/start",
    "period/end",
];

unit_rule!(PatientName);

/// **patient-name.** Every name of a patient is a node: its first given name, its other given
/// names in order, its family name, prefix, suffix, text, use and period. A name of no family,
/// given name or text is no node. A data-absent-reason on a name says why the patient has none.
impl Rule for PatientName {
    fn reads(&self) -> Reads<'_> {
        Reads::Members(&NAME_PARTS)
    }

    fn apply<'t>(&'t self, names: &Value, pointer: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let mut reasons = Vec::new();
        let mut named = false;
        for (place, name) in listed(names, pointer, ELEMENT_NOT_READ, out)
            .iter()
            .enumerate()
        {
            let at = format!("{pointer}/{place}");
            reasons.extend(extension_reasons(name, &at, out));
            named |= write_name(name, &at, &Subject::Version, ctx, out);
        }
        write_reasons(
            &reasons,
            named,
            &Subject::Version,
            cascade!("name"),
            ctx,
            out,
        );
    }
}

const ADDRESS_PARTS: [&str; 10] = [
    "use",
    "type",
    "text",
    "line",
    "city",
    "district",
    "state",
    "postalCode",
    "country",
    "period",
];

/// An Address as a `cascade:address` node under `parent`.
fn write_address<'t>(
    address: &Value,
    at: &str,
    parent: &Subject,
    ctx: &Ctx,
    out: &mut Out<'_, 't>,
) -> bool {
    if !is_element(address, at, ELEMENT_NOT_READ, out) {
        return false;
    }
    let node = format!("address:{at}");
    let on = Subject::Node(node.clone());
    let mut wrote = false;
    let lines = strings(address, "line", at, out);
    if !lines.is_empty() {
        let street = term::text(lines.join("\n"));
        out.write_on(on.clone(), vcard!("street-address"), street);
        wrote = true;
    }
    for (part, predicate) in [
        ("city", vcard!("locality")),
        ("district", cascade!("addressDistrict")),
        ("state", vcard!("region")),
        ("postalCode", vcard!("postal-code")),
        ("country", vcard!("country-name")),
        ("text", cascade!("addressText")),
    ] {
        wrote |= say(address, part, predicate, at, &on, out);
    }
    let uses = "home work temp old billing";
    let used = cascade!("addressUse");
    wrote |= code_among(address, "use", uses, used, at, &on, out);
    let types = "postal physical both";
    let typed = cascade!("addressType");
    wrote |= code_among(address, "type", types, typed, at, &on, out);
    let period = (cascade!("addressPeriodStart"), cascade!("addressPeriodEnd"));
    wrote |= write_node_period(address, at, &node, period, ctx, out);
    if wrote {
        link(parent, cascade!("address"), node, out);
    } else if !ADDRESS_PARTS
        .iter()
        .any(|part| member(address, part).is_some())
    {
        out.refuse(ELEMENT_NOT_READ, at, None);
    }
    wrote
}

unit_rule!(Addresses);

/// **addresses.** Every Address of a list is a node: its lines as one string, its city, district,
/// state, postal code, country and text as written, its use, type and period.
impl Rule for Addresses {
    fn reads(&self) -> Reads<'_> {
        Reads::Members(&[
            "use",
            "type",
            "text",
            "line",
            "city",
            "district",
            "state",
            "postalCode",
            "country",
            "period/start",
            "period/end",
        ])
    }

    fn apply<'t>(&'t self, addresses: &Value, pointer: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        for (place, address) in listed(addresses, pointer, ELEMENT_NOT_READ, out)
            .iter()
            .enumerate()
        {
            let at = format!("{pointer}/{place}");
            write_address(address, &at, &Subject::Version, ctx, out);
        }
    }
}

const SYSTEMS: &str = "phone fax email pager url sms other";

/// A ContactPoint as a `cascade:contactPoint` node under `parent`. A value needs a system (R4's
/// cpt-2): one with none is refused whole, holding its value.
fn write_contact_point<'t>(
    point: &Value,
    at: &str,
    parent: &Subject,
    ctx: &Ctx,
    out: &mut Out<'_, 't>,
) -> bool {
    if !is_element(point, at, ELEMENT_NOT_READ, out) {
        return false;
    }
    let node = format!("contactPoint:{at}");
    let on = Subject::Node(node.clone());
    let system = member(point, "system");
    let systematic = system
        .and_then(Value::as_str)
        .is_some_and(|system| SYSTEMS.split(' ').any(|one| one == system));
    if let Some(value) = member(point, "value").filter(|value| words(value).is_some()) {
        if !systematic {
            out.refuse(NO_SYSTEM, at, literal(value));
            if let Some(system) = system {
                out.refuse(CODE_NOT_MAPPED, &format!("{at}/system"), literal(system));
            }
            return false;
        }
    }
    let mut wrote = say(point, "value", cascade!("contactPointValue"), at, &on, out);
    let predicate = cascade!("contactPointSystem");
    wrote |= code_among(point, "system", SYSTEMS, predicate, at, &on, out);
    let uses = "home work temp old mobile";
    let used = cascade!("contactPointUse");
    wrote |= code_among(point, "use", uses, used, at, &on, out);
    if let Some(rank) = member(point, "rank") {
        let at = format!("{at}/rank");
        let predicate = cascade!("contactPointRank");
        wrote |= write_positive(predicate, rank, &at, ELEMENT_NOT_READ, on.clone(), out);
    }
    let period = (
        cascade!("contactPointPeriodStart"),
        cascade!("contactPointPeriodEnd"),
    );
    wrote |= write_node_period(point, at, &node, period, ctx, out);
    if wrote {
        link(parent, cascade!("contactPoint"), node, out);
    } else if !["system", "value", "use", "rank", "period"]
        .iter()
        .any(|part| member(point, part).is_some())
    {
        out.refuse(ELEMENT_NOT_READ, at, None);
    }
    wrote
}

unit_rule!(ContactPoints);

/// **contact-points.** Every ContactPoint of a list is a node: its system, value, use, rank and
/// period.
impl Rule for ContactPoints {
    fn reads(&self) -> Reads<'_> {
        Reads::Members(&[
            "system",
            "value",
            "use",
            "rank",
            "period/start",
            "period/end",
        ])
    }

    fn apply<'t>(&'t self, points: &Value, pointer: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        for (place, point) in listed(points, pointer, ELEMENT_NOT_READ, out)
            .iter()
            .enumerate()
        {
            let at = format!("{pointer}/{place}");
            write_contact_point(point, &at, &Subject::Version, ctx, out);
        }
    }
}

/// Whether a text is written as a BCP 47 language tag is, as the vocabulary's shape says.
fn is_tag(tag: &str) -> bool {
    let subtag = |part: &str, first: bool| {
        (1..=8).contains(&part.len())
            && part.chars().all(|one| {
                if first {
                    one.is_ascii_alphabetic()
                } else {
                    one.is_ascii_alphanumeric()
                }
            })
    };
    tag.split('-')
        .enumerate()
        .all(|(place, part)| subtag(part, place == 0))
}

/// The BCP 47 tag of a language, written on a node, or why it has none. Whether either was.
fn write_language<'t>(
    language: &Value,
    at: &str,
    node: &Subject,
    ctx: &Ctx,
    out: &mut Out<'_, 't>,
) -> bool {
    if !is_element(language, at, ELEMENT_NOT_READ, out) {
        return false;
    }
    let reasons = concept_reasons(language, at, ctx, out);
    let codings = match member(language, "coding") {
        Some(codings) => listed(codings, &format!("{at}/coding"), ELEMENT_NOT_READ, out),
        None => &[],
    };
    let mut tagged: Option<&str> = None;
    for (place, coding) in codings.iter().enumerate() {
        if says_absent(coding, ctx) {
            continue;
        }
        let at = format!("{at}/coding/{place}");
        let tag = text(coding, "code")
            .filter(|_| system_of(coding, ctx).as_deref() == Some(BCP_47))
            .filter(|tag| is_tag(tag));
        match tag {
            Some(tag) if tagged.is_none() => {
                out.write_on(node.clone(), DCT_LANGUAGE, term::text(tag));
                tagged = Some(tag);
            }
            Some(tag) if tagged == Some(tag) => {}
            _ => {
                let held = member(coding, "code")
                    .or_else(|| member(coding, "display"))
                    .or(Some(coding));
                out.refuse(LANGUAGE_NOT_CARRIED, &at, held.and_then(literal));
            }
        }
    }
    if let Some(said) = member(language, "text") {
        if words(said).is_none() {
            out.refuse(ELEMENT_NOT_READ, &format!("{at}/text"), literal(said));
        } else if tagged.is_none() {
            out.refuse(LANGUAGE_NOT_CARRIED, &format!("{at}/text"), literal(said));
        }
    }
    let absent = write_reasons(&reasons, tagged.is_some(), node, DCT_LANGUAGE, ctx, out);
    tagged.is_some() || absent
}

unit_rule!(Communications);

/// **communications.** Every communication of a patient is a node: its language's BCP 47 tag, one,
/// or why it has none, and whether it is preferred. A preference of no language is refused, as is
/// the patient-proficiency extension.
impl Rule for Communications {
    fn reads(&self) -> Reads<'_> {
        Reads::Members(&[
            "language/coding/system",
            "language/coding/code",
            "preferred",
        ])
    }

    fn apply<'t>(&'t self, value: &Value, pointer: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        for (place, communication) in listed(value, pointer, ELEMENT_NOT_READ, out)
            .iter()
            .enumerate()
        {
            let at = format!("{pointer}/{place}");
            if !is_element(communication, &at, ELEMENT_NOT_READ, out) {
                continue;
            }
            let node = format!("communication:{at}");
            let on = Subject::Node(node.clone());
            let language = member(communication, "language");
            let held = language.is_some_and(|language| {
                write_language(language, &format!("{at}/language"), &on, ctx, out)
            });
            let preferred = member(communication, "preferred");
            if held {
                if let Some(preferred) = preferred {
                    let at = format!("{at}/preferred");
                    let predicate = cascade!("languagePreferred");
                    write_flag(predicate, preferred, &at, ELEMENT_NOT_READ, on, out);
                }
                link(&Subject::Version, cascade!("communication"), node, out);
            } else if let Some(preferred) = preferred {
                let at = format!("{at}/preferred");
                out.refuse(LANGUAGE_NOT_CARRIED, &at, literal(preferred));
            }
            let extensions = items(member(communication, "extension"));
            for (nth, extension) in extensions.iter().enumerate() {
                if text(extension, "url") == Some(PROFICIENCY) {
                    let at = format!("{at}/extension/{nth}");
                    out.refuse(PROFICIENCY_NOT_CARRIED, &at, Some(term::text(PROFICIENCY)));
                }
            }
            if language.is_none() && preferred.is_none() && extensions.is_empty() {
                out.refuse(ELEMENT_NOT_READ, &at, None);
            }
        }
    }
}

unit_rule!(MaritalStatus);

/// **marital-status.** A CodeableConcept as the patient's marital status, its words and codes; a
/// data absent reason or null flavor says why the patient has no code of it.
impl Rule for MaritalStatus {
    fn reads(&self) -> Reads<'_> {
        Reads::Members(&["text", "coding/display", "coding/system", "coding/code"])
    }

    fn apply<'t>(&'t self, concept: &Value, pointer: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let reasons = concept_reasons(concept, pointer, ctx, out);
        let to = coded(
            cascade!("maritalStatusText"),
            cascade!("maritalStatusCode"),
            cascade!("maritalStatusCodeInOtherSystem"),
        );
        let on = Subject::Version;
        write_stated(concept, &reasons, pointer, to, &on, ctx, out);
        let property = cascade!("maritalStatusCode");
        write_reasons(&reasons, has_code(concept, ctx), &on, property, ctx, out);
    }
}

unit_rule!(OrganizationTypes);

/// **organization-types.** Each CodeableConcept of what kind an organization is: its words and
/// codes; a data absent reason or null flavor says why it has no code of its type.
impl Rule for OrganizationTypes {
    fn reads(&self) -> Reads<'_> {
        Reads::Members(&["text", "coding/display", "coding/system", "coding/code"])
    }

    fn apply<'t>(&'t self, types: &Value, pointer: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let mut reasons = Vec::new();
        let mut stated = false;
        let on = Subject::Version;
        for (place, concept) in listed(types, pointer, ELEMENT_NOT_READ, out)
            .iter()
            .enumerate()
        {
            let at = format!("{pointer}/{place}");
            let here = concept_reasons(concept, &at, ctx, out);
            let to = coded(
                cascade!("organizationTypeText"),
                cascade!("organizationTypeCode"),
                cascade!("organizationTypeCodeInOtherSystem"),
            );
            write_stated(concept, &here, &at, to, &on, ctx, out);
            stated |= has_code(concept, ctx);
            reasons.extend(here);
        }
        let property = cascade!("organizationTypeCode");
        write_reasons(&reasons, stated, &on, property, ctx, out);
    }
}

/// The parts of a complex extension, each its place and itself; one that is no object is refused.
fn parts<'v>(extension: &'v Value, at: &str, out: &mut Out) -> Vec<(String, &'v Value)> {
    let Some(parts) = member(extension, "extension") else {
        let url = member(extension, "url").and_then(literal);
        out.refuse(ELEMENT_NOT_READ, at, url);
        return Vec::new();
    };
    let at = format!("{at}/extension");
    listed(parts, &at, ELEMENT_NOT_READ, out)
        .iter()
        .enumerate()
        .filter_map(|(place, part)| {
            let at = format!("{at}/{place}");
            is_element(part, &at, ELEMENT_NOT_READ, out).then_some((at, part))
        })
        .collect()
}

/// The value a part of an extension holds under `name`; a part with none is refused.
fn value_of<'v>(part: &'v Value, name: &str, at: &str, out: &mut Out) -> Option<&'v Value> {
    let value = member(part, name);
    if value.is_none() {
        let url = member(part, "url").and_then(literal);
        out.refuse(ELEMENT_NOT_READ, at, url);
    }
    value
}

/// Refuses a part an extension does not define, or a second of one it gives once.
fn refuse_part(part: &Value, at: &str, out: &mut Out) {
    let url = member(part, "url").and_then(literal);
    out.refuse(PART_NOT_CARRIED, at, url);
}

/// The terms of a race or an ethnicity.
struct Category<'t> {
    link: &'t str,
    code: &'t str,
    text: &'t str,
}

/// US Core's race or ethnicity as a node: every `ombCategory` and `detailed` code as a literal
/// typed by its system, or why it has none, and the text.
fn write_category<'t>(
    extension: &Value,
    at: &str,
    to: Category<'t>,
    ctx: &Ctx,
    out: &mut Out<'_, 't>,
) {
    let node = format!("{}:{at}", write::local(to.link));
    let on = Subject::Node(node.clone());
    let (mut wrote, mut said) = (false, false);
    let mut reasons = Vec::new();
    for (at, part) in parts(extension, at, out) {
        match text(part, "url") {
            Some("ombCategory" | "detailed") => {
                let Some(coding) = value_of(part, "valueCoding", &at, out) else {
                    continue;
                };
                let at = format!("{at}/valueCoding");
                if !is_element(coding, &at, CODING_NOT_CARRIED, out) {
                    continue;
                }
                if let Some(reason) = coding_reason(coding, &at, ctx) {
                    reasons.push(reason);
                    continue;
                }
                if member(coding, "system").is_none() && member(coding, "code").is_none() {
                    let held = member(coding, "display").and_then(literal);
                    out.refuse(CODING_NOT_CARRIED, &at, held);
                    continue;
                }
                let code = CodingTo {
                    iri: to.code,
                    other: to.code,
                    only: Some(""),
                    gap: CODING_NOT_CARRIED,
                    absent: None,
                };
                wrote |= write_coding(coding, &at, &code, &|| on.clone(), ctx, out);
            }
            Some("text") if !said => {
                said = true;
                if let Some(value) = value_of(part, "valueString", &at, out) {
                    let at = format!("{at}/valueString");
                    wrote |= write_words(to.text, value, &at, ELEMENT_NOT_READ, on.clone(), out);
                }
            }
            _ => refuse_part(part, &at, out),
        }
    }
    // A detailed code may stand beside an unknown category: both are what the source said.
    wrote |= write_reasons(&reasons, false, &on, to.code, ctx, out);
    if wrote {
        link(&Subject::Version, to.link, node, out);
    }
}

/// US Core's tribal affiliation as a node: the tribe or band's name and codes, or why it has no
/// code, and whether the person is enrolled.
fn write_tribe<'t>(extension: &Value, at: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
    let node = format!("tribalAffiliation:{at}");
    let on = Subject::Node(node.clone());
    let mut wrote = false;
    let (mut affiliated, mut enrolled) = (false, false);
    for (at, part) in parts(extension, at, out) {
        match text(part, "url") {
            Some("tribalAffiliation") if !affiliated => {
                affiliated = true;
                let Some(concept) = value_of(part, "valueCodeableConcept", &at, out) else {
                    continue;
                };
                let at = format!("{at}/valueCodeableConcept");
                let reasons = concept_reasons(concept, &at, ctx, out);
                let to = coded(
                    cascade!("tribalAffiliationText"),
                    cascade!("tribalAffiliationCode"),
                    cascade!("tribalAffiliationCodeInOtherSystem"),
                );
                wrote |= write_stated(concept, &reasons, &at, to, &on, ctx, out);
                let property = cascade!("tribalAffiliationCode");
                let stated = has_code(concept, ctx);
                wrote |= write_reasons(&reasons, stated, &on, property, ctx, out);
            }
            Some("isEnrolled") if !enrolled => {
                enrolled = true;
                if let Some(value) = value_of(part, "valueBoolean", &at, out) {
                    let at = format!("{at}/valueBoolean");
                    let predicate = cascade!("tribalEnrolled");
                    wrote |= write_flag(predicate, value, &at, ELEMENT_NOT_READ, on.clone(), out);
                }
            }
            _ => refuse_part(part, &at, out),
        }
    }
    if wrote {
        link(&Subject::Version, cascade!("tribalAffiliation"), node, out);
    }
}

/// What the US Core extensions of one patient say of a term the version holds.
#[derive(Default)]
struct Said<'v> {
    stated: bool,
    reasons: Vec<Reason<'v>>,
}

/// US Core's gender identity: each code as a literal typed by its system, its words, and why it
/// has none, which may stand beside a code.
fn write_gender_identity<'v, 't>(
    extension: &'v Value,
    at: &str,
    said: &mut Said<'v>,
    ctx: &Ctx,
    out: &mut Out<'_, 't>,
) {
    let Some(concept) = value_of(extension, "valueCodeableConcept", at, out) else {
        return;
    };
    let at = format!("{at}/valueCodeableConcept");
    let here = concept_reasons(concept, &at, ctx, out);
    let to = typed_codes(cascade!("genderIdentityText"), cascade!("genderIdentity"));
    write_stated(concept, &here, &at, to, &Subject::Version, ctx, out);
    said.reasons.extend(here);
}

/// US Core's sex or birth sex: its code typed by the system its value set gives it, or why there
/// is no value. A code the value set does not hold is refused.
fn write_sex<'v, 't>(
    extension: &'v Value,
    at: &str,
    (predicate, codes): (&'t str, &[Listed]),
    said: &mut Said<'v>,
    out: &mut Out<'_, 't>,
) {
    let Some(value) = value_of(extension, "valueCode", at, out) else {
        return;
    };
    let at = format!("{at}/valueCode");
    let Some(written) = words(value) else {
        out.refuse(ELEMENT_NOT_READ, &at, literal(value));
        return;
    };
    match codes.iter().find(|(code, _, _)| *code == written) {
        Some((_, system, true)) => said.reasons.push(Reason {
            system: (*system).to_owned(),
            code: value,
            at,
        }),
        Some((code, system, false)) => {
            out.write(predicate, term::typed(*code, *system));
            said.stated = true;
        }
        None => out.refuse(SEX_NOT_MAPPED, &at, literal(value)),
    }
}

unit_rule!(UsCorePatient);

/// **us-core-patient.** The US Core extensions of a patient: race and ethnicity as nodes, a node
/// for each tribal affiliation, and sex, birth sex and gender identity on the version. No term is
/// read from `Patient.gender`.
impl Rule for UsCorePatient {
    fn reads(&self) -> Reads<'_> {
        Reads::Members(&[])
    }

    fn apply<'t>(&'t self, resource: &Value, pointer: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let Some(extensions) = member(resource, "extension") else {
            return;
        };
        let at = format!("{pointer}/extension");
        let extensions = listed(extensions, &at, ELEMENT_NOT_READ, out);
        let [mut sex, mut birth_sex, mut identity]: [Said; 3] = Default::default();
        let mut read = 0;
        for (place, extension) in extensions.iter().enumerate() {
            let at = format!("{at}/{place}");
            read += 1;
            match text(extension, "url") {
                Some(RACE) => {
                    let to = Category {
                        link: cascade!("race"),
                        code: cascade!("raceCode"),
                        text: cascade!("raceText"),
                    };
                    write_category(extension, &at, to, ctx, out);
                }
                Some(ETHNICITY) => {
                    let to = Category {
                        link: cascade!("ethnicity"),
                        code: cascade!("ethnicityCode"),
                        text: cascade!("ethnicityText"),
                    };
                    write_category(extension, &at, to, ctx, out);
                }
                Some(TRIBAL_AFFILIATION) => write_tribe(extension, &at, ctx, out),
                Some(GENDER_IDENTITY) => {
                    write_gender_identity(extension, &at, &mut identity, ctx, out);
                }
                Some(SEX) => {
                    let to = (cascade!("sex"), &SEX_CODES[..]);
                    write_sex(extension, &at, to, &mut sex, out);
                }
                Some(BIRTH_SEX) => {
                    let to = (cascade!("birthSex"), &BIRTH_SEX_CODES[..]);
                    write_sex(extension, &at, to, &mut birth_sex, out);
                }
                _ => read -= 1,
            }
        }
        // A gender identity may stand beside why there is none; sex and birth sex may not.
        for (said, property, beside) in [
            (&sex, cascade!("sex"), false),
            (&birth_sex, cascade!("birthSex"), false),
            (&identity, cascade!("genderIdentity"), true),
        ] {
            let stated = said.stated && !beside;
            let on = Subject::Version;
            write_reasons(&said.reasons, stated, &on, property, ctx, out);
        }
        // Only where every extension was read: what is read is told by member names, so saying
        // one was would hide every other.
        if read == extensions.len() && read > 0 {
            out.carried(&format!("{pointer}/extension"));
        }
    }
}

/// Each relationship of a contact: its codes as literals typed by their systems, and its words.
fn write_relationships<'t>(
    contact: &Value,
    at: &str,
    node: &Subject,
    ctx: &Ctx,
    out: &mut Out<'_, 't>,
) -> bool {
    let Some(relationships) = member(contact, "relationship") else {
        return false;
    };
    let at = format!("{at}/relationship");
    let mut wrote = false;
    for (place, concept) in listed(relationships, &at, ELEMENT_NOT_READ, out)
        .iter()
        .enumerate()
    {
        let at = format!("{at}/{place}");
        let reasons = concept_reasons(concept, &at, ctx, out);
        let to = typed_codes(
            cascade!("relationshipToSubjectText"),
            cascade!("relationshipToSubject"),
        );
        wrote |= write_stated(concept, &reasons, &at, to, node, ctx, out);
        refuse_reasons(&reasons, out);
    }
    wrote
}

const CONTACT_PARTS: [&str; 7] = [
    "relationship",
    "name",
    "telecom",
    "address",
    "gender",
    "organization",
    "period",
];

unit_rule!(ContactParties);

/// **contact-parties.** Each contact of a patient is a node: its relationships, its name, address
/// and contact points as nodes under it, and its period. Its gender and its organization are
/// refused.
impl Rule for ContactParties {
    fn reads(&self) -> Reads<'_> {
        Reads::Members(&[
            "relationship/text",
            "relationship/coding/display",
            "relationship/coding/system",
            "relationship/coding/code",
            "name/use",
            "name/text",
            "name/family",
            "name/given",
            "name/prefix",
            "name/suffix",
            "name/period/start",
            "name/period/end",
            "telecom/system",
            "telecom/value",
            "telecom/use",
            "telecom/rank",
            "telecom/period/start",
            "telecom/period/end",
            "address/use",
            "address/type",
            "address/text",
            "address/line",
            "address/city",
            "address/district",
            "address/state",
            "address/postalCode",
            "address/country",
            "address/period/start",
            "address/period/end",
            "period/start",
            "period/end",
        ])
    }

    fn apply<'t>(&'t self, contacts: &Value, pointer: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        for (place, contact) in listed(contacts, pointer, ELEMENT_NOT_READ, out)
            .iter()
            .enumerate()
        {
            let at = format!("{pointer}/{place}");
            if !is_element(contact, &at, ELEMENT_NOT_READ, out) {
                continue;
            }
            let node = format!("contactParty:{at}");
            let on = Subject::Node(node.clone());
            let mut wrote = write_relationships(contact, &at, &on, ctx, out);
            if let Some(name) = member(contact, "name") {
                let at = format!("{at}/name");
                refuse_reasons(&extension_reasons(name, &at, out), out);
                wrote |= write_name(name, &at, &on, ctx, out);
            }
            if let Some(address) = member(contact, "address") {
                let at = format!("{at}/address");
                wrote |= write_address(address, &at, &on, ctx, out);
            }
            if let Some(points) = member(contact, "telecom") {
                let at = format!("{at}/telecom");
                for (nth, point) in listed(points, &at, ELEMENT_NOT_READ, out)
                    .iter()
                    .enumerate()
                {
                    let at = format!("{at}/{nth}");
                    wrote |= write_contact_point(point, &at, &on, ctx, out);
                }
            }
            let period = (
                cascade!("contactPartyPeriodStart"),
                cascade!("contactPartyPeriodEnd"),
            );
            wrote |= write_node_period(contact, &at, &node, period, ctx, out);
            if let Some(gender) = member(contact, "gender") {
                out.refuse(
                    CONTACT_NOT_CARRIED,
                    &format!("{at}/gender"),
                    literal(gender),
                );
            }
            if let Some(organization) = member(contact, "organization") {
                let held = ["display", "reference"]
                    .iter()
                    .find_map(|part| member(organization, part))
                    .unwrap_or(organization);
                out.refuse(
                    CONTACT_NOT_CARRIED,
                    &format!("{at}/organization"),
                    literal(held),
                );
            }
            if wrote {
                link(&Subject::Version, cascade!("contactParty"), node, out);
            } else if !CONTACT_PARTS
                .iter()
                .any(|part| member(contact, part).is_some())
            {
                out.refuse(ELEMENT_NOT_READ, &at, None);
            }
        }
    }
}
