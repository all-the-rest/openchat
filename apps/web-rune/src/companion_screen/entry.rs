//! Sidebar Companion entry (`CompanionEntry`): persistent rows directly
//! below New chat, resolving from the shared history companions read.
//! Unknown status renders no helper line — never a guessed "active".
use super::model::*;
use super::sprite::sprite;
use super::*;
use crate::components::button::{ButtonVariant, button};
use crate::kit_adapter::kit_from_tokens;
use rune::{TextStyle, col, el, row, text};
use rune_kit::ControlSize;

const BODY: TextStyle = TextStyle::new(14., 400.).lh(20.);
const SMALL: TextStyle = TextStyle::new(12., 400.).lh(17.);
/// Mirrors BFF `DEFAULT_MAX_COMPANIONS_PER_USER` (React `COMPANION_CAP`).
pub(super) const COMPANION_CAP: usize = 20;

pub(crate) fn entry(s: &AppState, tokens: &Tokens) -> El {
    let kit = kit_from_tokens(tokens);
    let loading = s.history.pending;
    let failed = s.history.companions_failed;
    let records = &s.history.records;
    let can_create = !loading && !failed && records.len() < COMPANION_CAP;
    let mut root = col()
        .key("companion-nav")
        .test_id("companion-nav")
        .role("navigation")
        .label(t("companion.entry.navLabel").to_owned())
        .w_full()
        .gap(4.);
    if loading {
        root = root.child(
            text(t("companion.entry.loading"))
                .key("companion-loading")
                .test_id("companion-loading")
                .role("status")
                .wrap_anywhere()
                .font(SMALL)
                .color(tokens.text_muted()),
        );
    }
    if failed {
        root = root.child(
            row()
                .key("companion-load-error")
                .test_id("companion-load-error")
                .role("alert")
                .w_full()
                .gap(8.)
                .center_y()
                .child(
                    text(t("companion.entry.loadFailed"))
                        .wrap_anywhere()
                        .grow(1.)
                        .font(SMALL)
                        .color(tokens.danger()),
                )
                .child(
                    button(
                        tokens,
                        &kit,
                        ButtonVariant::Ghost,
                        ControlSize::Small,
                        t("companion.entry.retry"),
                        "companion-entry-retry",
                        false,
                        false,
                        |s: &mut AppState, _: &mut Tx| crate::history::reload(s),
                    )
                    .test_id("companion-entry-retry"),
                ),
        );
    }
    if !loading && !failed && !records.is_empty() {
        let mut list = col()
            .key("companion-list")
            .test_id("companion-list")
            .role("list")
            .label(t("companion.entry.listLabel").to_owned())
            .w_full()
            .gap(2.);
        for record in records {
            list = list.child(row_for(s, tokens, &kit, record));
        }
        root = root.child(list);
    }
    if !loading && !failed && records.is_empty() {
        root = root.child(
            col()
                .key("companion-onboarding-card")
                .test_id("companion-onboarding-card")
                .w_full()
                .gap(2.)
                .padding(8.)
                .radius(tokens.radius_md())
                .border(1., tokens.border_subtle())
                .fill(tokens.bg_surface())
                .child(
                    text(t("companion.onboarding.cardTitle"))
                        .wrap_anywhere()
                        .font(TextStyle::new(14., 500.).lh(20.))
                        .color(tokens.text_primary()),
                )
                .child(
                    text(t("companion.onboarding.cardBody"))
                        .wrap_anywhere()
                        .font(SMALL)
                        .color(tokens.text_muted()),
                )
                .child(
                    button(
                        tokens,
                        &kit,
                        ButtonVariant::Primary,
                        ControlSize::Small,
                        t("companion.onboarding.start"),
                        "companion-onboarding-start",
                        false,
                        false,
                        |s: &mut AppState, tx: &mut Tx| super::onboarding::open(s, tx),
                    )
                    .test_id("companion-onboarding-start"),
                ),
        );
    }
    if can_create {
        root = root.child(
            button(
                tokens,
                &kit,
                ButtonVariant::Ghost,
                ControlSize::Small,
                t("companion.entry.new"),
                "companion-new",
                false,
                false,
                |s: &mut AppState, tx: &mut Tx| super::dialogs::open_create(s, tx),
            )
            .test_id("companion-new"),
        );
    } else if !loading && !failed {
        root = root.child(
            text(t("companion.entry.capHint"))
                .wrap_anywhere()
                .font(SMALL)
                .color(tokens.text_muted()),
        );
    }
    root
}

