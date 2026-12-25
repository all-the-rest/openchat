//! The Accounts settings sub-view as a Rune island (#165). The account list,
//! the role/disable mutations and the permission mirror stay in React
//! (`useAccountsSettings`); the island renders them and reports intents as
//! `openchat-accounts-change`. Rune has no select widget, so the role choice is
//! a row of pressable role chips instead of React's `<select>`. The one-time
//! invite link and clipboard copy stay React-owned.

use rune::rune_json::{self, Value};
use rune::tok::type_;
use rune::{Color, Cx, El, col, el, row, text};

use crate::i18n::{self, Arg};
use crate::theme::Tokens;

/// One account row, flattened by the host.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Account {
    pub id: String,
    pub email: String,
    /// `user`, `admin` or `super-admin`.
    pub role: String,
    pub disabled: bool,
    pub is_self: bool,
    /// The viewer may disable/enable this row.
    pub can_administer: bool,
    /// The viewer may change this row's role (super-admin, not self).
    pub can_assign_role: bool,
}

/// Typed props from the React host.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct AccountsProps {
    /// `forbidden`, `loading`, `error` or `ready`.
    pub status: String,
    pub rows: Vec<Account>,
    /// The row with a running mutation, empty when none.
    pub busy_id: String,
    /// The last mutation failed.
    pub action_failed: bool,
}

fn field(value: &Value, name: &str) -> String {
    value
        .get(name)
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_owned()
}

fn flag(value: &Value, name: &str) -> bool {
    value.get(name).and_then(Value::as_bool).unwrap_or(false)
}

fn account(item: &Value) -> Option<Account> {
    let id = item.get("id").and_then(Value::as_str)?.to_owned();
    Some(Account {
        email: field(item, "email"),
        role: field(item, "role"),
        disabled: flag(item, "disabled"),
        is_self: flag(item, "self"),
        can_administer: flag(item, "canAdminister"),
        can_assign_role: flag(item, "canAssignRole"),
        id,
    })
}

/// Decodes the props; unknown fields are ignored, missing ones default.
pub fn parse_props(json: &str) -> Result<AccountsProps, String> {
    let value = rune_json::parse_owned(json).map_err(|err| format!("invalid props JSON: {err}"))?;
    if value.as_object().is_none() {
        return Err("accounts props must be a JSON object".into());
    }
    Ok(AccountsProps {
        status: match field(&value, "status").as_str() {
            "" => "loading".to_owned(),
            status => status.to_owned(),
        },
        rows: value
            .get("rows")
            .and_then(Value::as_array)
            .map(|items| items.iter().filter_map(account).collect())
            .unwrap_or_default(),
        busy_id: field(&value, "busyID"),
        action_failed: flag(&value, "actionFailed"),
    })
}

fn role_label(role: &str) -> &'static str {
    match role {
        "super-admin" => "accounts.roleSuperAdmin",
        "admin" => "accounts.roleAdmin",
        _ => "accounts.roleUser",
    }
}

/// Island state: the props, the local disable confirmation and the last intent.
pub struct AccountsState {
    pub props: AccountsProps,
    /// The row whose disable confirmation is open.
    pub confirm_id: String,
    /// `(action, account id)` of the last press, for native tests.
    pub last: Option<(String, String)>,
    #[cfg(target_arch = "wasm32")]
    host: rune::web::IslandHost,
}

