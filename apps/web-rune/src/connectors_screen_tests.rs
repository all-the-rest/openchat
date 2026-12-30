use super::*;
use rune::rune_json::Value;

const APPS: &str = r#"{"available":true,"servers":[
    {"name":"docs","title":"Docs","status":"connected"},
    {"name":"openchat-gmail","title":"Gmail","status":"connected"}],"skills":[]}"#;
const APPS_EMPTY: &str = r#"{"available":true,"servers":[],"skills":[]}"#;
const APPS_UNAVAILABLE: &str = r#"{"available":false,"servers":[],"skills":[]}"#;
const GOOGLE_CONNECTED: &str =
    r#"{"state":"connected","account":"owner@example.com","scopes":["gmail.modify"]}"#;
const GOOGLE_DISCONNECTED: &str = r#"{"state":"disconnected","account":null,"scopes":[]}"#;

fn runtime() -> rune::Runtime<AppState> {
    rune::Runtime::new(
        AppState::from_url("/settings/connectors"),
        view,
        (600., 1600.),
        rune::Env::new(false, 1.),
    )
}

fn show(rt: &mut rune::Runtime<AppState>, f: impl FnOnce(&mut ConnectorsState)) -> Value {
    rt.update(|state, _| f(&mut state.settings.connectors));
    rt.frame(1. / 60.);
    rt.accessibility_json()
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

fn name<'a>(v: &'a Value, key: &str) -> Option<&'a str> {
    node(v, key).get("name").and_then(Value::as_str)
}

fn focused_key(rt: &rune::Runtime<AppState>) -> Option<String> {
    rt.elements()
        .iter()
        .find(|e| e.focused)
        .and_then(|e| e.key.clone())
}

fn finish_apps(rt: &mut rune::Runtime<AppState>, status: u16, body: &str) {
    let result = apps_from(status, body);
    rt.update(move |state, tx| {
        let s = &mut state.settings.connectors;
        // Tolerate an already-armed load (the loading test arms both reads).
        let request = s.start_apps().unwrap_or(s.apps_request);
        assert!(s.finish_apps(request, result, tx));
    });
    rt.frame(1. / 60.);
}

fn finish_google(rt: &mut rune::Runtime<AppState>, outcome: GoogleOutcome) {
    rt.update(move |state, tx| {
        let s = &mut state.settings.connectors;
        let request = s.start_google().unwrap_or(s.google_request);
        assert!(s.finish_google(request, outcome, tx));
    });
    rt.frame(1. / 60.);
}

fn ready_runtime(google_body: &str) -> rune::Runtime<AppState> {
    let mut rt = runtime();
    finish_apps(&mut rt, 200, APPS);
    finish_google(&mut rt, google_from(200, google_body));
    rt
}

#[test]
fn heading_key_matches_the_settings_frame() {
    assert_eq!(heading_key(), "settings-section-connectors");
    assert_eq!(
        heading_key(),
        crate::settings_screen::heading_key(SettingsSection::Connectors)
    );
}

