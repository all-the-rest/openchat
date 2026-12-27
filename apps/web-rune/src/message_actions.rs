//! The per-message action row as a Rune island (#165, #261). The host keeps
//! the clipboard, the action handlers and the i18n catalogue; the island
//! renders the actions the host allows and emits one intent per press as
//! `openchat-message-actions-change`.
//!
//! Every visible string arrives precomputed, because the island cannot see the
//! React catalogue. The copied announcement stays in the island: its status
//! node is mounted from the first frame and only its text changes, so screen
//! readers hear the update - a live region inserted together with its text is
//! commonly not announced at all. The host still owns the copied state and
//! passes the localized string in.

use rune::rune_json::{self, Value};
use rune::tok::type_;
use rune::{Cx, El, el, row, text};

use crate::theme::Tokens;

/// The change event the React host listens for.
pub const CHANGE_EVENT: &str = "openchat-message-actions-change";

/// One action the row can offer. The host decides which ones apply.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Action {
    Copy,
    Continue,
    Retry,
    Edit,
    Branch,
}

impl Action {
    pub fn id(self) -> &'static str {
        match self {
            Action::Copy => "copy",
            Action::Continue => "continue",
            Action::Retry => "retry",
            Action::Edit => "edit",
            Action::Branch => "branch",
        }
    }

    fn parse(value: &str) -> Option<Action> {
        match value {
            "copy" => Some(Action::Copy),
            "continue" => Some(Action::Continue),
            "retry" => Some(Action::Retry),
            "edit" => Some(Action::Edit),
            "branch" => Some(Action::Branch),
            _ => None,
        }
    }
}

/// One rendered action: the intent id and its accessible name in the active
/// locale.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ActionItem {
    pub action: Action,
    pub label: String,
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct MessageActionsProps {
    /// Trailing alignment for user messages; leading for assistant ones.
    pub align_end: bool,
    /// In render order; an absent action is simply not rendered.
    pub actions: Vec<ActionItem>,
    /// The branch count line, already pluralized and formatted by the host.
    pub branch_count_text: Option<String>,
    /// The polite live-region text: non-empty only right after a copy.
    pub copied_text: String,
}

fn non_empty(value: &Value, name: &str, context: &str) -> Result<String, String> {
    value
        .get(name)
        .and_then(Value::as_str)
        .filter(|text| !text.is_empty())
        .map(str::to_owned)
        .ok_or_else(|| format!("{context} needs a non-empty `{name}`"))
}

fn action_item(item: &Value) -> Result<ActionItem, String> {
    if !matches!(item, Value::Object(_)) {
        return Err("message action must be an object".into());
    }
    let id = item
        .get("id")
        .and_then(Value::as_str)
        .ok_or("message action needs a string `id`")?;
    let action = Action::parse(id).ok_or_else(|| format!("unknown message action `{id}`"))?;
    Ok(ActionItem { action, label: non_empty(item, "label", "message action")? })
}

fn optional_text(value: &Value, name: &str, context: &str) -> Result<Option<String>, String> {
    match value.get(name) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(text)) if !text.is_empty() => Ok(Some(text.clone())),
        Some(_) => Err(format!("{context} `{name}` must be a non-empty string or null")),
    }
}

pub fn parse_props(raw: &str) -> Result<MessageActionsProps, String> {
    let value: Value = rune_json::parse_owned(raw).map_err(|err| err.to_string())?;
    if !matches!(value, Value::Object(_)) {
        return Err("message actions props must be an object".into());
    }
    let align = match value.get("align") {
        Some(align) => align.as_str().ok_or("message actions `align` must be a string")?,
        None => return Err("message actions needs `align`".into()),
    };
    let align_end = match align {
        "start" => false,
        "end" => true,
        other => {
            return Err(format!(
                "message actions `align` must be start or end, got `{other}`"
            ));
        }
    };
    let actions = match value.get("actions") {
        Some(Value::Array(items)) => {
            let mut actions: Vec<ActionItem> = Vec::with_capacity(items.len());
            for item in items {
                let parsed = action_item(item)?;
                if actions.iter().any(|existing| existing.action == parsed.action) {
                    return Err(format!("duplicate message action `{}`", parsed.action.id()));
                }
                actions.push(parsed);
            }
            actions
        }
        Some(_) => return Err("message actions `actions` must be an array".into()),
        None => return Err("message actions needs `actions`".into()),
    };
    let branch_count_text = optional_text(&value, "branchCountText", "message actions")?;
    let copied_text = match value.get("copiedText") {
        None | Some(Value::Null) => String::new(),
        Some(Value::String(text)) => text.clone(),
        Some(_) => return Err("message actions `copiedText` must be a string".into()),
    };
    Ok(MessageActionsProps { align_end, actions, branch_count_text, copied_text })
}

