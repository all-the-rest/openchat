//! OpenChat's single-select facade over Rune Kit's searchable Combobox.

use rune::Tx;
use rune_kit::{Combobox, ComboboxOption, ComboboxState, Field};

use crate::theme::Tokens;

/// Builds an accessible single-select field from caller-owned `(id, label)`
/// pairs. The popup's state and selected value remain caller-owned.
#[allow(clippy::too_many_arguments)]
pub fn single_select<M: 'static>(
    tokens: &Tokens,
    kit: &rune_kit::Kit,
    state: &ComboboxState,
    options: &[(String, String)],
    selected: Option<&str>,
    key: impl Into<String>,
    label: impl Into<String>,
    placeholder: impl Into<String>,
    search_label: impl Into<String>,
    search_placeholder: impl Into<String>,
    empty_message: impl Into<String>,
    description: Option<&str>,
    error: Option<&str>,
    disabled: bool,
    access: impl for<'a> Fn(&'a mut M) -> &'a mut ComboboxState + 'static,
    on_change: impl Fn(&mut M, &str, &mut Tx) + 'static,
) -> rune::El {
    let key = key.into();
    let label = label.into();
    let placeholder = placeholder.into();
    let description = description.filter(|text| !text.trim().is_empty());
    let error = error.filter(|text| !text.trim().is_empty());
    // Kit's built-in trigger is a Select field at Kit's own height; supply a
    // 44 pt custom trigger so the field matches OpenChat's touch floor.
    // Kit still binds open/close, expanded state, and anchoring to it.
    let invalid = error.is_some();
    let (trigger_text, trigger_ink) = match selected.and_then(|id| {
        options
            .iter()
            .find(|(option_id, _)| option_id == id)
            .map(|(_, option_label)| option_label.clone())
    }) {
        Some(value) => (value, tokens.text_primary()),
        // Kit-adapted muted ink is stepped to clear 4.5:1 on the surface
        // fill; the raw muted token does not.
        None => (placeholder.clone(), kit.c.text_muted),
    };
    let (trigger_ink, trigger_border) = if invalid {
        (kit.c.danger.fg, kit.c.danger.border)
    } else {
        (trigger_ink, tokens.border_subtle())
    };
    let options: Vec<_> = options
        .iter()
        .map(|(id, label)| ComboboxOption::new(id.clone(), label.clone()))
        .collect();
    let mut layer = Vec::new();
    let trigger = rune::row()
        .key(format!("{key}-trigger"))
        .role("combobox")
        .label(label.clone())
        .a11y_value(trigger_text.clone())
        .focusable(true)
        .press_on_return()
        .w_full()
        .min_h(44.0)
        .px(12.0)
        .center_y()
        .fill(tokens.bg_surface())
        .border(1.0, trigger_border)
        .radius(8.0)
        .child(
            rune::text(trigger_text)
                .font(rune::tok::type_::BODY)
                .color(trigger_ink),
        );
    let control = Combobox::new(key.clone(), state, &options, access)
        .label(label.clone())
        .current(selected)
        .placeholder(placeholder)
        .trigger(trigger)
        .search_label(search_label)
        .search_placeholder(search_placeholder)
        .empty_message(empty_message)
        .fill()
        .disabled(disabled)
        .invalid(error.is_some())
        .on_choose(on_change)
        .build(kit, &mut layer)
        .min_h(44.0);
    let control = if let Some(description) = description {
        control.description(description)
    } else {
        control
    };

    let mut field = Field::new().label(label).control(control);
    if let Some(description) = description {
        field = field.prefix(description);
    }
    if let Some(error) = error {
        field = field.error(error);
    }
    field.build(kit).children(layer)
}

#[cfg(test)]
#[path = "select_tests.rs"]
mod tests;
