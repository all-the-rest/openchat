//! Native `/worktrees` screen (spec 06 FR-23), porting React's
//! `WorktreesPage` + `RemoveWorktreeDialog`.
//!
//! Endpoint mapping (bridge `fetch`, same BFF surface as
//! `apps/web/src/api/worktrees.ts`):
//! - load: `GET /api/worktrees` -> `{projectID?, worktrees[]}`
//! - create: `POST /api/worktrees` `{branch, from?, name?}` (trimmed, empty
//!   `from`/`name` omitted, exactly like React's conditional spreads)
//! - remove: `DELETE /api/worktrees?directory=<enc>&force=true|false`
//!   with a `{}` body; a plain removal refused for uncommitted changes
//!   surfaces the refusal and is never retried with `force` here — forcing
//!   is only the dialog's explicit Force action.
//!
//! Mounting: `app::view` dispatches `Route::Worktrees` straight to this
//! screen (the placeholder chrome pattern: safe-area padded, app
//! background), not through the history shell. The live `worktrees-status`
//! announcer therefore lives inside this screen's own subtree and is
//! mounted for exactly the screen's lifetime, so no drawer toggle can
//! unmount/drain it unobserved (the approvals-slice bug). `reset()` runs
//! on every route change and on identity boundaries (account switch):
//! it bumps the generation so stale load/create/remove/reload completions
//! can never resurrect rows or notices into the new visit.
//!
//! Error-code parity with React's `errorCode()`: only a structured BFF
//! `{error:{code}}` on a non-2xx response is meaningful; transport
//! failures (bridge `Err`) map to the generic failed outcomes.
//!
//! Documented deviations from the React page (all fail-safe, house
//! precedent from the pets/models slices): rows without a non-empty
//! string directory are skipped, duplicate directories keep the first
//! row, a non-string/empty branch reads as "not reported", a malformed
//! create success body is a generic failure, a failed post-create/
//! post-remove re-read lands on the load-error state (with Retry) while
//! keeping the create notice, and the persistent status announcer carries
//! the create notice's live semantics instead of a second conditional
//! `role="status"` on the visible notice paragraph.

use crate::{
    app::AppState,
    bridge::FetchRequest,
    i18n::{self, Arg},
};
use rune::TextEdit;
use std::cell::Cell;

mod browser;
mod model;
mod view;
pub(crate) use browser::{cancel_remove, open_remove, reset, retry, submit_create, submit_remove};
#[cfg(target_arch = "wasm32")]
pub(crate) use browser::{mount, spawn_load};
pub(crate) use model::{
    CreateProblem, CreateResult, LoadStatus, RemoveProblem, RemoveResult, WorktreeInfo,
    WorktreeList, create_request, remove_request,
};
#[cfg(any(test, target_arch = "wasm32"))]
pub(crate) use model::{
    HttpOutcome, create_result_from, list_from_outcome, list_request, remove_result_from,
};
#[cfg(test)]
pub(crate) use model::{LIST_URL, list_from};
pub(crate) use view::view;
#[cfg(test)]
mod tests;

pub(crate) const HEADING: &str = "worktrees-heading";
pub(crate) const STATUS: &str = "worktrees-status";
pub(crate) const RETRY: &str = "worktrees-retry";
pub(crate) const SUBMIT: &str = "worktree-create-submit";
pub(crate) const BRANCH_KEY: &str = "worktree-branch";
pub(crate) const FROM_KEY: &str = "worktree-from";
pub(crate) const NAME_KEY: &str = "worktree-name";
pub(crate) const CREATE_ERROR: &str = "worktree-create-error";
pub(crate) const DIALOG_KEY: &str = "worktree-remove-dialog";
pub(crate) const DIALOG_CONTENT: &str = "worktree-remove-content";
pub(crate) const REMOVE_CANCEL: &str = "worktree-remove-cancel";
pub(crate) const REMOVE_CONFIRM: &str = "worktree-remove-confirm";
pub(crate) const REMOVE_FORCE: &str = "worktree-remove-force";

