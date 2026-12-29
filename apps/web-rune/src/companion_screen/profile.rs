//! Companion profile popover (`CompanionProfile`): pet tile/name open the
//! pet dialog, lifecycle actions run ticketed BFF calls, and deletion asks
//! in place (Escape layers back to the menu first). Focus settles only
//! from parked/displaced positions (`restore`/`parked` helpers).
use super::model::*;
use super::sprite::sprite;
use super::*;
use crate::kit_adapter::kit_from_tokens;
use rune::{KeyEvent, TextStyle, col, row, text, tok::type_};

const BODY: TextStyle = TextStyle::new(14., 400.).lh(20.);
const SMALL: TextStyle = TextStyle::new(12., 400.).lh(17.);
pub(super) const PET_TILE: &str = "companion-profile-pet";
pub(super) const DELETE_TRIGGER: &str = "companion-profile-delete";
const CANCEL: &str = "companion-delete-cancel";

pub(super) fn open(s: &mut AppState, tx: &mut Tx, id: &str, header: bool, return_key: &str) {
    s.companion.profile_for = Some(id.to_owned());
    s.companion.profile_header = header;
    s.companion.profile_return = Some(return_key.to_owned());
    s.companion.profile_view = ProfileView::Menu;
    s.companion.profile_error = None;
    tx.focus(PET_TILE, false);
}

/// Closes the popover (blocked while an action is in flight, like React's
/// `working` guard) and settles focus back to the opening trigger only
/// when focus is still parked inside the popover.
pub(super) fn close_panel(s: &mut AppState, tx: &mut Tx, restore_focus: bool) {
    if s.companion.profile_ticket.is_some() {
        return;
    }
    let target = s.companion.profile_return.take();
    let header = s.companion.profile_header;
    s.companion.profile_for = None;
    s.companion.profile_header = false;
    s.companion.profile_view = ProfileView::Menu;
    s.companion.profile_error = None;
    if header {
        s.companion.panel = Panel::None;
    }
    if restore_focus {
        let keys = panel_keys(s, header);
        let refs: Vec<&str> = keys.iter().map(String::as_str).collect();
        restore(tx, &target, &refs);
    }
}

fn panel_keys(s: &AppState, _header: bool) -> Vec<String> {
    let mut keys = vec![
        PET_TILE.to_owned(),
        "companion-profile-name".to_owned(),
        "companion-profile-close".to_owned(),
        "companion-profile-call".to_owned(),
        "companion-profile-channel".to_owned(),
        "companion-profile-browser".to_owned(),
        "companion-profile-pause".to_owned(),
        "companion-profile-freeze".to_owned(),
        DELETE_TRIGGER.to_owned(),
        CANCEL.to_owned(),
        "companion-delete-confirm".to_owned(),
    ];
    if s.companion.profile_ticket.is_some() {
        keys.retain(|k| {
            !matches!(
                k.as_str(),
                "companion-profile-pause"
                    | "companion-profile-freeze"
                    | DELETE_TRIGGER
                    | CANCEL
                    | "companion-delete-confirm"
            )
        });
    }
    keys
}

fn begin_action(s: &mut AppState, record: &CompanionRecord, action: ProfileAction) {
    if s.companion.profile_ticket.is_some() {
        return;
    }
    let request = match action {
        ProfileAction::Pause => pause_request(&record.id),
        ProfileAction::Resume => resume_request(&record.id),
        ProfileAction::Freeze => freeze_request(&record.id),
        ProfileAction::Unfreeze => unfreeze_request(&record.id),
        ProfileAction::Delete => delete_request(&record.id),
    };
    let seq = s.companion.next_seq();
    let ticket = ProfileTicket {
        seq,
        companion: record.id.clone(),
        version: record.session_id.clone(),
        action,
    };
    s.companion.profile_error = None;
    s.companion.profile_ticket = Some(ticket);
    let stored = s.companion.profile_ticket.as_ref().unwrap();
    browser::send(
        s,
        FetchJob::Profile {
            ticket: ProfileTicket {
                seq: stored.seq,
                companion: stored.companion.clone(),
                version: stored.version.clone(),
                action: stored.action,
            },
            request,
        },
    );
}

fn line(_tokens: &Tokens, value: impl Into<String>, color: rune::Color, font: TextStyle) -> El {
    text(value.into()).wrap_anywhere().font(font).color(color)
}

