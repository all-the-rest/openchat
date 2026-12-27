//! OpenChat switch, checkbox, and radio-group facades.

use std::rc::Rc;

use rune::{Tx, row, text};
use rune_kit::{Checkbox as KitCheckbox, RadioGroup, RadioItem, Switch as KitSwitch};

use crate::theme::Tokens;

/// Builds a labelled switch with a caller-owned checked value.
pub fn switch<M: 'static>(
    _tokens: &Tokens,
    kit: &rune_kit::Kit,
    key: impl Into<String>,
    label: impl Into<String>,
    description: Option<&str>,
    checked: bool,
    disabled: bool,
    on_change: impl Fn(&mut M, bool, &mut Tx) + 'static,
) -> rune::El {
    let next = !checked;
    let mut control = KitSwitch::new(checked)
        .key(key)
        .label(label)
        .disabled(disabled)
        .on_toggle_tx(move |state: &mut M, tx| on_change(state, next, tx));
    if let Some(description) = description.filter(|text| !text.trim().is_empty()) {
        control = control.description(description);
    }
    control.build(kit).min_h(44.0)
}

/// Builds a labelled checkbox with a caller-owned checked value.
pub fn checkbox<M: 'static>(
    _tokens: &Tokens,
    kit: &rune_kit::Kit,
    key: impl Into<String>,
    label: impl Into<String>,
    description: Option<&str>,
    checked: bool,
    disabled: bool,
    on_change: impl Fn(&mut M, bool, &mut Tx) + 'static,
) -> rune::El {
    let key = key.into();
    let next = !checked;
    let mut control = KitCheckbox::new(checked).label(label).disabled(disabled);
    if let Some(description) = description.filter(|text| !text.trim().is_empty()) {
        control = control.description(description);
    }
    control
        .on_toggle_tx(move |state: &mut M, tx| on_change(state, next, tx))
        .build(kit)
        .key(key)
        .min_h(44.0)
}

/// Builds a caller-controlled radio group from `(id, label)` pairs.
pub fn radio_group<M: 'static>(
    _tokens: &Tokens,
    kit: &rune_kit::Kit,
    key: impl Into<String>,
    label: impl Into<String>,
    description: Option<&str>,
    options: &[(String, String)],
    selected: Option<&str>,
    disabled: bool,
    on_change: impl Fn(&mut M, &str, &mut Tx) + 'static,
) -> rune::El {
    let key = key.into();
    let label = label.into();
    let on_change: Rc<dyn Fn(&mut M, &str, &mut Tx)> = Rc::new(on_change);
    let mut group = RadioGroup::new()
        .key(key.clone())
        .label(label)
        .disabled(disabled);
    if let Some(description) = description.filter(|text| !text.trim().is_empty()) {
        group = group.description(description);
    }
    for (index, (id, option_label)) in options.iter().enumerate() {
        let option_id = id.clone();
        let option_key = format!("{key}-option-{index}");
        let visible_label = row()
            .min_h(44.0)
            .center_y()
            .child(text(option_label.clone()));
        let handler = Rc::clone(&on_change);
        group = group.item(
            RadioItem::new(option_label.clone(), selected == Some(option_id.as_str()))
                .key(option_key)
                .content(visible_label)
                .on_select_tx(move |state: &mut M, tx| handler(state, &option_id, tx)),
        );
    }
    group.build(kit).min_h(44.0)
}

#[cfg(test)]
#[path = "choice_tests.rs"]
mod tests;
