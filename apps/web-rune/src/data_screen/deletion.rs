//! Keep one instance above the route. Leaving detaches the result, not the
//! in-flight lock. Only an explicit button action may call `begin`.
use crate::bridge::{FetchRequest, FetchResponse};
use crate::i18n::{self, Arg, key};
use rune::rune_json::{self, Value};
use std::sync::Arc;

pub const TOKEN: &str = "DELETE";

#[derive(Default, Debug, PartialEq, Eq)]
pub enum Phase {
    #[default]
    Idle,
    Pending,
    Success,
    Partial {
        failed: Vec<&'static str>,
        skipped: Vec<&'static str>,
    },
    Error {
        retry_after: Option<u64>,
    },
}

pub struct Ticket(Arc<()>);

#[derive(Default)]
pub struct Deletion {
    phase: Phase,
    active: Option<Arc<()>>,
    detached: bool,
}

impl Deletion {
    pub fn phase(&self) -> &Phase {
        &self.phase
    }

    pub fn pending(&self) -> bool {
        self.active.is_some()
    }

    pub fn can_reload(&self) -> bool {
        self.phase == Phase::Success
    }

    pub fn can_submit(&self, typed: &str) -> bool {
        !self.pending() && typed == TOKEN
    }

    pub fn begin(&mut self, typed: &str) -> Option<(Ticket, FetchRequest)> {
        if !self.can_submit(typed) {
            return None;
        }
        let id = Arc::new(());
        self.active = Some(id.clone());
        self.detached = false;
        self.phase = Phase::Pending;
        Some((
            Ticket(id),
            FetchRequest {
                method: "POST".into(),
                url: "/api/data/delete".into(),
                body: Some(r#"{"confirm":"DELETE"}"#.into()),
            },
        ))
    }

    /// Also discard the view-owned text edit when leaving.
    pub fn leave(&mut self) {
        self.detached = true;
        if !self.pending() {
            self.phase = Phase::Idle;
        }
    }

    pub fn finish(&mut self, ticket: Ticket, result: Result<FetchResponse, String>) {
        if !self
            .active
            .as_ref()
            .is_some_and(|id| Arc::ptr_eq(id, &ticket.0))
        {
            return;
        }
        self.active = None;
        self.phase = if self.detached {
            Phase::Idle
        } else {
            result
                .ok()
                .as_ref()
                .and_then(decode)
                .unwrap_or(Phase::Error { retry_after: None })
        };
    }

    pub fn message(&self) -> String {
        match &self.phase {
            Phase::Idle => String::new(),
            Phase::Pending => i18n::text(key("settings.dataDeletePending")).into(),
            Phase::Success => i18n::text(key("settings.dataDeleteSuccess")).into(),
            Phase::Error {
                retry_after: Some(seconds),
            } if (1..=i64::MAX as u64).contains(seconds) => i18n::format(
                key("api.tooManySeconds"),
                &[("seconds", Arg::Int(*seconds as i64))],
            ),
            Phase::Error { .. } => i18n::text(key("settings.dataDeleteFailed")).into(),
            Phase::Partial { failed, skipped } => {
                // React parity (`useDataDeletion`): a partial failure names
                // only the failed areas; the skipped copy is used only when
                // nothing failed.
                let (template, areas) = if failed.is_empty() {
                    (key("settings.dataDeleteSkipped"), skipped)
                } else {
                    (key("settings.dataDeletePartial"), failed)
                };
                let names = areas
                    .iter()
                    .map(|name| i18n::text(key(name)))
                    .collect::<Vec<_>>()
                    .join(", ");
                i18n::format(template, &[("areas", Arg::Text(&names))])
            }
        }
    }
}

fn area_key(code: &str) -> &'static str {
    match code {
        "sessions" => "settings.dataDeleteArea.sessions",
        "schedules" => "settings.dataDeleteArea.schedules",
        "companions" => "settings.dataDeleteArea.companions",
        // React parity: `AREA_LABELS` deliberately has no `pets` entry yet
        // (its label lands with the pets UI slice), so pets falls through
        // to the unknown-area fallback like every unlabelled code.
        "chatFiles" => "settings.dataDeleteArea.chatFiles",
        "artifacts" => "settings.dataDeleteArea.artifacts",
        "memory" => "settings.dataDeleteArea.memory",
        "push" => "settings.dataDeleteArea.push",
        _ => "settings.dataDeleteUnknownArea",
    }
}

fn codes<'a>(value: &'a Value, field: &str) -> Option<Vec<&'a str>> {
    value
        .get(field)?
        .as_array()?
        .iter()
        .map(Value::as_str)
        .collect()
}

fn object(value: &Value, fields: &[&str]) -> bool {
    matches!(value, Value::Object(entries) if entries.len() == fields.len()
        && fields.iter().all(|field| value.get(field).is_some()))
}

fn decode(response: &FetchResponse) -> Option<Phase> {
    match response.status {
        429 => {
            return Some(Phase::Error {
                retry_after: response.retry_after,
            });
        }
        200 | 207 => {}
        _ => return None,
    }
    let value = rune_json::parse_owned(&response.body).ok()?;
    let deleted = value.get("deleted")?;
    let failed = codes(&value, "failed")?;
    let skipped = codes(&value, "skipped")?;
    let mut seen = std::collections::HashSet::new();
    for &code in failed.iter().chain(&skipped) {
        if code.trim().is_empty() || !seen.insert(code) {
            return None;
        }
    }
    let success = seen.is_empty();
    let partial = !failed.is_empty();
    if !object(&value, &["ok", "partial", "deleted", "failed", "skipped"])
        || !object(
            deleted,
            &[
                "sessions",
                "schedules",
                "companions",
                "pets",
                "chatFiles",
                "artifacts",
                "memory",
                "push",
            ],
        )
        || value.get("ok")?.as_bool()? != success
        || value.get("partial")?.as_bool()? != partial
        || (response.status == 207) != partial
        || deleted.get("memory")?.as_bool()? == seen.contains("memory")
    {
        return None;
    }
    for field in [
        "sessions",
        "schedules",
        "companions",
        "pets",
        "chatFiles",
        "artifacts",
        "push",
    ] {
        let count = deleted.get(field)?.as_i64()?;
        if !(0..=9_007_199_254_740_991).contains(&count) || (skipped.contains(&field) && count != 0)
        {
            return None;
        }
    }
    Some(if success {
        Phase::Success
    } else {
        Phase::Partial {
            failed: failed.into_iter().map(area_key).collect(),
            skipped: skipped.into_iter().map(area_key).collect(),
        }
    })
}

#[cfg(test)]
#[path = "deletion_tests.rs"]
mod tests;
