//! Native Companion screen (`/agent/:companionId`, M4-3): the React
//! `CompanionPage` composition — resolve the BFF record from the shared
//! history companions read, then run the native chat transcript/composer
//! on the Companion's long-lived session under the companion header
//! cluster. The sidebar entry, profile popover, activity popover, pet
//! selection, create dialog and first-run onboarding share this state;
//! every completion is visit+sequence ticketed, so a stale load, poll,
//! save or create can never land after a companion/identity switch.
#![cfg_attr(not(any(test, target_arch = "wasm32")), allow(dead_code))]
use crate::{
    app::AppState,
    app_router::Route,
    bridge::FetchRequest,
    history::CompanionRecord,
    i18n::{self, Arg},
    pets_screen::PetEntry,
    theme::Tokens,
};
use rune::{El, TextEdit, TextStyle, Tx, row, text};
use rune_kit::ComboboxState;
use std::collections::HashMap;

mod activity;
mod browser;
mod dialogs;
mod entry;
mod model;
mod onboarding;
mod profile;
mod sprite;
mod view;
pub(crate) use dialogs::dialogs;
pub(crate) use entry::entry;
use model::*;
pub(crate) use view::{status, view};
#[cfg(test)]
mod tests;

fn t(key: &str) -> &'static str {
    i18n::text(i18n::key(key))
}
fn fmt(key: &str, args: &[(&str, Arg<'_>)]) -> String {
    i18n::format(i18n::key(key), args)
}
fn name_arg(name: &str) -> Arg<'_> {
    Arg::Text(name)
}

type Ticket = (u64, u64);

#[derive(Debug, Default, PartialEq)]
pub(super) enum PetsList {
    #[default]
    Loading,
    Ready(Vec<PetEntry>),
    Error,
}
#[derive(Debug, Default, PartialEq)]
pub(super) enum AgentsList {
    #[default]
    Loading,
    Ready(Vec<crate::agents_screen::AgentEntry>),
    Error,
}
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(super) enum ActivityStatus {
    #[default]
    Loading,
    Ready,
    Error,
}
#[derive(Default)]
pub(super) struct Activity {
    status: ActivityStatus,
    jobs: Vec<Job>,
    stale: bool,
    ready_ever: bool,
}
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(super) enum Panel {
    #[default]
    None,
    More,
    Profile,
}
#[derive(Clone, Copy, Default, PartialEq, Eq)]
pub(super) enum ProfileView {
    #[default]
    Menu,
    Confirm,
}
#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum ProfileAction {
    Pause,
    Resume,
    Freeze,
    Unfreeze,
    Delete,
}
pub(super) struct ProfileTicket {
    visit: u64,
    seq: u64,
    companion: String,
    version: String,
    action: ProfileAction,
}
pub(super) struct HeaderPauseTicket {
    visit: u64,
    seq: u64,
    menu_seq: u64,
    companion: String,
    paused_now: bool,
}
pub(super) struct CreateTicket {
    visit: u64,
    seq: u64,
    name: String,
    agent: Option<String>,
}
pub(super) struct OnboardTicket {
    visit: u64,
    seq: u64,
    name: String,
}
pub(super) struct PetTicket {
    visit: u64,
    seq: u64,
    companion: String,
    version: String,
    selected: String,
    nickname: String,
}
pub(super) struct SteerTicket {
    visit: u64,
    seq: u64,
    job: String,
    child: String,
    stop: bool,
    draft: Option<String>,
    label: String,
}
pub(super) struct ActivityTicket {
    visit: u64,
    seq: u64,
    silent: bool,
}
#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum Step {
    Intro,
    NameStep,
    Apps,
    Finish,
}

