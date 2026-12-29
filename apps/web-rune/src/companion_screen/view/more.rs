//! Header activity control and more-menu, split from `view` for the
//! 600-line file limit.
use super::super::model::*;
use super::super::*;
use super::{BODY, SMALL, hint, icon_button};
use rune::{KeyEvent, ScrollSpec, TextStyle, col, row, text};

pub(super) fn activity_control(s: &AppState, tokens: &Tokens, record: &CompanionRecord) -> El {
    let status = s.companion.activity.status;
    let available = status == ActivityStatus::Ready;
    let reason = if status == ActivityStatus::Loading {
        t("companion.header.activityLoading")
    } else {
        t("companion.header.activityUnavailable")
    };
    let mut button = icon_button(
        tokens,
        "companion-header-activity",
        "▦",
        t("companion.header.activity").to_owned(),
        !available,
        if available {
            None
        } else {
            Some("companion-header-activity-hint")
        },
        move |s: &mut AppState, _: &mut Tx| match s.companion.activity.status {
            ActivityStatus::Error => activity::retry(s),
            ActivityStatus::Ready => {
                if s.companion.activity_open {
                    s.companion.activity_open = false;
                } else {
                    s.companion.activity_open = true;
                    activity::begin(s, true);
                }
            }
            ActivityStatus::Loading => {}
        },
    );
    if available {
        button = button.expanded(s.companion.activity_open);
    }
    let mut wrap = col().key("companion-header-activity-wrap").child(button);
    if !available {
        wrap = wrap.child(hint(tokens, "companion-header-activity-hint", reason));
    }
    if s.companion.activity_open && available {
        let (jobs, scoped) = activity::scoped_jobs(s);
        let _ = jobs;
        let scope_text = if scoped {
            Some(fmt(
                "companion.activity.scoped",
                &[("name", name_arg(&record.display_name))],
            ))
        } else if !s.companion.activity.jobs.is_empty() {
            Some(fmt(
                "companion.activity.workspace",
                &[("name", name_arg(&record.display_name))],
            ))
        } else {
            None
        };
        let panel = col()
            .key("companion-activity")
            .test_id("companion-activity")
            .role("dialog")
            .label(t("companion.activity.title").to_owned())
            .focusable(true)
            .tab_index(-1)
            .w(320.)
            .gap(8.)
            .padding(12.)
            .radius(tokens.radius_md())
            .border(1., tokens.border_subtle())
            .fill(tokens.bg_surface())
            .on_escape(activity_escape)
            .child(
                row()
                    .key("companion-activity-head")
                    .w_full()
                    .gap(8.)
                    .center_y()
                    .child(
                        col()
                            .key("companion-activity-headcol")
                            .min_w(0.)
                            .grow(1.)
                            .child(
                                text(t("companion.activity.title"))
                                    .role("heading")
                                    .level(3)
                                    .wrap_anywhere()
                                    .font(TextStyle::new(14., 600.).lh(20.))
                                    .color(tokens.text_primary()),
                            )
                            .child(match scope_text {
                                Some(scope) => text(scope)
                                    .key("companion-activity-scope")
                                    .test_id("companion-activity-scope")
                                    .wrap_anywhere()
                                    .font(SMALL)
                                    .color(tokens.text_muted()),
                                None => text("")
                                    .key("companion-activity-scope-empty")
                                    .size(2., 2.)
                                    .a11y_hidden(),
                            }),
                    )
                    .child(
                        icon_button(
                            tokens,
                            "companion-activity-close",
                            "✕",
                            t("companion.activity.close").to_owned(),
                            false,
                            None,
                            |s: &mut AppState, tx: &mut Tx| {
                                s.companion.activity_open = false;
                                tx.focus("companion-header-activity", false);
                            },
                        )
                        .on_key_preview(
                            |s: &mut AppState, ev: &KeyEvent, tx: &mut Tx| {
                                if ev.key != rune::Key::Escape {
                                    return false;
                                }
                                activity_escape(s, tx);
                                true
                            },
                        ),
                    ),
            )
            .child(
                col()
                    .key("companion-activity-scroll")
                    .w_full()
                    .min_h(0.)
                    .max_h(490.)
                    .scroll(ScrollSpec::default())
                    .child(activity::list(s, tokens)),
            );
        wrap = wrap.child(
            outside_press(panel, &["companion-header-activity"], |s, tx, _| {
                activity_escape(s, tx)
            })
            .absolute(-276., 52.),
        );
    }
    wrap
}