/// An always-focusable disabled row (React `aria-disabled` parity): presses
/// are guarded no-ops, the hint text stays reachable via `described_by`.
fn unavailable_row(tokens: &Tokens, key: &str, label: String, hint_key: &str) -> El {
    row()
        .key(key)
        .test_id(key)
        .role("button")
        .label(label.clone())
        .aria_disabled(true)
        .described_by(hint_key.to_owned())
        .focusable(true)
        .press_on_return()
        .on_press(|_: &mut AppState, _: &mut Tx| {})
        .on_key_preview(|s: &mut AppState, ev: &KeyEvent, tx: &mut Tx| {
            if ev.key != rune::Key::Escape {
                return false;
            }
            layered_escape(s, tx);
            true
        })
        .center_y()
        .min_h(44.)
        .px(8.)
        .child(
            text(label)
                .wrap_anywhere()
                .font(BODY)
                .color(tokens.text_muted()),
        )
}

fn hint(tokens: &Tokens, key: &str, value: &str) -> El {
    text(value.to_owned())
        .key(key.to_owned())
        .size(2., 2.)
        .color(tokens.bg_app())
}

pub(super) fn view(s: &AppState, tokens: &Tokens, record: &CompanionRecord) -> El {
    let kit = kit_from_tokens(tokens);
    let working = s.companion.profile_ticket.is_some();
    let paused_opt = s.companion.paused_for(s, record);
    let paused = paused_opt == Some(true);
    let frozen = !record.frozen_schedules.is_empty();
    let name = record.display_name.clone();
    let mut panel = col()
        .key("companion-profile")
        .test_id("companion-profile")
        .role("dialog")
        .label(format!("{}: {}", t("companion.profile.title"), name))
        .w(288.)
        .gap(8.)
        .padding(12.)
        .radius(tokens.radius_md())
        .border(1., tokens.border_subtle())
        .fill(tokens.bg_surface())
        .on_escape(layered_escape)
        .on_key(move |s: &mut AppState, ev: &KeyEvent, tx: &mut Tx| {
            let arrows = matches!(ev.key, rune::Key::Down | rune::Key::Up);
            if !arrows {
                return false;
            }
            let keys = panel_keys(s, s.companion.profile_header);
            let Some(current) = tx.focused() else {
                return false;
            };
            let Some(index) = keys.iter().position(|k| k == &current) else {
                return false;
            };
            let next = match ev.key {
                rune::Key::Down => (index + 1) % keys.len(),
                _ => (index + keys.len() - 1) % keys.len(),
            };
            tx.focus(keys[next].clone(), false);
            true
        });
    if s.companion.profile_view == ProfileView::Confirm {
        return panel.child(confirm_view(s, tokens, &kit, record, working, &name));
    }
    let record_id = record.id.clone();
    let pet_state = companion_pet_state(paused_opt, None);
    let head = row()
        .key("companion-profile-head")
        .w_full()
        .gap(12.)
        .center_y()
        .child(
            row()
                .key(PET_TILE)
                .test_id(PET_TILE)
                .role("button")
                .label(t("companion.profile.petTile").to_owned())
                .focusable(true)
                .press_on_return()
                .on_press({
                    let id = record_id.clone();
                    move |s: &mut AppState, tx: &mut Tx| {
                        super::dialogs::open_pet(s, tx, &id, PET_TILE)
                    }
                })
                .on_key_preview(|s: &mut AppState, ev: &KeyEvent, tx: &mut Tx| {
                    if ev.key != rune::Key::Escape {
                        return false;
                    }
                    layered_escape(s, tx);
                    true
                })
                .size(56., 56.)
                .center()
                .radius(tokens.radius_md())
                .border(1., tokens.border_subtle())
                .fill(tokens.bg_app())
                .child(sprite(s, record.pet_id.as_deref(), pet_state, 44.)),
        )
        .child(
            col()
                .key("companion-profile-idcol")
                .min_w(0.)
                .grow(1.)
                .gap(2.)
                .child(
                    row()
                        .key("companion-profile-name")
                        .test_id("companion-profile-name")
                        .role("button")
                        .label(name.clone())
                        .focusable(true)
                        .press_on_return()
                        .on_press({
                            let id = record_id.clone();
                            move |s: &mut AppState, tx: &mut Tx| {
                                super::dialogs::open_pet(s, tx, &id, "companion-profile-name")
                            }
                        })
                        .on_key_preview(|s: &mut AppState, ev: &KeyEvent, tx: &mut Tx| {
                            if ev.key != rune::Key::Escape {
                                return false;
                            }
                            layered_escape(s, tx);
                            true
                        })
                        .child(
                            text(name.clone())
                                .truncate()
                                .font(TextStyle::new(14., 600.).lh(20.))
                                .color(tokens.text_primary()),
                        ),
                )
                .child(
                    text(fmt(
                        "companion.profile.conversation",
                        &[("name", name_arg(&name))],
                    ))
                    .truncate()
                    .font(SMALL)
                    .color(tokens.text_muted()),
                )
                .child(
                    row()
                        .key("companion-profile-badges")
                        .gap(4.)
                        .child(badge(
                            tokens,
                            "companion-profile-badge-paused",
                            t("companion.profile.paused"),
                            paused,
                        ))
                        .child(badge(
                            tokens,
                            "companion-profile-badge-frozen",
                            t("companion.profile.frozen"),
                            frozen,
                        )),
                ),
        )
        .child(row_button(
            tokens,
            "companion-profile-close",
            t("companion.profile.close").to_owned(),
            false,
            working,
            |s: &mut AppState, tx: &mut Tx| close_panel(s, tx, true),
        ));
    panel = panel.child(head);
    if s.companion.profile_header {
        panel = panel
            .child(unavailable_row(
                tokens,
                "companion-profile-call",
                t("companion.header.call").to_owned(),
                "companion-profile-call-hint",
            ))
            .child(unavailable_row(
                tokens,
                "companion-profile-channel",
                t("companion.header.channel").to_owned(),
                "companion-profile-channel-hint",
            ))
            .child(unavailable_row(
                tokens,
                "companion-profile-browser",
                fmt("companion.header.browser", &[("name", name_arg(&name))]),
                "companion-profile-browser-hint",
            ))
            .child(hint(
                tokens,
                "companion-profile-call-hint",
                t("companion.header.callUnavailable"),
            ))
            .child(hint(
                tokens,
                "companion-profile-channel-hint",
                t("companion.header.channelUnavailable"),
            ))
            .child(hint(
                tokens,
                "companion-profile-browser-hint",
                t("companion.header.browserUnavailable"),
            ));
    }
    let pause_action = if paused {
        ProfileAction::Resume
    } else {
        ProfileAction::Pause
    };
    let pause_label = fmt(
        if paused {
            "companion.profile.resume"
        } else {
            "companion.profile.pause"
        },
        &[("name", name_arg(&name))],
    );
    let freeze_action = if frozen {
        ProfileAction::Unfreeze
    } else {
        ProfileAction::Freeze
    };
    let freeze_label = fmt(
        if frozen {
            "companion.profile.unfreeze"
        } else {
            "companion.profile.freeze"
        },
        &[("name", name_arg(&name))],
    );
    let actions = col()
        .key("companion-profile-actions")
        .w_full()
        .gap(4.)
        .child(action_button(
            tokens,
            &kit,
            "companion-profile-pause",
            pause_label,
            working,
            {
                let record = record.clone();
                move |s: &mut AppState, _: &mut Tx| begin_action(s, &record, pause_action)
            },
        ))
        .child(action_button(
            tokens,
            &kit,
            "companion-profile-freeze",
            freeze_label,
            working,
            {
                let record = record.clone();
                move |s: &mut AppState, _: &mut Tx| begin_action(s, &record, freeze_action)
            },
        ))
        .child(row_button(
            tokens,
            DELETE_TRIGGER,
            fmt("companion.profile.delete", &[("name", name_arg(&name))]),
            true,
            working,
            |s: &mut AppState, tx: &mut Tx| {
                if s.companion.profile_ticket.is_some() {
                    return;
                }
                s.companion.profile_view = ProfileView::Confirm;
                tx.focus(CANCEL, false);
            },
        ));
    panel = panel.child(actions);
    if working {
        panel = panel.child(
            text(t("companion.profile.working"))
                .key("companion-profile-working")
                .role("status")
                .wrap_anywhere()
                .font(SMALL)
                .color(tokens.text_muted()),
        );
    }
    if let Some(error_key) = s.companion.profile_error {
        panel = panel.child(error_line(tokens, error_key));
    }
    let _ = type_::BODY;
    panel
}