impl AccountsState {
    #[cfg(target_arch = "wasm32")]
    pub(crate) fn from_host(host: rune::web::IslandHost, props: AccountsProps) -> Self {
        Self { props, confirm_id: String::new(), last: None, host }
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn from_props(props: AccountsProps) -> Self {
        Self { props, confirm_id: String::new(), last: None }
    }

    fn emit(&mut self, action: &str, account: &str, #[cfg_attr(not(target_arch = "wasm32"), allow(unused_variables))] role: &str) {
        self.last = Some((action.to_owned(), account.to_owned()));
        #[cfg(target_arch = "wasm32")]
        {
            let mut detail = vec![("action".into(), Value::String(action.to_owned()))];
            if !account.is_empty() {
                detail.push(("account".into(), Value::String(account.to_owned())));
            }
            if !role.is_empty() {
                detail.push(("role".into(), Value::String(role.to_owned())));
            }
            self.host
                .emit_value("openchat-accounts-change", &Value::Object(detail))
                .ok();
        }
    }

    pub fn set_role(&mut self, account: &str, role: &str) {
        self.emit("set-role", account, role);
    }

    pub fn enable(&mut self, account: &str) {
        self.emit("enable", account, "");
    }

    pub fn ask_disable(&mut self, account: &str) {
        self.confirm_id = account.to_owned();
    }

    pub fn confirm_disable(&mut self, account: &str) {
        self.confirm_id.clear();
        self.emit("disable", account, "");
    }

    pub fn cancel_disable(&mut self) {
        self.confirm_id.clear();
    }

    pub fn retry(&mut self) {
        self.emit("retry", "", "");
    }
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn apply_props(state: &mut AccountsState, props: AccountsProps, tx: &mut rune::Tx) {
    state.props = props;
    tx.invalidate_memos_by_prefix("");
    tx.request_urgent_frame();
}

fn chip(
    t: &Tokens,
    test_id: &str,
    label: String,
    active: bool,
    enabled: bool,
    label_color: Option<Color>,
) -> El {
    let mut control = el()
        .key(test_id)
        .test_id(test_id)
        .role("button")
        .label(label.clone())
        .px(8.0)
        .py(4.0)
        .radius(8.0)
        .fill(if active { t.accent() } else { t.bg_surface() })
        .border(1.0, if active { t.accent() } else { t.border_subtle() });
    if enabled && !active {
        control = control.focusable(true).press_on_return();
    }
    control.child(
        text(label)
            .font(type_::LABEL)
            .color(label_color.unwrap_or(if active { t.bg_app() } else { t.text_primary() })),
    )
}

fn account_row(state: &AccountsState, account: &Account, t: &Tokens) -> El {
    let busy = state.props.busy_id == account.id;
    let confirming = state.confirm_id == account.id;
    let mut line = row()
        .key(format!("account-row-{}", account.email))
        .test_id(&format!("account-row-{}", account.email))
        .w_full()
        .gap(12.0)
        .center_y()
        .flex_wrap()
        .py(12.0)
        .child(
            col()
                .key("account-info")
                .w(180.0)
                .gap(2.0)
                .child({
                    let mut email_line = row()
                        .key("account-email-line")
                        .gap(8.0)
                        .center_y()
                        .child(
                            text(account.email.clone())
                                .font(type_::LABEL)
                                .color(t.text_primary()),
                        );
                    if account.is_self {
                        email_line = email_line.child(
                            text(i18n::text(i18n::key("accounts.you")).to_owned())
                                .test_id(&format!("account-you-{}", account.email))
                                .font(type_::BODY)
                                .color(t.text_muted()),
                        );
                    }
                    email_line
                })
                .child(
                    text(i18n::text(i18n::key(if account.disabled {
                        "accounts.disabled"
                    } else {
                        "accounts.active"
                    })))
                    .key(format!("account-status-{}", account.email))
                    .test_id(&format!("account-status-{}", account.email))
                    .font(type_::BODY)
                    .color(t.text_muted()),
                ),
        );

    let mut actions = row().key("account-actions").w_full().gap(4.0).center_y().flex_wrap();
    if account.can_assign_role {
        for role in ["user", "admin", "super-admin"] {
            let id = account.id.clone();
            let role_owned = role.to_owned();
            actions = actions.child(
                chip(
                    t,
                    &format!("account-role-option-{}-{role}", account.email),
                    i18n::text(i18n::key(role_label(role))).to_owned(),
                    account.role == role,
                    !busy,
                    None,
                )
                .on_press(move |s: &mut AccountsState, _tx: &mut rune::Tx| {
                    s.set_role(&id, &role_owned)
                }),
            );
        }
    } else {
        actions = actions.child(
            text(i18n::text(i18n::key(role_label(&account.role))))
                .key(format!("account-role-{}", account.email))
                .test_id(&format!("account-role-{}", account.email))
                .font(type_::LABEL)
                .color(t.text_secondary()),
        );
    }

    if account.can_administer {
        if account.disabled {
            let id = account.id.clone();
            actions = actions.child(
                chip(
                    t,
                    &format!("account-toggle-{}", account.email),
                    i18n::text(i18n::key("accounts.enable")).to_owned(),
                    false,
                    !busy,
                    None,
                )
                .on_press(move |s: &mut AccountsState, _tx: &mut rune::Tx| s.enable(&id)),
            );
        } else if confirming {
            let id = account.id.clone();
            actions = actions
                .child(
                    text(i18n::format(
                        i18n::key("accounts.confirmDisable"),
                        &[("email", Arg::Text(&account.email))],
                    ))
                        .font(type_::BODY)
                        .color(t.text_secondary()),
                )
                .child(
                    chip(
                        t,
                        &format!("account-confirm-disable-{}", account.email),
                        i18n::text(i18n::key("accounts.disable")).to_owned(),
                        false,
                        !busy,
                        Some(t.text_inverse()),
                    )
                    .fill(t.danger())
                    .on_press(move |s: &mut AccountsState, _tx: &mut rune::Tx| {
                        s.confirm_disable(&id)
                    }),
                )
                .child(
                    chip(
                        t,
                        &format!("account-cancel-{}", account.email),
                        i18n::text(i18n::key("accounts.cancel")).to_owned(),
                        false,
                        true,
                        None,
                    )
                    .on_press(|s: &mut AccountsState, _tx: &mut rune::Tx| s.cancel_disable()),
                );
        } else {
            let id = account.id.clone();
            actions = actions.child(
                chip(
                    t,
                    &format!("account-toggle-{}", account.email),
                    i18n::text(i18n::key("accounts.disable")).to_owned(),
                    false,
                    !busy,
                    None,
                )
                .on_press(move |s: &mut AccountsState, _tx: &mut rune::Tx| s.ask_disable(&id)),
            );
        }
    }

    line = line.child(actions);
    line
}

pub fn view(state: &AccountsState, cx: &mut Cx<AccountsState>) -> El {
    let t = Tokens::resolve(cx.system_dark());
    let p = &state.props;
    let [top, right, bottom, left] = cx.safe_area();
    let mut root = col()
        .w_full()
        .h_full()
        .gap(8.0)
        .pt(16.0 + top)
        .pr(16.0 + right)
        .pb(16.0 + bottom)
        .pl(16.0 + left)
        .fill(t.bg_app())
        .test_id("accounts-settings")
        .child(
            text(i18n::text(i18n::key("accounts.title")))
                .key("accounts-title")
                .role("heading")
                .font(type_::TITLE)
                .color(t.text_secondary()),
        )
        .child(
            text(i18n::text(i18n::key("accounts.description")))
                .font(type_::BODY)
                .color(t.text_secondary()),
        );

    match p.status.as_str() {
        "forbidden" => {
            root = root.child(
                text(i18n::text(i18n::key("accounts.forbidden")))
                    .key("accounts-forbidden")
                    .test_id("accounts-forbidden")
                    .font(type_::BODY)
                    .color(t.text_secondary()),
            );
        }
        "error" => {
            root = root
                .child(
                    text(i18n::text(i18n::key("accounts.loadFailed")))
                        .key("accounts-load-error")
                        .test_id("accounts-load-error")
                        .font(type_::BODY)
                        .color(t.danger()),
                )
                .child(
                    chip(
                        &t,
                        "accounts-retry",
                        i18n::text(i18n::key("accounts.retry")).to_owned(),
                        false,
                        true,
                        None,
                    )
                    .on_press(|s: &mut AccountsState, _tx: &mut rune::Tx| s.retry()),
                );
        }
        "loading" => {
            root = root.child(
                text(i18n::text(i18n::key("accounts.loading")))
                    .key("accounts-loading")
                    .test_id("accounts-loading")
                    .font(type_::BODY)
                    .color(t.text_secondary()),
            );
        }
        _ => {
            root = root.child(
                col()
                    .key("accounts-list")
                    .test_id("accounts-list")
                    .w_full()
                    .gap(0.0)
                    .children(p.rows.iter().map(|account| account_row(state, account, &t))),
            );
        }
    }

    if p.action_failed {
        root = root.child(
            text(i18n::text(i18n::key("accounts.actionFailed")))
                .key("accounts-action-error")
                .test_id("accounts-action-error")
                .role("alert")
                .font(type_::BODY)
                .color(t.danger()),
        );
    }

    root
}

/// Native runner for local iteration on the Accounts view.
#[cfg(not(target_arch = "wasm32"))]
fn demo_state() -> AccountsState {
    AccountsState::from_props(AccountsProps {
        status: "ready".into(),
        rows: vec![
            Account {
                id: "1".into(),
                email: "admin@example.com".into(),
                role: "super-admin".into(),
                is_self: true,
                ..Account::default()
            },
            Account {
                id: "2".into(),
                email: "user@example.com".into(),
                role: "user".into(),
                can_administer: true,
                can_assign_role: true,
                ..Account::default()
            },
        ],
        ..AccountsProps::default()
    })
}

#[cfg(not(target_arch = "wasm32"))]
pub fn run_accounts() {
    rune::run(rune::AppSpec::new(
        "OpenChat Accounts",
        (390.0, 760.0),
        demo_state,
        view,
    ));
}

#[cfg(test)]
mod tests {
    use super::*;
    use rune::{Env, Runtime};

    const SIZE: (f32, f32) = (390.0, 760.0);
    const DT: f64 = 1.0 / 60.0;

    fn ready_state() -> AccountsState {
        AccountsState::from_props(AccountsProps {
            status: "ready".into(),
            rows: vec![
                Account {
                    id: "1".into(),
                    email: "me@example.com".into(),
                    role: "super-admin".into(),
                    is_self: true,
                    ..Account::default()
                },
                Account {
                    id: "2".into(),
                    email: "user@example.com".into(),
                    role: "user".into(),
                    can_administer: true,
                    can_assign_role: true,
                    ..Account::default()
                },
            ],
            ..AccountsProps::default()
        })
    }

    fn app() -> rune::App<AccountsState> {
        rune::App::new(rune::AppSpec::new("OpenChat", SIZE, ready_state, view))
    }

    fn by_key<'a>(node: &'a Value, key: &str) -> Option<&'a Value> {
        if node.get("key").and_then(Value::as_str) == Some(key) {
            return Some(node);
        }
        node.get("children")?
            .as_array()?
            .iter()
            .find_map(|child| by_key(child, key))
    }