#[derive(Default)]
pub(crate) struct State {
    visit: u64,
    seq: u64,
    pets: PetsList,
    pets_ticket: Option<Ticket>,
    pets_started: bool,
    apps_available: Option<bool>,
    info_ticket: Option<Ticket>,
    info_started: bool,
    agents: AgentsList,
    agents_ticket: Option<Ticket>,
    agent_select: ComboboxState,
    create_agent: Option<String>,
    panel: Panel,
    profile_for: Option<String>,
    profile_header: bool,
    profile_return: Option<String>,
    profile_view: ProfileView,
    profile_ticket: Option<ProfileTicket>,
    profile_error: Option<&'static str>,
    header_pause: Option<HeaderPauseTicket>,
    header_pause_failed: bool,
    menu_seq: u64,
    activity_open: bool,
    activity: Activity,
    activity_ticket: Option<ActivityTicket>,
    expanded_job: Option<String>,
    confirming_stop: Option<String>,
    steer_drafts: HashMap<String, TextEdit>,
    steer_ticket: Option<SteerTicket>,
    steer_banner: Option<String>,
    steer_notice: String,
    counts_prev: Option<String>,
    counts_announcement: String,
    create_open: bool,
    create_return: Option<String>,
    create_name: TextEdit,
    create_name_error: Option<&'static str>,
    create_error: Option<&'static str>,
    create_ticket: Option<CreateTicket>,
    onboarding_open: bool,
    onboarding_return: Option<String>,
    onboarding_step: Step,
    onboarding_name: TextEdit,
    onboarding_ticket: Option<OnboardTicket>,
    onboarding_error: bool,
    pet_for: Option<String>,
    pet_return: Option<String>,
    pet_selected: String,
    pet_nickname: TextEdit,
    pet_ticket: Option<PetTicket>,
    pet_save_failed: bool,
    announcement: String,
    /// Set when arrival focus targeted `chat-heading` before the heading
    /// mounted (history still pending); delivered on settle, parked only.
    arrival_pending: bool,
}
impl Default for Step {
    fn default() -> Self {
        Self::Intro
    }
}
impl State {
    fn next_seq(&mut self) -> u64 {
        self.seq = self.seq.wrapping_add(1);
        self.seq
    }
    fn ticket(&mut self) -> (u64, u64) {
        (self.visit, self.next_seq())
    }
    pub(super) fn paused_for(&self, s: &AppState, record: &CompanionRecord) -> Option<bool> {
        s.history.session_paused(&record.session_id)
    }
    pub(super) fn waiting_for(&self, s: &AppState, record: &CompanionRecord) -> Option<bool> {
        s.approvals.waiting_for(&record.session_id)
    }
    pub(super) fn status_for(
        &self,
        s: &AppState,
        record: &CompanionRecord,
    ) -> Option<CompanionStatus> {
        companion_status(self.paused_for(s, record), self.waiting_for(s, record))
    }
    #[cfg(test)]
    pub(crate) fn announce(&mut self, message: &str) {
        self.announcement = message.into();
    }
}

pub(super) enum FetchJob {
    Pets(Ticket),
    Info(Ticket),
    Agents(Ticket),
    Activity(ActivityTicket),
    Create {
        ticket: CreateTicket,
        request: FetchRequest,
    },
    Onboard {
        ticket: OnboardTicket,
        request: FetchRequest,
    },
    PetSave {
        ticket: PetTicket,
        request: FetchRequest,
    },
    Profile {
        ticket: ProfileTicket,
        request: FetchRequest,
    },
    HeaderPause {
        ticket: HeaderPauseTicket,
        request: FetchRequest,
    },
    Steer {
        ticket: SteerTicket,
        request: FetchRequest,
    },
}
impl FetchJob {
    pub(super) fn request(&self) -> FetchRequest {
        match self {
            Self::Pets(_) => FetchRequest {
                method: "GET".into(),
                url: "/api/pets".into(),
                body: None,
            },
            Self::Info(_) => FetchRequest {
                method: "GET".into(),
                url: "/api/info".into(),
                body: None,
            },
            Self::Agents(_) => FetchRequest {
                method: "GET".into(),
                url: "/api/agents".into(),
                body: None,
            },
            Self::Activity(_) => FetchRequest {
                method: "GET".into(),
                url: "/api/jobs".into(),
                body: None,
            },
            Self::Create { request, .. }
            | Self::Onboard { request, .. }
            | Self::PetSave { request, .. }
            | Self::Profile { request, .. }
            | Self::HeaderPause { request, .. }
            | Self::Steer { request, .. } => request.clone(),
        }
    }
}

