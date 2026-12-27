use super::*;
use crate::theme::Tokens;
use rune::{Cx, El, Env, Runtime, rune_json::Value};

const SIZE: (f32, f32) = (420.0, 220.0);

fn view(_: &(), cx: &mut Cx<()>) -> El {
    let tokens = Tokens::resolve(cx.system_dark());
    let kit = crate::kit_adapter::kit_from_tokens(tokens);
    let control = crate::components::button::button(
        tokens,
        &kit,
        crate::components::button::ButtonVariant::Neutral,
        rune_kit::ControlSize::Regular,
        "Choose theme",
        "theme-control",
        false,
        false,
        |_: &mut ()| {},
    );
    form_field(
        tokens,
        &kit,
        "Theme",
        control,
        Some("Applied to this browser".into()),
        Some("Choose an appearance".into()),
        Some("This choice is unavailable".into()),
        "theme-field",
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
fn wrapper_names_control_and_announces_error_without_suffix_duplication() {
    for dark in [false, true] {
        let mut runtime = Runtime::new((), view, SIZE, Env::new(dark, 1.0));
        runtime.frame(0.0);
        let tree = runtime.accessibility_json();
        let field = by_key(&tree, "theme-field").expect("field group");
        assert_eq!(field.get("role").and_then(Value::as_str), Some("group"));
        assert_eq!(field.get("name").and_then(Value::as_str), Some("Theme"));
        let control = by_key(field, "theme-control").expect("caller control");
        assert_eq!(control.get("role").and_then(Value::as_str), Some("button"));
        assert_eq!(
            control.get("name").and_then(Value::as_str),
            Some("Choose theme")
        );
        assert_eq!(
            control.get("description").and_then(Value::as_str),
            Some("This choice is unavailable")
        );
        assert_eq!(
            field.get("description").and_then(Value::as_str),
            Some("Applied to this browser")
        );
        let error = by_key(field, "error").expect("live error");
        assert_eq!(
            error.get("name").and_then(Value::as_str),
            Some("This choice is unavailable")
        );
        assert!(
            error
                .get("states")
                .and_then(Value::as_array)
                .is_some_and(|states| states
                    .iter()
                    .any(|state| state.as_str() == Some("live-assertive")))
        );
        assert!(by_key(field, "suffix").is_none(), "error replaces suffix");
    }
}

#[test]
fn prefix_and_suffix_are_visible_and_describe_the_group_without_an_error() {
    fn help_view(_: &(), cx: &mut Cx<()>) -> El {
        let tokens = Tokens::resolve(cx.system_dark());
        let kit = crate::kit_adapter::kit_from_tokens(tokens);
        let control = crate::components::button::button(
            tokens,
            &kit,
            crate::components::button::ButtonVariant::Neutral,
            rune_kit::ControlSize::Regular,
            "Choose theme",
            "help-theme-control",
            false,
            false,
            |_: &mut ()| {},
        );
        form_field(
            tokens,
            &kit,
            "Theme",
            control,
            Some("Applied to this browser".into()),
            Some("Choose an appearance".into()),
            None,
            "help-theme",
        )
    }

    let mut runtime = Runtime::new((), help_view, SIZE, Env::new(false, 1.0));
    runtime.frame(0.0);
    let tree = runtime.accessibility_json();
    let field = by_key(&tree, "help-theme").expect("field group");
    assert_eq!(
        field.get("description").and_then(Value::as_str),
        Some("Applied to this browser. Choose an appearance")
    );
    // Kit renders prefix/suffix as visible but a11y-hidden asides; the group
    // description above is their accessible form.
    for key in ["prefix", "suffix"] {
        assert!(
            runtime
                .elements()
                .iter()
                .any(|element| element.key.as_deref() == Some(key)
                    && !element.exiting
                    && element.rect[3] > 0.0),
            "{key} aside must be visibly rendered"
        );
    }
    assert!(by_key(field, "error").is_none());
}
