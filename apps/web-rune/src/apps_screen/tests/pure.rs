use super::super::google::ServerGoogle;
use super::*;

#[test]
fn endpoint_mapping_and_encoding() {
    let name = "a/b ü+";
    let enc = "a%2Fb%20%C3%BC%2B";
    for (job, method, url) in [
        (Job::Load(1), "GET", "/api/apps"),
        (
            Job::GoogleStatus {
                seq: 1,
                recheck: false,
                op: 0,
                reset: 0,
            },
            "GET",
            "/api/auth/google/status",
        ),
        (Job::GoogleLogin(1), "POST", "/api/auth/google/login-url"),
        (
            Job::GoogleDisconnect(1),
            "POST",
            "/api/auth/google/disconnect",
        ),
        (
            Job::ServerAction {
                seq: 1,
                name: name.into(),
                action: ServerAction::Connect,
            },
            "POST",
            &format!("/api/apps/{enc}/connect"),
        ),
        (
            Job::ServerAction {
                seq: 1,
                name: name.into(),
                action: ServerAction::Reconnect,
            },
            "POST",
            &format!("/api/apps/{enc}/reconnect"),
        ),
        (
            Job::DeleteServer {
                seq: 1,
                name: name.into(),
            },
            "DELETE",
            &format!("/api/apps/{enc}"),
        ),
        (
            Job::CreatedTest {
                seq: 1,
                name: name.into(),
            },
            "POST",
            &format!("/api/apps/{enc}/test"),
        ),
        (
            Job::CreatedConnect {
                seq: 1,
                name: name.into(),
            },
            "POST",
            &format!("/api/apps/{enc}/connect"),
        ),
        (
            Job::CreatedTools {
                seq: 1,
                dialog_gen: 1,
                name: name.into(),
                fallback: vec![],
            },
            "GET",
            &format!("/api/apps/{enc}/tools"),
        ),
    ] {
        let req = job.request();
        assert_eq!(req.method, method);
        assert_eq!(req.url, url);
        if method != "GET" {
            assert_eq!(req.body.as_deref(), Some("{}"), "{url}");
        } else {
            assert!(req.body.is_none(), "{url}");
        }
    }
    assert_eq!(
        Job::CreateServer {
            seq: 1,
            body: "{\"name\":\"x\"}".into()
        }
        .request()
        .body
        .as_deref(),
        Some("{\"name\":\"x\"}")
    );
}