fn shell_route(route: &Route) -> bool {
    matches!(
        route,
        Route::Home
            | Route::Chat { .. }
            | Route::Companion(_)
            | Route::Approvals
            | Route::Search
            | Route::Tasks
            | Route::Memory
            | Route::Apps
            | Route::Library
            | Route::Images
    )
}

/// Route change (and mount): route-scoped chrome resets and in-flight
/// tickets stale out via the visit bump. The account-lifetime pets list
/// and apps pin survive, exactly like React's module stores.
pub(crate) fn destination(s: &mut AppState) {
    let old = std::mem::take(&mut s.companion);
    // Account-lifetime reads (pets/info/agents lists) survive route
    // changes like React's module stores, but their tickets do not: a
    // still-loading list is re-sent by `spawn_load` under the new visit.
    s.companion = State {
        visit: old.visit + 1,
        seq: old.seq,
        pets: old.pets,
        apps_available: old.apps_available,
        agents: old.agents,
        ..Default::default()
    };
    if shell_route(&s.route) {
        spawn_load(s);
    }
}

pub(crate) fn identity_boundary(s: &mut AppState) {
    // The sequence NEVER resets: a delayed completion from the previous
    // account must not collide with a fresh ticket's sequence (the visit
    // bump alone is not checked by every ticketed completion).
    s.companion = State {
        visit: s.companion.visit + 1,
        seq: s.companion.seq,
        ..Default::default()
    };
    destination(s);
}

/// Starts the account-lifetime reads the sidebar entry needs (pets for
/// sprites, `/api/info` for the onboarding apps step) once per identity.
pub(crate) fn spawn_load(s: &mut AppState) {
    if !shell_route(&s.route) {
        return;
    }
    if matches!(s.companion.pets, PetsList::Loading) && s.companion.pets_ticket.is_none() {
        s.companion.pets_started = true;
        let ticket = s.companion.ticket();
        s.companion.pets_ticket = Some(ticket);
        browser::send(s, FetchJob::Pets(ticket));
    }
    if s.companion.apps_available.is_none() && s.companion.info_ticket.is_none() {
        s.companion.info_started = true;
        let ticket = s.companion.ticket();
        s.companion.info_ticket = Some(ticket);
        browser::send(s, FetchJob::Info(ticket));
    }
}

/// Arms the deferred arrival-focus delivery: `navigate`/`arrival_focus`
/// request `chat-heading` before history settles (only the loading
/// surface is mounted then), so the request is replayed on settle.
pub(crate) fn arm_arrival_focus(s: &mut AppState) {
    s.companion.arrival_pending = true;
}

/// After a settled history read on `/agent/:id`: enter the resolved
/// session in the shared chat state (drafts park/restore by session id
/// inside `ChatState::enter`), mirror its paused flag for the composer
/// guard, kick the transcript load, and start the activity read the
/// header control mounts with. A pending arrival-focus request is
/// delivered first — but only from a parked position (focus nowhere or
/// already on the heading), never over a user-chosen element.
pub(crate) fn on_history_settled(s: &mut AppState, tx: &mut Tx) {
    let Route::Companion(id) = &s.route else {
        return;
    };
    let id = id.clone();
    if s.companion.arrival_pending {
        s.companion.arrival_pending = false;
        if parked(tx, &["chat-heading", "companion-page-missing-heading"]) {
            if s.history.companion(&id).is_some() {
                tx.focus("chat-heading", false);
            } else if !s.history.companions_failed {
                tx.focus("companion-page-missing-heading", false);
            }
        }
    }
    let Some(record) = s.history.companion(&id).cloned() else {
        // Resolution settled without an actionable record (failed or
        // unknown companion): tear down any chat session/stream bound
        // during the pending interval so nothing stays active under a
        // route that never resolved.
        crate::chat_screen::clear_session(s);
        return;
    };
    s.chat.enter(&record.session_id, None);
    s.chat.set_known_paused(
        s.history
            .session_paused(&record.session_id)
            .unwrap_or(false),
    );
    if s.companion.activity_ticket.is_none()
        && s.companion.activity.status == ActivityStatus::Loading
    {
        activity::begin(s, false);
    }
    crate::chat_screen::spawn_load(s);
}