    #[test]
    fn props_parse_with_defaults() {
        let parsed = parse_props(
            r#"{"status":"ready","rows":[{"id":"1","email":"a@b.c","role":"admin","disabled":true,"self":true,"canAdminister":true,"canAssignRole":false}],"busyID":"1","actionFailed":true}"#,
        )
        .unwrap();
        assert_eq!(parsed.status, "ready");
        assert_eq!(parsed.rows.len(), 1);
        assert!(parsed.rows[0].disabled);
        assert!(parsed.rows[0].is_self);
        assert!(parsed.rows[0].can_administer);
        assert!(parsed.action_failed);
        assert_eq!(parse_props("{}").unwrap().status, "loading");
        assert!(parse_props("[]").is_err());
    }

    #[test]
    fn view_renders_the_account_contract() {
        let mut rt: Runtime<AccountsState> = app().headless_runtime(SIZE, Env::new(true, 1.0));
        rt.frame(0.0);
        let tree = rt.accessibility_json();
        for key in [
            "account-row-me@example.com",
            "account-row-user@example.com",
            "account-status-user@example.com",
            "account-toggle-user@example.com",
            "account-role-option-user@example.com-admin",
        ] {
            assert!(by_key(&tree, key).is_some(), "{key} is in the tree");
        }
    }

