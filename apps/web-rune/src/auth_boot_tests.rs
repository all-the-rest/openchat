use super::*;

fn verified() -> Phase {
    response(200, r#"{"user":"a","role":"admin"}"#)
}

#[test]
fn scoped_boot_title_tracks_probe_failure_and_retry_without_route_content() {
    let mut rt = runtime();
    rt.update(|s, _| {
        s.prefs_mut().locale = "de".into();
        start(s, "/c/private".into());
    });
    let title = |key| i18n::text_in(i18n::locale_index("de"), i18n::key(key));
    assert_eq!(boot_title(&rt.state), title("app.loading"));
    rt.update(|s, tx| {
        assert!(s.auth.settle(true, Phase::Failed));
        route(s, "/c/private", tx, true);
    });
    assert_eq!(boot_title(&rt.state), title("auth.bootFailed"));
    rt.update(retry);
    assert_eq!(boot_title(&rt.state), title("app.loading"));
}

#[test]
fn public_and_protected_truth_table() {
    for phase in [
        Phase::Unknown,
        Phase::Loading,
        Phase::Failed,
        Phase::Departing,
    ] {
        let b = Boot {
            phase,
            ..Default::default()
        };
        for path in [
            "/",
            "/apps",
            "/login",
            "/accept-invite",
            "/share",
            "/shared/token",
        ] {
            assert!(matches!(b.decide(path, None), Handoff::Wait));
        }
    }
    let mut b = Boot {
        phase: response(401, "{}"),
        ..Default::default()
    };
    assert!(matches!(b.decide("/login", None), Handoff::Enter));
    assert!(matches!(b.decide("/apps", None), Handoff::Login(_)));
    for phase in [Phase::Anonymous(false), Phase::Anonymous(true), verified()] {
        b.phase = phase;
        assert!(matches!(b.decide("/accept-invite#x", None), Handoff::Enter));
        assert!(matches!(b.decide("/shared/t", None), Handoff::SharedChat));
    }
    assert!(matches!(b.decide("/apps", None), Handoff::Enter));
    assert!(matches!(b.decide("/login", None), Handoff::Return(t) if t=="/"));
    b.phase = response(401, r#"{"error":{"code":"identity_required"}}"#);
    assert!(matches!(b.decide("/", None), Handoff::Header));
    assert!(b.header());
    assert!(crate::palette::protected(&Route::Share));
    assert!(matches!(b.decide("/share", None), Handoff::Header));
}

#[test]
fn login_round_trip_preserves_query_fragment_and_exact_callback_only() {
    let mut b = Boot {
        phase: Phase::Anonymous(false),
        ..Default::default()
    };
    let path = "/settings/agents?foo=1#custom-rules";
    let Handoff::Login(from) = b.decide(path, None) else {
        panic!()
    };
    b.phase = verified();
    assert!(matches!(b.decide("/login", from.as_deref()), Handoff::Return(t) if t==path));
    let Handoff::Return(t) = b.decide(
        "/login?from=%2Fapi%2Fauth%2Fgoogle%2Fcallback%3Fcode%3Dx%26state%3Dy",
        None,
    ) else {
        panic!()
    };
    assert_eq!(t, "/api/auth/google/callback?code=x&state=y");
    assert!(login_screen::is_google_callback_return(&t));
    for bad in [
        "//host",
        "https://host",
        "/\\host",
        "/%2Fhost",
        "/%255chost",
        "/%09/host",
        "/login",
    ] {
        assert!(matches!(b.decide("/login",Some(bad)),Handoff::Return(t) if t=="/"));
    }
    assert_eq!(
        login_screen::return_to_from_url("/login#x?from=/apps"),
        None
    );
    assert_eq!(
        login_screen::return_to_from_url("/login?from=/apps?google=ok"),
        Some("/apps?google=ok".into())
    );
}

#[test]
fn one_probe_per_attempt_retry_and_identity_fence() {
    let mut s = AppState::default();
    s.auth.phase = Phase::Unknown;
    let ticket = s.settings.role_ticket();
    assert!(s.auth.begin());
    assert!(!s.auth.begin());
    assert!(s.auth.settle(true, response(503, "{}")));
    assert!(matches!(s.auth.phase, Phase::Failed));
    assert!(s.auth.begin());
    crate::history::identity_boundary(&mut s);
    assert!(
        !s.auth
            .settle(s.settings.role_ticket() == ticket, verified())
    );
    assert!(
        !s.auth
            .settle(s.settings.role_ticket() == ticket, Phase::Failed)
    );
    assert!(matches!(s.auth.phase, Phase::Loading));
    assert!(s.auth.settle(true, verified()));
    assert_eq!(s.auth.user(), Some("a"));
    assert!(!s.auth.begin());
    assert!(matches!(response(200, "{}"), Phase::Failed));
}

#[test]
fn pre_shell_has_one_announcement_and_no_protected_or_password_content() {
    fn live_nodes(node: &rune::rune_json::Value) -> usize {
        // Rune adds its own empty, unkeyed Tx::announce sink beside the app.
        // Count all application live regions, including empty keyed ones.
        if node.get("key").is_none()
            && node.get("name").is_none()
            && node.get("role").and_then(|v| v.as_str()) == Some("status")
            && node.get("children").is_none()
        {
            return 0;
        }
        let live = node.get("states").is_some_and(|states| {
            let states = states.to_string();
            states.contains("live-polite") || states.contains("live-assertive")
        });
        let children = node
            .get("children")
            .and_then(|v| v.as_array())
            .unwrap_or_default();
        usize::from(live) + children.iter().map(live_nodes).sum::<usize>()
    }
    let mut rt = runtime();
    for (i, phase) in [Phase::Unknown, Phase::Loading, Phase::Failed]
        .into_iter()
        .enumerate()
    {
        rt.update(move |s, _| s.auth.phase = phase);
        rt.frame(i as f64 / 60.);
        let tree = rt.accessibility_json().to_string();
        assert!(!tree.contains("session-history") && !tree.contains("login-email"));
        assert_eq!(tree.contains("boot-status"), i != 2);
        assert_eq!(tree.contains("boot-retry"), i == 2);
        assert_eq!(tree.contains("alert"), i == 2);
        assert_eq!(live_nodes(&rt.accessibility_json()), 1, "{tree}");
    }
    rt.update(retry);
    assert!(matches!(rt.state.auth.phase, Phase::Loading));
    rt.update(|s, tx| {
        s.auth.phase = verified();
        route(s, "/", tx, true);
        // Settled history: no independent loading/empty-list status messages.
        let session = crate::history::Session {
            id: "s1".into(),
            title: "Session".into(),
            ..Default::default()
        };
        assert!(s.history.finish(
            s.history.generation,
            &s.route,
            Some(vec![session]),
            Some(vec![]),
        ));
    });
    rt.frame(0.1);
    let tree = rt.accessibility_json().to_string();
    assert!(!tree.contains("boot-status") && !tree.contains("boot-error"));
    assert_eq!(live_nodes(&rt.accessibility_json()), 1, "{tree}");
}
fn runtime() -> rune::Runtime<AppState> {
    rune::App::new(crate::app::spec()).headless_runtime((390., 760.), rune::Env::new(true, 1.))
}

fn bounce(s: &mut AppState, tx: &mut Tx, path: &str) {
    s.auth.phase = response(401, "{}");
    route(s, path, tx, true);
    assert!(s.route == Route::Login);
    assert_eq!(s.login_return_to.as_deref(), Some(path));
}

fn complete(s: &mut AppState, tx: &mut Tx, phase: Phase) {
    crate::history::identity_boundary(s);
    let url = submit_entry(s, tx);
    s.auth.phase = Phase::Loading;
    assert!(s.auth.settle(true, phase));
    route(s, &url, tx, true);
}

#[test]
fn share_waits_for_login_and_preserves_verbatim_payload() {
    runtime().update(|s, tx| {
        let path = "/share?text=private%20message&url=https%3A%2F%2Fexample.test";
        bounce(s, tx, path);
        assert!(s.share.announcement(s).is_none());
        complete(s, tx, verified());
        // The landing consumer now handles the verbatim return after verification.
        assert!(s.route == Route::Home);
        assert!(s.share.announcement(s).is_none() && s.login_return_to.is_none());
        assert!(s.chat.landing_edit().text.is_empty()); // no hint in this host
    });
}

#[test]
fn invitation_consumes_the_login_return_or_an_explicit_invite_target() {
    for (invite, target) in [
        ("/accept-invite#token=x", "/apps"),
        ("/accept-invite?from=%2Ftasks#token=x", "/tasks"),
    ] {
        runtime().update(|s, tx| {
            bounce(s, tx, "/apps");
            route(s, invite, tx, false);
            assert!(s.route == Route::AcceptInvite);
            complete(s, tx, verified());
            assert_eq!(s.path, target);
            assert!(s.login_return_to.is_none());
        });
    }
}

#[test]
fn cold_forms_stay_hidden_on_probe_failure_until_retry_resolves_mode() {
    for (url, field) in [
        ("/login", "login-email"),
        ("/accept-invite#token=x", "accept-invite-email"),
    ] {
        let mut rt = runtime();
        rt.update(|s, _| {
            assert!(!cold_entry(s, url));
            s.auth.pending = url.into();
            assert!(s.auth.begin());
        });
        rt.frame(0.);
        let tree = rt.accessibility_json().to_string();
        assert!(tree.contains("boot-status") && !tree.contains(field));
        rt.update(|s, tx| {
            assert!(s.auth.settle(true, response(503, "{}")));
            let path = std::mem::take(&mut s.auth.pending);
            route(s, &path, tx, true);
            assert!(matches!(s.auth.phase, Phase::Failed));
            assert_eq!(s.auth.pending, url);
        });
        rt.frame(0.016);
        let tree = rt.accessibility_json().to_string();
        assert!(tree.contains("boot-error") && tree.contains("boot-retry"));
        assert!(!tree.contains("login-email") && !tree.contains("accept-invite-email"));
        rt.update(retry);
        rt.frame(0.032);
        assert!(!rt.accessibility_json().to_string().contains(field));
        rt.update(|s, tx| {
            assert!(s.auth.settle(true, response(401, "{}")));
            let path = std::mem::take(&mut s.auth.pending);
            route(s, &path, tx, true);
        });
        rt.frame(0.048);
        assert!(rt.accessibility_json().to_string().contains(field));
    }
}

#[test]
fn cold_shared_exit_fences_fetch_even_when_auth_defers_entry() {
    use crate::{bridge::FetchResponse, shared_screen::Phase as Screen};
    let success = || Ok(FetchResponse {
        status: 200,
        retry_after: None,
        body: r#"{"title":"Private A","expiresAt":42,"messages":[]}"#.into(),
    });
    for probe_first in [false, true] {
        for failed_probe in [false, true] {
            let mut rt = runtime();
            rt.update(|s, tx| {
                assert!(cold_entry(s, "/shared/A"));
                let old = s.shared.ticket().unwrap();
                route(s, "/", tx, false);
                assert!(matches!(s.auth.phase, Phase::Loading));
                assert_eq!(s.auth.pending, "/");
                assert_eq!(s.shared.ticket(), None);
                let stale = |s: &mut AppState| {
                    assert!(!s.shared.apply_result(old, success()));
                    assert!(!s.shared.apply_result(old, Err("offline".into())));
                    assert!(matches!(s.shared.phase, Screen::Loading));
                };
                if !probe_first {
                    stale(s);
                }
                assert!(s.auth.settle(true, if failed_probe { Phase::Failed } else { verified() }));
                let url = std::mem::take(&mut s.auth.pending);
                route(s, &url, tx, true);
                if probe_first {
                    stale(s);
                }
                route(s, "/shared/A", tx, false);
                let fresh = s.shared.ticket().unwrap();
                assert_ne!(fresh, old);
                stale(s);
                assert_eq!(s.entry_title(), s.route_title());
                assert!(s.shared.apply_result(fresh, success()));
                assert_eq!(s.entry_title(), "Private A");
            });
        }
    }
}

#[test]
fn failed_public_shared_exit_fences_pending_and_drops_ready_before_retry() {
    use crate::{bridge::FetchResponse, shared_screen::Phase as Screen};
    let success = || Ok(FetchResponse {
        status: 200,
        retry_after: None,
        body: r#"{"title":"Private A","expiresAt":42,"messages":[{"id":"1","role":"user","text":"Secret"}]}"#.into(),
    });
    for ready in [false, true] {
        let mut rt = runtime();
        rt.update(|s, tx| {
            assert!(cold_entry(s, "/shared/A"));
            route(s, "/", tx, false);
            assert!(s.auth.settle(true, Phase::Failed));
            let url = std::mem::take(&mut s.auth.pending);
            route(s, &url, tx, true);
            assert!(matches!(s.auth.phase, Phase::Failed));

            route(s, "/shared/A", tx, false);
            assert!(matches!(s.auth.phase, Phase::FailedPublic));
            let old = s.shared.ticket().unwrap();
            if ready {
                assert!(s.shared.apply_result(old, success()));
                assert_eq!(s.entry_title(), "Private A");
            }
            route(s, "/", tx, false);
            assert!(matches!(s.auth.phase, Phase::Failed));
            assert_eq!(s.auth.pending, "/");
            assert!(!matches!(s.route, Route::SharedChat(_)));
            assert_eq!(s.shared.ticket(), None);
            assert!(!s.shared.apply_result(old, success()));
            assert!(!s.shared.apply_result(old, Err("offline".into())));
            assert!(matches!(s.shared.phase, Screen::Loading));
            assert_ne!(s.entry_title(), "Private A");

            route(s, "/shared/A", tx, false);
            let fresh = s.shared.ticket().unwrap();
            assert_ne!(fresh, old);
            assert!(!s.shared.apply_result(old, success()));
            assert!(!s.shared.apply_result(old, Err("offline".into())));
            assert!(matches!(s.shared.phase, Screen::Loading));
            assert_eq!(s.entry_title(), s.route_title());
            assert!(s.shared.apply_result(fresh, success()));
        });
    }
}

#[test]
fn cold_shared_exit_drops_settled_payload_before_probe() {
    let mut rt = runtime();
    rt.update(|s, tx| {
        assert!(cold_entry(s, "/shared/A"));
        let ticket = s.shared.ticket().unwrap();
        assert!(s.shared.apply_result(ticket, Ok(crate::bridge::FetchResponse {
            status: 200,
            retry_after: None,
            body: r#"{"title":"Private A","expiresAt":42,"messages":[]}"#.into(),
        })));
        assert_eq!(s.entry_title(), "Private A");
        route(s, "/", tx, false);
        assert!(matches!(s.shared.phase, crate::shared_screen::Phase::Loading));
        assert_ne!(s.entry_title(), "Private A");
    });
}

#[test]
fn cold_shared_chat_skips_probe_and_cannot_be_blocked_by_a_503() {
    let mut rt = runtime();
    rt.update(|s, _| {
        assert!(cold_entry(s, "/shared/token"));
        assert!(!s.auth.begin());
        assert!(!s.auth.settle(true, response(503, "{}")));
        assert!(matches!(s.route, Route::SharedChat(_)) && !s.auth.blocked());
    });
    rt.frame(0.);
    let tree = rt.accessibility_json().to_string();
    assert!(tree.contains("shared-screen") && !tree.contains("boot-retry"));
}

#[test]
fn failed_probe_does_not_trap_public_history_and_retry_enters_latest_destination() {
    let mut rt = runtime();
    rt.update(|s, tx| {
        s.auth.phase = response(503, "{}");
        route(s, "/apps", tx, true);
        assert!(s.auth.blocked());
        for path in ["/login", "/accept-invite#token=x", "/shared/token"] {
            route(s, path, tx, false);
            assert!(!s.auth.blocked());
            assert!(s.route == route_for_path(path));
        }
    });
    rt.frame(0.);
    assert!(!rt.accessibility_json().to_string().contains("boot-retry"));
    rt.update(|s, tx| route(s, "/tasks", tx, false));
    rt.frame(0.016);
    assert!(rt.accessibility_json().to_string().contains("boot-retry"));
    rt.update(|s, tx| {
        retry(s, tx);
        assert!(s.auth.settle(true, verified()));
        let path = std::mem::take(&mut s.auth.pending);
        route(s, &path, tx, true);
        assert!(s.route == Route::Tasks && !s.auth.blocked());
    });
}

#[test]
fn anonymous_reverification_preserves_fragment_until_verified_return() {
    runtime().update(|s, tx| {
        let path = "/settings/agents#custom-rules";
        bounce(s, tx, path);
        complete(s, tx, response(401, "{}"));
        assert!(s.route == Route::Login);
        assert_eq!(s.login_return_to.as_deref(), Some(path));
        complete(s, tx, verified());
        assert_eq!(s.path, "/settings/agents");
        assert!(crate::app::rules_arrival_focus(s, tx));
        assert!(s.login_return_to.is_none());
    });
    runtime().update(|s, tx| {
        bounce(s, tx, "/apps");
        route(s, "/login?from=", tx, false);
        assert_eq!(s.login_return_to.as_deref(), Some("/apps"));
        route(s, "/login?from=%2Ftasks", tx, false);
        complete(s, tx, verified());
        assert_eq!(s.path, "/tasks");
    });
}
