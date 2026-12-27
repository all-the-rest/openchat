//! The Notifications settings sub-view as a Rune island (#165). The push
//! state and browser APIs stay in React (`usePushSettings`); the island renders
//! the state and reports switch/retry intents as `openchat-notifications-change`.

use rune::rune_json::{self, Value};
use rune::tok::type_;
use rune::{Cx, El, col, el, row, text};
use rune_i18n::Key;

use crate::i18n;
use crate::theme::Tokens;

/// Typed props from the React host.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct NotificationsProps {
    /// `loading`, `off`, `on`, `denied`, `error` or `unsupported`.
    pub mode: String,
    pub turns: bool,
    pub automations: bool,
    pub permissions: bool,
    /// Empty, `load` or `update`.
    pub error: String,
    /// Empty, `unsupported` or `notConfigured`.
    pub unsupported: String,
}

impl Default for NotificationsProps {
    fn default() -> Self {
        Self {
            mode: "loading".into(),
            turns: true,
            automations: true,
            permissions: true,
            error: String::new(),
            unsupported: String::new(),
        }
    }
}

fn text_field(value: &Value, name: &str) -> String {
    value
        .get(name)
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_owned()
}

fn flag(value: &Value, name: &str) -> bool {
    value.get(name).and_then(Value::as_bool).unwrap_or(true)
}

/// Decodes the props; unknown fields are ignored, missing ones default.
pub fn parse_props(json: &str) -> Result<NotificationsProps, String> {
    let value = rune_json::parse_owned(json).map_err(|err| format!("invalid props JSON: {err}"))?;
    if value.as_object().is_none() {
        return Err("notifications props must be a JSON object".into());
    }
    Ok(NotificationsProps {
        mode: match text_field(&value, "mode").as_str() {
            "" => "loading".to_owned(),
            mode => mode.to_owned(),
        },
        turns: flag(&value, "turns"),
        automations: flag(&value, "automations"),
        permissions: flag(&value, "permissions"),
        error: text_field(&value, "error"),
        unsupported: text_field(&value, "unsupported"),
    })
}

impl NotificationsProps {
    fn busy(&self) -> bool {
        self.mode == "loading"
    }

    fn on(&self) -> bool {
        self.mode == "on"
    }

    fn denied(&self) -> bool {
        self.mode == "denied"
    }

    fn unsupported(&self) -> bool {
        self.mode == "unsupported"
    }

    fn controls_disabled(&self) -> bool {
        self.busy() || self.denied() || self.unsupported()
    }
}

/// Island state: the props plus the intent the user triggered.
pub struct NotificationsState {
    pub props: NotificationsProps,
    /// `(action, category)` of the last press, for native tests.
    pub last: Option<(String, String)>,
    #[cfg(target_arch = "wasm32")]
    host: rune::web::IslandHost,
}

