//! Headless tests for the popover facade.

use super::*;
use rune::{Cx, Env, Key, KeyEvent, Mods, Runtime, col, el, text};

#[derive(Default)]
struct App {
    open: bool,
    closes: usize,
}

fn view(state: &App, _: &mut Cx<App>) -> El {
    let tokens = Tokens::resolve(true);
    let kit = crate::kit_adapter::kit_from_tokens(&tokens);
    let anchor = el()
        .key("popover-anchor")
        .role("button")
        .label("Open options")
        .absolute(20.0, 20.0)
        .size(100.0, 44.0)
        .focusable(true);
    let mut layer = Vec::new();
    popover(
        &tokens,
        &kit,
        "options",
        "popover-anchor",
        "Options",
        state.open,
        Placement::BottomStart,
        text("Popover content"),
        |state: &mut App| {
            state.open = false;
            state.closes += 1;
        },
        &mut layer,
    );
    rune_kit::root(col().w_full().h_full().child(anchor), layer)
}

fn runtime() -> Runtime<App> {
    let mut rt = Runtime::new(
        App {
            open: true,
            ..App::default()
        },
        view,
        (480.0, 360.0),
        Env::new(true, 1.0),
    );
    rt.frame(0.0);
    rt.settle_all();
    rt.frame(0.0);
    rt
}

#[test]
fn open_popover_has_named_dialog_role_and_escape_dismisses() {
    let mut rt = runtime();
    let tree = rt.accessibility_json().to_string();
    assert!(tree.contains("\"role\":\"dialog\""), "{tree}");
    assert!(tree.contains("\"name\":\"Options\""), "{tree}");
    assert!(tree.contains("Popover content"), "{tree}");

    rt.key(KeyEvent {
        key: Key::Escape,
        mods: Mods::default(),
    });
    rt.frame(1.0 / 60.0);
    assert_eq!(rt.state.closes, 1);
    assert!(!rt.state.open);
}

#[test]
fn outside_press_dismisses_open_popover() {
    let mut rt = runtime();
    rt.pointer_down(440.0, 330.0);
    rt.pointer_up(440.0, 330.0);
    rt.frame(1.0 / 60.0);
    assert_eq!(rt.state.closes, 1);
    assert!(!rt.state.open);
}

#[test]
fn closed_popover_does_not_mount_its_surface() {
    let mut rt = Runtime::new(App::default(), view, (480.0, 360.0), Env::new(true, 1.0));
    rt.frame(0.0);
    let tree = rt.accessibility_json().to_string();
    assert!(!tree.contains("\"name\":\"Options\""), "{tree}");
    assert!(!tree.contains("Popover content"), "{tree}");
}
