//! Connectors settings section (migration M1, #165/#261), mirroring React's
//! `ConnectorsSettings` + `useConnectorGoogleStatus` and the Rune island in
//! `connectors.rs`: a read-only summary of the workspace's MCP servers. The
//! two reads are independent (`GET /api/apps`, `GET /api/auth/google/status`)
//! with separate latest-request guards; the apps Retry restarts both. The
//! last settled Google state is retained across failures; forbidden/
//! unsupported are terminal and never offered a retry. Sidecar rows follow
//! the Google state. Mutations stay on `/apps` (plain-href link only); no
//! Google login/disconnect/callback happens here. The header-copy island
//! seat is not ported (plain text, like `appearance_screen`).
//! Wiring: state at `state.settings.connectors`; `enter()` on route entry,
//! `spawn_load(state)` beside the Agents/Data spawns, `view` in the frame.
use crate::{
    app::AppState,
    app_router::{Route, SettingsSection},
    components::{
        button::{ButtonVariant, button, link},
        spinner::{SpinnerSize, spinner},
    },
    i18n,
    kit_adapter::kit_from_tokens,
    theme::Tokens,
};
use rune::{Cx, El, TextStyle, Tx, col, row, text};
#[cfg(any(test, target_arch = "wasm32"))]
use rune::rune_json::{self, Value};
use rune_kit::ControlSize;

const ROUTE: Route = Route::Settings(SettingsSection::Connectors);
const STATUS: &str = "connectors-status";
const GOOGLE_STATUS: &str = "connectors-google-announcement";
const RETRY: &str = "connectors-retry";
const GOOGLE_RETRY: &str = "connectors-google-retry";
const OPEN_APPS: &str = "connectors-open-apps";
const APPS_URL: &str = "/api/apps";
const GOOGLE_URL: &str = "/api/auth/google/status";
const APPS_LINK: &str = "/apps";
const BODY: TextStyle = TextStyle::new(14., 400.).lh(20.);
const SMALL: TextStyle = TextStyle::new(12., 400.).lh(17.);

