//! Rune view for the native Memory screen (`Route::Memory`), porting React's
//! `MemoryPage.tsx`, `MemorySections` distinction cards and audit view, and
//! `MemoryFilters.tsx`. Fact rows and own-notes live in `rows`; prune preview
//! lives in `prune`; the persistent jump announcer lives in the shell via
//! [`status`] so a drawer toggle never unmounts it.

use super::*;
use crate::{
    app_router::SettingsSection,
    components::{select::single_select, text_input::text_input},
    kit_adapter::kit_from_tokens,
};
use rune::TextStyle;
use rune_kit::Kit;

const TITLE_FONT: TextStyle = TextStyle::new(20.0, 600.0).lh(30.0);
const SECTION_FONT: TextStyle = TextStyle::new(14.0, 600.0).lh(20.0);
const BODY_FONT: TextStyle = TextStyle::new(14.0, 400.0).lh(20.0);
const SMALL_FONT: TextStyle = TextStyle::new(12.0, 400.0).lh(17.0);
const MONO_FONT: TextStyle = TextStyle::new(12.0, 400.0).lh(17.0).mono();
const EXPORT_HREF: &str = "/api/memory/export";
const SETTINGS_DATA_HREF: &str = "/settings/data";
const CONTEXT_SEARCH_HREF: &str = "/search?scope=all";

/// Persistent shell announcer, mounted outside the narrow drawer switch
/// (approvals/search precedent). Carries `jump_message` from a chain jump.
pub(crate) fn status(s: &AppState, k: &Tokens) -> El {
    text(s.memory.jump_message.clone())
        .key(JUMP)
        .test_id(JUMP)
        .role("status")
        .live_region(LiveRegion::Polite)
        .focusable(true)
        .tab_index(-1)
        .absolute(0.0, 0.0)
        .size(2.0, 2.0)
        .color(k.bg_app())
}

fn data_settings(s: &mut AppState, tx: &mut Tx) {
    crate::history::navigate(s, tx, Route::Settings(SettingsSection::Data));
}

/// Mirrors React's `<Link to="/search?scope=all">` without dropping the
/// `?scope=all` preset: a real `href` for open-in-new-tab/copy-link, and an
/// in-app push that keeps the query so the search surface starts in all-sources
/// mode.
fn context_search(s: &mut AppState, tx: &mut Tx) {
    let url = CONTEXT_SEARCH_HREF;
    if tx.push_url(url).is_err() {
        return;
    }
    s.apply_url(url);
    crate::chat_screen::spawn_load(s);
    #[cfg(target_arch = "wasm32")]
    crate::search_screen::spawn(s);
    let _ = crate::bridge::set_document(s.route_title(), s.locale());
    tx.focus("search-query", false);
}

fn cards(k: &Tokens) -> El {
    let card = |id: &'static str,
                heading: &'static str,
                body: &'static str,
                tail: Option<&'static str>,
                extra: Option<El>| {
        let mut node = col()
            .key(id)
            .test_id(id)
            .role("region")
            .label(t(heading).to_owned())
            .w_full()
            .grow(1.0)
            .min_w(220.0)
            .gap(4.0)
            .padding(12.0)
            .radius(k.radius_md())
            .border(1.0, k.border_subtle())
            .fill(k.bg_surface())
            .child(
                line(k, t(heading))
                    .role("heading")
                    .level(2)
                    .font(SECTION_FONT)
                    .color(k.text_secondary()),
            )
            .child(line(k, t(body)).color(k.text_muted()));
        if let Some(tail) = tail {
            node = node.child(line(k, t(tail)).color(k.text_muted()));
        }
        if let Some(extra) = extra {
            node = node.child(extra);
        }
        node
    };
    let context_link = line(k, t("memory.context.searchLink"))
        .key("memory-context-search")
        .test_id("memory-context-search")
        .href(CONTEXT_SEARCH_HREF)
        .on_press(context_search)
        .focusable(true)
        .font(BODY_FONT)
        .color(k.accent());
    row()
        .key("memory-distinction-cards")
        .w_full()
        .flex_wrap()
        .gap(12.0)
        .child(card(
            "memory-shared-card",
            "memory.shared.heading",
            "memory.shared.body",
            Some("memory.shared.window"),
            None,
        ))
        .child(card(
            "memory-own-notes-card",
            "memory.ownNotes.heading",
            "memory.ownNotes.body",
            Some("memory.ownNotes.deleteAgent"),
            None,
        ))
        .child(card(
            "memory-context-card",
            "memory.context.heading",
            "memory.context.body",
            None,
            Some(context_link),
        ))
}

