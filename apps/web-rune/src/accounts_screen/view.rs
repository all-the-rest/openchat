use rune::{Cx, El, TextStyle, col, row, text};
use rune_kit::ControlSize;

use super::*;
use crate::{
    components::{
        button::{ButtonVariant, button},
        spinner::{SpinnerSize, spinner},
    },
    i18n::{self, Arg, key},
    kit_adapter::kit_from_tokens,
    settings_screen::heading_key,
    theme::Tokens,
};

const HEADING_FONT: TextStyle = TextStyle::new(20., 600.).lh(28.);
const TEXT_SM_SEMIBOLD: TextStyle = TextStyle::new(14., 600.).lh(20.);
const BODY: TextStyle = TextStyle::new(14., 400.).lh(20.);
const SMALL: TextStyle = TextStyle::new(12., 400.).lh(17.);

fn role_label_key(role: &str) -> &'static str {
    match role {
        "super-admin" => "accounts.roleSuperAdmin",
        "admin" => "accounts.roleAdmin",
        _ => "accounts.roleUser",
    }
}

fn account_row(
    state: &AccountsState,
    account: &AccountRow,
    tokens: &Tokens,
    kit: &rune_kit::Kit,
) -> El {
    let busy_row = state.busy_id.as_deref() == Some(account.id.as_str());
    let busy_any = state.active_mutation.is_some();
    let confirming = state.confirm_id.as_deref() == Some(account.id.as_str());
    let mut email_line = row()
        .key("account-email-line")
        .wrap()
        .gap(8.)
        .items_center()
        .child(
            text(account.email.clone())
                .wrap_anywhere()
                .font(TextStyle::new(14., 500.).lh(20.))
                .color(tokens.text_primary()),
        );
    if state.viewer.is_self(account) {
        email_line = email_line.child(
            text(t("accounts.you"))
                .key(format!("account-you-{}", account.email))
                .test_id(format!("account-you-{}", account.email))
                .font(SMALL)
                .color(tokens.text_muted()),
        );
    }
    let info = col()
        .key("account-info")
        .grow(1.)
        .min_w(0.)
        .gap(2.)
        .child(email_line)
        .child(
            text(t(if account.disabled {
                "accounts.disabled"
            } else {
                "accounts.active"
            }))
            .key(format!("account-status-{}", account.email))
            .test_id(format!("account-status-{}", account.email))
            .font(SMALL)
            .color(tokens.text_muted()),
        );
    let mut actions = row().key("account-actions").wrap().gap(8.).items_center();
    if state.may_assign_role_row(account) {
        for role in ROLES {
            let active = account.role == role;
            let id = account.id.clone();
            let owned_role = role.to_owned();
            let key = format!("account-role-option-{}-{role}", account.email);
            actions = actions.child(
                button(
                    tokens,
                    kit,
                    if active {
                        ButtonVariant::Primary
                    } else {
                        ButtonVariant::Ghost
                    },
                    ControlSize::Small,
                    t(role_label_key(role)),
                    key.clone(),
                    busy_any || active,
                    false,
                    move |state: &mut AppState, tx: &mut Tx| set_role(state, tx, &id, &owned_role),
                )
                .label(format!("{}: {}", t(role_label_key(role)), account.email))
                .test_id(key),
            );
        }
    } else {
        actions = actions.child(
            text(t(role_label_key(&account.role)))
                .key(format!("account-role-{}", account.email))
                .test_id(format!("account-role-{}", account.email))
                .font(BODY)
                .color(tokens.text_secondary()),
        );
    }
    if state.may_administer_row(account) {
        let id = account.id.clone();
        let toggle_key = format!("account-toggle-{}", account.email);
        if account.disabled {
            actions = actions.child(
                button(
                    tokens,
                    kit,
                    ButtonVariant::Ghost,
                    ControlSize::Small,
                    t("accounts.enable"),
                    toggle_key.clone(),
                    busy_any,
                    busy_row,
                    move |state: &mut AppState, tx: &mut Tx| enable_account(state, tx, &id),
                )
                .test_id(toggle_key),
            );
        } else if confirming {
            let confirm_id = account.id.clone();
            let confirm_row = row()
                .key(format!("account-confirm-{}", account.email))
                .test_id(format!("account-confirm-{}", account.email))
                .wrap()
                .gap(8.)
                .items_center()
                .child(
                    text(i18n::format(
                        key("accounts.confirmDisable"),
                        &[("email", Arg::Text(&account.email))],
                    ))
                    .wrap_anywhere()
                    .font(SMALL)
                    .color(tokens.text_secondary()),
                )
                .child(
                    button(
                        tokens,
                        kit,
                        ButtonVariant::Danger,
                        ControlSize::Small,
                        t("accounts.disable"),
                        format!("account-confirm-disable-{}", account.email),
                        busy_any,
                        busy_row,
                        move |state: &mut AppState, tx: &mut Tx| {
                            confirm_disable(state, tx, &confirm_id)
                        },
                    )
                    .test_id(format!("account-confirm-disable-{}", account.email)),
                )
                .child(
                    button(
                        tokens,
                        kit,
                        ButtonVariant::Ghost,
                        ControlSize::Small,
                        t("accounts.cancel"),
                        format!("account-cancel-{}", account.email),
                        busy_any,
                        false,
                        |state: &mut AppState, tx: &mut Tx| cancel_disable(state, tx),
                    )
                    .test_id(format!("account-cancel-{}", account.email)),
                );
            actions = actions.child(confirm_row);
        } else {
            actions = actions.child(
                button(
                    tokens,
                    kit,
                    ButtonVariant::Ghost,
                    ControlSize::Small,
                    t("accounts.disable"),
                    toggle_key.clone(),
                    busy_any,
                    false,
                    move |state: &mut AppState, tx: &mut Tx| ask_disable(state, tx, &id),
                )
                .test_id(toggle_key),
            );
        }
    }
    col()
        .key(format!("account-row-{}", account.email))
        .test_id(format!("account-row-{}", account.email))
        .w_full()
        .child(
            row()
                .key("account-row-line")
                .w_full()
                .wrap()
                .gap(12.)
                .items_center()
                .py(12.)
                .child(info)
                .child(actions),
        )
        .child(
            row()
                .key("account-row-divider")
                .w_full()
                .h(1.)
                .fill(tokens.border_subtle()),
        )
}

