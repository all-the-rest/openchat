use super::*;
use crate::chat_screen::encode;
use crate::islands::schedule_row_copy as copy;
pub(super) const NOTICE: &str = "tasks-create-notice";
const HEADING: &str = "tasks-schedules-heading";
#[derive(Clone, PartialEq)]
pub(super) struct Creation {
    id: String,
    session: String,
    created: Option<f64>,
}
impl Creation {
    // Missing created is malformed. Preserve a legacy None -> None panel,
    // but gaining or losing a timestamp invalidates it. Ordinary updates
    // change the delete-confirmation version, not the schedule's history.
    pub fn matches(&self, row: &Schedule) -> bool {
        self.id == row.id && self.session == row.session && self.created == row.created
    }
}
#[derive(Clone, PartialEq)]
pub(super) struct Identity {
    creation: Creation,
    updated: Option<f64>,
}
pub(super) struct Schedule {
    pub id: String,
    pub session: String,
    updated: Option<f64>,
    created: Option<f64>,
    pub title: String,
    pub status: String,
    prompt: String,
    zone: String,
    trigger: String,
    detail: String,
    next: Option<f64>,
    ends: Option<f64>,
    last: Option<f64>,
    count: i64,
    error: String,
}
impl Board {
    pub fn with_schedules(mut self, bodies: impl Iterator<Item = String>) -> Option<Self> {
        let mut seen = HashSet::new();
        let mut dup = HashSet::new();
        for body in bodies {
            let value = rune_json::parse_owned(&body).ok()?;
            for v in list(&value, "schedules")? {
                if let Some(row) = Schedule::parse(v) {
                    if !seen.insert(row.id.clone()) {
                        dup.insert(row.id.clone());
                    }
                    self.schedules.push(row);
                }
            }
        }
        self.schedules.retain(|r| !dup.contains(&r.id));
        Some(self)
    }
    pub fn schedule(&self, id: &str) -> Option<&Schedule> {
        self.schedules.iter().find(|r| r.id == id)
    }
}
impl Schedule {
    pub fn creation(&self) -> Creation {
        Creation {
            id: self.id.clone(),
            session: self.session.clone(),
            created: self.created,
        }
    }
    pub fn identity(&self) -> Identity {
        Identity {
            creation: self.creation(),
            updated: self.updated,
        }
    }
    pub fn parse(v: &Value) -> Option<Self> {
        let id = field(v, "id").filter(|s| segment(s))?.into();
        let count = v
            .get("runCount")
            .and_then(Value::as_f64)
            .filter(|n| n.is_finite() && *n >= 0. && n.fract() == 0.)
            .unwrap_or_default() as i64;
        Some(Self {
            id,
            updated: timestamp(v, "updated"),
            created: timestamp(v, "created"),
            session: field(v, "sessionID")
                .filter(|s| segment(s))
                .unwrap_or_default()
                .into(),
            title: field(v, "title")?.into(),
            prompt: field(v, "prompt")?.into(),
            status: field(v, "status")?.into(),
            zone: string(v, "timezone"),
            trigger: string(v, "triggerKind"),
            detail: string(v, "triggerDetail"),
            next: timestamp(v, "nextRunAt"),
            ends: timestamp(v, "endsAt"),
            last: timestamp(v, "lastRunAt"),
            count,
            error: string(v, "lastError"),
        })
    }
    fn timing(&self, saved: bool) -> Vec<(&'static str, String)> {
        let mut parts = vec![];
        let k = match (self.trigger.as_str(), saved) {
            ("every", true) => "tasks.create.savedEvery",
            ("every", false) => "tasks.schedules.every",
            ("cron", true) => "tasks.create.savedCron",
            ("cron", false) => "tasks.schedules.cron",
            ("event", true) => "tasks.create.savedEvent",
            ("event", false) => "tasks.schedules.event",
            _ => "",
        };
        if !k.is_empty() && !self.detail.is_empty() {
            parts.push(("tasks-schedule-trigger", with_text(k, &self.detail)));
        }
        if !self.zone.is_empty() {
            parts.push((
                "tasks-schedule-timezone",
                with_text(
                    if saved {
                        "tasks.create.savedTimezone"
                    } else {
                        "tasks.schedules.timezone"
                    },
                    &self.zone,
                ),
            ));
        }
        let ends = self.ends.map(|n| ("", dated("tasks.schedules.endsAt", n)));
        let next = self.next.map(|n| ("", dated("tasks.schedules.nextRun", n)));
        if saved {
            if self.trigger != "once" {
                parts.extend(ends);
                parts.extend(next);
            }
        } else {
            if self.status == "active" {
                parts.extend(next);
            }
            parts.extend(ends);
            parts.push((
                "",
                fmt("tasks.schedules.runs", &[("count", Arg::Int(self.count))]),
            ));
            if let Some(n) = self.last {
                parts.push(("", dated("tasks.schedules.lastRun", n)));
            }
        }
        parts
    }
    pub fn summary(&self) -> String {
        let summary = self
            .timing(true)
            .into_iter()
            .map(|(_, v)| v)
            .collect::<Vec<_>>()
            .join(" · ");
        format!("{} {summary}", t("tasks.create.created"))
            .trim_end()
            .into()
    }
    fn copy(&self, tokens: &Tokens) -> El {
        let parts = self.timing(false);
        let p = copy::ScheduleRowCopyProps {
            title_text: self.title.clone(),
            status_text: t(match self.status.as_str() {
                "active" => "tasks.status.active",
                "paused" => "tasks.status.paused",
                "done" => "tasks.status.done",
                _ => "tasks.status.unknown",
            })
            .into(),
            prompt_text: with_text("tasks.schedules.prompt", &self.prompt),
            meta_lines: parts.iter().map(|(_, v)| v.clone()).collect(),
            error_text: (!self.error.is_empty())
                .then(|| with_text("tasks.schedules.error", &self.error)),
            error_kept_text: (!self.error.is_empty())
                .then(|| t("tasks.schedules.errorKept").into()),
            no_session_text: self
                .session
                .is_empty()
                .then(|| t("tasks.schedules.noSession").into()),
            seat: 0,
        };
        let mut el = col()
            .gap(copy::GAP)
            .min_h(copy::host_seat(&p) as f32)
            .child(
                line(tokens, p.title_text)
                    .font(copy::TITLE_FONT)
                    .color(tokens.text_primary()),
            )
            .child(
                line(tokens, p.status_text)
                    .font(copy::BADGE_FONT)
                    .test_id("tasks-schedule-status"),
            )
            .child(
                line(tokens, p.prompt_text)
                    .font(copy::BODY_FONT)
                    .test_id("tasks-schedule-prompt"),
            );
        for (id, value) in parts {
            let label = line(tokens, value).font(copy::META_FONT);
            el = el.child(if id.is_empty() {
                label
            } else {
                label.test_id(id)
            });
        }
        if let Some(error) = p.error_text {
            el = el.child(
                line(tokens, error)
                    .font(copy::META_FONT)
                    .color(copy::error_ink(tokens)),
            );
        }
        for value in [p.error_kept_text, p.no_session_text].into_iter().flatten() {
            el = el.child(line(tokens, value).font(copy::META_FONT));
        }
        el
    }
}
#[derive(Default)]
pub(super) struct State {
    pub runs: HashMap<String, runs::History>,
    pub form: create::Form,
    pub notice: String,
    pub banner: Option<&'static str>,
    pub confirming: Option<Identity>,
    pub feedback: u64,
    row_generation: u64,
    pub busy: bool,
    pub pending_focus: Option<String>,
    pub serial: u64,
}
impl State {
    // Row mutations and creation lock independently, but only the most
    // recently started write owns the shared notice, banner and focus.
    pub fn start_feedback(&mut self) -> u64 {
        self.feedback += 1;
        self.banner = None;
        self.notice.clear();
        self.feedback
    }
    pub fn reconcile(&mut self, board: &Board) {
        self.runs
            .retain(|id, h| board.schedule(id).is_some_and(|r| h.creation.matches(r)));
        if self.confirming.as_ref().is_some_and(|identity| {
            board
                .schedule(&identity.creation.id)
                .is_none_or(|r| r.identity() != *identity)
        }) {
            self.confirming = None;
        }
        if self.form.session.is_empty()
            && let Some(s) = board.sessions.first()
        {
            self.form.session = s.id.clone();
        }
    }
    pub fn refreshed(&mut self, tx: &mut Tx, visible: bool) {
        if let Some(target) = self.pending_focus.take() {
            self.busy = false;
            restore(tx, visible && self.row_generation == self.feedback, target);
        }
        if self.form.saved {
            self.form.saved = false;
            self.form.creating = false;
            restore(
                tx,
                visible && self.form.generation == self.feedback,
                "tasks-create-submit".into(),
            );
        }
    }
}
fn restore(tx: &mut Tx, visible: bool, target: String) {
    if visible && matches!(tx.focused(), None | Some(NOTICE)) {
        tx.focus(target, false);
    }
}
pub(super) fn path(id: &str) -> String {
    format!("/api/schedules/{}", encode(id))
}
#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum Change {
    Pause,
    Resume,
    Delete,
}
pub(super) struct Mutation {
    pub request: FetchRequest,
    pub generation: u64,
    pub success: String,
    pub failure: String,
    pub deleted: Option<String>,
}
impl Store {
    pub(super) fn change(&mut self, id: &str, op: Change) -> Option<Mutation> {
        let state = &mut self.schedules;
        if state.busy {
            return None;
        }
        let board = self.board.as_ref()?;
        let row = board.schedule(id)?;
        let base = path(id);
        let (method, url) = match op {
            Change::Pause if row.status == "active" => ("POST", format!("{base}/pause")),
            Change::Resume if row.status == "paused" => ("POST", format!("{base}/resume")),
            Change::Delete if state.confirming.as_ref() == Some(&row.identity()) => {
                ("DELETE", base)
            }
            _ => return None,
        };
        let mut success = format!("tasks-action-{id}");
        let mut failure = success.clone();
        let mut deleted = None;
        if op == Change::Delete {
            failure = format!("tasks-delete-confirm-{id}");
            let index = board.schedules.iter().position(|r| r.id == id)?;
            success = board
                .schedules
                .get(index + 1)
                .map(|r| format!("tasks-delete-{}", r.id))
                .unwrap_or_else(|| HEADING.into());
            deleted = Some(titled("tasks.action.deleted", &row.title));
        }
        state.busy = true;
        state.row_generation = state.start_feedback();
        Some(Mutation {
            generation: state.row_generation,
            request: FetchRequest {
                method: method.into(),
                url,
                body: Some("{}".into()),
            },
            success,
            failure,
            deleted,
        })
    }
}
impl State {
    pub fn changed(
        &mut self,
        generation: u64,
        success: String,
        failure: String,
        deleted: Option<String>,
        ok: bool,
    ) -> RowOutcome {
        if !self.busy || generation != self.row_generation || self.pending_focus.is_some() {
            return RowOutcome::Ignored;
        }
        if !ok {
            self.busy = false;
            if generation != self.feedback {
                return RowOutcome::Ignored;
            }
            self.banner = Some("tasks.action.failed");
            return RowOutcome::Failed(failure);
        }
        self.confirming = None;
        self.pending_focus = Some(success);
        if generation == self.feedback
            && let Some(value) = deleted
        {
            self.notice = value;
        }
        RowOutcome::Refresh
    }
}
#[derive(Debug, PartialEq)]
pub(super) enum RowOutcome {
    Ignored,
    Failed(String),
    Refresh,
}
fn change(s: &mut AppState, tx: &mut Tx, id: &str, op: Change) {
    let Some(m) = s.tasks.change(id, op) else {
        return;
    };
    tx.focus(NOTICE, false);
    dispatch(s, m.request, move |s, tx, result| {
        match s.tasks.schedules.changed(
            m.generation,
            m.success,
            m.failure,
            m.deleted,
            result.is_ok(),
        ) {
            RowOutcome::Failed(target) => restore(tx, !s.history.narrow_open, target),
            RowOutcome::Refresh => refresh(s),
            RowOutcome::Ignored => {}
        }
    });
}
fn row(state: &State, board: &Board, r: &Schedule, tokens: &Tokens) -> El {
    let mut el = col()
        .role("listitem")
        .key(format!("tasks-schedule-{}", r.id))
        .test_id("tasks-schedule")
        .gap(8.)
        .px(12.)
        .py(12.)
        .border(1., tokens.border_subtle())
        .radius(tokens.radius_sm())
        .fill(copy::fill(tokens))
        .child(r.copy(tokens));
    if !r.session.is_empty() {
        let title = board
            .session(&r.session)
            .map(|s| &s.title)
            .unwrap_or(&r.session);
        el = el.child(link(
            tokens,
            "tasks-schedule-session",
            &format!("tasks-schedule-session-{}", r.id),
            &titled("tasks.schedules.session", title),
            Route::Chat {
                session_id: r.session.clone(),
                message_id: None,
            },
        ));
    }
    el = el.child(runs::view(state, r, tokens));
    let (tag, k, op) = if r.status == "paused" {
        ("tasks-resume", "tasks.action.resume", Change::Resume)
    } else {
        ("tasks-pause", "tasks.action.pause", Change::Pause)
    };
    let id = r.id.clone();
    el = el.child(disabled(
        button(
            tokens,
            tag,
            &format!("tasks-action-{id}"),
            &titled(k, &r.title),
            move |s, tx| change(s, tx, &id, op),
        ),
        state.busy || !matches!(r.status.as_str(), "paused" | "active"),
    ));
    let id = r.id.clone();
    let identity = r.identity();
    if state.confirming.as_ref() == Some(&identity) {
        let target = id.clone();
        el.child(line(tokens, t("tasks.action.deleteNote")).test_id("tasks-delete-note"))
            .child(disabled(
                button(
                    tokens,
                    "tasks-delete-confirm",
                    &format!("tasks-delete-confirm-{id}"),
                    &titled("tasks.action.confirm", &r.title),
                    move |s, tx| change(s, tx, &target, Change::Delete),
                ),
                state.busy,
            ))
            .child(button(
                tokens,
                "tasks-delete-cancel",
                &format!("tasks-delete-cancel-{id}"),
                &titled("tasks.action.cancel", &r.title),
                move |s, tx| {
                    s.tasks.schedules.confirming = None;
                    tx.focus(format!("tasks-delete-{id}"), false);
                },
            ))
    } else {
        el.child(disabled(
            button(
                tokens,
                "tasks-delete",
                &format!("tasks-delete-{id}"),
                &titled("tasks.action.delete", &r.title),
                move |s, tx| {
                    if !s.tasks.schedules.busy
                        && s.tasks
                            .board
                            .as_ref()
                            .and_then(|b| b.schedule(&id))
                            .is_some_and(|r| r.identity() == identity)
                    {
                        s.tasks.schedules.confirming = Some(identity.clone());
                        tx.focus(format!("tasks-delete-cancel-{id}"), false);
                    }
                },
            ),
            state.busy,
        ))
    }
}
pub(super) fn view(store: &Store, board: &Board, tokens: &Tokens) -> El {
    let state = &store.schedules;
    let mut section = col()
        .key("tasks-schedules")
        .test_id("tasks-schedules")
        .role("region")
        .labelled_by(HEADING)
        .gap(8.)
        .child(heading(tokens, HEADING, t("tasks.schedules"), 2))
        .child(
            line(
                tokens,
                if store.stale {
                    t("tasks.activity.stale")
                } else {
                    ""
                },
            )
            .role("status")
            .test_id("tasks-schedules-stale"),
        );
    if let Some(k) = state.banner {
        section = section
            .child(line(tokens, t(k)).key("tasks-schedule-alert").role("alert"))
            .child(button(
                tokens,
                "tasks-schedule-dismiss",
                "tasks-schedule-dismiss",
                t("chat.dismiss"),
                |s, _| s.tasks.schedules.banner = None,
            ));
    }
    if !state.notice.is_empty() {
        section = section.child(
            line(tokens, &state.notice)
                .key("tasks-schedule-feedback")
                .a11y_hidden(),
        );
    }
    if board.schedules.is_empty() {
        section = section
            .child(line(tokens, t("tasks.schedules.empty")).test_id("tasks-schedules-empty"));
    } else {
        let mut rows = col()
            .key("tasks-schedule-list")
            .role("list")
            .test_id("tasks-schedule-list")
            .gap(8.);
        for r in &board.schedules {
            rows = rows.child(row(state, board, r, tokens));
        }
        section = section.child(rows);
    }
    section.child(create::view(&state.form, board, tokens))
}
