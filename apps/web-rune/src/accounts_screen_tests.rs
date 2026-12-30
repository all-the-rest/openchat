use super::*;
use rune::rune_json::Value;

const SUPER_VIEWER: &str = r#"{"user":"me@example.com","role":"super-admin"}"#;
const ADMIN_VIEWER: &str = r#"{"user":"me@example.com","role":"admin"}"#;
const USER_VIEWER: &str = r#"{"user":"me@example.com","role":"user"}"#;
const LIST: &str = r#"{"accounts":[
{"id":"u1","email":"me@example.com","role":"super-admin","disabledAt":null,"createdAt":"2026-01-01T00:00:00Z"},
{"id":"u2","email":"user@example.com","role":"user","disabledAt":null,"createdAt":"2026-01-01T00:00:00Z"},
{"id":"u3","email":"off@example.com","role":"admin","disabledAt":"2026-02-01T00:00:00Z","createdAt":"2026-01-01T00:00:00Z"}]}"#;
const LIST_USER_DISABLED: &str = r#"{"accounts":[
{"id":"u1","email":"me@example.com","role":"super-admin","disabledAt":null},
{"id":"u2","email":"user@example.com","role":"user","disabledAt":"2026-03-01T00:00:00Z"},
{"id":"u3","email":"off@example.com","role":"admin","disabledAt":"2026-02-01T00:00:00Z"}]}"#;

fn row(id: &str, email: &str, role: &str, disabled: bool) -> AccountRow {
    AccountRow {
        id: id.into(),
        email: email.into(),
        role: role.into(),
        disabled,
    }
}
fn ready_rows() -> Vec<AccountRow> {
    vec![
        row("u1", "me@example.com", "super-admin", false),
        row("u2", "user@example.com", "user", false),
        row("u3", "off@example.com", "admin", true),
    ]
}
fn ready_state(role: &str) -> AccountsState {
    AccountsState {
        viewer: Viewer {
            email: Some("me@example.com".into()),
            role: Some(role.into()),
        },
        list: List::Ready(ready_rows()),
        ..Default::default()
    }
}
fn runtime() -> rune::Runtime<AppState> {
    rune::Runtime::new(
        AppState::from_url("/settings/accounts"),
        view,
        (600., 1600.),
        rune::Env::new(false, 1.),
    )
}
fn settle_load(rt: &mut rune::Runtime<AppState>, viewer: &str, list: &str) {
    rt.update(|state, tx| {
        let a = &mut state.settings.accounts;
        let request = a.start_load().expect("loading flight arms");
        assert!(a.finish_load(
            request,
            viewer_from(200, viewer),
            accounts_from(200, list),
            tx
        ));
    });
    rt.frame(1. / 60.);
}
fn find<'a>(v: &'a Value, field: &str, value: &str) -> Option<&'a Value> {
    if v.get(field).and_then(Value::as_str) == Some(value) {
        return Some(v);
    }
    v.get("children")?
        .as_array()?
        .iter()
        .find_map(|c| find(c, field, value))
}
fn node<'a>(v: &'a Value, key: &str) -> &'a Value {
    find(v, "key", key).unwrap_or_else(|| panic!("missing {key}"))
}
fn focused_key(rt: &rune::Runtime<AppState>) -> Option<String> {
    rt.elements()
        .iter()
        .find(|e| e.focused)
        .and_then(|e| e.key.clone())
}
fn click(rt: &mut rune::Runtime<AppState>, key: &str) {
    let _ = rt.accessibility_action(key, rune::a11y::Action::Click, None);
    rt.frame(1. / 60.);
}

