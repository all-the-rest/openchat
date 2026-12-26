//! Headless tests for the `openchat-composer-edit-notice` Rune island (#165, #261).

use super::*;
use rune::{Color, Env, Key, KeyEvent, Mods, Runtime};

const DT: f64 = 1.0 / 60.0;
const WIDTH: f32 = 390.0;
const LABEL: &str = "Editing a message. Sending creates a new branch.";
const CANCEL: &str = "Cancel";

fn props_json() -> String {
    r#"{
        "label": "Editing a message. Sending creates a new branch.",
        "cancelLabel": "Cancel",
        "seat": 30
    }"#
    .to_owned()
}

fn state(props: ComposerEditNoticeProps) -> ComposerEditNoticeState {
    ComposerEditNoticeState::from_props(props)
}

fn runtime(props: ComposerEditNoticeProps, dark: bool) -> Runtime<ComposerEditNoticeState> {
    let size = (WIDTH, props.seat as f32);
    let mut rt = rune::AppSpec::without_init("OpenChat", size, view)
        .with_state(state(props))
        .headless_runtime(size, Env::new(dark, 1.0));
    rt.frame(0.0);
    rt
}

fn app() -> rune::App<ComposerEditNoticeState> {
    let props = parse_props(&props_json()).expect("valid host props");
    let seat = (WIDTH, props.seat as f32);
    rune::AppSpec::without_init("OpenChat", seat, view).with_state(state(props))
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

fn elem(rt: &Runtime<ComposerEditNoticeState>, key: &str) -> rune::ElementInfo {
    rt.elements()
        .into_iter()
        .find(|el| el.key.as_deref() == Some(key))
        .unwrap_or_else(|| panic!("no live element keyed {key}"))
}

fn web_items(rt: &Runtime<ComposerEditNoticeState>) -> Vec<Value> {
    rune_json::parse_owned(&rt.a11y_json())
        .expect("valid web a11y json")
        .as_array()
        .expect("web a11y items array")
        .to_vec()
}

fn web_by_test_id<'a>(items: &'a [Value], id: &str) -> Option<&'a Value> {
    items.iter().find(|item| item.get("ti").and_then(Value::as_str) == Some(id))
}

/// Rune derives the canvas clear colour from the root fill; a translucent root
/// would clear an unpainted seat to opaque black.
fn assert_opaque_clear(rt: &Runtime<ComposerEditNoticeState>, expected: Color, context: &str) {
    assert_eq!(expected.a, 1.0, "expected fill must be opaque ({context})");
    let clear = rt.clear_color();
    assert!((clear[3] - 1.0).abs() < 1e-6, "canvas clear is opaque ({context})");
    // `Color` is linear sRGB; `clear_color()` reports sRGB-encoded channels.
    let hex = expected.hex();
    let srgb = [1, 3, 5].map(|i| u8::from_str_radix(&hex[i..i + 2], 16).unwrap() as f32 / 255.0);
    for (i, got) in clear[..3].iter().enumerate() {
        assert!(
            (got - srgb[i]).abs() < 1e-5,
            "clear color ({context}): clear={clear:?} expected=#{} ({expected:?})",
            &hex[..7]
        );
    }
}

#[test]
fn parse_props_requires_exact_label_cancel_label_and_seat() {
    let base = props_json();
    let parsed = parse_props(&base).unwrap();
    assert_eq!(parsed.label, LABEL);
    assert_eq!(parsed.cancel_label, CANCEL);
    assert_eq!(parsed.seat, 30);

    for seat in [MIN_SEAT, 30, 50, MAX_SEAT] {
        let json = base.replace("\"seat\": 30", &format!("\"seat\": {seat}"));
        assert_eq!(parse_props(&json).unwrap().seat, seat);
    }

    let replace = |from: &str, to: &str| base.replace(from, to);
    for (json, expected) in [
        ("{".to_owned(), "invalid props JSON"),
        ("[]".to_owned(), "must be an object"),
        ("{}".to_owned(), "string `label`"),
        (
            replace("\"label\": \"Editing a message. Sending creates a new branch.\"", "\"label\": \"\""),
            "non-empty `label`",
        ),
        (
            replace("\"label\": \"Editing a message. Sending creates a new branch.\"", "\"label\": 7"),
            "string `label`",
        ),
        (
            replace("\"label\": \"Editing a message. Sending creates a new branch.\",", ""),
            "string `label`",
        ),
        (replace("\"cancelLabel\": \"Cancel\"", "\"cancelLabel\": \"\""), "non-empty `cancelLabel`"),
        (replace("\"cancelLabel\": \"Cancel\"", "\"cancelLabel\": true"), "string `cancelLabel`"),
        (replace("\"cancelLabel\": \"Cancel\",", ""), "string `cancelLabel`"),
        (replace("\"seat\": 30", "\"seat\": 29"), "30..=80"),
        (replace("\"seat\": 30", "\"seat\": 81"), "30..=80"),
        (replace("\"seat\": 30", "\"seat\": 0"), "30..=80"),
        (replace("\"seat\": 30", "\"seat\": -28"), "30..=80"),
        (replace("\"seat\": 30", "\"seat\": 30.5"), "30..=80"),
        (replace("\"seat\": 30", "\"seat\": \"30\""), "30..=80"),
        (replace("\"seat\": 30", "\"seat\": null"), "30..=80"),
        (replace("\"seat\": 30", "\"seat\": true"), "30..=80"),
        (replace("\"seat\": 30", "\"seat\": 30, \"sessionID\": \"ses_1\""), "exactly label"),
        (replace("\"seat\": 30", "\"seat\": 30, \"credential\": \"secret\""), "exactly label"),
        (base.replace(",\n        \"seat\": 30", ""), "30..=80"),
    ] {
        let err = parse_props(&json).expect_err(&format!("should reject: {json}"));
        assert!(
            err.contains(expected),
            "error `{err}` should mention `{expected}` for `{json}`"
        );
    }
}

