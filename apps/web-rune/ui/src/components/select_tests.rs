use super::*;
use rune::{Cx, El, Env, Key, KeyEvent, Mods, Tx, col};

struct App {
    combo: ComboboxState,
    disabled_combo: ComboboxState,
    selected: Option<String>,
    changes: usize,
}

const OPTIONS: &[(&str, &str)] = &[("light", "Light"), ("dark", "Dark")];

fn pairs() -> Vec<(String, String)> {
    OPTIONS
        .iter()
        .map(|(id, label)| ((*id).to_owned(), (*label).to_owned()))
        .collect()
}

fn view(state: &App, _: &mut Cx<App>) -> El {
    let tokens = Tokens::resolve(true);
    let kit = crate::kit_adapter::kit_from_tokens(tokens);
    let options = pairs();
    col()
        .gap(12.0)
        .child(single_select(
            tokens,
            &kit,
            &state.combo,
            &options,
            state.selected.as_deref(),
            "theme",
            "Theme",
            "Choose a theme",
            "Search themes",
            "Filter themes",
            "No themes found",
            Some("Controls the app appearance."),
            Some("Choose a theme before saving."),
            false,
            |state: &mut App| &mut state.combo,
            |state: &mut App, id, _: &mut Tx| {
                state.selected = Some(id.to_owned());
                state.changes += 1;
            },
        ))
        .child(single_select(
            tokens,
            &kit,
            &state.disabled_combo,
            &options,
            Some("light"),
            "disabled-theme",
            "Disabled theme",
            "Choose a theme",
            "Search themes",
            "Filter themes",
            "No themes found",
            None,
            None,
            true,
            |state: &mut App| &mut state.disabled_combo,
            |state: &mut App, _: &str, _: &mut Tx| state.changes += 1,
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

/// The custom trigger's press wrapper shares its key with the combo-box
/// node inside it; find the node that actually carries the role.
fn trigger_node<'a>(tree: &'a rune::rune_json::Value, key: &str) -> &'a rune::rune_json::Value {
    fn find<'a>(node: &'a rune::rune_json::Value, key: &str) -> Option<&'a rune::rune_json::Value> {
        if node.get("key").and_then(rune::rune_json::Value::as_str) == Some(key)
            && node.get("role").and_then(rune::rune_json::Value::as_str) == Some("combo-box")
        {
            return Some(node);
        }
        node.get("children")?
            .as_array()?
            .iter()
            .find_map(|child| find(child, key))
    }
    find(tree, key).unwrap_or_else(|| panic!("missing combo-box trigger {key}"))
}

fn runtime() -> rune::Runtime<App> {
    let mut runtime = rune::Runtime::new(
        App {
            combo: ComboboxState::default(),
            disabled_combo: ComboboxState::default(),
            selected: Some("light".into()),
            changes: 0,
        },
        view,
        (480.0, 360.0),
        Env::new(true, 1.0),
    );
    runtime.frame(0.0);
    runtime
}

#[test]
fn select_exposes_label_value_description_and_touch_target() {
    let runtime = runtime();
    let tree = runtime.accessibility_json();
    let trigger = trigger_node(&tree, "theme-trigger");
    assert_eq!(trigger["role"], "combo-box");
    assert_eq!(trigger["name"], "Theme");
    assert_eq!(trigger["value"], "Light");
    // The combobox trigger itself carries name/value; the description and
    // the Field error attach to the control/field group nodes around it.
    fn has_description(node: &rune::rune_json::Value, needle: &str) -> bool {
        node.get("description")
            .and_then(rune::rune_json::Value::as_str)
            .is_some_and(|description| description.contains(needle))
            || node
                .get("children")
                .and_then(rune::rune_json::Value::as_array)
                .is_some_and(|children| children.iter().any(|child| has_description(child, needle)))
    }
    assert!(
        has_description(&tree, "Controls the app appearance."),
        "description text missing from the field accessibility tree"
    );
    assert!(
        has_description(&tree, "Choose a theme before saving."),
        "error text missing from the field accessibility tree"
    );
    assert!(
        runtime.elements().iter().any(|element| {
            element.key.as_deref() == Some("theme-trigger") && element.rect[3] >= 44.0
        }),
        "select trigger must be at least 44 pt high",
    );
}

#[test]
fn selection_handler_fires_and_disabled_select_does_not_open_or_choose() {
    let mut runtime = runtime();
    runtime.click("theme-trigger");
    runtime.settle_all();
    runtime.frame(1.0 / 60.0);
    runtime.click("theme-option-dark");
    runtime.settle_all();
    runtime.frame(1.0 / 60.0);
    assert_eq!(runtime.state.selected.as_deref(), Some("dark"));
    assert_eq!(runtime.state.changes, 1);

    runtime.update(|state, _| state.selected = Some("light".into()));
    runtime.frame(1.0 / 60.0);
    runtime.click("theme-trigger");
    runtime.settle_all();
    runtime.key(KeyEvent {
        key: Key::Down,
        mods: Mods::default(),
    });
    runtime.settle_all();
    runtime.key(KeyEvent {
        key: Key::Enter,
        mods: Mods::default(),
    });
    runtime.settle_all();
    runtime.frame(1.0 / 60.0);
    assert_eq!(runtime.state.selected.as_deref(), Some("dark"));
    assert_eq!(
        runtime.state.changes, 2,
        "keyboard selection invokes the caller handler"
    );

    let tree = runtime.accessibility_json();
    let disabled = trigger_node(&tree, "disabled-theme-trigger");
    assert_eq!(disabled["role"], "combo-box");
    assert!(
        disabled["states"]
            .as_array()
            .is_some_and(|states| states.iter().any(|state| state == "disabled")),
    );
    runtime.click("disabled-theme-trigger");
    runtime.settle_all();
    runtime.frame(1.0 / 60.0);
    assert!(!runtime.state.disabled_combo.is_open());
    assert_eq!(runtime.state.changes, 2);
}

#[test]
fn placeholder_and_invalid_inks_clear_aa_on_the_trigger_fill() {
    for dark in [false, true] {
        let tokens = Tokens::resolve(dark);
        let kit = crate::kit_adapter::kit_from_tokens(tokens);
        assert!(
            tokens.contrast(kit.c.text_muted, tokens.bg_surface()) >= 4.5,
            "placeholder ink contrast failed for dark={dark}: {}",
            tokens.contrast(kit.c.text_muted, tokens.bg_surface())
        );
        assert!(
            tokens.contrast(kit.c.danger.fg, tokens.bg_surface()) >= 4.5,
            "invalid ink contrast failed for dark={dark}: {}",
            tokens.contrast(kit.c.danger.fg, tokens.bg_surface())
        );
    }
    // The themed select in the test view carries an error, so its trigger
    // must expose the invalid state.
    let runtime = runtime();
    let tree = runtime.accessibility_json();
    let trigger = trigger_node(&tree, "theme-trigger");
    assert!(
        trigger["states"]
            .as_array()
            .is_some_and(|states| states.iter().any(|state| state == "invalid")),
        "invalid trigger states were: {:?}",
        trigger["states"]
    );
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
