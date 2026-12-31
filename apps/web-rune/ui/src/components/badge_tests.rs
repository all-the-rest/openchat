use super::*;
use crate::theme::Tokens;
use rune::{Cx, El, Env, col, rune_json::Value};

const SIZE: (f32, f32) = (390.0, 180.0);

struct BadgeState;

fn by_key<'a>(node: &'a Value, key: &str) -> Option<&'a Value> {
    if node.get("key").and_then(Value::as_str) == Some(key) {
        return Some(node);
    }
    node.get("children")?
        .as_array()?
        .iter()
        .find_map(|child| by_key(child, key))
}

fn badge_view(_: &BadgeState, cx: &mut Cx<BadgeState>) -> El {
    let tokens = Tokens::resolve(cx.system_dark());
    let kit = crate::kit_adapter::kit_from_tokens(tokens);
    let tones = [
        (BadgeTone::Neutral, "Neutral status", "badge-neutral"),
        (BadgeTone::Success, "Success status", "badge-success"),
        (BadgeTone::Error, "Error status", "badge-error"),
        (BadgeTone::Warning, "Warning status", "badge-warning"),
        (BadgeTone::Outline, "Outline status", "badge-outline"),
    ];
    let mut root = col();
    for (tone, label, key) in tones {
        root = root.child(badge(tokens, &kit, tone, label, key));
    }
    root
}

fn contains_name(node: &Value, expected: &str) -> bool {
    node.get("name").and_then(Value::as_str) == Some(expected)
        || node
            .get("children")
            .and_then(Value::as_array)
            .is_some_and(|children| children.iter().any(|child| contains_name(child, expected)))
}

#[test]
fn each_badge_tone_exposes_its_caller_label() {
    for dark in [false, true] {
        let mut rt = rune::AppSpec::without_init("OpenChat", SIZE, badge_view)
            .with_state(BadgeState)
            .headless_runtime(SIZE, Env::new(dark, 1.0));
        rt.frame(0.0);
        let tree = rt.accessibility_json();
        for (label, key) in [
            ("Neutral status", "badge-neutral"),
            ("Success status", "badge-success"),
            ("Error status", "badge-error"),
            ("Warning status", "badge-warning"),
            ("Outline status", "badge-outline"),
        ] {
            let node = by_key(&tree, key).unwrap_or_else(|| panic!("missing {key}"));
            assert!(contains_name(node, label), "badge label {label}: {node}");
        }
    }
}

#[test]
fn every_badge_tone_meets_text_contrast_in_both_themes() {
    for dark in [false, true] {
        let tokens = Tokens::resolve(dark);
        let kit = crate::kit_adapter::kit_from_tokens(tokens);
        for tone in [
            BadgeTone::Neutral,
            BadgeTone::Success,
            BadgeTone::Error,
            BadgeTone::Warning,
            BadgeTone::Outline,
        ] {
            let (_, fill, ink, _) = colors(tokens, &kit, tone);
            assert!(
                tokens.contrast(ink, fill) >= 4.5,
                "{tone:?} badge text contrast failed in dark={dark}"
            );
        }
    }
}
