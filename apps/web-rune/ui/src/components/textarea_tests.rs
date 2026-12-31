use super::*;
use crate::theme::Tokens;
use rune::{Cx, Env, Key, KeyEvent, Mods, Runtime, rune_json::Value};

const SIZE: (f32, f32) = (420.0, 360.0);

#[derive(Default)]
struct FormState {
    edit: TextEdit,
    changes: usize,
    disabled: bool,
}

fn field_view(state: &FormState, cx: &mut Cx<FormState>) -> El {
    let tokens = Tokens::resolve(cx.system_dark());
    let kit = crate::kit_adapter::kit_from_tokens(tokens);
    textarea(
        tokens,
        &kit,
        &state.edit,
        "Notes",
        Some("Add context for the team".into()),
        None,
        2,
        "notes-field",
        state.disabled,
        |state: &mut FormState| &mut state.edit,
        |state: &mut FormState, _| state.changes += 1,
    )
}

fn runtime(state: FormState, dark: bool) -> Runtime<FormState> {
    let mut runtime = Runtime::new(state, field_view, SIZE, Env::new(dark, 1.0));
    runtime.frame(0.0);
    runtime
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
fn textarea_has_named_multiline_control_and_visible_help() {
    let runtime = runtime(FormState::default(), true);
    let tree = runtime.accessibility_json();
    let field = by_key(&tree, "notes-field").expect("field group");
    let editor = by_key(field, "input").expect("multiline editor");
    assert_eq!(field.get("role").and_then(Value::as_str), Some("group"));
    assert_eq!(
        editor.get("role").and_then(Value::as_str),
        Some("multiline-text-input")
    );
    assert_eq!(editor.get("name").and_then(Value::as_str), Some("Notes"));
    assert_eq!(
        field.get("description").and_then(Value::as_str),
        Some("Add context for the team")
    );
    assert!(
        runtime
            .elements()
            .iter()
            .any(
                |element| element.key.as_deref() == Some("notes-field-control")
                    && element.rect[3] >= 44.0
            ),
        "textarea control has a 44 pt minimum target"
    );
}

fn type_text(runtime: &mut Runtime<FormState>, text: &str) {
    for ch in text.chars() {
        let key = if ch == '\n' {
            Key::Enter
        } else {
            Key::Text(ch.to_string())
        };
        runtime.key(KeyEvent {
            key,
            mods: Mods::default(),
        });
        runtime.frame(1.0 / 60.0);
    }
}

#[test]
fn edits_and_change_callback_are_caller_owned_and_disabled_is_inert() {
    let mut runtime = runtime(FormState::default(), false);
    runtime.update(|_, tx| tx.focus("notes-field-control", true));
    runtime.frame(1.0 / 60.0);
    type_text(&mut runtime, "hello");
    assert_eq!(runtime.state.edit.text, "hello");
    // on_change runs once per edit event (per keystroke), like TextInput.
    assert_eq!(runtime.state.changes, 5);

    runtime.update(|state, _| state.disabled = true);
    runtime.frame(3.0 / 60.0);
    type_text(&mut runtime, " world");
    assert_eq!(runtime.state.edit.text, "hello");
    assert_eq!(runtime.state.changes, 5);

    let tree = runtime.accessibility_json();
    let editor = by_key(&tree, "input").expect("disabled editor");
    let states = editor
        .get("states")
        .and_then(Value::as_array)
        .expect("editor states");
    assert!(
        states
            .iter()
            .any(|state| state.as_str() == Some("disabled"))
    );
}

#[test]
fn textarea_grows_from_the_caller_selected_starting_rows() {
    let mut runtime = runtime(FormState::default(), true);
    runtime.update(|_, tx| tx.focus("notes-field-control", true));
    runtime.frame(1.0 / 60.0);
    let before = runtime
        .elements()
        .into_iter()
        .find(|element| element.key.as_deref() == Some("notes-field-control"))
        .expect("textarea control")
        .rect[3];

    type_text(&mut runtime, "first\nsecond\nthird\nfourth");
    for frame in 2..=90 {
        runtime.frame(frame as f64 / 60.0);
    }
    let after = runtime
        .elements()
        .into_iter()
        .find(|element| element.key.as_deref() == Some("notes-field-control"))
        .expect("grown textarea control")
        .rect[3];
    assert!(after > before + 1.0, "rows=2 grows: {before} -> {after}");
}

#[test]
fn validation_error_replaces_suffix_and_is_announced_assertively() {
    fn error_view(_: &(), cx: &mut Cx<()>) -> El {
        let tokens = Tokens::resolve(cx.system_dark());
        let kit = crate::kit_adapter::kit_from_tokens(tokens);
        textarea(
            tokens,
            &kit,
            &TextEdit::default(),
            "Notes",
            Some("Visible guidance".into()),
            Some("Notes are required".into()),
            3,
            "error-notes",
            false,
            |_: &mut ()| unreachable!(),
            |_: &mut (), _| {},
        )
    }
    let mut runtime = Runtime::new((), error_view, SIZE, Env::new(true, 1.0));
    runtime.frame(0.0);
    let tree = runtime.accessibility_json();
    let field = by_key(&tree, "error-notes").expect("field");
    let editor = by_key(field, "input").expect("editor");
    assert_eq!(
        editor.get("description").and_then(Value::as_str),
        Some("Notes are required")
    );
    let error = by_key(field, "error").expect("assertive error");
    assert_eq!(
        error.get("name").and_then(Value::as_str),
        Some("Notes are required")
    );
    assert!(
        error
            .get("states")
            .and_then(Value::as_array)
            .is_some_and(|states| states
                .iter()
                .any(|state| state.as_str() == Some("live-assertive")))
    );
}
