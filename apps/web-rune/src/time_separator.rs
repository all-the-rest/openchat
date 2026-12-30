//! One time gap between transcript message groups as a Rune island (#165,
//! #261). The host keeps the grouping and the `Intl` formatting; the island
//! renders the labelled separator with the already-formatted time.

use rune::rune_json::{self, Value};
use rune::tok::type_;
use rune::{Cx, El, el, row, text};

use crate::i18n;
use crate::theme::Tokens;

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct TimeSeparatorProps {
    /// The time (or date and time) as the host formatted it for the locale.
    pub when: String,
}

pub fn parse_props(raw: &str) -> Result<TimeSeparatorProps, String> {
    let value: Value = rune_json::parse_owned(raw).map_err(|err| err.to_string())?;
    if !matches!(value, Value::Object(_)) {
        return Err("time separator props must be an object".into());
    }
    let when = value
        .get("when")
        .and_then(Value::as_str)
        .filter(|when| !when.is_empty())
        .ok_or("time separator needs a non-empty `when`")?;
    Ok(TimeSeparatorProps { when: when.into() })
}

pub struct TimeSeparatorState {
    pub props: TimeSeparatorProps,
}

impl TimeSeparatorState {
    #[cfg(target_arch = "wasm32")]
    pub(crate) fn from_host(_host: rune::web::IslandHost, props: TimeSeparatorProps) -> Self {
        Self { props }
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn from_props(props: TimeSeparatorProps) -> Self {
        Self { props }
    }
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn apply_props(state: &mut TimeSeparatorState, props: TimeSeparatorProps, tx: &mut rune::Tx) {
    state.props = props;
    tx.invalidate_memos_by_prefix("");
    tx.request_urgent_frame();
}

pub fn view(state: &TimeSeparatorState, cx: &mut Cx<TimeSeparatorState>) -> El {
    let t = Tokens::resolve(cx.system_dark());
    // The rules are decorative, like React's aria-hidden spans.
    let line = || el().grow(1.0).h(1.0).fill(t.border_subtle()).a11y_hidden();
    // React's `separator` role carries the label in Rune's web mirror too
    // (bridge: a named separator gets its `aria-label`), so the role is kept.
    row()
        .w_full()
        .h_full()
        .center_y()
        .gap(12.0)
        .fill(t.bg_app())
        .key("transcript-time-separator")
        .test_id("transcript-time-separator")
        .role("separator")
        .label(i18n::text(i18n::key("chat.timeSeparatorLabel")))
        .child(line())
        .child(
            text(state.props.when.clone())
                .key("time-separator-when")
                .font(type_::LABEL)
                .color(t.text_muted()),
        )
        .child(line())
}

#[cfg(not(target_arch = "wasm32"))]
fn demo_state() -> TimeSeparatorState {
    TimeSeparatorState::from_props(TimeSeparatorProps { when: "3:42 PM".into() })
}

/// Native preview entry (see `main.rs`).
#[cfg(not(target_arch = "wasm32"))]
#[allow(dead_code)]
pub fn run_time_separator() {
    rune::run(rune::AppSpec::new(
        "OpenChat Time Separator",
        (390.0, 24.0),
        demo_state,
        view,
    ));
}

#[cfg(test)]
mod tests {
    use super::*;
    use rune::{Env, Runtime};

    const SIZE: (f32, f32) = (390.0, 24.0);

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
    fn props_need_a_formatted_time() {
        assert_eq!(parse_props(r#"{"when":"3:42 PM"}"#).unwrap().when, "3:42 PM");
        assert!(parse_props("{}").is_err());
        assert!(parse_props(r#"{"when":""}"#).is_err());
        assert!(parse_props(r#"{"when":7}"#).is_err());
        assert!(parse_props("[]").is_err());
    }

    #[test]
    fn view_renders_a_named_separator_with_the_time() {
        let _locale = crate::i18n::locale_lock();
        let state = || TimeSeparatorState::from_props(TimeSeparatorProps { when: "3:42 PM".into() });
        let mut rt: Runtime<TimeSeparatorState> =
            rune::App::new(rune::AppSpec::new("OpenChat", SIZE, state, view))
                .headless_runtime(SIZE, Env::new(true, 1.0));
        rt.frame(0.0);
        let tree = rt.accessibility_json();
        let separator = by_key(&tree, "transcript-time-separator").expect("the separator is in the tree");
        assert_eq!(
            separator.get("name").and_then(Value::as_str),
            Some("Messages after a time gap")
        );
        let when = by_key(&tree, "time-separator-when").expect("the time is in the tree");
        assert_eq!(when.get("name").and_then(Value::as_str), Some("3:42 PM"));
    }
}
