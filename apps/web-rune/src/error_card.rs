//! The transcript's error card as a Rune island (#165, #261). The host keeps
//! the i18n catalogue: the title, the message (with its unknown fallback), the
//! formatted code line and the retry hint all arrive as plain strings, so the
//! island never looks one up.
//!
//! The card is content-sized inside its seat and scrolls once it is taller
//! than the seat: a Rune island canvas cannot size itself to its content at
//! this revision, so the host gives an explicit height and the island spends
//! only what the error needs. The scroll container is keyboard focusable so
//! Tab reaches an overflowing alert and arrow/Page keys scroll it.

use rune::rune_json::{self, Value};
use rune::tok::{TextStyle, type_};
use rune::{Cx, El, ScrollSpec, col, row, text};

use crate::theme::Tokens;

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct ErrorCardProps {
    /// "Error", already localized.
    pub title: String,
    /// The part message, or the host's unknown fallback; never empty.
    pub message: String,
    /// "Code: {code}", already formatted, or none when the part has no code.
    pub code_text: Option<String>,
    /// The retry hint, or none when the error is not retryable.
    pub retryable_text: Option<String>,
}

fn non_empty(value: &Value, name: &str, context: &str) -> Result<String, String> {
    value
        .get(name)
        .and_then(Value::as_str)
        .filter(|text| !text.is_empty())
        .map(str::to_owned)
        .ok_or_else(|| format!("{context} needs a non-empty `{name}`"))
}

fn optional_text(value: &Value, name: &str, context: &str) -> Result<Option<String>, String> {
    match value.get(name) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(text)) if !text.is_empty() => Ok(Some(text.clone())),
        Some(_) => Err(format!("{context} `{name}` must be a non-empty string or null")),
    }
}

pub fn parse_props(raw: &str) -> Result<ErrorCardProps, String> {
    let value: Value = rune_json::parse_owned(raw).map_err(|err| err.to_string())?;
    if !matches!(value, Value::Object(_)) {
        return Err("error card props must be an object".into());
    }
    Ok(ErrorCardProps {
        title: non_empty(&value, "title", "error card")?,
        message: non_empty(&value, "message", "error card")?,
        code_text: optional_text(&value, "codeText", "error card")?,
        retryable_text: optional_text(&value, "retryableText", "error card")?,
    })
}

pub struct ErrorCardState {
    pub props: ErrorCardProps,
}

