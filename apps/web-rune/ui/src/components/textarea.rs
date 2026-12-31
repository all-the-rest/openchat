//! Bound multi-line form fields over Rune Kit's accessible text area and field.

use rune::{El, TextEdit, Tx};
use rune_kit::{Field as KitField, State, TextArea as KitTextArea};

use crate::theme::Tokens;

/// Builds an i18n-ready multi-line field. `rows` is clamped to 1..=24, is the
/// starting height, and the field grows by up to five rows before scrolling.
///
/// The caller owns the `TextEdit`, validation state, and callbacks. Plain
/// Return inserts a newline; form submission remains the caller's concern.
pub fn textarea<M: 'static>(
    _tokens: &Tokens,
    kit: &rune_kit::Kit,
    edit: &TextEdit,
    label: impl Into<String>,
    description: Option<String>,
    error: Option<String>,
    rows: usize,
    key: impl Into<String>,
    disabled: bool,
    on_edit: impl for<'a> Fn(&'a mut M) -> &'a mut TextEdit + 'static,
    on_change: impl Fn(&mut M, &mut Tx) + 'static,
) -> El {
    let key = key.into();
    let label = label.into();
    let rows = rows.clamp(1, 24);
    let invalid = error
        .as_deref()
        .is_some_and(|message| !message.trim().is_empty());
    let control = KitTextArea::new(edit)
        .label(label.clone())
        .width(None)
        .rows(rows)
        .auto_grow(rows, rows + 5)
        .return_inserts_newline(true)
        .state(if disabled {
            State::Disabled
        } else {
            State::Rest
        })
        .invalid(invalid)
        .on_edit(on_edit)
        .on_change(on_change)
        .build(kit)
        .key(format!("{key}-control"))
        .min_h(44.0);

    let mut field = KitField::new().label(label).control(control);
    if let Some(description) = description {
        field = field.prefix(description);
    }
    if let Some(error) = error {
        field = field.error(error);
    }
    field.build(kit).key(key)
}

#[cfg(test)]
#[path = "textarea_tests.rs"]
mod tests;
