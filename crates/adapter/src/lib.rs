//! The FHIR R4 adapter: its tables, which resources of a document are records, and the rules FHIR
//! alone needs.

macro_rules! cascade {
    ($local:literal) => {
        concat!("https://ns.cascadeprotocol.org/cascade#", $local)
    };
}

macro_rules! fhirr4 {
    ($local:literal) => {
        concat!(
            "https://ns.cascadeprotocol.org/adapter/fhir-r4/v1-draft#",
            $local
        )
    };
}

mod allergy;
mod condition;
mod earlier;
mod encounter;
mod family;
mod fields;
mod genomics;
mod medication;
mod observation;
mod organization;
mod participant;
mod person;
mod product;
mod quantity;
mod reference;
mod report;
mod rules;
mod schema;
mod values;

use cascade_convert::rules::{items, member};
use cascade_convert::{
    record_name, Adapter, CodeSystems, Finding, Held, Index, Merged, Record, Release, Scheme,
    Source, Table,
};
use schema::JsonSchema;
use serde_json::Value;
use std::collections::{BTreeMap, HashMap};
use std::sync::OnceLock;

const PREFIXES: [(&str, &str); 8] = [
    ("org", "http://www.w3.org/ns/org#"),
    ("obo", "http://purl.obolibrary.org/obo/"),
    ("dct", "http://purl.org/dc/terms/"),
    ("foaf", "http://xmlns.com/foaf/0.1/"),
    ("cascade", "https://ns.cascadeprotocol.org/cascade#"),
    ("pav", "http://purl.org/pav/"),
    ("prov", "http://www.w3.org/ns/prov#"),
    ("fhirr4", GAPS),
];
const GAPS: &str = "https://ns.cascadeprotocol.org/adapter/fhir-r4/v1-draft#";
pub(crate) const FROM_DOCUMENT: &str =
    "https://ns.cascadeprotocol.org/cascade#RecordFromDocumentNamingRule";
const CODE_SYSTEMS: &str = "vocab/fhir-code-systems.ttl";
/// FHIR's vital signs, shipped with the adapter for a caller that asks which codes they are. No
/// rule here reads it: an Observation's kind is what its category states.
const VITAL_SIGNS: &str = "vocab/fhir-vital-signs.ttl";
const ACMG: &str = "vocab/fhir-acmg-classifications.ttl";
/// HL7's JSON Schema for FHIR R4. The adapter converts without it; it is read only for a
/// caller who asks for a document to be checked against it.
pub const SCHEMA: &str = "schema/fhir.schema.json";
pub(crate) const FROM_SERVER: &str =
    "https://ns.cascadeprotocol.org/cascade#RecordFromServerNamingRule";
const FORMAT_VERSION: &str = "https://ns.cascadeprotocol.org/cascade#sourceFormatVersion";
pub(crate) const CONTAINED: &str =
    "https://ns.cascadeprotocol.org/cascade#ContainedRecordNamingRule";

pub struct FhirR4 {
    tables: Vec<Table>,
    codes: CodeSystems,
    /// The table of each `resourceType`, and of each kind the adapter tells apart within one.
    kinds: HashMap<(String, Option<String>), usize>,
    /// The source schema's text where the adapter was given it, and the schema read from it,
    /// the first time a document is checked.
    schema: Option<(String, OnceLock<Result<JsonSchema, String>>)>,
}

/// A rule by its name: one of the adapter's own, else a shared one.
pub fn rule(name: &str) -> Option<cascade_convert::Make> {
    rules::named(name)
        .or_else(|| values::named(name))
        .or_else(|| cascade_convert::rules::shared(name))
}

impl cascade_convert::Packaged for FhirR4 {
    const MEDIA_TYPE: &'static str = "application/fhir+json";
    const PROGRAM: &'static str = "cascade-fhir-r4";

    fn files() -> Vec<String> {
        ["tables/", CODE_SYSTEMS, VITAL_SIGNS, ACMG]
            .map(str::to_owned)
            .into()
    }

    fn schema_files() -> Vec<String> {
        vec![SCHEMA.to_owned()]
    }

