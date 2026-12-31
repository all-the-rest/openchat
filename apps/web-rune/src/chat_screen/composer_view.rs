//! Pinned composer and next-turn controls.
use super::*;
use crate::{
    components::button::{ButtonVariant, button},
    i18n,
    theme::Tokens,
};
use rune::{El, TextStyle, col, row, text};
use rune_kit::{ControlSize, Kit, TextArea};

fn t(key: &str) -> &'static str {
    i18n::text(i18n::key(key))
}

pub(crate) fn dock(state: &AppState, tokens: &Tokens, kit: &Kit) -> El {
    if state.route == crate::app_router::Route::Home && state.first_run.owner_failed {
        return col()
            .w_full()
            .gap(6.)
            .child(
                text(t("auth.bootFailed"))
                    .role("alert")
                    .wrap_anywhere()
                    .color(tokens.danger()),
            )
            .child(
                button(
                    tokens,
                    kit,
                    ButtonVariant::Primary,
                    ControlSize::Small,
                    t("auth.retry"),
                    "landing-owner-retry",
                    false,
                    false,
                    |s: &mut AppState| crate::first_run_screen::retry_owner(s),
                )
                .test_id("landing-owner-retry"),
            );
    }
    if state.first_run.visible() {
        return crate::first_run_screen::view(state, tokens, kit);
    }
    let chat = &state.chat;
    let draft = &chat.composer;
    let landing = state.route == crate::app_router::Route::Home;
    let disabled = if landing {
        !chat.landing_ready()
    } else {
        // A tunnel outage also fails the permissions probe. Keep the draft
        // editable, but never bypass send gating or a known approval.
        draft.disabled() && !(draft.unreachable && !draft.offline && draft.permissions.is_empty())
    };
    let running = chat.is_running();
    let generation = chat.generation;
    // Kit handles Shift+Return and active IME preedit before on_submit.
    let field = TextArea::new(if landing {
        chat.landing_edit()
    } else {
        &draft.edit
    })
    .label(t("composer.label"))
    .placeholder(t("composer.placeholder"))
    .width(None)
    .rows(1)
    .auto_grow(1, 8)
    .state(if disabled {
        rune_kit::State::Disabled
    } else {
        rune_kit::State::Rest
    })
    .return_inserts_newline(!landing && draft.unreachable)
    .on_edit(move |s: &mut AppState| {
        if landing {
            s.chat.landing_edit_mut()
        } else {
            &mut s.chat.composer.edit
        }
    })
    .on_change(move |s: &mut AppState, _| {
        if landing {
            s.chat.persist_landing();
            return;
        }
        s.chat.flush_dictation();
        s.chat.composer.initial = None;
        s.chat.composer.blocked = false;
        s.chat.park_draft();
    })
    .on_blur(move |s: &mut AppState, _| if !landing { s.chat.flush_dictation(); })
    .on_submit(move |s: &mut AppState, _| {
        if landing {
            crate::history::mutation::send_landing(s);
        } else if s.chat.generation == generation
            && let Some(f) = s.chat.submit_draft(true)
        {
            spawn_send(s, f);
        }
    })
    .build(kit)
    .key("composer")
    .test_id("composer")
    .w_full()
    .min_h(44.);
    if landing {
        let field = field.on_mount(|s: &mut AppState, tx: &mut Tx| {
            if std::mem::take(&mut s.first_run.focus_landing)
                && s.route == crate::app_router::Route::Home
            {
                tx.focus_when_shown("composer", false);
            }
        });
        let mut body = col().w_full().gap(6.).child(field);
        if state.first_run.host_unreachable {
            body = body.child(host_notice(tokens));
        }
        if state.share.pending(state) {
            body = body.child(crate::share_target::view(state, tokens));
        }
        return body.child(
            button(
                tokens,
                kit,
                ButtonVariant::Primary,
                ControlSize::Small,
                t("composer.send"),
                "send",
                !crate::share_target::can_send(state) || state.history.pending_mutation,
                state.history.pending_mutation,
                |s: &mut AppState| crate::history::mutation::send_landing(s),
            )
            .test_id("send"),
        );
    }
    let mut actions = row()
        .key("composer-actions")
        .test_id("composer-actions")
        .gap(4.)
        .w_full()
        .scroll_x()
        .scroll_x_wheel(true)
        .child(
            button(
                tokens,
                kit,
                ButtonVariant::Ghost,
                ControlSize::Small,
                t("composer.attach"),
                "attach-button",
                draft.disabled(),
                false,
                move |s: &mut AppState, tx: &mut Tx| {
                    if s.chat.generation != generation || s.chat.composer.disabled() {
                        return;
                    }
                    let files = &mut s.chat.composer.uploads;
                    files.open = !files.open;
                    if files.open {
                        tx.focus("composer-add-files", false);
                    }
                },
            )
            .test_id("attach-button")
            .expanded(draft.uploads.open),
        );
    if let Some(mic) = dictation::mic(state, tokens) {
        actions = actions.child(mic);
    }
    if !running || draft.has_text() {
        actions = actions.child(
            button(
                tokens,
                kit,
                if running {
                    ButtonVariant::Ghost
                } else {
                    ButtonVariant::Primary
                },
                ControlSize::Small,
                t("composer.send"),
                "send",
                !draft.has_text() || draft.gated(),
                draft.sending(),
                move |s: &mut AppState, tx: &mut Tx| {
                    if s.chat.generation == generation
                        && let Some(f) = s.chat.submit_draft(false)
                    {
                        s.chat.composer.restore_focus = tx.focused() == Some("send");
                        spawn_send(s, f);
                    }
                },
            )
            .test_id("send"),
        );
    }
    if running {
        actions = actions.child(
            button(
                tokens,
                kit,
                ButtonVariant::Primary,
                ControlSize::Small,
                t("composer.stop"),
                "stop",
                false,
                false,
                move |s: &mut AppState, _: &mut Tx| {
                    if s.chat.generation == generation && s.chat.is_running() {
                        spawn_stop(s);
                    }
                },
            )
            .test_id("stop"),
        );
    }
    let mut root = col()
        .key("composer-dropzone")
        .test_id("composer-dropzone")
        .w_full()
        .gap(6.)
        .on_mount(move |s: &mut AppState, tx: &mut Tx| {
            if s.chat.generation == generation {
                s.chat.focus_fill(tx);
            }
        });
    // Cancelling IME preedit need not produce a text change. Settle once
    // on the first frame without preedit, even if the draft did not change.
    if chat.insertion_ready() {
        root = root.child(row().key("dictation-insert").a11y_hidden().on_mount(
            move |s: &mut AppState, _: &mut Tx| {
                if s.chat.generation == generation {
                    s.chat.flush_dictation();
                }
            },
        ));
    }
    if let Some(pill) = dictation::pill(state, tokens) {
        root = root.child(pill);
    }
    // The dock is bottom-aligned. Grow async dictation feedback upward
    // so the field and attach target stay put while a press is in flight.
    if let Some(feedback) = dictation::feedback(state, tokens) {
        root = root.child(feedback);
    }
    if let Some(options) = options::render(chat, tokens, kit) {
        root = root.child(options);
    }
    if route_matches_session(state, &chat.session_id) {
        root = root.child(session_choices::render(chat, tokens, kit));
    }
    root = root.child(field);
    if draft.uploads.open {
        root = root.child(
            col()
                .key("composer-add-menu")
                .test_id("composer-add-menu")
                .role("group")
                .label(t("composer.addMenuTitle"))
                .child(
                    button(
                        tokens,
                        kit,
                        ButtonVariant::Outline,
                        ControlSize::Small,
                        t("composer.addFiles"),
                        "composer-add-files",
                        draft.disabled(),
                        false,
                        move |s: &mut AppState, tx: &mut Tx| {
                            if s.chat.generation == generation && !s.chat.composer.disabled() {
                                s.chat.composer.uploads.open = false;
                                tx.focus("attach-button", false);
                                attachments::pick(s);
                            }
                        },
                    )
                    .test_id("composer-add-files"),
                ),
        );
    }
    root = root.child(actions);
    if let Some(chips) = draft.uploads.render(generation, tokens) {
        root = root.child(chips);
    }
    if draft.offline {
        root = root.child(
            text(t("offline.composerHint"))
                .key("offline-composer-hint")
                .role("status")
                .w_full()
                .wrap_anywhere()
                .color(tokens.danger()),
        );
    } else if !draft.unreachable && draft.permission_load == composer::PermissionLoad::Failed {
        root = root.child(
            button(
                tokens,
                kit,
                ButtonVariant::Outline,
                ControlSize::Small,
                t("chat.retry"),
                "composer-permissions-retry",
                false,
                false,
                |s: &mut AppState, _: &mut Tx| composer_host::refresh(s),
            )
            .test_id("composer-permissions-retry"),
        );
    } else if draft.unreachable {
        root = root
            .child(host_notice(tokens))
            .child(button(
                tokens,
                kit,
                ButtonVariant::Outline,
                ControlSize::Small,
                t("host.retry"),
                "host-retry",
                false,
                false,
                |s: &mut AppState, _: &mut Tx| composer_host::refresh(s),
            ));
    }
    if draft.blocked {
        root = root.child(
            text(i18n::format(
                i18n::key("composer.commandUnavailable"),
                &[("command", i18n::Arg::Text("/goal"))],
            ))
            .key("composer-command-hint")
            .test_id("composer-command-hint")
            .role("alert")
            .wrap_anywhere()
            .w_full()
            .color(tokens.danger()),
        );
    }
    root.child(
        text(t("composer.hint"))
            .key("composer-hint")
            .wrap_anywhere()
            .w_full()
            .font(TextStyle::new(12., 400.).lh(17.))
            .color(tokens.text_muted()),
    )
}

fn host_notice(tokens: &Tokens) -> El {
    text(t("host.unreachable"))
        .key("host-unreachable")
        .test_id("host-unreachable")
        .role("status")
        .w_full()
        .wrap_anywhere()
        .color(tokens.danger())
}