#[test]
fn parsers_fail_closed_and_accept_both_envelopes() {
    let bare = r#"[{"id":"u1","email":"a@example.com","role":"admin","disabledAt":"2026-01-01"}]"#;
    let enveloped = format!(r#"{{"accounts":{bare}}}"#);
    assert_eq!(accounts_from(200, bare), accounts_from(201, &enveloped));
    assert!(accounts_from(200, bare).unwrap()[0].disabled);
    for (status, body) in [
        (500, bare),
        (200, ""),
        (200, "garbage"),
        (200, "null"),
        (200, "{}"),
        (200, r#"{"accounts":{}}"#),
        (200, r#"[{"email":"a@example.com","role":"admin"}]"#),
        (200, r#"[{"id":"","email":"a@example.com","role":"admin"}]"#),
        (200, r#"[{"id":"u1","email":"","role":"admin"}]"#),
        (200, r#"[{"id":"u1","email":"a@example.com"}]"#),
        (
            200,
            r#"[{"id":"u1","email":"a@example.com","role":"root"}]"#,
        ),
        (200, r#"[{"id":3,"email":"a@example.com","role":"admin"}]"#),
        (
            200,
            r#"[{"id":"u1","email":"a@example.com","role":"admin","disabledAt":true}]"#,
        ),
        (
            200,
            r#"[{"id":"u1","email":"a@example.com","role":"admin"},{"id":"u1","email":"b@example.com","role":"user"}]"#,
        ),
    ] {
        assert!(accounts_from(status, body).is_none(), "{status} {body}");
    }
    let enabled = accounts_from(
        200,
        r#"[{"id":"u1","email":"a@example.com","role":"user","disabledAt":""}]"#,
    )
    .unwrap();
    assert!(!enabled[0].disabled);
    assert_eq!(
        viewer_from(200, r#"{"user":"a@example.com","role":"admin"}"#),
        Some(Viewer {
            email: Some("a@example.com".into()),
            role: Some("admin".into())
        })
    );
    // Basic mode: an email with no role is a non-admin viewer, not a failure.
    assert_eq!(
        viewer_from(200, r#"{"user":"root"}"#),
        Some(Viewer {
            email: Some("root".into()),
            role: None
        })
    );
    assert_eq!(viewer_from(200, "{}"), Some(Viewer::default()));
    assert_eq!(viewer_from(503, SUPER_VIEWER), None);
    assert_eq!(viewer_from(200, r#"{"role":3}"#), None);
    assert_eq!(viewer_from(200, "garbage"), None);
}

#[test]
fn permission_mirror_matches_react() {
    let viewer = |role: &str| Viewer {
        email: Some("me@example.com".into()),
        role: Some(role.into()),
    };
    let (me, user, admin, other_super) = (
        row("u1", "me@example.com", "super-admin", false),
        row("u2", "user@example.com", "user", false),
        row("u3", "off@example.com", "admin", true),
        row("u4", "boss@example.com", "super-admin", false),
    );
    for target in [&me, &user, &admin, &other_super] {
        assert!(!may_administer(&viewer("user"), target));
        assert!(!may_assign_role(&viewer("user"), target));
        assert!(!may_assign_role(&viewer("admin"), target));
    }
    // Plain admin: regular users only, never self.
    assert!(may_administer(&viewer("admin"), &user));
    assert!(!may_administer(&viewer("admin"), &admin));
    assert!(!may_administer(&viewer("admin"), &other_super));
    assert!(!may_administer(&viewer("admin"), &me));
    // Super-admin: everyone else, for both actions — except self.
    for target in [&user, &admin, &other_super] {
        assert!(may_administer(&viewer("super-admin"), target));
        assert!(may_assign_role(&viewer("super-admin"), target));
    }
    assert!(!may_administer(&viewer("super-admin"), &me));
    assert!(!may_assign_role(&viewer("super-admin"), &me));
    // React compares against a possibly-null email: no email, no self.
    let anonymous_super = Viewer {
        email: None,
        role: Some("super-admin".into()),
    };
    assert!(may_administer(&anonymous_super, &me));
    assert!(may_assign_role(&anonymous_super, &me));
}

#[test]
fn mutation_guards_and_request_shapes() {
    let mut state = ready_state("super-admin");
    assert!(
        state.begin_role("u2", "user").is_none(),
        "same role is a no-op"
    );
    assert!(
        state.begin_role("u2", "root").is_none(),
        "unknown role refused"
    );
    assert!(state.begin_role("u1", "admin").is_none(), "never oneself");
    assert!(state.begin_role("missing", "admin").is_none());
    let mutation = state.begin_role("u2", "admin").expect("role change begins");
    assert_eq!(mutation.request.method, "PATCH");
    assert_eq!(mutation.request.url, "/api/accounts/u2/role");
    assert_eq!(
        mutation.request.body.as_deref(),
        Some(r#"{"role":"admin"}"#)
    );
    // Single flight: nothing else may begin while one runs.
    assert!(state.begin_role("u3", "user").is_none());
    assert!(state.begin_set_disabled("u3", false).is_none());
    assert!(!state.ask_disable("u2"));

    let mut state = ready_state("admin");
    assert!(
        state.begin_role("u2", "admin").is_none(),
        "admins assign no roles"
    );
    assert!(
        state.begin_set_disabled("u3", false).is_none(),
        "admins administer no admins"
    );

    let mut state = ready_state("super-admin");
    assert!(
        state.begin_set_disabled("u2", true).is_none(),
        "disabling needs the open confirmation"
    );
    assert!(state.ask_disable("u2"));
    assert!(
        !state.ask_disable("u3"),
        "already-disabled rows ask to enable"
    );
    let mutation = state
        .begin_set_disabled("u2", true)
        .expect("confirmed disable begins");
    assert_eq!(mutation.request.url, "/api/accounts/u2/disabled");
    assert_eq!(
        mutation.request.body.as_deref(),
        Some(r#"{"disabled":true}"#)
    );

    // Encoded id segments, like encodeURIComponent in the React client.
    let mut state = AccountsState {
        viewer: Viewer {
            email: Some("me@example.com".into()),
            role: Some("super-admin".into()),
        },
        list: List::Ready(vec![row("a/b c+d", "odd@example.com", "user", true)]),
        ..Default::default()
    };
    let mutation = state
        .begin_set_disabled("a/b c+d", false)
        .expect("enable begins");
    assert_eq!(mutation.request.url, "/api/accounts/a%2Fb%20c%2Bd/disabled");
    assert_eq!(
        mutation.request.body.as_deref(),
        Some(r#"{"disabled":false}"#)
    );
}

#[test]
fn load_gating_forbidden_error_then_ready_rows() {
    let _locale = crate::i18n::locale_lock();
    // A regular user never sees the list, even though the fetch ran.
    let mut rt = runtime();
    rt.frame(0.);
    node(&rt.accessibility_json(), "accounts-loading");
    settle_load(&mut rt, USER_VIEWER, LIST);
    let tree = rt.accessibility_json();
    node(&tree, "accounts-forbidden");
    assert!(
        find(&tree, "key", RETRY).is_none(),
        "genuine non-admins get no retry"
    );
    assert!(find(&tree, "key", "accounts-list").is_none());
    assert!(find(&tree, "key", "account-row-user@example.com").is_none());

    // A failed viewer probe is NOT forbidden: it is the load error, and
    // its Retry re-probes both endpoints (here landing on Ready).
    let mut rt = runtime();
    rt.update(|state, tx| {
        let a = &mut state.settings.accounts;
        let request = a.start_load().unwrap();
        assert!(a.finish_load(request, None, accounts_from(200, LIST), tx));
        assert!(a.viewer_unknown && matches!(a.list, List::Error));
    });
    rt.frame(1. / 60.);
    let tree = rt.accessibility_json();
    node(&tree, "accounts-load-error");
    node(&tree, RETRY);
    assert!(find(&tree, "key", "accounts-forbidden").is_none());
    rt.update(retry);
    rt.frame(0.);
    assert!(
        rt.state.settings.accounts.retrying
            && matches!(rt.state.settings.accounts.list, List::Loading)
    );
    rt.update(|state, tx| {
        let a = &mut state.settings.accounts;
        let request = a.start_load().unwrap();
        assert!(a.finish_load(
            request,
            viewer_from(200, SUPER_VIEWER),
            accounts_from(200, LIST),
            tx
        ));
    });
    rt.frame(0.);
    let a = &rt.state.settings.accounts;
    assert!(!a.viewer_unknown && matches!(a.list, List::Ready(_)));
    assert!(find(&rt.accessibility_json(), "key", "accounts-loading").is_none());

    // An admin whose list fetch failed gets the load error and Retry.
    let mut rt = runtime();
    rt.update(|state, tx| {
        let a = &mut state.settings.accounts;
        let request = a.start_load().unwrap();
        assert!(a.finish_load(request, viewer_from(200, ADMIN_VIEWER), None, tx));
    });
    rt.frame(1. / 60.);
    let tree = rt.accessibility_json();
    node(&tree, "accounts-load-error");
    node(&tree, RETRY);
    assert!(find(&tree, "key", "accounts-list").is_none());

    // Super-admin: rows with self badge, status, role chips and toggles.
    let mut rt = runtime();
    settle_load(&mut rt, SUPER_VIEWER, LIST);
    let tree = rt.accessibility_json();
    node(&tree, "accounts-list");
    assert!(find(&tree, "key", "accounts-loading").is_none());
    node(&tree, "account-row-me@example.com");
    node(&tree, "account-you-me@example.com");
    // Self gets the static role badge, not chips or a toggle.
    assert_eq!(
        node(&tree, "account-role-me@example.com")["name"],
        t("accounts.roleSuperAdmin")
    );
    assert!(find(&tree, "key", "account-toggle-me@example.com").is_none());
    assert_eq!(
        node(&tree, "account-status-user@example.com")["name"],
        t("accounts.active")
    );
    assert_eq!(
        node(&tree, "account-status-off@example.com")["name"],
        t("accounts.disabled")
    );
    node(&tree, "account-role-option-user@example.com-admin");
    // Chip accessible names carry the visible role plus the email, so
    // the three chips of a row are distinguishable by voice.
    assert_eq!(
        node(&tree, "account-role-option-user@example.com-admin")["name"],
        format!("{}: user@example.com", t("accounts.roleAdmin")).as_str()
    );
    assert_eq!(
        node(&tree, "account-role-option-user@example.com-user")["name"],
        format!("{}: user@example.com", t("accounts.roleUser")).as_str()
    );
    assert_eq!(
        node(&tree, "account-role-option-off@example.com-super-admin")["name"],
        format!("{}: off@example.com", t("accounts.roleSuperAdmin")).as_str()
    );
    node(&tree, "account-toggle-user@example.com");
    node(&tree, "account-toggle-off@example.com");
    assert_eq!(node(&tree, STATUS)["role"], "status");
    // The admin invite card renders chrome only: no credential surface
    // (no url input, nothing invite-bearing beyond the card keys).
    node(&tree, "accounts-invite");
    node(&tree, "invite-create");
    assert!(find(&tree, "key", "invite-url").is_none(), "{tree}");
    assert!(find(&tree, "key", INVITE_ERROR).is_none());
}

#[test]
fn confirm_failure_keeps_confirmation_success_settles_to_heading() {
    let _locale = crate::i18n::locale_lock();
    let mut rt = runtime();
    settle_load(&mut rt, SUPER_VIEWER, LIST);
    click(&mut rt, "account-toggle-user@example.com");
    rt.frame(0.);
    assert_eq!(rt.state.settings.accounts.confirm_id.as_deref(), Some("u2"));
    assert_eq!(focused_key(&rt).as_deref(), Some(STATUS));
    node(&rt.accessibility_json(), "account-confirm-user@example.com");

    // Headless mutations fail synchronously: failed id + alert at STATUS,
    // and (like React's `run`) the confirmation stays open.
    click(&mut rt, "account-confirm-disable-user@example.com");
    rt.frame(0.);
    let a = &rt.state.settings.accounts;
    assert_eq!(a.failed_id.as_deref(), Some("u2"));
    assert_eq!(a.busy_id, None);
    assert_eq!(a.confirm_id.as_deref(), Some("u2"));
    let tree = rt.accessibility_json();
    assert_eq!(node(&tree, STATUS)["role"], "alert");
    assert_eq!(node(&tree, STATUS)["name"], t("accounts.actionFailed"));
    assert_eq!(focused_key(&rt).as_deref(), Some(STATUS));

    // A later successful flight closes the confirmation, swaps in the
    // reloaded rows and settles parked focus to the heading.
    rt.update(|state, tx| {
        let a = &mut state.settings.accounts;
        let m = a.begin_set_disabled("u2", true).expect("retry begins");
        tx.focus(STATUS, false);
        assert!(a.finish_mutation(
            m.visit,
            m.seq,
            &m.id,
            true,
            accounts_from(200, LIST_USER_DISABLED),
            tx
        ));
    });
    rt.frame(0.);
    let a = &rt.state.settings.accounts;
    assert_eq!(a.confirm_id, None);
    assert_eq!(a.failed_id, None);
    assert_eq!(a.busy_id, None);
    let tree = rt.accessibility_json();
    assert_eq!(
        node(&tree, "account-status-user@example.com")["name"],
        t("accounts.disabled")
    );
    node(&tree, "account-toggle-user@example.com");
    assert_eq!(
        focused_key(&rt).as_deref(),
        Some(crate::settings_screen::heading_key(
            crate::app_router::SettingsSection::Accounts
        ))
    );
}

#[test]
fn role_chip_click_fails_headless_and_displaced_focus_is_not_stolen() {
    let mut rt = runtime();
    settle_load(&mut rt, SUPER_VIEWER, LIST);
    click(&mut rt, "account-role-option-user@example.com-admin");
    rt.frame(0.);
    let a = &rt.state.settings.accounts;
    assert_eq!(a.failed_id.as_deref(), Some("u2"));
    assert_eq!(a.busy_id, None);

    // During a flight the user tabs to another control: finishing must
    // not steal that focus back to STATUS or the heading.
    // Row actions are disabled during a mutation; Create remains enabled.
    let mut flight = None;
    rt.update(|state, tx| {
        flight = state.settings.accounts.begin_role("u2", "admin");
        tx.focus(STATUS, false);
    });
    let m = flight.expect("role begins");
    rt.frame(0.);
    rt.update(|_, tx| tx.focus(INVITE_CREATE, true));
    rt.frame(0.);
    assert_eq!(focused_key(&rt).as_deref(), Some(INVITE_CREATE));
    rt.update(|state, tx| {
        let a = &mut state.settings.accounts;
        assert!(a.finish_mutation(m.visit, m.seq, &m.id, true, accounts_from(200, LIST), tx));
    });
    rt.frame(0.);
    assert_eq!(focused_key(&rt).as_deref(), Some(INVITE_CREATE));
}

#[test]
fn retry_parks_once_then_settles_to_heading() {
    let mut rt = runtime();
    rt.update(|state, tx| {
        let a = &mut state.settings.accounts;
        let request = a.start_load().unwrap();
        assert!(a.finish_load(request, viewer_from(200, ADMIN_VIEWER), None, tx));
    });
    rt.frame(1. / 60.);
    node(&rt.accessibility_json(), RETRY);
    // The viewer probe succeeded here, so this retry is accounts-only.
    assert!(!rt.state.settings.accounts.viewer_unknown);
    rt.update(retry);
    rt.frame(0.);
    let a = &rt.state.settings.accounts;
    assert!(a.retrying && matches!(a.list, List::Loading));
    assert_eq!(focused_key(&rt).as_deref(), Some(STATUS));
    // A second press while loading is a no-op.
    rt.update(retry);
    rt.frame(0.);
    assert!(rt.state.settings.accounts.retrying);
    // The accounts-only reload keeps the admin viewer and settles home.
    rt.update(|state, tx| {
        let a = &mut state.settings.accounts;
        let request = a.start_load().unwrap();
        assert!(a.finish_reload(request, accounts_from(200, LIST), tx));
    });
    rt.frame(0.);
    let a = &rt.state.settings.accounts;
    assert!(!a.retrying && matches!(a.list, List::Ready(_)));
    assert_eq!(
        focused_key(&rt).as_deref(),
        Some(crate::settings_screen::heading_key(
            crate::app_router::SettingsSection::Accounts
        ))
    );
}

#[test]
fn stale_flights_after_rearm_do_not_consume_the_new_arming() {
    let mut rt = runtime();
    rt.update(|state, tx| {
        let a = &mut state.settings.accounts;
        // Load flight A is superseded by a rearm (leave bumps the token);
        // A's late completion must not clear B's arming or apply.
        let stale = a.start_load().unwrap();
        a.leave();
        let current = a.start_load().unwrap();
        assert_ne!(stale, current);
        assert!(!a.finish_load(
            stale,
            viewer_from(200, USER_VIEWER),
            accounts_from(200, LIST),
            tx
        ));
        assert!(matches!(a.list, List::Loading));
        assert_eq!(a.viewer, Viewer::default());
        assert!(a.finish_load(
            current,
            viewer_from(200, SUPER_VIEWER),
            accounts_from(200, LIST),
            tx
        ));
        assert!(matches!(a.list, List::Ready(_)));

        // Same for reloads: error, arm a retry, leave, rearm a fresh
        // load — the stale reload must leave the new arming intact.
        a.leave();
        let request = a.start_load().unwrap();
        assert!(a.finish_load(request, viewer_from(200, ADMIN_VIEWER), None, tx));
        assert!(matches!(a.list, List::Error));
        a.list = List::Loading;
        a.retrying = true;
        let stale_reload = a.start_load().unwrap();
        a.leave();
        let current = a.start_load().unwrap();
        assert!(!a.finish_reload(stale_reload, accounts_from(200, LIST), tx));
        assert!(matches!(a.list, List::Loading));
        assert!(a.finish_load(
            current,
            viewer_from(200, SUPER_VIEWER),
            accounts_from(200, LIST),
            tx
        ));
        assert!(matches!(a.list, List::Ready(_)));
    });
    rt.frame(1. / 60.);
    node(&rt.accessibility_json(), "accounts-list");
}

#[test]
fn enter_and_leave_invalidate_load_and_mutation_flights() {
    let mut rt = runtime();
    rt.update(|state, tx| {
        let a = &mut state.settings.accounts;
        let stale_request = a.start_load().unwrap();
        a.leave();
        assert!(!a.finish_load(
            stale_request,
            viewer_from(200, SUPER_VIEWER),
            accounts_from(200, LIST),
            tx
        ));
        let request = a.start_load().unwrap();
        assert!(a.finish_load(
            request,
            viewer_from(200, SUPER_VIEWER),
            accounts_from(200, LIST),
            tx
        ));
        // A mutation begun before leaving must not apply afterwards.
        let m = a.begin_role("u2", "admin").unwrap();
        let (visit, seq, id) = (m.visit, m.seq, m.id.clone());
        a.enter();
        assert!(!a.finish_mutation(visit, seq, &id, true, accounts_from(200, LIST), tx));
        let a = &state.settings.accounts;
        assert!(matches!(a.list, List::Loading));
        assert_eq!(a.busy_id, None);
        assert_eq!(a.confirm_id, None);
        assert_eq!(a.failed_id, None);
        assert_eq!(a.viewer, Viewer::default());
        assert!(!a.viewer_unknown);
    });
    rt.frame(1. / 60.);
    node(&rt.accessibility_json(), "accounts-loading");
}
