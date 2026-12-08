use cascade_adapter_fhir_r4::FhirR4;
use cascade_convert::{convert_asking, Asked, Supplied};
use std::path::Path;
use std::process::ExitCode;
use std::time::Instant;

/// The document becomes a tree of many small pieces; this allocator makes and frees them in
/// about half the time of the system's.
#[global_allocator]
static ALLOCATOR: mimalloc::MiMalloc = mimalloc::MiMalloc;

const USAGE: &str =
    "usage: cascade-fhir-r4 <adapter folder> <document> [--facts <file.ttl>] [--out <file.nt>] [--findings <file.tsv>] [--not-carried <file.tsv>] [--source-schema]";

fn run(arguments: &[String]) -> Result<(), String> {
    let [folder, document, options @ ..] = arguments else {
        return Err(USAGE.to_owned());
    };
    let option = |name: &str| {
        options
            .iter()
            .position(|given| given == name)
            .and_then(|at| options.get(at + 1))
    };
    let started = Instant::now();
    let adapter = FhirR4::load(Path::new(folder))?;
    let loaded = started.elapsed();
    let clock = Instant::now();
    let bytes = std::fs::read(document).map_err(|error| format!("{document}: {error}"))?;
    let read = clock.elapsed();
    let facts = option("--facts")
        .map(|file| std::fs::read_to_string(file).map_err(|error| format!("{file}: {error}")))
        .transpose()?;
    let supplied = facts.as_deref().map(|turtle| Supplied {
        iri: "urn:cascade:facts",
        turtle,
    });
    let asked = Asked {
        not_carried: option("--not-carried").is_some(),
        source_schema: options.iter().any(|given| given == "--source-schema"),
    };
    let converted = convert_asking(&bytes, &adapter, supplied, asked)?;

    let clock = Instant::now();
    let mut rows: Vec<String> = converted
        .findings
        .iter()
        .map(|finding| {
            let value = finding
                .value
                .as_ref()
                .map(ToString::to_string)
                .unwrap_or_default();
            format!(
                "<{}>\t{:?}\t{:?}\t{value}\n",
                finding.gap, finding.record, finding.at
            )
        })
        .collect();
    rows.sort_unstable();
    rows.dedup();
    let serialised = clock.elapsed();
    let clock = Instant::now();
    if let Some(out) = option("--out") {
        std::fs::write(out, &converted.graph).map_err(|error| format!("{out}: {error}"))?;
    }
    if let Some(out) = option("--findings") {
        std::fs::write(
            out,
            format!("?body\t?record\t?at\t?value\n{}", rows.concat()),
        )
        .map_err(|error| format!("{out}: {error}"))?;
    }
    if let Some(out) = option("--not-carried") {
        let rows: String = converted
            .not_carried
            .iter()
            .map(|row| format!("{}\t{}\t{}\n", row.place, row.count, row.first))
            .collect();
        std::fs::write(out, format!("?place\t?count\t?first\n{rows}"))
            .map_err(|error| format!("{out}: {error}"))?;
    }
    let written = clock.elapsed();

    eprintln!("{:>9.3} s  load the adapter's tables", loaded.as_secs_f64());
    eprintln!("{:>9.3} s  read the file", read.as_secs_f64());
    for (name, took) in &converted.timings {
        eprintln!("{:>9.3} s  {name}", took.as_secs_f64());
    }
    eprintln!("{:>9.3} s  sort the findings", serialised.as_secs_f64());
    eprintln!("{:>9.3} s  write the files", written.as_secs_f64());
    eprintln!("{:>9.3} s  in all", started.elapsed().as_secs_f64());
    eprintln!(
        "{} records, {} triples, {} findings",
        converted.records,
        converted.triples,
        rows.len()
    );
    for (what, times) in &converted.not_built {
        eprintln!("not built: {what}, {times} time(s)");
    }
    Ok(())
}

fn main() -> ExitCode {
    let arguments: Vec<String> = std::env::args().skip(1).collect();
    match run(&arguments) {
        Ok(()) => ExitCode::SUCCESS,
        Err(error) => {
            eprintln!("cascade-fhir-r4: {error}");
            ExitCode::from(2)
        }
    }
}
