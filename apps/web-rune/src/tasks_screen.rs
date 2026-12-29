//! Account-scoped Tasks board. The approval cross-reference is a separate
//! read: failure there must never discard jobs or assert an empty queue.
#![cfg_attr(not(any(test, target_arch = "wasm32")), allow(dead_code))]
use crate::{
    app::AppState,
    app_router::Route,
    bridge::FetchRequest,
    history::Session,
    i18n::{self, Arg},
};
use rune::{
    TextEdit,
    rune_json::{self, Value},
};
use std::collections::{HashMap, HashSet};
mod create;
mod events;
mod runs;
#[cfg(test)]
mod schedule_tests;
mod schedules;
mod timing;
mod validation;
use crate::theme::Tokens;
use rune::{El, Tx, col};
use view::{button, heading, line, link};
mod model;
use model::*;
mod view;
pub(crate) use view::{nav, status, view};
#[cfg(target_arch = "wasm32")]
mod browser;
#[cfg(test)]
mod tests;

fn t(key: &str) -> &'static str {
    i18n::text(i18n::key(key))
}
fn fmt(key: &str, args: &[(&str, Arg)]) -> String {
    i18n::format(i18n::key(key), args)
}
fn titled(key: &str, title: &str) -> String {
    fmt(key, &[("title", Arg::Text(title))])
}
const NOTICE: &str = "tasks-activity-notice";
const POLL_MS: u32 = 30_000;
type Ticket = (u64, u64);
#[derive(Default)]
pub(crate) struct Store {
    epoch: u64,
    sequence: u64,
    flight: Option<Ticket>,
    board: Option<Board>,
    schedules: schedules::State,
    failed: bool,
    stale: bool,
    waiting: Option<HashSet<String>>,
    counts: Option<[usize; 4]>,
    announcement: String,
    expanded: Option<String>,
    confirming: Option<String>,
    drafts: HashMap<String, TextEdit>,
    busy: bool,
    after_stop: Option<String>,
    banner: Option<String>,
    notice: String,
}
struct Action {
    epoch: u64,
    id: String,
    child: String,
    draft: Option<String>,
    label: String,
    after_stop: Option<String>,
    request: FetchRequest,
}
impl Store {
    fn load(&mut self, poll: bool) -> Option<Ticket> {
        if poll && (self.board.is_none() || self.flight.is_some()) {
            return None;
        }
        self.failed = false;
        self.sequence += 1;
        self.flight = Some((self.epoch, self.sequence));
        self.flight
    }
    fn rows(&mut self, ticket: Ticket, board: Option<Board>) -> bool {
        if self.flight != Some(ticket) {
            return false;
        }
        if let Some(board) = board {
            // A recycled id must not inherit another child's draft or confirmation.
            if let Some(old) = &self.board {
                for job in &old.jobs {
                    if job.steer() != board.job(&job.id).and_then(Job::steer) {
                        self.drafts.remove(&job.id);
                        if self.confirming.as_ref() == Some(&job.id) {
                            self.confirming = None;
                        }
                    }
                }
            }
            self.schedules.reconcile(&board);
            self.board = Some(board);
            self.stale = false;
        } else {
            self.stale = self.board.is_some();
            self.failed = !self.stale;
        }
        self.update_counts();
        true
    }
    fn finish(&mut self, ticket: Ticket, waiting: Option<HashSet<String>>) -> Option<String> {
        if self.flight != Some(ticket) {
            return None;
        }
        self.flight = None;
        self.waiting = waiting;
        self.update_counts();
        if self.after_stop.is_some() {
            self.busy = false;
        }
        self.after_stop.take()
    }
    fn update_counts(&mut self) {
        let Some(board) = &self.board else { return };
        let counts = board.groups(self.waiting.as_ref()).map(|g| g.len());
        if self.counts.replace(counts).is_some_and(|old| old != counts) {
            self.announcement = (0..4)
                .map(|i| group_title(i, counts[i]))
                .collect::<Vec<_>>()
                .join(" · ");
        }
    }
    fn begin(&mut self, id: &str, child: &str, stop: bool) -> Option<Action> {
        if self.busy || self.expanded.as_deref() != Some(id) {
            return None;
        }
        let board = self.board.as_ref()?;
        let job = board.job(id)?;
        if job.steer() != Some(child) {
            return None;
        }
        let (endpoint, body, after_stop) = if stop {
            if self.confirming.as_deref() != Some(id) {
                return None;
            }
            (
                "interrupt",
                "{}".into(),
                Some(board.successor(id, self.waiting.as_ref())),
            )
        } else {
            let text = self.drafts.get(id)?.text.trim();
            if text.is_empty() || text.encode_utf16().count() > 4000 {
                return None;
            }
            let body = rune_json::to_string(&Value::Object(vec![
                ("text".into(), Value::String(text.into())),
                ("delivery".into(), Value::String("queue".into())),
            ]))
            .ok()?;
            ("prompt", body, None)
        };
        self.busy = true;
        self.banner = None;
        self.notice.clear();
        Some(Action {
            epoch: self.epoch,
            id: id.into(),
            child: child.into(),
            draft: self
                .drafts
                .get(id)
                .filter(|_| !stop)
                .map(|d| d.text.clone()),
            label: board.label(job),
            after_stop,
            request: FetchRequest {
                method: "POST".into(),
                url: session_path(child, endpoint),
                body: Some(body),
            },
        })
    }
    // A stop stays busy through both phases of the post-action reload.
    fn settle(&mut self, action: Action, success: bool) -> Option<String> {
        if self.epoch != action.epoch || !self.busy {
            return None;
        }
        let stop = action.after_stop.is_some();
        let same_target = self
            .board
            .as_ref()
            .and_then(|b| b.job(&action.id))
            .and_then(Job::steer)
            == Some(action.child.as_str());
        if success {
            self.notice = titled(
                if stop {
                    "tasks.activity.stopped"
                } else {
                    "tasks.activity.redirectSent"
                },
                &action.label,
            );
            if stop {
                self.confirming = None;
                self.after_stop = action.after_stop;
                return None;
            }
            if same_target
                && self
                    .drafts
                    .get(&action.id)
                    .is_some_and(|d| Some(&d.text) == action.draft.as_ref())
            {
                self.drafts.remove(&action.id);
            }
        } else {
            self.banner = Some(titled(
                if stop {
                    "tasks.activity.stopFailed"
                } else {
                    "tasks.activity.redirectFailed"
                },
                &action.label,
            ));
        }
        self.busy = false;
        if !same_target {
            return None;
        }
        Some(key(
            if stop {
                "stop-confirm"
            } else if success {
                "redirect"
            } else {
                "redirect-send"
            },
            &action.id,
        ))
    }
}
fn complete_steer(s: &mut AppState, tx: &mut Tx, action: Action, success: bool) {
    if s.tasks.epoch != action.epoch {
        return;
    }
    let editor = success && action.after_stop.is_none();
    if let Some(target) = s.tasks.settle(action, success) {
        if !s.history.narrow_open && matches!(tx.focused(), None | Some(NOTICE)) {
            if editor {
                tx.focus_in(target, "input", false);
            } else {
                tx.focus(target, false);
            }
        }
    } else if s.tasks.after_stop.is_some() {
        refresh(s);
    }
}

