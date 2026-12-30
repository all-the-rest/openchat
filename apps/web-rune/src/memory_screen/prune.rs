use super::*;
use crate::islands::memory_prune_copy as copy;
pub(super) const KEY: &str = "openchat.memory.prunePreviewAt";
pub(super) const STATUS: &str = "memory-prune-status";
pub(super) const PREVIEW: &str = "memory-prune-preview";
pub(super) const CONFIRM: &str = "memory-prune-apply-confirm";
const APPLY: &str = "memory-prune-apply";
pub(super) fn due(saved: Option<&str>, now: f64) -> bool {
    saved
        .and_then(|s| s.parse::<f64>().ok())
        .is_none_or(|n| !n.is_finite() || now - n >= 604_800_000.)
}
struct Candidate {
    id: String,
    topic: String,
    reason: Option<String>,
}
struct Preview {
    rows: Vec<Candidate>,
    total: usize,
    truncated: bool,
}
fn parse(body: &str) -> Option<Preview> {
    let root = rune_json::parse_owned(body).ok()?;
    let mut seen = std::collections::HashSet::new();
    let rows = root
        .get("candidates")?
        .as_array()?
        .iter()
        .map(|v| {
            let id = string(v, "id");
            if !valid(&id) || !seen.insert(id.clone()) {
                return None;
            }
            Some(Candidate {
                id,
                topic: string(v, "topic"),
                reason: v.get("reason").and_then(Value::as_str).map(String::from),
            })
        })
        .collect::<Option<Vec<_>>>()?;
    let total = if root.get("candidatesTotal").is_some() {
        number(&root, "candidatesTotal")?
    } else {
        rows.len()
    };
    let truncated = root
        .get("truncated")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    if total < rows.len() || truncated != (total > rows.len()) {
        return None;
    }
    Some(Preview {
        rows,
        total,
        truncated,
    })
}
fn reason(raw: Option<&str>) -> String {
    let key = match raw {
        None => "unknown",
        Some("already deleted") => "alreadyDeleted",
        Some("over-budget") => "overBudget",
        Some(v @ ("expired" | "superseded" | "aged")) => v,
        Some(v) => return bounded(v, 48),
    };
    t(&format!("memory.prune.reason.{key}")).into()
}
fn count(key: &str, n: usize) -> String {
    fmt(key, &[("count", Arg::Int(n as i64))])
}
#[derive(Default)]
pub(super) struct Prune {
    pub ticket: u64,
    pub due: bool,
    pub loading: bool,
    pub busy: bool,
    preview: Option<Preview>,
    failed: bool,
    confirming: bool,
    apply_failed: bool,
    removed: Option<usize>,
    message: String,
}
impl Prune {
    pub fn invalidate(&mut self) {
        if !self.busy {
            *self = Self {
                ticket: self.ticket + 1,
                due: self.due,
                ..Default::default()
            }
        }
    }
    fn start(&mut self) -> Option<Job> {
        if self.loading || self.busy {
            return None;
        }
        self.invalidate();
        self.loading = true;
        Some(Job::Preview(self.ticket))
    }
    pub fn previewed(&mut self, body: Option<&str>) {
        self.loading = false;
        self.preview = body.and_then(parse);
        self.failed = self.preview.is_none();
        self.message = if let Some(p) = &self.preview {
            self.due = false;
            let _ = bridge::storage_set(KEY, &browser::now().to_string());
            if p.total == 0 {
                t("memory.prune.empty").into()
            } else {
                count("memory.prune.announced", p.total)
            }
        } else {
            t("memory.prune.failed").into()
        };
    }
    fn confirm(&mut self) -> bool {
        if self.busy || self.loading || self.preview.as_ref().is_none_or(|p| p.rows.is_empty()) {
            return false;
        }
        self.confirming = true;
        true
    }
    fn apply(&mut self) -> Option<Job> {
        if !self.confirming || self.busy || self.loading || self.preview.as_ref()?.rows.is_empty() {
            return None;
        }
        self.busy = true;
        self.apply_failed = false;
        self.message.clear();
        self.ticket += 1;
        Some(Job::Apply(self.ticket))
    }
    pub fn applied(&mut self, body: Option<&str>) -> bool {
        self.busy = false;
        self.removed = body
            .and_then(|s| rune_json::parse_owned(s).ok())
            .and_then(|v| {
                if v.get("ok")?.as_bool() != Some(true) {
                    return None;
                }
                let removed = v.get("removed")?.as_array()?;
                removed
                    .iter()
                    .all(|id| id.as_str().is_some_and(valid))
                    .then_some(removed.len())
            });
        if let Some(n) = self.removed {
            self.preview = None;
            self.confirming = false;
            self.message = count("memory.prune.applied", n);
            true
        } else {
            self.apply_failed = true;
            self.message = t("memory.prune.applyFailed").into();
            false
        }
    }
}
fn run(s: &mut AppState, tx: &mut Tx, apply: bool) {
    let m = &mut s.memory;
    if !m.ready {
        return;
    }
    let job = if apply {
        m.prune.apply()
    } else {
        m.prune.start()
    };
    if let Some(job) = job {
        tx.focus(STATUS, false);
        browser::send(s, job)
    }
}
pub(super) fn view(m: &State, k: &Tokens) -> El {
    let p = &m.prune;
    let title = t("memory.prune.heading");
    let mut section = col()
        .test_id("memory-prune")
        .gap(8.)
        .padding(12.)
        .border(1., k.border_subtle())
        .radius(k.radius_sm())
        .child(
            line(k, title)
                .role("heading")
                .level(2)
                .font(copy::HEADING_FONT)
                .color(copy::copy_ink(k)),
        )
        .child(
            line(k, t("memory.prune.note"))
                .font(copy::NOTE_FONT)
                .color(copy::note_ink(k)),
        );
    if p.due {
        section = section.child(
            line(k, t("memory.prune.reminder"))
                .font(copy::REMINDER_FONT)
                .color(copy::copy_ink(k))
                .test_id("memory-prune-reminder"),
        )
    }
    section = section
        .child(
            text(p.message.clone())
                .key(STATUS)
                .test_id(STATUS)
                .role("status")
                .live_region(LiveRegion::Polite)
                .focusable(true)
                .tab_index(-1)
                .absolute(0., 0.)
                .size(2., 2.)
                .color(k.bg_app()),
        )
        .child(
            button(k, PREVIEW, t("memory.prune.preview"), |s, tx| {
                run(s, tx, false)
            })
            .disabled(p.loading || p.busy),
        );
    if p.failed {
        return section.child(line(k, &p.message).color(k.danger()));
    }
    if p.removed.is_some() {
        return section.child(line(k, &p.message).test_id("memory-prune-result"));
    }
    let Some(data) = &p.preview else {
        return section;
    };
    if data.rows.is_empty() {
        return section.child(line(k, t("memory.prune.empty")));
    }
    if p.confirming {
        let mut panel = col()
            .test_id("memory-prune-apply-panel")
            .gap(6.)
            .child(line(k, count("memory.prune.applyWarning", data.total)))
            .child(
                button(k, CONFIRM, t("memory.prune.applyConfirm"), |s, tx| {
                    run(s, tx, true)
                })
                .disabled(p.busy)
                .border(1., k.danger()),
            )
            .child(
                button(
                    k,
                    "memory-prune-apply-cancel",
                    t("memory.prune.applyCancel"),
                    |s, tx| {
                        let p = &mut s.memory.prune;
                        if !p.busy {
                            p.confirming = false;
                            p.apply_failed = false;
                            focus(tx, APPLY)
                        }
                    },
                )
                .disabled(p.busy),
            );
        if p.apply_failed {
            panel = panel.child(line(k, &p.message).color(k.danger()))
        }
        section = section.child(panel);
    } else {
        section = section.child(button(k, APPLY, t("memory.prune.apply"), |s, tx| {
            if s.memory.prune.confirm() {
                focus(tx, CONFIRM)
            }
        }))
    }
    if data.truncated {
        section = section.child(
            line(
                k,
                showing("memory.prune.showing", data.rows.len(), data.total),
            )
            .test_id("memory-prune-showing"),
        )
    }
    let mut region = col()
        .role("region")
        .label(title)
        .focusable(true)
        .tab_index(0)
        .gap(6.);
    for c in &data.rows {
        region = region.child(col().test_id("memory-prune-candidate").child(line(
            k,
            format!(
                "{}: {} · {}: {} · {}: {}",
                t("memory.col.id"),
                c.id,
                t("memory.col.topic"),
                c.topic,
                t("memory.audit.reason"),
                reason(c.reason.as_deref())
            ),
        )))
    }
    section.child(region)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn preview_required_and_confirmed() {
        let mut p = Prune::default();
        assert!(p.apply().is_none());
        let preview = p.start().unwrap().request();
        assert_eq!(preview.url, "/api/memory/prune-preview");
        assert_eq!(preview.method, "POST");
        assert_eq!(preview.body.unwrap(), r#"{"superseded":true}"#);
        assert!(p.start().is_none());
        p.previewed(Some(
            r#"{"candidates":[{"id":"a"}],"candidatesTotal":5,"truncated":true}"#,
        ));
        assert_eq!(p.preview.as_ref().unwrap().total, 5);
        assert!(p.apply().is_none());
        assert!(p.confirm());
        let req = p.apply().unwrap().request();
        assert_eq!(req.url, "/api/memory/prune");
        assert_eq!(req.method, "POST");
        assert_eq!(req.body.unwrap(), r#"{"confirm":true,"superseded":true}"#);
        assert!(p.apply().is_none());
        assert!(p.start().is_none());
        assert!(!p.applied(Some(r#"{"ok":false}"#)));
        assert!(p.apply().is_some());
        assert!(p.applied(Some(r#"{"ok":true,"removed":["a","b"]}"#)));
        assert_eq!(p.removed, Some(2));
        assert!(p.apply().is_none());
    }
    #[test]
    fn malformed_or_empty_never_arms() {
        for raw in [
            "{}",
            r#"{"candidates":[]}"#,
            r#"{"candidates":[{"id":"a"}],"candidatesTotal":0}"#,
        ] {
            let mut p = Prune::default();
            p.previewed(Some(raw));
            assert!(!p.confirm())
        }
        assert!(due(None, 0.));
        assert!(due(Some("NaN"), 0.));
        assert!(!due(Some("1"), 604_800_000.));
        assert!(due(Some("1"), 604_800_001.));
    }
}