/// The validated intent exactly as the React host receives it.
pub fn action_detail(action: Action) -> Value {
    crate::events::action_event_value(action.id(), Value::Object(Vec::new()))
        .expect("static message-action event is valid")
}

pub struct MessageActionsState {
    pub props: MessageActionsProps,
    /// The last emitted intent, for the native tests (the wasm host dispatches
    /// it as a DOM event instead).
    pub last: Option<Value>,
    #[cfg(target_arch = "wasm32")]
    host: rune::web::IslandHost,
}

impl MessageActionsState {
    #[cfg(target_arch = "wasm32")]
    pub(crate) fn from_host(host: rune::web::IslandHost, props: MessageActionsProps) -> Self {
        Self { props, last: None, host }
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn from_props(props: MessageActionsProps) -> Self {
        Self { props, last: None }
    }

    pub fn press(&mut self, action: Action) {
        let detail = action_detail(action);
        self.last = Some(detail.clone());
        #[cfg(target_arch = "wasm32")]
        crate::events::emit_action_event(
            &self.host,
            CHANGE_EVENT,
            action.id(),
            Value::Object(Vec::new()),
        )
        .ok();
    }
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn apply_props(state: &mut MessageActionsState, props: MessageActionsProps, tx: &mut rune::Tx) {
    state.props = props;
    tx.invalidate_memos_by_prefix("");
    tx.request_urgent_frame();
}

fn button(item: &ActionItem, t: &Tokens) -> El {
    let action = item.action;
    let mut root = el()
        .key(format!("message-action-{}", action.id()))
        .role("button")
        .label(item.label.clone())
        .focusable(true)
        .press_on_return()
        .h(24.0)
        .center()
        .radius(t.radius_sm())
        .hover_fill(t.bg_hover())
        .on_press(move |s: &mut MessageActionsState, _tx: &mut rune::Tx| s.press(action));
    if action == Action::Copy {
        // The React control was an icon-only square with an accessible name:
        // the glyph stays decorative and the name comes from `label`.
        root = root.w(24.0).child(
            text("⧉")
                .a11y_hidden()
                .font(type_::LABEL)
                .color(t.text_muted()),
        );
    } else {
        root = root.px(8.0).child(
            text(item.label.clone())
                .font(type_::LABEL)
                .color(t.text_primary()),
        );
    }
    root
}

pub fn view(state: &MessageActionsState, cx: &mut Cx<MessageActionsState>) -> El {
    let t = Tokens::resolve(cx.system_dark());
    let mut root = row().w_full().h_full().center_y().gap(4.0).fill(t.bg_app());
    if state.props.align_end {
        root = root.justify_end();
    }
    for item in &state.props.actions {
        root = root.child(button(item, &t));
    }
    if let Some(count) = &state.props.branch_count_text {
        root = root.child(
            text(count.clone())
                .key("message-branch-count")
                .font(type_::LABEL)
                .color(t.text_muted()),
        );
    }
    root.child(
        text(state.props.copied_text.clone())
            .key("message-action-status")
            .role("status")
            .live_region(rune::LiveRegion::Polite)
            // `sr-only` in the React row: out of flow and transparent, but
            // mounted in the accessibility tree as the polite live region.
            // (`opacity(0)` would drop the name from the AccessKit export, so
            // the text is painted with a zero alpha instead.)
            .absolute(0.0, 0.0)
            .color(t.text_primary().alpha(0.0)),
    )
}

#[cfg(not(target_arch = "wasm32"))]
fn demo_state() -> MessageActionsState {
    MessageActionsState::from_props(MessageActionsProps {
        align_end: false,
        actions: vec![
            ActionItem { action: Action::Copy, label: "Copy message".into() },
            ActionItem { action: Action::Continue, label: "Continue".into() },
            ActionItem { action: Action::Retry, label: "Retry".into() },
            ActionItem { action: Action::Edit, label: "Edit message".into() },
            ActionItem { action: Action::Branch, label: "Branch from here".into() },
        ],
        branch_count_text: Some("2 branches".into()),
        copied_text: String::new(),
    })
}

/// Native preview entry (see `main.rs`).
#[cfg(not(target_arch = "wasm32"))]
#[allow(dead_code)]
pub fn run_message_actions() {
    rune::run(rune::AppSpec::new(
        "OpenChat Message Actions",
        (390.0, 24.0),
        demo_state,
        view,
    ));
}

#[cfg(test)]
mod tests {
    use super::*;
    use rune::{Env, Runtime};

    // The shipped seat: one 24px row (btn-xs height), full article width.
    const SIZE: (f32, f32) = (390.0, 24.0);
    const DT: f64 = 1.0 / 60.0;

    fn props_json() -> &'static str {
        r#"{
            "align": "end",
            "actions": [
                {"id": "copy", "label": "Copy message"},
                {"id": "continue", "label": "Continue"},
                {"id": "retry", "label": "Retry"},
                {"id": "edit", "label": "Edit message"},
                {"id": "branch", "label": "Branch from here"}
            ],
            "branchCountText": "2 branches",
            "copiedText": "Copied to clipboard"
        }"#
    }