impl ErrorCardState {
    #[cfg(target_arch = "wasm32")]
    pub(crate) fn from_host(_host: rune::web::IslandHost, props: ErrorCardProps) -> Self {
        Self { props }
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn from_props(props: ErrorCardProps) -> Self {
        Self { props }
    }
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn apply_props(state: &mut ErrorCardState, props: ErrorCardProps, tx: &mut rune::Tx) {
    state.props = props;
    tx.invalidate_memos_by_prefix("");
    tx.request_urgent_frame();
}

pub fn view(state: &ErrorCardState, cx: &mut Cx<ErrorCardState>) -> El {
    let t = Tokens::resolve(cx.system_dark());
    // The seat is the canvas: the card may use all of it and scrolls beyond.
    let seat_h = cx.window_size().1;
    let mut content = col()
        .w_full()
        .px(12.0)
        .py(8.0)
        .gap(4.0)
        .child(
            row()
                .center_y()
                .gap(8.0)
                .child(
                    text("⚠")
                        .key("error-icon")
                        .a11y_hidden()
                        .font(type_::LABEL)
                        .color(t.danger()),
                )
                .child(
                    text(state.props.title.clone())
                        .key("error-title")
                        .font(TextStyle::new(13.0, 500.0))
                        .color(t.danger()),
                ),
        )
        .child(
            text(state.props.message.clone())
                .key("error-message")
                .wrap_anywhere()
                .w_full()
                .font(type_::BODY)
                .color(t.danger()),
        );
    if let Some(code) = &state.props.code_text {
        content = content.child(
            text(code.clone())
                .key("error-code")
                .wrap_anywhere()
                .font(TextStyle::new(12.0, 400.0).mono())
                .color(t.danger()),
        );
    }
    if let Some(retryable) = &state.props.retryable_text {
        content = content.child(
            text(retryable.clone())
                .key("error-retryable")
                .wrap_anywhere()
                .font(TextStyle::new(12.0, 400.0))
                .color(t.danger()),
        );
    }
    // The island owns its whole canvas: an unpainted seat clears to black. The
    // card sits on the transcript's `bg-app`, paints the React card's
    // `bg-error/10` + `border-error/40`, and is only as tall as its content
    // (capped at the seat, where it scrolls). `focusable(true)` makes the
    // overflowing alert reachable by Tab and lets arrow/Page keys scroll it
    // while keeping the alert role and its assertive live announcement.
    col().w_full().h_full().fill(t.bg_app()).child(
        col()
            .key("error-card")
            .test_id("error-card")
            .role("alert")
            .focusable(true)
            .w_full()
            .h_fit()
            .max_h(seat_h)
            .scroll(ScrollSpec::default())
            .radius(t.radius_md())
            .fill(t.danger().alpha(0.1))
            .border(1.0, t.danger().alpha(0.4))
            .child(content),
    )
}

#[cfg(not(target_arch = "wasm32"))]
fn demo_state() -> ErrorCardState {
    ErrorCardState::from_props(ErrorCardProps {
        title: "Error".into(),
        message: "The provider is overloaded.".into(),
        code_text: Some("Code: provider_error".into()),
        retryable_text: Some("This error can be retried.".into()),
    })
}

/// Native preview entry (see `main.rs`).
#[cfg(not(target_arch = "wasm32"))]
#[allow(dead_code)]
pub fn run_error_card() {
    rune::run(rune::AppSpec::new(
        "OpenChat Error Card",
        (390.0, 160.0),
        demo_state,
        view,
    ));
}

#[cfg(test)]
mod tests {
    use super::*;
    use rune::{Env, Runtime};

    // The shipped seat (apps/web/src/render/ErrorCard.tsx): the host's
    // `h-40`, enough for a few message lines plus the code and retry lines.
    const SIZE: (f32, f32) = (390.0, 160.0);

    fn props_json() -> &'static str {
        r#"{
            "title": "Error",
            "message": "The provider is overloaded.",
            "codeText": "Code: provider_error",
            "retryableText": "This error can be retried."
        }"#
    }

    fn state() -> ErrorCardState {
        ErrorCardState::from_props(parse_props(props_json()).unwrap())
    }

