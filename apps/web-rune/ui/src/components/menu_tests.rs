//! Headless tests for the menu facade.

use super::*;
use rune::{Cx, Env, Key, KeyEvent, Mods, Runtime, col, el};

#[derive(Default)]
struct App {
    menu: MenuState,
    chosen: Vec<String>,
}

fn view(state: &App, _: &mut Cx<App>) -> El {
    let tokens = Tokens::resolve(true);
    let kit = crate::kit_adapter::kit_from_tokens(&tokens);
    let trigger = el()
        .key("actions-trigger")
        .role("button")
        .label("Actions")
        .size(100.0, 44.0)
        .focusable(true);
    let mut layer = Vec::new();
    let trigger = menu(
        &tokens,
        &kit,
        "actions",
        "Item actions",
        trigger,
        &state.menu,
        |state: &mut App| &mut state.menu,
        [
            MenuItemSpec::new("blocked", "Unavailable").disabled(true),
            MenuItemSpec::new("save", "Save"),
        ],
        |state: &mut App, id| state.chosen.push(id.to_owned()),
        &mut layer,
    );
    rune_kit::root(col().w_full().h_full().child(trigger), layer)
}

#[test]
fn menu_has_accessible_items_touch_targets_and_inert_disabled_row() {
    let mut rt = Runtime::new(
        App {
            menu: MenuState::with_open(true),
            chosen: Vec::new(),
        },
        view,
        (480.0, 360.0),
        Env::new(true, 1.0),
    );
    rt.frame(0.0);
    rt.settle_all();
    rt.frame(0.0);

    let tree = rt.accessibility_json().to_string();
    assert!(tree.contains("\"role\":\"menu\""), "{tree}");
    assert!(
        tree.contains("Unavailable") && tree.contains("Save"),
        "{tree}"
    );
    for key in ["blocked", "save"] {
        let item = rt
            .elements()
            .into_iter()
            .find(|element| element.key.as_deref() == Some(key))
            .unwrap_or_else(|| panic!("missing menu item {key}"));
        assert!(
            item.rect[3] >= 44.0,
            "{key} target is too short: {:?}",
            item.rect
        );
    }

    let (x, y) = rt.find("blocked").expect("disabled menu item");
    rt.pointer_down(x, y);
    rt.pointer_up(x, y);
    rt.frame(1.0 / 60.0);
    assert!(rt.state.chosen.is_empty());
    assert!(
        rt.state.menu.is_open(),
        "disabled selection must not close the menu"
    );

    let (x, y) = rt.find("save").expect("enabled menu item");
    rt.pointer_down(x, y);
    rt.pointer_up(x, y);
    rt.frame(1.0 / 60.0);
    assert_eq!(rt.state.chosen, vec!["save".to_owned()]);
    assert!(
        !rt.state.menu.is_open(),
        "successful selection closes caller-owned state"
    );
}

#[test]
fn escape_closes_the_caller_owned_menu_state() {
    let mut rt = Runtime::new(
        App {
            menu: MenuState::with_open(true),
            chosen: Vec::new(),
        },
        view,
        (480.0, 360.0),
        Env::new(true, 1.0),
    );
    rt.frame(0.0);
    rt.key(KeyEvent {
        key: Key::Escape,
        mods: Mods::default(),
    });
    rt.frame(1.0 / 60.0);
    assert!(!rt.state.menu.is_open());
}
