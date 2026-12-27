//! The Connectors settings sub-view as a Rune island (#165): a read-only
//! summary of the workspace's MCP servers. React keeps the `/apps` fetch and
//! owns the route; the island renders the status and reports retry/navigation
//! back as `openchat-connectors-change` events.

use rune::rune_json::{self, Value};
use rune::tok::type_;
use rune::{Cx, El, col, el, row, text};
use rune_i18n::Key;

use crate::i18n;
use crate::theme::Tokens;

/// One MCP server row, already flattened by the host.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Server {
    pub name: String,
    pub title: String,
    pub status: String,
}

/// Google account state supplied by the best-effort host request.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum GoogleState {
    Disconnected,
    Connected,
    NeedsAuth,
    NotConfigured,
}

impl GoogleState {
    fn parse(value: &str) -> Option<Self> {
        match value {
            "disconnected" => Some(Self::Disconnected),
            "connected" => Some(Self::Connected),
            "needs_auth" => Some(Self::NeedsAuth),
            "not_configured" => Some(Self::NotConfigured),
            _ => None,
        }
    }

    fn note_key(self) -> Option<Key> {
        match self {
            Self::Disconnected | Self::NeedsAuth => {
                Some(i18n::key("apps.google.sidecarSignInNote"))
            }
            Self::NotConfigured => Some(i18n::key("apps.google.sidecarNotConfiguredNote")),
            Self::Connected => None,
        }
    }
}

/// Typed props from the React host: the `/apps` load status and its payload.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct ConnectorsProps {
    /// `loading`, `ready` or `error`.
    pub status: String,
    pub available: bool,
    pub servers: Vec<Server>,
    /// `None` means Google status is unknown, denied or unsupported.
    pub google_state: Option<GoogleState>,
    /// Host request phase, including terminal `forbidden` and `unsupported`.
    pub google_status: String,
    /// Host keeps the control available after a transient failure.
    pub google_retry_available: bool,
    /// Once the first Retry recovers, the mounted control becomes Refresh.
    pub google_refresh_available: bool,
}

/// Decodes the props; unknown fields are ignored, missing ones default.
pub fn parse_props(json: &str) -> Result<ConnectorsProps, String> {
    let value = rune_json::parse_owned(json).map_err(|err| format!("invalid props JSON: {err}"))?;
    if value.as_object().is_none() {
        return Err("connectors props must be a JSON object".into());
    }
    let servers = value
        .get("servers")
        .and_then(Value::as_array)
        .map(|items| {
            items
                .iter()
                .filter_map(|item| {
                    let name = item.get("name").and_then(Value::as_str)?.to_owned();
                    let title = item
                        .get("title")
                        .and_then(Value::as_str)
                        .filter(|title| !title.is_empty())
                        .map(str::to_owned)
                        .unwrap_or_else(|| name.clone());
                    let status = item
                        .get("status")
                        .and_then(Value::as_str)
                        .unwrap_or_default()
                        .to_owned();
                    Some(Server {
                        name,
                        title,
                        status,
                    })
                })
                .collect()
        })
        .unwrap_or_default();
    Ok(ConnectorsProps {
        status: value
            .get("status")
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
            .unwrap_or("loading")
            .to_owned(),
        available: value
            .get("available")
            .and_then(Value::as_bool)
            .unwrap_or(false),
        servers,
        google_state: value
            .get("googleState")
            .and_then(Value::as_str)
            .and_then(GoogleState::parse),
        google_status: value
            .get("googleStatus")
            .and_then(Value::as_str)
            .filter(|status| {
                matches!(
                    *status,
                    "loading" | "ready" | "error" | "forbidden" | "unsupported"
                )
            })
            .unwrap_or("loading")
            .to_owned(),
        google_refresh_available: value
            .get("googleRefreshAvailable")
            .and_then(Value::as_bool)
            .unwrap_or(false),
        google_retry_available: value
            .get("googleRetryAvailable")
            .and_then(Value::as_bool)
            .unwrap_or(false),
    })
}

/// Island state: the props plus the host handle on wasm.
pub struct ConnectorsState {
    pub props: ConnectorsProps,
    /// Retries requested locally; the host answers with new props.
    pub retries: u32,
    /// Google-only retries requested from the host.
    pub google_retries: u32,
    #[cfg(target_arch = "wasm32")]
    host: rune::web::IslandHost,
}

