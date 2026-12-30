//! The mailbox create/edit form (`EmailAccountForm`): write-only
//! secret fields (empty on edit, omitted from the PATCH body when
//! empty), the sign-in method switch, and the folder/delete options.
//! The parent card owns the request; this form owns only the draft.
use super::*;
use crate::components::{choice::checkbox, select::single_select, text_input::text_input};
use crate::kit_adapter::kit_from_tokens;
use rune::{El, Tx, col, row};
use view::{button, button_plain, line};

fn send_job(_s: &mut AppState, job: Job) {
    #[cfg(target_arch = "wasm32")]
    browser::send(_s, job);
    #[cfg(not(target_arch = "wasm32"))]
    let _ = job;
}

fn draft_edit<'a>(draft: &'a mut email::AccountDraft, index: usize) -> &'a mut TextEdit {
    match index {
        0 => &mut draft.label,
        1 => &mut draft.address,
        2 => &mut draft.username,
        3 => &mut draft.imap_host,
        4 => &mut draft.imap_port,
        5 => &mut draft.smtp_host,
        6 => &mut draft.smtp_port,
        7 => &mut draft.password,
        8 => &mut draft.access_token,
        9 => &mut draft.refresh_token,
        10 => &mut draft.token_url,
        11 => &mut draft.client_id,
        12 => &mut draft.client_secret,
        13 => &mut draft.scope,
        14 => &mut draft.drafts_folder,
        _ => &mut draft.sent_folder,
    }
}

fn draft_value(draft: &email::AccountDraft, index: usize, secure: bool) -> TextEdit {
    let stored = match index {
        0 => draft.label.clone(),
        1 => draft.address.clone(),
        2 => draft.username.clone(),
        3 => draft.imap_host.clone(),
        4 => draft.imap_port.clone(),
        5 => draft.smtp_host.clone(),
        6 => draft.smtp_port.clone(),
        7 => draft.password.clone(),
        8 => draft.access_token.clone(),
        9 => draft.refresh_token.clone(),
        10 => draft.token_url.clone(),
        11 => draft.client_id.clone(),
        12 => draft.client_secret.clone(),
        13 => draft.scope.clone(),
        14 => draft.drafts_folder.clone(),
        _ => draft.sent_folder.clone(),
    };
    if secure {
        TextEdit::new(stored.text.clone()).secure()
    } else {
        stored
    }
}

fn account_field(
    s: &AppState,
    tokens: &Tokens,
    kit: &rune_kit::Kit,
    index: usize,
    key: &str,
    label_key: &str,
    description: Option<&str>,
    secure: bool,
) -> El {
    let card = &s.apps.email;
    let value = draft_value(&card.draft, index, secure);
    text_input(
        tokens,
        kit,
        &value,
        key.to_owned(),
        t(label_key).to_owned(),
        "",
        description,
        None,
        card.busy,
        move |s: &mut AppState| draft_edit(&mut s.apps.email.draft, index),
        move |_: &mut AppState, _: &mut Tx| {},
        None::<fn(&mut AppState, &mut Tx)>,
    )
    .key(format!("{key}-field"))
    .w_full()
}

