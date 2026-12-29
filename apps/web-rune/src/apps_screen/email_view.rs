//! The email card (`EmailCard`, `EmailAccountForm`,
//! `EmailPolicyForm`): mailbox summaries with identity-bound inline
//! delete confirmation and per-account connection tests, plus the
//! inline account editor (write-only secrets) and sender-policy editor.
//! Nothing renders while loading or when the deployment has no email
//! surface (404); other load failures keep an honest error with Retry.
use super::*;
use email::{EmailLoad, EmailPanel};
use rune::{El, LiveRegion, col, row};
use view::{button, button_plain, line};

fn send_job(_s: &mut AppState, job: Job) {
    #[cfg(target_arch = "wasm32")]
    browser::send(_s, job);
    #[cfg(not(target_arch = "wasm32"))]
    let _ = job;
}

pub(super) fn email_card(s: &AppState, tokens: &Tokens) -> Option<El> {
    let card = &s.apps.email;
    match card.load {
        EmailLoad::Loading | EmailLoad::Gone => None,
        EmailLoad::Error => Some(error_card(tokens)),
        EmailLoad::Ready => {
            let settings = card.settings.as_ref()?;
            Some(ready_card(s, tokens, settings))
        }
    }
}

fn error_card(tokens: &Tokens) -> El {
    col()
        .key("apps-email-error")
        .w_full()
        .gap(8.)
        .px(16.)
        .py(16.)
        .radius(tokens.radius_sm())
        .border(1., tokens.border_subtle())
        .child(
            line(tokens, t("apps.email.title"))
                .key("apps-email-error-title")
                .role("heading")
                .level(2)
                .font(crate::islands::email_card_copy::TITLE_FONT)
                .color(tokens.text_primary()),
        )
        .child(
            line(tokens, t("apps.email.loadFailed"))
                .key("apps-email-load-failed")
                .role("alert")
                .color(tokens.danger()),
        )
        .child(row().key("apps-email-error-actions").child(button_plain(
            tokens,
            "apps-email-retry",
            t("apps.email.retry"),
            false,
            |s, _| {
                let job = s.apps.begin_email_load(true);
                send_job(s, job);
            },
        )))
}

fn ready_card(s: &AppState, tokens: &Tokens, settings: &EmailSettings) -> El {
    let card = &s.apps.email;
    let title = t("apps.email.title");
    let description = t("apps.email.description");
    let status = t(if settings.active {
        "apps.email.shared"
    } else {
        "apps.email.inactive"
    });
    let seat = crate::islands::email_card_copy::host_seat(title, description, status);
    let mut body = col()
        .key("apps-email-card")
        .test_id("apps-email-card")
        .role("region")
        .labelled_by("apps-email-heading")
        .w_full()
        .gap(12.)
        .px(16.)
        .py(16.)
        .radius(tokens.radius_sm())
        .border(1., tokens.border_subtle())
        .fill(tokens.bg_surface())
        .child(
            col()
                .key("apps-email-head")
                .w_full()
                .gap(12.)
                .min_h(seat.unwrap_or_default() as f32)
                .child(
                    col()
                        .key("apps-email-head-copy")
                        .w_full()
                        .gap(4.)
                        .child(
                            line(tokens, title)
                                .key("apps-email-heading")
                                .role("heading")
                                .level(2)
                                .focusable(true)
                                .tab_index(-1)
                                .font(crate::islands::email_card_copy::TITLE_FONT)
                                .color(tokens.text_primary()),
                        )
                        .child(
                            line(tokens, description)
                                .font(crate::islands::email_card_copy::DESCRIPTION_FONT),
                        ),
                )
                .child(
                    row()
                        .key("apps-email-status-note")
                        .w_full()
                        .px(8.)
                        .py(8.)
                        .radius(tokens.radius_sm())
                        .fill(tokens.bg_hover())
                        .child(
                            line(tokens, status)
                                .role("note")
                                .font(crate::islands::email_card_copy::STATUS_FONT),
                        ),
                ),
        );
    if settings.accounts.is_empty() {
        body = body.child(line(tokens, t("apps.email.noAccounts")));
    } else {
        let mut list = col().key("apps-email-accounts").w_full().gap(8.);
        for account in &settings.accounts {
            list = list.child(account_row(s, tokens, account));
        }
        body = body.child(list);
    }
    match card.panel {
        EmailPanel::Account => {
            body = body.child(email_account_view::account_form(s, tokens));
        }
        EmailPanel::Policy => {
            body = body.child(email_policy_view::policy_form(s, tokens));
        }
        EmailPanel::None => {}
    }
    if card.panel == EmailPanel::None {
        body = body.child(
            row()
                .key("apps-email-open-actions")
                .w_full()
                .flex_wrap()
                .gap(8.)
                .child(button(
                    tokens,
                    "apps-email-add",
                    "apps-email-add",
                    t("apps.email.addAccount"),
                    false,
                    |s, _| s.apps.open_email_create(),
                ))
                .child(button(
                    tokens,
                    "apps-email-policy",
                    "apps-email-policy",
                    t("apps.email.policy"),
                    false,
                    |s, _| s.apps.open_email_policy(),
                )),
        );
        if let Some(problem) = &card.problem {
            body = body.child(
                line(tokens, problem.render())
                    .key("apps-email-problem")
                    .role("alert")
                    .color(tokens.danger()),
            );
        }
    }
    let notice = card
        .notice
        .as_ref()
        .map_or_else(String::new, Notice::render);
    body.child(
        line(tokens, notice)
            .key("apps-email-notice")
            .role("status")
            .live_region(LiveRegion::Polite)
            .min_h(16.),
    )
}

