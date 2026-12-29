//! Rune view for the native Search screen (`SearchResults` + `SearchPage`).

use super::{GroupState, Hit, Response, SOURCES, Source, Status, model, parts};
use crate::{
    app::AppState,
    app_router::Route,
    i18n::{self, Arg},
    islands::{
        search_disabled_hint_copy, search_idle_prompt_copy, search_no_sources_copy,
        session_search_row,
    },
    theme::Tokens,
};
use parts::{control, host_of, line, source_indicator, text_style};
use rune::{El, Key, KeyEvent, LiveRegion, Tx, col, row, text, tok::type_};

fn label(key: &str) -> &'static str {
    i18n::text(i18n::key(key))
}

/// Shared by the visible result count and the persistent shell announcer, so
/// assistive technology hears one polite announcement (never two competing
/// live regions for the same message).
fn count_line(response: &Response) -> String {
    let total = response.total();
    if total == 0 {
        i18n::format(
            i18n::key("search.noResults"),
            &[("query", Arg::Text(&response.query))],
        )
    } else {
        i18n::format(
            i18n::key("search.resultCount"),
            &[
                ("count", Arg::Int(total as i64)),
                ("query", Arg::Text(&response.query)),
            ],
        )
    }
}

/// Persistent live region in shell chrome, mounted outside the narrow drawer
/// switch (approvals precedent) so search announcements survive drawer toggles.
pub(crate) fn status(s: &AppState, tokens: &Tokens) -> El {
    let message = if s.route == Route::Search && s.search.status == Status::Ready {
        s.search
            .response
            .as_ref()
            .map(count_line)
            .unwrap_or_default()
    } else {
        String::new()
    };
    text(message)
        .key("search-status")
        .test_id("search-status")
        .role("status")
        .live_region(LiveRegion::Polite)
        .focusable(true)
        .tab_index(-1)
        .absolute(0., 0.)
        .size(2., 2.)
        .color(tokens.bg_app())
}

fn app_line(hit: &Hit, tokens: &Tokens) -> Option<El> {
    let app = hit.app.as_deref()?;
    let kind = match hit.app_kind.as_deref() {
        Some("skill") => crate::t!("search.kindSkill"),
        Some("tool") => crate::t!("search.kindTool"),
        _ => crate::t!("search.kindServer"),
    };
    let status = hit
        .status
        .as_deref()
        .map(|raw| match model::status_key(raw) {
            Some(key) => label(key).to_owned(),
            None => raw.to_owned(),
        });
    let value = match status {
        Some(status) => format!("{app} · {kind} · {status}"),
        None => format!("{app} · {kind}"),
    };
    Some(
        text(value)
            .truncate()
            .font(text_style::META)
            .color(tokens.text_muted()),
    )
}

fn hit_content(hit: &Hit, tokens: &Tokens, archived: bool) -> El {
    let mut content = col().gap(2.).child(
        text(hit.title.clone())
            .truncate()
            .font(text_style::TITLE)
            .color(tokens.text_primary()),
    );
    if archived {
        content = content.child(
            row()
                .key(format!("search-archived-badge-{}", hit.id))
                .test_id("search-archived-badge")
                .px(4.)
                .py(1.)
                .radius(4.)
                .fill(tokens.bg_surface())
                .child(
                    text(label("session.archivedBadge"))
                        .font(session_search_row::META_FONT)
                        .color(tokens.text_secondary()),
                ),
        );
    }
    if let Some(snippet) = &hit.snippet {
        content = content.child(
            text(snippet.clone())
                .wrap_anywhere()
                .font(text_style::META)
                .color(tokens.text_secondary()),
        );
    }
    if hit.source == Source::Web
        && let Some(url) = &hit.url
    {
        let host = host_of(url);
        let meta = match &hit.provider {
            Some(provider) if !provider.is_empty() => format!("{provider} · {host}"),
            _ => host.to_owned(),
        };
        content = content.child(
            text(meta)
                .truncate()
                .font(text_style::META)
                .color(tokens.text_muted()),
        );
    }
    if hit.source == Source::Workspace
        && let Some(path) = &hit.path
        && path != &hit.title
    {
        content = content.child(
            text(path.clone())
                .truncate()
                .font(text_style::META)
                .color(tokens.text_muted()),
        );
    }
    if let Some(app) = app_line(hit, tokens) {
        content = content.child(app);
    }
    content
}

