use super::*;
use crate::{
    app::{self, AppState},
    app_router::token_from_url,
};
use rune::{Env, Runtime, rune_json::Value};

const SIZE: (f32, f32) = (390.0, 760.0);

fn ready_state() -> InviteState {
    let mut state = InviteState::default();
    state.set_token("invite-token".to_owned());
    state.email = TextEdit::new(" ada@example.test ");
    state.password = TextEdit::new("long-password").secure();
    state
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

fn runtime(state: InviteState) -> Runtime<AppState> {
    let mut app_state = AppState::from_url("/accept-invite#token=screen-token");
    app_state.invite = state;
    let mut runtime = rune::AppSpec::without_init("OpenChat", SIZE, app::view)
        .with_state(app_state)
        .headless_runtime(SIZE, Env::new(false, 1.0));
    runtime.frame(0.0);
    runtime
}

#[test]
fn token_is_read_only_from_a_percent_decoded_fragment_parameter() {
    assert_eq!(
        token_from_url("https://chat.test/accept-invite#token=a%2Fb%20c"),
        Some("a/b c".to_owned())
    );
    assert_eq!(
        token_from_url("/accept-invite#next=1&token=abc+def"),
        Some("abc def".to_owned())
    );
    assert_eq!(token_from_url("/accept-invite"), None);
    assert_eq!(token_from_url("/accept-invite#token="), None);
    assert_eq!(token_from_url("/accept-invite?token=query-only"), None);
    // Malformed escape next to a multi-byte char must not panic (the URL is
    // untrusted); decoding falls back to lossy UTF-8.
    assert!(token_from_url("/accept-invite#token=%aé").is_some());
    assert!(token_from_url("/accept-invite#token=é%").is_some());
}

#[test]
fn app_url_entry_resets_form_and_keeps_only_the_fragment_token() {
    let mut state = AppState::from_url("/accept-invite?token=query#token=first");
    state.invite.attempt_generation = 7;
    state.invite.email = TextEdit::new("old@example.test");
    state.apply_url("/settings");
    state.apply_url("/accept-invite?token=ignored#token=next%2Ftoken");

    assert_eq!(state.invite.token, "next/token");
    assert_eq!(state.invite.email.text, "");
    assert_eq!(state.invite.attempt_generation, 7);
    assert_eq!(
        state.invite_entry_url,
        "/accept-invite?token=ignored#token=next%2Ftoken"
    );

    // Same-route URL re-application does not reset the form or header mode;
    // a new token is adopted in place. Leaving the route drops the
    // token-bearing entry URL copy.
    state.invite.email = TextEdit::new("typed@example.test");
    state.invite.header_mode = true;
    state.apply_url("/accept-invite?token=ignored#token=next%2Ftoken");
    assert_eq!(state.invite.email.text, "typed@example.test");
    assert!(state.invite.header_mode);
    state.apply_url("/accept-invite#token=second");
    assert_eq!(state.invite.token, "second");
    assert_eq!(state.invite.email.text, "typed@example.test");
    assert!(state.invite.header_mode);
    state.apply_url("/");
    assert_eq!(state.invite_entry_url, "");
}

#[test]
fn submit_gates_missing_token_empty_email_empty_password_and_pending_state() {
    let mut missing = ready_state();
    missing.set_token(String::new());
    assert!(matches!(missing.on_submit(), SubmitOutcome::Ignored));

    let mut no_email = ready_state();
    no_email.email = TextEdit::new("");
    assert!(matches!(no_email.on_submit(), SubmitOutcome::Ignored));

    // Empty password is <8: the state machine reports PasswordTooShort
    // (React's handler check); the disabled button is only the UI gate.
    let mut no_password = ready_state();
    no_password.password = TextEdit::new("").secure();
    assert!(matches!(
        no_password.on_submit(),
        SubmitOutcome::PasswordTooShort
    ));

    let mut pending = ready_state();
    assert!(matches!(
        pending.on_submit(),
        SubmitOutcome::Request { attempt: 1, .. }
    ));
    assert!(matches!(pending.on_submit(), SubmitOutcome::Ignored));
    assert_eq!(pending.attempt_generation, 1);
}

#[test]
fn password_too_short_is_failed_without_consuming_an_attempt() {
    let mut state = ready_state();
    state.password = TextEdit::new("short").secure();

    assert!(matches!(state.on_submit(), SubmitOutcome::PasswordTooShort));
    assert_eq!(
        state.phase,
        InvitePhase::Failed(InviteErrorKind::PasswordTooShort)
    );
    assert_eq!(state.attempt_generation, 0);
    assert_eq!(state.pending_attempt, None);
}

#[test]
fn request_payload_trims_email_and_omits_password_in_header_mode() {
    let mut session = ready_state();
    let SubmitOutcome::Request { request, .. } = session.on_submit() else {
        panic!("session request should start");
    };
    let body = request
        .to_fetch_request()
        .expect("valid invite request")
        .body
        .expect("JSON request body");
    assert_eq!(
        body,
        r#"{"token":"invite-token","email":"ada@example.test","password":"long-password"}"#
    );

    let mut header = ready_state();
    header.header_mode = true;
    header.password = TextEdit::new("").secure();
    let SubmitOutcome::Request { request, .. } = header.on_submit() else {
        panic!("header request should start without password");
    };
    let body = request
        .to_fetch_request()
        .expect("valid header invite request")
        .body
        .expect("JSON request body");
    assert_eq!(
        body,
        r#"{"token":"invite-token","email":"ada@example.test"}"#
    );
}

#[test]
fn error_mapping_matches_react_order_and_catalog_keys() {
    let cases = [
        (
            401,
            r#"{"error":{"code":"invite_invalid"}}"#,
            InviteErrorKind::Identity,
        ),
        (
            401,
            r#"{"error":{"code":"identity_required"}}"#,
            InviteErrorKind::Identity,
        ),
        (
            400,
            r#"{"error":{"code":"identity_required"}}"#,
            InviteErrorKind::Identity,
        ),
        (429, "{}", InviteErrorKind::RateLimited),
        (503, "{}", InviteErrorKind::Unavailable),
        (
            400,
            r#"{"error":{"code":"provisioning_unavailable"}}"#,
            InviteErrorKind::Unavailable,
        ),
        (
            400,
            r#"{"error":{"code":"invalid_request"}}"#,
            InviteErrorKind::Failed,
        ),
        (
            409,
            r#"{"error":{"code":"invite_invalid"}}"#,
            InviteErrorKind::Invalid,
        ),
        (400, "{}", InviteErrorKind::Invalid),
        (500, "not json", InviteErrorKind::Failed),
    ];
    for (status, body, expected) in cases {
        assert_eq!(error_kind_for(status, body), expected);
    }

    assert_eq!(
        InviteErrorKind::PasswordTooShort.message_key(),
        "invites.passwordTooShort"
    );
}

#[test]
fn header_mode_probe_requires_header_auth_or_a_known_identity_401() {
    assert!(header_mode_from_me(200, r#"{"authMode":"header"}"#));
    assert!(!header_mode_from_me(200, r#"{"authMode":"session"}"#));
    assert!(header_mode_from_me(
        401,
        r#"{"error":{"code":"no_account_for_identity"}}"#
    ));
    assert!(header_mode_from_me(
        401,
        r#"{"error":{"code":"identity_required"}}"#
    ));
    assert!(!header_mode_from_me(
        401,
        r#"{"error":{"code":"unauthorized"}}"#
    ));
}

#[test]
fn stale_attempt_is_ignored_after_reset_and_generation_is_preserved() {
    let mut state = ready_state();
    let SubmitOutcome::Request { attempt: first, .. } = state.on_submit() else {
        panic!("first request should start");
    };
    state.reset();
    assert_eq!(state.attempt_generation, first);
    state.set_token("next-token".to_owned());
    state.email = TextEdit::new("next@example.test");
    state.password = TextEdit::new("another-password").secure();
    let SubmitOutcome::Request {
        attempt: second, ..
    } = state.on_submit()
    else {
        panic!("second request should start");
    };
    assert!(second > first);

    assert!(!state.apply_result(
        Ok(FetchResponse {
            retry_after: None,
            status: 201,
            body: "{}".to_owned(),
        }),
        first
    ));
    assert_eq!(state.pending_attempt, Some(second));
    assert_eq!(state.phase, InvitePhase::Pending);
}

#[test]
fn token_change_invalidates_in_flight_attempt() {
    let mut state = ready_state();
    let SubmitOutcome::Request { attempt, .. } = state.on_submit() else {
        panic!("request should start");
    };
    // Same-route navigation to a different invite link swaps the token;
    // the old request completing now must not clear it or navigate.
    state.set_token("other-token".to_owned());
    assert_eq!(state.pending_attempt, None);
    assert!(!state.apply_result(
        Ok(FetchResponse {
            retry_after: None,
            status: 201,
            body: "{}".to_owned(),
        }),
        attempt
    ));
    assert_eq!(state.token, "other-token");
    assert_eq!(state.phase, InvitePhase::Idle);
}

#[test]
fn invite_fields_render_and_secure_password_never_appears_in_a11y_json() {
    let mut state = ready_state();
    state.password = TextEdit::new("private-password").secure();
    let runtime = runtime(state);
    let tree = runtime.accessibility_json();
    assert!(by_key(&tree, "accept-invite-email").is_some());
    assert!(by_key(&tree, "accept-invite-password").is_some());
    assert!(by_key(&tree, "accept-invite-title").is_some());
    assert!(
        !tree.to_string().contains("private-password"),
        "secure text must be absent from accessibility JSON"
    );
}

#[test]
fn missing_token_uses_status_and_disables_submission() {
    let runtime = runtime(InviteState::default());
    let tree = runtime.accessibility_json();
    let error = by_key(&tree, "accept-invite-error").expect("missing-token status");
    assert_eq!(error.get("role").and_then(Value::as_str), Some("status"));
    let submit = by_key(&tree, "accept-invite-submit").expect("submit button");
    assert!(
        submit["states"]
            .as_array()
            .is_some_and(|states| states.iter().any(|state| state == "disabled"))
    );
}

#[test]
fn header_mode_renders_identity_hint_without_password() {
    let mut state = ready_state();
    state.header_mode = true;
    state.password = TextEdit::new("").secure();
    let tree = runtime(state).accessibility_json();
    assert!(by_key(&tree, "accept-invite-identity-hint").is_some());
    assert!(by_key(&tree, "accept-invite-password").is_none());
}

#[test]
fn success_clears_token_and_password_but_failure_retains_password() {
    let mut success = ready_state();
    let SubmitOutcome::Request {
        attempt: success_attempt,
        ..
    } = success.on_submit()
    else {
        panic!("success request should start");
    };
    assert!(success.apply_result(
        Ok(FetchResponse {
            retry_after: None,
            status: 201,
            body: "{}".to_owned(),
        }),
        success_attempt
    ));
    assert_eq!(success.phase, InvitePhase::Succeeded);
    assert!(success.token.is_empty());
    assert!(success.password.text.is_empty());

    let mut failure = ready_state();
    let original_password = failure.password.text.clone();
    let SubmitOutcome::Request {
        attempt: failure_attempt,
        ..
    } = failure.on_submit()
    else {
        panic!("failure request should start");
    };
    assert!(failure.apply_result(
        Ok(FetchResponse {
            retry_after: None,
            status: 400,
            body: r#"{"error":{"code":"invite_invalid"}}"#.to_owned(),
        }),
        failure_attempt
    ));
    assert_eq!(failure.phase, InvitePhase::Failed(InviteErrorKind::Invalid));
    assert_eq!(failure.password.text, original_password);
}
