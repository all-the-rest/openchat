//! First-run replaces only the dock. Composer edits and consume-once fills
//! remain in ChatState/draft_store, outside the lifetime of the credential form.
#![cfg_attr(not(any(test, target_arch = "wasm32")), allow(dead_code))]
use crate::{
    app::AppState,
    app_router::Route,
    bridge::{FetchRequest, FetchResponse},
    chat_screen::encode,
    i18n,
};
use rune::{
    TextEdit, Tx,
    rune_json::{self, Value},
};
use std::cell::Cell;
mod browser;
mod model;
mod view;
pub(crate) use browser::home;
use model::*;
pub(crate) use view::view;
#[cfg(test)]
mod tests;

fn t(k: &str) -> &'static str {
    i18n::text(i18n::key(k))
}
#[derive(Default)]
pub(crate) struct State {
    seq: u64,
    visit: u64,
    pub(crate) focus_landing: bool,
    pub(crate) owner_failed: bool,
    pub(crate) host_unreachable: bool,
    mounted: bool,
    /// One-shot connected announcement, mounted only in the shell announcer
    /// after gate reconciliation (never alongside a card-local notice).
    connected: bool,
    delivered: Option<u64>,
    card_announced: bool,
    verify_info: u64,
    read: Cell<u64>,
    info_read: Cell<u64>,
    recovery_ticket: Option<u64>,
    empty: Option<bool>,
    available: Option<bool>,
    card: Option<Card>,
}
impl State {
    pub(crate) fn visible(&self) -> bool {
        self.card.is_some()
    }
    /// True when the shell's exclusive status chain reaches the connected
    /// branch (card-local notice must stay silent then to avoid a duplicate).
    pub(crate) fn shell_announces_connected(s: &AppState) -> bool {
        !matches!(
            s.route,
            Route::Memory
                | Route::Library
                | Route::Images
                | Route::Approvals
                | Route::Search
                | Route::Tasks
                | Route::Apps
                | Route::Artifact(_)
        ) && !s.editor.visible(&s.route)
    }
    pub(crate) fn connected_notice(&self) -> Option<&'static str> {
        self.connected.then(|| t("firstRun.connected"))
    }
    pub(crate) fn mark_connected_delivered(&mut self, tx: &mut Tx) {
        self.delivered = Some(tx.frame_id());
        tx.wake_after(std::time::Duration::ZERO);
    }
    pub(crate) fn begin_catalogue(&self) -> u64 {
        self.read.set(self.read.get() + 1);
        self.read.get()
    }
    pub(crate) fn accept_catalogue(&self, id: u64) -> bool {
        self.read.get() == id
    }
    pub(crate) fn begin_info(&self) -> u64 {
        self.info_read.set(self.info_read.get() + 1);
        self.info_read.get()
    }
    pub(crate) fn accept_info(&self, id: u64) -> bool {
        self.info_read.get() == id
    }
    fn current(&self, id: u64) -> bool {
        self.visible() && self.seq == id
    }
    fn reconcile(&mut self) -> bool {
        let show = self.empty == Some(true) && self.available == Some(false);
        if show == self.visible() {
            return false;
        }
        self.seq += 1;
        self.mounted = false;
        self.connected = false;
        self.delivered = None;
        self.card = show.then(Card::default);
        show
    }
}
// Mount can trigger several rebuilds inside one Runtime::frame. Only a
// subsequent frame may remove the delivered node from the accessibility tree.
pub(crate) fn poll(s: &mut AppState, _: f64, tx: &mut Tx) -> bool {
    let share_changed = s.share.poll(tx);
    if s.first_run.delivered.is_some_and(|frame| frame != tx.frame_id()) {
        s.first_run.delivered = None;
        s.first_run.connected = false;
        return true;
    }
    share_changed
}
pub(crate) fn destination(s: &mut AppState) {
    let old = &s.first_run;
    s.first_run = State {
        seq: old.seq + 1,
        visit: old.visit + 1,
        read: Cell::new(old.begin_catalogue()),
        info_read: Cell::new(old.begin_info()),
        ..Default::default()
    };
    if s.route == Route::Home {
        s.chat.restore_landing_draft();
    }
    home(s);
}
#[cfg(any(test, target_arch = "wasm32"))]
fn settle_owner(s: &mut AppState, visit: u64, raw: Option<&str>) -> bool {
    if s.route != Route::Home || s.first_run.visit != visit { return false; }
    let bound = raw.is_some_and(|body| crate::chat_screen::draft_store::bind_me(s, body));
    // Binding a different identity already started a fresh visit.
    if s.first_run.visit == visit { s.first_run.owner_failed = !bound; }
    true
}
pub(crate) fn retry_owner(s: &mut AppState) {
    if s.route == Route::Home && std::mem::take(&mut s.first_run.owner_failed) {
        browser::verify_owner(s);
    }
}
fn sync(s: &mut AppState) {
    if s.first_run.reconcile() {
        dispatch(s, Action::Load);
    }
}
pub(crate) fn catalogue(s: &mut AppState, empty: bool) {
    s.first_run.empty = Some(empty);
    sync(s)
}
pub(crate) fn info(s: &mut AppState, v: Option<&Value>) {
    let reachable = v.is_some_and(|v| v["host"]["reachable"].as_bool() != Some(false));
    if s.route == Route::Home {
        if reachable && s.first_run.host_unreachable {
            // A failed catalogue read is not proof of an empty host.
            s.first_run.empty = None;
        }
        s.first_run.host_unreachable = !reachable;
        // Both the Home probe and provider verification publish accepted
        // info reads here. Only one timer may own the current read.
        let ticket = s.first_run.info_read.get();
        if reachable {
            s.first_run.recovery_ticket = None;
        } else if s.first_run.recovery_ticket != Some(ticket) {
            s.first_run.recovery_ticket = Some(ticket);
            browser::schedule_recovery(s, ticket);
        }
    } else {
        s.chat.provider_host(reachable)
    }
    s.first_run.available = v.filter(|_| reachable).map(|v| !rows(v, "models").is_empty());
    sync(s)
}
fn select(s: &mut AppState, p: usize, m: usize) {
    let Some(c) = s.first_run.card.as_mut() else {
        return;
    };
    if c.selection == Some((p, m))
        || c.providers
            .get(p)
            .and_then(|v| rows(v, "methods").get(m))
            .is_none()
    {
        return;
    }
    s.first_run.seq += 1;
    c.choose(Some((p, m)));
}
fn dispatch(s: &mut AppState, action: Action) {
    let Some(c) = s.first_run.card.as_mut() else {
        return;
    };
    if c.busy.is_some() {
        return;
    }
    let Some(request) = c.request(action) else {
        return;
    };
    c.busy = Some(action);
    c.error = None;
    c.invalid = None;
    if action == Action::Verify {
        c.notice = None;
    }
    if action == Action::Load {
        c.failed = false;
        c.loaded = false;
    }
    if action == Action::Verify {
        s.first_run.begin_catalogue();
    }
    if action == Action::Info {
        s.first_run.verify_info = s.first_run.begin_info();
    }
    s.first_run.seq += 1;
    browser::send(s, action, request);
}