pub(super) fn account_form(s: &AppState, tokens: &Tokens) -> El {
    let kit = kit_from_tokens(tokens);
    let card = &s.apps.email;
    let edit = card.draft.edit_id.is_some();
    let mut body = col()
        .key("email-account-form")
        .w_full()
        .gap(12.)
        .px(12.)
        .py(12.)
        .radius(tokens.radius_sm())
        .border(1., tokens.border_subtle())
        .child(
            line(
                tokens,
                t(if edit {
                    "apps.email.form.editTitle"
                } else {
                    "apps.email.form.createTitle"
                }),
            )
            .key("email-account-form-title")
            .role("heading")
            .level(3)
            .color(tokens.text_primary()),
        );
    if let Some(problem) = &card.problem {
        body = body.child(
            line(tokens, problem.render())
                .key("email-account-problem")
                .role("alert")
                .color(tokens.danger()),
        );
    }
    body = body
        .child(account_field(
            s,
            tokens,
            &kit,
            0,
            "email-label",
            "apps.email.form.label",
            None,
            false,
        ))
        .child(account_field(
            s,
            tokens,
            &kit,
            1,
            "email-address",
            "apps.email.form.address",
            None,
            false,
        ))
        .child(account_field(
            s,
            tokens,
            &kit,
            2,
            "email-username",
            "apps.email.form.username",
            None,
            false,
        ))
        .child(account_field(
            s,
            tokens,
            &kit,
            3,
            "email-imap-host",
            "apps.email.form.imapHost",
            None,
            false,
        ))
        .child(account_field(
            s,
            tokens,
            &kit,
            4,
            "email-imap-port",
            "apps.email.form.imapPort",
            None,
            false,
        ))
        .child(account_field(
            s,
            tokens,
            &kit,
            5,
            "email-smtp-host",
            "apps.email.form.smtpHost",
            None,
            false,
        ))
        .child(account_field(
            s,
            tokens,
            &kit,
            6,
            "email-smtp-port",
            "apps.email.form.smtpPort",
            None,
            false,
        ));
    body = body.child(
        row()
            .key("email-secure-row")
            .w_full()
            .flex_wrap()
            .gap(16.)
            .child(checkbox(
                tokens,
                &kit,
                "email-imap-secure",
                t("apps.email.form.imapSecure"),
                None,
                card.draft.imap_secure,
                card.busy,
                |s: &mut AppState, value, _| s.apps.email.draft.imap_secure = value,
            ))
            .child(checkbox(
                tokens,
                &kit,
                "email-smtp-secure",
                t("apps.email.form.smtpSecure"),
                None,
                card.draft.smtp_secure,
                card.busy,
                |s: &mut AppState, value, _| s.apps.email.draft.smtp_secure = value,
            )),
    );
    let auth_options = [
        (
            "password".to_owned(),
            t("apps.email.form.authPassword").to_owned(),
        ),
        (
            "oauth2".to_owned(),
            t("apps.email.form.authOauth").to_owned(),
        ),
    ];
    body = body.child(
        single_select(
            tokens,
            &kit,
            &card.draft.auth_combo,
            &auth_options,
            Some(card.draft.auth_kind.as_str()),
            "email-auth-kind",
            t("apps.email.form.authKind"),
            t("apps.email.form.authKind"),
            t("apps.email.form.authKind"),
            t("apps.email.form.authKind"),
            t("apps.email.form.authKind"),
            None,
            None,
            card.busy,
            |s: &mut AppState| &mut s.apps.email.draft.auth_combo,
            |s: &mut AppState, value, _| s.apps.email.draft.auth_kind = value.to_owned(),
        )
        .key("email-auth-kind-field"),
    );
    if card.draft.auth_kind == "oauth2" {
        body = body
            .child(account_field(
                s,
                tokens,
                &kit,
                8,
                "email-access-token",
                "apps.email.form.accessToken",
                None,
                true,
            ))
            .child(account_field(
                s,
                tokens,
                &kit,
                9,
                "email-refresh-token",
                "apps.email.form.refreshToken",
                None,
                true,
            ))
            .child(account_field(
                s,
                tokens,
                &kit,
                10,
                "email-token-url",
                "apps.email.form.tokenUrl",
                None,
                false,
            ))
            .child(account_field(
                s,
                tokens,
                &kit,
                11,
                "email-client-id",
                "apps.email.form.clientId",
                None,
                false,
            ))
            .child(account_field(
                s,
                tokens,
                &kit,
                12,
                "email-client-secret",
                "apps.email.form.clientSecret",
                None,
                true,
            ))
            .child(account_field(
                s,
                tokens,
                &kit,
                13,
                "email-scope",
                "apps.email.form.scope",
                None,
                false,
            ));
    } else {
        let keep = edit.then_some(t("apps.email.form.passwordKeep"));
        body = body.child(account_field(
            s,
            tokens,
            &kit,
            7,
            "email-password",
            "apps.email.form.password",
            keep.as_deref(),
            true,
        ));
    }
    body = body
        .child(account_field(
            s,
            tokens,
            &kit,
            14,
            "email-drafts",
            "apps.email.form.draftsFolder",
            None,
            false,
        ))
        .child(account_field(
            s,
            tokens,
            &kit,
            15,
            "email-sent",
            "apps.email.form.sentFolder",
            None,
            false,
        ))
        .child(checkbox(
            tokens,
            &kit,
            "email-allow-delete",
            t("apps.email.form.allowDelete"),
            Some(t("apps.email.form.allowDeleteHelp")),
            card.draft.allow_delete,
            card.busy,
            |s: &mut AppState, value, _| s.apps.email.draft.allow_delete = value,
        ))
        .child(line(tokens, t("apps.email.form.secretNote")))
        .child(
            row()
                .key("email-account-actions")
                .w_full()
                .gap(8.)
                .child(button(
                    tokens,
                    "email-account-save",
                    "email-account-save",
                    t(if card.busy {
                        "apps.email.form.saving"
                    } else {
                        "apps.email.form.save"
                    }),
                    card.busy,
                    |s, _| {
                        if let Some(job) = s.apps.begin_email_account_save() {
                            send_job(s, job);
                        }
                    },
                ))
                .child(button_plain(
                    tokens,
                    "email-account-cancel",
                    t("apps.email.cancel"),
                    card.busy,
                    |s, _| s.apps.cancel_email_panel(),
                )),
        );
    body
}