fn hit_row(s: &AppState, tokens: &Tokens, hit: &Hit, archived: bool) -> El {
    let key = hit.focus_key();
    let base = row().key(key.clone()).test_id("search-result");
    // Chats hit → session (or message) route, plus optional unarchive action.
    if hit.source == Source::Chats
        && let Some(session_id) = &hit.session_id
    {
        let session_id = session_id.clone();
        let message_id = hit.message_id.clone();
        let link = base
            .role("link")
            .label(hit.title.clone())
            .focusable(true)
            .press_on_return()
            .on_press(move |s: &mut AppState, tx: &mut Tx| {
                crate::history::navigate(
                    s,
                    tx,
                    Route::Chat {
                        session_id: session_id.clone(),
                        message_id: message_id.clone(),
                    },
                )
            })
            .min_h(44.)
            .grow(1.)
            .gap(4.)
            .padding(8.)
            .border(1., tokens.border_subtle())
            .radius(tokens.radius_sm())
            .fill(tokens.bg_surface())
            .hover_fill(tokens.bg_hover())
            .child(hit_content(hit, tokens, archived));
        if !archived {
            return link;
        }
        let id = hit.session_id.clone().unwrap_or_default();
        let action_id = id.clone();
        let title = hit.title.clone();
        let unarchive = row()
            .key(format!("search-unarchive-{id}"))
            .test_id("search-unarchive")
            .role("button")
            .label(i18n::format(
                i18n::key("session.unarchiveTitle"),
                &[("title", Arg::Text(&title))],
            ))
            .focusable(true)
            .press_on_return()
            .disabled(s.search.unarchiving)
            .on_press(move |s: &mut AppState, _tx: &mut Tx| {
                if s.search.begin_unarchive(&action_id) {
                    #[cfg(target_arch = "wasm32")]
                    super::browser::unarchive(s, action_id.clone(), key.clone());
                    #[cfg(not(target_arch = "wasm32"))]
                    {
                        s.search.finish_unarchive(s.search.visit, &action_id, true);
                        _tx.focus(key.clone(), false);
                    }
                }
            })
            .center_y()
            .min_h(44.)
            .px(8.)
            .hover_fill(tokens.bg_hover())
            .child(line(tokens, crate::t!("session.unarchive")).color(tokens.text_primary()));
        return row().gap(4.).child(link).child(unarchive);
    }
    // Web hit → external URL (new tab, like `target="_blank" rel="noreferrer"`).
    if hit.source == Source::Web
        && let Some(url) = &hit.url
    {
        let mut accessible = vec![hit.title.clone()];
        if let Some(snippet) = &hit.snippet {
            accessible.push(snippet.clone());
        }
        accessible.push(format!("({})", crate::t!("search.opensInNewTab")));
        return base
            .role("link")
            .label(accessible.join(" "))
            .href(url.clone())
            .focusable(true)
            .min_h(44.)
            .gap(4.)
            .padding(8.)
            .border(1., tokens.border_subtle())
            .radius(tokens.radius_sm())
            .fill(tokens.bg_surface())
            .hover_fill(tokens.bg_hover())
            .child(hit_content(hit, tokens, archived));
    }
    // Apps hit → the one surface where its status can be acted on.
    if hit.source == Source::Apps {
        return base
            .role("link")
            .label(hit.title.clone())
            .focusable(true)
            .press_on_return()
            .on_press(|s: &mut AppState, tx: &mut Tx| crate::history::navigate(s, tx, Route::Apps))
            .min_h(44.)
            .gap(4.)
            .padding(8.)
            .border(1., tokens.border_subtle())
            .radius(tokens.radius_sm())
            .fill(tokens.bg_surface())
            .hover_fill(tokens.bg_hover())
            .child(hit_content(hit, tokens, archived));
    }
    // Workspace hits stay informational (React `<div tabIndex={-1}>`).
    base.focusable(true)
        .tab_index(-1)
        .gap(4.)
        .padding(8.)
        .border(1., tokens.border_subtle())
        .radius(tokens.radius_sm())
        .fill(tokens.bg_surface())
        .child(hit_content(hit, tokens, archived))
}

