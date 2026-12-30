use super::*;
use rune::{Env, Runtime};
use tear_pbt::prelude::*;
const ONE: &str = r#"{"requests":[{"id":"a/b","sessionID":"c+d","tool":"read","resources":["file",false],"createdAt":1000,"expiresAt":5000}],"handoffsSupported":true,"handoffs":[{"sessionID":"d","id":"other","detail":{"a":1}}]}"#;
const EMPTY: &str = r#"{"requests":[]}"#;
fn loaded() -> Store {
    let mut s = Store::default();
    s.reload();
    s.finish(0, normalize(ONE));
    s
}
fn first(s: &Store) -> Id {
    s.data.as_ref().unwrap().requests[0].id.clone()
}
#[test]
fn malformed_and_partial() {
    for input in ["junk", "null", "[]", "{}", r#"{"requests":{}}"#] {
        assert!(normalize(input).is_none())
    }
    let mut s = loaded();
    let q = s.data.as_ref().unwrap();
    assert_eq!(q.requests[0].resources, ["file"]);
    assert_eq!(q.handoffs[0].action, r#"{"a":1}"#);
    s.reload();
    s.finish(0, None);
    assert!(s.failed && s.data.is_some());
    s.reload();
    s.finish(
        0,
        normalize(r#"{"requests":[null,{}, {"sessionID":"s","id":"x"}],"sessionsFailed":1}"#),
    );
    let q = s.data.as_ref().unwrap();
    assert!(q.partial && q.requests.is_empty());
    assert_eq!(s.announcement, q.badge());
}
#[test]
fn request_and_age() {
    let _locale = crate::i18n::locale_lock();
    let s = loaded();
    let r = &s.data.as_ref().unwrap().requests[0];
    let req = r.id.request(Choice::Deny);
    assert_eq!(req.url, "/api/sessions/c%2Bd/permissions/a%2Fb");
    assert_eq!(req.body.as_deref(), Some(r#"{"decision":"deny"}"#));
    assert_eq!(relative_unit(-1500.), (-1., "second"));
    assert_eq!(relative_unit(60_000.), (1., "minute"));
    assert!(
        r.age(5000., |_| "age".into())
            .ends_with(t("approvals.requestExpired"))
    );
    assert!(r.age(2000., |d| d.to_string()).contains("3000"));
}
#[test]
fn failure_restores_invoker_success_targets_next_then_heading() {
    let mut s = loaded();
    let id = first(&s);
    let p = s.begin(&id, Choice::Always).unwrap();
    assert!(s.begin(&id, Choice::Once).is_none());
    s.answered(p, Some(t("approvals.decisionFailed").into()));
    s.reload();
    assert_eq!(
        s.finish(0, normalize(ONE)),
        Some(id.key("approval-allow-always"))
    );
    assert!(s.errors.contains_key(&id) && s.announcement.is_empty());
    let p = s.begin(&id, Choice::Deny).unwrap();
    let outcome = p.outcome.clone();
    s.answered(p, None);
    s.reload();
    let mut q = normalize(ONE).unwrap();
    q.requests.clear();
    let next = q.handoffs[0].id.clone();
    assert_eq!(s.finish(0, Some(q)), Some(next.key("handoff-mark-handled")));
    assert!(s.advance());
    assert_eq!(s.announcement, outcome);
    let p = s.begin(&next, Choice::Handled).unwrap();
    s.answered(p, None);
    s.reload();
    assert_eq!(
        s.finish(0, normalize(EMPTY)).as_deref(),
        Some("approvals-heading")
    );
}
#[test]
fn identity_reset_rejects_stale_load() {
    let mut s = AppState::from_url("/approvals");
    let old = s.approvals.reload().unwrap();
    crate::history::identity_boundary(&mut s);
    s.approvals.reload();
    s.approvals.finish(old, normalize(ONE));
    assert!(s.approvals.data.is_none() && s.approvals.flight);
}
#[test]
fn native_accessibility() {
    let _locale = crate::i18n::locale_lock();
    let mut s = AppState::from_url("/approvals");
    s.approvals = loaded();
    let mut rt = Runtime::new(s, crate::app::view, (1280., 900.), Env::new(false, 1.));
    rt.frame(0.);
    let tree = rt.accessibility_json().to_string();
    for k in ["approvals-heading", "approvals-status", "nav-approvals"] {
        assert!(
            rt.elements().iter().any(|e| e.key.as_deref() == Some(k)),
            "{k}"
        );
    }
    let r = &rt.state.approvals.data.as_ref().unwrap().requests[0];
    assert!(tree.contains(&r.context("approvals.denyFor")));
    for id in [
        "approval-request",
        "approval-request-age",
        "approval-standing-rule",
        "approval-once-choice",
        "approval-always-choice",
        "approval-deny-choice",
        "approval-allow-once",
        "approval-allow-always",
        "approval-deny",
        "approval-handoff",
        "handoff-mark-handled",
        "nav-approvals-badge",
    ] {
        assert!(
            rt.elements()
                .iter()
                .any(|e| e.test_id.as_deref() == Some(id)),
            "{id}"
        );
    }
    let id = r.id.clone();
    let _ = rt.accessibility_action(&id.key("approval-deny"), rune::a11y::Action::Click, None);
    rt.frame(1. / 60.);
    assert!(rt.state.approvals.busy.contains_key(&id));
    assert!(
        rt.elements()
            .iter()
            .any(|e| e.focused && e.key.as_deref() == Some("approvals-status"))
    );
}
#[tear_pbt::test]
fn overlapping_reloads_settle_decision_exactly_once() {
    property(gens::usize_range(0..=255), |_cx, bits| {
        let mut s = loaded();
        let id = first(&s);
        let p = s.begin(&id, Choice::Once).unwrap();
        s.answered(p, None);
        s.reload();
        let mut settlements = 0;
        for i in 0..8 {
            if bits & (1 << i) != 0 {
                s.reload();
            } else {
                let queued = s.queued;
                settlements += usize::from(s.finish(0, normalize(ONE)).is_some());
                if queued {
                    s.reload();
                }
            }
        }
        while s.flight {
            let queued = s.queued;
            settlements += usize::from(s.finish(0, normalize(ONE)).is_some());
            if queued {
                s.reload();
            }
        }
        prop_assert!(settlements == 1 && s.busy.is_empty() && first(&s) == id);
    })
    .id("overlapping_reloads_settle_decision_exactly_once")
    .check();
}

const TWO: &str = r#"{"requests":[{"id":"other","sessionID":"c+d","tool":"read"},{"id":"a/b","sessionID":"c+d","tool":"read"}]}"#;
#[test]
fn identical_denials_each_follow_their_count_frame() {
    let mut s = Store {
        data: normalize(TWO),
        ..Default::default()
    };
    let mut frames = vec![];
    let denial = s.data.as_ref().unwrap().requests[0].context(Choice::Deny.outcome());
    for body in [ONE, EMPTY] {
        let p = s.begin(&first(&s), Choice::Deny).unwrap();
        s.answered(p, None);
        s.reload();
        s.finish(0, normalize(body));
        frames.push(s.announcement.clone());
        while s.advance() {
            frames.push(s.announcement.clone());
        }
    }
    assert_eq!(
        frames,
        [
            count("approvals.badge", 1),
            denial.clone(),
            count("approvals.badge", 0),
            denial
        ]
    );
}
#[test]
fn concurrent_outcomes_have_distinct_live_transitions() {
    let mut s = Store {
        data: normalize(TWO),
        ..Default::default()
    };
    let second = s.data.as_ref().unwrap().requests[1].id.clone();
    let a = s.begin(&first(&s), Choice::Deny).unwrap();
    let b = s.begin(&second, Choice::Deny).unwrap();
    let denial = a.outcome.clone();
    s.answered(a, None);
    s.reload();
    s.answered(b, None);
    s.reload();
    s.finish(0, normalize(EMPTY));
    assert_eq!(s.announcement, count("approvals.badge", 0));
    s.reload();
    s.finish(0, normalize(EMPTY));
    for expected in [denial.as_str(), "", denial.as_str()] {
        assert!(s.advance());
        assert_eq!(s.announcement, expected);
    }
    assert!(!s.advance());
}
#[test]
fn failure_visible_before_refresh_and_retry_supersedes_focus() {
    let mut s = loaded();
    let id = first(&s);
    let p = s.begin(&id, Choice::Deny).unwrap();
    let error = fmt("api.tooManySeconds", &[("seconds", Arg::Int(31))]);
    s.answered(p, Some(error.clone()));
    s.reload();
    assert!(s.flight && !s.busy.contains_key(&id));
    assert_eq!(s.errors.get(&id), Some(&error));
    let retry = s.begin(&id, Choice::Once).unwrap();
    assert!(!s.errors.contains_key(&id));
    assert_eq!(s.finish(0, normalize(ONE)), None);
    assert!(s.busy.contains_key(&id));
    s.answered(retry, None);
    s.reload();
    assert!(s.busy.contains_key(&id));
    assert_eq!(
        s.finish(0, normalize(EMPTY)).as_deref(),
        Some("approvals-heading")
    );
}

#[test]
fn narrow_drawer_keeps_each_concurrent_denial_in_the_live_tree() {
    let _locale = crate::i18n::locale_lock();
    fn status(node: &Value) -> Option<&Value> {
        if node.get("key").and_then(Value::as_str) == Some("approvals-status") {
            return Some(node);
        }
        node.get("children")?.as_array()?.iter().find_map(status)
    }
    fn check(rt: &mut Runtime<AppState>, expected: &str) {
        rt.frame(1. / 60.);
        let tree = rt.accessibility_json();
        let live = status(&tree).expect("mounted live region");
        assert_eq!(
            live.get("name").and_then(Value::as_str).unwrap_or_default(),
            expected
        );
        assert_eq!(
            rt.elements()
                .iter()
                .filter(|e| e.key.as_deref() == Some("approvals-status"))
                .count(),
            1
        );
    }
    let mut app = AppState::from_url("/approvals");
    let s = &mut app.approvals;
    s.data = normalize(TWO);
    let second = s.data.as_ref().unwrap().requests[1].id.clone();
    let a = s.begin(&first(s), Choice::Deny).unwrap();
    let b = s.begin(&second, Choice::Deny).unwrap();
    let denial = a.outcome.clone();
    s.answered(a, None);
    s.reload();
    s.answered(b, None);
    s.reload();
    let mut rt = Runtime::new(app, crate::app::view, (320., 700.), Env::new(false, 1.));
    check(&mut rt, "");
    let _ = rt.accessibility_action("session-toggle", rune::a11y::Action::Click, None);
    check(&mut rt, "");
    let tree = rt.accessibility_json().to_string();
    assert!(tree.contains("session-history") && !tree.contains("approvals-heading"));
    rt.update(|app, _| {
        let s = &mut app.approvals;
        s.finish(0, normalize(EMPTY));
        s.reload();
        s.finish(0, normalize(EMPTY));
    });
    check(&mut rt, &count("approvals.badge", 0));
    for expected in [denial.as_str(), "", denial.as_str()] {
        rt.update(|app, _| assert!(app.approvals.advance()));
        check(&mut rt, expected);
    }
    for open in [false, true, false] {
        let _ = rt.accessibility_action("session-toggle", rune::a11y::Action::Click, None);
        check(&mut rt, &denial);
        assert_eq!(rt.state.history.narrow_open, open);
        assert!(rt.state.approvals.announcements.is_empty());
    }
}
