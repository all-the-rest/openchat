//! Interactive row actions, inline rename form, and destructive confirmations.

use super::{mutation, *};
use crate::{
    components::{
        button::{ButtonVariant, button},
        choice::checkbox,
        dialog::dialog,
        text_input::text_input,
    },
    i18n::{self, Arg},
    kit_adapter::kit_from_tokens,
    theme::Tokens,
};
use rune::{El, col, row, text, tok::type_};
use rune_kit::{ControlSize, Dialog as KitDialog};

fn title_arg(title: &str) -> Arg<'_> {
    Arg::Text(title)
}

fn close(state: &mut AppState) {
    state.history.menu = None;
    state.history.mode = MenuMode::Menu;
    state.history.ack = false;
    state.history.rename_draft = TextEdit::new("");
}

pub(crate) fn new_chat(tokens: &Tokens) -> El {
    button(
        tokens,
        &kit_from_tokens(tokens),
        ButtonVariant::Primary,
        ControlSize::Regular,
        i18n::text(i18n::key("nav.newChat")),
        "session-new",
        false,
        false,
        |s: &mut AppState| mutation::spawn(s, mutation::MutationAction::Create),
    )
    .test_id("new-chat")
    .w_full()
}

pub(crate) fn row_trigger(id: &str, title: &str, tokens: &Tokens) -> El {
    let key = format!("session-row-menu-{id}");
    let aria = i18n::format(i18n::key("session.rowMenu"), &[("title", title_arg(title))]);
    let id = id.to_owned();
    view::action(tokens, &key, "…", move |s, _| {
        if s.history.menu.as_deref() == Some(&id) {
            close(s);
        } else {
            s.history.rename_draft = TextEdit::new("");
            s.history.ack = false;
            s.history.mutation_error = None;
            s.history.menu = Some(id.clone());
            s.history.mode = MenuMode::Menu;
        }
    })
    .test_id("session-row-menu")
    .label(aria)
    .w(28.)
    .min_h(44.)
}

pub(crate) fn row_menu(row: &Session, history: &History, tokens: &Tokens) -> El {
    let id = row.id.clone();
    let mut list = col()
        .key(format!("session-row-actions-{id}"))
        .test_id("session-row-menu-panel")
        .role("group")
        .label(i18n::text(i18n::key("chat.menuLabel")))
        .px(8.)
        .py(4.)
        .gap(2.)
        .fill(tokens.bg_elevated());
    let rename_id = id.clone();
    list = list.child(view::action(
        tokens,
        "session-row-rename",
        i18n::text(i18n::key("chat.rename")),
        move |s, tx| {
            tx.focus("chat-rename-input", false);
            s.history.mode = MenuMode::Rename;
            s.history.rename_draft = TextEdit::new(&mutation::title_of(s, &rename_id));
            s.history.mutation_error = None;
        },
    ));
    let pin_id = row.id.clone();
    let pin_label = i18n::text(i18n::key(if row.pinned {
        "chat.unpin"
    } else {
        "chat.pin"
    }));
    list = list.child(view::action(
        tokens,
        "session-row-pin",
        pin_label,
        move |s, _| {
            let pinned = !s.history.rows.iter().any(|r| r.id == pin_id && r.pinned);
            mutation::spawn(
                s,
                mutation::MutationAction::SetPinned {
                    id: pin_id.clone(),
                    pinned,
                },
            );
        },
    ));
    if !row.archived {
        list = list.child(view::action(
            tokens,
            "session-row-archive",
            i18n::text(i18n::key("chat.archive")),
            move |s, _| {
                s.history.mode = MenuMode::Archive;
                s.history.ack = false;
                s.history.mutation_error = None;
            },
        ));
    }
    if !history.attention.pending && let Some(entry) = history.attention.entry(&id) {
        let attention_id = id.clone();
        list = list.child(view::action(tokens,
            "session-row-attention",
            i18n::text(i18n::key(if entry.unread { "session.markRead" } else { "session.markUnread" })),
            move |state, _| {
                attention::mutate(state, &attention_id);
                close(state);
            }));
    }
    // Only owner-proven BFF attention entries are actionable. No guessed
    // state, timestamp inference, or fallback through session PATCH.
    // The menu state is rendered from the current revision, not a local toggle.
    list.child(view::action(
        tokens,
        "session-row-delete",
        i18n::text(i18n::key("chat.delete")),
        move |s, _| {
            s.history.mode = MenuMode::Delete;
            s.history.mutation_error = None;
        },
    ))
}

