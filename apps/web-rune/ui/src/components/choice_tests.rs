use super::*;
use rune::{Cx, El, Env, Key, KeyEvent, Mods, Tx, col};

struct App {
    switch_on: bool,
    checkbox_on: bool,
    switch_changes: usize,
    checkbox_changes: usize,
    disabled_changes: usize,
    selected: Option<String>,
    radio_changes: usize,
}

fn options() -> Vec<(String, String)> {
    vec![
        ("compact".into(), "Compact".into()),
        ("comfortable".into(), "Comfortable".into()),
    ]
}

fn view(state: &App, _: &mut Cx<App>) -> El {
    let tokens = Tokens::resolve(true);
    let kit = crate::kit_adapter::kit_from_tokens(tokens);
    let choices = options();
    col()
        .gap(8.0)
        .child(switch(
            tokens,
            &kit,
            "auto-save",
            "Auto-save",
            Some("Save changes automatically."),
            state.switch_on,
            false,
            |state: &mut App, value, _: &mut Tx| {
                state.switch_on = value;
                state.switch_changes += 1;
            },
        ))
        .child(checkbox(
            tokens,
            &kit,
            "sync-files",
            "Sync files",
            Some("Keep the local folder updated."),
            state.checkbox_on,
            false,
            |state: &mut App, value, _: &mut Tx| {
                state.checkbox_on = value;
                state.checkbox_changes += 1;
            },
        ))
        .child(switch(
            tokens,
            &kit,
            "disabled-switch",
            "Disabled switch",
            None,
            false,
            true,
            |state: &mut App, _: bool, _: &mut Tx| state.disabled_changes += 1,
        ))
        .child(checkbox(
            tokens,
            &kit,
            "disabled-checkbox",
            "Disabled checkbox",
            None,
            false,
            true,
            |state: &mut App, _: bool, _: &mut Tx| state.disabled_changes += 1,
        ))
        .child(radio_group(
            tokens,
            &kit,
            "density",
            "Density",
            Some("Choose how much content is shown."),
            &choices,
            state.selected.as_deref(),
            false,
            |state: &mut App, id, _: &mut Tx| {
                state.selected = Some(id.to_owned());
                state.radio_changes += 1;
            },
        ))
        .child(radio_group(
            tokens,
            &kit,
            "disabled-density",
            "Disabled density",
            None,
            &choices,
            Some("compact"),
            true,
            |state: &mut App, _: &str, _: &mut Tx| state.disabled_changes += 1,
        ))
}

fn by_key<'a>(tree: &'a rune::rune_json::Value, key: &str) -> Option<&'a rune::rune_json::Value> {
    if tree.get("key").and_then(rune::rune_json::Value::as_str) == Some(key) {
        return Some(tree);
    }
    tree.get("children")?
        .as_array()?
        .iter()
        .find_map(|child| by_key(child, key))
}

fn runtime() -> rune::Runtime<App> {
    let mut runtime = rune::Runtime::new(
        App {
            switch_on: false,
            checkbox_on: false,
            switch_changes: 0,
            checkbox_changes: 0,
            disabled_changes: 0,
            selected: Some("compact".into()),
            radio_changes: 0,
        },
        view,
        (520.0, 600.0),
        Env::new(true, 1.0),
    );
    runtime.frame(0.0);
    runtime
}

#[test]
fn switch_checkbox_and_radio_group_have_named_roles_and_touch_targets() {
    let runtime = runtime();
    let tree = runtime.accessibility_json();
    for (key, role, name) in [
        ("auto-save", "switch", "Auto-save"),
        ("sync-files", "check-box", "Sync files"),
        ("density", "radio-group", "Density"),
        ("density-option-0", "radio-button", "Compact"),
    ] {
        let node = by_key(&tree, key).unwrap_or_else(|| panic!("missing {key}"));
        assert_eq!(node["role"], role, "role for {key}");
        assert_eq!(node["name"], name, "name for {key}");
    }
    for key in [
        "auto-save",
        "sync-files",
        "density-option-0",
        "density-option-1",
    ] {
        assert!(
            runtime
                .elements()
                .iter()
                .any(|element| element.key.as_deref() == Some(key) && element.rect[3] >= 44.0),
            "{key} hit target must be at least 44 pt high",
        );
    }
}

#[test]
fn choices_change_on_click_and_keyboard_but_disabled_choices_stay_inert() {
    let mut runtime = runtime();
    runtime.click("auto-save");
    assert!(runtime.state.switch_on);
    assert_eq!(runtime.state.switch_changes, 1);

    runtime.update(|_, tx| tx.focus("sync-files", true));
    runtime.frame(1.0 / 60.0);
    runtime.key(KeyEvent {
        key: Key::Text(" ".into()),
        mods: Mods::default(),
    });
    runtime.frame(1.0 / 60.0);
    assert!(runtime.state.checkbox_on);
    assert_eq!(runtime.state.checkbox_changes, 1);

    runtime.click("density-option-1");
    assert_eq!(runtime.state.selected.as_deref(), Some("comfortable"));
    assert_eq!(runtime.state.radio_changes, 1);
    runtime.update(|state, _| state.selected = Some("compact".into()));
    runtime.frame(1.0 / 60.0);
    runtime.update(|_, tx| tx.focus("density-option-0", true));
    runtime.frame(1.0 / 60.0);
    runtime.key(KeyEvent {
        key: Key::Down,
        mods: Mods::default(),
    });
    runtime.frame(1.0 / 60.0);
    assert_eq!(runtime.state.selected.as_deref(), Some("comfortable"));
    assert_eq!(runtime.state.radio_changes, 2);

    runtime.click("disabled-switch");
    runtime.click("disabled-checkbox");
    runtime.click("disabled-density-option-1");
    assert_eq!(runtime.state.disabled_changes, 0);
    let tree = runtime.accessibility_json();
    for key in ["disabled-switch", "disabled-checkbox", "disabled-density"] {
        let node = by_key(&tree, key).unwrap_or_else(|| panic!("missing {key}"));
        assert!(
            node["states"]
                .as_array()
                .is_some_and(|states| states.iter().any(|state| state == "disabled")),
            "{key} should expose its disabled state",
        );
    }
}

#[test]
fn focus_ink_clears_three_to_one_on_app_surface_and_interaction_surfaces() {
    for dark in [false, true] {
        let tokens = Tokens::resolve(dark);
        let kit = crate::kit_adapter::kit_from_tokens(tokens);
        let focus = kit.c.border_focus;
        let mut backgrounds = vec![tokens.bg_app(), tokens.bg_surface()];
        for base in [tokens.bg_app(), tokens.bg_surface()] {
            backgrounds.push(crate::theme::opaque_over(tokens.bg_hover(), base));
            backgrounds.push(crate::theme::opaque_over(tokens.bg_selected(), base));
        }
        for background in backgrounds {
            assert!(
                tokens.contrast(focus, background) >= 3.0,
                "focus contrast in dark={dark}: {}",
                tokens.contrast(focus, background),
            );
        }
    }
}