    #[test]
    fn disable_needs_confirmation() {
        let mut rt: Runtime<AccountsState> = app().headless_runtime(SIZE, Env::new(true, 1.0));
        rt.frame(0.0);
        rt.click("account-toggle-user@example.com");
        rt.frame(DT);
        assert_eq!(rt.state.confirm_id, "2");
        assert_eq!(rt.state.last, None, "asking does not emit yet");
        rt.click("account-confirm-disable-user@example.com");
        rt.frame(DT);
        assert_eq!(rt.state.last, Some(("disable".into(), "2".into())));
        assert_eq!(rt.state.confirm_id, "");
    }

    #[test]
    fn confirm_disable_chip_label_uses_inverse_text_on_danger() {
        let mut rt: Runtime<AccountsState> = app().headless_runtime(SIZE, Env::new(true, 1.0));
        rt.frame(0.0);
        rt.click("account-toggle-user@example.com");
        rt.frame(DT);

        let tokens = Tokens::resolve(true);
        let label = rt
            .elements()
            .into_iter()
            .find(|el| el.text.as_deref() == Some("Disable"))
            .expect("the confirm-disable chip label is rendered");
        assert_eq!(label.text_color, Some(tokens.text_inverse()));
        assert!(tokens.contrast(tokens.text_inverse(), tokens.danger()) >= 4.5);
    }

    #[test]
    fn retry_reports_the_intent() {
        let mut rt: Runtime<AccountsState> = rune::App::new(rune::AppSpec::new(
            "OpenChat",
            SIZE,
            || {
                AccountsState::from_props(AccountsProps {
                    status: "error".into(),
                    ..AccountsProps::default()
                })
            },
            view,
        ))
        .headless_runtime(SIZE, Env::new(true, 1.0));
        rt.frame(0.0);
        rt.click("accounts-retry");
        rt.frame(DT);
        assert_eq!(rt.state.last, Some(("retry".into(), String::new())));
    }

    #[test]
    fn presses_report_the_intent() {
        let mut rt: Runtime<AccountsState> = app().headless_runtime(SIZE, Env::new(true, 1.0));
        rt.frame(0.0);
        rt.click("account-role-option-user@example.com-admin");
        rt.frame(DT);
        assert_eq!(rt.state.last, Some(("set-role".into(), "2".into())));
    }
}