pub(crate) fn unarchive(row: &Session, tokens: &Tokens) -> El {
    let id = row.id.clone();
    let title = if row.title.trim().is_empty() {
        i18n::text(i18n::key("session.untitled")).to_owned()
    } else {
        row.title.clone()
    };
    let label = i18n::format(
        i18n::key("session.unarchiveTitle"),
        &[("title", title_arg(&title))],
    );
    view::action(
        tokens,
        &format!("session-unarchive-{id}"),
        i18n::text(i18n::key("session.unarchive")),
        move |s, _| {
            mutation::spawn(
                s,
                mutation::MutationAction::SetArchived {
                    id: id.clone(),
                    archived: false,
                },
            );
        },
    )
    .test_id("session-unarchive")
    .label(label)
    .px(8.)
    .min_h(44.)
}

pub(crate) fn mutation_error(state: &AppState, tokens: &Tokens) -> El {
    let key = state
        .history
        .mutation_error
        .map(MutationError::key)
        .unwrap_or("");
    text(i18n::text(i18n::key(key)))
        .key("session-mutation-error")
        .test_id("session-mutation-error")
        .role("alert")
        .live_region(rune::LiveRegion::Assertive)
        .wrap_anywhere()
        .font(type_::BODY)
        .color(tokens.danger())
}

fn footer_button(
    tokens: &Tokens,
    kit: &rune_kit::Kit,
    key: &str,
    label: &str,
    variant: ButtonVariant,
    disabled: bool,
    on_press: impl Fn(&mut AppState) + 'static,
) -> El {
    button(
        tokens,
        kit,
        variant,
        ControlSize::Regular,
        label.to_owned(),
        key.to_owned(),
        disabled,
        false,
        on_press,
    )
    .test_id(key)
}