#[test]
fn apps_parser_envelope_and_identity_rules() {
    let data = apps_from(200, APPS).expect("valid apps payload");
    assert!(data.available);
    assert_eq!(data.servers.len(), 2);
    assert_eq!(data.servers[1].title, "Gmail");

    // Missing/empty titles fall back to the name (island rule); a missing
    // status stays empty and renders as the unknown-status label. Neither
    // skills nor extra server fields cross into the view model.
    let data = apps_from(
        200,
        r#"{"servers":[{"name":"files","title":"","status":"connected"},{"name":"mail"}]}"#,
    )
    .unwrap();
    assert!(!data.available);
    assert_eq!(data.servers[0].title, "files");
    assert_eq!(data.servers[1].title, "mail");
    assert_eq!(data.servers[1].status, "");

    for body in [
        "{}",
        r#"{"available":true}"#,
        r#"{"available":true,"servers":[]}"#,
    ] {
        let data = apps_from(200, body).expect("empty payload stays a payload");
        assert!(data.servers.is_empty(), "{body}");
    }
    for (status, body) in [
        (500, APPS),
        (401, APPS),
        (200, ""),
        (200, "null"),
        (200, "[]"),
        (200, "garbage"),
        (200, r#"{"servers":{}}"#),
        (200, r#"{"servers":[{"title":"No name"}]}"#),
        (200, r#"{"servers":[{"name":""}]}"#),
        (200, r#"{"servers":[{"name":3}]}"#),
        (200, r#"{"servers":[{"name":"ok"},{"name":"also-ok"},{"name":3}]}"#),
    ] {
        assert!(apps_from(status, body).is_none(), "{status} {body}");
    }
}

#[test]
fn google_parser_states_and_terminal_classification() {
    use GoogleOutcome::*;
    for (wire, state) in [
        ("disconnected", GoogleState::Disconnected),
        ("connected", GoogleState::Connected),
        ("needs_auth", GoogleState::NeedsAuth),
        ("not_configured", GoogleState::NotConfigured),
    ] {
        let body = format!(r#"{{"state":"{wire}","account":"owner@example.com","scopes":[]}}"#);
        assert_eq!(google_from(200, &body), Ready(state), "{wire}");
    }
    // No canonical state on a 2xx is a retryable error, never a guess.
    for body in [
        r#"{"state":"Connected"}"#,
        r#"{"state":"unknown"}"#,
        r#"{"state":null}"#,
        r#"{"account":null}"#,
        "{}",
        "garbage",
    ] {
        assert_eq!(google_from(200, body), Error, "{body}");
    }
    // Forbidden (403 or the fixed code) and unsupported (501 or the fixed
    // code) are terminal; forbidden wins when both signals appear, matching
    // the order in `useConnectorGoogleStatus`.
    for (status, body, expected) in [
        (403, r#"{"error":{"code":"forbidden"}}"#, Forbidden),
        (403, "not json", Forbidden),
        (501, r#"{"error":{"code":"unsupported"}}"#, Unsupported),
        (501, "{}", Unsupported),
        (500, r#"{"error":{"code":"forbidden"}}"#, Forbidden),
        (400, r#"{"error":{"code":"unsupported"}}"#, Unsupported),
        (403, r#"{"error":{"code":"unsupported"}}"#, Forbidden),
    ] {
        assert_eq!(google_from(status, body), expected, "{status} {body}");
    }
    // Unauthorized and every other failure stay retryable errors.
    for (status, body) in [
        (401, r#"{"error":{"code":"unauthorized"}}"#),
        (401, "{}"),
        (429, "{}"),
        (503, r#"{"error":{"code":"unavailable"}}"#),
        (500, "garbage"),
    ] {
        assert_eq!(google_from(status, body), Error, "{status} {body}");
    }
}

#[test]
fn independent_loads_render_loading_then_ready() {
    let _locale = crate::i18n::locale_lock();
    let mut rt = runtime();
    let tree = show(&mut rt, |s| {
        assert!(s.start_apps().is_some());
        assert!(s.start_apps().is_none());
        assert!(s.start_google().is_some());
        assert!(s.start_google().is_none());
    });
    node(&tree, heading_key());
    node(&tree, STATUS);
    assert_eq!(
        name(&tree, GOOGLE_STATUS),
        Some(t("settings.connectorsGoogleChecking"))
    );
    node(&tree, "connectors-loading-copy");

    // Google settles first: its announcement lands while apps still loads.
    finish_google(&mut rt, google_from(200, GOOGLE_DISCONNECTED));
    let tree = rt.accessibility_json();
    assert_eq!(
        name(&tree, GOOGLE_STATUS),
        Some(t("settings.connectorsGoogleStatusDisconnected"))
    );
    node(&tree, "connectors-loading-copy");

    finish_apps(&mut rt, 200, APPS);
    let tree = rt.accessibility_json();
    node(&tree, "connectors-list");
    assert_eq!(name(&tree, "connector-title-0"), Some("Docs"));
    assert_eq!(
        name(&tree, "connector-status-label-0"),
        Some(t("search.status.connected"))
    );
    assert_eq!(name(&tree, "connector-title-1"), Some("Gmail"));
}

#[test]
fn unavailable_and_empty_keep_the_apps_link_only_when_ready() {
    let _locale = crate::i18n::locale_lock();
    let mut rt = runtime();
    finish_apps(&mut rt, 200, APPS_UNAVAILABLE);
    let tree = rt.accessibility_json();
    node(&tree, "connectors-unavailable-copy");
    assert!(find(&tree, "key", OPEN_APPS).is_none());
    assert!(find(&tree, "key", "connectors-list").is_none());

    let mut rt = runtime();
    finish_apps(&mut rt, 200, APPS_EMPTY);
    let tree = rt.accessibility_json();
    node(&tree, "connectors-empty-copy");
    assert!(find(&tree, "key", "connectors-list").is_none());
    let link = node(&tree, OPEN_APPS);
    assert_eq!(link["role"], "link");
    assert_eq!(
        link["name"],
        t("settings.connectorsOpenApps")
    );
    // The accessibility tree does not surface hrefs; the plain-href contract
    // is the constant passed to the link facade.
    assert_eq!(APPS_LINK, "/apps");
}

#[test]
fn sidecar_rows_follow_the_google_state() {
    let _locale = crate::i18n::locale_lock();
    let mut rt = ready_runtime(GOOGLE_DISCONNECTED);
    let cases: [(Option<GoogleState>, &str, Option<&str>); 5] = [
        (
            Some(GoogleState::Connected),
            "search.status.connected",
            None,
        ),
        (
            Some(GoogleState::Disconnected),
            "search.status.needsAuth",
            Some("apps.google.sidecarSignInNote"),
        ),
        (
            Some(GoogleState::NeedsAuth),
            "search.status.needsAuth",
            Some("apps.google.sidecarSignInNote"),
        ),
        (
            Some(GoogleState::NotConfigured),
            "search.status.needsAuth",
            Some("apps.google.sidecarNotConfiguredNote"),
        ),
        (None, "settings.connectorsUnknownStatus", None),
    ];
    for (state, status_key, note_key) in cases {
        let tree = show(&mut rt, |s| {
            s.google_state = state;
            s.google_status = GooglePhase::Ready;
        });
        assert_eq!(
            name(&tree, "connector-status-label-1"),
            Some(t(status_key)),
            "{state:?}"
        );
        // The non-sidecar row keeps its host status throughout.
        assert_eq!(
            name(&tree, "connector-status-label-0"),
            Some(t("search.status.connected"))
        );
        match note_key {
            Some(key) => {
                assert_eq!(name(&tree, "connector-google-note"), Some(t(key)), "{state:?}");
            }
            None => assert!(
                find(&tree, "key", "connector-google-note").is_none(),
                "{state:?} must have no Google note"
            ),
        }
    }
}

#[test]
fn both_sidecar_name_generations_are_overridden() {
    let _locale = crate::i18n::locale_lock();
    // Both name generations from the contracts set follow the Google state.
    for sidecar in ["gmail-mcp", "calendar-mcp", "openchat-gmail", "openchat-calendar"] {
        let body = format!(
            r#"{{"available":true,"servers":[{{"name":"{sidecar}","status":"connected"}}]}}"#
        );
        let mut rt = runtime();
        finish_apps(&mut rt, 200, &body);
        finish_google(&mut rt, google_from(200, GOOGLE_DISCONNECTED));
        let tree = rt.accessibility_json();
        assert_eq!(
            name(&tree, "connector-status-label-0"),
            Some(t("search.status.needsAuth")),
            "{sidecar}"
        );
    }
}

#[test]
fn google_retry_parks_settles_and_retains_the_last_state() {
    let _locale = crate::i18n::locale_lock();
    let mut rt = runtime();
    finish_apps(&mut rt, 200, APPS);
    // A retryable failure (401) with no settled state yet offers Retry and
    // leaves the sidecar badge unknown.
    finish_google(&mut rt, google_from(401, "{}"));
    let tree = rt.accessibility_json();
    assert_eq!(
        name(&tree, GOOGLE_STATUS),
        Some(t("settings.connectorsGoogleStatusFailed"))
    );
    assert_eq!(
        name(&tree, "connector-status-label-1"),
        Some(t("settings.connectorsUnknownStatus"))
    );
    assert_eq!(name(&tree, GOOGLE_RETRY), Some(t("settings.connectorsGoogleRetry")));

    // Clicking parks focus on the Google announcement while loading.
    rt.click(GOOGLE_RETRY);
    rt.frame(0.);
    assert_eq!(focused_key(&rt).as_deref(), Some(GOOGLE_STATUS));
    assert_eq!(
        rt.state.settings.connectors.google_status,
        GooglePhase::Loading
    );
    // A second press while loading is a no-op.
    let request = rt.state.settings.connectors.google_request;
    rt.update(retry_google);
    rt.frame(0.);
    assert_eq!(rt.state.settings.connectors.google_request, request);

    // Success keeps the control mounted as Refresh and settles back to it.
    finish_google(&mut rt, google_from(200, GOOGLE_CONNECTED));
    rt.frame(0.);
    assert_eq!(focused_key(&rt).as_deref(), Some(GOOGLE_RETRY));
    let tree = rt.accessibility_json();
    assert_eq!(
        name(&tree, GOOGLE_STATUS),
        Some(t("settings.connectorsGoogleStatusConnected"))
    );
    assert_eq!(
        name(&tree, "connector-status-label-1"),
        Some(t("search.status.connected"))
    );

    // A failing Refresh retains the settled Connected badge and label Retry.
    rt.click(GOOGLE_RETRY);
    rt.frame(0.);
    finish_google(&mut rt, GoogleOutcome::Error);
    rt.frame(0.);
    assert_eq!(focused_key(&rt).as_deref(), Some(GOOGLE_RETRY));
    let tree = rt.accessibility_json();
    assert_eq!(name(&tree, GOOGLE_RETRY), Some(t("settings.connectorsGoogleRetry")));
    assert_eq!(
        name(&tree, "connector-status-label-1"),
        Some(t("search.status.connected"))
    );
    assert_eq!(
        rt.state.settings.connectors.google_state,
        Some(GoogleState::Connected)
    );

    // Focus the user moved elsewhere meanwhile is never stolen by a settle.
    rt.click(GOOGLE_RETRY);
    rt.frame(0.);
    rt.update(|_, tx| tx.focus(heading_key(), true));
    rt.frame(0.);
    finish_google(&mut rt, google_from(200, GOOGLE_DISCONNECTED));
    rt.frame(0.);
    assert_eq!(focused_key(&rt).as_deref(), Some(heading_key()));
}

#[test]
fn terminal_google_phases_retain_state_and_offer_no_retry() {
    let _locale = crate::i18n::locale_lock();
    for (status, outcome, phase, announcement) in [
        (
            403,
            google_from(403, r#"{"error":{"code":"forbidden"}}"#),
            GooglePhase::Forbidden,
            "settings.connectorsGoogleStatusForbidden",
        ),
        (
            501,
            google_from(501, r#"{"error":{"code":"unsupported"}}"#),
            GooglePhase::Unsupported,
            "settings.connectorsGoogleStatusUnsupported",
        ),
    ] {
        assert_eq!(outcome, match phase {
            GooglePhase::Forbidden => GoogleOutcome::Forbidden,
            _ => GoogleOutcome::Unsupported,
        });
        let mut rt = runtime();
        finish_apps(&mut rt, 200, APPS);
        finish_google(&mut rt, GoogleOutcome::Error);
        rt.click(GOOGLE_RETRY);
        rt.frame(0.);
        finish_google(&mut rt, google_from(200, GOOGLE_CONNECTED));
        rt.frame(0.);
        assert_eq!(
            name(&rt.accessibility_json(), GOOGLE_RETRY),
            Some(t("settings.connectorsGoogleRefresh"))
        );

        rt.click(GOOGLE_RETRY);
        rt.frame(0.);
        finish_google(&mut rt, outcome);
        rt.frame(0.);
        let s = &rt.state.settings.connectors;
        assert_eq!(s.google_status, phase, "{status}");
        assert_eq!(s.google_action, None, "{status}");
        assert_eq!(s.google_state, Some(GoogleState::Connected), "{status}");
        assert!(s.start_google().is_none(), "{status} must not re-arm");
        let tree = rt.accessibility_json();
        assert_eq!(name(&tree, GOOGLE_STATUS), Some(t(announcement)), "{status}");
        assert!(find(&tree, "key", GOOGLE_RETRY).is_none(), "{status}");
        assert_eq!(
            name(&tree, "connector-status-label-1"),
            Some(t("search.status.connected")),
            "{status} retains the settled badge"
        );

        // The apps Retry reloads apps but must not restart a terminal
        // Google read.
        let google_request = s.google_request;
        show(&mut rt, |s| s.apps = AppsLoad::Error);
        rt.update(retry);
        rt.frame(0.);
        let s = &rt.state.settings.connectors;
        assert_eq!(s.apps, AppsLoad::Loading);
        assert_eq!(s.google_request, google_request, "{status}");
        assert_eq!(s.google_status, phase, "{status}");
    }
}

#[test]
fn apps_retry_parks_on_status_and_settles_displaced_only() {
    let _locale = crate::i18n::locale_lock();
    let mut rt = runtime();
    finish_google(&mut rt, google_from(200, GOOGLE_CONNECTED));
    finish_apps(&mut rt, 500, "{}");
    let tree = rt.accessibility_json();
    node(&tree, RETRY);
    assert_eq!(
        name(&tree, GOOGLE_STATUS),
        Some(t("settings.connectorsGoogleStatusConnected"))
    );

    // Retry parks on the apps status and restarts both reads while the last
    // Google state is retained.
    rt.update(retry);
    rt.frame(0.);
    assert_eq!(focused_key(&rt).as_deref(), Some(STATUS));
    node(&rt.accessibility_json(), "connectors-loading-copy");
    let s = &rt.state.settings.connectors;
    assert_eq!(s.google_status, GooglePhase::Loading);
    assert_eq!(s.google_state, Some(GoogleState::Connected));
    // A second press while loading is a no-op.
    let request = s.apps_request;
    rt.update(retry);
    rt.frame(0.);
    assert_eq!(rt.state.settings.connectors.apps_request, request);

    // Apps success settles parked focus to the heading even while the Google
    // read is still in flight; its later failure retains Connected.
    finish_apps(&mut rt, 200, APPS);
    assert_eq!(focused_key(&rt).as_deref(), Some(heading_key()));
    finish_google(&mut rt, GoogleOutcome::Error);
    let s = &rt.state.settings.connectors;
    assert_eq!(s.google_state, Some(GoogleState::Connected));
    assert_eq!(s.google_action, Some(GoogleAction::Retry));

    // A retry that fails again settles parked focus back to Retry...
    show(&mut rt, |s| s.apps = AppsLoad::Error);
    rt.update(retry);
    rt.frame(0.);
    assert_eq!(focused_key(&rt).as_deref(), Some(STATUS));
    finish_apps(&mut rt, 500, "{}");
    assert_eq!(focused_key(&rt).as_deref(), Some(RETRY));

    // ...but only displaced focus: the user tabbing to the heading mid-retry
    // keeps it.
    rt.update(retry);
    rt.frame(0.);
    rt.update(|_, tx| tx.focus(heading_key(), true));
    rt.frame(0.);
    finish_apps(&mut rt, 500, "{}");
    assert_eq!(focused_key(&rt).as_deref(), Some(heading_key()));
}

#[test]
fn enter_resets_and_stale_finishes_are_rejected() {
    let _locale = crate::i18n::locale_lock();
    let mut rt = ready_runtime(GOOGLE_CONNECTED);
    let (old_apps, old_google) = {
        let s = &rt.state.settings.connectors;
        (s.apps_request, s.google_request)
    };
    let tree = show(&mut rt, |s| s.enter());
    let s = &rt.state.settings.connectors;
    assert_eq!(s.apps, AppsLoad::Loading);
    assert_eq!(s.google_status, GooglePhase::Loading);
    assert_eq!(s.google_state, None);
    assert_eq!(s.google_action, None);
    assert_eq!(
        name(&tree, GOOGLE_STATUS),
        Some(t("settings.connectorsGoogleChecking"))
    );

    let data = apps_from(200, APPS).expect("valid apps payload");
    rt.update(move |state, tx| {
        let s = &mut state.settings.connectors;
        assert!(s.start_apps().is_some());
        assert!(s.start_apps().is_none(), "armed once per request");
        assert!(!s.finish_apps(old_apps, Some(data.clone()), tx), "stale apps finish");
        assert_eq!(s.apps, AppsLoad::Loading);
        assert!(s.finish_apps(s.apps_request, Some(data), tx));
        assert!(!s.finish_apps(s.apps_request, None, tx), "already finished");

        assert!(s.start_google().is_some());
        assert!(!s.finish_google(
            old_google,
            GoogleOutcome::Ready(GoogleState::Connected),
            tx
        ));
        assert_eq!(s.google_state, None);
        assert!(s.finish_google(
            s.google_request,
            GoogleOutcome::Ready(GoogleState::Disconnected),
            tx
        ));
    });
    rt.frame(1. / 60.);
    node(&rt.accessibility_json(), "connectors-list");
}