// Only a single outstanding effect can settle. A manual action supersedes a
// timer or in-flight poll; if unsuccessful, pending attempts resume polling.
fn settle(s: &mut AppState, tx: &mut Tx, id: u64, action: Action, response: Option<FetchResponse>) -> bool {
    if !s.first_run.current(id) {
        return false;
    }
    s.first_run.seq += 1;
    let shell_announces = State::shell_announces_connected(s);
    let c = s.first_run.card.as_mut().unwrap();
    c.busy = None;
    let ok = response.as_ref().filter(|r| (200..300).contains(&r.status));
    let value = ok.and_then(|r| rune_json::parse_owned(&r.body).ok());
    let mut next = None;
    match action {
        Action::Load | Action::Badges => {
            if let Some(v) = value {
                c.replace_providers(v.as_array().unwrap_or_else(|| rows(&v, "providers")).to_vec());
                c.failed = false;
            } else if action == Action::Load {
                c.failed = true;
            }
            c.loaded = true;
        }
        Action::Verify => {
            if let Some(models) = ok.and_then(|r| crate::models_screen::models_from(r.status, &r.body)) {
                let empty = models.is_empty();
                // Publish success only once: when the shell announcer will
                // deliver connected after reconciliation, the card stays quiet.
                s.first_run.card_announced = !empty && !shell_announces;
                c.notice = if empty {
                    Some(t("firstRun.noModelYet").into())
                } else if shell_announces {
                    None
                } else {
                    Some(t("firstRun.connected").into())
                };
                if s.route != Route::Home {
                    s.chat.provider_models(models)
                }
                s.first_run.empty = Some(empty);
                next = Some(Action::Info);
            } else {
                c.notice = Some(error(response.as_ref()).0);
                next = Some(Action::Badges);
            }
        }
        Action::Info => {
            let connected = s.first_run.empty == Some(false);
            if s.first_run.accept_info(s.first_run.verify_info) {
                info(s, value.as_ref());
            } else {
                sync(s);
            }
            s.first_run.connected = connected && !s.first_run.card_announced;
            if !s.first_run.visible() {
                // Landing handles autoFocus at mount; session composers may
                // remain disabled until their permissions settle.
                if s.route == Route::Home {
                    s.first_run.focus_landing = owns_focus(tx);
                } else if owns_focus(tx) {
                    tx.focus_when_shown("composer", false);
                }
                return true;
            }
            next = Some(Action::Badges);
        }
        _ => {
            if action == Action::Key && c.submitted == c.revision {
                c.key = TextEdit::new("").secure();
            }
            if ok.is_none() {
                let (message, invalid) = error(response.as_ref());
                c.error = Some(message);
                c.invalid = invalid.filter(|key| key == "key" || c.fields.iter().any(|f| f.key() == key));
                if action == Action::Poll {
                    c.phase = Phase::Failed;
                }
            } else {
                match action {
                    Action::Start => {
                        let attempt = value.unwrap_or_default()["attempt"].clone();
                        if string(&attempt, "id").is_empty() {
                            c.error = Some(t("firstRun.error.unknown").into());
                        } else {
                            c.attempt = attempt;
                            c.phase = Phase::Pending;
                            if owns_focus(tx) {
                                tx.focus("oauth-status", false);
                            }
                        }
                    }
                    Action::Cancel => {
                        c.reset_attempt();
                        if owns_focus(tx) {
                            tx.focus("oauth-start", false);
                        }
                    }
                    Action::Poll => match string(&value.unwrap_or_default(), "status") {
                        "pending" => {}
                        "complete" => c.phase = Phase::Complete,
                        status => {
                            c.phase = Phase::Failed;
                            c.error = Some(
                                t(if status == "expired" {
                                    "firstRun.oauth.expired"
                                } else {
                                    "firstRun.oauth.failed"
                                })
                                .into(),
                            );
                        }
                    },
                    Action::Complete => c.phase = Phase::Complete,
                    _ => {}
                }
            }
            if c.phase == Phase::Complete {
                c.error = None;
            }
            if c.error.is_some() {
                if owns_focus(tx) && !(action == Action::Poll && c.phase == Phase::Pending) {
                    let target = c.error_target();
                    if c.invalid.as_deref().is_some_and(|key| {
                        key == "key"
                            || c.fields.iter().any(|f| {
                                f.key() == key
                                    && rows(&f.spec, "options").is_empty()
                                    && string(&f.spec, "type") != "boolean"
                            })
                    }) {
                        tx.focus_in(target, "input", false);
                    } else {
                        tx.focus(target, false);
                    }
                }
            } else if c.phase == Phase::Complete || action == Action::Key {
                c.code = TextEdit::new("");
                next = Some(Action::Verify);
            }
        }
    }
    if let Some(action) = next {
        dispatch(s, action)
    } else if s.first_run.mounted
        && s.first_run
            .card
            .as_ref()
            .is_some_and(|c| c.phase == Phase::Pending)
    {
        browser::later(s)
    }
    true
}

fn owns_focus(tx: &Tx) -> bool {
    tx.focused().is_none_or(|key| {
        key == "input"
            || ["first-run-", "oauth-", "provider-"]
                .iter()
                .any(|prefix| key.starts_with(prefix))
    })
}
