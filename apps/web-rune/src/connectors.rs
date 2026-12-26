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

/// Typed props from the React host: the `/apps` load status and its payload.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct ConnectorsProps {
    /// `loading`, `ready` or `error`.
    pub status: String,
    pub available: bool,
    pub servers: Vec<Server>,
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
                    Some(Server { name, title, status })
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
        available: value.get("available").and_then(Value::as_bool).unwrap_or(false),
        servers,
    })
}

/// Island state: the props plus the host handle on wasm.
pub struct ConnectorsState {
    pub props: ConnectorsProps,
    /// Retries requested locally; the host answers with new props.
    pub retries: u32,
    #[cfg(target_arch = "wasm32")]
    host: rune::web::IslandHost,
}

impl ConnectorsState {
    #[cfg(target_arch = "wasm32")]
    pub(crate) fn from_host(host: rune::web::IslandHost, props: ConnectorsProps) -> Self {
        Self {
            props,
            retries: 0,
            host,
        }
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn from_props(props: ConnectorsProps) -> Self {
        Self { props, retries: 0 }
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

fn action(t: &Tokens, key: &str, test_id: &str, label: Key) -> El {
    el()
        .key(key)
        .test_id(test_id)
        .role("button")
        .label(i18n::text(label))
        .focusable(true)
        .press_on_return()
        .px(12.0)
        .py(8.0)
        .radius(8.0)
        .fill(t.bg_surface())
        .border(1.0, t.border_subtle())
        .child(text(i18n::text(label)).font(type_::LABEL).color(t.text_primary()))
}

fn server_row(server: &Server, t: &Tokens, index: usize) -> El {
    row()
        .key(format!("connector-{index}"))
        .test_id("connector-row")
        .w_full()
        .gap(8.0)
        .center_y()
        .px(12.0)
        .py(8.0)
        .radius(12.0)
        .fill(t.bg_surface())
        .border(1.0, t.border_subtle())
        .child(
            text(server.title.clone())
                .font(type_::LABEL)
                .color(t.text_primary()),
        )
        .child(
            el()
                .px(8.0)
                .py(2.0)
                .radius(999.0)
                .border(1.0, t.border_strong())
                .child(
                    text(i18n::text(status_label(&server.status)))
                        .font(type_::LABEL)
                        .color(t.text_secondary()),
                ),
        )
}

fn body(state: &ConnectorsState, t: &Tokens) -> El {
    let p = &state.props;
    match p.status.as_str() {
        "loading" => col()
            .key("connectors-loading")
            .child(
                text(i18n::text(i18n::key("apps.loading")))
                    .font(type_::BODY)
                    .color(t.text_muted()),
            ),
        "error" => col()
            .key("connectors-error")
            .gap(8.0)
            .child(
                text(i18n::text(i18n::key("apps.loadFailed")))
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
                .font(type_::BODY)
                .color(t.text_muted()),
        ),
        _ => {
            let mut list = col().key("connectors-list").w_full().gap(8.0);
            if p.servers.is_empty() {
                list = list.child(
                    text(i18n::text(i18n::key("apps.noServers")))
                        .font(type_::BODY)
                        .color(t.text_muted()),
                );
            } else {
                for (index, server) in p.servers.iter().enumerate() {
                    list = list.child(server_row(server, t, index));
                }
            }
            list.child(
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
                        .font(type_::BODY)
                        .color(t.text_muted()),
                ),
        )
        .child(
            // Like the React view, this is an empty live region used for focus
            // and announcements; the body below carries the visible message.
            el()
                .key("connectors-status")
                .test_id("connectors-status")
                .role("status")
                .w_full()
                .py(4.0),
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
                name: "github".into(),
                title: "GitHub".into(),
                status: "connected".into(),
            },
            Server {
                name: "files".into(),
                title: "Files".into(),
                status: "needs_auth".into(),
            },
        ],
    }
}

#[cfg(not(target_arch = "wasm32"))]
fn demo_state() -> ConnectorsState {
    ConnectorsState::from_props(demo_props())
}

/// Native runner for local iteration on the Connectors view.
#[cfg(not(target_arch = "wasm32"))]
pub fn run_connectors() {
    rune::run(rune::AppSpec::new(
        "OpenChat Connectors",
        (390.0, 760.0),
        demo_state,
        view,
    ));
}

#[cfg(test)]
mod tests {
    use super::*;
    use rune::{Env, Runtime};

    const SIZE: (f32, f32) = (390.0, 760.0);
    const DT: f64 = 1.0 / 60.0;

    fn ready() -> ConnectorsProps {
        ConnectorsProps {
            status: "ready".into(),
            available: true,
            servers: vec![
                Server {
                    name: "github".into(),
                    title: "GitHub".into(),
                    status: "connected".into(),
                },
                Server {
                    name: "files".into(),
                    title: "Files".into(),
                    status: "needs_auth".into(),
                },
            ],
        }
    }

    fn ready_state() -> ConnectorsState {
        ConnectorsState::from_props(ready())
    }

    fn error_state() -> ConnectorsState {
        ConnectorsState::from_props(ConnectorsProps {
            status: "error".into(),
            ..ConnectorsProps::default()
        })
    }

    fn app() -> rune::App<ConnectorsState> {
        rune::App::new(rune::AppSpec::new("OpenChat", SIZE, ready_state, view))
    }

    fn by_key<'a>(node: &'a Value, key: &str) -> Option<&'a Value> {
        if node.get("key").and_then(Value::as_str) == Some(key) {
            return Some(node);
        }
        node.get("children")?
            .as_array()?
            .iter()
            .find_map(|child| by_key(child, key))
    }

    #[test]
    fn props_parse_with_defaults() {
        let parsed = parse_props(
            r#"{"status":"ready","available":true,"servers":[{"name":"github","status":"connected"}]}"#,
        )
        .unwrap();
        assert_eq!(parsed.status, "ready");
        assert!(parsed.available);
        assert_eq!(parsed.servers.len(), 1);
        assert_eq!(parsed.servers[0].name, "github");
        // No title: the name is the display label.
        assert_eq!(parsed.servers[0].title, "github");
        // An empty title from the host is the same as a missing one.
        let empty = parse_props(r#"{"servers":[{"name":"files","title":"","status":"connected"}]}"#).unwrap();
        assert_eq!(empty.servers[0].title, "files");
        assert_eq!(parse_props("{}").unwrap().status, "loading");
        assert!(parse_props("[]").is_err());
    }

    #[test]
    fn ready_lists_servers_with_their_status() {
        let mut rt: Runtime<ConnectorsState> = app().headless_runtime(SIZE, Env::new(true, 1.0));
        rt.frame(0.0);
        let tree = rt.accessibility_json();
        let github = by_key(&tree, "connector-0").expect("first server row");
        assert!(github.to_string().contains("GitHub"));
        assert!(github.to_string().contains("Connected"));
        let files = by_key(&tree, "connector-1").expect("second server row");
        assert!(files.to_string().contains("Needs auth"));
    }

    #[test]
    fn error_offers_retry_and_retry_is_reported() {
        let mut rt: Runtime<ConnectorsState> = rune::App::new(rune::AppSpec::new(
            "OpenChat",
            SIZE,
            error_state,
            view,
        ))
        .headless_runtime(SIZE, Env::new(true, 1.0));
        rt.frame(0.0);
        let tree = rt.accessibility_json();
        assert!(by_key(&tree, "connectors-retry").is_some());
        rt.click("connectors-retry");
        rt.frame(DT);
        assert_eq!(rt.state.retries, 1);
    }
}
