//! Headless tests for the dialog facades.

use super::*;
use rune::{Cx, Env, Key, KeyEvent, Mods, Runtime, col, el, text};

#[derive(Default)]
struct App {
    open: bool,
    confirmed: usize,
    cancelled: usize,
}

fn confirm_view(state: &App, _: &mut Cx<App>) -> El {
    let tokens = Tokens::resolve(true);
    let kit = crate::kit_adapter::kit_from_tokens(&tokens);
    let mut layer = Vec::new();
    confirm_dialog(
        &tokens,
        &kit,
        "confirm",
        "Remove this item?",
        "This action cannot be undone.",
        "Remove",
        "Cancel",
        state.open,
        true,
        |state: &mut App| {
            state.confirmed += 1;
            state.open = false;
        },
        |state: &mut App| {
            state.cancelled += 1;
            state.open = false;
        },
        &mut layer,
    );
    rune_kit::root(col().w_full().h_full(), layer)
}

fn generic_view(state: &App, _: &mut Cx<App>) -> El {
    let tokens = Tokens::resolve(true);
    let kit = crate::kit_adapter::kit_from_tokens(&tokens);
    let mut layer = Vec::new();
    dialog(
        &tokens,
        &kit,
        "generic",
        "Details",
        Some("More information."),
        "Close",
        state.open,
        text("Caller content"),
        |state: &mut App| state.open = false,
        &mut layer,
    );
    rune_kit::root(col().w_full().h_full(), layer)
}

fn has_key(rt: &Runtime<App>, key: &str) -> bool {
    rt.elements()
        .iter()
        .any(|element| element.key.as_deref() == Some(key) && !element.exiting)
}

#[test]
fn confirmation_exposes_alertdialog_actions_and_44_point_targets() {
    let mut rt = Runtime::new(
        App {
            open: true,
            ..App::default()
        },
        confirm_view,
        (480.0, 360.0),
        Env::new(true, 1.0),
    );
    rt.frame(0.0);
    rt.settle_all();
    rt.frame(0.0);

    let tree = rt.accessibility_json().to_string();
    assert!(tree.contains("alert-dialog"), "{tree}");
    assert!(tree.contains("Remove this item?"), "{tree}");
    assert!(tree.contains("This action cannot be undone."), "{tree}");
    assert!(tree.contains("Remove") && tree.contains("Cancel"), "{tree}");

    let tokens = Tokens::resolve(true);
    let kit = crate::kit_adapter::kit_from_tokens(tokens);
    for key in ["confirm-cancel", "confirm-confirm"] {
        let action = rt
            .elements()
            .into_iter()
            .find(|element| element.key.as_deref() == Some(key))
            .unwrap_or_else(|| panic!("missing dialog action {key}"));
        assert!(
            action.rect[3] >= 44.0,
            "{key} target is too short: {:?}",
            action.rect
        );
        if key == "confirm-confirm" {
            assert_eq!(
                action.fill, kit.c.danger.bg,
                "destructive confirm uses Kit danger tone"
            );
        }
    }

    let (x, y) = rt.find("confirm-confirm").expect("confirm action");
    rt.pointer_down(x, y);
    rt.pointer_up(x, y);
    rt.frame(1.0 / 60.0);
    assert_eq!(rt.state.confirmed, 1);
    assert!(!rt.state.open);
}

#[test]
fn closed_confirmation_has_no_dialog_or_action_controls() {
    let mut rt = Runtime::new(
        App::default(),
        confirm_view,
        (480.0, 360.0),
        Env::new(true, 1.0),
    );
    rt.frame(0.0);
    assert!(!has_key(&rt, "confirm-confirm"));
    assert!(!rt.accessibility_json().to_string().contains("alertdialog"));
}

#[test]
fn escape_runs_the_cancel_handler_and_closed_dialog_is_not_visible() {
    let mut rt = Runtime::new(
        App {
            open: true,
            ..App::default()
        },
        confirm_view,
        (480.0, 360.0),
        Env::new(true, 1.0),
    );
    rt.frame(0.0);
    rt.key(KeyEvent {
        key: Key::Escape,
        mods: Mods::default(),
    });
    rt.frame(1.0 / 60.0);

    assert_eq!(rt.state.cancelled, 1);
    assert!(!rt.state.open);
    assert!(!has_key(&rt, "confirm-confirm"));
}

#[test]
fn generic_dialog_renders_caller_content_and_closes_through_kit() {
    let mut rt = Runtime::new(
        App {
            open: true,
            ..App::default()
        },
        generic_view,
        (480.0, 360.0),
        Env::new(true, 1.0),
    );
    rt.frame(0.0);
    let tree = rt.accessibility_json().to_string();
    assert!(tree.contains("dialog"), "{tree}");
    assert!(tree.contains("Caller content"), "{tree}");
    let close = rt
        .elements()
        .into_iter()
        .find(|element| element.key.as_deref() == Some("close"))
        .expect("dialog close action");
    assert!(
        close.rect[2] >= 44.0 && close.rect[3] >= 44.0,
        "close target is too small: {:?}",
        close.rect
    );

    rt.key(KeyEvent {
        key: Key::Escape,
        mods: Mods::default(),
    });
    rt.frame(1.0 / 60.0);
    assert!(!rt.state.open);
}
