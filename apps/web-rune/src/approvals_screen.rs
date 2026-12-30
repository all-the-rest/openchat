//! One account-scoped aggregation for the history navigation and queue.
use crate::{
    app::AppState,
    app_router::Route,
    bridge::FetchRequest,
    i18n::{self, Arg},
};
use rune::rune_json::{self, Value};
use std::collections::HashMap;
mod view;
pub(crate) use view::{nav, status, view};
#[cfg(target_arch = "wasm32")]
mod browser;
#[cfg(target_arch = "wasm32")]
pub(crate) use browser::mount;
#[cfg(test)]
mod tests;

fn t(key: &str) -> &'static str {
    i18n::text(i18n::key(key))
}
fn fmt(key: &str, args: &[(&str, Arg)]) -> String {
    i18n::format(i18n::key(key), args)
}
fn count(key: &str, n: usize) -> String {
    fmt(key, &[("count", Arg::Int(n as i64))])
}

#[derive(Clone, Debug, Eq, PartialEq, Hash)]
struct Id {
    session: String,
    id: String,
    handoff: bool,
}
impl Id {
    fn key(&self, part: &str) -> String {
        format!(
            "{part}-{}-{}-{}-{}",
            self.handoff,
            self.session.len(),
            self.session,
            self.id
        )
    }
    fn request(&self, choice: Choice) -> FetchRequest {
        use crate::chat_screen::encode;
        let (method, path, body) = match choice {
            Choice::Handled => ("PATCH", "handoffs", r#"{"status":"handled"}"#),
            Choice::Once => ("POST", "permissions", r#"{"decision":"once"}"#),
            Choice::Always => ("POST", "permissions", r#"{"decision":"always"}"#),
            Choice::Deny => ("POST", "permissions", r#"{"decision":"deny"}"#),
        };
        FetchRequest {
            method: method.into(),
            url: format!(
                "/api/sessions/{}/{path}/{}",
                encode(&self.session),
                encode(&self.id)
            ),
            body: Some(body.into()),
        }
    }
}
struct Row {
    id: Id,
    title: String,
    tool: String,
    action: String,
    resources: Vec<String>,
    created: Option<f64>,
    expires: Option<f64>,
}
impl Row {
    fn session(&self) -> &str {
        if self.title.is_empty() {
            t("session.untitled")
        } else {
            &self.title
        }
    }
    fn context(&self, key: &str) -> String {
        fmt(
            key,
            &[
                ("tool", Arg::Text(&self.tool)),
                ("session", Arg::Text(self.session())),
            ],
        )
    }
    fn rule(&self) -> Option<String> {
        if self.tool == "code" {
            return Some(t("approvals.standingRuleCode").into());
        }
        let first = self.resources.first()?;
        Some(if first.is_empty() || first.chars().count() > 256 {
            t("approvals.standingRuleResource").into()
        } else {
            fmt(
                "approvals.standingRuleExact",
                &[
                    ("tool", Arg::Text(&self.tool)),
                    ("resource", Arg::Text(first)),
                ],
            )
        })
    }
    fn age(&self, now: f64, relative: impl Fn(f64) -> String) -> String {
        let mut parts = vec![];
        if let Some(at) = self.created {
            parts.push(fmt(
                "approvals.requestAge",
                &[("age", Arg::Text(&relative(at - now)))],
            ));
        }
        if let Some(at) = self.expires {
            parts.push(if at <= now {
                t("approvals.requestExpired").into()
            } else {
                fmt(
                    "approvals.requestExpires",
                    &[("left", Arg::Text(&relative(at - now)))],
                )
            });
        }
        parts.join(" · ")
    }
}
struct Queue {
    requests: Vec<Row>,
    handoffs: Vec<Row>,
    supported: bool,
    partial: bool,
    truncated: Option<usize>,
}
impl Queue {
    fn badge(&self) -> String {
        count(
            if self.partial {
                "approvals.badgeAtLeast"
            } else {
                "approvals.badge"
            },
            self.requests.len(),
        )
    }
    fn rows(&self) -> impl Iterator<Item = &Row> {
        self.requests
            .iter()
            .chain(self.handoffs.iter().filter(|_| self.supported))
    }
}
fn normalize(body: &str) -> Option<Queue> {
    let root = rune_json::parse_owned(body).ok()?;
    let rows = |values: &[Value], handoff: bool| {
        values
            .iter()
            .filter_map(|v| {
                let string = |k: &str| v.get(k).and_then(Value::as_str).unwrap_or_default();
                let stamp = |k: &str| {
                    v.get(k)
                        .and_then(Value::as_f64)
                        .filter(|x| x.is_finite() && *x > 0.)
                };
                let session = string("sessionID");
                let id = string("id");
                let tool = string("tool");
                if [id, session].iter().any(|s| matches!(*s, "" | "." | ".."))
                    || (!handoff && tool.is_empty())
                {
                    return None;
                }
                let action = if handoff {
                    let detail = match v.get("detail") {
                        None | Some(Value::Null) => String::new(),
                        Some(Value::String(s)) => s.clone(),
                        Some(d) => rune_json::to_string(d).unwrap_or_default(),
                    };
                    let units: Vec<_> = detail.encode_utf16().take(501).collect();
                    if units.len() > 500 {
                        String::from_utf16_lossy(&units[..500]) + "…"
                    } else {
                        detail
                    }
                } else {
                    string("action").into()
                };
                Some(Row {
                    id: Id {
                        session: session.into(),
                        id: id.into(),
                        handoff,
                    },
                    title: string("sessionTitle").into(),
                    tool: tool.into(),
                    action,
                    resources: v
                        .get("resources")
                        .and_then(Value::as_array)
                        .unwrap_or_default()
                        .iter()
                        .filter_map(Value::as_str)
                        .map(String::from)
                        .collect(),
                    created: stamp("createdAt"),
                    expires: stamp("expiresAt"),
                })
            })
            .collect()
    };
    let flag = |k: &str| root.get(k).and_then(Value::as_bool) == Some(true);
    let num = |k: &str| root.get(k).and_then(Value::as_f64).unwrap_or_default();
    Some(Queue {
        requests: rows(root.get("requests")?.as_array()?, false),
        handoffs: rows(
            root.get("handoffs")
                .and_then(Value::as_array)
                .unwrap_or_default(),
            true,
        ),
        supported: flag("handoffsSupported"),
        partial: num("sessionsFailed") > 0.,
        truncated: flag("truncated").then(|| num("sessionsChecked") as usize),
    })
}
#[derive(Clone, Copy, PartialEq, Eq)]
enum Choice {
    Once,
    Always,
    Deny,
    Handled,
}
impl Choice {
    fn selector(self) -> &'static str {
        match self {
            Self::Once => "approval-allow-once",
            Self::Always => "approval-allow-always",
            Self::Deny => "approval-deny",
            Self::Handled => "handoff-mark-handled",
        }
    }
    fn outcome(self) -> &'static str {
        match self {
            Self::Once => "approvals.announcedAllowedOnce",
            Self::Always => "approvals.announcedAllowedAlways",
            Self::Deny => "approvals.announcedDenied",
            Self::Handled => "approvals.announcedHandled",
        }
    }
}
struct Pending {
    id: Id,
    choice: Choice,
    outcome: String,
    page: u64,
    failed: bool,
}
#[derive(Default)]
pub(crate) struct Store {
    data: Option<Queue>,
    failed: bool,
    announcement: String,
    announcements: std::collections::VecDeque<String>,
    frame_pending: bool,
    now: f64,
    epoch: u64,
    page: u64,
    active: bool,
    flight: bool,
    queued: bool,
    busy: HashMap<Id, Choice>,
    errors: HashMap<Id, String>,
    settling: Vec<Pending>,
}
impl Store {
    pub(crate) fn badge(&self) -> String {
        self.data
            .as_ref()
            .filter(|q| !q.requests.is_empty())
            .map(Queue::badge)
            .unwrap_or_default()
    }

    /// Whether a pending request targets `session_id` (React's
    /// `usePendingApprovals` waiting set for the companion entry rows);
    /// `None` while the queue is unloaded or failed — unknown, never
    /// "not waiting".
    pub(crate) fn waiting_for(&self, session_id: &str) -> Option<bool> {
        let queue = self.data.as_ref()?;
        if self.failed {
            return None;
        }
        Some(queue.requests.iter().any(|row| row.id.session == session_id))
    }
    fn reset(&mut self) {
        *self = Self {
            epoch: self.epoch + 1,
            ..Default::default()
        };
    }
    fn reload(&mut self) -> Option<u64> {
        if self.flight {
            self.queued = true;
            None
        } else {
            self.flight = true;
            Some(self.epoch)
        }
    }
    fn begin(&mut self, id: &Id, choice: Choice) -> Option<Pending> {
        let row = self.data.as_ref()?.rows().find(|r| &r.id == id)?;
        if self.busy.contains_key(id) || id.handoff != (choice == Choice::Handled) {
            return None;
        }
        self.busy.insert(id.clone(), choice);
        self.errors.remove(id);
        // A retry supersedes any deferred focus restoration for this row.
        self.settling.retain(|p| &p.id != id);
        Some(Pending {
            id: id.clone(),
            choice,
            outcome: row.context(choice.outcome()),
            page: self.page,
            failed: false,
        })
    }
    fn answered(&mut self, mut p: Pending, error: Option<String>) {
        if let Some(message) = error {
            p.failed = true;
            self.busy.remove(&p.id);
            if self.page == p.page
                && self
                    .data
                    .as_ref()
                    .is_some_and(|q| q.rows().any(|r| r.id == p.id))
            {
                self.errors.insert(p.id.clone(), message);
            }
        }
        self.settling.push(p);
    }
    // Publish only one transition per paint. Equal adjacent messages need
    // a separate empty frame or assistive technology sees no change.
    fn enqueue(&mut self, message: String) {
        if self.announcements.back().unwrap_or(&self.announcement) == &message {
            self.announcements.push_back(String::new());
        }
        self.announcements.push_back(message);
    }
    fn advance(&mut self) -> bool {
        if let Some(message) = self.announcements.pop_front() {
            self.announcement = message;
            true
        } else {
            false
        }
    }
    fn finish(&mut self, epoch: u64, next: Option<Queue>) -> Option<String> {
        if self.epoch != epoch || !self.flight {
            return None;
        }
        self.failed = next.is_none();
        if let Some(q) = next {
            if self
                .data
                .as_ref()
                .is_some_and(|d| d.requests.len() != q.requests.len())
            {
                self.enqueue(q.badge());
                if !self.frame_pending {
                    self.advance();
                }
            }
            self.errors.retain(|id, _| q.rows().any(|r| r.id == *id));
            self.data = Some(q);
        }
        self.flight = false;
        // A decision that raced this read must await the queued post-write read.
        if self.queued {
            self.queued = false;
            return None;
        }
        let mut focus = None;
        for p in std::mem::take(&mut self.settling) {
            self.busy.remove(&p.id);
            if p.page != self.page {
                continue;
            }
            if p.failed {
                if self
                    .data
                    .as_ref()
                    .is_some_and(|q| q.rows().any(|r| r.id == p.id))
                {
                    focus = Some(p.id.key(p.choice.selector()));
                }
            } else {
                self.enqueue(p.outcome);
                let next = self
                    .data
                    .as_ref()
                    .and_then(|q| q.rows().find(|r| !self.busy.contains_key(&r.id)));
                focus = Some(next.map_or_else(
                    || "approvals-heading".into(),
                    |r| {
                        r.id.key(
                            if r.id.handoff {
                                Choice::Handled
                            } else {
                                Choice::Once
                            }
                            .selector(),
                        )
                    },
                ));
            }
        }
        focus
    }
}
pub(crate) fn destination(s: &mut AppState) {
    let store = &mut s.approvals;
    store.page += 1;
    store.announcement.clear();
    store.announcements.clear();
    store.frame_pending = false;
    store.errors.clear();
    if !matches!(s.route, Route::Home | Route::Chat { .. } | Route::Approvals | Route::Tasks) {
        store.reset();
        return;
    }
    if !store.active {
        store.active = true;
        #[cfg(target_arch = "wasm32")]
        browser::start(s);
    }
}
#[cfg(any(test, target_arch = "wasm32"))]
pub(crate) fn identity_boundary(s: &mut AppState) {
    s.approvals.reset();
    destination(s);
}

fn relative_unit(diff: f64) -> (f64, &'static str) {
    let day = 86_400_000.;
    let (size, unit) = [
        (365. * day, "year"),
        (30. * day, "month"),
        (7. * day, "week"),
        (day, "day"),
        (3_600_000., "hour"),
        (60_000., "minute"),
    ]
    .into_iter()
    .find(|(size, _)| diff.abs() >= *size)
    .unwrap_or((1000., "second"));
    ((diff / size + 0.5).floor(), unit)
}