    fn from_files(files: &BTreeMap<String, String>) -> Result<Self, String> {
        Self::from_files(files)
    }
}

impl FhirR4 {
    /// Makes the adapter from its files, each under its path from the adapter's folder:
    /// `vocab/fhir-code-systems.ttl`,
    /// `vocab/fhir-acmg-classifications.ttl`, and one `tables/<kind>.yaml`
    /// per kind of record. `schema/fhir.schema.json` may be among them, or not.
    pub fn from_files(files: &BTreeMap<String, String>) -> Result<Self, String> {
        let read = |name: &str| {
            files
                .get(name)
                .ok_or_else(|| format!("the adapter has no {name}"))
        };
        let mut codes = CodeSystems::from_turtle(
            read(CODE_SYSTEMS)?,
            &format!("{GAPS}codeSystems"),
            &format!("{GAPS}absentReasonCodes"),
        )?;
        codes.list(
            observation::RANGE_MEANING_CODES,
            Scheme::read(
                read(CODE_SYSTEMS)?,
                &format!("{GAPS}referenceRangeMeaningCodes"),
            )?
            .notations(),
        );
        codes.map(
            values::EARLIER_CODES,
            Scheme::read(read(CODE_SYSTEMS)?, &format!("{GAPS}earlierCodes"))?.exact_matches(),
        );
        codes.map(
            genomics::ACMG,
            Scheme::read(read(ACMG)?, &format!("{GAPS}acmgClassifications"))?.exact_matches(),
        );
        let schema = files
            .get(SCHEMA)
            .map(|text| (text.clone(), OnceLock::new()));
        let files: Vec<String> = files
            .iter()
            .filter(|(name, _)| name.starts_with("tables/") && name.ends_with(".yaml"))
            .map(|(_, text)| text.clone())
            .collect();
        let tables = Table::load(&files, &PREFIXES, &rule)?;
        let kinds = tables
            .iter()
            .enumerate()
            .filter(|(_, table)| table.kind != "all")
            .filter_map(|(place, table)| {
                Some(((table.source_type.clone()?, table.when.clone()), place))
            })
            .collect();
        Ok(FhirR4 {
            tables,
            codes,
            kinds,
            schema,
        })
    }

    /// The table of a resource's kind. An Observation is one of several kinds.
    fn table_of(
        &self,
        resource: &Value,
        place: &str,
        organizations: &organization::Standings,
        parts: &participant::Parts,
    ) -> Option<usize> {
        let resource_type = text(resource, "resourceType")?;
        let when = match resource_type {
            "AllergyIntolerance" => {
                allergy::says_not_asked(resource, &self.codes).then(|| "not-asked".to_owned())
            }
            "Observation" => Some(observation::kind(resource, &self.codes).to_owned()),
            "Organization" => Some(organizations.kind(place).to_owned()),
            "Practitioner" => Some(parts.kind(place).to_owned()),
            "DocumentReference" => Some(
                if report::is_note(resource) {
                    "note"
                } else {
                    "ccda-document"
                }
                .to_owned(),
            ),
            _ => None,
        };
        self.kinds.get(&(resource_type.to_owned(), when)).copied()
    }

    /// The records among the resources a top resource contains. `name` is the top resource's
    /// name and `address` where its source serves it.
    #[allow(clippy::too_many_arguments)]
    fn contained_records<'d>(
        &self,
        top: &Top<'d>,
        name: &dyn Fn() -> String,
        address: Option<&str>,
        source: &Source,
        organizations: &organization::Standings,
        parts: &participant::Parts,
        records: &mut Vec<Record<'d>>,
    ) {
        for (inside, held) in contained(top.resource) {
            let step = format!("{}{inside}", top.step);
            let place = format!("{}{step}", top.selector);
            let Some(table) = self.table_of(held, &place, organizations, parts) else {
                continue;
            };
            // Named by what it holds: an Organization, or a Practitioner by its identifier.
            let organization = organizations.name(&place).or_else(|| parts.record(&place));
            let version = source_version(top.resource);
            let id = text(held, "id");
            records.push(Record {
                table,
                name: self.named(table, || match (organization, id) {
                    (Some(organization), _) => organization.to_owned(),
                    (None, Some(id)) => record_name(CONTAINED, &[&name(), version, id]),
                    (None, None) => record_name(FROM_DOCUMENT, &[source.name, &place]),
                }),
                selector: top.selector.clone(),
                step,
                envelope: top.envelope,
                resource: held,
                place,
                address: address
                    .zip(id)
                    .filter(|_| organization.is_none())
                    .map(|(address, id)| format!("{address}#{id}")),
            });
        }
    }

    /// A kind that is no record needs no name.
    fn named(&self, table: usize, name: impl FnOnce() -> String) -> String {
        if self.tables[table].class.is_some() {
            name()
        } else {
            String::new()
        }
    }
}

