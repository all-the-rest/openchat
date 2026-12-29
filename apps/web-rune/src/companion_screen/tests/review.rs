//! Review regression tests (M4-3 Astra follow-up: stale tickets,
//! fail-closed records, popover dismissal, deferred arrival focus).
use super::*;

fn settle_raw(
    s: &mut AppState,
    tx: &mut Tx,
    sessions: Vec<Session>,
    full: Option<Vec<crate::history::CompanionRecord>>,
) {
    let route = s.route.clone();
    assert!(s.history.finish_companions(
        s.history.generation,
        &route,
        Some(sessions),
        full,
    ));
    on_history_settled(s, tx);
}

/// Element snapshots keep exiting (animating-out) nodes for some frames;
/// drain until the test id really leaves the tree.
fn gone(rt: &mut Runtime<AppState>, id: &str) {
    for _ in 0..60 {
        if !has(rt, id) {
            return;
        }
        rt.frame(0.016);
    }
}

fn click_at(rt: &mut Runtime<AppState>, x: f32, y: f32) {
    rt.pointer_down(x, y);
    rt.pointer_up(x, y);
    rt.frame(0.016);
    rt.frame(0.016);
}

#[test]
fn identity_switch_stales_previous_account_tickets() {
    let mut rt = ready_companion();
    let (mut a_pets, mut a_info, mut a_act) = ((0, 0), (0, 0), (0, 0));
    rt.update(|s, _| {
        a_pets = s.companion.pets_ticket.unwrap();
        a_info = s.companion.info_ticket.unwrap();
        let t = s.companion.activity_ticket.as_ref().unwrap();
        a_act = (t.visit, t.seq);
    });
    rt.update(|s, _| crate::history::identity_boundary(s));
    rt.frame(0.016);
    rt.frame(0.016);
    let (b_pets, b_info) = (rt.state.companion.pets_ticket.unwrap(), rt.state.companion.info_ticket.unwrap());
    // Sequences never reset across the identity boundary (and visits move).
    assert!(b_pets.1 > a_pets.1 && b_info.1 > a_info.1, "seq monotonic");
    assert_ne!(b_pets.0, a_pets.0);
    // Delayed account-A completions are dropped and keep B's tickets live.
    rt.update(|s, tx| {
        assert!(!browser::complete(s, tx, FetchJob::Pets(a_pets), Some((200, PETS.into()))));
        assert!(!browser::complete(s, tx, FetchJob::Info(a_info), Some((200, "{}".into()))));
        assert!(!browser::complete(
            s,
            tx,
            FetchJob::Activity(ActivityTicket { visit: a_act.0, seq: a_act.1, silent: false }),
            Some((200, JOBS.into()))
        ));
    });
    assert_eq!(rt.state.companion.pets, PetsList::Loading);
    assert_eq!(rt.state.companion.pets_ticket, Some(b_pets));
    assert!(rt.state.companion.apps_available.is_none());
    assert!(rt.state.companion.activity.jobs.is_empty());
    // B's own pets completion still lands.
    rt.update(|s, tx| {
        assert!(browser::complete(s, tx, FetchJob::Pets(b_pets), Some((200, PETS.into()))));
    });
    assert!(matches!(rt.state.companion.pets, PetsList::Ready(ref rows) if rows.len() == 2));
    // After re-settling under B, A's activity completion cannot invalidate
    // B's pending activity ticket either.
    rt.update(|s, tx| {
        settle(
            s,
            tx,
            vec![
                session("s1", None, false),
                session("kid1", Some("s1"), false),
                session("s9", None, false),
            ],
            Some(COMPANIONS),
        )
    });
    rt.frame(0.016);
    let b_act = rt.state.companion.activity_ticket.as_ref().unwrap();
    let (b_visit, b_seq) = (b_act.visit, b_act.seq);
    rt.update(|s, tx| {
        assert!(!browser::complete(
            s,
            tx,
            FetchJob::Activity(ActivityTicket { visit: a_act.0, seq: a_act.1, silent: false }),
            Some((200, JOBS.into()))
        ));
    });
    let live = rt.state.companion.activity_ticket.as_ref().unwrap();
    assert_eq!((live.visit, live.seq), (b_visit, b_seq), "B ticket intact");
    rt.update(|s, tx| {
        assert!(browser::complete(
            s,
            tx,
            FetchJob::Activity(ActivityTicket { visit: b_visit, seq: b_seq, silent: false }),
            Some((200, JOBS.into()))
        ));
    });
    assert_eq!(rt.state.companion.activity.status, ActivityStatus::Ready);
    // A second identity reset keeps sequences monotonic.
    rt.update(|s, _| crate::history::identity_boundary(s));
    let c_pets = rt.state.companion.pets_ticket.unwrap();
    assert!(c_pets.1 > b_pets.1 && c_pets.0 > b_pets.0, "second reset monotonic");
}

