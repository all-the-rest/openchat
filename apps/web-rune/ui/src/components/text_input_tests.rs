use super::*;
use rune::{Cx, El, Env, Key, KeyEvent, Mods, TextEdit, Tx, col};

struct App {
    name: TextEdit,
    placeholder: TextEdit,
    disabled: TextEdit,
    edits: usize,
    disabled_edits: usize,
}

fn view(state: &App, _: &mut Cx<App>) -> El {
    let tokens = Tokens::resolve(true);
    let kit = crate::kit_adapter::kit_from_tokens(tokens);
    col()
        .gap(8.0)
        .child(text_input(
            tokens,
            &kit,
            &state.name,
            "name-input",
            "Display name",
            "Your name",
            Some("Shown to other people."),
            None,
            false,
            |state: &mut App| &mut state.name,
            |state: &mut App, _: &mut Tx| state.edits += 1,
            None::<fn(&mut App, &mut Tx)>,
        ))
        .child(text_input(
            tokens,
            &kit,
            &state.placeholder,
            "placeholder-input",
            "",
            "Search messages",
            None,
            None,
            false,
            |state: &mut App| &mut state.placeholder,
            |_: &mut App, _: &mut Tx| {},
            None::<fn(&mut App, &mut Tx)>,
        ))
        .child(text_input(
            tokens,
            &kit,
            &state.disabled,
            "disabled-input",
            "Disabled",
            "Not editable",
            None,
            None,
            true,
            |state: &mut App| &mut state.disabled,
            |state: &mut App, _: &mut Tx| state.disabled_edits += 1,
            None::<fn(&mut App, &mut Tx)>,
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
            name: TextEdit::new("Ada"),
            placeholder: TextEdit::new(""),
            disabled: TextEdit::new("Keep"),
            edits: 0,
            disabled_edits: 0,
        },
        view,
        (480.0, 320.0),
        Env::new(true, 1.0),
    );
    runtime.frame(0.0);
    runtime
}

#[test]
fn field_label_placeholder_value_and_description_are_accessible() {
    let runtime = runtime();
    let tree = runtime.accessibility_json();
    let name = by_key(&tree, "name-input").expect("named input");
    let editor = by_key(name, "input").expect("inner editor");
    assert_eq!(editor["role"], "text-input");
    assert_eq!(editor["name"], "Display name");
    assert_eq!(editor["value"], "Ada");
    assert!(
        editor["description"]
            .as_str()
            .is_some_and(|description| description.contains("Shown to other people.")),
    );

    let placeholder = by_key(&tree, "placeholder-input").expect("placeholder input");
    let editor = by_key(placeholder, "input").expect("inner placeholder editor");
    assert_eq!(editor["role"], "text-input");
    assert_eq!(editor["name"], "Search messages");
    assert!(
        runtime
            .elements()
            .iter()
            .any(|element| element.key.as_deref() == Some("name-input") && element.rect[3] >= 44.0),
        "text-input hit target must be at least 44 pt high",
    );
}

#[test]
fn editable_input_updates_its_bound_value_and_disabled_input_ignores_keys() {
    let mut runtime = runtime();
    runtime.update(|_, tx| tx.focus("name-input", true));
    runtime.frame(1.0 / 60.0);
    runtime.key(KeyEvent {
        key: Key::Text("!".into()),
        mods: Mods::default(),
    });
    runtime.frame(1.0 / 60.0);
    assert!(runtime.state.name.text.contains('!'));
    assert_eq!(runtime.state.edits, 1);

    let tree = runtime.accessibility_json();
    let disabled = by_key(&tree, "disabled-input").expect("disabled field");
    let editor = by_key(disabled, "input").expect("disabled editor");
    assert_eq!(editor["role"], "text-input");
    assert!(
        editor["states"]
            .as_array()
            .is_some_and(|states| states.iter().any(|state| state == "disabled")),
    );
    runtime.update(|_, tx| tx.focus("disabled-input", true));
    runtime.frame(1.0 / 60.0);
    runtime.key(KeyEvent {
        key: Key::Text("x".into()),
        mods: Mods::default(),
    });
    runtime.frame(1.0 / 60.0);
    assert_eq!(runtime.state.disabled.text, "Keep");
    assert_eq!(
        runtime.state.disabled_edits, 0,
        "disabled input must not run change handlers"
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
