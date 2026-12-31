use super::*;
use crate::theme::Tokens;
use rune::{Cx, El, Env, rune_json::Value};

const SIZE: (f32, f32) = (160.0, 80.0);

struct SpinnerState;

fn spinner_view(_: &SpinnerState, cx: &mut Cx<SpinnerState>) -> El {
    let tokens = Tokens::resolve(cx.system_dark());
    let kit = crate::kit_adapter::kit_from_tokens(tokens);
    rune::row()
        .child(spinner(
            tokens,
            &kit,
            SpinnerSize::ExtraSmall,
            "spinner-xs",
            false,
        ))
        .child(spinner(
            tokens,
            &kit,
            SpinnerSize::Small,
            "spinner-sm",
            false,
        ))
        .child(spinner(
            tokens,
            &kit,
            SpinnerSize::Medium,
            "spinner-md",
            true,
        ))
        .child(spinner(
            tokens,
            &kit,
            SpinnerSize::Large,
            "spinner-lg",
            false,
        ))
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
fn all_spinner_sizes_render_as_progressbars() {
    for dark in [false, true] {
        let mut rt = rune::AppSpec::without_init("OpenChat", SIZE, spinner_view)
            .with_state(SpinnerState)
            .headless_runtime(SIZE, Env::new(dark, 1.0));
        rt.frame(0.0);
        let tree = rt.accessibility_json();
        for key in ["spinner-xs", "spinner-sm", "spinner-md", "spinner-lg"] {
            let node = by_key(&tree, key).unwrap_or_else(|| panic!("missing {key}"));
            assert_eq!(
                node.get("role").and_then(Value::as_str),
                Some("progress-indicator")
            );
        }
    }
}
