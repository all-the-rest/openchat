//! Headless tests for the non-virtual data-list facade.

use super::*;
use rune::{Cx, Env, Runtime, col, row, text};

#[derive(Default)]
struct App {
    empty: bool,
}

fn view(state: &App, _: &mut Cx<App>) -> El {
    let tokens = Tokens::resolve(true);
    let kit = crate::kit_adapter::kit_from_tokens(&tokens);
    let rows = if state.empty {
        Vec::new()
    } else {
        vec![Box::new(|| {
            row()
                .child(text("Alpha").role("rowheader"))
                .child(text("Ready").role("cell"))
        }) as Box<dyn FnOnce() -> El>]
    };
    data_list(
        &tokens,
        &kit,
        "records",
        || {
            row()
                .child(text("Name").role("columnheader"))
                .child(text("Status").role("columnheader"))
        },
        rows,
        || text("No records"),
    )
}

#[test]
fn rows_and_empty_state_keep_table_structure_and_caller_content() {
    let mut rt = Runtime::new(App::default(), view, (480.0, 240.0), Env::new(true, 1.0));
    rt.frame(0.0);
    let tree = rt.accessibility_json().to_string();
    assert!(tree.contains("\"role\":\"table\""), "{tree}");
    assert!(tree.contains("\"role\":\"row\""), "{tree}");
    assert!(
        tree.contains("Name") && tree.contains("Alpha") && tree.contains("Ready"),
        "{tree}"
    );
    assert!(
        rt.elements()
            .iter()
            .any(|element| element.key.as_deref() == Some("separator-0"))
    );

    rt.update(|state, _| state.empty = true);
    rt.frame(1.0 / 60.0);
    let empty_tree = rt.accessibility_json().to_string();
    assert!(empty_tree.contains("No records"), "{empty_tree}");
    assert!(
        empty_tree.contains("\"role\":\"cell\""),
        "empty row must contain a cell: {empty_tree}"
    );
    assert!(
        rt.elements()
            .iter()
            .any(|element| element.key.as_deref() == Some("empty-cell") && !element.exiting),
        "empty-cell element missing"
    );
    assert!(
        !rt.elements()
            .iter()
            .any(|element| element.key.as_deref() == Some("separator-0") && !element.exiting)
    );
}