    fn app() -> rune::App<ErrorCardState> {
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

    fn web_items(rt: &Runtime<ErrorCardState>) -> Vec<Value> {
        rune::rune_json::parse_owned(&rt.a11y_json())
            .expect("valid web a11y json")
            .as_array()
            .expect("web a11y items array")
            .to_vec()
    }

    fn height(node: &Value) -> f64 {
        match &node.get("bounds").and_then(Value::as_array).expect("bounds")[3] {
            Value::Float(f) => *f,
            Value::Int(i) => *i as f64,
            Value::Uint(u) => *u as f64,
            other => panic!("unexpected height {other:?}"),
        }
    }

    fn elem(rt: &Runtime<ErrorCardState>, key: &str) -> rune::ElementInfo {
        rt.elements()
            .into_iter()
            .find(|el| el.key.as_deref() == Some(key))
            .unwrap_or_else(|| panic!("no live element keyed {key}"))
    }

    fn overflowing_props(message: String) -> ErrorCardProps {
        ErrorCardProps {
            title: "Error".into(),
            message,
            code_text: Some("Code: provider_error".into()),
            retryable_text: Some("This error can be retried.".into()),
        }
    }

    #[test]
    fn props_parse_a_strict_error() {
        let parsed = parse_props(props_json()).unwrap();
        assert_eq!(parsed.title, "Error");
        assert_eq!(parsed.message, "The provider is overloaded.");
        assert_eq!(parsed.code_text.as_deref(), Some("Code: provider_error"));
        assert_eq!(parsed.retryable_text.as_deref(), Some("This error can be retried."));

        // The host's minimal part: no code, no retry hint.
        let minimal = parse_props(r#"{"title":"Error","message":"Nope"}"#).unwrap();
        assert_eq!(minimal.code_text, None);
        assert_eq!(minimal.retryable_text, None);

        // Null is the "not shown" spelling the host uses for optional text.
        let nulls =
            parse_props(r#"{"title":"Error","message":"Nope","codeText":null,"retryableText":null}"#)
                .unwrap();
        assert_eq!(nulls.code_text, None);
        assert_eq!(nulls.retryable_text, None);

        assert!(parse_props("[]").is_err(), "props must be an object");
        assert!(parse_props("{}").is_err(), "missing title and message");
        assert!(parse_props(r#"{"message":"Nope"}"#).is_err(), "missing title");
        assert!(parse_props(r#"{"title":"Error"}"#).is_err(), "missing message");
        assert!(parse_props(r#"{"title":"","message":"Nope"}"#).is_err(), "blank title");
        assert!(parse_props(r#"{"title":"Error","message":""}"#).is_err(), "blank message");
        assert!(parse_props(r#"{"title":7,"message":"Nope"}"#).is_err(), "title must be a string");
        assert!(
            parse_props(r#"{"title":"Error","message":7}"#).is_err(),
            "message must be a string"
        );
        assert!(
            parse_props(r#"{"title":"Error","message":"Nope","codeText":""}"#).is_err(),
            "blank code line"
        );
        assert!(
            parse_props(r#"{"title":"Error","message":"Nope","retryableText":false}"#).is_err(),
            "retry hint must be a string"
        );
    }

    #[test]
    fn view_is_an_alert_with_the_message_and_optional_lines() {
        let mut rt: Runtime<ErrorCardState> = app().headless_runtime(SIZE, Env::new(true, 1.0));
        rt.frame(0.0);
        let tree = rt.accessibility_json();

        let card = by_key(&tree, "error-card").expect("the card is in the tree");
        assert_eq!(card.get("role").and_then(Value::as_str), Some("alert"));
        assert_eq!(name(by_key(&tree, "error-title").unwrap()), "Error");
        assert_eq!(name(by_key(&tree, "error-message").unwrap()), "The provider is overloaded.");
        assert_eq!(name(by_key(&tree, "error-code").unwrap()), "Code: provider_error");
        assert_eq!(
            name(by_key(&tree, "error-retryable").unwrap()),
            "This error can be retried."
        );
        // The icon is decorative.
        assert!(by_key(&tree, "error-icon").is_none(), "the icon is hidden from a11y");

        // The browser mirror keeps the alert live region and gives the code
        // line the monospace family.
        let web = web_items(&rt);
        let card = web
            .iter()
            .find(|item| item.get("ti").and_then(Value::as_str) == Some("error-card"))
            .expect("the alert card is in the browser mirror");
        assert_eq!(card.get("o").and_then(Value::as_str), Some("alert"));
        assert_eq!(card.get("lv").and_then(Value::as_str), Some("assertive"));
        let code = web
            .iter()
            .find(|item| {
                item.get("p")
                    .and_then(Value::as_str)
                    .is_some_and(|path| path.ends_with("/error-code"))
            })
            .expect("the code line is in the browser mirror");
        assert_eq!(
            code.get("f")
                .and_then(Value::as_array)
                .and_then(|font| font.first())
                .and_then(Value::as_str),
            Some("mono"),
            "the code line uses the monospace family"
        );
    }

    #[test]
    fn view_omits_absent_optional_lines_and_stays_content_sized() {
        let state = || {
            ErrorCardState::from_props(
                parse_props(r#"{"title":"Error","message":"Nope"}"#).unwrap(),
            )
        };
        let mut rt: Runtime<ErrorCardState> =
            rune::App::new(rune::AppSpec::new("OpenChat", SIZE, state, view))
                .headless_runtime(SIZE, Env::new(true, 1.0));
        rt.frame(0.0);
        let tree = rt.accessibility_json();

        assert!(by_key(&tree, "error-code").is_none());
        assert!(by_key(&tree, "error-retryable").is_none());
        let card = by_key(&tree, "error-card").expect("the card is in the tree");
        assert!(
            height(card) < f64::from(SIZE.1),
            "a short error does not fill the seat: {} < {}",
            height(card),
            SIZE.1
        );
    }

    #[test]
    fn typography_matches_the_react_error_card() {
        let mut rt: Runtime<ErrorCardState> = app().headless_runtime(SIZE, Env::new(true, 1.0));
        rt.frame(0.0);

        let style = |key: &str| elem(&rt, key).text_style.clone().expect("text style");
        let title = style("error-title");
        assert_eq!((title.size, title.weight), (13.0, 500.0));
        let message = style("error-message");
        assert_eq!((message.size, message.weight), (13.0, 400.0));
        let code = style("error-code");
        assert_eq!((code.size, code.weight), (12.0, 400.0));
        assert!(
            code.family.as_deref().is_some_and(|f| f.to_lowercase().contains("mono")),
            "code line uses a monospace family (native resolves to {:?})",
            code.family
        );
        let retryable = style("error-retryable");
        assert_eq!((retryable.size, retryable.weight), (12.0, 400.0));
    }

    #[test]
    fn long_unbroken_message_wraps_inside_the_card_without_horizontal_overflow() {
        let mut props = overflowing_props(format!("provider_error: {}", "X".repeat(4_000)));
        props.code_text = Some(format!("Code: {}", "C".repeat(2_000)));
        props.retryable_text = Some("R".repeat(2_000));
        let mut rt: Runtime<ErrorCardState> = rune::AppSpec::without_init("OpenChat", SIZE, view)
            .with_state(ErrorCardState::from_props(props))
            .headless_runtime(SIZE, Env::new(true, 1.0));
        rt.frame(0.0);

        let (max_x, max_y) = rt.scroll_max_f64("error-card").expect("card scrolls");
        assert_eq!(max_x, 0.0, "no horizontal overflow");
        assert!(max_y > 0.0, "wrapping many lines creates vertical overflow");
        let card = elem(&rt, "error-card");
        assert!(card.rect[2] <= f32::from(SIZE.0), "card stays inside the seat width");
        assert!(card.rect[3] <= f32::from(SIZE.1), "card stays inside the seat height");
        assert!(card.focusable, "the scrolling card is focusable");
        for key in ["error-message", "error-code", "error-retryable"] {
            let line = elem(&rt, key);
            assert!(line.rect[0] >= 0.0, "{key} starts inside the card");
            assert!(
                line.rect[0] + line.rect[2] <= f32::from(SIZE.0),
                "{key} wraps inside the seat width"
            );
        }
    }

    #[test]
    fn tab_reaches_the_overflowing_alert_and_keys_scroll_it() {
        use rune::{Key, KeyEvent, Mods};

        let message = (0..80)
            .map(|i| format!("Line {i}: the provider failed before it could answer."))
            .collect::<Vec<_>>()
            .join("\n");
        let mut rt: Runtime<ErrorCardState> = rune::AppSpec::without_init("OpenChat", SIZE, view)
            .with_state(ErrorCardState::from_props(overflowing_props(message)))
            .headless_runtime(SIZE, Env::new(true, 1.0));
        rt.set_tab_visits_controls(true);
        rt.frame(0.0);

        let web = web_items(&rt);
        let card = web
            .iter()
            .find(|item| item.get("ti").and_then(Value::as_str) == Some("error-card"))
            .expect("the alert card is in the browser mirror");
        assert_eq!(card.get("o").and_then(Value::as_str), Some("alert"));
        assert_eq!(card.get("lv").and_then(Value::as_str), Some("assertive"));
        assert_eq!(elem(&rt, "error-card").rect[3], f32::from(SIZE.1));
        let (_, max_y) = rt.scroll_max_f64("error-card").expect("card scrolls");
        assert!(max_y > 0.0, "long error overflows vertically");
        assert_eq!(rt.scroll_offset_f64("error-card").unwrap().1, 0.0);

        // Tab focuses the scrolling alert and shows the focus ring.
        rt.key(KeyEvent { key: Key::Tab, mods: Mods::default() });
        rt.frame(1.0 / 60.0);
        let focused = elem(&rt, "error-card");
        assert!(focused.focused && focused.focus_visible, "Tab focuses the card with a visible ring");

        // Arrow Down and Page Down scroll the focused card.
        rt.key(KeyEvent { key: Key::Down, mods: Mods::default() });
        rt.frame(1.0 / 60.0);
        let after_down = rt.scroll_offset_f64("error-card").unwrap().1;
        assert!(after_down > 0.0, "Down scrolls the focused alert");
        rt.key(KeyEvent { key: Key::PageDown, mods: Mods::default() });
        rt.frame(1.0 / 60.0);
        let after_page = rt.scroll_offset_f64("error-card").unwrap().1;
        assert!(after_page > after_down, "PageDown scrolls further");
        assert!(after_page <= max_y);

        // The alert role and assertive live region survive focus and scrolling.
        let tree = rt.accessibility_json();
        let card = by_key(&tree, "error-card").expect("the alert card stays in the tree");
        assert_eq!(card.get("role").and_then(Value::as_str), Some("alert"));
    }
}