#[test]
fn a11y_tree_and_web_mirror_expose_label_and_named_cancel_button() {
    let mut rt = app().headless_runtime((WIDTH, 30.0), Env::new(true, 1.0));
    rt.frame(0.0);
    let tree = rt.accessibility_json();
    assert_eq!(name(by_key(&tree, "composer-edit-label").unwrap()), LABEL);
    let button = by_key(&tree, "composer-edit-cancel").expect("cancel button in the a11y tree");
    assert_eq!(button.get("role").and_then(Value::as_str), Some("button"));
    assert_eq!(name(button), CANCEL);
    assert_eq!(elem(&rt, "composer-edit-cancel").test_id.as_deref(), Some("composer-edit-cancel"));

    let web = web_items(&rt);
    let mirror = web_by_test_id(&web, "composer-edit-cancel").expect("cancel in web mirror");
    assert_eq!(mirror.get("k").and_then(Value::as_str), Some("button"));
    assert_eq!(mirror.get("t").and_then(Value::as_str), Some(CANCEL));
    assert!(mirror.get("pr").is_none(), "cancel is not a toggle");
    assert!(
        web.iter().any(|item| item.get("t").and_then(Value::as_str) == Some(LABEL)),
        "the notice label is mirrored as text"
    );
}

#[test]
fn pressing_cancel_by_pointer_or_keyboard_emits_exact_intent() {
    let mut rt = app().headless_runtime((WIDTH, 30.0), Env::new(true, 1.0));
    rt.frame(0.0);
    assert_eq!(rt.state.last, None, "no intent before a press");

    rt.click("composer-edit-cancel");
    rt.frame(DT);
    assert_eq!(rt.state.last, Some(action_detail()), "pointer press emits the cancel intent");

    let updated = parse_props(
        r#"{"label":"Bearbeite eine Nachricht.","cancelLabel":"Abbrechen","seat":50}"#,
    )
    .unwrap();
    rt.update(|s, _tx| s.apply(updated.clone()));
    rt.frame(DT);
    let tree = rt.accessibility_json();
    assert_eq!(name(by_key(&tree, "composer-edit-label").unwrap()), "Bearbeite eine Nachricht.");
    assert_eq!(name(by_key(&tree, "composer-edit-cancel").unwrap()), "Abbrechen");

    // Keyboard activation reaches the mirrored button as well.
    rt.set_tab_visits_controls(true);
    rt.key(KeyEvent { key: Key::Tab, mods: Mods::default() });
    rt.frame(DT);
    assert!(elem(&rt, "composer-edit-cancel").focused);
    rt.key(KeyEvent { key: Key::Enter, mods: Mods::default() });
    rt.frame(DT);
    assert_eq!(rt.state.last, Some(action_detail()), "Enter emits the same cancel intent");

    assert_eq!(rt.state.props, updated, "props stay host-owned after presses");
}

#[test]
fn clear_color_is_opaque_and_text_reaches_aa_in_both_themes() {
    for dark in [false, true] {
        let t = Tokens::resolve(dark);
        for seat in [30, 50] {
            let mut props = parse_props(&props_json()).unwrap();
            props.seat = seat;
            let rt = runtime(props, dark);
            assert_opaque_clear(&rt, t.bg_app(), &format!("seat={seat}, dark={dark}"));
            let background = Color::srgb_u8(
                (rt.clear_color()[0] * 255.0).round() as u8,
                (rt.clear_color()[1] * 255.0).round() as u8,
                (rt.clear_color()[2] * 255.0).round() as u8,
            );
            assert!(
                t.contrast(t.text_secondary(), background) >= 4.5,
                "small notice label on the real clear colour (seat={seat}, dark={dark}): {:.2}",
                t.contrast(t.text_secondary(), background)
            );
            assert_eq!(elem(&rt, "composer-edit-label").text_color, Some(t.text_secondary()));
            assert_eq!(
                elem(&rt, "composer-edit-cancel-text").text_color,
                Some(t.text_secondary())
            );
        }
        // Document why the host's `text-muted` was lifted to `text_secondary`:
        // muted is below AA on the light `bg_app` clear colour.
        if !dark {
            assert!(t.contrast(t.text_muted(), t.bg_app()) < 4.5);
            assert!(t.contrast(t.text_secondary(), t.bg_app()) >= 4.5);
        }
    }
}