fn badge(tokens: &Tokens, key: &str, label: &str, show: bool) -> El {
    let mut node = row()
        .key(key)
        .px(6.)
        .py(2.)
        .radius(8.)
        .border(1., tokens.border_subtle());
    if show {
        node = node.child(
            text(label.to_owned())
                .font(SMALL)
                .color(tokens.text_secondary()),
        );
    } else {
        node = node.size(2., 2.).a11y_hidden();
    }
    node
}

/// Layered Escape: delete-confirm steps back to the menu first, then the
/// panel closes (blocked while an action is in flight, via `close_panel`).
/// Attached as a preview handler on every focusable row inside the panel:
/// a focused button's own press-chord handling consumes Escape before it
/// can bubble to the panel, so the panel-level handlers alone never fire
/// (the chat-options panel precedent). The panel `on_escape` remains the
/// fallback for focus outside the panel.
pub(super) fn layered_escape(s: &mut AppState, tx: &mut Tx) {
    if s.companion.profile_view == ProfileView::Confirm {
        s.companion.profile_view = ProfileView::Menu;
        tx.focus(DELETE_TRIGGER, false);
    } else {
        close_panel(s, tx, true);
    }
}

/// Custom row button (not the Kit facade): Kit buttons consume Escape,
/// which would stop the panel's layered Escape from ever firing.
fn row_button(
    tokens: &Tokens,
    key: &str,
    label: String,
    danger: bool,
    disabled: bool,
    press: impl Fn(&mut AppState, &mut Tx) + 'static,
) -> El {
    row()
        .key(key)
        .test_id(key)
        .role("button")
        .label(label.clone())
        .focusable(true)
        .press_on_return()
        .disabled(disabled)
        .on_press(press)
        .on_key_preview(|s: &mut AppState, ev: &KeyEvent, tx: &mut Tx| {
            if ev.key != rune::Key::Escape {
                return false;
            }
            layered_escape(s, tx);
            true
        })
        .center_y()
        .min_h(44.)
        .px(8.)
        .radius(tokens.radius_sm())
        .hover_fill(tokens.bg_hover())
        .child(text(label).wrap_anywhere().font(BODY).color(if danger {
            tokens.danger()
        } else {
            tokens.text_primary()
        }))
}