/// The kind a document of another FHIR version is: no record, and one finding.
const NOT_R4: &str = "DocumentNotR4";

/// Kept for a document of another FHIR version: nothing in it is read.
struct NotR4;

/// Each FHIR version the caller says the document is of that is not R4.
pub(crate) fn other_versions<'a>(source: &Source<'a>) -> impl Iterator<Item = &'a str> + 'a {
    source
        .facts
        .of_the_document(FORMAT_VERSION)
        .filter(|stated| !stated.starts_with("4.0."))
}

pub(crate) const LOINC: &str = "http://loinc.org";
pub(crate) const SNOMED: &str = "http://snomed.info/sct";
pub(crate) const UCUM: &str = "http://unitsofmeasure.org";
pub(crate) const GENOMICS: &str =
    "http://hl7.org/fhir/uv/genomics-reporting/CodeSystem/tbd-codes-cs";
pub(crate) const XSD_DECIMAL: &str = "http://www.w3.org/2001/XMLSchema#decimal";
pub(crate) const ATTRIBUTED_TO: &str = "http://www.w3.org/ns/prov#wasAttributedTo";
/// The comparators a Quantity may carry.
pub(crate) const COMPARATORS: [&str; 4] = ["<", "<=", ">=", ">"];
/// The whitespace FHIR's string rules name.
pub(crate) const SPACE: [char; 4] = [' ', '\t', '\n', '\r'];

/// The codings of a resource's CodeableConcept, by the concept's name.
pub(crate) fn codings<'v>(of: &'v Value, concept: &str) -> &'v [Value] {
    items(member(of, concept).and_then(|concept| member(concept, "coding")))
}

/// Whether a coding is this code of this system.
pub(crate) fn is(coding: &Value, system: &str, code: &str) -> bool {
    text(coding, "system") == Some(system) && text(coding, "code") == Some(code)
}

/// The code of a CodeableConcept's first coding.
pub(crate) fn first_code(concept: &Value) -> Option<&Value> {
    member(items(member(concept, "coding")).first()?, "code")
}

pub(crate) fn regex(pattern: &str) -> regex::Regex {
    regex::Regex::new(pattern).expect("a regular expression")
}

pub(crate) fn text<'d>(of: &'d Value, name: &str) -> Option<&'d str> {
    of.get(name).and_then(Value::as_str)
}

/// One resource at the top of the document: a Bundle entry's, or the document itself.
struct Top<'d> {
    selector: String,
    /// From the selector to the resource.
    step: &'static str,
    envelope: &'d Value,
    resource: &'d Value,
}

/// The entries of a Bundle.
fn entries(document: &Value) -> &[Value] {
    match document.get("entry") {
        Some(Value::Array(entries)) => entries,
        _ => &[],
    }
}

/// A Bundle's `timestamp`, where it is an instant: what it dates, by the Bundle's type. That of
/// a document, a search result or a history is when it was made; that of a collection, when its
/// records were gathered.
fn stamp(document: &Value) -> Option<(rules::Dates, cascade_convert::Term)> {
    if text(document, "resourceType") != Some("Bundle") {
        return None;
    }
    let dates = match text(document, "type")? {
        "document" | "searchset" | "history" => rules::Dates::Made,
        "collection" => rules::Dates::Gathered,
        _ => return None,
    };
    let time = values::read_instant(text(document, "timestamp")?)?;
    Some((dates, time))
}