fn export_and_notice(k: &Tokens) -> El {
    let export = button(k, "memory-export", t("memory.export"), |_, _| {}).href(EXPORT_HREF);
    let data_link = row()
        .key("memory-data-settings-link")
        .test_id("memory-data-settings-link")
        .role("link")
        .label(t("memory.dataNoticeLink").to_owned())
        .focusable(true)
        .press_on_return()
        .href(SETTINGS_DATA_HREF)
        .on_press(data_settings)
        .center_y()
        .min_h(44.0)
        .child(
            line(k, t("memory.dataNoticeLink"))
                .font(SMALL_FONT)
                .color(k.accent()),
        );
    col()
        .key("memory-tools")
        .w_full()
        .gap(8.0)
        .child(row().key("memory-export-row").w_full().child(export))
        .child(
            row()
                .key("memory-data-notice")
                .test_id("memory-data-notice")
                .w_full()
                .flex_wrap()
                .gap(4.0)
                .center_y()
                .child(
                    line(k, format!("{} ", t("memory.dataNotice")))
                        .font(SMALL_FONT)
                        .color(k.text_muted()),
                )
                .child(data_link),
        )
}

fn filters(m: &State, k: &Tokens, kit: &Kit) -> El {
    let f = &m.filters;
    let mut row_el = row()
        .key("memory-filters")
        .w_full()
        .flex_wrap()
        .items_end()
        .gap(12.0)
        .child(
            text_input(
                k,
                kit,
                &f.search,
                "memory-filter-search",
                t("memory.filter.searchLabel"),
                t("memory.filter.searchPlaceholder"),
                None,
                None,
                false,
                |s: &mut AppState| &mut s.memory.filters.search,
                changed,
                None::<fn(&mut AppState, &mut Tx)>,
            )
            .test_id("memory-filter-search")
            .w(224.0),
        );
    for (i, (group, words)) in VOCAB.iter().enumerate() {
        let id = format!("memory-filter-{group}");
        let label_key = format!("memory.filter.{group}Label");
        let field_label = t(&label_key);
        let all = t("memory.filter.all");
        let mut options = vec![(String::new(), all.to_owned())];
        for word in *words {
            options.push(((*word).to_owned(), label(group, word)));
        }
        row_el = row_el.child(
            single_select(
                k,
                kit,
                &f.combos[i],
                &options,
                Some(&f.values[i]),
                id.clone(),
                field_label,
                all,
                field_label,
                all,
                all,
                None,
                None,
                false,
                move |s: &mut AppState| &mut s.memory.filters.combos[i],
                move |s: &mut AppState, value, tx: &mut Tx| {
                    s.memory.filters.values[i] = value.to_owned();
                    changed(s, tx);
                },
            )
            .key(id.clone())
            .test_id(id)
            .w(160.0),
        );
    }
    row_el = row_el.child(
        text_input(
            k,
            kit,
            &f.topic,
            "memory-filter-topic",
            t("memory.filter.topicLabel"),
            "",
            None,
            None,
            false,
            |s: &mut AppState| &mut s.memory.filters.topic,
            changed,
            None::<fn(&mut AppState, &mut Tx)>,
        )
        .test_id("memory-filter-topic")
        .w(176.0),
    );
    if f.active() {
        row_el = row_el.child(button(
            k,
            "memory-filter-clear",
            t("memory.filter.clear"),
            clear,
        ));
    }
    col()
        .key("memory-filters-section")
        .role("region")
        .label(t("memory.filter.legend").to_owned())
        .w_full()
        .gap(8.0)
        .child(row_el)
}

fn full_search(m: &State, k: &Tokens) -> El {
    let mut controls = row()
        .key("memory-search-controls")
        .w_full()
        .flex_wrap()
        .gap(8.0)
        .center_y()
        .child(
            button(k, "memory-search-full", t("memory.search.button"), search).busy(m.searching),
        );
    if m.full {
        controls = controls.child(button(
            k,
            "memory-search-exit",
            t("memory.search.exit"),
            exit,
        ));
    }
    let (message, ink) = if m.searching {
        (t("memory.search.loading"), k.text_muted())
    } else if m.search_failed {
        (t("memory.search.failed"), k.danger())
    } else {
        ("", k.text_muted())
    };
    let mut section = col()
        .key("memory-full-search")
        .w_full()
        .gap(4.0)
        .child(controls)
        .child(
            text(message.to_owned())
                .key("memory-search-status")
                .test_id("memory-search-status")
                .role("status")
                .live_region(LiveRegion::Polite)
                .wrap_anywhere()
                .font(SMALL_FONT)
                .color(ink),
        );
    if let Some(result) = m.result.as_ref().filter(|_| m.full) {
        if result.truncated {
            section = section.child(
                line(k, t("memory.search.truncated"))
                    .key("memory-search-truncated")
                    .test_id("memory-search-truncated")
                    .font(SMALL_FONT)
                    .color(k.text_secondary()),
            );
        }
        if result.scan_truncated {
            section = section.child(
                line(k, t("memory.search.scanTruncated"))
                    .key("memory-search-scan-truncated")
                    .test_id("memory-search-scan-truncated")
                    .font(SMALL_FONT)
                    .color(k.text_secondary()),
            );
        }
    }
    section
}

