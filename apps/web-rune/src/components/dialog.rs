//! Dialog and confirmation facades over Rune Kit's modal dialog.
//!
//! Visible strings are supplied by callers after i18n resolution. Focus trapping,
//! Escape handling, and focus restoration are provided by Rune Kit's modal stack.

use std::rc::Rc;

use rune::{El, row};
use rune_kit::{ControlSize, Dialog as KitDialog};

use super::button::{ButtonVariant, button};

use crate::theme::Tokens;

/// Builds a generic modal dialog with caller-owned visibility and content.
///
/// `on_close` is used for Escape and Rune Kit's close button. The caller owns
/// the open state and decides how that callback changes it. Rune Kit's close
/// action is built with a 44 pt minimum target.
pub fn dialog<M: 'static>(
    _tokens: &Tokens,
    kit: &rune_kit::Kit,
    key: impl Into<String>,
    title: impl Into<String>,
    description: Option<&str>,
    close_label: impl Into<String>,
    open: bool,
    content: El,
    on_close: impl Fn(&mut M) + 'static,
    layer: &mut Vec<El>,
) {
    let mut builder = KitDialog::new(key, title)
        .open(open)
        .fit()
        .close_label(close_label)
        .on_close(on_close)
        .child(content);
    if let Some(description) = description {
        builder = builder.description(description);
    }
    builder.build(&kit.with_touch_controls(true), layer);
}

/// Builds an alert-style confirmation dialog with caller-owned open state.
///
/// The caller supplies localized title, description, and action labels. Escape
/// runs the same cancel handler as the Cancel button; the alert dialog is not
/// dismissed by a backdrop press. Both action hit targets are at least 44 pt.
pub fn confirm_dialog<M: 'static>(
    tokens: &Tokens,
    kit: &rune_kit::Kit,
    key: impl Into<String>,
    title: impl Into<String>,
    description: impl Into<String>,
    confirm_label: impl Into<String>,
    cancel_label: impl Into<String>,
    open: bool,
    destructive: bool,
    on_confirm: impl Fn(&mut M) + 'static,
    on_cancel: impl Fn(&mut M) + 'static,
    layer: &mut Vec<El>,
) {
    let key = key.into();
    let confirm_label = confirm_label.into();
    let cancel_label = cancel_label.into();
    let confirm = Rc::new(on_confirm);
    let cancel = Rc::new(on_cancel);

    let cancel_action = {
        let cancel = Rc::clone(&cancel);
        button(
            tokens,
            kit,
            ButtonVariant::Neutral,
            ControlSize::Regular,
            cancel_label,
            format!("{key}-cancel"),
            false,
            false,
            move |state: &mut M| cancel(state),
        )
    };
    let confirm_action = {
        let confirm = Rc::clone(&confirm);
        button(
            tokens,
            kit,
            if destructive {
                ButtonVariant::Danger
            } else {
                ButtonVariant::Primary
            },
            ControlSize::Regular,
            confirm_label,
            format!("{key}-confirm"),
            false,
            false,
            move |state: &mut M| confirm(state),
        )
    };
    let cancel_on_escape = Rc::clone(&cancel);

    KitDialog::alert(key, title)
        .description(description)
        .open(open)
        .fit()
        .close_button(false)
        .on_close(move |state: &mut M| cancel_on_escape(state))
        .footer(
            row()
                .key("actions")
                .w_full()
                .gap(8.0)
                .justify_end()
                .child(cancel_action)
                .child(confirm_action),
        )
        .build(kit, layer);
}

#[cfg(test)]
#[path = "dialog_tests.rs"]
mod tests;
