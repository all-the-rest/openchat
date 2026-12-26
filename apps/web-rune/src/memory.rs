//! The shared-memory switch as a Rune island (#165). The BFF round-trip and the
//! translated announcement stay in React (`useMemorySettings`); the island
//! renders the state and reports intents as `openchat-memory-change`.
//! `/settings/agents` stays React-owned.

use rune::rune_json::{self, Value};
use rune::tok::type_;
use rune::{Cx, El, col, el, row, text};

use crate::i18n;
use crate::theme::Tokens;

/// Typed props from the React host.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct MemoryProps {
    /// `loading`, `ready`, `unsupported` or `error`.
    pub status: String,
    pub shared: bool,
    pub busy: bool,
    pub save_failed: bool,
    /// The saved note, already translated by the host.
    pub announcement: String,
}

fn field(value: &Value, name: &str) -> String {
    value
        .get(name)
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_owned()
}

fn flag(value: &Value, name: &str) -> bool {
    value.get(name).and_then(Value::as_bool).unwrap_or(false)
}

pub fn parse_props(raw: &str) -> Result<MemoryProps, String> {
    let value: Value = rune_json::parse_owned(raw).map_err(|err| err.to_string())?;
    if !matches!(value, Value::Object(_)) {
        return Err("memory props must be an object".into());
    }
    Ok(MemoryProps {
        status: field(&value, "status"),
        shared: flag(&value, "shared"),
        busy: flag(&value, "busy"),
        save_failed: flag(&value, "saveFailed"),
        announcement: field(&value, "announcement"),
    })
}

pub struct MemoryState {
    pub props: MemoryProps,
    /// `(action, payload)` of the last press, for native tests.
    pub last: Option<(String, String)>,
    #[cfg(target_arch = "wasm32")]
    host: rune::web::IslandHost,
}

