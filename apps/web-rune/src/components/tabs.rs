//! Tab-like switcher over Rune Kit's segmented control in tab mode.

use rune::{El, Tx};
use rune_kit::SegmentedControl;

use crate::theme::Tokens;

/// Builds a tablist from `(id, localized label)` options.
///
/// Selection and panel rendering remain caller-owned; the selected id is
/// passed to `on_change` when Rune Kit picks a tab. Kit supplies the WAI-ARIA
/// tablist/tab roles and roving keyboard focus. `panel_key(index, id)` gives
/// each tab's `aria-controls` target: render the matching panel with
/// `role("tabpanel")`, that key, and `aria-labelledby` pointing back at the
/// tab key `{key}-tab-{index}` (the segment keys this facade assigns).
pub fn tabs<M: 'static, I: AsRef<str>, L: AsRef<str>>(
    _tokens: &Tokens,
    kit: &rune_kit::Kit,
    options: &[(I, L)],
    selected_id: &str,
    panel_key: impl Fn(usize, &str) -> String,
    label: impl Into<String>,
    key: impl Into<String>,
    on_change: impl Fn(&mut M, &str, &mut Tx) + Clone + 'static,
) -> El {
    let key = key.into();
    let ids: Vec<String> = options
        .iter()
        .map(|(id, _)| id.as_ref().to_owned())
        .collect();
    let labels: Vec<String> = options
        .iter()
        .map(|(_, label)| label.as_ref().to_owned())
        .collect();
    let selected = ids.iter().position(|id| id == selected_id);
    let mut control = SegmentedControl::new(&labels, selected)
        .key(key.clone())
        .label(label)
        .as_tabs()
        .segment_size(160.0, 44.0)
        .fit();
    for index in 0..ids.len() {
        control = control
            .segment_key(index, format!("{key}-tab-{index}"))
            .controls(index, panel_key(index, &ids[index]));
    }
    control
        .on_pick(move |state: &mut M, index, tx| {
            if let Some(id) = ids.get(index) {
                on_change(state, id, tx);
            }
        })
        .build(kit)
}

#[cfg(test)]
#[path = "tabs_tests.rs"]
mod tests;
