//! BFF-owned attention metadata. No timestamps, local storage or guessed
//! completion state. Manual updates compare the author's observed revision.
use super::*;
use rune::rune_json::{self, Value};
use std::cell::Cell;

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Entry {
    generation: String,
    revision: u64,
    pub(crate) unread: bool,
}

impl Entry {
    fn from_value(v: &Value) -> Option<Self> {
        let generation = v.get("generation")?.as_str()?.to_owned();
        if generation.is_empty() || generation.len() > 64 {
            return None;
        }
        let revision = v.get("revision")?.as_f64()?;
        if !revision.is_finite()
            || revision.fract() != 0.
            || !(0. ..=9_007_199_254_740_991.).contains(&revision)
        {
            return None;
        }
        Some(Self {
            generation,
            revision: revision as u64,
            unread: v.get("unread")?.as_bool()?,
        })
    }

    fn body(&self) -> Option<String> {
        let generation = rune_json::to_string(&Value::String(self.generation.clone())).ok()?;
        let action = if self.unread { "read" } else { "unread" };
        Some(format!(
            r#"{{"action":"{action}","generation":{generation},"revision":{}}}"#,
            self.revision
        ))
    }
}

fn parse(body: &str) -> Option<HashMap<String, Entry>> {
    let value = rune_json::parse_owned(body).ok()?;
    let mut rows = HashMap::new();
    for row in value.get("sessions")?.as_array()? {
        let id = row.get("sessionID")?.as_str()?;
        if id.is_empty()
            || rows
                .insert(id.to_owned(), Entry::from_value(row)?)
                .is_some()
        {
            return None;
        }
    }
    Some(rows)
}

#[derive(Default)]
pub(crate) struct Attention {
    rows: HashMap<String, Entry>,
    pub(crate) available: bool,
    pub(crate) unread_only: bool,
    pub(crate) pending: bool,
    pub(crate) error: bool,
    reads: Cell<u64>,
}

impl Attention {
    pub(crate) fn entry(&self, id: &str) -> Option<&Entry> {
        self.rows.get(id)
    }
    pub(crate) fn unread(&self, id: &str) -> bool {
        self.entry(id).is_some_and(|e| e.unread)
    }
    pub(super) fn destination(&mut self) {
        self.reads.set(self.reads.get() + 1);
        self.pending = false;
        self.error = false;
    }

    fn start_read(&self) -> u64 {
        let epoch = self.reads.get() + 1;
        self.reads.set(epoch);
        epoch
    }
    fn finish_read(&mut self, epoch: u64, rows: Option<HashMap<String, Entry>>) -> bool {
        if self.reads.get() != epoch {
            return false;
        }
        self.available = rows.is_some();
        self.rows = rows.unwrap_or_default();
        if !self.available {
            self.unread_only = false;
        }
        true
    }
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn spawn(state: &AppState) {
    use crate::bridge;
    if !crate::palette::protected(&state.route) {
        return;
    }
    let Some(handle) = state.handle.clone() else {
        return;
    };
    let generation = state.history.generation;
    let epoch = state.history.attention.start_read();
    wasm_bindgen_futures::spawn_local(async move {
        let rows = bridge::fetch(&bridge::FetchRequest {
            method: "GET".into(),
            url: "/api/session-attention".into(),
            body: None,
        })
        .await
        .ok()
        .filter(|r| (200..300).contains(&r.status))
        .and_then(|r| parse(&r.body));
        handle.update_if(move |s, tx| {
            if s.history.generation != generation {
                return false;
            }
            let changed = s.history.attention.finish_read(epoch, rows);
            if changed {
                tx.invalidate_memos_by_prefix("");
            }
            changed
        });
    });
}

pub(super) fn mutate(state: &mut AppState, id: &str) {
    if !state.history.may_mutate(id) || state.history.attention.pending {
        return;
    }
    let Some(entry) = state.history.attention.entry(id) else {
        return;
    };
    let Some(body) = entry.body() else {
        return;
    };
    #[cfg(target_arch = "wasm32")]
    {
        use crate::bridge;
        let Some(handle) = state.handle.clone() else {
            return;
        };
        let generation = state.history.generation;
        state.history.attention.pending = true;
        state.history.attention.error = false;
        state.history.attention.start_read(); // invalidate reads initiated before this mutation
        let url = format!("/api/sessions/{}/attention", crate::chat_screen::encode(id));
        wasm_bindgen_futures::spawn_local(async move {
            let success = bridge::fetch(&bridge::FetchRequest {
                method: "PATCH".into(),
                url,
                body: Some(body),
            })
            .await
            .ok()
            .is_some_and(|r| (200..300).contains(&r.status));
            handle.update_if(move |s, tx| {
                if s.history.generation != generation {
                    return false;
                }
                s.history.attention.pending = false;
                s.history.attention.error = !success;
                // The response can race a newer completion. Never install it
                // directly; refetch authoritative owner state, including 409.
                spawn(s);
                tx.invalidate_memos_by_prefix("");
                true
            });
        });
    }
    #[cfg(not(target_arch = "wasm32"))]
    let _ = body;
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_observed_state_is_writable_and_bad_rows_fail_closed() {
        let data =
            r#"{"sessions":[{"sessionID":"s","generation":"g-1","revision":2,"unread":true}]}"#;
        let rows = parse(data).unwrap();
        assert_eq!(
            rows["s"].body().as_deref(),
            Some(r#"{"action":"read","generation":"g-1","revision":2}"#)
        );
        assert!(
            parse(
                r#"{"sessions":[{"sessionID":"s","generation":"g","revision":1.5,"unread":false}]}"#
            )
            .is_none()
        );
        assert!(
            parse(r#"{"sessions":[{"sessionID":"s","generation":"g","revision":1}]}"#).is_none()
        );
    }
    #[test]
    fn stale_read_and_identity_boundary_cannot_replace_newer_state() {
        let mut attention = Attention::default();
        let old = attention.start_read();
        let latest = attention.start_read();
        assert!(!attention.finish_read(old, Some(HashMap::new())));
        assert!(attention.finish_read(latest, Some(parse(r#"{"sessions":[{"sessionID":"s","generation":"g","revision":0,"unread":true}]}"#).unwrap())));
        assert!(attention.unread("s"));
        attention.destination();
        assert!(!attention.finish_read(latest, None));
        let current = attention.start_read();
        assert!(attention.finish_read(current, None));
        assert!(!attention.unread("s") && !attention.available);
    }
}
