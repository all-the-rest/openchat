use super::*;
use crate::theme::Tokens;
use rune::{Cx, El, Env, Runtime, rune_json::Value};

const SIZE: (f32, f32) = (390.0, 180.0);

fn view(_: &(), cx: &mut Cx<()>) -> El {
    let tokens = Tokens::resolve(cx.system_dark());
    let kit = crate::kit_adapter::kit_from_tokens(tokens);
    page_header(
        tokens,
        &kit,
        "Accounts",
        Some("Manage connected accounts".into()),
        Some(crate::components::button::button(
            tokens,
            &kit,
            crate::components::button::ButtonVariant::Primary,
            rune_kit::ControlSize::Regular,
            "Add account",
            "header-add",
            false,
            false,
            |_: &mut ()| {},
        )),
        "settings-header",
    )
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
fn page_header_exposes_heading_description_and_caller_action() {
    for dark in [false, true] {
        let mut runtime = Runtime::new((), view, SIZE, Env::new(dark, 1.0));
        runtime.frame(0.0);
        let tree = runtime.accessibility_json();
        let heading = by_key(&tree, "settings-header-title").expect("heading");
        assert_eq!(heading.get("role").and_then(Value::as_str), Some("heading"));
        assert_eq!(heading.get("level").and_then(Value::as_f64), Some(2.0));
        assert_eq!(
            heading.get("name").and_then(Value::as_str),
            Some("Accounts")
        );
        assert_eq!(
            by_key(&tree, "settings-header-description")
                .and_then(|node| node.get("name"))
                .and_then(Value::as_str),
            Some("Manage connected accounts")
        );
        assert_eq!(
            by_key(&tree, "header-add")
                .and_then(|node| node.get("role"))
                .and_then(Value::as_str),
            Some("button")
        );
    }
}

#[test]
fn heading_and_description_inks_meet_body_contrast_in_both_themes() {
    for dark in [false, true] {
        let tokens = Tokens::resolve(dark);
        let fill = surface_tokens::fill(tokens, Surface::App);
        assert!(
            tokens.contrast(
                surface_tokens::ink(tokens, Surface::App, InkRole::Primary),
                fill
            ) >= 4.5
        );
        assert!(
            tokens.contrast(
                surface_tokens::ink(tokens, Surface::App, InkRole::Secondary),
                fill
            ) >= 4.5
        );
    }
}