#[test]
fn steer_and_pause_completions_drop_after_companion_switch() {
    let mut rt = ready_companion();
    let (mut sv, mut ss) = (0, 0);
    rt.update(|s, _| {
        sv = s.companion.visit;
        ss = s.companion.next_seq();
        activity::begin_steer(
            s,
            SteerTicket {
                visit: sv,
                seq: ss,
                job: "j1".into(),
                child: "kid1".into(),
                stop: true,
                draft: None,
                label: "research".into(),
            },
        );
        assert!(s.companion.steer_ticket.is_some());
    });
    press(&mut rt, "companion-header-more");
    press(&mut rt, "companion-more-pause");
    let (mut hv, mut hs) = (0, 0);
    rt.update(|s, _| {
        let t = s.companion.header_pause.as_ref().unwrap();
        hv = t.visit;
        hs = t.seq;
    });
    rt.update(|s, tx| {
        s.apply_url("/agent/c2");
        settle(
            s,
            tx,
            vec![session("s1", None, false), session("s2", None, false)],
            Some(COMPANIONS),
        );
    });
    rt.frame(0.016);
    rt.update(|s, tx| {
        assert!(!browser::complete(
            s,
            tx,
            FetchJob::Steer {
                ticket: SteerTicket {
                    visit: sv,
                    seq: ss,
                    job: "j1".into(),
                    child: "kid1".into(),
                    stop: true,
                    draft: None,
                    label: "research".into(),
                },
                request: interrupt_request("kid1"),
            },
            Some((200, "{}".into()))
        ));
        assert!(!browser::complete(
            s,
            tx,
            FetchJob::HeaderPause {
                ticket: HeaderPauseTicket {
                    visit: hv,
                    seq: hs,
                    menu_seq: 0,
                    companion: "c1".into(),
                    paused_now: false,
                },
                request: pause_request("c1"),
            },
            Some((200, "{}".into()))
        ));
    });
    assert!(rt.state.companion.steer_notice.is_empty());
    assert!(rt.state.companion.header_pause.is_none());
    assert!(rt.state.companion.steer_ticket.is_none());
}

