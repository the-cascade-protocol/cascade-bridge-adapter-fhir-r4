//! Which resources of a Bundle are records, and what each is named.
//!
//! Each entry's resource of a kind a table is from is a record, named under the vocabulary's
//! RecordFromDocumentNamingRule by the document's name and the entry's place, `/entry/<n>`. An
//! entry of another kind still holds its place.
//!
//! A resource one contains, of such a kind, is a record too. With an id it is named under the
//! ContainedRecordNamingRule by its container's name, the container's `meta.versionId`, else its
//! `meta.lastUpdated`, else nothing, and its id. With no id it is named as an entry is, by its
//! own place: `/entry/<n>/resource/contained/<m>`. It arrives at its container's entry.

use cascade_adapter_fhir_r4::FhirR4;
use cascade_convert::{convert, ni_name, record_name};
use serde_json::{json, Value};
use std::path::Path;

const FROM_DOCUMENT: &str = "https://ns.cascadeprotocol.org/cascade#RecordFromDocumentNamingRule";
const CONTAINED: &str = "https://ns.cascadeprotocol.org/cascade#ContainedRecordNamingRule";
const A_CONDITION: &str =
    "<http://www.w3.org/1999/02/22-rdf-syntax-ns#type> <https://ns.cascadeprotocol.org/cascade#ProblemOrDiagnosis> .";

/// The document's name, and the records of its entries that are Conditions.
fn conditions(entries: Value) -> (String, Vec<String>) {
    let adapter =
        cascade_convert::load::<FhirR4>(&Path::new(env!("CARGO_MANIFEST_DIR")).join("../.."))
            .unwrap();
    let bundle = json!({ "resourceType": "Bundle", "entry": entries }).to_string();
    let converted = convert(bundle.as_bytes(), &adapter, None).unwrap();
    let records = converted
        .graph
        .lines()
        .filter_map(|line| line.strip_suffix(A_CONDITION))
        .map(|record| record.trim().trim_matches(['<', '>']).to_owned())
        .collect();
    (ni_name(bundle.as_bytes()), records)
}

/// The name of the record at an entry.
fn at(document: &str, selector: &str) -> String {
    record_name(FROM_DOCUMENT, &[document, selector])
}

#[test]
fn an_entry_is_named_by_the_document_and_its_place_among_all_the_entries() {
    let (document, records) = conditions(json!([
        { "resource": { "resourceType": "Basic" } },
        { "resource": { "resourceType": "Condition" } },
        { "resource": { "resourceType": "Condition" } },
    ]));
    assert_eq!(
        records,
        [at(&document, "/entry/1"), at(&document, "/entry/2")]
    );
}

#[test]
fn a_contained_resource_with_an_id_is_named_by_its_container_the_containers_version_and_its_id() {
    let contained = json!([{ "resourceType": "Condition", "id": "c1" }]);
    let container = |meta: Value| json!([{ "resource": { "resourceType": "Basic", "meta": meta, "contained": contained } }]);

    let (document, records) = conditions(container(
        json!({ "versionId": "3", "lastUpdated": "2026-03-01T10:00:00Z" }),
    ));
    assert_eq!(
        records,
        [record_name(
            CONTAINED,
            &[&at(&document, "/entry/0"), "3", "c1"]
        )]
    );

    let (document, records) = conditions(container(
        json!({ "versionId": "", "lastUpdated": "2026-03-01T10:00:00Z" }),
    ));
    assert_eq!(
        records,
        [record_name(
            CONTAINED,
            &[&at(&document, "/entry/0"), "2026-03-01T10:00:00Z", "c1"]
        )]
    );

    let (document, records) = conditions(container(json!({})));
    assert_eq!(
        records,
        [record_name(
            CONTAINED,
            &[&at(&document, "/entry/0"), "", "c1"]
        )]
    );
}

#[test]
fn a_contained_resource_with_no_id_is_named_by_its_own_place() {
    let (document, records) = conditions(json!([
        { "resource": { "resourceType": "Basic", "contained": [{ "resourceType": "Basic" }, { "resourceType": "Condition" }] } },
    ]));
    assert_eq!(records, [at(&document, "/entry/0/resource/contained/1")]);
}

#[test]
fn a_container_arrives_at_its_entry_and_what_it_contains_at_its_own_place_in_it() {
    let adapter =
        cascade_convert::load::<FhirR4>(&Path::new(env!("CARGO_MANIFEST_DIR")).join("../.."))
            .unwrap();
    let bundle = json!({ "resourceType": "Bundle", "entry": [
        { "resource": { "resourceType": "Basic" } },
        { "resource": { "resourceType": "Condition", "contained": [{ "resourceType": "Condition", "id": "c1" }] } },
    ] })
    .to_string();
    let converted = convert(bundle.as_bytes(), &adapter, None).unwrap();
    let mut selectors: Vec<&str> = converted
        .graph
        .lines()
        .filter_map(|line| line.split_once("<http://www.w3.org/1999/02/22-rdf-syntax-ns#value> "))
        .map(|(_, selector)| selector)
        .collect();
    selectors.sort_unstable();
    assert_eq!(
        selectors,
        ["\"/entry/1\" .", "\"/entry/1/resource/contained/0\" ."]
    );
}