// Only the request's own loading status (or displaced focus) may hand
// focus on to a successor. Never override navigation during the request.
fn settle_parked(tx: &mut Tx, parked: &str, target: String) {
    if tx.focused().is_none_or(|current| current == parked) {
        tx.focus(target, false);
    }
}
fn key(control: &str, id: &str) -> String {
    format!("tasks-activity-{control}-{id}")
}
pub(crate) fn reset(s: &mut AppState) {
    s.tasks = Store {
        epoch: s.tasks.epoch + 1,
        ..Default::default()
    };
    #[cfg(target_arch = "wasm32")]
    mount(s);
}
#[cfg(target_arch = "wasm32")]
pub(crate) fn mount(s: &mut AppState) {
    if s.route == Route::Tasks
        && let Some(h) = s.handle.clone()
    {
        browser::reload(s, false);
        browser::tick(h, s.tasks.epoch);
    }
}
// A group move changes the full tree path. Transfer only the control that
// still owns focus at commit, never a remembered target from an earlier poll.
fn preserve_focus(store: &Store, tx: &mut rune::Tx) {
    // Kit's inner editor is always named `input`, so scope the transfer to
    // this job rather than selecting one of the create-form fields.
    if let Some(id) = &store.expanded
        && tx.focus_within(&key("redirect", id))
    {
        tx.focus_in(key("redirect", id), "input", tx.focus_visible());
        return;
    }
    if let Some(key) = tx.focused().filter(|k| k.starts_with("tasks-activity-")) {
        tx.focus(key.to_owned(), tx.focus_visible());
    }
}

#[derive(PartialEq, Eq, Debug, Clone, Copy, Default)]
enum Phase {
    #[default]
    Idle,
    Loading(u64),
    Ready,
    Error,
    Unsupported,
}
#[derive(Debug, PartialEq, Eq)]
enum Failure {
    Unsupported,
    Failed,
}
type Response = Result<String, Failure>;
fn response(status: u16, body: String) -> Response {
    if (200..300).contains(&status) {
        return Ok(body);
    }
    if status == 501
        || rune_json::parse_owned(&body)
            .ok()
            .is_some_and(|v| v.get("error").and_then(|e| field(e, "code")) == Some("unsupported"))
    {
        Err(Failure::Unsupported)
    } else {
        Err(Failure::Failed)
    }
}
fn dispatch(
    s: &AppState,
    request: FetchRequest,
    done: impl FnOnce(&mut AppState, &mut Tx, Response) + Send + 'static,
) {
    #[cfg(target_arch = "wasm32")]
    {
        let Some(h) = s.handle.clone() else { return };
        let epoch = s.tasks.epoch;
        wasm_bindgen_futures::spawn_local(async move {
            let result = crate::bridge::fetch(&request)
                .await
                .map_err(|_| Failure::Failed)
                .and_then(|r| response(r.status, r.body));
            h.update_if(move |s, tx| {
                if s.tasks.epoch != epoch || s.route != Route::Tasks {
                    return false;
                }
                done(s, tx, result);
                true
            });
        });
    }
    #[cfg(not(target_arch = "wasm32"))]
    let _ = (s, request, done);
}
fn refresh(s: &mut AppState) {
    #[cfg(target_arch = "wasm32")]
    browser::reload(s, false);
    #[cfg(not(target_arch = "wasm32"))]
    s.tasks.load(false);
}
fn when(epoch: f64) -> String {
    #[cfg(target_arch = "wasm32")]
    {
        browser::when(epoch)
    }
    #[cfg(not(target_arch = "wasm32"))]
    {
        epoch.to_string()
    }
}
fn dated(k: &str, epoch: f64) -> String {
    fmt(k, &[("when", Arg::Text(&when(epoch)))])
}
fn with_text(k: &str, value: &str) -> String {
    fmt(k, &[("text", Arg::Text(value))])
}
fn timestamp(v: &Value, k: &str) -> Option<f64> {
    v.get(k)?.as_f64().filter(|n| n.abs() <= 8.64e15)
}
fn string(v: &Value, k: &str) -> String {
    field(v, k).unwrap_or_default().into()
}
fn disabled(el: El, off: bool) -> El {
    el.disabled(off).focusable(!off)
}