/// Admin-only invite card below the list, mirroring React's
/// `AccountsInviteCard` chrome without its credential surface: title,
/// description, the Create/CreateAnother/Creating button, the failure
/// alert, and — while revealed — a spacer reserving the host overlay's
/// place plus the Hide button that dismisses it. The link itself and
/// its copy button are rendered by the JS bridge host, never here.
fn invite_card(state: &AccountsState, tokens: &Tokens, kit: &rune_kit::Kit) -> El {
    let creating = matches!(state.invite_phase, InvitePhase::Creating(_));
    let revealed = matches!(state.invite_phase, InvitePhase::Revealed(_));
    let label = if creating {
        t("invites.creating")
    } else if revealed {
        t("invites.createAnother")
    } else {
        t("invites.create")
    };
    let mut card = col()
        .key("accounts-invite")
        .test_id("accounts-invite")
        .w_full()
        .gap(8.)
        .child(
            text(t("invites.createTitle"))
                .key("invite-title")
                .test_id("invite-title")
                .role("heading")
                .level(3)
                .wrap_anywhere()
                .font(TEXT_SM_SEMIBOLD)
                .color(tokens.text_primary()),
        )
        .child(
            text(t("invites.createDescription"))
                .key("invite-description")
                .test_id("invite-description")
                .wrap_anywhere()
                .font(SMALL)
                .color(tokens.text_muted()),
        )
        .child(
            button(
                tokens,
                kit,
                ButtonVariant::Primary,
                ControlSize::Small,
                label,
                INVITE_CREATE,
                creating,
                creating,
                create_invite,
            )
            .test_id(INVITE_CREATE),
        );
    if matches!(state.invite_phase, InvitePhase::CreateFailed) {
        card = card.child(
            text(t("invites.createFailed"))
                .key(INVITE_ERROR)
                .test_id(INVITE_ERROR)
                .role("alert")
                .focusable(true)
                .tab_index(-1)
                .wrap_anywhere()
                .font(BODY)
                .color(tokens.danger()),
        );
    }
    if revealed {
        // The JS overlay renders the reveal outside this canvas; the
        // spacer keeps its place in the card flow so Hide stays
        // reachable directly below it.
        card = card
            .child(
                row()
                    .key("invite-spacer")
                    .test_id("invite-spacer")
                    .w_full()
                    .min_h(1.),
            )
            .child(
                button(
                    tokens,
                    kit,
                    ButtonVariant::Ghost,
                    ControlSize::Small,
                    t("invites.hide"),
                    INVITE_HIDE,
                    false,
                    false,
                    hide_invite,
                )
                .test_id(INVITE_HIDE),
            );
    }
    card
}