/// When a document Bundle's author wrote it: the `date` of its Composition, its first resource.
fn authored(document: &Value) -> Option<&str> {
    if text(document, "resourceType") != Some("Bundle")
        || text(document, "type") != Some("document")
    {
        return None;
    }
    let composition = entries(document).first()?.get("resource")?;
    (text(composition, "resourceType") == Some("Composition"))
        .then(|| text(composition, "date"))
        .flatten()
}

/// The resources at the top of a document: each entry's of a Bundle, or the one resource a
/// document of any other type is.
fn tops(document: &Value) -> Vec<Top<'_>> {
    if text(document, "resourceType") != Some("Bundle") {
        return vec![Top {
            selector: String::new(),
            step: "",
            envelope: document,
            resource: document,
        }];
    }
    entries(document)
        .iter()
        .enumerate()
        .filter_map(|(place, entry)| {
            Some(Top {
                selector: format!("/entry/{place}"),
                step: "/resource",
                envelope: entry,
                resource: entry.get("resource")?,
            })
        })
        .collect()
}

/// The resources a resource contains, each with its step from it. FHIR writes them as a list; a
/// source that writes them as an object is read by its member names.
pub(crate) fn contained(resource: &Value) -> Vec<(String, &Value)> {
    match resource.get("contained") {
        Some(Value::Array(list)) => list
            .iter()
            .enumerate()
            .map(|(place, held)| (format!("/contained/{place}"), held))
            .collect(),
        Some(Value::Object(members)) => members
            .iter()
            .map(|(name, held)| (format!("/contained/{name}"), held))
            .collect(),
        _ => Vec::new(),
    }
}

/// The server and id a top resource is named by: where the caller says which server the
/// document came from, the resource has an id, its entry's `fullUrl` is not a `urn:uuid:`, and
/// no other top resource has its type and id. A Practitioner held again word for word, none
/// under a `urn:uuid:`, is the same one.
pub(crate) fn served<'a>(
    source: &'a Source,
    index: &Index,
    selector: &str,
    envelope: &Value,
    resource: &'a Value,
) -> Option<(&'a str, &'a str)> {
    let resource_type = text(resource, "resourceType")?;
    source
        .facts
        .server()
        .zip(text(resource, "id"))
        .filter(|(_, id)| {
            !text(envelope, "fullUrl").is_some_and(|url| url.starts_with("urn:uuid:"))
                && index
                    .under(&crate::reference::key(resource_type, id))
                    .all(|held| {
                        held.selector == selector
                            || (resource_type == "Practitioner"
                                && held.value == Some(resource)
                                && !held.under.iter().any(|key| key.starts_with("urn:uuid:")))
                    })
        })
}

/// The name of a top resource's record: by its server, else by where it stands.
pub(crate) fn top_name(
    source: &Source,
    index: &Index,
    selector: &str,
    envelope: &Value,
    resource: &Value,
) -> String {
    match served(source, index, selector, envelope, resource) {
        Some((server, id)) => record_name(
            FROM_SERVER,
            &[
                server,
                text(resource, "resourceType").unwrap_or_default(),
                id,
            ],
        ),
        None => record_name(FROM_DOCUMENT, &[source.name, selector]),
    }
}

/// The version of itself a resource states: its `meta.versionId`, else its `meta.lastUpdated`.
pub(crate) fn source_version(resource: &Value) -> &str {
    let meta = resource.get("meta");
    meta.and_then(|meta| text(meta, "versionId"))
        .filter(|version| !version.is_empty())
        .or_else(|| meta.and_then(|meta| text(meta, "lastUpdated")))
        .unwrap_or_default()
}

/// The top resource a record is, or is contained in.
pub(crate) fn top_of<'d>(record: &Record<'d>) -> &'d Value {
    if record.step.starts_with("/resource") {
        record.envelope.get("resource").unwrap_or(record.envelope)
    } else {
        record.envelope
    }
}