/// Builds the rename form, archive acknowledgement dialog, and delete
/// confirmation into Rune Kit's modal layer (focus trap + Escape cancel).
pub(crate) fn dialogs(state: &AppState, tokens: &Tokens, kit: &rune_kit::Kit, layer: &mut Vec<El>) {
    let Some(id) = state.history.menu.clone() else {
        return;
    };
    if !state.history.may_mutate(&id) {
        return;
    }
    let title = mutation::title_of(state, &id);
    let error = state.history.mutation_error;
    match state.history.mode {
        MenuMode::Menu => {}
        MenuMode::Rename => {
            let submit_id = id.clone();
            let confirm_id = id.clone();
            let form = col()
                .key("rename-body")
                .test_id("chat-rename-form")
                .gap(8.)
                .w_full()
                .child(text_input(
                    tokens,
                    kit,
                    &state.history.rename_draft,
                    "chat-rename-input",
                    i18n::text(i18n::key("chat.renameLabel")),
                    "",
                    None,
                    error
                        .filter(|e| *e == MutationError::Rename)
                        .map(|e| i18n::text(i18n::key(e.key()))),
                    state.history.pending_mutation,
                    |s: &mut AppState| &mut s.history.rename_draft,
                    |_, _| {},
                    Some(move |s: &mut AppState, _: &mut rune::Tx| {
                        if s.history.pending_mutation {
                            return;
                        }
                        let next = s.history.rename_draft.text.trim().to_owned();
                        if next.is_empty() {
                            return;
                        }
                        mutation::spawn(
                            s,
                            mutation::MutationAction::Rename {
                                id: submit_id.clone(),
                                title: next,
                            },
                        );
                    }),
                ))
                .child(footer_button(
                    tokens,
                    kit,
                    "chat-rename-save",
                    i18n::text(i18n::key("chat.renameSave")),
                    ButtonVariant::Primary,
                    state.history.pending_mutation
                        || state.history.rename_draft.text.trim().is_empty(),
                    move |s| {
                        let next = s.history.rename_draft.text.trim().to_owned();
                        if !next.is_empty() {
                            mutation::spawn(
                                s,
                                mutation::MutationAction::Rename {
                                    id: confirm_id.clone(),
                                    title: next,
                                },
                            );
                        }
                    },
                ))
                .child(footer_button(
                    tokens,
                    kit,
                    "chat-rename-cancel",
                    i18n::text(i18n::key("chat.renameCancel")),
                    ButtonVariant::Neutral,
                    false,
                    close,
                ));
            dialog(
                tokens,
                kit,
                "chat-rename-form",
                i18n::text(i18n::key("chat.rename")),
                Some(&title),
                i18n::text(i18n::key("chat.renameCancel")),
                true,
                form,
                close,
                layer,
            );
        }
        MenuMode::Archive | MenuMode::Delete => {
            let archive = state.history.mode == MenuMode::Archive;
            let key = if archive {
                "chat-archive-dialog"
            } else {
                "chat-delete-confirm"
            };
            let heading = i18n::text(i18n::key(if archive {
                "chat.archiveTitle"
            } else {
                "chat.deleteQuestion"
            }));
            let body = if archive {
                i18n::format(
                    i18n::key("chat.archiveBody"),
                    &[("title", title_arg(&title))],
                )
            } else {
                title.clone()
            };
            let mut content = col()
                .key("confirm-body")
                .test_id(key)
                .gap(12.)
                .w_full()
                .child(
                    text(body)
                        .wrap_anywhere()
                        .w_full()
                        .font(type_::BODY)
                        .color(tokens.text_primary()),
                );
            if archive {
                let ack_key = "chat-archive-ack";
                content = content.child(
                    checkbox(
                        tokens,
                        kit,
                        ack_key,
                        i18n::text(i18n::key("chat.archiveAck")),
                        None,
                        state.history.ack,
                        state.history.pending_mutation,
                        |s: &mut AppState, value, _| s.history.ack = value,
                    )
                    .test_id(ack_key),
                );
            }
            if let Some(err) = error.filter(|e| {
                if archive {
                    *e == MutationError::Archive
                } else {
                    *e == MutationError::Delete
                }
            }) {
                content = content.child(
                    text(i18n::text(i18n::key(err.key())))
                        .key("confirm-error")
                        .role("alert")
                        .wrap_anywhere()
                        .font(type_::BODY)
                        .color(tokens.danger()),
                );
            }
            let confirm_id = id.clone();
            let footer = row()
                .key("actions")
                .w_full()
                .gap(8.)
                .justify_end()
                .child(footer_button(
                    tokens,
                    kit,
                    if archive {
                        "chat-archive-cancel"
                    } else {
                        "chat-delete-cancel"
                    },
                    i18n::text(i18n::key("chat.deleteCancel")),
                    ButtonVariant::Neutral,
                    state.history.pending_mutation,
                    close,
                ))
                .child(footer_button(
                    tokens,
                    kit,
                    if archive {
                        "chat-archive-confirm"
                    } else {
                        "chat-delete-confirm-button"
                    },
                    i18n::text(i18n::key(if archive {
                        "chat.archiveConfirm"
                    } else {
                        "chat.deleteConfirm"
                    })),
                    ButtonVariant::Danger,
                    state.history.pending_mutation || (archive && !state.history.ack),
                    move |s| {
                        mutation::spawn(
                            s,
                            if archive {
                                mutation::MutationAction::SetArchived {
                                    id: confirm_id.clone(),
                                    archived: true,
                                }
                            } else {
                                mutation::MutationAction::Delete {
                                    id: confirm_id.clone(),
                                }
                            },
                        );
                    },
                ));
            KitDialog::alert(key, heading)
                .open(true)
                .fit()
                .close_button(false)
                .on_close(close)
                .child(content)
                .footer(footer)
                .build(kit, layer);
        }
    }
}