pub fn view(state: &AppState, cx: &mut Cx<AppState>) -> El {
    let tokens = Tokens::resolve(state.dark(cx.system_dark()));
    let kit = kit_from_tokens(tokens);
    let accounts = &state.settings.accounts;
    let heading = heading_key(SettingsSection::Accounts);
    let muted = |name: &str| {
        text(t(name))
            .wrap_anywhere()
            .font(BODY)
            .color(tokens.text_muted())
    };
    let (announcement, ink, announce_role) = if accounts.failed_id.is_some() {
        (t("accounts.actionFailed"), tokens.danger(), "alert")
    } else {
        ("", tokens.text_muted(), "status")
    };
    let mut root = col()
        .key("settings-accounts")
        .test_id("accounts-settings")
        .w_full()
        .gap(16.)
        .child(
            col()
                .key("accounts-header")
                .w_full()
                .gap(4.)
                .child(
                    text(t("accounts.title"))
                        .key(heading)
                        .test_id(heading)
                        .role("heading")
                        .level(2)
                        .focusable(true)
                        .tab_index(-1)
                        .wrap_anywhere()
                        .font(HEADING_FONT)
                        .color(tokens.text_primary()),
                )
                .child(muted("accounts.description")),
        )
        .child(
            text(announcement)
                .key(STATUS)
                .test_id(STATUS)
                .role(announce_role)
                .focusable(true)
                .tab_index(-1)
                .min_h(20.)
                .wrap_anywhere()
                .font(BODY)
                .color(ink),
        );
    root = match &accounts.list {
        List::Loading => root.child(
            row()
                .key("accounts-loading-row")
                .items_center()
                .gap(8.)
                .child(spinner(
                    &tokens,
                    &kit,
                    SpinnerSize::Small,
                    "accounts-spinner",
                    false,
                ))
                .child(
                    muted("accounts.loading")
                        .key("accounts-loading")
                        .test_id("accounts-loading")
                        .role("status"),
                ),
        ),
        List::Forbidden => root.child(
            muted("accounts.forbidden")
                .key("accounts-forbidden")
                .test_id("accounts-forbidden"),
        ),
        List::Error => root.child(
            col()
                .key("accounts-load-error")
                .test_id("accounts-load-error")
                .w_full()
                .gap(8.)
                .child(
                    muted("accounts.loadFailed")
                        .key("accounts-load-failed")
                        .role("alert")
                        .color(tokens.danger()),
                )
                .child(
                    button(
                        &tokens,
                        &kit,
                        ButtonVariant::Outline,
                        ControlSize::Small,
                        t("accounts.retry"),
                        RETRY,
                        false,
                        false,
                        retry,
                    )
                    .test_id(RETRY),
                ),
        ),
        List::Ready(rows) => {
            let mut list = col().key("accounts-list").test_id("accounts-list").w_full();
            for row in rows {
                list = list.child(account_row(accounts, row, &tokens, &kit));
            }
            root.child(list)
        }
    };
    // Non-admins (including the not-yet-probed viewer) never see the card.
    if accounts.is_admin() {
        root = root.child(invite_card(accounts, &tokens, &kit));
    }
    root
}
