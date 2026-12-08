//! A document its caller says is of a FHIR version other than R4.
//!
//! Nothing in it is a record, and the document is one finding at itself, holding the version
//! stated. A document said to be of R4 is read as one whose caller says nothing of its version.

use cascade_adapter_fhir_r4::FhirR4;
use cascade_convert::{convert, term, Converted, Finding, Supplied};
use serde_json::json;
use std::path::Path;

const NOT_R4: &str = "https://ns.cascadeprotocol.org/adapter/fhir-r4/v1-draft#documentNotR4";

/// A Bundle of one Condition, converted for a caller who says which FHIR version it is of.
fn stated(version: &str) -> Converted {
    let adapter =
        cascade_convert::load::<FhirR4>(&Path::new(env!("CARGO_MANIFEST_DIR")).join("../.."))
            .unwrap();
    let bundle = json!({ "resourceType": "Bundle", "entry": [{ "resource": { "resourceType": "Condition" } }] });
    let turtle = format!(
        "<https://ns.cascadeprotocol.org/bridge/v1-draft#thisDocument> <https://ns.cascadeprotocol.org/cascade#sourceFormatVersion> \"{version}\" ."
    );
    let facts = Supplied {
        iri: "https://facts.example/facts.ttl",
        turtle: &turtle,
    };
    convert(bundle.to_string().as_bytes(), &adapter, Some(facts)).unwrap()
}

#[test]
fn a_document_of_another_version_has_no_record_and_is_one_finding_holding_the_version() {
    let converted = stated("1.0.2");
    assert_eq!(converted.records, 0);
    let finding = Finding {
        gap: NOT_R4.to_owned(),
        record: String::new(),
        at: String::new(),
        value: Some(term::text("1.0.2")),
    };
    assert_eq!(converted.findings, [finding]);
}

#[test]
fn a_document_of_r4_is_read() {
    let converted = stated("4.0.1");
    assert_eq!(converted.records, 1);
    assert_eq!(converted.findings, []);
}