/// The settings frame's heading key for Connectors, so arrival focus and the
/// retry settle land on the same element.
pub(crate) fn heading_key() -> &'static str {
    crate::settings_screen::heading_key(SettingsSection::Connectors)
}
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Server {
    name: String,
    title: String,
    status: String,
}
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct AppsData {
    available: bool,
    servers: Vec<Server>,
}
/// Google account state from a successful status read. The last settled
/// value is retained across failures, terminal ones included.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum GoogleState {
    Disconnected,
    Connected,
    NeedsAuth,
    NotConfigured,
}
impl GoogleState {
    #[cfg(any(test, target_arch = "wasm32"))]
    fn parse(value: &str) -> Option<Self> {
        match value {
            "disconnected" => Some(Self::Disconnected),
            "connected" => Some(Self::Connected),
            "needs_auth" => Some(Self::NeedsAuth),
            "not_configured" => Some(Self::NotConfigured),
            _ => None,
        }
    }
    fn note_key(self) -> Option<&'static str> {
        match self {
            Self::Disconnected | Self::NeedsAuth => Some("apps.google.sidecarSignInNote"),
            Self::NotConfigured => Some("apps.google.sidecarNotConfiguredNote"),
            Self::Connected => None,
        }
    }
}
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(crate) enum GooglePhase {
    #[default]
    Loading,
    Ready,
    Error,
    Forbidden,
    Unsupported,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum GoogleAction {
    Retry,
    Refresh,
}
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub(crate) enum AppsLoad {
    #[default]
    Loading,
    Ready(AppsData),
    Error,
}
/// Typed outcome of the Google status read: the wire state, the two terminal
/// classifications (403/`forbidden`, 501/`unsupported`, mirroring React's
/// `isForbidden`/`isUnsupported`), or a retryable error (401 included).
#[cfg(any(test, target_arch = "wasm32"))]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum GoogleOutcome {
    Ready(GoogleState),
    Forbidden,
    Unsupported,
    Error,
}
/// Parses `GET /api/apps`. Like Agents, a malformed server identity fails
/// the whole payload; like the island, an absent/empty title falls back to
/// the name and a missing `available` reads as unavailable.
#[cfg(any(test, target_arch = "wasm32"))]
pub(crate) fn apps_from(status: u16, body: &str) -> Option<AppsData> {
    if !(200..300).contains(&status) {
        return None;
    }
    let value = rune_json::parse_owned(body).ok()?;
    let _ = value.as_object()?;
    let servers = match value.get("servers") {
        None => Vec::new(),
        Some(items) => items.as_array()?.iter().map(|item| {
            let name = item.get("name")?.as_str()?;
            if name.is_empty() {
                return None;
            }
            let title = item.get("title").and_then(Value::as_str).filter(|t| !t.is_empty())
                .map(str::to_owned).unwrap_or_else(|| name.to_owned());
            let status = item.get("status").and_then(Value::as_str).unwrap_or_default();
            Some(Server { name: name.to_owned(), title, status: status.to_owned() })
        }).collect::<Option<Vec<_>>>()?,
    };
    let available = value.get("available").and_then(Value::as_bool).unwrap_or(false);
    Some(AppsData { available, servers })
}
/// Parses `GET /api/auth/google/status`. Only the `state` word crosses into
/// the view; `account`/`scopes` are ignored. A 2xx body without a canonical
/// state is a retryable error, never a guessed state.
#[cfg(any(test, target_arch = "wasm32"))]
pub(crate) fn google_from(status: u16, body: &str) -> GoogleOutcome {
    use GoogleOutcome::*;
    let value = rune_json::parse_owned(body).ok();
    if (200..300).contains(&status) {
        return match value.as_ref().and_then(|v| v.get("state")).and_then(Value::as_str)
            .and_then(GoogleState::parse) {
            Some(state) => Ready(state),
            None => Error,
        };
    }
    let code = value.as_ref().and_then(|v| v.get("error")).and_then(|e| e.get("code"))
        .and_then(Value::as_str);
    if status == 403 || code == Some("forbidden") {
        Forbidden
    } else if status == 501 || code == Some("unsupported") {
        Unsupported
    } else {
        Error
    }
}
#[derive(Default)]
pub struct ConnectorsState {
    apps: AppsLoad,
    google_state: Option<GoogleState>,
    google_status: GooglePhase,
    google_action: Option<GoogleAction>,
    apps_retrying: bool,
    google_retrying: bool,
    apps_request: u64,
    google_request: u64,
    #[cfg(any(test, target_arch = "wasm32"))]
    apps_started: std::cell::Cell<Option<u64>>,
    #[cfg(any(test, target_arch = "wasm32"))]
    google_started: std::cell::Cell<Option<u64>>,
}
impl ConnectorsState {
    /// Per-visit reset (React remounts the sub-view): both reads restart and
    /// any in-flight answer for the previous visit is stale.
    pub(crate) fn enter(&mut self) {
        *self = Self {
            apps_request: self.apps_request + 1,
            google_request: self.google_request + 1,
            ..Self::default()
        };
    }
    fn terminal_google(&self) -> bool {
        matches!(self.google_status, GooglePhase::Forbidden | GooglePhase::Unsupported)
    }
    fn has_sidecar(data: &AppsData) -> bool {
        data.servers.iter().any(|server| is_sidecar(&server.name))
    }
    #[cfg(any(test, target_arch = "wasm32"))]
    fn google_control_visible(&self) -> bool {
        self.google_action.is_some()
            && matches!(&self.apps, AppsLoad::Ready(data) if data.available && Self::has_sidecar(data))
    }
    #[cfg(any(test, target_arch = "wasm32"))]
    fn start_apps(&self) -> Option<u64> {
        (matches!(self.apps, AppsLoad::Loading)
            && self.apps_started.replace(Some(self.apps_request)) != Some(self.apps_request))
            .then_some(self.apps_request)
    }
    #[cfg(any(test, target_arch = "wasm32"))]
    fn start_google(&self) -> Option<u64> {
        (!self.terminal_google() && self.google_status == GooglePhase::Loading
            && self.google_started.replace(Some(self.google_request)) != Some(self.google_request))
            .then_some(self.google_request)
    }
    /// Starts a fresh Google read unless the settled phase is terminal. Used
    /// by the apps Retry, which may supersede a slow earlier read.
    fn restart_google(&mut self) -> bool {
        if self.terminal_google() {
            return false;
        }
        self.google_status = GooglePhase::Loading;
        self.google_request += 1;
        self.google_retrying = false;
        true
    }
    /// The Google-only retry: only with an offered action and no read in
    /// flight (React's `retryGoogle` guard).
    fn begin_google_retry(&mut self) -> bool {
        if self.google_action.is_none() || self.google_status == GooglePhase::Loading {
            return false;
        }
        self.restart_google() && {
            self.google_retrying = true;
            true
        }
    }
    #[cfg(any(test, target_arch = "wasm32"))]
    pub(crate) fn finish_apps(&mut self, request: u64, result: Option<AppsData>, tx: &mut Tx) -> bool {
        if request != self.apps_request || self.apps_started.get() != Some(request) {
            return false;
        }
        self.apps_started.set(None);
        self.apps = result.map_or(AppsLoad::Error, AppsLoad::Ready);
        if std::mem::take(&mut self.apps_retrying) {
            let target = if matches!(self.apps, AppsLoad::Error) { RETRY } else { heading_key() };
            settle(tx, target);
        }
        true
    }
    #[cfg(any(test, target_arch = "wasm32"))]
    pub(crate) fn finish_google(&mut self, request: u64, outcome: GoogleOutcome, tx: &mut Tx) -> bool {
        use GoogleOutcome::*;
        if request != self.google_request || self.google_started.get() != Some(request) {
            return false;
        }
        self.google_started.set(None);
        match outcome {
            // Keep the offered control mounted: a settled retry becomes
            // Refresh, a first success offers nothing. The last known state
            // survives every failure below.
            Ready(state) => {
                self.google_state = Some(state);
                self.google_status = GooglePhase::Ready;
                if self.google_action.is_some() {
                    self.google_action = Some(GoogleAction::Refresh);
                }
            }
            Forbidden => {
                self.google_status = GooglePhase::Forbidden;
                self.google_action = None;
            }
            Unsupported => {
                self.google_status = GooglePhase::Unsupported;
                self.google_action = None;
            }
            Error => {
                self.google_status = GooglePhase::Error;
                self.google_action = Some(GoogleAction::Retry);
            }
        }
        if std::mem::take(&mut self.google_retrying) {
            settle(tx, if self.google_control_visible() { GOOGLE_RETRY } else { heading_key() });
        }
        true
    }
    /// The live-region copy for the Google phase/state (React's
    /// `announcements` table); a ready phase without a state reads checking.
    fn announcement_key(&self) -> &'static str {
        match self.google_status {
            GooglePhase::Loading => "settings.connectorsGoogleChecking",
            GooglePhase::Error => "settings.connectorsGoogleStatusFailed",
            GooglePhase::Forbidden => "settings.connectorsGoogleStatusForbidden",
            GooglePhase::Unsupported => "settings.connectorsGoogleStatusUnsupported",
            GooglePhase::Ready => match self.google_state {
                Some(GoogleState::Connected) => "settings.connectorsGoogleStatusConnected",
                Some(GoogleState::Disconnected) => "settings.connectorsGoogleStatusDisconnected",
                Some(GoogleState::NeedsAuth) => "settings.connectorsGoogleStatusNeedsAuth",
                Some(GoogleState::NotConfigured) => "settings.connectorsGoogleStatusNotConfigured",
                None => "settings.connectorsGoogleChecking",
            },
        }
    }
}
#[cfg(any(test, target_arch = "wasm32"))]
fn settle(tx: &mut Tx, key: &str) {
    if matches!(tx.focused(), None | Some(STATUS) | Some(GOOGLE_STATUS)) {
        tx.focus(key, false);
    }
}
/// The apps Retry parks on the apps status region, then reloads both reads
/// (the Google read unless terminal) and settles displaced-only to the
/// restored Retry or the heading.
fn retry(state: &mut AppState, tx: &mut Tx) {
    if state.route != ROUTE {
        return;
    }
    let s = &mut state.settings.connectors;
    if !matches!(s.apps, AppsLoad::Error) {
        return;
    }
    s.apps = AppsLoad::Loading;
    s.apps_request += 1;
    s.apps_retrying = true;
    s.restart_google();
    tx.focus(STATUS, false);
    spawn_load(state);
}
/// The Google-only retry parks on the Google announcement region; settlement
/// returns displaced-only focus to the mounted control (or the heading).
fn retry_google(state: &mut AppState, tx: &mut Tx) {
    let started = state.route == ROUTE && state.settings.connectors.begin_google_retry();
    if started {
        tx.focus(GOOGLE_STATUS, false);
        spawn_load(state);
    }
}
#[cfg(not(target_arch = "wasm32"))]
pub(crate) fn spawn_load(_: &AppState) {}
#[cfg(target_arch = "wasm32")]
pub(crate) fn spawn_load(state: &AppState) {
    spawn_apps(state);
    spawn_google(state);
}
#[cfg(target_arch = "wasm32")]
fn fetch_get(url: &str) -> crate::bridge::FetchRequest {
    crate::bridge::FetchRequest { method: "GET".into(), url: url.into(), body: None }
}
#[cfg(target_arch = "wasm32")]
fn spawn_apps(state: &AppState) {
    if state.route != ROUTE {
        return;
    }
    let Some(handle) = state.handle.clone() else { return };
    let Some(request) = state.settings.connectors.start_apps() else { return };
    wasm_bindgen_futures::spawn_local(async move {
        let result = crate::bridge::fetch(&fetch_get(APPS_URL)).await.ok()
            .and_then(|r| apps_from(r.status, &r.body));
        handle.update_if(move |state, tx| {
            state.route == ROUTE && state.settings.connectors.finish_apps(request, result, tx)
        });
    });
}
#[cfg(target_arch = "wasm32")]
fn spawn_google(state: &AppState) {
    if state.route != ROUTE {
        return;
    }
    let Some(handle) = state.handle.clone() else { return };
    let Some(request) = state.settings.connectors.start_google() else { return };
    wasm_bindgen_futures::spawn_local(async move {
        let outcome = crate::bridge::fetch(&fetch_get(GOOGLE_URL)).await
            .map_or(GoogleOutcome::Error, |r| google_from(r.status, &r.body));
        handle.update_if(move |state, tx| {
            state.route == ROUTE && state.settings.connectors.finish_google(request, outcome, tx)
        });
    });
}
fn t(key: &str) -> &'static str {
    i18n::text(i18n::key(key))
}
/// Both host-owned Google sidecar name generations (contracts
/// `GOOGLE_SIDECAR_NAMES`).
fn is_sidecar(name: &str) -> bool {
    matches!(name, "gmail-mcp" | "calendar-mcp" | "openchat-gmail" | "openchat-calendar")
}
fn status_label(status: &str) -> &'static str {
    match status {
        "connected" => "search.status.connected",
        "pending" => "search.status.pending",
        "needs_auth" => "search.status.needsAuth",
        "failed" => "search.status.failed",
        "disabled" => "search.status.disabled",
        "available" => "search.status.available",
        _ => "settings.connectorsUnknownStatus",
    }
}
fn server_status_key(server: &Server, google_state: Option<GoogleState>) -> &'static str {
    if is_sidecar(&server.name) {
        match google_state {
            Some(GoogleState::Connected) => status_label(&server.status),
            Some(_) => "search.status.needsAuth",
            None => "settings.connectorsUnknownStatus",
        }
    } else {
        status_label(&server.status)
    }
}
fn server_note_key(server: &Server, google_state: Option<GoogleState>) -> Option<&'static str> {
    is_sidecar(&server.name).then_some(google_state).flatten().and_then(GoogleState::note_key)
}
fn server_row(server: &Server, google_state: Option<GoogleState>, tokens: &Tokens, index: usize) -> El {
    let badge = row().key(format!("connector-status-{index}")).px(8.).py(2.)
        .radius(tokens.radius_full()).border(1., tokens.border_strong()).shrink_by(0.)
        .child(text(t(server_status_key(server, google_state)))
            .key(format!("connector-status-label-{index}")).font(SMALL)
            .color(tokens.text_secondary()));
    let mut card = col().key(format!("connector-{index}")).test_id("connector-row")
        .role("listitem").w_full().gap(4.).px(12.).py(8.).radius(12.)
        .border(1., tokens.border_subtle()).fill(tokens.bg_surface())
        .child(row().key(format!("connector-row-{index}")).w_full().items_center().gap(8.)
            .child(text(server.title.clone()).key(format!("connector-title-{index}"))
                .min_w(0.).grow(1.).truncate().font(BODY).color(tokens.text_primary()))
            .child(badge));
    if let Some(note) = server_note_key(server, google_state) {
        card = card.child(text(t(note)).key("connector-google-note")
            .test_id("connector-google-note").wrap().w_full().font(SMALL)
            .color(tokens.text_muted()));
    }
    card
}
pub fn view(state: &AppState, cx: &mut Cx<AppState>) -> El {
    let tokens = Tokens::resolve(state.dark(cx.system_dark()));
    let kit = kit_from_tokens(tokens);
    let s = &state.settings.connectors;
    let heading = heading_key();
    let muted = |key: &str| text(t(key)).wrap_anywhere().font(BODY).color(tokens.text_muted());
    let mut root = col().key("settings-connectors").test_id("settings-connectors")
        .w_full().gap(24.)
        .child(col().key("connectors-header").w_full().gap(4.)
            .child(text(t("settings.navConnectors")).key(heading).test_id(heading)
                .role("heading").level(2).focusable(true).tab_index(-1).wrap_anywhere()
                .font(TextStyle::new(20., 600.).lh(30.)).color(tokens.text_primary()))
            .child(muted("settings.connectorsDescription").key("connectors-description")))
        .child(text("").key(STATUS).test_id(STATUS).role("status").focusable(true)
            .tab_index(-1).min_h(20.).font(BODY).color(tokens.text_muted()))
        .child(text(t(s.announcement_key())).key(GOOGLE_STATUS).test_id(GOOGLE_STATUS)
            .role("status").focusable(true).tab_index(-1).min_h(20.).wrap_anywhere()
            .font(BODY).color(tokens.text_muted()));
    // Plain href navigation: Kit activates `/apps` itself (sidebar precedent).
    let open_apps = |tokens: &Tokens, kit: &rune_kit::Kit| link(tokens, kit, ButtonVariant::Ghost,
        ControlSize::Small, t("settings.connectorsOpenApps"), APPS_LINK, OPEN_APPS, false,
        None::<fn(&mut AppState, &mut Tx)>).test_id(OPEN_APPS);
    root = match &s.apps {
        AppsLoad::Loading => root.child(row().items_center().gap(8.)
            .child(spinner(&tokens, &kit, SpinnerSize::Small, "connectors-spinner", false))
            .child(muted("apps.loading").key("connectors-loading-copy").role("status"))),
        AppsLoad::Error => root.child(col().key("connectors-error").w_full().gap(8.)
            .child(muted("apps.loadFailed").key("connectors-error-copy").role("alert")
                .color(tokens.danger()))
            .child(button(&tokens, &kit, ButtonVariant::Outline, ControlSize::Small,
                t("apps.retry"), RETRY, false, false, retry).test_id(RETRY))),
        AppsLoad::Ready(data) if !data.available =>
            root.child(muted("apps.unavailable").key("connectors-unavailable-copy")),
        AppsLoad::Ready(data) if data.servers.is_empty() => root
            .child(muted("apps.noServers").key("connectors-empty-copy"))
            .child(open_apps(&tokens, &kit)),
        AppsLoad::Ready(data) => {
            let mut list = col().key("connectors-list").role("list").w_full().gap(8.);
            for (index, server) in data.servers.iter().enumerate() {
                list = list.child(server_row(server, s.google_state, &tokens, index));
            }
            let mut content = root.child(list);
            if s.google_action.is_some() && ConnectorsState::has_sidecar(data) {
                let label = match s.google_action {
                    Some(GoogleAction::Refresh) => "settings.connectorsGoogleRefresh",
                    _ => "settings.connectorsGoogleRetry",
                };
                content = content.child(button(&tokens, &kit, ButtonVariant::Outline,
                    ControlSize::Small, t(label), GOOGLE_RETRY,
                    s.google_status == GooglePhase::Loading, false, retry_google)
                    .test_id(GOOGLE_RETRY));
            }
            content.child(open_apps(&tokens, &kit))
        }
    };
    root
}
#[cfg(test)]
#[path = "connectors_screen_tests.rs"]
mod tests;
