//! The check of a document against HL7's JSON Schema for FHIR R4.
//!
//! A caller asks for it. Each record's resource is held to the schema's definition of its
//! `resourceType`, and what it breaks is a finding at the place that breaks it, holding what
//! the library that checked it says. Not asked for, the check is not made. An adapter made without the schema converts, and
//! refuses the check.

use cascade_adapter_fhir_r4::{FhirR4, SCHEMA};
use cascade_convert::schema::RULE_BROKEN;
use cascade_convert::{convert_asking, Asked};
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::path::Path;

fn folder() -> std::path::PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../..")
}

/// Where the schema's check found something in a Bundle of one resource, each place once.
fn broken(resource: Value, source_schema: bool) -> Vec<String> {
    let adapter = FhirR4::load(&folder()).unwrap();
    let bundle = json!({ "resourceType": "Bundle", "entry": [{ "resource": resource }] });
    let asked = Asked {
        source_schema,
        ..Asked::default()
    };
    let result = convert_asking(bundle.to_string().as_bytes(), &adapter, None, asked).unwrap();
    let mut places: Vec<String> = result
        .findings
        .into_iter()
        .filter(|finding| finding.gap == RULE_BROKEN && finding.value.is_some())
        .map(|finding| format!("{}{}", finding.record, finding.at))
        .collect();
    places.dedup();
    places
}

/// A patient whose `active`, a boolean, is written as text.
fn patient() -> Value {
    json!({ "resourceType": "Patient", "id": "p1", "active": "yes" })
}

#[test]
fn what_a_value_breaks_is_a_finding_at_that_value_that_says_what() {
    assert_eq!(broken(patient(), true), ["/entry/0/resource/active"]);
}

#[test]
fn a_resource_that_breaks_nothing_has_no_finding() {
    let patient = json!({ "resourceType": "Patient", "id": "p1", "active": true });
    assert_eq!(broken(patient, true), [""; 0]);
}

#[test]
fn not_asked_for_the_check_is_not_made() {
    assert_eq!(broken(patient(), false), [""; 0]);
}

#[test]
fn an_adapter_made_without_the_schema_converts_and_refuses_the_check() {
    let mut files = BTreeMap::new();
    let mut names = vec![
        "vocab/fhir-code-systems.ttl".to_owned(),
        "vocab/fhir-vital-signs.ttl".to_owned(),
        "vocab/fhir-acmg-classifications.ttl".to_owned(),
    ];
    for entry in std::fs::read_dir(folder().join("tables")).unwrap() {
        names.push(format!(
            "tables/{}",
            entry.unwrap().file_name().to_str().unwrap()
        ));
    }
    for name in names {
        let text = std::fs::read_to_string(folder().join(&name)).unwrap();
        files.insert(name, text);
    }
    assert!(!files.contains_key(SCHEMA));
    let adapter = FhirR4::from_files(&files).unwrap();
    let document =
        json!({ "resourceType": "Bundle", "entry": [{ "resource": patient() }] }).to_string();
    let plain = convert_asking(document.as_bytes(), &adapter, None, Asked::default());
    assert_eq!(plain.unwrap().records, 1);
    let asked = Asked {
        source_schema: true,
        ..Asked::default()
    };
    let checked = convert_asking(document.as_bytes(), &adapter, None, asked);
    assert!(checked.is_err_and(|why| why.contains(SCHEMA)));
}
