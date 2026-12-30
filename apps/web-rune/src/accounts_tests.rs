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
    let _locale = crate::i18n::locale_lock();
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