fn action_button(
    tokens: &Tokens,
    _kit: &rune_kit::Kit,
    key: &str,
    label: String,
    disabled: bool,
    press: impl Fn(&mut AppState, &mut Tx) + 'static,
) -> El {
    row_button(tokens, key, label, false, disabled, press)
}

fn error_line(tokens: &Tokens, key: &'static str) -> El {
    text(t(key))
        .key("companion-profile-error")
        .test_id("companion-profile-error")
        .role("alert")
        .wrap_anywhere()
        .font(SMALL)
        .color(tokens.danger())
}

fn confirm_view(
    s: &AppState,
    tokens: &Tokens,
    _kit: &rune_kit::Kit,
    record: &CompanionRecord,
    working: bool,
    name: &str,
) -> El {
    let mut body = col()
        .key("companion-delete-confirm-panel")
        .test_id("companion-delete-confirm-panel")
        .w_full()
        .gap(8.)
        .child(
            text(t("companion.delete.title"))
                .key("companion-delete-title")
                .role("heading")
                .level(3)
                .wrap_anywhere()
                .font(TextStyle::new(14., 600.).lh(20.))
                .color(tokens.danger()),
        )
        .child(line(
            tokens,
            fmt(
                "companion.profile.conversation",
                &[("name", name_arg(name))],
            ),
            tokens.text_primary(),
            SMALL,
        ))
        .child(line(
            tokens,
            t("companion.delete.body"),
            tokens.text_primary(),
            SMALL,
        ))
        .child(line(
            tokens,
            fmt(
                "companion.delete.automations",
                &[("count", Arg::Int(record.frozen_schedules.len() as i64))],
            ),
            tokens.text_primary(),
            SMALL,
        ));
    if let Some(error_key) = s.companion.profile_error {
        body = body.child(error_line(tokens, error_key));
    }
    body.child(
        row()
            .key("companion-delete-actions")
            .w_full()
            .gap(8.)
            .justify_end()
            .child(row_button(
                tokens,
                CANCEL,
                t("companion.delete.cancel").to_owned(),
                false,
                working,
                |s: &mut AppState, tx: &mut Tx| {
                    if s.companion.profile_ticket.is_some() {
                        return;
                    }
                    s.companion.profile_view = ProfileView::Menu;
                    tx.focus(DELETE_TRIGGER, false);
                },
            ))
            .child(row_button(
                tokens,
                "companion-delete-confirm",
                t("companion.delete.confirm").to_owned(),
                true,
                working,
                {
                    let record = record.clone();
                    move |s: &mut AppState, _: &mut Tx| {
                        begin_action(s, &record, ProfileAction::Delete)
                    }
                },
            )),
    )
}
