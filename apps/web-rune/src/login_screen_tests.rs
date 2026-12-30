use super::*;
use crate::{app, app_router::Route};
use rune::{Env, Key, KeyEvent, Mods, Runtime, rune_json::Value};

const SIZE: (f32, f32) = (390.0, 760.0);
const TEST_PASSWORD: &str = "secret-only-in-secure-edit";

fn runtime(state: AppState, dark: bool) -> Runtime<AppState> {
    let mut runtime = rune::AppSpec::without_init("OpenChat", SIZE, app::view)
        .with_state(state)
        .headless_runtime(SIZE, Env::new(dark, 1.0));
    runtime.frame(0.0);
    runtime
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

fn ready_login() -> LoginState {
    let mut state = LoginState::default();
    state.email.replace_text("  ada@example.test  ");
    state.password.replace_text(TEST_PASSWORD);
    state
}

#[test]
fn submit_gating_trims_email_and_pending_blocks_resubmission() {
    let mut state = LoginState::default();
    assert!(!state.submit_enabled());

    state.email.replace_text("   ");
    state.password.replace_text("non-empty");
    assert!(!state.submit_enabled());

    state.email.replace_text(" ada@example.test ");
    assert!(state.submit_enabled());
    let request = state.on_submit().expect("valid form makes one action");
    assert_eq!(request.email, "ada@example.test");
    assert_eq!(request.password, "non-empty");
    assert_eq!(state.phase, LoginPhase::Pending);
    assert!(!state.submit_enabled());
    assert!(
        state.on_submit().is_none(),
        "pending requests cannot repeat"
    );
}

#[test]
fn failed_attempt_keeps_email_wipes_password_and_uses_generic_localized_copy() {
    let mut state = ready_login();
    let attempt = state.on_submit().expect("valid form").attempt;
    assert!(state.apply_result(Err(LoginErrorKind::InvalidCredentials), attempt));

    assert_eq!(state.email.text, "  ada@example.test  ");
    assert_eq!(state.password.text, "");
    assert_eq!(
        state.phase,
        LoginPhase::Failed(LoginErrorKind::InvalidCredentials)
    );
    assert_eq!(
        LoginErrorKind::InvalidCredentials.message_key(),
        "auth.invalidCredentials"
    );
    assert_eq!(
        i18n::text_in(
            i18n::locale_index("en"),
            i18n::key(LoginErrorKind::InvalidCredentials.message_key())
        ),
        "Wrong email or password. Try again."
    );
    assert_eq!(
        i18n::text_in(
            i18n::locale_index("de"),
            i18n::key(LoginErrorKind::InvalidCredentials.message_key())
        ),
        "E-Mail-Adresse oder Passwort falsch. Versuch es erneut."
    );

    state.password.replace_text(TEST_PASSWORD);
    let attempt = state.on_submit().expect("retry is a new attempt").attempt;
    assert!(state.apply_result(Err(LoginErrorKind::Failed), attempt));
    assert_eq!(state.email.text, "  ada@example.test  ");
    assert_eq!(state.password.text, "");
    assert_eq!(state.phase, LoginPhase::Failed(LoginErrorKind::Failed));
}

#[test]
fn stale_attempt_result_is_ignored_after_reset_and_new_attempt() {
    let mut state = ready_login();
    let first = state.on_submit().expect("first attempt").attempt;
    // Leaving and re-entering the route resets the login state (the
    // attempt counter survives, so generations stay distinguishable).
    state.reset();
    state.email.replace_text("ada@example.test");
    state.password.replace_text(TEST_PASSWORD);
    let second = state.on_submit().expect("second attempt").attempt;
    assert_ne!(first, second);
    // The slow first request completing now must not touch the new attempt.
    assert!(!state.apply_result(Ok(()), first));
    assert_eq!(state.phase, LoginPhase::Pending);
    assert_eq!(state.password.text, TEST_PASSWORD);
    assert!(state.apply_result(Ok(()), second));
    assert_eq!(state.phase, LoginPhase::Succeeded);
}

#[test]
fn return_path_validation_matches_react_same_origin_rule() {
    assert_eq!(
        safe_return_path("/settings/models"),
        Some("/settings/models".into())
    );
    assert_eq!(safe_return_path("/"), Some("/".into()));
    assert_eq!(safe_return_path("//evil.example"), None);
    assert_eq!(safe_return_path("/\\evil.example"), None);
    assert_eq!(safe_return_path("/path with space"), None);
    assert_eq!(safe_return_path("/path\t"), None);
    assert_eq!(safe_return_path("https://evil.example"), None);
    assert_eq!(safe_return_path(""), None);

    assert_eq!(
        return_to_from_url("/login?from=%2Fsettings%2Fmodels"),
        Some("/settings/models".into())
    );
    assert_eq!(return_to_from_url("/login?from=%2F%2Fevil.example"), None);
    assert_eq!(return_to_from_url("/login?from=/apps%5Cevil"), None);
    assert_eq!(return_to_from_url("/login"), None);
    assert_eq!(return_to_from_url("/login?other=1"), None);
    assert!(is_google_callback_return(
        "/api/auth/google/callback?code=x&state=y"
    ));
    assert!(!is_google_callback_return("/api/auth/google/callbackish"));
    assert!(!is_google_callback_return("/settings"));
}

#[test]
fn post_login_navigation_full_navigates_google_callback_and_pushes_other_targets() {
    // The decision is pure; the Tx calls themselves are upstream framework
    // behavior, pinned Rune headless routes same-tab opens through its
    // URL-request channel; this test asserts the decision
    // `navigate_after_login` dispatches on and that both paths run.)
    assert_eq!(
        login_navigation("/api/auth/google/callback?code=x&state=y"),
        LoginNavigation::FullNavigate("/api/auth/google/callback?code=x&state=y".into())
    );
    assert_eq!(
        login_navigation("/settings/models"),
        LoginNavigation::Push("/settings/models".into())
    );
    let mut runtime = runtime(AppState::from_url("/login"), false);
    runtime.update(|_, tx| {
        navigate_after_login(tx, "/api/auth/google/callback?code=x&state=y");
        navigate_after_login(tx, "/settings/models");
    });
    runtime.settle_all();
    runtime.frame(1.0 / 60.0);
}

#[test]
fn header_mode_from_me_matches_bff_contract() {
    assert!(header_mode_from_me(200, r#"{"authMode":"header"}"#));
    assert!(!header_mode_from_me(200, r#"{"authMode":"session"}"#));
    assert!(!header_mode_from_me(200, r#"{}"#));
    assert!(!header_mode_from_me(401, r#"{"authMode":"header"}"#));
    // Logged-out header mode: the gate answers 401 with its own codes
    // before the /me handler runs (React HEADER_AUTH_RELOAD_CODES).
    assert!(header_mode_from_me(
        401,
        r#"{"error":{"code":"no_account_for_identity","message":"No account for this identity"}}"#
    ));
    assert!(header_mode_from_me(
        401,
        r#"{"error":{"code":"identity_required","message":"A trusted sign-in is required"}}"#
    ));
    assert!(!header_mode_from_me(
        401,
        r#"{"error":{"code":"unauthorized","message":"Authentication required"}}"#
    ));
    assert!(!header_mode_from_me(200, "not json"));
}

#[test]
fn header_mode_renders_gate_instead_of_password_form() {
    let mut state = AppState::from_url("/login?from=%2Fapps");
    state.login.set_header_mode(true);
    let runtime = runtime(state, false);
    let tree = runtime.accessibility_json();
    let title = by_key(&tree, "login-header-title").expect("header gate title");
    assert_eq!(title.get("role").and_then(Value::as_str), Some("heading"));
    assert!(by_key(&tree, "login-password").is_none());
    assert!(by_key(&tree, "login-header-sign-in").is_some());
}

#[test]
fn enter_in_password_field_submits_the_form() {
    let mut state = AppState::from_url("/login");
    state.login = ready_login();
    let mut runtime = runtime(state, false);
    assert_eq!(runtime.state.login.phase(), LoginPhase::Idle);
    runtime.update(|_, tx| tx.focus("login-password", true));
    runtime.frame(1.0 / 60.0);
    runtime.key(KeyEvent {
        key: Key::Enter,
        mods: Mods::default(),
    });
    runtime.frame(1.0 / 60.0);
    // Native begin_login completes synchronously as a generic failure
    // (no bridge handle), proving Enter reached the submit path.
    assert_eq!(
        runtime.state.login.phase(),
        LoginPhase::Failed(LoginErrorKind::Failed)
    );
}

#[test]
fn success_wipes_password_and_marks_completion() {
    let mut state = ready_login();
    let attempt = state.on_submit().expect("valid form").attempt;
    assert!(state.apply_result(Ok(()), attempt));

    assert_eq!(state.password.text, "");
    assert_eq!(state.phase, LoginPhase::Succeeded);
}

#[test]
fn bff_errors_match_react_invalid_credentials_rule_without_echoing_body() {
    assert_eq!(
        response_error_kind(
            400,
            r#"{"error":{"code":"invalid_password","message":"do not display this"}}"#
        ),
        LoginErrorKind::InvalidCredentials
    );
    assert_eq!(
        response_error_kind(401, r#"{"error":{"code":"other","message":"private"}}"#),
        LoginErrorKind::InvalidCredentials
    );
    assert_eq!(
        response_error_kind(
            503,
            r#"{"error":{"code":"unavailable","message":"private"}}"#
        ),
        LoginErrorKind::Failed
    );
    assert_eq!(response_error_kind(500, "not json"), LoginErrorKind::Failed);
}

#[test]
fn post_body_matches_react_user_password_endpoint_contract() {
    let state = ready_login();
    let request = {
        let mut state = state;
        state.on_submit().expect("valid credentials")
    };
    let body = request_body(request).expect("serializable login body");
    let value = rune::rune_json::parse_owned(&body).expect("valid JSON");
    assert_eq!(LOGIN_ENDPOINT, "/api/auth/login");
    assert_eq!(
        value.get("user").and_then(Value::as_str),
        Some("ada@example.test")
    );
    assert_eq!(
        value.get("password").and_then(Value::as_str),
        Some(TEST_PASSWORD)
    );
    assert_eq!(
        value.as_object().map(|object| object.len()),
        Some(2),
        "only the React API's user and password fields are sent"
    );
}

#[test]
fn login_route_renders_labeled_fields_and_masks_password_in_accessibility_tree() {
    let _locale = crate::i18n::locale_lock();
    for dark in [false, true] {
        let mut state = AppState::from_url("/login");
        assert!(matches!(&state.route, Route::Login));
        state.login.email.replace_text("ada@example.test");
        state.login.password.replace_text(TEST_PASSWORD);
        assert!(state.login.password.is_secure());

        let runtime = runtime(state, dark);
        let tree = runtime.accessibility_json();
        let mirror = rune::rune_json::parse_owned(&runtime.a11y_json()).unwrap().into_array().unwrap();
        let index = |id: &str| mirror.iter().position(|item| item["ti"] == id).unwrap();
        assert_eq!(mirror[index("login-submit")]["k"], "button");
        for id in ["login-email", "login-password"] {
            let field = index(id);
            assert!(mirror.iter().any(|item| {
                if item["k"] != "textbox" { return false; }
                let mut node = item;
                while let Some(parent) = node["a"].as_u64() {
                    if parent as usize == field { return true; }
                    node = &mirror[parent as usize];
                }
                false
            }), "no mirrored editor in {id}");
        }
        let tree_text = tree.to_string();
        assert!(
            !tree_text.contains(TEST_PASSWORD),
            "secure password must never appear in accessibility JSON"
        );

        let heading = by_key(&tree, "login-title").expect("login heading");
        assert_eq!(heading.get("role").and_then(Value::as_str), Some("heading"));
        assert_eq!(heading.get("level").and_then(Value::as_u64), Some(1));
        assert_eq!(
            heading.get("name").and_then(Value::as_str),
            Some(i18n::text(i18n::key("auth.loginTitle")))
        );
        assert_eq!(
            by_key(&tree, "login-description")
                .and_then(|node| node.get("name"))
                .and_then(Value::as_str),
            Some(i18n::text(i18n::key("auth.loginDescription")))
        );

        for (key, label) in [
            ("login-email", i18n::text(i18n::key("auth.emailLabel"))),
            (
                "login-password",
                i18n::text(i18n::key("auth.passwordLabel")),
            ),
        ] {
            let field = by_key(&tree, key).unwrap_or_else(|| panic!("missing {key}"));
            let editor = by_key(field, "input").expect("inner text editor");
            assert_eq!(editor.get("name").and_then(Value::as_str), Some(label));
            let element = runtime
                .elements()
                .into_iter()
                .find(|element| element.key.as_deref() == Some(key))
                .unwrap_or_else(|| panic!("missing live element {key}"));
            assert!(
                element.rect[3] >= 44.0,
                "{key} hit target: {:?}",
                element.rect
            );
        }

        let submit = by_key(&tree, "login-submit").expect("submit button");
        assert_eq!(submit.get("role").and_then(Value::as_str), Some("button"));
        let element = runtime
            .elements()
            .into_iter()
            .find(|element| element.key.as_deref() == Some("login-submit"))
            .expect("live submit button");
        assert!(element.rect[3] >= 44.0);
    }

    let return_query = AppState::from_url("/login?from=%2Fsettings%2Fmodels");
    assert!(matches!(&return_query.route, Route::Login));
    assert_eq!(return_query.path, "/login");
    assert_eq!(
        return_query.login_return_to.as_deref(),
        Some("/settings/models"),
        "validated return target is preserved for post-login navigation"
    );
    let hostile = AppState::from_url("/login?from=%2F%2Fevil.example");
    assert_eq!(hostile.login_return_to, None);
}

#[test]
fn failed_login_renders_a_single_assertive_alert_and_invalid_submit_is_disabled() {
    let _locale = crate::i18n::locale_lock();
    let mut state = AppState::from_url("/login");
    state.login = ready_login();
    state.login.phase = LoginPhase::Failed(LoginErrorKind::Failed);
    state.login.password.replace_text("");
    let runtime = runtime(state, false);
    let tree = runtime.accessibility_json();

    let alert = by_key(&tree, "login-error").expect("localized sign-in error");
    assert_eq!(alert.get("role").and_then(Value::as_str), Some("alert"));
    assert_eq!(
        alert.get("name").and_then(Value::as_str),
        Some(i18n::text(i18n::key("auth.loginFailed")))
    );
    let button = by_key(&tree, "login-submit").expect("submit button");
    assert!(
        button
            .get("states")
            .and_then(Value::as_array)
            .is_some_and(|states| states
                .iter()
                .any(|state| state.as_str() == Some("disabled"))),
        "empty password keeps submit disabled"
    );
}

#[test]
fn pending_login_disables_and_marks_the_submit_busy() {
    let mut state = AppState::from_url("/login");
    state.login = ready_login();
    assert!(state.login.on_submit().is_some());
    let runtime = runtime(state, true);
    let tree = runtime.accessibility_json();

    let button = by_key(&tree, "login-submit").expect("submit button");
    assert!(
        button
            .get("states")
            .and_then(Value::as_array)
            .is_some_and(|states| states
                .iter()
                .any(|state| state.as_str() == Some("disabled"))),
        "pending submit is disabled"
    );
    assert!(
        button
            .get("states")
            .and_then(Value::as_array)
            .is_some_and(|states| states.iter().any(|state| state.as_str() == Some("busy"))),
        "pending submit exposes busy state"
    );
}