/// Outside-pointer dismissal for an inline panel (React's
/// outside-pointerdown close): a passive press observer on the panel
/// element (Rune Kit's non-blocking popover pattern) closes via `close`
/// when the press lands outside the panel bounds, unless the picked
/// stack contains an excluded key (the panel's trigger, whose own press
/// toggles). The press itself still passes through to its target.
pub(super) fn outside_press<F>(el: El, excluded: &[&str], close: F) -> El
where
    F: Fn(&mut AppState, &mut Tx, Option<String>) + 'static,
{
    let excluded: std::rc::Rc<[String]> =
        excluded.iter().map(|k| (*k).to_owned()).collect::<Vec<_>>().into();
    let close = std::rc::Rc::new(close);
    el.on_any_press(move |_s: &mut AppState, _btn, p, tx| {
        if p.x >= 0.0 && p.y >= 0.0 && p.x <= p.w && p.y <= p.h {
            tx.live_only();
            return;
        }
        // Snapshot focus NOW (pre-press): the deferred pick callback runs
        // after the press moved focus, so dismissal discipline (restore
        // only from parked-inside) must key off this value.
        let focused_at_press = tx.focused().map(str::to_owned);
        let excluded = std::rc::Rc::clone(&excluded);
        let close = std::rc::Rc::clone(&close);
        tx.elements_at(p.window_x, p.window_y, move |s, stack, tx| {
            let hits_excluded = stack.iter().any(|picked| {
                excluded.iter().any(|key| {
                    picked.key() == Some(key.as_str())
                        || picked.path().split('/').any(|seg| seg == key.as_str())
                })
            });
            if hits_excluded {
                tx.live_only();
                return;
            }
            close(s, tx, focused_at_press);
        });
    })
}

fn line(_tokens: &Tokens, value: impl Into<String>, color: rune::Color, font: TextStyle) -> El {
    text(value.into()).wrap_anywhere().font(font).color(color)
}

fn badge(tokens: &Tokens, key: &str, label: &str, show: bool) -> El {
    let mut node = row()
        .key(key)
        .px(6.)
        .py(2.)
        .radius(8.)
        .border(1., tokens.border_subtle());
    if show {
        node = node.child(
            text(label.to_owned())
                .font(TextStyle::new(12., 400.).lh(17.))
                .color(tokens.text_secondary()),
        );
    } else {
        node = node.size(2., 2.).a11y_hidden();
    }
    node
}

fn error_line(tokens: &Tokens, key: &'static str) -> El {
    text(t(key))
        .key("companion-profile-error")
        .test_id("companion-profile-error")
        .role("alert")
        .wrap_anywhere()
        .font(TextStyle::new(12., 400.).lh(17.))
        .color(tokens.danger())
}

fn parked(tx: &Tx, keys: &[&str]) -> bool {
    tx.focused().is_none_or(|key| keys.contains(&key))
}
fn restore(tx: &mut Tx, target: &Option<String>, parked_keys: &[&str]) {
    if parked(tx, parked_keys) {
        if let Some(target) = target {
            tx.focus(target.clone(), false);
        }
    }
}