fn group_section(s: &AppState, tokens: &Tokens, group: &super::model::Group) -> El {
    let title = label(group.source.label_key());
    let status = match group.state {
        GroupState::Ok => i18n::format(
            i18n::key("search.groupCount"),
            &[("count", Arg::Int(group.hits.len() as i64))],
        ),
        GroupState::Failed => label("search.groupFailed").to_owned(),
        GroupState::Disabled => label("search.groupDisabled").to_owned(),
    };
    let mut section = col()
        .key(format!("search-group-{}", group.source.as_str()))
        .test_id(format!("search-group-{}", group.source.as_str()))
        .role("region")
        .label(title)
        .gap(8.)
        .child(
            text(title)
                .role("heading")
                .level(2)
                .font(text_style::BODY)
                .color(tokens.text_primary()),
        )
        .child(line(tokens, status));
    if group.state == GroupState::Disabled {
        section = section.child(
            text(label("search.disabledHint"))
                .key("search-disabled-hint")
                .test_id("search-disabled-hint")
                .wrap_anywhere()
                .font(search_disabled_hint_copy::HINT_FONT)
                .color(search_disabled_hint_copy::hint_ink(tokens)),
        );
    }
    let mut hits = col().role("list").gap(6.);
    for hit in &group.hits {
        let archived = hit.archived
            && hit
                .session_id
                .as_deref()
                .is_none_or(|id| !s.search.unarchived.contains(id));
        hits = hits.child(
            row()
                .role("listitem")
                .child(hit_row(s, tokens, hit, archived)),
        );
    }
    if !group.hits.is_empty() {
        section = section.child(hits);
    }
    section
}

fn results(s: &AppState, tokens: &Tokens) -> El {
    let store = &s.search;
    if store.idle_prompt() {
        return text(label("search.prompt"))
            .key("search-idle-prompt")
            .test_id("search-idle-prompt")
            .wrap_anywhere()
            .font(search_idle_prompt_copy::PROMPT_FONT)
            .color(search_idle_prompt_copy::prompt_ink(tokens))
            .pt(search_idle_prompt_copy::COPY_PAD_Y)
            .pb(search_idle_prompt_copy::COPY_PAD_Y);
    }
    if store.status == Status::Error {
        return col()
            .key("search-error")
            .gap(8.)
            .py(16.)
            .child(
                line(tokens, label("search.failed"))
                    .role("alert")
                    .color(tokens.danger()),
            )
            .child(control(
                tokens,
                "search-retry",
                "search-retry",
                label("search.retry"),
                |s, _| super::retry(s),
            ));
    }
    if store.status == Status::Loading && store.response.is_none() {
        let skeleton = || {
            row()
                .h(48.)
                .radius(tokens.radius_sm())
                .fill(tokens.bg_hover())
        };
        return col()
            .key("search-loading")
            .gap(8.)
            .py(8.)
            .a11y_hidden()
            .child(row().h(16.).w_frac(0.33).fill(tokens.bg_hover()))
            .child(skeleton())
            .child(skeleton());
    }
    let Some(response) = &store.response else {
        return col().key("search-empty");
    };
    let mut view = col()
        .key("search-results")
        .test_id("search-results")
        .busy(store.status == Status::Loading)
        .gap(24.)
        .on_key(
            |s: &mut AppState, ev: &KeyEvent, tx: &mut Tx| match ev.key {
                Key::Down => super::arrow(s, tx, true),
                Key::Up => super::arrow(s, tx, false),
                _ => false,
            },
        )
        .child(
            line(tokens, count_line(response))
                .key("search-result-count")
                .test_id("search-result-count"),
        );
    if response.show_groups() {
        for group in &response.groups {
            view = view.child(group_section(s, tokens, group));
        }
    }
    view
}

pub(crate) fn view(s: &AppState, cx: &mut rune::Cx<AppState>) -> El {
    let tokens = Tokens::resolve(s.dark(cx.system_dark()));
    page(s, &tokens)
}