impl Adapter for FhirR4 {
    /// Each record's resource is held to the schema's definition of its `resourceType`.
    fn broken_schema_rules(
        &self,
        _: &[u8],
        _: &Value,
        records: &[Record],
    ) -> Result<Vec<Finding>, String> {
        let (text, read) = self
            .schema
            .as_ref()
            .ok_or_else(|| format!("the adapter was made without {SCHEMA}"))?;
        read.get_or_init(|| JsonSchema::read(text))
            .as_ref()
            .map_err(Clone::clone)?
            .findings(records, "resourceType")
    }

    fn accepts(&self, document: &Value) -> bool {
        text(document, "resourceType").is_some()
    }

    /// The document is a Bundle, each entry's resource at the top, or one resource. A record is
    /// each top resource of a kind a table is from, and each such resource one contains.
    ///
    /// A top resource is named by the server it came from, its type and its id, where the caller
    /// says which server, the resource has an id, its entry's `fullUrl` is not a `urn:uuid:`, and
    /// no other top resource has its type and id; otherwise by where it stands in the document. A
    /// contained resource that has an id is named by its container's name and source version; one
    /// without, by where it stands.
    ///
    /// A document its caller says is of another FHIR version than 4.0 has no records: the
    /// document itself is of a kind that is none, whose row reports it.
    fn records<'d>(&self, document: &'d Value, source: &Source) -> (Vec<Record<'d>>, Index<'d>) {
        let mut index = Index::default();
        let mut records = Vec::new();
        if other_versions(source).next().is_some() {
            index.keep(NotR4);
            let table = self.tables.iter().position(|table| table.kind == NOT_R4);
            records.extend(table.map(|table| Record {
                table,
                name: String::new(),
                selector: String::new(),
                step: String::new(),
                envelope: document,
                resource: document,
                place: String::new(),
                address: None,
            }));
            return (records, index);
        }
        let tops = tops(document);
        let mut medications = medication::Medications::default();
        let mut organizations = organization::Organizations::default();
        let mut contained_ids = reference::ContainedIds::default();
        for top in &tops {
            contained_ids.read(&top.selector, top.resource);
            if let Some(resource_type) = text(top.resource, "resourceType") {
                let typed = text(top.resource, "id").map(|id| reference::key(resource_type, id));
                let url = text(top.envelope, "fullUrl").map(str::to_owned);
                index.hold(Held {
                    selector: top.selector.clone(),
                    kind: resource_type,
                    value: Some(top.resource),
                    under: typed.into_iter().chain(url).collect(),
                });
            }
            medications.read(&top.selector, top.envelope, top.resource);
            organizations.read(&top.selector, top.step, top.envelope, top.resource);
        }
        index.keep(reference::PatientBases::read(document));
        index.keep(organizations.settle(source.facts.server()));
        index.keep(medications);
        index.keep(contained_ids);
        let parts = participant::Parts::read(&tops, &index, source);
        index.keep(parts);
        let no_organizations = organization::Standings::default();
        let organizations = index
            .kept::<organization::Standings>()
            .unwrap_or(&no_organizations);
        let no_parts = participant::Parts::default();
        let parts = index.kept::<participant::Parts>().unwrap_or(&no_parts);
        for top in tops {
            let Some(resource_type) = text(top.resource, "resourceType") else {
                continue;
            };
            let served = served(source, &index, &top.selector, top.envelope, top.resource);
            let name = || top_name(source, &index, &top.selector, top.envelope, top.resource);
            let address = served.map(|(server, id)| format!("{server}/{resource_type}/{id}"));
            self.contained_records(
                &top,
                &name,
                address.as_deref(),
                source,
                organizations,
                parts,
                &mut records,
            );
            let place = format!("{}{}", top.selector, top.step);
            if let Some(table) = self.table_of(top.resource, &place, organizations, parts) {
                let organization = organizations
                    .name(&place)
                    .or_else(|| parts.record(&place))
                    .map(str::to_owned);
                records.push(Record {
                    table,
                    name: self.named(table, || organization.unwrap_or_else(name)),
                    place: top.selector.clone(),
                    selector: top.selector,
                    step: top.step.to_owned(),
                    envelope: top.envelope,
                    resource: top.resource,
                    address,
                });
            }
        }
        // What is stated of the document itself, by the first record that can state it.
        let holder = records.iter().find(|record| {
            let table = &self.tables[record.table];
            let alone = ["Organization", "Practitioner"];
            table.class.is_some()
                && !table
                    .source_type
                    .as_deref()
                    .is_some_and(|kind| alone.contains(&kind))
        });
        if let Some(holder) = holder {
            if let Some((dates, time)) = stamp(document) {
                index.keep(rules::Stamp {
                    by: holder.place.clone(),
                    dates,
                    time,
                });
            }
            if let Some(written) = authored(document) {
                index.keep(rules::Authored {
                    by: holder.place.clone(),
                    written: written.to_owned(),
                });
            }
        }
        (records, index)
    }

    /// What names a resource and says what it is, and the resources it contains, each a record
    /// of its own.
    fn reads(&self) -> &[&str] {
        &[
            "resourceType",
            "id",
            "meta/versionId",
            "meta/lastUpdated",
            "contained",
        ]
    }

    /// An extension nothing carries is called by its URL.
    fn called_by(&self) -> &[(&str, &str)] {
        &[("extension", "url"), ("modifierExtension", "url")]
    }

    /// A resource of a kind with no table, by its type, one contained in another included, and
    /// each member of a Bundle and of its entries but an entry's `fullUrl` and `resource`, as `Bundle/` and its member names.
    /// Of a record, each code not read where its rows read others ([`earlier::codes_not_read`]).
    fn left_beside_records(
        &self,
        document: &Value,
        index: &Index,
        found: &mut dyn FnMut(&str, &str),
    ) {
        if index.kept::<NotR4>().is_some() {
            return;
        }
        let no_organizations = organization::Standings::default();
        let organizations = index
            .kept::<organization::Standings>()
            .unwrap_or(&no_organizations);
        let no_parts = participant::Parts::default();
        let parts = index.kept::<participant::Parts>().unwrap_or(&no_parts);
        let stamped = index.kept::<rules::Stamp>().is_some();
        let mut one = |resource: &Value, place: &str| {
            if let Some(resource_type) = text(resource, "resourceType") {
                if self
                    .table_of(resource, place, organizations, parts)
                    .is_none()
                {
                    found(resource_type, place);
                    return;
                }
                earlier::codes_not_read(resource, &self.codes, &mut |names, at| {
                    found(&format!("{resource_type}{names}"), &format!("{place}{at}"));
                });
            }
        };
        let mut resource = |resource: &Value, place: &str| {
            one(resource, place);
            for (inside, held) in contained(resource) {
                one(held, &format!("{place}{inside}"));
            }
        };
        if text(document, "resourceType") != Some("Bundle") {
            return resource(document, "");
        }
        let entries = entries(document);
        for (place, entry) in entries.iter().enumerate() {
            if let Some(held) = entry.get("resource") {
                resource(held, &format!("/entry/{place}/resource"));
            }
        }
        fn members(of: &Value) -> impl Iterator<Item = (&String, &Value)> {
            of.as_object().into_iter().flatten()
        }
        for (name, _) in members(document) {
            if name != "resourceType" && name != "entry" && !(stamped && name == "timestamp") {
                found(&format!("Bundle/{name}"), &format!("/{name}"));
            }
        }
        for (place, entry) in entries.iter().enumerate() {
            for (name, _) in members(entry) {
                if name != "fullUrl" && name != "resource" {
                    found(
                        &format!("Bundle/entry/{name}"),
                        &format!("/entry/{place}/{name}"),
                    );
                }
            }
        }
    }

    /// Dosages of one record that hold the same in every value carried are one node: the one
    /// merged away is reported. Other merged nodes (reactions, attachments) are not.
    fn merged(&self, merge: &Merged) -> Option<Finding> {
        medication::merged_dosages(merge)
    }

    fn tables(&self) -> &[Table] {
        &self.tables
    }

    fn codes(&self) -> &CodeSystems {
        &self.codes
    }

    fn release(&self) -> Release {
        Release {
            label: "fhir-r4".to_owned(),
            version: env!("CARGO_PKG_VERSION").to_owned(),
        }
    }
}