    fn state() -> MessageActionsState {
        MessageActionsState::from_props(parse_props(props_json()).unwrap())
    }

    fn app() -> rune::App<MessageActionsState> {
        rune::App::new(rune::AppSpec::new("OpenChat", SIZE, state, view))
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

    fn name(node: &Value) -> &str {
        node.get("name").and_then(Value::as_str).unwrap_or_default()
    }

    #[test]
    fn props_parse_a_strict_action_list() {
        let parsed = parse_props(props_json()).unwrap();
        assert!(parsed.align_end);
        let ids: Vec<&str> = parsed.actions.iter().map(|item| item.action.id()).collect();
        assert_eq!(ids, ["copy", "continue", "retry", "edit", "branch"]);
        assert_eq!(parsed.actions[0].label, "Copy message");
        assert_eq!(parsed.branch_count_text.as_deref(), Some("2 branches"));
        assert_eq!(parsed.copied_text, "Copied to clipboard");

        // A minimal row: copy only, leading, no count and no announcement.
        let minimal =
            parse_props(r#"{"align":"start","actions":[{"id":"copy","label":"Copy message"}]}"#)
                .unwrap();
        assert!(!minimal.align_end);
        assert_eq!(minimal.branch_count_text, None);
        assert_eq!(minimal.copied_text, "");

        // Null is the "not shown" spelling the host uses for optional text.
        let nulls = parse_props(
            r#"{"align":"start","actions":[],"branchCountText":null,"copiedText":null}"#,
        )
        .unwrap();
        assert_eq!(nulls.branch_count_text, None);
        assert_eq!(nulls.copied_text, "");

        assert!(parse_props("[]").is_err(), "props must be an object");
        assert!(parse_props("{}").is_err(), "missing align and actions");
        assert!(parse_props(r#"{"actions":[]}"#).is_err(), "missing align");
        assert!(parse_props(r#"{"align":"middle","actions":[]}"#).is_err(), "unknown align");
        assert!(parse_props(r#"{"align":7,"actions":[]}"#).is_err(), "align must be a string");
        assert!(parse_props(r#"{"align":"start"}"#).is_err(), "missing actions");
        assert!(parse_props(r#"{"align":"start","actions":{}}"#).is_err(), "actions not an array");
        assert!(
            parse_props(r#"{"align":"start","actions":[{"id":"copy"}]}"#).is_err(),
            "missing label"
        );
        assert!(
            parse_props(r#"{"align":"start","actions":[{"id":"copy","label":""}]}"#).is_err(),
            "blank label"
        );
        assert!(
            parse_props(r#"{"align":"start","actions":[{"id":"copy","label":7}]}"#).is_err(),
            "label must be a string"
        );
        assert!(
            parse_props(r#"{"align":"start","actions":[{"label":"Copy message"}]}"#).is_err(),
            "missing id"
        );
        assert!(
            parse_props(r#"{"align":"start","actions":[{"id":"delete","label":"Delete"}]}"#)
                .is_err(),
            "unknown action id"
        );
        assert!(
            parse_props(
                r#"{"align":"start","actions":[{"id":"copy","label":"Copy"},{"id":"copy","label":"Again"}]}"#
            )
            .is_err(),
            "duplicate action"
        );
        assert!(
            parse_props(
                r#"{"align":"start","actions":[{"id":"copy","label":"Copy"}],"branchCountText":""}"#
            )
            .is_err(),
            "blank branch count"
        );
        assert!(
            parse_props(
                r#"{"align":"start","actions":[{"id":"copy","label":"Copy"}],"branchCountText":1}"#
            )
            .is_err(),
            "branch count must be a string"
        );
        assert!(
            parse_props(
                r#"{"align":"start","actions":[{"id":"copy","label":"Copy"}],"copiedText":false}"#
            )
            .is_err(),
            "copied text must be a string"
        );
    }

    #[test]
    fn view_renders_the_given_actions_and_optional_texts() {
        let mut rt: Runtime<MessageActionsState> = app().headless_runtime(SIZE, Env::new(true, 1.0));
        rt.frame(0.0);
        let tree = rt.accessibility_json();

        // Every action in the list is a named button, in order.
        for (id, label) in [
            ("copy", "Copy message"),
            ("continue", "Continue"),
            ("retry", "Retry"),
            ("edit", "Edit message"),
            ("branch", "Branch from here"),
        ] {
            let button = by_key(&tree, &format!("message-action-{id}"))
                .unwrap_or_else(|| panic!("{id} button is in the tree"));
            assert_eq!(button.get("role").and_then(Value::as_str), Some("button"));
            assert_eq!(name(button), label);
        }

        let count = by_key(&tree, "message-branch-count").expect("branch count is in the tree");
        assert_eq!(name(count), "2 branches");

        // The live region is mounted even when it has nothing to say; only its
        // text changes on a copy.
        let status = by_key(&tree, "message-action-status").expect("status is in the tree");
        assert_eq!(name(status), "Copied to clipboard");
    }

    #[test]
    fn absent_optional_actions_are_not_rendered() {
        let state = || {
            MessageActionsState::from_props(
                parse_props(r#"{"align":"start","actions":[{"id":"copy","label":"Copy message"}]}"#)
                    .unwrap(),
            )
        };
        let mut rt: Runtime<MessageActionsState> =
            rune::App::new(rune::AppSpec::new("OpenChat", SIZE, state, view))
                .headless_runtime(SIZE, Env::new(true, 1.0));
        rt.frame(0.0);
        let tree = rt.accessibility_json();

        assert!(by_key(&tree, "message-action-copy").is_some());
        for absent in ["continue", "retry", "edit", "branch"] {
            assert!(
                by_key(&tree, &format!("message-action-{absent}")).is_none(),
                "{absent} is not rendered when the host does not offer it"
            );
        }
        assert!(by_key(&tree, "message-branch-count").is_none());
        let status = by_key(&tree, "message-action-status").expect("status stays mounted");
        assert_eq!(name(status), "", "nothing is announced before a copy");
    }

    #[test]
    fn align_end_moves_the_row_to_the_trailing_edge() {
        fn copy_x(state: fn() -> MessageActionsState) -> f64 {
            let mut rt: Runtime<MessageActionsState> =
                rune::App::new(rune::AppSpec::new("OpenChat", SIZE, state, view))
                    .headless_runtime(SIZE, Env::new(true, 1.0));
            rt.frame(0.0);
            let tree = rt.accessibility_json();
            let button = by_key(&tree, "message-action-copy").expect("copy button");
            let bounds = button.get("bounds").and_then(Value::as_array).expect("bounds");
            match &bounds[0] {
                Value::Float(f) => *f,
                Value::Int(i) => *i as f64,
                Value::Uint(u) => *u as f64,
                other => panic!("unexpected x bound {other:?}"),
            }
        }
        fn leading() -> MessageActionsState {
            MessageActionsState::from_props(
                parse_props(r#"{"align":"start","actions":[{"id":"copy","label":"Copy message"}]}"#)
                    .unwrap(),
            )
        }
        fn trailing() -> MessageActionsState {
            MessageActionsState::from_props(
                parse_props(r#"{"align":"end","actions":[{"id":"copy","label":"Copy message"}]}"#)
                    .unwrap(),
            )
        }
        let start = copy_x(leading);
        let end = copy_x(trailing);
        assert!(start < 1.0, "leading row starts at the left edge: {start}");
        assert!(end > start, "trailing row moves right: {end} > {start}");
    }

    #[test]
    fn every_action_reports_its_intent() {
        // Wide enough for every button: a clipped control is not clickable.
        const WIDE: (f32, f32) = (900.0, 24.0);
        let mut rt: Runtime<MessageActionsState> = app().headless_runtime(WIDE, Env::new(true, 1.0));
        rt.frame(0.0);
        for id in ["copy", "continue", "retry", "edit", "branch"] {
            rt.click(&format!("message-action-{id}"));
            rt.frame(DT);
            assert_eq!(
                rt.state.last,
                Some(
                    rune_json::parse_owned(&format!(r#"{{"action":"{id}","payload":{{}}}}"#))
                        .unwrap()
                ),
                "{id} reports its own intent"
            );
        }
    }

}
