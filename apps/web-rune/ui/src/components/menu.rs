//! A caller-state-backed menu facade over Rune Kit's accessible menu.
//!
//! Visible labels are caller-provided, already localized strings. The menu
//! state machine owns keyboard navigation, focus restoration, and dismissal.

use rune::El;
use rune_kit::{Menu as KitMenu, MenuItem as KitMenuItem, MenuState};

use crate::theme::Tokens;

/// One caller-localized action in a menu.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct MenuItemSpec {
    pub id: String,
    pub label: String,
    pub disabled: bool,
}

impl MenuItemSpec {
    /// Creates an enabled item; use [`Self::disabled`] for unavailable actions.
    pub fn new(id: impl Into<String>, label: impl Into<String>) -> Self {
        Self {
            id: id.into(),
            label: label.into(),
            disabled: false,
        }
    }

    /// Marks the item disabled; Rune Kit prevents its selection handler from running.
    pub fn disabled(mut self, disabled: bool) -> Self {
        self.disabled = disabled;
        self
    }
}

/// Builds a menu anchored to a caller-provided trigger and backed by caller-owned `MenuState`.
///
/// The caller provides a state accessor for the containing app model. Menu rows
/// use Rune Kit's touch-control metrics so each action has a 44 pt minimum
/// target even when the current pointer is not coarse.
pub fn menu<M: 'static>(
    _tokens: &Tokens,
    kit: &rune_kit::Kit,
    key: impl Into<String>,
    label: impl Into<String>,
    trigger: El,
    state: &MenuState,
    state_access: impl for<'a> Fn(&'a mut M) -> &'a mut MenuState + 'static,
    items: impl IntoIterator<Item = MenuItemSpec>,
    on_choose: impl Fn(&mut M, &str) + 'static,
    layer: &mut Vec<El>,
) -> El {
    let key = key.into();
    let on_choose = std::rc::Rc::new(on_choose);
    let touch_kit = kit.with_touch_controls(true);
    let mut builder = KitMenu::new(key)
        .label(label)
        .trigger(trigger)
        .open_state(state, state_access);

    for item in items {
        let id = item.id;
        let choose = std::rc::Rc::clone(&on_choose);
        builder = builder.item(
            KitMenuItem::new(item.label)
                .key(id.clone())
                .disabled(item.disabled)
                .on_select(move |model: &mut M| choose(model, &id)),
        );
    }

    builder.build(&touch_kit, layer)
}

#[cfg(test)]
#[path = "menu_tests.rs"]
mod tests;
