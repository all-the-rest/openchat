//! A small, non-virtual table/list layout for caller-built row content.
//!
//! This intentionally does not approximate virtualization. For large data
//! sets, follow up with `rune_kit::Table::new` (re-exported by
//! `rune-kit-core/src/containers/table.rs`, implemented in
//! `containers/table/view/builder.rs`), or
//! `rune_kit::PopupList::new(key, anchor).from_count(count, row_fn)` in
//! `rune-kit-core/src/overlays/popup_list.rs`.

use rune::{El, col, row};

use crate::theme::Tokens;

/// Builds a simple table-shaped list from caller-owned header, row, and empty content.
///
/// Content closures are invoked once while the view is built. Supplied header
/// cells should use `columnheader`; row cells should use `cell` or `rowheader`.
/// The empty closure returns cell *content*: the facade wraps it in a single
/// `cell` inside the empty row so table navigation always has a cell.
/// Separators are decorative and hidden from assistive technology.
pub fn data_list(
    _tokens: &Tokens,
    kit: &rune_kit::Kit,
    key: impl Into<String>,
    header: impl FnOnce() -> El,
    rows: impl IntoIterator<Item = impl FnOnce() -> El>,
    empty: impl FnOnce() -> El,
) -> El {
    let key = key.into();
    let rows: Vec<_> = rows.into_iter().collect();
    let mut list = col()
        .key(key)
        .role("table")
        .items_stretch()
        .child(row().key("header").role("row").w_full().child(header()));

    if rows.is_empty() {
        return list.child(
            row()
                .key("empty")
                .role("row")
                .w_full()
                .child(row().key("empty-cell").role("cell").w_full().child(empty())),
        );
    }

    for (index, build_row) in rows.into_iter().enumerate() {
        list = list
            .child(
                rune::el()
                    .key(format!("separator-{index}"))
                    .w_full()
                    .h(1.0)
                    .fill(kit.c.border_weak)
                    .a11y_hidden(),
            )
            .child(
                row()
                    .key(format!("row-{index}"))
                    .role("row")
                    .w_full()
                    .child(build_row()),
            );
    }
    list
}

#[cfg(test)]
#[path = "data_list_tests.rs"]
mod tests;
