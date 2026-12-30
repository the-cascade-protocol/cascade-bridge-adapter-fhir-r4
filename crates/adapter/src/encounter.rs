//! What only a visit says: its status and its times, planned or done, and its class.

use crate::allergy::says_absence;
use crate::fields::{is_element, words, write_date};
use crate::text;
use crate::values::{write_coding, CodingTo, DATA_ABSENT_REASON, DATA_ABSENT_REASON_EXTENSION};
use cascade_convert::rules::{as_text, items, member};
use cascade_convert::term;
use cascade_convert::{literal, write, Ctx, Make, Out, Params, Reads, Rule, Subject};
use serde_json::Value;

const STATUSES: [&str; 9] = [
    "planned",
    "arrived",
    "triaged",
    "in-progress",
    "onleave",
    "finished",
    "cancelled",
    "entered-in-error",
    "unknown",
];

const STATUS_NOT_CARRIED: &str = fhirr4!("encounterStatusNotCarried");
const PLANNED_END: &str = fhirr4!("plannedVisitEndNotCarried");
const CLASS_NOT_CARRIED: &str = fhirr4!("encounterClassNotCarried");
const CODING_NOT_CARRIED: &str = fhirr4!("codingNotCarried");
const ABSENT_REASON_NOT_CARRIED: &str = fhirr4!("absentReasonNotCarried");
const ELEMENT_NOT_READ: &str = fhirr4!("elementNotRead");
const XSD_BOOLEAN: &str = "http://www.w3.org/2001/XMLSchema#boolean";

pub(crate) fn named(name: &str) -> Option<Make> {
    Some(match name {
        "visit-times" => VisitTimes::make,
        "visit-class" => VisitClass::make,
        _ => return None,
    })
}

/// The data-absent-reasons on an element, each that `property` of the version can state written,
/// the rest refused. Whether any was written.
fn write_reasons<'t>(
    element: &Value,
    at: &str,
    property: &'t str,
    stated: bool,
    ctx: &Ctx,
    out: &mut Out<'_, 't>,
) -> bool {
    let is_reason =
        |extension: &Value| text(extension, "url") == Some(DATA_ABSENT_REASON_EXTENSION);
    let extensions = items(member(element, "extension"));
    let mut written = false;
    for (place, extension) in extensions.iter().enumerate() {
        let Some(code) = member(extension, "valueCode").filter(|_| is_reason(extension)) else {
            continue;
        };
        let reason = as_text(code)
            .and_then(|code| ctx.codes.code_iri(DATA_ABSENT_REASON, &code))
            .filter(|reason| !stated && !written && ctx.codes.is_absent_reason(reason));
        match reason {
            Some(reason) => {
                write::absent_reason(property, &reason, out);
                written = true;
            }
            None => {
                let at = format!("{at}/extension/{place}/valueCode");
                out.refuse(ABSENT_REASON_NOT_CARRIED, &at, literal(code));
            }
        }
    }
    if !extensions.is_empty() && extensions.iter().all(is_reason) {
        out.carried(&format!("{at}/extension"));
    }
    written
}

/// **visit-times.** A visit's status, one of R4's EncounterStatus codes, and its period. A
/// `planned` visit has not taken place: it states `cascade:planned`, its period's start as
/// `cascade:plannedTime`, and no period; its end is refused. Any other states the start and the
/// end of its period.
struct VisitTimes;

impl VisitTimes {
    fn make(_: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(VisitTimes))
    }
}

impl Rule for VisitTimes {
    fn reads(&self) -> Reads<'_> {
        Reads::Members(&["status", "period/start", "period/end"])
    }

    fn apply<'t>(&'t self, visit: &Value, pointer: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        let status = member(visit, "status");
        let known = status
            .and_then(words)
            .filter(|status| STATUSES.contains(status));
        match (status, known) {
            (_, Some(known)) => out.write(cascade!("workflowStatus"), term::text(known)),
            (Some(status), None) => {
                let at = format!("{pointer}/status");
                out.refuse(STATUS_NOT_CARRIED, &at, literal(status));
            }
            (None, None) => {}
        }
        let planned = known == Some("planned");
        if planned {
            let said = term::typed("true", XSD_BOOLEAN);
            out.write(cascade!("planned"), said);
        }
        let Some(period) = member(visit, "period") else {
            return;
        };
        let at = format!("{pointer}/period");
        if !is_element(period, &at, ELEMENT_NOT_READ, out) {
            return;
        }
        let start = member(period, "start");
        let end = member(period, "end");
        if planned {
            if let Some(start) = start {
                let at = format!("{at}/start");
                write_date(cascade!("plannedTime"), start, &at, out);
            }
            if let Some(element) = member(period, "_start") {
                let property = cascade!("plannedTime");
                let at = format!("{at}/_start");
                write_reasons(element, &at, property, start.is_some(), ctx, out);
            }
            for (name, held) in [("end", end), ("_end", member(period, "_end"))] {
                if let Some(held) = held {
                    out.refuse(PLANNED_END, &format!("{at}/{name}"), literal(held));
                }
            }
            return;
        }
        for (side, stated, property) in [
            ("start", start, cascade!("encounterPeriodStart")),
            ("end", end, cascade!("encounterPeriodEnd")),
        ] {
            if let Some(when) = stated {
                write_date(property, when, &format!("{at}/{side}"), out);
            }
            if let Some(element) = member(period, &format!("_{side}")) {
                let at = format!("{at}/_{side}");
                write_reasons(element, &at, property, stated.is_some(), ctx, out);
            }
        }
    }
}

/// **visit-class.** A visit's class, one Coding, as `cascade:encounterClassCode`, a literal typed
/// by its system. One that says why it is absent is a value absent for a reason; one that gives
/// neither is refused.
struct VisitClass {
    predicate: String,
}

impl VisitClass {
    fn make(row: &mut Params) -> Result<Box<dyn Rule>, String> {
        Ok(Box::new(VisitClass {
            predicate: row.predicate()?,
        }))
    }
}

impl Rule for VisitClass {
    fn reads(&self) -> Reads<'_> {
        Reads::Members(&["system", "code"])
    }

    fn apply<'t>(&'t self, class: &Value, pointer: &str, ctx: &Ctx, out: &mut Out<'_, 't>) {
        if !is_element(class, pointer, CLASS_NOT_CARRIED, out) {
            return;
        }
        if says_absence(class, ctx) {
            let reason = text(class, "system")
                .and_then(|system| ctx.codes.read(system))
                .zip(member(class, "code").and_then(as_text))
                .and_then(|(system, code)| ctx.codes.code_iri(&system, &code))
                .filter(|reason| ctx.codes.is_absent_reason(reason));
            match reason {
                Some(reason) => write::absent_reason(&self.predicate, &reason, out),
                None => {
                    let held = member(class, "code").and_then(literal);
                    out.refuse(ABSENT_REASON_NOT_CARRIED, pointer, held);
                }
            }
            return;
        }
        if member(class, "system").is_none() && member(class, "code").is_none() {
            let explained = write_reasons(class, pointer, &self.predicate, false, ctx, out);
            if !explained {
                let held = member(class, "display").and_then(literal);
                out.refuse(CLASS_NOT_CARRIED, pointer, held);
            }
            return;
        }
        let to = CodingTo {
            iri: &self.predicate,
            other: &self.predicate,
            only: Some(""),
            gap: CODING_NOT_CARRIED,
            absent: None,
        };
        write_coding(class, pointer, &to, &|| Subject::Version, ctx, out);
    }
}
