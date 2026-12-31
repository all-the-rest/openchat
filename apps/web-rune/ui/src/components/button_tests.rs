use super::*;
use crate::theme::Tokens;
use rune::{Cx, Env, Runtime, col, rune_json::Value};

const DT: f64 = 1.0 / 60.0;
const SIZE: (f32, f32) = (390.0, 420.0);

#[derive(Default)]
struct ButtonState {
    presses: u32,
    disabled: bool,
    loading: bool,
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

fn variants_view(_: &ButtonState, cx: &mut Cx<ButtonState>) -> El {
    let tokens = Tokens::resolve(cx.system_dark());
    let kit = crate::kit_adapter::kit_from_tokens(tokens);
    let variants = [
        (ButtonVariant::Primary, "Primary action", "button-primary"),
        (ButtonVariant::Neutral, "Neutral action", "button-neutral"),
        (ButtonVariant::Ghost, "Ghost action", "button-ghost"),
        (ButtonVariant::Outline, "Outline action", "button-outline"),
        (ButtonVariant::Danger, "Danger action", "button-danger"),
    ];
    let mut root = col();
    for (variant, label, key) in variants {
        root = root.child(button(
            tokens,
            &kit,
            variant,
            ControlSize::Regular,
            label,
            key,
            false,
            false,
            |state: &mut ButtonState| state.presses += 1,
        ));
    }
    root
}

fn single_view(state: &ButtonState, cx: &mut Cx<ButtonState>) -> El {
    let tokens = Tokens::resolve(cx.system_dark());
    let kit = crate::kit_adapter::kit_from_tokens(tokens);
    button(
        tokens,
        &kit,
        ButtonVariant::Primary,
        ControlSize::Regular,
        "Save changes",
        "single-button",
        state.disabled,
        state.loading,
        |state: &mut ButtonState| state.presses += 1,
    )
}

fn runtime(
    view: fn(&ButtonState, &mut Cx<ButtonState>) -> El,
    state: ButtonState,
    dark: bool,
) -> Runtime<ButtonState> {
    let mut rt = rune::AppSpec::without_init("OpenChat", SIZE, view)
        .with_state(state)
        .headless_runtime(SIZE, Env::new(dark, 1.0));
    rt.frame(0.0);
    rt
}

#[test]
fn each_button_variant_exposes_its_caller_label_and_button_role() {
    let rt = runtime(variants_view, ButtonState::default(), true);
    let tree = rt.accessibility_json();
    for (label, key) in [
        ("Primary action", "button-primary"),
        ("Neutral action", "button-neutral"),
        ("Ghost action", "button-ghost"),
        ("Outline action", "button-outline"),
        ("Danger action", "button-danger"),
    ] {
        let node = by_key(&tree, key).unwrap_or_else(|| panic!("missing {key}"));
        assert_eq!(node.get("role").and_then(Value::as_str), Some("button"));
        assert_eq!(node.get("name").and_then(Value::as_str), Some(label));
        let element = rt
            .elements()
            .into_iter()
            .find(|element| element.key.as_deref() == Some(key))
            .expect("button element");
        assert!(
            element.rect[3] >= 44.0,
            "button hit target: {:?}",
            element.rect
        );
    }
}

#[test]
fn disabled_button_is_not_pressable() {
    let mut rt = runtime(
        single_view,
        ButtonState {
            disabled: true,
            ..ButtonState::default()
        },
        true,
    );
    let tree = rt.accessibility_json();
    let button = by_key(&tree, "single-button").expect("disabled button");
    let states = button
        .get("states")
        .and_then(Value::as_array)
        .expect("button states");
    assert!(
        states
            .iter()
            .any(|state| state.as_str() == Some("disabled"))
    );

    rt.click("single-button");
    rt.frame(DT);
    assert_eq!(rt.state.presses, 0);
}

#[test]
fn loading_button_shows_busy_and_disabled_semantics_and_drops_press() {
    let mut rt = runtime(
        single_view,
        ButtonState {
            loading: true,
            ..ButtonState::default()
        },
        true,
    );
    let tree = rt.accessibility_json();
    let button = by_key(&tree, "single-button").expect("loading button");
    assert_eq!(button.get("role").and_then(Value::as_str), Some("button"));
    assert_eq!(
        button.get("name").and_then(Value::as_str),
        Some("Save changes")
    );
    let states = button
        .get("states")
        .and_then(Value::as_array)
        .expect("button states");
    assert!(
        states
            .iter()
            .any(|state| state.as_str() == Some("disabled"))
    );
    assert!(states.iter().any(|state| state.as_str() == Some("busy")));
    assert!(
        rt.elements()
            .iter()
            .any(|element| element.key.as_deref() == Some("single-button-spinner")),
        "loading state includes a Rune Kit spinner"
    );

    rt.click("single-button");
    rt.frame(DT);
    assert_eq!(rt.state.presses, 0);
}

#[test]
fn kit_focus_ring_ink_clears_three_to_one_on_all_button_surfaces() {
    for dark in [false, true] {
        let tokens = Tokens::resolve(dark);
        let kit = crate::kit_adapter::kit_from_tokens(tokens);
        let focus_ink = kit.c.border_focus;
        let hover_app = crate::theme::opaque_over(tokens.bg_hover(), tokens.bg_app());
        let hover_surface = crate::theme::opaque_over(tokens.bg_hover(), tokens.bg_surface());
        let pressed_app = crate::theme::opaque_over(tokens.bg_selected(), tokens.bg_app());
        let pressed_surface = crate::theme::opaque_over(tokens.bg_selected(), tokens.bg_surface());
        for background in [
            tokens.bg_app(),
            tokens.bg_surface(),
            hover_app,
            hover_surface,
            pressed_app,
            pressed_surface,
        ] {
            assert!(
                tokens.contrast(focus_ink, background) >= 3.0,
                "focus ring contrast failed for dark={dark} on {background:?}"
            );
        }
        let focus_metrics = kit
            .metrics
            .focus_ring
            .unwrap_or_else(|| rune_kit::FocusRingMetrics::kit(&kit));
        assert!(
            focus_metrics.width > 0.0,
            "Rune Kit button skin applies the tested focus ink"
        );
    }
}

#[test]
fn custom_skin_text_clears_aa_on_rest_hover_and_pressed() {
    for dark in [false, true] {
        let tokens = Tokens::resolve(dark);
        let kit = crate::kit_adapter::kit_from_tokens(tokens);
        for variant in [ButtonVariant::Primary, ButtonVariant::Danger] {
            let (_, skin) = skin(tokens, &kit, variant);
            for (state, fill) in [
                ("rest", skin.fill),
                ("hover", crate::theme::opaque_over(skin.hover, skin.fill)),
                (
                    "pressed",
                    crate::theme::opaque_over(skin.pressed, skin.fill),
                ),
            ] {
                assert!(
                    tokens.contrast(skin.ink, fill) >= 4.5,
                    "dark={dark} {variant:?} {state}: ink contrast {:?}",
                    tokens.contrast(skin.ink, fill)
                );
            }
            assert_ne!(skin.hover, skin.fill, "hover feedback for {variant:?}");
            assert_ne!(skin.pressed, skin.fill, "pressed feedback for {variant:?}");
        }
    }
}

#[test]
fn link_facade_exposes_a_link_role_and_label() {
    fn link_view(_: &ButtonState, cx: &mut Cx<ButtonState>) -> El {
        let tokens = Tokens::resolve(cx.system_dark());
        let kit = crate::kit_adapter::kit_from_tokens(tokens);
        link(
            tokens,
            &kit,
            ButtonVariant::Primary,
            ControlSize::Regular,
            "Open details",
            "/details",
            "details-link",
            false,
            Some(|_state: &mut ButtonState| {}),
        )
    }
    let rt = runtime(link_view, ButtonState::default(), false);
    let tree = rt.accessibility_json();
    let node = by_key(&tree, "details-link").expect("link");
    assert_eq!(node.get("role").and_then(Value::as_str), Some("link"));
    assert_eq!(
        node.get("name").and_then(Value::as_str),
        Some("Open details")
    );
}