fn t(key: &str) -> &'static str {
    i18n::text(i18n::key(key))
}
fn fmt(key: &str, args: &[(&str, Arg<'_>)]) -> String {
    i18n::format(i18n::key(key), args)
}

/// ECMAScript `trim()` whitespace (BOM included, NEXT LINE excluded),
/// matching the pets-edit precedent; React trims the same way.
fn js_trim(text: &str) -> &str {
    text.trim_matches(|c: char| c == '\u{feff}' || (c != '\u{85}' && c.is_whitespace()))
}

pub(crate) fn remove_button_key(directory: &str) -> String {
    format!("worktree-remove:{directory}")
}

/// Note seat in points, mirroring the host `<p>` min-height calc
/// (`seat + 2` for the 1 pt borders); `None` keeps natural height.
pub(crate) fn note_min_height(note_text: &str) -> Option<f32> {
    crate::islands::worktrees_note_copy::host_seat(note_text).map(|seat| seat as f32 + 2.0)
}

/// Dialog body portion of the remove-copy seat: the island seat covers
/// title + gap + body + gap + dirty-body; the Kit alert renders the
/// title itself, so the caller content keeps the remainder
/// (24 pt title lines, 12 pt gaps, per `remove_worktree_copy`).
/// Oversized copy (`None`) keeps its natural height.
pub(crate) fn dialog_body_min_height(title: &str, seat: Option<i32>) -> Option<f32> {
    seat.map(|seat| {
        let title_lines = title
            .chars()
            .count()
            .div_ceil(crate::islands::remove_worktree_copy::TITLE_COLUMNS)
            .max(1) as i32;
        (seat - title_lines * 24 - 12).max(40) as f32
    })
}

#[derive(Clone)]
struct CreateTicket {
    generation: u64,
    seq: u64,
    reload_seq: u64,
    ref_name: String,
    request: FetchRequest,
}
#[derive(Clone)]
struct RemoveTicket {
    generation: u64,
    seq: u64,
    reload_seq: u64,
    force: bool,
    request: FetchRequest,
}
#[derive(Clone, Copy)]
struct ReloadTicket {
    generation: u64,
    seq: u64,
    from_create: bool,
}

#[derive(Debug)]
pub(crate) enum CreateApply {
    Ignored,
    Reload,
    Failed,
}
#[derive(Debug)]
pub(crate) enum RemoveApply {
    Ignored,
    Removed,
    Problem(&'static str),
}
#[derive(Debug)]
pub(crate) struct ReloadApply {
    pub(crate) from_create: bool,
    pub(crate) loaded: bool,
}

#[derive(Default)]
pub(crate) struct State {
    generation: u64,
    request: u64,
    started: Cell<Option<u64>>,
    status: LoadStatus,
    rows: Vec<WorktreeInfo>,
    project_id: Option<String>,
    branch: TextEdit,
    from: TextEdit,
    name: TextEdit,
    creating: bool,
    create_flight: Option<CreateTicket>,
    create_seq: u64,
    create_problem: Option<CreateProblem>,
    notice: Option<String>,
    target: Option<WorktreeInfo>,
    opener_key: Option<String>,
    remove_flight: Option<RemoveTicket>,
    remove_seq: u64,
    remove_problem: Option<RemoveProblem>,
    reload_seq: u64,
    /// Independent post-create/post-remove reload slots (React's separate
    /// `creating`/`removing` `finally` blocks): a later reload must never
    /// overwrite an earlier operation's ticket or strand `creating`.
    pending_reloads: Vec<ReloadTicket>,
    retrying: bool,
}

impl State {
    pub(crate) fn removing(&self) -> bool {
        self.remove_flight.is_some()
    }
    fn branch_ref(&self) -> &str {
        js_trim(&self.branch.text)
    }
    fn start_load(&self) -> Option<u64> {
        (self.status == LoadStatus::Loading
            && self.started.replace(Some(self.request)) != Some(self.request))
        .then_some(self.request)
    }
    fn take_started(&self, request: u64) -> bool {
        if self.started.get() == Some(request) {
            self.started.set(None);
            true
        } else {
            false
        }
    }
    fn apply_load(&mut self, generation: u64, request: u64, result: Option<WorktreeList>) -> bool {
        if generation != self.generation || !self.take_started(request) {
            return false;
        }
        match result {
            Some(list) => {
                self.rows = list.rows;
                self.project_id = list.project_id;
                self.status = LoadStatus::Ready;
            }
            None => self.status = LoadStatus::Error,
        }
        true
    }
    fn begin_create(&mut self) -> Option<CreateTicket> {
        if self.creating || self.create_flight.is_some() {
            return None;
        }
        let ref_name = self.branch_ref().to_owned();
        if ref_name.is_empty() {
            return None;
        }
        let from = js_trim(&self.from.text);
        let name = js_trim(&self.name.text);
        self.create_seq = self.create_seq.wrapping_add(1);
        self.reload_seq = self.reload_seq.wrapping_add(1);
        let ticket = CreateTicket {
            generation: self.generation,
            seq: self.create_seq,
            reload_seq: self.reload_seq,
            request: create_request(
                &ref_name,
                (!from.is_empty()).then_some(from),
                (!name.is_empty()).then_some(name),
            ),
            ref_name,
        };
        self.creating = true;
        self.create_problem = None;
        self.notice = None;
        self.create_flight = Some(ticket.clone());
        Some(ticket)
    }
    fn apply_create(&mut self, generation: u64, seq: u64, result: CreateResult) -> CreateApply {
        let ticket = match &self.create_flight {
            Some(ticket) if ticket.generation == generation && ticket.seq == seq => ticket.clone(),
            _ => return CreateApply::Ignored,
        };
        self.create_flight = None;
        match result {
            CreateResult::Created(info) => {
                self.branch = TextEdit::default();
                self.from = TextEdit::default();
                self.name = TextEdit::default();
                self.notice = Some(fmt(
                    "worktrees.create.created",
                    &[
                        ("directory", Arg::Text(&info.directory)),
                        (
                            "branch",
                            Arg::Text(info.branch.as_deref().unwrap_or(&ticket.ref_name)),
                        ),
                    ],
                ));
                self.create_problem = None;
                self.pending_reloads.push(ReloadTicket {
                    generation: self.generation,
                    seq: ticket.reload_seq,
                    from_create: true,
                });
                CreateApply::Reload
            }
            CreateResult::Problem(problem) => {
                self.creating = false;
                self.create_problem = Some(problem);
                CreateApply::Failed
            }
        }
    }
    fn apply_reload(
        &mut self,
        generation: u64,
        seq: u64,
        result: Option<WorktreeList>,
    ) -> Option<ReloadApply> {
        let index = self
            .pending_reloads
            .iter()
            .position(|ticket| ticket.generation == generation && ticket.seq == seq)?;
        let ticket = self.pending_reloads.remove(index);
        if ticket.from_create {
            self.creating = false;
        }
        let loaded = result.is_some();
        match result {
            Some(list) => {
                self.rows = list.rows;
                self.project_id = list.project_id;
                self.status = LoadStatus::Ready;
            }
            None => self.status = LoadStatus::Error,
        }
        Some(ReloadApply {
            from_create: ticket.from_create,
            loaded,
        })
    }
    fn open_remove(&mut self, directory: &str) -> bool {
        if self.removing() {
            return false;
        }
        let Some(row) = self.rows.iter().find(|r| r.directory == directory).cloned() else {
            return false;
        };
        self.opener_key = Some(remove_button_key(&row.directory));
        self.target = Some(row);
        self.remove_problem = None;
        true
    }
    /// Focus target when the dialog closes: the opener row button when
    /// it still exists (React `opener.isConnected`), otherwise the
    /// heading; a successful removal always prefers the heading
    /// because its row is about to disappear.
    fn focus_target(&self, prefer_heading: bool) -> String {
        if !prefer_heading
            && let Some(opener) = &self.opener_key
            && self
                .rows
                .iter()
                .any(|r| &remove_button_key(&r.directory) == opener)
        {
            return opener.clone();
        }
        HEADING.to_owned()
    }
    fn cancel_remove(&mut self) -> Option<String> {
        if self.removing() || self.target.is_none() {
            return None;
        }
        let focus = self.focus_target(false);
        self.target = None;
        self.opener_key = None;
        self.remove_problem = None;
        Some(focus)
    }
    fn begin_remove(&mut self, force: bool) -> Option<RemoveTicket> {
        if self.removing() {
            return None;
        }
        let target = self.target.clone()?;
        self.remove_seq = self.remove_seq.wrapping_add(1);
        self.reload_seq = self.reload_seq.wrapping_add(1);
        let ticket = RemoveTicket {
            generation: self.generation,
            seq: self.remove_seq,
            reload_seq: self.reload_seq,
            force,
            request: remove_request(&target.directory, force),
        };
        self.remove_problem = None;
        self.remove_flight = Some(ticket.clone());
        Some(ticket)
    }
    fn apply_remove(&mut self, generation: u64, seq: u64, result: RemoveResult) -> RemoveApply {
        let ticket = match &self.remove_flight {
            Some(ticket) if ticket.generation == generation && ticket.seq == seq => ticket.clone(),
            _ => return RemoveApply::Ignored,
        };
        self.remove_flight = None;
        match result {
            RemoveResult::Removed => {
                self.target = None;
                self.opener_key = None;
                self.notice = None;
                self.remove_problem = None;
                self.pending_reloads.push(ReloadTicket {
                    generation: self.generation,
                    seq: ticket.reload_seq,
                    from_create: false,
                });
                RemoveApply::Removed
            }
            RemoveResult::Problem(problem) => {
                self.remove_problem = Some(problem);
                RemoveApply::Problem(if ticket.force {
                    REMOVE_FORCE
                } else {
                    REMOVE_CONFIRM
                })
            }
        }
    }
}
