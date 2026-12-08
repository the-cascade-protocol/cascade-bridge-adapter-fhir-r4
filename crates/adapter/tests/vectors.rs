//! Every file of `vectors/` is run: each holds the vectors of the rule it is named for.

use cascade_adapter_fhir_r4::FhirR4;
use cascade_convert::{vectors, Adapter};
use std::path::Path;

const PREFIXES: [(&str, &str); 5] = [
    ("foaf", "http://xmlns.com/foaf/0.1/"),
    ("ex", "urn:example#"),
    ("xsd", "http://www.w3.org/2001/XMLSchema#"),
    ("cascade", "https://ns.cascadeprotocol.org/cascade#"),
    (
        "fhirr4",
        "https://ns.cascadeprotocol.org/adapter/fhir-r4/v1-draft#",
    ),
];

#[test]
fn each_rule_of_the_adapter_passes_its_vectors() {
    let here = Path::new(env!("CARGO_MANIFEST_DIR"));
    let adapter = FhirR4::load(&here.join("../..")).unwrap();
    let mut files: Vec<_> = std::fs::read_dir(here.join("../../vectors"))
        .unwrap()
        .map(|entry| entry.unwrap().path())
        .collect();
    files.sort();
    assert!(!files.is_empty(), "vectors/ holds no file");
    let mut failures = Vec::new();
    for file in files {
        let rule = file.file_stem().unwrap().to_str().unwrap().to_owned();
        let yaml = std::fs::read_to_string(&file).unwrap();
        let (ran, failed) = vectors::run(
            &yaml,
            &PREFIXES,
            &cascade_adapter_fhir_r4::rule,
            adapter.codes(),
        )
        .unwrap_or_else(|error| panic!("{rule}: {error}"));
        assert!(ran > 0, "{rule} has no vector");
        failures.extend(
            failed
                .into_iter()
                .map(|failure| format!("{rule}: {failure}")),
        );
    }
    assert!(failures.is_empty(), "{}", failures.join("\n\n"));
}