#[test]
fn companions_failure_clears_actionable_records_fail_closed() {
    let sessions = || vec![session("s1", None, false), session("s9", None, false)];
    let mut rt = ready_companion();
    assert_eq!(crate::chat_screen::route_session(&rt.state).as_deref(), Some("s1"));
    // Away and back while /api/companions fails: no record may resolve.
    // The pending interval itself is covered first: the cached record is
    // retained for display but must not activate chat in any way.
    rt.update(|s, tx| {
        s.apply_url("/");
        s.apply_url("/agent/c1");
        crate::history::reload(s);
        assert!(s.history.pending, "arrival read in flight");
        assert!(
            s.history.companion("c1").is_some(),
            "cached record retained during pending"
        );
        assert!(
            crate::chat_screen::route_session(s).is_none(),
            "no resolution while pending"
        );
        assert!(!crate::chat_screen::route_matches_session(s, "s1"));
        crate::chat_screen::spawn_load(s);
        assert!(
            s.companion.activity_ticket.is_none(),
            "no activity/stream initiation during pending"
        );
        settle_raw(s, tx, sessions(), None);
    });
    rt.frame(0.016);
    rt.frame(0.016);
    assert!(rt.state.history.companion("c1").is_none(), "records cleared");
    assert!(crate::chat_screen::route_session(&rt.state).is_none());
    assert!(!crate::chat_screen::route_matches_session(&rt.state, "s1"));
    assert!(
        rt.state.chat.session_id.is_empty(),
        "failure settlement tears down the session binding"
    );
    assert!(has(&rt, "companion-page-failed"));
    gone(&mut rt, "companion-screen");
    assert!(rt.state.companion.activity_ticket.is_none(), "no activity start");
    // The retained exclusion set still keeps s1 out of the history rows.
    assert!(rt.state.history.rows.iter().all(|r| r.id != "s1"));
    assert!(rt.state.history.rows.iter().any(|r| r.id == "s9"));
    // A malformed full payload (lightweight parse would succeed) fails the
    // same single determination closed after a success.
    rt.update(|s, tx| {
        crate::history::reload(s);
        settle(s, tx, sessions(), Some(COMPANIONS));
    });
    rt.frame(0.016);
    assert_eq!(crate::chat_screen::route_session(&rt.state).as_deref(), Some("s1"));
    rt.update(|s, tx| {
        s.apply_url("/");
        s.apply_url("/agent/c1");
        crate::history::reload(s);
        let malformed = crate::history::parse_companions(r#"[{"id":"c1","sessionID":"s1"}]"#);
        assert!(malformed.is_none(), "missing displayName fails full parse");
        settle_raw(s, tx, sessions(), malformed);
    });
    rt.frame(0.016);
    assert!(rt.state.history.companion("c1").is_none());
    assert!(crate::chat_screen::route_session(&rt.state).is_none());
    assert!(has(&rt, "companion-page-failed"));
    // Success after failure recovers resolution — only at settlement,
    // never during the pending interval.
    rt.update(|s, tx| {
        crate::history::reload(s);
        assert!(s.history.pending);
        assert!(crate::chat_screen::route_session(s).is_none());
        settle(s, tx, sessions(), Some(COMPANIONS));
        assert_eq!(
            crate::chat_screen::route_session(s).as_deref(),
            Some("s1"),
            "activation exactly at settlement"
        );
    });
    rt.frame(0.016);
    assert_eq!(crate::chat_screen::route_session(&rt.state).as_deref(), Some("s1"));
    assert!(has(&rt, "companion-screen"));
}

#[test]
fn outside_click_dismisses_more_and_profile_restoring_focus() {
    let mut rt = ready_companion();
    press(&mut rt, "companion-header-more");
    assert!(has(&rt, "companion-more-menu"));
    // Park focus inside the menu first: outside-press restore-to-opener
    // applies only from parked-inside (see the no-steal test).
    rt.update(|s, tx| tx.focus("companion-more-profile", false));
    rt.frame(0.016);
    click_at(&mut rt, 640., 200.);
    assert_eq!(rt.state.companion.panel, Panel::None, "outside click closes menu");
    gone(&mut rt, "companion-more-menu");
    assert!(focused(&rt, "companion-header-more"), "focus back on opener");
    // Profile popover: focus starts inside (pet tile), outside click
    // dismissal restores to the sidebar trigger that opened it.
    press(&mut rt, "companion-profile-trigger-c1");
    assert!(has(&rt, "companion-profile"));
    assert!(focused(&rt, "companion-profile-pet"), "open focuses pet tile");
    click_at(&mut rt, 640., 200.);
    assert!(rt.state.companion.profile_for.is_none(), "outside click closes profile");
    gone(&mut rt, "companion-profile");
    assert!(
        focused(&rt, "companion-profile-trigger-c1"),
        "focus restored to profile trigger"
    );
    // The opener itself is excluded: pointer-clicking it toggles closed
    // (it must not re-open via dismiss-then-toggle).
    press(&mut rt, "companion-profile-trigger-c1");
    assert!(has(&rt, "companion-profile"));
    let (x, y) = rt.find("companion-profile-trigger-c1").expect("trigger");
    click_at(&mut rt, x, y);
    assert!(rt.state.companion.profile_for.is_none(), "trigger toggles closed");
    gone(&mut rt, "companion-profile");
}

#[test]
fn steer_escape_and_outside_click_restore_to_activity_opener() {
    let mut rt = ready_companion();
    rt.update(|s, tx| {
        let t = s.companion.activity_ticket.as_ref().unwrap();
        let ticket = ActivityTicket { visit: t.visit, seq: t.seq, silent: false };
        assert!(browser::complete(s, tx, FetchJob::Activity(ticket), Some((200, JOBS.into()))));
    });
    rt.frame(0.016);
    let open_expanded = |rt: &mut Runtime<AppState>| {
        press(rt, "companion-header-activity");
        assert!(has(rt, "companion-activity"), "activity panel open");
        if !has(rt, "tasks-activity-stop") {
            press(rt, &activity::toggle_key("j1"));
        }
        assert!(has(rt, "tasks-activity-stop"), "steer controls shown");
    };
    // Escape from the redirect textarea dismisses and restores.
    open_expanded(&mut rt);
    rt.update(|s, tx| tx.focus(activity::redirect_key("j1"), false));
    rt.frame(0.016);
    key(&mut rt, Key::Escape);
    rt.frame(0.016);
    assert!(!rt.state.companion.activity_open, "redirect Escape dismisses");
    assert!(focused(&rt, "companion-header-activity"));
    // Escape from Stop, then from the stop-confirmation cancel/confirm
    // focus targets, behaves the same.
    open_expanded(&mut rt);
    rt.update(|s, tx| tx.focus(activity::stop_key("j1"), false));
    rt.frame(0.016);
    key(&mut rt, Key::Escape);
    assert!(!rt.state.companion.activity_open, "Stop Escape dismisses");
    assert!(focused(&rt, "companion-header-activity"));
    open_expanded(&mut rt);
    press(&mut rt, &activity::stop_key("j1"));
    assert!(has(&rt, "tasks-activity-stop-confirm"), "confirm step shown");
    key(&mut rt, Key::Escape);
    assert!(!rt.state.companion.activity_open, "confirm Escape dismisses");
    assert!(focused(&rt, "companion-header-activity"));
    // Outside click from a focused steer control also restores.
    open_expanded(&mut rt);
    rt.update(|s, tx| tx.focus(activity::redirect_key("j1"), false));
    rt.frame(0.016);
    click_at(&mut rt, 640., 200.);
    assert!(!rt.state.companion.activity_open, "outside click dismisses");
    assert!(focused(&rt, "companion-header-activity"));
}

#[test]
fn arrival_focus_lands_on_settle_after_delayed_history() {
    let mut rt = runtime("/agent/c1");
    assert!(has(&rt, "companion-page-loading"));
    rt.update(|s, tx| crate::history::navigate(s, tx, Route::Companion("c1".into())));
    rt.frame(0.016);
    rt.frame(0.016);
    assert!(!focused(&rt, "chat-heading"), "heading not mounted yet");
    rt.update(|s, tx| {
        settle(s, tx, vec![session("s1", None, false)], Some(COMPANIONS))
    });
    rt.frame(0.016);
    rt.frame(0.016);
    assert!(focused(&rt, "chat-heading"), "deferred arrival focus delivered");
}

#[test]
fn arrival_focus_never_steals_user_focus_on_settle() {
    let mut rt = runtime("/agent/c1");
    rt.update(|s, tx| crate::history::navigate(s, tx, Route::Companion("c1".into())));
    rt.frame(0.016);
    let user_key = rt
        .elements()
        .iter()
        .find(|e| e.focusable && e.key.is_some())
        .and_then(|e| e.key.clone())
        .expect("a mounted focusable element");
    rt.update(|s, tx| tx.focus(user_key.clone(), false));
    rt.frame(0.016);
    assert!(focused(&rt, &user_key), "user focus placed: {user_key}");
    rt.update(|s, tx| {
        settle(s, tx, vec![session("s1", None, false)], Some(COMPANIONS))
    });
    rt.frame(0.016);
    rt.frame(0.016);
    assert!(focused(&rt, &user_key), "settle must not steal user focus");
    assert!(!focused(&rt, "chat-heading"));
}

#[test]
fn second_pending_arrival_supersedes_first_arrival() {
    let sessions = || vec![session("s1", None, false), session("s9", None, false)];
    let mut rt = ready_companion();
    // First arrival back on C1: its companions read is delayed (pending).
    let mut g1 = 0;
    rt.update(|s, _| {
        s.apply_url("/");
        s.apply_url("/agent/c1");
        g1 = s.history.generation;
    });
    rt.frame(0.016);
    assert!(crate::chat_screen::route_session(&rt.state).is_none());
    // Away and back again before the first read settles: the second
    // arrival supersedes (new generation, fresh pending read).
    let mut g2 = 0;
    rt.update(|s, _| {
        s.apply_url("/");
        s.apply_url("/agent/c1");
        g2 = s.history.generation;
    });
    assert!(g2 > g1, "second arrival supersedes");
    // The first arrival's late success is dropped wholesale: it neither
    // replaces records nor activates chat (spawn gates on `applied`).
    rt.update(|s, _| {
        let route = s.route.clone();
        assert!(!s.history.finish_companions(
            g1,
            &route,
            Some(sessions()),
            crate::history::parse_companions(COMPANIONS),
        ));
    });
    assert!(s_pending(&rt), "second read still in flight");
    assert!(crate::chat_screen::route_session(&rt.state).is_none());
    assert!(rt.state.companion.activity_ticket.is_none(), "no activation from first arrival");
    // The second arrival's delayed success activates exactly once, at
    // its own settlement.
    rt.update(|s, tx| {
        settle_raw(s, tx, sessions(), crate::history::parse_companions(COMPANIONS))
    });
    rt.frame(0.016);
    assert_eq!(crate::chat_screen::route_session(&rt.state).as_deref(), Some("s1"));
    assert_eq!(rt.state.chat.session_id, "s1");
    let started = rt.state.companion.activity_ticket.as_ref().unwrap();
    let started = (started.visit, started.seq);
    // A duplicate delivery of the same generation cannot re-activate.
    rt.update(|s, _| {
        let route = s.route.clone();
        assert!(!s.history.finish_companions(
            g2,
            &route,
            Some(sessions()),
            crate::history::parse_companions(COMPANIONS),
        ));
    });
    let live = rt.state.companion.activity_ticket.as_ref().unwrap();
    assert_eq!((live.visit, live.seq), started, "activity started exactly once");
}

fn s_pending(rt: &Runtime<AppState>) -> bool {
    rt.state.history.pending
}

#[test]
fn more_outside_press_does_not_steal_focus() {
    let mut rt = ready_companion();
    press(&mut rt, "companion-header-more");
    assert!(has(&rt, "companion-more-menu"));
    // User parks focus on another mounted control, then presses outside:
    // the menu dismisses but focus must stay where the user put it.
    rt.update(|s, tx| tx.focus("companion-header-customise", false));
    rt.frame(0.016);
    assert!(focused(&rt, "companion-header-customise"));
    click_at(&mut rt, 640., 200.);
    assert_eq!(rt.state.companion.panel, Panel::None, "menu dismissed");
    assert!(
        !focused(&rt, "companion-header-more"),
        "outside press must not steal focus back to the More opener"
    );
    // Positive: focus inside the menu at dismissal restores to the opener.
    press(&mut rt, "companion-header-more");
    assert!(has(&rt, "companion-more-menu"));
    rt.update(|s, tx| tx.focus("companion-more-profile", false));
    rt.frame(0.016);
    click_at(&mut rt, 640., 200.);
    assert_eq!(rt.state.companion.panel, Panel::None);
    assert!(
        focused(&rt, "companion-header-more"),
        "parked-in-menu focus restores to opener"
    );
    // Explicit Escape still always restores to the opener.
    press(&mut rt, "companion-header-more");
    rt.update(|s, tx| tx.focus("companion-more-pause", false));
    rt.frame(0.016);
    key(&mut rt, Key::Escape);
    rt.frame(0.016);
    assert_eq!(rt.state.companion.panel, Panel::None);
    assert!(focused(&rt, "companion-header-more"), "Escape restores to opener");
}