impl NotificationsState {
    #[cfg(target_arch = "wasm32")]
    pub(crate) fn from_host(host: rune::web::IslandHost, props: NotificationsProps) -> Self {
        Self { props, last: None, host }
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn from_props(props: NotificationsProps) -> Self {
        Self { props, last: None }
    }

    fn emit(&mut self, action: &str, category: Option<&str>) {
        self.last = Some((action.to_owned(), category.unwrap_or_default().to_owned()));
        #[cfg(target_arch = "wasm32")]
        {
            crate::events::emit_action_event(
                &self.host,
                "openchat-notifications-change",
                action,
                event_payload(category),
            )
            .ok();
        }
    }

    pub fn toggle_master(&mut self) {
        if self.props.controls_disabled() {
            return;
        }
        self.emit("master", None);
    }

    pub fn toggle_category(&mut self, category: &str) {
        if self.props.controls_disabled() || !self.props.on() {
            return;
        }
        self.emit("category", Some(category));
    }

    pub fn retry(&mut self) {
        self.emit("retry", None);
    }
}

#[cfg(any(target_arch = "wasm32", test))]
fn event_payload(category: Option<&str>) -> Value {
    match category {
        Some(category) => Value::Object(vec![(
            "category".into(),
            Value::String(category.to_owned()),
        )]),
        None => Value::Object(Vec::new()),
    }
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn apply_props(
    state: &mut NotificationsState,
    props: NotificationsProps,
    tx: &mut rune::Tx,
) {
    state.props = props;
    tx.invalidate_memos_by_prefix("");
    tx.request_urgent_frame();
}

fn switch(
    t: &Tokens,
    test_id: &str,
    label: Key,
    checked: bool,
    disabled: bool,
    busy: bool,
    on_press: impl Fn(&mut NotificationsState) + 'static,
) -> El {
    let mut control = el()
        .key(test_id)
        .test_id(test_id)
        .role("switch")
        .label(i18n::text(label))
        .checked(checked)
        .size(44.0, 24.0)
        .radius(12.0)
        .center_y()
        .px(4.0)
        .fill(if checked {
            t.accent()
        } else if disabled {
            t.bg_hover()
        } else {
            t.border_subtle()
        });
    if disabled {
        // Announce the unavailable state to assistive technology; the press
        // handler stays off either way.
        control = control.disabled(true);
    } else {
        control = control
            .focusable(true)
            .press_on_return()
            .on_press(move |s: &mut NotificationsState, _tx: &mut rune::Tx| on_press(s));
    }
    if busy {
        control = control.busy(true);
    }
    control.child(
        el()
            .key("knob")
            .size(16.0, 16.0)
            .radius(8.0)
            // Travel inside the 44x24 track with its 4 px padding.
            .ml(if checked { 20.0 } else { 0.0 })
            .fill(t.bg_app()),
    )
}

fn row_body(
    t: &Tokens,
    key: &str,
    test_id: &str,
    label: Key,
    description: Key,
    control: El,
    indented: bool,
) -> El {
    let mut line = row()
        .key(key)
        .w_full()
        .gap(16.0)
        .center_y()
        .py(12.0);
    if indented {
        line = line.pl(16.0);
    }
    line.child(
        col()
            .key(format!("{key}-text"))
            .w(260.0)
            .gap(4.0)
            .child(text(i18n::text(label)).font(type_::LABEL).color(t.text_primary()))
            .child(
                text(i18n::text(description))
                    .font(type_::BODY)
                    .color(t.text_secondary()),
            ),
    )
    .child(control.test_id(test_id))
}

pub fn view(state: &NotificationsState, cx: &mut Cx<NotificationsState>) -> El {
    let t = Tokens::resolve(cx.system_dark());
    let p = &state.props;
    let [top, right, bottom, left] = cx.safe_area();
    let mut root = col()
        .w_full()
        .h_full()
        .gap(12.0)
        .pt(16.0 + top)
        .pr(16.0 + right)
        .pb(16.0 + bottom)
        .pl(16.0 + left)
        .fill(t.bg_app())
        .test_id("notifications-settings")
        .child(
            text(i18n::text(i18n::key("notifications.title")))
                .key("notifications-title")
                .role("heading")
                .font(type_::TITLE)
                .color(t.text_primary()),
        )
        .child(
            text(i18n::text(i18n::key("notifications.description")))
                .key("notifications-description")
                .font(type_::BODY)
                .color(t.text_secondary()),
        );

    if p.unsupported() {
        root = root.child(
            el()
                .key("notifications-unsupported")
                .test_id("notifications-unsupported")
                .child(
                    text(i18n::text(i18n::key(if p.unsupported == "notConfigured" {
                        "notifications.notConfigured"
                    } else {
                        "notifications.unsupported"
                    })))
                    .font(type_::BODY)
                    .color(t.text_secondary()),
                ),
        );
    } else {
        root = root
            .child(row_body(
                &t,
                "notifications-master-row",
                "notifications-master",
                i18n::key("notifications.master"),
                i18n::key("notifications.masterDescription"),
                switch(
                    &t,
                    "notifications-master",
                    i18n::key("notifications.master"),
                    p.on(),
                    p.controls_disabled(),
                    p.busy(),
                    |s| s.toggle_master(),
                ),
                false,
            ))
            .child(row_body(
                &t,
                "notifications-turns-row",
                "notifications-category-turns",
                i18n::key("notifications.turns"),
                i18n::key("notifications.turnsDescription"),
                switch(
                    &t,
                    "notifications-category-turns",
                    i18n::key("notifications.turns"),
                    p.turns,
                    p.controls_disabled() || !p.on(),
                    p.busy(),
                    |s| s.toggle_category("turns"),
                ),
                true,
            ))
            .child(row_body(
                &t,
                "notifications-automations-row",
                "notifications-category-automations",
                i18n::key("notifications.automations"),
                i18n::key("notifications.automationsDescription"),
                switch(
                    &t,
                    "notifications-category-automations",
                    i18n::key("notifications.automations"),
                    p.automations,
                    p.controls_disabled() || !p.on(),
                    p.busy(),
                    |s| s.toggle_category("automations"),
                ),
                true,
            ))
            .child(row_body(
                &t,
                "notifications-permissions-row",
                "notifications-category-permissions",
                i18n::key("notifications.permissions"),
                i18n::key("notifications.permissionsDescription"),
                switch(
                    &t,
                    "notifications-category-permissions",
                    i18n::key("notifications.permissions"),
                    p.permissions,
                    p.controls_disabled() || !p.on(),
                    p.busy(),
                    |s| s.toggle_category("permissions"),
                ),
                true,
            ));
    }

    if p.denied() {
        root = root.child(
            el()
                .key("notifications-denied")
                .test_id("notifications-denied")
                .child(
                    text(i18n::text(i18n::key("notifications.denied")))
                        .font(type_::BODY)
                        .color(t.danger()),
                ),
        );
    }

    if !p.error.is_empty() {
        root = root.child(
            row()
                .key("notifications-error")
                .test_id("notifications-error")
                .gap(12.0)
                .center_y()
                .child(
                    text(i18n::text(i18n::key(if p.error == "load" {
                        "notifications.loadFailed"
                    } else {
                        "notifications.error"
                    })))
                    .font(type_::BODY)
                    .color(t.danger()),
                )
                .child(
                    el()
                        .key("notifications-retry")
                        .test_id("notifications-retry")
                        .role("button")
                        .label(i18n::text(i18n::key("notifications.retry")))
                        .focusable(true)
                        .press_on_return()
                        .px(12.0)
                        .py(6.0)
                        .radius(8.0)
                        .fill(t.bg_surface())
                        .border(1.0, t.border_subtle())
                        .on_press(|s: &mut NotificationsState, _tx: &mut rune::Tx| s.retry())
                        .child(
                            text(i18n::text(i18n::key("notifications.retry")))
                                .font(type_::LABEL)
                                .color(t.text_primary()),
                        ),
                ),
        );
    }

    if !p.unsupported() {
        root = root.child(
            text(i18n::text(i18n::key("notifications.backgroundHint")))
                .key("notifications-background-hint")
                .font(type_::BODY)
                .color(t.text_secondary()),
        );
    }

    root
}

/// Native runner for local iteration on the Notifications view.
#[cfg(not(target_arch = "wasm32"))]
fn demo_state() -> NotificationsState {
    NotificationsState::from_props(NotificationsProps {
        mode: "on".into(),
        ..NotificationsProps::default()
    })
}

#[cfg(not(target_arch = "wasm32"))]
pub fn run_notifications() {
    rune::run(rune::AppSpec::new(
        "OpenChat Notifications",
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

    fn on_state() -> NotificationsState {
        NotificationsState::from_props(NotificationsProps {
            mode: "on".into(),
            ..NotificationsProps::default()
        })
    }

    fn app() -> rune::App<NotificationsState> {
        rune::App::new(rune::AppSpec::new("OpenChat", SIZE, on_state, view))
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
        let parsed = parse_props(r#"{"mode":"on","turns":false,"error":"update","unsupported":""}"#)
            .unwrap();
        assert_eq!(parsed.mode, "on");
        assert!(!parsed.turns);
        assert!(parsed.automations);
        assert_eq!(parsed.error, "update");
        assert_eq!(parse_props("{}").unwrap(), NotificationsProps::default());
        assert!(parse_props("[]").is_err());
    }

    #[test]
    fn view_renders_the_switch_contract() {
        let mut rt: Runtime<NotificationsState> = app().headless_runtime(SIZE, Env::new(true, 1.0));
        rt.frame(0.0);
        let tree = rt.accessibility_json();
        for key in [
            "notifications-master",
            "notifications-category-turns",
            "notifications-category-automations",
            "notifications-category-permissions",
        ] {
            assert!(by_key(&tree, key).is_some(), "{key} is in the tree");
        }
    }

    #[test]
    fn unsupported_hides_the_switches() {
        let mut rt: Runtime<NotificationsState> = rune::App::new(rune::AppSpec::new(
            "OpenChat",
            SIZE,
            || {
                NotificationsState::from_props(NotificationsProps {
                    mode: "unsupported".into(),
                    unsupported: "notConfigured".into(),
                    ..NotificationsProps::default()
                })
            },
            view,
        ))
        .headless_runtime(SIZE, Env::new(true, 1.0));
        rt.frame(0.0);
        let tree = rt.accessibility_json();
        assert!(by_key(&tree, "notifications-unsupported").is_some());
        assert!(by_key(&tree, "notifications-master").is_none());
    }

    #[test]
    fn disabled_switches_ignore_presses() {
        let mut rt: Runtime<NotificationsState> = rune::App::new(rune::AppSpec::new(
            "OpenChat",
            SIZE,
            || {
                NotificationsState::from_props(NotificationsProps {
                    mode: "denied".into(),
                    ..NotificationsProps::default()
                })
            },
            view,
        ))
        .headless_runtime(SIZE, Env::new(true, 1.0));
        rt.frame(0.0);
        rt.click("notifications-master");
        rt.frame(DT);
        assert_eq!(rt.state.last, None);
    }

    #[test]
    fn presses_report_the_intent() {
        let mut rt: Runtime<NotificationsState> = app().headless_runtime(SIZE, Env::new(true, 1.0));
        rt.frame(0.0);
        rt.click("notifications-master");
        rt.frame(DT);
        assert_eq!(rt.state.last, Some(("master".into(), String::new())));
        rt.click("notifications-category-turns");
        rt.frame(DT);
        assert_eq!(
            rt.state.last,
            Some(("category".into(), "turns".into()))
        );
    }

    #[test]
    fn emitted_values_use_the_action_payload_contract() {
        assert_eq!(
            crate::events::action_event_value("category", event_payload(Some("turns"))).unwrap(),
            Value::Object(vec![
                ("action".into(), Value::String("category".into())),
                (
                    "payload".into(),
                    Value::Object(vec![("category".into(), Value::String("turns".into()))])
                ),
            ])
        );
        for action in ["master", "retry"] {
            assert_eq!(
                crate::events::action_event_value(action, event_payload(None)).unwrap(),
                Value::Object(vec![
                    ("action".into(), Value::String(action.into())),
                    ("payload".into(), Value::Object(Vec::new())),
                ])
            );
        }
    }
}