impl ConnectorsState {
    #[cfg(target_arch = "wasm32")]
    pub(crate) fn from_host(host: rune::web::IslandHost, props: ConnectorsProps) -> Self {
        Self {
            props,
            retries: 0,
            google_retries: 0,
            host,
        }
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn from_props(props: ConnectorsProps) -> Self {
        Self {
            props,
            retries: 0,
            google_retries: 0,
        }
    }

    fn emit(&self, kind: &str, payload: Value) {
        #[cfg(target_arch = "wasm32")]
        crate::events::emit_action_event(&self.host, "openchat-connectors-change", kind, payload)
            .ok();
        #[cfg(not(target_arch = "wasm32"))]
        {
            let _ = (kind, payload);
        }
    }

    /// Asks the host to reload `/apps`.
    pub fn retry(&mut self) {
        self.retries += 1;
        self.emit("retry", Value::Object(Vec::new()));
    }

    /// Asks the React host to retry only the Google status request.
    pub fn retry_google(&mut self) {
        self.google_retries += 1;
        self.emit("retry-google", Value::Object(Vec::new()));
    }

    /// Asks the shell to open the full `/apps` surface.
    pub fn open_apps(&mut self) {
        self.emit(
            "navigate",
            Value::Object(vec![("path".into(), Value::String("/apps".into()))]),
        );
    }
}

#[cfg(target_arch = "wasm32")]
/// Applies host props and forces a redraw (see `appearance::apply_props`).
pub(crate) fn apply_props(state: &mut ConnectorsState, props: ConnectorsProps, tx: &mut rune::Tx) {
    state.props = props;
    tx.invalidate_memos_by_prefix("");
    tx.request_urgent_frame();
}

/// The catalog label for a host-reported server status.
fn status_label(status: &str) -> Key {
    match status {
        "connected" => i18n::key("search.status.connected"),
        "pending" => i18n::key("search.status.pending"),
        "needs_auth" => i18n::key("search.status.needsAuth"),
        "failed" => i18n::key("search.status.failed"),
        "disabled" => i18n::key("search.status.disabled"),
        "available" => i18n::key("search.status.available"),
        _ => i18n::key("settings.connectorsUnknownStatus"),
    }
}

fn is_google_sidecar(name: &str) -> bool {
    matches!(
        name,
        "gmail-mcp" | "calendar-mcp" | "openchat-gmail" | "openchat-calendar"
    )
}

fn google_sidecar_status(server: &Server, google_state: Option<GoogleState>) -> &str {
    if !is_google_sidecar(&server.name) {
        return &server.status;
    }
    match google_state {
        Some(GoogleState::Connected) => &server.status,
        Some(_) => "needs_auth",
        None => "unknown",
    }
}

fn google_sidecar_note(server: &Server, google_state: Option<GoogleState>) -> Option<Key> {
    is_google_sidecar(&server.name)
        .then_some(google_state)
        .flatten()
        .and_then(GoogleState::note_key)
}

fn action(t: &Tokens, key: &str, test_id: &str, label: Key) -> El {
    el().key(key)
        .test_id(test_id)
        .role("button")
        .label(i18n::text(label))
        .focusable(true)
        .focus_ring(2.0, 2.0, t.text_primary())
        .press_on_return()
        .min_h(44.0)
        .center()
        .px(12.0)
        .py(8.0)
        .radius(8.0)
        .fill(t.bg_surface())
        .hover_fill(t.bg_hover())
        .press_fill(t.bg_selected())
        .border(1.0, t.border_subtle())
        .child(
            text(i18n::text(label))
                .font(type_::LABEL)
                .color(t.text_primary()),
        )
}

fn server_row(server: &Server, google_state: Option<GoogleState>, t: &Tokens, index: usize) -> El {
    let mut content = col()
        .key(format!("connector-{index}"))
        .role("listitem")
        .test_id("connector-row")
        .w_full()
        .gap(4.0)
        .px(12.0)
        .py(8.0)
        .radius(12.0)
        .fill(t.bg_surface())
        .border(1.0, t.border_subtle())
        .child(
            row()
                .w_full()
                .gap(8.0)
                .center_y()
                .child(
                    text(server.title.clone())
                        .key(format!("connector-title-{index}"))
                        .font(type_::LABEL)
                        .color(t.text_primary())
                        .wrap_anywhere()
                        .shrink()
                        .min_w(0.0),
                )
                .child(
                    el().px(8.0)
                        .py(2.0)
                        .radius(999.0)
                        .border(1.0, t.border_strong())
                        .child(
                            text(i18n::text(status_label(google_sidecar_status(
                                server,
                                google_state,
                            ))))
                            .font(type_::LABEL)
                            .color(t.text_secondary()),
                        ),
                ),
        );
    if let Some(note) = google_sidecar_note(server, google_state) {
        content = content.child(
            text(i18n::text(note))
                .key("connector-google-note")
                .test_id("connector-google-note")
                .font(type_::BODY)
                .color(t.text_secondary())
                .wrap()
                .w_full(),
        );
    }
    content
}

fn body(state: &ConnectorsState, t: &Tokens) -> El {
    let p = &state.props;
    match p.status.as_str() {
        "loading" => col().key("connectors-loading").child(
            text(i18n::text(i18n::key("apps.loading")))
                .key("connectors-loading-copy")
                .role("status")
                .font(type_::BODY)
                .color(t.text_secondary()),
        ),
        "error" => col()
            .key("connectors-error")
            .gap(8.0)
            .child(
                text(i18n::text(i18n::key("apps.loadFailed")))
                    .key("connectors-error-copy")
                    .role("alert")
                    .font(type_::BODY)
                    .color(t.danger()),
            )
            .child(
                action(
                    t,
                    "connectors-retry",
                    "connectors-retry",
                    i18n::key("apps.retry"),
                )
                .on_press(|s: &mut ConnectorsState, _tx: &mut rune::Tx| s.retry()),
            ),
        _ if !p.available => col().key("connectors-unavailable").child(
            text(i18n::text(i18n::key("apps.unavailable")))
                .key("connectors-unavailable-copy")
                .font(type_::BODY)
                .color(t.text_secondary()),
        ),
        _ => {
            let mut content = col().key("connectors-content").w_full().gap(8.0);
            let failure = match p.google_status.as_str() {
                "error" => Some(i18n::key("settings.connectorsGoogleStatusFailed")),
                "forbidden" => Some(i18n::key("settings.connectorsGoogleStatusForbidden")),
                "unsupported" => Some(i18n::key("settings.connectorsGoogleStatusUnsupported")),
                _ => None,
            };
            if let Some(message) = failure {
                content = content.child(
                    col().key("connectors-google-error").gap(8.0).child(
                        text(i18n::text(message))
                            .key("connectors-google-error-copy")
                            .test_id("connectors-google-error-copy")
                            // Visible copy only: the host live region announces it.
                            .font(type_::BODY)
                            .color(t.text_secondary())
                            .wrap()
                            .w_full(),
                    ),
                );
            }
            if p.google_retry_available
                && !matches!(p.google_status.as_str(), "forbidden" | "unsupported")
                && p.servers
                    .iter()
                    .any(|server| is_google_sidecar(&server.name))
            {
                content = content.child(
                    action(
                        t,
                        "connectors-google-retry",
                        "connectors-google-retry",
                        if p.google_refresh_available && p.google_status != "error" {
                            i18n::key("settings.connectorsGoogleRefresh")
                        } else {
                            i18n::key("settings.connectorsGoogleRetry")
                        },
                    )
                    .on_press(|s: &mut ConnectorsState, _tx: &mut rune::Tx| s.retry_google()),
                );
            }
            if p.servers.is_empty() {
                content = content.child(
                    text(i18n::text(i18n::key("apps.noServers")))
                        .key("connectors-empty-copy")
                        .font(type_::BODY)
                        .color(t.text_secondary()),
                );
            } else {
                let mut list = col().key("connectors-list").role("list").w_full().gap(8.0);
                for (index, server) in p.servers.iter().enumerate() {
                    list = list.child(server_row(server, p.google_state, t, index));
                }
                content = content.child(list);
            }
            content.child(
                action(
                    t,
                    "connectors-open-apps",
                    "connectors-open-apps",
                    i18n::key("settings.connectorsOpenApps"),
                )
                .on_press(|s: &mut ConnectorsState, _tx: &mut rune::Tx| s.open_apps()),
            )
        }
    }
}

pub fn view(state: &ConnectorsState, cx: &mut Cx<ConnectorsState>) -> El {
    let t = Tokens::resolve(cx.system_dark());
    let [top, right, bottom, left] = cx.safe_area();
    col()
        .key("connectors-root")
        .w_full()
        .h_full()
        .gap(16.0)
        .pt(16.0 + top)
        .pr(16.0 + right)
        .pb(16.0 + bottom)
        .pl(16.0 + left)
        .fill(t.bg_app())
        .test_id("settings-connectors")
        .child(
            col()
                .key("connectors-header")
                .w_full()
                .gap(4.0)
                .child(
                    text(i18n::text(i18n::key("settings.navConnectors")))
                        .key("connectors-title")
                        .role("heading")
                        .font(type_::TITLE)
                        .color(t.text_primary()),
                )
                .child(
                    text(i18n::text(i18n::key("settings.connectorsDescription")))
                        .key("connectors-description")
                        .font(type_::BODY)
                        .color(t.text_secondary())
                        .wrap()
                        .w_full(),
                ),
        )
        .child(body(state, &t))
}

/// Sample data for the native runner.
#[cfg(not(target_arch = "wasm32"))]
fn demo_props() -> ConnectorsProps {
    ConnectorsProps {
        status: "ready".into(),
        available: true,
        servers: vec![
            Server {
                name: "gmail-mcp".into(),
                title: "Synthetic Gmail".into(),
                status: "connected".into(),
            },
            Server {
                name: "calendar-mcp".into(),
                title: "Synthetic Calendar".into(),
                status: "failed".into(),
            },
        ],
        google_state: None,
        google_status: "ready".into(),
        google_retry_available: false,
        google_refresh_available: false,
    }
}

#[cfg(not(target_arch = "wasm32"))]
fn demo_state() -> ConnectorsState {
    ConnectorsState::from_props(demo_props())
}

#[cfg(not(target_arch = "wasm32"))]
fn scene_unknown(state: &mut ConnectorsState) {
    state.props.google_state = None;
}

#[cfg(not(target_arch = "wasm32"))]
fn scene_connected(state: &mut ConnectorsState) {
    state.props.google_state = Some(GoogleState::Connected);
}

#[cfg(not(target_arch = "wasm32"))]
fn scene_disconnected(state: &mut ConnectorsState) {
    state.props.google_state = Some(GoogleState::Disconnected);
}

#[cfg(not(target_arch = "wasm32"))]
fn scene_needs_auth(state: &mut ConnectorsState) {
    state.props.google_state = Some(GoogleState::NeedsAuth);
}

#[cfg(not(target_arch = "wasm32"))]
fn scene_not_configured(state: &mut ConnectorsState) {
    state.props.google_state = Some(GoogleState::NotConfigured);
}

#[cfg(not(target_arch = "wasm32"))]
fn scene_google_status_error(state: &mut ConnectorsState) {
    state.props.google_state = Some(GoogleState::Connected);
    state.props.google_status = "error".into();
    state.props.google_retry_available = true;
}

#[cfg(not(target_arch = "wasm32"))]
const REVIEW_SCENES: &[(&str, fn(&mut ConnectorsState))] = &[
    ("unknown", scene_unknown),
    ("connected", scene_connected),
    ("disconnected", scene_disconnected),
    ("needs-auth", scene_needs_auth),
    ("not-configured", scene_not_configured),
    ("google-status-error", scene_google_status_error),
    ("google-status-forbidden", |state| {
        state.props.google_status = "forbidden".into();
    }),
    ("google-status-unsupported", |state| {
        state.props.google_status = "unsupported".into();
    }),
];

#[cfg(not(target_arch = "wasm32"))]
fn preview_spec() -> rune::AppSpec<ConnectorsState> {
    rune::AppSpec {
        scenes: REVIEW_SCENES,
        // SettingsLayout plus the page padding leave a 326×760 canvas at 390×760 outer.
        ..rune::AppSpec::new("OpenChat Connectors", (326.0, 760.0), demo_state, view)
    }
}

/// Native runner for local iteration on the Connectors view.
#[cfg(not(target_arch = "wasm32"))]
pub fn run_connectors() {
    rune::run(preview_spec());
}

#[cfg(test)]
#[path = "connectors_tests.rs"]
mod tests;
