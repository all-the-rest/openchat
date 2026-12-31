//! OpenChat's labelled, bound single-line text field.

use rune::{TextEdit, Tx};
use rune_kit::{Field, TextInput as KitTextInput};

use crate::theme::Tokens;

/// Builds a caller-localized text field whose `TextEdit` remains owned by the
/// caller's Rune state.
///
/// `on_edit` is the Rune binding accessor; `on_change` is the caller's edit
/// hook (pass a no-op when no additional work is needed); `on_submit` runs on
/// Return while the field is focused (pass `None` for plain fields). A secure
/// caller edit (`TextEdit::secure`) renders masked.
pub fn text_input<M: 'static, S>(
    _tokens: &Tokens,
    kit: &rune_kit::Kit,
    value: &TextEdit,
    key: impl Into<String>,
    label: impl Into<String>,
    placeholder: impl Into<String>,
    description: Option<&str>,
    error: Option<&str>,
    disabled: bool,
    on_edit: impl for<'a> Fn(&'a mut M) -> &'a mut TextEdit + 'static,
    on_change: impl Fn(&mut M, &mut Tx) + 'static,
    on_submit: Option<S>,
) -> rune::El
where
    S: Fn(&mut M, &mut Tx) + 'static,
{
    let key = key.into();
    let label = label.into();
    let placeholder = placeholder.into();
    let description = description.filter(|text| !text.trim().is_empty());
    let error = error.filter(|text| !text.trim().is_empty());

    let mut input = KitTextInput::new(value)
        .label(label.clone())
        .description(description.unwrap_or_default())
        .placeholder(placeholder)
        .width(None)
        .height(44.0)
        .invalid(error.is_some())
        .disabled(disabled)
        .on_edit(on_edit)
        .on_change(on_change);
    if value.is_secure() {
        input = input.secure();
    }
    if let Some(handler) = on_submit {
        input = input.on_submit(handler);
    }
    let control = input.build(kit).key(key.clone()).min_h(44.0);

    let mut field = Field::new().label(label).control(control);
    if let Some(description) = description {
        field = field.prefix(description);
    }
    if let Some(error) = error {
        field = field.error(error);
    }
    field.build(kit).key(format!("{key}-field"))
}

#[cfg(test)]
#[path = "text_input_tests.rs"]
mod tests;
