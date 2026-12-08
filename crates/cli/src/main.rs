//! Converts one FHIR R4 document from the command line.

use cascade_adapter_fhir_r4::FhirR4;
use std::process::ExitCode;

/// The document becomes a tree of many small pieces; this allocator makes and frees them in
/// about half the time of the system's.
#[global_allocator]
static ALLOCATOR: mimalloc::MiMalloc = mimalloc::MiMalloc;

fn main() -> ExitCode {
    cascade_convert::cli::main::<FhirR4>()
}