fn status_line(tokens: &Tokens, status: CompanionStatus) -> El {
    let dot = crate::islands::companion_status_line::Status::parse(status.word())
        .map(|parsed| parsed.dot_color(tokens))
        .unwrap_or_else(|_| tokens.text_muted());
    row()
        .key(format!("companion-status-{}", status.word()))
        .test_id("companion-status")
        .h(17.)
        .gap(4.)
        .center_y()
        .child(
            el().key("companion-status-dot")
                .size(8., 8.)
                .radius(tokens.radius_full())
                .fill(dot)
                .a11y_hidden(),
        )
        .child(
            text(t(status.key()))
                .truncate()
                .font(SMALL)
                .color(tokens.text_muted()),
        )
}

fn row_for(s: &AppState, tokens: &Tokens, kit: &rune_kit::Kit, record: &CompanionRecord) -> El {
    let id = record.id.clone();
    let selected = matches!(&s.route, Route::Companion(current) if current == &id);
    let paused = s.companion.paused_for(s, record);
    let waiting = s.companion.waiting_for(s, record);
    let status = s.companion.status_for(s, record);
    let pet_state = companion_pet_state(paused, waiting);
    let trigger_key = format!("companion-profile-trigger-{id}");
    let profile_open =
        s.companion.profile_for.as_deref() == Some(id.as_str()) && !s.companion.profile_header;
    let mut link = row()
        .key(format!("companion-row-{id}"))
        .test_id("companion-row")
        .role("link")
        .label(record.display_name.clone())
        .focusable(true)
        .press_on_return()
        .on_press({
            let id = id.clone();
            move |s: &mut AppState, tx: &mut Tx| {
                crate::history::navigate(s, tx, Route::Companion(id.clone()))
            }
        })
        .min_w(0.)
        .grow(1.)
        .center_y()
        .gap(8.)
        .px(8.)
        .py(6.)
        .radius(tokens.radius_md())
        .hover_fill(tokens.bg_hover())
        .child(sprite(s, record.pet_id.as_deref(), pet_state, 26.))
        .child(
            col()
                .key(format!("companion-row-text-{id}"))
                .min_w(0.)
                .grow(1.)
                .gap(1.)
                .child(
                    text(record.display_name.clone())
                        .truncate()
                        .font(BODY)
                        .color(tokens.text_primary()),
                )
                .child(match status {
                    Some(status) => status_line(tokens, status),
                    None => el()
                        .key(format!("companion-status-empty-{id}"))
                        .size(2., 2.)
                        .a11y_hidden(),
                }),
        );
    if selected {
        link = link.fill(tokens.bg_selected());
    }
    let mut line = row()
        .key(format!("companion-line-{id}"))
        .w_full()
        .gap(2.)
        .child(link)
        .child(
            button(
                tokens,
                kit,
                ButtonVariant::Ghost,
                ControlSize::Small,
                "…",
                trigger_key.clone(),
                false,
                false,
                {
                    let id = id.clone();
                    let trigger_key = trigger_key.clone();
                    move |s: &mut AppState, tx: &mut Tx| {
                        if s.companion.profile_for.as_deref() == Some(id.as_str())
                            && !s.companion.profile_header
                        {
                            super::profile::close_panel(s, tx, true);
                        } else {
                            super::profile::open(s, tx, &id, false, &trigger_key);
                        }
                    }
                },
            )
            .test_id("companion-profile-trigger")
            .label(fmt(
                "companion.entry.profile",
                &[("name", name_arg(&record.display_name))],
            ))
            .w(44.)
            .expanded(profile_open),
        );
    if profile_open {
        line = line.child(super::profile::view(s, tokens, record).absolute(0., 48.));
    }
    col()
        .key(format!("companion-row-wrap-{id}"))
        .w_full()
        .child(line)
}