pub(super) fn more_control(s: &AppState, tokens: &Tokens, record: &CompanionRecord) -> El {
    let open = s.companion.panel == Panel::More;
    let paused = s.companion.paused_for(s, record) == Some(true);
    let working = s.companion.header_pause.is_some();
    let mut button = icon_button(
        tokens,
        "companion-header-more",
        "…",
        t("companion.header.more").to_owned(),
        false,
        None,
        |s: &mut AppState, _: &mut Tx| {
            if s.companion.panel == Panel::More {
                s.companion.menu_seq += 1;
                s.companion.panel = Panel::None;
                s.companion.header_pause_failed = false;
            } else {
                s.companion.panel = Panel::More;
            }
        },
    );
    button = button.expanded(open);
    let wrap = col().key("companion-header-more-wrap").child(button);
    if !open {
        return wrap;
    }
    let id = record.id.clone();
    let name = record.display_name.clone();
    let mut menu = col()
        .key("companion-more-menu")
        .test_id("companion-more-menu")
        .role("menu")
        .label(t("companion.header.menuLabel").to_owned())
        .w(256.)
        .gap(4.)
        .padding(4.)
        .radius(tokens.radius_md())
        .border(1., tokens.border_subtle())
        .fill(tokens.bg_elevated())
        .on_escape(more_escape)
        .on_key(move |_s: &mut AppState, ev: &KeyEvent, tx: &mut Tx| {
            let keys = MORE_MENU_KEYS;
            let arrows = matches!(ev.key, rune::Key::Down | rune::Key::Up);
            if !arrows {
                return false;
            }
            let Some(current) = tx.focused() else {
                return false;
            };
            let Some(index) = keys.iter().position(|k| *k == current) else {
                return false;
            };
            let next = match ev.key {
                rune::Key::Down => (index + 1) % keys.len(),
                _ => (index + keys.len() - 1) % keys.len(),
            };
            tx.focus(keys[next], false);
            true
        });
    menu = menu
        .child(menu_item(
            tokens,
            "companion-more-browser",
            fmt("companion.header.browser", &[("name", name_arg(&name))]),
            true,
            Some("companion-more-browser-hint"),
            |_: &mut AppState, _: &mut Tx| {},
        ))
        .child(menu_item(
            tokens,
            "companion-more-profile",
            t("companion.header.profile").to_owned(),
            false,
            None,
            {
                let id = id.clone();
                move |s: &mut AppState, tx: &mut Tx| {
                    s.companion.menu_seq += 1;
                    s.companion.header_pause_failed = false;
                    s.companion.panel = Panel::Profile;
                    crate::companion_screen::profile::open(
                        s,
                        tx,
                        &id,
                        true,
                        "companion-header-more",
                    );
                }
            },
        ))
        .child(
            menu_item(
                tokens,
                "companion-more-pause",
                fmt(
                    if paused {
                        "companion.profile.resume"
                    } else {
                        "companion.profile.pause"
                    },
                    &[("name", name_arg(&name))],
                ),
                false,
                None,
                {
                    let id = id.clone();
                    move |s: &mut AppState, _: &mut Tx| begin_header_pause(s, &id, paused)
                },
            )
            .busy(working),
        );
    if s.companion.header_pause_failed {
        menu = menu.child(
            text(t("companion.profile.actionFailed"))
                .key("companion-more-error")
                .test_id("companion-more-error")
                .role("alert")
                .wrap_anywhere()
                .font(SMALL)
                .color(tokens.danger()),
        );
    }
    menu = menu.child(hint(
        tokens,
        "companion-more-browser-hint",
        t("companion.header.browserUnavailable"),
    ));
    wrap.child(
        outside_press(menu, &["companion-header-more"], more_outside_dismiss)
            .absolute(-212., 52.),
    )
}