fn audit(m: &State, k: &Tokens) -> El {
    let mut section = col()
        .key("memory-audit")
        .test_id("memory-audit")
        .role("region")
        .label(t("memory.auditHeading").to_owned())
        .w_full()
        .gap(8.0)
        .child(
            line(k, t("memory.auditHeading"))
                .role("heading")
                .level(2)
                .font(SECTION_FONT)
                .color(k.text_secondary()),
        );
    if m.audit.is_empty() {
        return section.child(line(k, t("memory.audit.empty")).color(k.text_muted()));
    }
    let column = |key: &'static str| {
        line(k, t(key).to_uppercase())
            .font(SMALL_FONT)
            .color(k.text_muted())
            .w(96.0)
    };
    section = section.child(
        row()
            .key("memory-audit-columns")
            .w_full()
            .gap(8.0)
            .px(8.0)
            .py(4.0)
            .flex_wrap()
            .child(column("memory.audit.time"))
            .child(column("memory.audit.actor"))
            .child(column("memory.audit.action"))
            .child(column("memory.audit.fact"))
            .child(column("memory.audit.reason")),
    );
    for (index, entry) in m.audit.iter().enumerate() {
        let record = row()
            .key(format!("memory-audit-row-{index}"))
            .test_id("memory-audit-row")
            .w_full()
            .gap(8.0)
            .px(8.0)
            .py(4.0)
            .flex_wrap()
            .border(1.0, k.border_subtle())
            .child(
                line(k, entry.at.clone())
                    .font(SMALL_FONT)
                    .color(k.text_muted())
                    .w(96.0),
            )
            // React bounds only the audit actor (`boundRawText(actor)`, 48).
            .child(line(k, bounded(&entry.actor, 48)).font(SMALL_FONT).w(96.0))
            .child(line(k, entry.action.clone()).font(SMALL_FONT).w(96.0))
            .child(line(k, entry.ids.join(", ")).font(MONO_FONT).w(96.0))
            .child(line(k, entry.reason.clone()).font(SMALL_FONT));
        section = section.child(record);
    }
    section
}

pub(crate) fn view(s: &AppState, k: &Tokens) -> El {
    let m = &s.memory;
    let kit = kit_from_tokens(k);
    let mut page = col()
        .key("memory-page")
        .test_id("memory-page")
        .w_full()
        .max_w(1100.0)
        .px(16.0)
        .py(24.0)
        .gap(16.0)
        .child(
            line(k, t("memory.title"))
                .key("memory-heading")
                .role("heading")
                .level(1)
                .focusable(true)
                .tab_index(-1)
                .font(TITLE_FONT)
                .color(k.text_primary()),
        )
        .child(
            line(k, t("memory.description"))
                .font(BODY_FONT)
                .color(k.text_muted()),
        )
        .child(cards(k))
        .child(export_and_notice(k))
        .child(
            text(m.count_text())
                .key("memory-showing")
                .test_id("memory-showing")
                .role("status")
                .live_region(LiveRegion::Polite)
                .wrap_anywhere()
                .font(SMALL_FONT)
                .color(k.text_muted()),
        );

    if m.failed {
        page = page
            .child(
                line(k, t("memory.loadFailed"))
                    .key("memory-error")
                    .test_id("memory-error")
                    .role("alert")
                    .font(BODY_FONT)
                    .color(k.danger()),
            )
            .child(button(k, "memory-retry", t("memory.retry"), retry));
    } else if !m.ready {
        page = page.child(
            row()
                .key("memory-loading")
                .test_id("memory-loading")
                .role("status")
                .w_full()
                .gap(8.0)
                .center_y()
                .child(
                    line(k, t("memory.loading"))
                        .font(BODY_FONT)
                        .color(k.text_muted()),
                ),
        );
    } else if m.facts.is_empty() {
        page = page.child(
            line(k, t("memory.empty"))
                .key("memory-empty")
                .test_id("memory-empty")
                .font(BODY_FONT)
                .color(k.text_muted()),
        );
    } else {
        page = page
            .child(filters(m, k, &kit))
            .child(full_search(m, k))
            .child(rows::archive(m, k));
    }

    if m.ready {
        page = page.child(prune::view(m, k)).child(audit(m, k));
    }
    page
}