fn page(s: &AppState, tokens: &Tokens) -> El {
    let mut column = col()
        .w_full()
        .max_w(768.)
        .self_center()
        .px(16.)
        .py(24.)
        .gap(20.)
        .child(
            text(crate::t!("search.title"))
                .key("search-heading")
                .test_id("search-heading")
                .role("heading")
                .level(1)
                .focusable(true)
                .tab_index(-1)
                .font(type_::TITLE)
                .color(tokens.text_primary()),
        )
        .child(line(tokens, crate::t!("search.description")));
    column = column.child(
        col()
            .key("search-form")
            .test_id("search-form")
            .role("search")
            .label(crate::t!("search.title"))
            .gap(4.)
            .child(query_input(s, tokens)),
    );
    if s.search.web_hint() {
        column = column.child(
            text(crate::t!("search.webHint"))
                .key("search-web-hint")
                .test_id("search-web-hint")
                .font(text_style::META)
                .color(tokens.text_muted()),
        );
    }
    let mut fieldset = col()
        .key("search-sources")
        .test_id("search-sources")
        .role("group")
        .label(crate::t!("search.sources"))
        .gap(8.)
        .child(
            text(crate::t!("search.sources"))
                .key("search-sources-legend")
                .font(text_style::META)
                .color(tokens.text_muted()),
        );
    let mut chips = row().gap(8.).flex_wrap();
    for source in SOURCES {
        let available = s.search.available[source.index()];
        let checked = available && s.search.selected[source.index()];
        let disabled = !available || (checked && !s.search.can_toggle_off(source));
        let name = label(source.label_key()).to_owned();
        let mut chip = row()
            .key(format!("search-source-{}", source.as_str()))
            .test_id(format!("search-source-{}", source.as_str()))
            .role("checkbox")
            .label(name.clone())
            .checked(checked)
            .disabled(disabled)
            .focusable(!disabled)
            .press_on_return()
            .on_press(move |s: &mut AppState, _: &mut Tx| super::toggle(s, source))
            .center_y()
            .gap(6.)
            .min_h(36.)
            .px(10.)
            .border(1., tokens.border_subtle())
            .radius(tokens.radius_full())
            .fill(tokens.bg_surface())
            .child(source_indicator(tokens, source, checked, available))
            .child(text(name).font(text_style::META).color(if available {
                tokens.text_primary()
            } else {
                tokens.text_muted()
            }));
        if !available {
            chip = chip.child(
                text(format!("({})", crate::t!("search.unavailable")))
                    .font(text_style::META)
                    .color(tokens.text_muted()),
            );
        } else if checked && !s.search.can_toggle_off(source) {
            chip = chip.help(crate::t!("search.lastSource"));
        }
        chips = chips.child(chip);
    }
    fieldset = fieldset.child(chips);
    column = column.child(fieldset);
    if s.search.unarchive_failed {
        column = column.child(
            line(tokens, crate::t!("session.unarchiveFailed"))
                .role("alert")
                .color(tokens.danger()),
        );
    }
    if s.search.no_sources() {
        column = column.child(
            text(crate::t!("search.noSources"))
                .key("search-no-sources")
                .test_id("search-no-sources")
                .wrap_anywhere()
                .font(search_no_sources_copy::NOTE_FONT)
                .color(search_no_sources_copy::note_ink(tokens)),
        );
    } else {
        column = column.child(results(s, tokens));
    }
    column
}

fn query_input(s: &AppState, tokens: &Tokens) -> El {
    use rune_kit::TextInput;
    let kit = crate::kit_adapter::kit_from_tokens(tokens);
    TextInput::new(&s.search.query)
        .label(crate::t!("search.label"))
        .placeholder(crate::t!("search.placeholder"))
        .input_budget(rune::InputBudget::utf16_user(model::MAX_QUERY_LENGTH))
        .autofocus()
        .on_edit(|s: &mut AppState| &mut s.search.query)
        .on_change(super::on_edit)
        .on_submit(|s: &mut AppState, _: &mut Tx| super::submit(s))
        .on_physical_input(|s: &mut AppState, ev: &rune::PhysicalInput, tx: &mut Tx| {
            tx.key_fallback().is_none()
                && matches!(
                    ev,
                    rune::PhysicalInput::Key {
                        key: rune::PhysicalKeyCode::ArrowDown,
                        pressed: true,
                        ..
                    }
                )
                && super::arrow(s, tx, true)
        })
        .build(&kit)
        .key("search-query")
        .test_id("search-query")
        .min_h(44.)
}