fn begin_header_pause(s: &mut AppState, id: &str, paused_now: bool) {
    if s.companion.header_pause.is_some() {
        return;
    }
    let seq = s.companion.next_seq();
    let visit = s.companion.visit;
    let ticket = HeaderPauseTicket {
        visit,
        seq,
        menu_seq: s.companion.menu_seq,
        companion: id.to_owned(),
        paused_now,
    };
    s.companion.header_pause_failed = false;
    s.companion.header_pause = Some(ticket);
    let stored = s.companion.header_pause.as_ref().unwrap();
    let request = if stored.paused_now {
        resume_request(&stored.companion)
    } else {
        pause_request(&stored.companion)
    };
    browser::send(
        s,
        FetchJob::HeaderPause {
            ticket: HeaderPauseTicket {
                visit: stored.visit,
                seq: stored.seq,
                menu_seq: stored.menu_seq,
                companion: stored.companion.clone(),
                paused_now: stored.paused_now,
            },
            request,
        },
    );
}

const MORE_MENU_KEYS: [&str; 3] = [
    "companion-more-browser",
    "companion-more-profile",
    "companion-more-pause",
];

/// More-menu Escape (blocked while a pause is in flight). Attached as a
/// preview handler on the menu items themselves: a focused item's own
/// press-chord handling consumes Escape before it can bubble to the menu
/// (the chat-options panel precedent). The menu `on_escape` remains the
/// fallback for focus outside the menu. Explicit Escape always restores
/// focus to the opener.
fn more_escape(s: &mut AppState, tx: &mut Tx) {
    close_more(s, tx, true);
}

/// Outside-press dismissal: closes the menu but restores focus to the
/// opener ONLY when focus was parked inside the menu at press time
/// (`focused_at_press`, snapshotted by `outside_press` before the press
/// displaced it) — a press elsewhere may carry focus to a control the
/// user chose, which must never be stolen back.
fn more_outside_dismiss(s: &mut AppState, tx: &mut Tx, focused_at_press: Option<String>) {
    let parked_in_menu = focused_at_press
        .is_some_and(|key| MORE_MENU_KEYS.iter().any(|k| *k == key));
    close_more(s, tx, parked_in_menu);
}

fn close_more(s: &mut AppState, tx: &mut Tx, restore_focus: bool) {
    if s.companion.header_pause.is_some() {
        return;
    }
    s.companion.menu_seq += 1;
    s.companion.panel = Panel::None;
    s.companion.header_pause_failed = false;
    if restore_focus {
        tx.focus("companion-header-more", false);
    }
}

fn activity_escape(s: &mut AppState, tx: &mut Tx) {
    s.companion.activity_open = false;
    // Steer controls live inside the panel: focus parked on any of them
    // (their keys are `tasks-activity-*`) restores to the opener too.
    let in_steer = tx
        .focused()
        .is_some_and(|key| key.starts_with("tasks-activity-"));
    if in_steer || parked(tx, &["companion-activity", "companion-activity-close"]) {
        tx.focus("companion-header-activity", false);
    }
}

fn menu_item(
    tokens: &Tokens,
    key: &str,
    label: String,
    aria_disabled: bool,
    described_by: Option<&str>,
    press: impl Fn(&mut AppState, &mut Tx) + 'static,
) -> El {
    let mut item = row()
        .key(key)
        .test_id(key)
        .role("menuitem")
        .label(label.clone())
        .focusable(true)
        .press_on_return()
        .on_press(press)
        .on_key_preview(|s: &mut AppState, ev: &KeyEvent, tx: &mut Tx| {
            if ev.key != rune::Key::Escape {
                return false;
            }
            more_escape(s, tx);
            true
        })
        .center_y()
        .min_h(44.)
        .px(8.)
        .radius(tokens.radius_sm())
        .hover_fill(tokens.bg_hover())
        .child(
            text(label)
                .wrap_anywhere()
                .font(BODY)
                .color(tokens.text_secondary()),
        );
    if aria_disabled {
        item = item
            .aria_disabled(true)
            .described_by(described_by.unwrap_or_default().to_owned());
    }
    item
}