#[test]
fn payload_parsing_fails_safe() {
    let data = apps_from(200, APPS).unwrap();
    assert!(data.available);
    assert_eq!(data.servers.len(), 5);
    assert_eq!(data.servers[0].label, "Mine");
    assert_eq!(data.servers[1].label, "broken");
    assert!(apps_from(500, APPS).is_none());
    assert!(apps_from(200, "{}").unwrap().servers.is_empty());
    assert!(!apps_from(200, "{}").unwrap().available);
    assert!(apps_from(200, r#"{"servers":{}}"#).is_none());
    assert!(apps_from(200, r#"{"servers":[{"name":""}]}"#).is_none());
    assert!(apps_from(200, r#"{"servers":[{"name":"a"},{"name":"a"}]}"#).is_none());
    assert!(apps_from(200, r#"{"servers":[{}]}"#).is_none());
    assert!(apps_from(200, "null").is_none());

    let g = google_from(200, GOOGLE_OK).unwrap();
    assert_eq!(g.state, GoogleState::Disconnected);
    let g = google_from(
        200,
        r#"{"state":"connected","account":"a@b.c","scopes":["gmail.modify","gmail.modify","x"],"recovery":"desktop_import","configuration":{"missingClient":"desktop"}}"#,
    )
    .unwrap();
    assert_eq!(g.state, GoogleState::Connected);
    assert_eq!(g.scopes, ["gmail.modify", "x"]);
    assert!(g.desktop_import && g.desktop_missing);
    assert!(google_from(200, r#"{"state":"bogus"}"#).is_none());
    assert!(google_from(200, r#"{"state":"connected","account":1}"#).is_none());
    assert!(google_from(403, GOOGLE_OK).is_none());

    assert_eq!(
        created_from(200, r#"{"name":"n","status":"disabled"}"#)
            .unwrap()
            .status,
        "disabled"
    );
    assert!(created_from(200, r#"{"name":"","status":"x"}"#).is_none());
    assert!(created_from(200, r#"{"name":"n"}"#).is_none());
    let p = probe_from(
        200,
        r#"{"status":"ready","tools":["a",1,"b"],"error":null}"#,
    )
    .unwrap();
    assert_eq!(p.tools, ["a", "b"]);
    assert!(probe_from(200, r#"{}"#).is_none());
    let tools = tools_from(
        200,
        r#"{"tools":[{"name":"t","classification":"read"},{"name":"t","classification":"write"},{"name":"u"}]}"#,
    )
    .unwrap();
    assert_eq!(tools.len(), 2);
    assert_eq!(tools[0].classification, "read");
    assert_eq!(tools[1].classification, "");
    assert!(tools_from(200, r#"{"tools":[{}]}"#).is_none());
    assert!(tools_from(200, r#"{}"#).is_none());
}

#[test]
fn row_derivations() {
    assert!(server("mine", "connected", Some("api")).user_managed());
    assert!(!server("gmail-mcp", "connected", Some("api")).user_managed());
    assert!(!server("mine", "connected", Some("host")).user_managed());
    assert!(server("openchat-calendar", "x", None).sidecar());
    assert_eq!(action_for("pending", false), Some(ServerAction::Disconnect));
    assert_eq!(action_for("disabled", true), Some(ServerAction::Connect));
    assert_eq!(action_for("disabled", false), None);
    assert_eq!(action_for("available", true), None);
    assert!(servers::probe_offered(&server("x", "needs_auth", None)));
    assert!(servers::probe_offered(&server(
        "x",
        "disabled",
        Some("api")
    )));
    assert!(!servers::probe_offered(&server(
        "x",
        "disabled",
        Some("host")
    )));
    assert_eq!(status_key("needs_auth"), Some("search.status.needsAuth"));
    assert_eq!(status_key("odd"), None);
    assert_eq!(
        scope_key("https://www.googleapis.com/auth/gmail.modify"),
        Some("apps.google.scope.gmailModify")
    );
    assert_eq!(scope_key("other"), None);
    // Sidecar suppression matrix.
    let sidecar = server("gmail-mcp", "needs_auth", None);
    let mut st = ready_state();
    assert!(servers::servers_suppress_google(&st, &sidecar)); // pending
    st.google.server_state = ServerGoogle::Known(GoogleState::Connected);
    assert!(!servers::servers_suppress_google(&st, &sidecar));
    st.google.server_state = ServerGoogle::Known(GoogleState::NeedsAuth);
    assert!(servers::servers_suppress_google(&st, &sidecar));
    st.google.server_state = ServerGoogle::Unknown;
    assert!(!servers::servers_suppress_google(&st, &sidecar));
    assert!(!servers::servers_suppress_google(
        &st,
        &server("mine", "failed", Some("api"))
    ));
}

#[test]
fn error_mapping() {
    let _locale = crate::i18n::locale_lock();
    let f = |status: u16, code: Option<&str>| Failure {
        status,
        code: code.map(str::to_owned),
        retry_after: None,
    };
    assert_eq!(
        app_action_error(&Failure::network()).key,
        "apps.error.failed"
    );
    assert_eq!(
        app_action_error(&f(401, None)).key,
        "apps.error.sessionExpired"
    );
    assert_eq!(
        app_action_error(&f(501, None)).key,
        "apps.error.unsupported"
    );
    assert_eq!(
        app_action_error(&f(404, None)).key,
        "apps.error.unknownServer"
    );
    assert_eq!(app_action_error(&f(409, None)).key, "apps.disabledNote");
    assert_eq!(app_action_error(&f(502, None)).key, "apps.error.host");
    assert_eq!(
        app_action_error(&Failure {
            status: 429,
            code: None,
            retry_after: Some(7)
        })
        .render(),
        t("apps.error.throttledAfter").replace("{seconds}", "7")
    );
    assert_eq!(app_action_error(&f(429, None)).key, "apps.error.throttled");
    assert_eq!(
        create_server_error(&f(409, None)).key,
        "apps.error.nameExists"
    );
    assert_eq!(
        remove_server_error(&f(409, None)).key,
        "apps.error.operatorManaged"
    );
    assert_eq!(probe_action_error(&f(409, None)).key, "apps.error.failed");
    assert_eq!(
        create_server_error(&f(400, None)).key,
        "apps.error.invalidServer"
    );
    assert_eq!(
        probe_notice(ServerAction::Test, "ready", "S").key,
        "apps.action.testReady"
    );
    assert_eq!(
        probe_notice(ServerAction::Test, "weird", "S").key,
        "apps.action.testFailed"
    );
    assert_eq!(
        probe_notice(ServerAction::Reconnect, "needs_auth", "S").key,
        "apps.action.reconnectNeedsAuth"
    );
    assert_eq!(
        probe_result_key(Some("timeout")),
        "apps.add.testFailedTimeout"
    );
    assert_eq!(
        probe_result_key(Some("RAW_UPSTREAM")),
        "apps.add.testFailed"
    );
    assert_eq!(callback_key(Some("denied")), "apps.google.errorDenied");
    assert_eq!(callback_key(Some("forged")), "apps.google.errorUnavailable");
    assert_eq!(callback_key(None), "apps.google.errorUnavailable");
    let parsed = failure_from(
        409,
        r#"{"error":{"code":"conflict","message":"RAW"}}"#,
        None,
    );
    assert_eq!(parsed.code.as_deref(), Some("conflict"));
    assert!(parsed.conflict());
}

#[test]
fn validation_parity() {
    let ok = validation::validate(
        "mine-1",
        "d",
        "https://example.com/x",
        AuthMode::None,
        "",
        "",
    );
    assert!(ok.iter().all(Option::is_none), "{ok:?}");
    let cases: [(&str, &str, &str, AuthMode, &str, &str, usize, &str); 13] = [
        (
            "",
            "d",
            "https://e.com",
            AuthMode::None,
            "",
            "",
            0,
            "apps.add.nameRequired",
        ),
        (
            "a__b",
            "d",
            "https://e.com",
            AuthMode::None,
            "",
            "",
            0,
            "apps.add.nameDoubleUnderscore",
        ),
        (
            "gmail-mcp",
            "d",
            "https://e.com",
            AuthMode::None,
            "",
            "",
            0,
            "apps.add.nameReserved",
        ),
        (
            "bad name",
            "d",
            "https://e.com",
            AuthMode::None,
            "",
            "",
            0,
            "apps.add.nameInvalid",
        ),
        (
            "ok",
            &"x".repeat(513),
            "https://e.com",
            AuthMode::None,
            "",
            "",
            1,
            "apps.add.descriptionTooLong",
        ),
        (
            "ok",
            "d",
            "",
            AuthMode::None,
            "",
            "",
            2,
            "apps.add.urlRequired",
        ),
        (
            "ok",
            "d",
            "http://8.8.8.8",
            AuthMode::None,
            "",
            "",
            2,
            "apps.add.urlInvalid",
        ),
        (
            "ok",
            "d",
            "http://user@127.0.0.1",
            AuthMode::None,
            "",
            "",
            2,
            "apps.add.urlInvalid",
        ),
        (
            "ok",
            "d",
            "https://e.com/#f",
            AuthMode::None,
            "",
            "",
            2,
            "apps.add.urlInvalid",
        ),
        (
            "ok",
            "d",
            "https://e.com",
            AuthMode::Header,
            "",
            "v",
            3,
            "apps.add.headerNameRequired",
        ),
        (
            "ok",
            "d",
            "https://e.com",
            AuthMode::Header,
            "Bad Name",
            "v",
            3,
            "apps.add.headerNameInvalid",
        ),
        (
            "ok",
            "d",
            "https://e.com",
            AuthMode::Bearer,
            "",
            "",
            4,
            "apps.add.authValueRequired",
        ),
        (
            "ok",
            "d",
            "https://e.com",
            AuthMode::Bearer,
            "",
            "a\u{7f}b",
            4,
            "apps.add.authValueInvalid",
        ),
    ];
    for (name, desc, url, mode, header, value, field, key) in cases {
        let errors = validation::validate(name, desc, url, mode, header, value);
        assert_eq!(errors[field], Some(key), "{name} {url}");
    }
    // React client validation reserves only the Google sidecars; the
    // email sidecar name is rejected by the contracts schema server-side.
    assert!(
        validation::validate(
            "openchat-email",
            "d",
            "https://e.com",
            AuthMode::None,
            "",
            ""
        )[0]
        .is_none()
    );
    // Bounds count UTF-16 units: 256 emoji = 512 units (ok), 257 = 514 (fail).
    let at = "🙂".repeat(256);
    let over = "🙂".repeat(257);
    assert!(validation::validate("ok", &at, "https://e.com", AuthMode::None, "", "")[1].is_none());
    assert!(
        validation::validate("ok", &over, "https://e.com", AuthMode::None, "", "")[1].is_some()
    );
    assert!(
        validation::validate(
            &"a".repeat(64),
            "d",
            "http://localhost:9",
            AuthMode::None,
            "",
            ""
        )[0]
        .is_none()
    );
    assert!(
        validation::validate(
            &"a".repeat(65),
            "d",
            "http://localhost:9",
            AuthMode::None,
            "",
            ""
        )[0]
        .is_some()
    );
    for (url, valid) in [
        ("http://127.0.0.1:8080/mcp", true),
        ("http://10.0.0.5", true),
        ("http://172.31.0.5", true),
        ("http://172.32.0.5", false),
        ("http://192.168.1.1", true),
        ("http://100.64.0.1", true),
        ("http://myhost", true),
        ("http://[::1]:8080", true),
        ("http://[fd00::1]", true),
        ("https://8.8.8.8", true),
        ("ftp://127.0.0.1", false),
        ("http://127.0.0.1:99999", false),
        ("http://010.0.0.1", false),
    ] {
        let errors = validation::validate("ok", "d", url, AuthMode::None, "", "");
        assert_eq!(errors[2].is_none(), valid, "{url}");
    }
    let body = validation::create_body(
        " n ",
        " d ",
        " https://e.com ",
        AuthMode::Header,
        " X-Key ",
        "secret",
    )
    .unwrap();
    assert_eq!(
        body,
        r#"{"name":"n","description":"d","transport":"url","url":"https://e.com","auth":{"kind":"header","name":"X-Key","value":"secret"}}"#
    );
    let body = validation::create_body("n", "  ", "https://e.com", AuthMode::None, "", "").unwrap();
    assert_eq!(
        body,
        r#"{"name":"n","transport":"url","url":"https://e.com","auth":{"kind":"none"}}"#
    );
}

#[test]
fn callback_and_strip() {
    let mut st = State::default();
    st.on_url("/apps?google=connected&code=x&keep=1#frag", true);
    assert_eq!(
        st.notice.as_ref().unwrap().key,
        "apps.google.noticeConnected"
    );
    assert_eq!(st.take_strip().as_deref(), Some("/apps?keep=1#frag"));
    st.on_url("/apps?google=error&code=denied", true); // once per visit
    assert_eq!(st.banner, None);
    let mut st = State::default();
    st.on_url("/apps?google=error&code=denied&keep=1", true);
    assert_eq!(st.banner.as_ref().unwrap().key, "apps.google.errorDenied");
    assert_eq!(st.take_strip().as_deref(), Some("/apps?keep=1"));
    let mut st = State::default();
    st.on_url("/apps?google=error&code=forged", true);
    assert_eq!(
        st.banner.as_ref().unwrap().key,
        "apps.google.errorUnavailable"
    );
    let (notice, banner, strip) = st.take_callback().unwrap();
    assert_eq!(strip, "/apps");
    let mut fresh = State::default();
    fresh.restore_callback(notice, banner, strip);
    assert!(fresh.callback_handled);
    assert_eq!(
        fresh.banner.as_ref().unwrap().key,
        "apps.google.errorUnavailable"
    );
    let mut st = State::default();
    st.on_url("/apps?other=1", true);
    assert_eq!(st.take_strip(), None);
    assert_eq!(
        url_without("/apps?google=connected", &["google", "code"]),
        "/apps"
    );
    // Encoded components read as URLSearchParams decodes them: the key
    // and the value both decode for recognition/strip decisions, while
    // kept params stay byte-faithful.
    let mut st = State::default();
    st.on_url("/apps?%67oogle=connected&code=%78&keep=%31#frag", true);
    assert_eq!(
        st.notice.as_ref().unwrap().key,
        "apps.google.noticeConnected"
    );
    assert_eq!(st.take_strip().as_deref(), Some("/apps?keep=%31#frag"));
    let mut st = State::default();
    st.on_url("/apps?google=%63onnected&keep=1", true);
    assert_eq!(
        st.notice.as_ref().unwrap().key,
        "apps.google.noticeConnected"
    );
    assert_eq!(st.take_strip().as_deref(), Some("/apps?keep=1"));
    let mut st = State::default();
    st.on_url("/apps?%67oogle=error&code=denied&keep=1", true);
    assert_eq!(st.banner.as_ref().unwrap().key, "apps.google.errorDenied");
    assert_eq!(
        url_without("/apps?%67oogle=connected&keep=a+b", &["google"]),
        "/apps?keep=a+b"
    );
}

#[test]
fn origin_from_url() {
    assert_eq!(
        browser::origin_from("https://chat.example:8443/apps?google=connected#x"),
        "https://chat.example:8443"
    );
    assert_eq!(
        browser::origin_from("http://localhost:5173/apps"),
        "http://localhost:5173"
    );
    assert_eq!(browser::origin_from("/apps"), "");
}
