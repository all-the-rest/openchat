//! The email sender-policy editor (`EmailPolicyForm`): allow/deny rule
//! lists and recipient lists as plain text (one rule per line), saved
//! through the same busy/problem state as the account editor.
use super::*;
use crate::components::{choice::checkbox, textarea::textarea};
use crate::kit_adapter::kit_from_tokens;
use rune::{El, Tx, col, row};
use view::{button, button_plain, line};

fn send_job(_s: &mut AppState, job: Job) {
    #[cfg(target_arch = "wasm32")]
    browser::send(_s, job);
    #[cfg(not(target_arch = "wasm32"))]
    let _ = job;
}

fn policy_edit<'a>(draft: &'a mut email::PolicyDraft, index: usize) -> &'a mut TextEdit {
    match index {
        0 => &mut draft.allow,
        1 => &mut draft.deny,
        _ => &mut draft.lists,
    }
}

fn policy_field(
    s: &AppState,
    tokens: &Tokens,
    kit: &rune_kit::Kit,
    index: usize,
    key: &str,
    label_key: &str,
    description: Option<&str>,
    rows: usize,
) -> El {
    let card = &s.apps.email;
    let stored = match index {
        0 => card.policy_draft.allow.clone(),
        1 => card.policy_draft.deny.clone(),
        _ => card.policy_draft.lists.clone(),
    };
    textarea(
        tokens,
        kit,
        &stored,
        t(label_key).to_owned(),
        description.map(str::to_owned),
        None,
        rows,
        key.to_owned(),
        card.busy,
        move |s: &mut AppState| policy_edit(&mut s.apps.email.policy_draft, index),
        move |_: &mut AppState, _: &mut Tx| {},
    )
}

pub(super) fn policy_form(s: &AppState, tokens: &Tokens) -> El {
    let kit = kit_from_tokens(tokens);
    let card = &s.apps.email;
    let mut body = col()
        .key("email-policy-form")
        .w_full()
        .gap(12.)
        .px(12.)
        .py(12.)
        .radius(tokens.radius_sm())
        .border(1., tokens.border_subtle())
        .child(
            line(tokens, t("apps.email.policyTitle"))
                .key("email-policy-title")
                .role("heading")
                .level(3)
                .color(tokens.text_primary()),
        )
        .child(line(tokens, t("apps.email.policyHelp")));
    if let Some(problem) = &card.problem {
        body = body.child(
            line(tokens, problem.render())
                .key("email-policy-problem")
                .role("alert")
                .color(tokens.danger()),
        );
    }
    let lists_help = t("apps.email.listsHelp");
    body = body
        .child(policy_field(
            s,
            tokens,
            &kit,
            0,
            "email-policy-allow",
            "apps.email.allow",
            None,
            3,
        ))
        .child(policy_field(
            s,
            tokens,
            &kit,
            1,
            "email-policy-deny",
            "apps.email.deny",
            None,
            3,
        ))
        .child(policy_field(
            s,
            tokens,
            &kit,
            2,
            "email-policy-lists",
            "apps.email.lists",
            Some(&lists_help),
            2,
        ))
        .child(checkbox(
            tokens,
            &kit,
            "email-policy-apply-drafts",
            t("apps.email.applyToDrafts"),
            None,
            card.policy_draft.apply_to_drafts,
            card.busy,
            |s: &mut AppState, value, _| s.apps.email.policy_draft.apply_to_drafts = value,
        ))
        .child(checkbox(
            tokens,
            &kit,
            "email-policy-allow-self",
            t("apps.email.allowSelf"),
            None,
            card.policy_draft.allow_self,
            card.busy,
            |s: &mut AppState, value, _| s.apps.email.policy_draft.allow_self = value,
        ))
        .child(
            row()
                .key("email-policy-actions")
                .w_full()
                .gap(8.)
                .child(button(
                    tokens,
                    "email-policy-save",
                    "email-policy-save",
                    t(if card.busy {
                        "apps.email.form.saving"
                    } else {
                        "apps.email.savePolicy"
                    }),
                    card.busy,
                    |s, _| {
                        if let Some(job) = s.apps.begin_email_policy_save() {
                            send_job(s, job);
                        }
                    },
                ))
                .child(button_plain(
                    tokens,
                    "email-policy-cancel",
                    t("apps.email.cancel"),
                    card.busy,
                    |s, _| s.apps.cancel_email_panel(),
                )),
        );
    body
}
