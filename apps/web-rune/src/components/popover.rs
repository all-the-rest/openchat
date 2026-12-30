//! Anchored popover facade over Rune Kit's dismissal and focus behavior.
//!
//! Visible strings are caller-provided, already localized strings. Rune Kit
//! handles outside-press dismissal and is configured to dismiss on Escape.

use rune::{El, Tx};
use rune_kit::{Placement, Popover as KitPopover};

use crate::theme::Tokens;

/// Mounts a caller-content popover at an existing keyed anchor.
///
/// Visibility and the close callback remain caller-owned. This facade opts in
/// to Rune Kit's Escape dismissal (which Kit leaves off by default).
pub fn popover<M: 'static>(
    _tokens: &Tokens,
    kit: &rune_kit::Kit,
    key: impl Into<String>,
    anchor_key: impl Into<String>,
    label: impl Into<String>,
    open: bool,
    placement: Placement,
    content: El,
    on_close: impl Fn(&mut M) + 'static,
    layer: &mut Vec<El>,
) {
    KitPopover::new(key)
        .anchor_key(anchor_key)
        .label(label)
        .open(open)
        .placement(placement)
        .close_on_escape(true)
        .child(content)
        .on_close_tx(move |state: &mut M, _: &mut Tx| on_close(state))
        .build_overlay(kit, layer);
}

#[cfg(test)]
#[path = "popover_tests.rs"]
mod tests;