impl MemoryState {
    #[cfg(target_arch = "wasm32")]
    pub(crate) fn from_host(host: rune::web::IslandHost, props: MemoryProps) -> Self {
        Self {
            props,
            last: None,
            host,
        }
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn from_props(props: MemoryProps) -> Self {
        Self { props, last: None }
    }

    fn emit(&mut self, action: &str, payload: &str) {
        self.last = Some((action.to_owned(), payload.to_owned()));
        #[cfg(target_arch = "wasm32")]
        {
            let mut fields = Vec::new();
            if !payload.is_empty() {
                fields.push(("value".into(), Value::String(payload.to_owned())));
            }
            crate::events::emit_action_event(
                &self.host,
                "openchat-memory-change",
                action,
                Value::Object(fields),
            )
            .ok();
        }
    }

    /// The switch is the intent: the host sends the opposite of the stored
    /// value back through the BFF and re-renders from its answer.
    pub fn toggle_shared(&mut self) {
        if self.props.busy || self.props.status != "ready" {
            return;
        }
        let next = if self.props.shared { "false" } else { "true" };
        self.emit("toggle-shared", next);
    }

    pub fn retry(&mut self) {
        self.emit("retry", "");
    }

    pub fn open_archive(&mut self) {
        self.emit("open-archive", "");
    }
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn apply_props(state: &mut MemoryState, props: MemoryProps, tx: &mut rune::Tx) {
    state.props = props;
    tx.invalidate_memos_by_prefix("");
    tx.request_urgent_frame();
}

fn switch(t: &Tokens, checked: bool, busy: bool) -> El {
    let mut control = el()
        .key("memory-settings-shared")
        .test_id("memory-settings-shared")
        .role("switch")
        .label(i18n::text(i18n::key("settings.memorySharedLabel")))
        .checked(checked)
        .w(44.0)
        .h(24.0)
        .px(4.0)
        .radius(12.0)
        .center_y()
        .fill(if checked { t.accent() } else { t.bg_app() })
        .border(1.0, if checked { t.accent() } else { t.border_subtle() });
    if busy {
        control = control.disabled(true).busy(true);
    } else {
        control = control
            .focusable(true)
            .press_on_return()
            .on_press(|s: &mut MemoryState, _tx: &mut rune::Tx| s.toggle_shared());
    }
    control.child(
        el()
            .key("knob")
            .size(16.0, 16.0)
            .radius(8.0)
            // Travel inside the 44x24 track: 44 - 2*4 padding - 2*1 border
            // - 16 knob = 18.
            .ml(if checked { 18.0 } else { 0.0 })
            .fill(t.bg_app()),
    )
}

pub fn view(state: &MemoryState, cx: &mut Cx<MemoryState>) -> El {
    let t = Tokens::resolve(cx.system_dark());
    let p = &state.props;
    let [top, right, bottom, left] = cx.safe_area();
    let mut root = col()
        .w_full()
        .h_full()
        .gap(8.0)
        .pt(16.0 + top)
        .pr(16.0 + right)
        .pb(16.0 + bottom)
        .pl(16.0 + left)
        .fill(t.bg_app())
        .key("memory-settings")
        .test_id("memory-settings")
        .child(
            text(i18n::text(i18n::key("settings.memoryHeading")))
                .key("memory-heading")
                .role("heading")
                .font(type_::TITLE)
                .color(t.text_primary()),
        )
        .child(
            text(i18n::text(i18n::key("settings.memoryDescription")))
                .font(type_::BODY)
                .color(t.text_muted()),
        )
        .child(
            text(p.announcement.clone())
                .key("memory-status")
                .test_id("memory-settings-status")
                .role("status")
                .font(type_::BODY)
                .color(t.text_muted()),
        );

    if p.status == "loading" {
        root = root.child(
            text(i18n::text(i18n::key("settings.loading")))
                .key("memory-loading")
                .font(type_::BODY)
                .color(t.text_muted()),
        );
    } else if p.status == "unsupported" {
        root = root.child(
            text(i18n::text(i18n::key("settings.memoryUnsupported")))
                .key("memory-unsupported")
                .test_id("memory-settings-unsupported")
                .font(type_::BODY)
                .color(t.text_muted()),
        );
    } else if p.status == "error" {
        root = root
            .child(
                text(i18n::text(i18n::key("settings.memoryLoadFailed")))
                    .key("memory-load-failed")
                    .test_id("memory-settings-load-failed")
                    .role("alert")
                    .font(type_::BODY)
                    .color(t.danger()),
            )
            .child(
                el()
                    .key("memory-settings-retry")
                    .test_id("memory-settings-retry")
                    .role("button")
                    .label(i18n::text(i18n::key("approvals.retry")))
                    .px(12.0)
                    .py(6.0)
                    .radius(8.0)
                    .fill(t.accent())
                    .focusable(true)
                    .press_on_return()
                    .on_press(|s: &mut MemoryState, _tx: &mut rune::Tx| s.retry())
                    .child(
                        text(i18n::text(i18n::key("approvals.retry")))
                            .font(type_::LABEL)
                            .color(t.text_inverse()),
                    ),
            );
    } else {
        root = root
            .child(
                row()
                    .key("memory-shared-row")
                    .gap(12.0)
                    .center_y()
                    .child(switch(&t, p.shared, p.busy))
                    .child(
                        text(i18n::text(i18n::key("settings.memorySharedLabel")))
                            .font(type_::BODY)
                            .color(t.text_primary()),
                    ),
            );
        if p.save_failed {
            root = root.child(
                text(i18n::text(i18n::key("settings.memorySaveFailed")))
                    .key("memory-save-failed")
                    .test_id("memory-settings-save-failed")
                    .role("alert")
                    .font(type_::BODY)
                    .color(t.danger()),
            );
        }
        root = root.child(
            text(i18n::text(i18n::key("settings.memorySharedHint")))
                .font(type_::BODY)
                .color(t.text_muted()),
        );
    }

    root.child(
        el()
            .key("memory-settings-archive")
            .test_id("memory-settings-archive")
            .role("link")
            .label(i18n::text(i18n::key("settings.memoryArchiveLink")))
            .focusable(true)
            .press_on_return()
            .on_press(|s: &mut MemoryState, _tx: &mut rune::Tx| s.open_archive())
            .child(
                text(i18n::text(i18n::key("settings.memoryArchiveLink")))
                    .font(type_::BODY)
                    .color(t.accent()),
            ),
    )
}

#[cfg(not(target_arch = "wasm32"))]
fn demo_state() -> MemoryState {
    MemoryState::from_props(MemoryProps {
        status: "ready".into(),
        shared: true,
        ..MemoryProps::default()
    })
}

#[cfg(not(target_arch = "wasm32"))]
pub fn run_memory() {
    rune::run(rune::AppSpec::new(
        "OpenChat Memory",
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

    fn ready_state() -> MemoryState {
        MemoryState::from_props(MemoryProps {
            status: "ready".into(),
            shared: true,
            ..MemoryProps::default()
        })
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
        let parsed =
            parse_props(r#"{"status":"ready","shared":true,"busy":false,"saveFailed":true}"#)
                .unwrap();
        assert_eq!(parsed.status, "ready");
        assert!(parsed.shared);
        assert!(parsed.save_failed);
        assert_eq!(parse_props("{}").unwrap(), MemoryProps::default());
        assert!(parse_props("[]").is_err());
    }

    #[test]
    fn view_renders_the_switch_contract() {
        let mut rt: Runtime<MemoryState> =
            rune::App::new(rune::AppSpec::new("OpenChat", SIZE, ready_state, view))
                .headless_runtime(SIZE, Env::new(true, 1.0));
        rt.frame(0.0);
        let tree = rt.accessibility_json();
        for key in [
            "memory-settings",
            "memory-status",
            "memory-settings-shared",
            "memory-settings-archive",
        ] {
            assert!(by_key(&tree, key).is_some(), "{key} is in the tree");
        }
    }

    #[test]
    fn the_switch_reports_the_opposite_value() {
        let mut rt: Runtime<MemoryState> =
            rune::App::new(rune::AppSpec::new("OpenChat", SIZE, ready_state, view))
                .headless_runtime(SIZE, Env::new(true, 1.0));
        rt.frame(0.0);
        rt.click("memory-settings-shared");
        rt.frame(DT);
        assert_eq!(rt.state.last, Some(("toggle-shared".into(), "false".into())));
        rt.click("memory-settings-archive");
        rt.frame(DT);
        assert_eq!(rt.state.last, Some(("open-archive".into(), String::new())));
    }

    #[test]
    fn unsupported_and_save_failed_states_are_rendered() {
        let mut rt: Runtime<MemoryState> = rune::App::new(rune::AppSpec::new(
            "OpenChat",
            SIZE,
            || {
                MemoryState::from_props(MemoryProps {
                    status: "unsupported".into(),
                    ..MemoryProps::default()
                })
            },
            view,
        ))
        .headless_runtime(SIZE, Env::new(true, 1.0));
        rt.frame(0.0);
        let tree = rt.accessibility_json();
        assert!(by_key(&tree, "memory-unsupported").is_some());

        let mut rt: Runtime<MemoryState> = rune::App::new(rune::AppSpec::new(
            "OpenChat",
            SIZE,
            || {
                MemoryState::from_props(MemoryProps {
                    status: "ready".into(),
                    save_failed: true,
                    ..MemoryProps::default()
                })
            },
            view,
        ))
        .headless_runtime(SIZE, Env::new(true, 1.0));
        rt.frame(0.0);
        let tree = rt.accessibility_json();
        assert!(by_key(&tree, "memory-save-failed").is_some());
    }

    #[test]
    fn a_busy_switch_ignores_presses() {
        let mut rt: Runtime<MemoryState> = rune::App::new(rune::AppSpec::new(
            "OpenChat",
            SIZE,
            || {
                MemoryState::from_props(MemoryProps {
                    status: "ready".into(),
                    shared: true,
                    busy: true,
                    ..MemoryProps::default()
                })
            },
            view,
        ))
        .headless_runtime(SIZE, Env::new(true, 1.0));
        rt.frame(0.0);
        rt.click("memory-settings-shared");
        rt.frame(DT);
        assert_eq!(rt.state.last, None);
    }

    #[test]
    fn failed_load_offers_retry() {
        let mut rt: Runtime<MemoryState> = rune::App::new(rune::AppSpec::new(
            "OpenChat",
            SIZE,
            || {
                MemoryState::from_props(MemoryProps {
                    status: "error".into(),
                    ..MemoryProps::default()
                })
            },
            view,
        ))
        .headless_runtime(SIZE, Env::new(true, 1.0));
        rt.frame(0.0);
        rt.click("memory-settings-retry");
        rt.frame(DT);
        assert_eq!(rt.state.last, Some(("retry".into(), String::new())));
    }
}