fn account_row(s: &AppState, tokens: &Tokens, account: &MailAccount) -> El {
    let card = &s.apps.email;
    let busy = card.busy;
    let testing = card.testing.contains(&account.id);
    let confirming = card.confirming.as_deref() == Some(account.id.as_str());
    let mut head = row()
        .key(format!("apps-email-account-head-{}", account.id))
        .w_full()
        .flex_wrap()
        .gap(8.)
        .center_y()
        .child(line(tokens, account.label.clone()).color(tokens.text_primary()))
        .child(line(tokens, account.address.clone()));
    if !account.has_secret {
        head = head.child(
            line(tokens, t("apps.email.missingSecret"))
                .key(format!("apps-email-missing-secret-{}", account.id))
                .px(8.)
                .radius(tokens.radius_sm())
                .border(1., tokens.border_subtle()),
        );
    }
    let mut actions = row()
        .key(format!("apps-email-account-actions-{}", account.id))
        .w_full()
        .flex_wrap()
        .gap(8.);
    let owned = account.clone();
    actions = actions.child(button_plain(
        tokens,
        &format!("email-edit-{}", account.id),
        t("apps.email.editAccount"),
        false,
        move |s, _| s.apps.open_email_edit(&owned),
    ));
    let test_id = account.id.clone();
    actions = actions.child(button_plain(
        tokens,
        &format!("email-test-{}", account.id),
        t(if testing {
            "apps.email.testing"
        } else {
            "apps.email.test"
        }),
        testing,
        move |s, _| {
            if let Some(job) = s.apps.begin_email_test(&test_id) {
                send_job(s, job);
            }
        },
    ));
    if confirming {
        let confirm_id = account.id.clone();
        let cancel_id = account.id.clone();
        actions = actions
            .child(button_plain(
                tokens,
                &format!("email-delete-confirm-{}", account.id),
                t("apps.email.confirm"),
                busy,
                move |s, _| {
                    if let Some(job) = s.apps.begin_email_delete(&confirm_id) {
                        send_job(s, job);
                    }
                },
            ))
            .child(button_plain(
                tokens,
                &format!("email-delete-cancel-{}", account.id),
                t("apps.email.cancel"),
                false,
                move |s, _| {
                    let _ = &cancel_id;
                    s.apps.cancel_email_delete();
                },
            ));
    } else {
        let delete_id = account.id.clone();
        actions = actions.child(button_plain(
            tokens,
            &format!("email-delete-{}", account.id),
            t("apps.email.deleteAccount"),
            false,
            move |s, _| s.apps.ask_email_delete(&delete_id),
        ));
    }
    let mut body = col()
        .key(format!("apps-email-account-row-{}", account.id))
        .test_id(format!("apps-email-account-{}", account.id))
        .w_full()
        .gap(8.)
        .px(12.)
        .py(12.)
        .radius(tokens.radius_sm())
        .border(1., tokens.border_subtle())
        .child(head)
        .child(actions);
    if confirming {
        body = body.child(line(tokens, t("apps.email.confirmDeleteBody")));
    }
    if let Some(result) = card.tested.get(&account.id) {
        let text = if result.ok {
            t("apps.email.testOk").to_owned()
        } else {
            fmt(
                "apps.email.testFailed",
                &[("code", Arg::Text(&result.code))],
            )
        };
        body = body.child(
            line(tokens, text)
                .key(format!("apps-email-test-result-{}", account.id))
                .role("status"),
        );
    }
    body
}