#[test]
fn hover_and_press_fills_are_precomposited_and_keep_aa_in_both_themes() {
    for dark in [false, true] {
        let t = Tokens::resolve(dark);
        let hover = opaque_over(t.bg_hover(), t.bg_app());
        let press = opaque_over(t.bg_selected(), t.bg_app());
        for fill in [hover, press] {
            assert_eq!(fill.a, 1.0, "precomposited tint must be opaque (dark={dark})");
            assert!(
                t.contrast(t.text_secondary(), fill) >= 4.5,
                "cancel label on precomposited tint {fill:?} in dark={dark}: {:.2}",
                t.contrast(t.text_secondary(), fill)
            );
        }

        let mut rt = runtime(parse_props(&props_json()).unwrap(), dark);
        let button = elem(&rt, "composer-edit-cancel");
        let (x, y) = (button.rect[0] + button.rect[2] / 2.0, button.rect[1] + button.rect[3] / 2.0);
        rt.pointer_move(x, y);
        for _ in 0..45 {
            rt.frame(DT);
        }
        let button = elem(&rt, "composer-edit-cancel");
        assert!(button.hover > 0.9, "cancel button hovers (dark={dark})");
        assert_eq!(button.effective_fill, Some(hover), "hover uses the precomposited tint");
        assert_opaque_clear(&rt, t.bg_app(), &format!("hover, dark={dark}"));

        rt.pointer_down(x, y);
        for _ in 0..45 {
            rt.frame(DT);
        }
        let button = elem(&rt, "composer-edit-cancel");
        assert_eq!(button.effective_fill, Some(press), "press uses the precomposited tint");
        assert_opaque_clear(&rt, t.bg_app(), &format!("press, dark={dark}"));
        rt.pointer_up(x, y);
        rt.frame(DT);
        assert_eq!(rt.state.last, Some(action_detail()));
    }
}

#[test]
fn fine_and_coarse_seats_fit_content_and_focus_ring() {
    for dark in [false, true] {
        for (seat, min_content) in [(30.0, 24.0), (50.0, 44.0)] {
            let mut props = parse_props(&props_json()).unwrap();
            props.seat = seat as i32;
            let size = (WIDTH, seat);
            let mut rt = rune::AppSpec::without_init("OpenChat", size, view)
                .with_state(state(props))
                .headless_runtime(size, Env::new(dark, 1.0));
            rt.set_tab_visits_controls(true);
            rt.frame(0.0);

            let root = elem(&rt, "composer-edit-notice");
            let label = elem(&rt, "composer-edit-label");
            let button = elem(&rt, "composer-edit-cancel");
            assert_eq!(root.rect[3], seat, "root fills the exact seat");
            assert_eq!(button.rect[3], seat - FOCUS_RING, "button leaves focus-ring slack");
            assert!(button.rect[3] >= min_content, "button meets the pointer touch target");
            // Rune's default keyboard ring is 3 pt outside the border box.
            assert!(
                button.rect[1] >= 3.0 && button.rect[1] + button.rect[3] + 3.0 <= seat,
                "the 3 pt keyboard focus ring fits inside the seat (dark={dark}, seat={seat})"
            );
            for element in rt.elements() {
                assert!(
                    element.rect[0] >= 0.0 && element.rect[0] + element.rect[2] <= WIDTH,
                    "{} has no horizontal overflow (dark={dark}, seat={seat})",
                    element.key.unwrap_or_default()
                );
                assert!(
                    element.rect[1] >= 0.0 && element.rect[1] + element.rect[3] <= seat,
                    "{} fits the seat (dark={dark}, seat={seat})",
                    element.key.unwrap_or_default()
                );
            }
            assert!(label.rect[1] + label.rect[3] <= seat);
            assert_eq!(rt.scroll_max_f64("composer-edit-notice"), None);

            rt.key(KeyEvent { key: Key::Tab, mods: Mods::default() });
            rt.frame(DT);
            let focused = elem(&rt, "composer-edit-cancel");
            assert!(
                focused.focused && focused.focus_visible,
                "Tab focuses the cancel button with a visible ring (dark={dark}, seat={seat})"
            );
        }
    }
}
