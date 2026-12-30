use super::*;
use crate::chat_screen::draft_store::{PENDING_SHARE, TestStorage};
use crate::history::mutation::{MutationAction, apply_and_navigate};
use rune::{Key, KeyEvent, Mods};

#[test]
fn verified_login_switches_drafts_even_with_stale_host_hint() {
    store_reset();
    let mut s = AppState::default();
    install_store(&mut s);
    s.apply_url("/share?text=Alice+draft");
    assert!(!bind_me(&mut s, "{}"));
    assert!(s.chat.landing_edit().text.is_empty());
    assert_eq!(stored(LANDING_DRAFT_KEY), None);
    assert_eq!(STORE.with(|m| m.borrow().len()), 1);
    assert!(bind_me(&mut s, r#"{"user":"alice"}"#));
    assert_eq!(stored(LANDING_DRAFT_KEY).as_deref(), Some("Alice draft"));
    for (user, expected) in [("bob", ""), ("alice", "Alice draft"), ("bob", "Bob draft")] {
        crate::login_screen::test_login(&mut s, "hint@example.test");
        assert!(!s.chat.landing_ready());
        assert!(s.chat.landing_edit().text.is_empty());
        assert!(bind_me(&mut s, &format!(r#"{{"user":"{user}"}}"#)));
        assert_eq!(s.chat.landing_edit().text, expected);
        if expected.is_empty() {
            s.chat.ingest_landing_seed("Bob draft");
        }
    }
}

fn landing() -> Runtime<AppState> {
    store_reset();
    let mut rt = stored_runtime("/share?text=Seed");
    rt.frame(0.);
    finish(&mut rt, Action::Load, 200, PROVIDERS);
    onboard(&mut rt);
    rt.frame(0.016);
    rt
}
fn enter(rt: &mut Runtime<AppState>, key: &'static str) {
    rt.update(move |_, tx| tx.focus(key, false));
    rt.frame(0.016);
    rt.key(KeyEvent {
        key: Key::Enter,
        mods: Mods::default(),
    });
    rt.frame(0.016);
}
fn create(rt: &mut Runtime<AppState>, ok: bool) {
    assert!(rt.state.history.pending_mutation);
    rt.update(move |s, tx| {
        let action = MutationAction::Create;
        let answer = response(
            if ok { 200 } else { 500 },
            r#"{"id":"fresh","title":"New"}"#,
        );
        assert!(apply_and_navigate(
            s,
            tx,
            s.history.generation,
            &action,
            action.to_result(Ok(answer))
        ));
    });
    rt.frame(0.016);
}
#[test]
fn enter_and_new_chat_transfer_only_the_submitted_snapshot() {
    for key in ["composer", "session-new", "send"] {
        let mut rt = landing();
        enter(&mut rt, key);
        create(&mut rt, true);
        assert_eq!(rt.state.chat.session_id, "fresh");
        assert_eq!(rt.state.chat.composer_text(), "Seed");
        assert_eq!(stored(LANDING_DRAFT_KEY), None);
        assert_eq!(
            stored("openchat.rune.draft.alice:fresh").as_deref(),
            Some("Seed")
        );
        assert_eq!(
            rt.state.chat.test_initial(),
            (key != "session-new").then_some("Seed".into())
        );
        assert_eq!(rt.state.chat.test_initial(), None);
    }
}
#[test]
fn failed_create_announces_and_keeps_landing_retryable() {
    let mut rt = landing();
    enter(&mut rt, "composer");
    create(&mut rt, false);
    assert!(rt.state.route == Route::Home);
    assert!(has(&rt, "session-mutation-error"));
    assert_eq!(stored(LANDING_DRAFT_KEY).as_deref(), Some("Seed"));
    assert_eq!(rt.state.chat.landing_edit().text, "Seed");
    enter(&mut rt, "composer");
    rt.update(|s, _| {
        s.chat.ingest_landing_seed("newer");
    });
    create(&mut rt, true);
    assert_eq!(rt.state.chat.composer_text(), "Seed");
    assert_eq!(stored(LANDING_DRAFT_KEY).as_deref(), Some("newer"));
}
#[test]
fn warm_target_and_empty_send_are_protected() {
    let mut rt = landing();
    rt.update(|s, _| {
        s.chat.ingest_landing_seed("  ");
    });
    enter(&mut rt, "composer");
    assert!(!rt.state.history.pending_mutation);
    rt.update(|s, _| {
        s.chat.ingest_landing_seed("Seed");
    });
    store_set("openchat.rune.draft.alice:fresh", "warm").unwrap();
    enter(&mut rt, "composer");
    create(&mut rt, true);
    assert_eq!(rt.state.chat.composer_text(), "warm");
    assert_eq!(rt.state.chat.test_initial(), None);
    assert_eq!(stored(LANDING_DRAFT_KEY).as_deref(), Some("Seed"));
}
#[test]
fn failed_provider_info_schedules_only_the_current_home_recovery() {
    for stale in [false, true] {
        let mut rt = runtime("/");
        finish(&mut rt, Action::Load, 200, PROVIDERS);
        rt.update(|s, _| dispatch(s, Action::Verify));
        finish(&mut rt, Action::Verify, 200, MODELS);
        let ticket = rt.state.first_run.verify_info;
        if stale {
            rt.state.first_run.begin_info();
        }
        finish(&mut rt, Action::Info, 502, "");
        assert_eq!(rt.state.first_run.host_unreachable, !stale);
        assert_eq!(rt.state.first_run.recovery_ticket, (!stale).then_some(ticket));
    }
}

#[test]
fn delayed_info_respects_intervening_sidebar_focus() {
    for moved in [false, true] {
        store_reset();
        let mut rt = stored_runtime("/");
        rt.frame(0.);
        finish(&mut rt, Action::Load, 200, PROVIDERS);
        rt.update(|s, _| dispatch(s, Action::Verify));
        finish(&mut rt, Action::Verify, 200, MODELS);
        if moved {
            rt.update(|_, tx| tx.focus("session-new", false));
            rt.frame(0.016);
            assert!(focused(&rt, "session-new"));
        }
        finish(&mut rt, Action::Info, 200, "{}");
        rt.frame(0.016);
        assert!(
            focused(&rt, if moved { "session-new" } else { "input" }),
            "moved={moved}"
        );
    }
}

#[test]
fn preedit_enter_never_creates_a_chat() {
    let mut rt = landing();
    rt.update(|_, tx| tx.focus("composer", false));
    rt.frame(0.016);
    rt.ime(rune::Ime::Preedit("x".into(), None, Vec::new()));
    rt.frame(0.016);
    assert!(rt.state.chat.landing_edit().is_composing());
    rt.key(KeyEvent {
        key: Key::Enter,
        mods: Mods::default(),
    });
    rt.frame(0.016);
    assert!(!rt.state.history.pending_mutation);
}

#[test]
fn create_does_not_remove_a_newer_stored_landing_draft() {
    let mut rt = landing();
    enter(&mut rt, "composer");
    store_set(LANDING_DRAFT_KEY, "another tab").unwrap();
    create(&mut rt, true);
    assert_eq!(rt.state.chat.composer_text(), "Seed");
    assert_eq!(stored(LANDING_DRAFT_KEY).as_deref(), Some("another tab"));
    assert_eq!(rt.state.chat.landing_edit().text, "another tab");
}

fn cold(url: &str) -> (AppState, Option<String>) {
    let mut s = AppState::default();
    install_store(&mut s);
    let redirect = s.apply_url_with_redirect(url);
    (s, redirect)
}

#[test]
fn share_is_durable_before_scrub_and_migrates_once_after_reload() {
    store_reset();
    let (s, redirect) = cold("/share?text=Seed%0Aline");
    assert_eq!(redirect.as_deref(), Some("/"));
    assert_eq!(stored(PENDING_SHARE).as_deref(), Some("alice\nSeed\nline"));
    assert!(s.chat.landing_edit().text.is_empty());
    assert_eq!(stored(LANDING_DRAFT_KEY), None);
    drop(s); // Reload before the original /me completes.
    let (mut s, _) = cold("/");
    let (mut slow, _) = cold("/");
    assert!(!s.chat.landing_ready());
    assert_eq!(stored(LANDING_DRAFT_KEY), None);
    assert!(bind_me(&mut s, r#"{"user":"alice"}"#));
    assert_eq!(s.chat.landing_edit().text, "Seed\nline");
    assert_eq!(stored(LANDING_DRAFT_KEY).as_deref(), Some("Seed\nline"));
    assert_eq!(stored(PENDING_SHARE), None);
    s.chat.ingest_landing_seed("edited");
    assert!(bind_me(&mut slow, r#"{"user":"alice"}"#));
    assert_eq!(slow.chat.landing_edit().text, "edited");
    let (mut next, _) = cold("/");
    assert!(bind_me(&mut next, r#"{"user":"alice"}"#));
    assert_eq!(next.chat.landing_edit().text, "edited");
}

#[test]
fn pending_share_never_migrates_to_another_owner() {
    store_reset();
    drop(cold("/share?text=private"));
    let (mut s, _) = cold("/");
    assert!(bind_me(&mut s, r#"{"user":"bob"}"#));
    assert!(s.chat.landing_edit().text.is_empty());
    assert_eq!(stored("openchat.rune.draft.bob:"), None);
    assert_eq!(stored(crate::chat_screen::draft_store::PENDING_SHARE), None);
}

#[test]
fn failed_parking_keeps_share_url_as_reload_fallback() {
    store_reset();
    let mut s = AppState::default();
    s.chat.install_test_storage(TestStorage {
        hint: Some("alice"),
        set: |_, _| Err("blocked".into()),
        ..plain_store(None)
    });
    assert_eq!(s.apply_url_with_redirect("/share?text=Keep"), None);
    assert!(bind_me(&mut s, r#"{"user":"alice"}"#));
    assert_eq!(s.chat.landing_edit().text, "Keep");
}

// Keep the same unscoped backing store across tab closure and changes to
// the device hint. No host namespace switch can mask a leaked handoff.
fn plain_store(hint: Option<&'static str>) -> TestStorage {
    TestStorage {
        hint,
        get: |key| Ok(STORE.with(|m| m.borrow().get(key).cloned())),
        set: |key, value| {
            STORE.with(|m| m.borrow_mut().insert(key.into(), value.into()));
            Ok(())
        },
        remove: |key| {
            STORE.with(|m| m.borrow_mut().remove(key));
            Ok(())
        },
    }
}

fn hintless_reload(user: &str) {
    store_reset();
    let storage = plain_store(None);
    let mut alice = AppState::default();
    alice.chat.install_test_storage(storage);
    assert_eq!(
        alice
            .apply_url_with_redirect("/share?text=privat")
            .as_deref(),
        Some("/")
    );
    assert!(STORE.with(|m| m.borrow().is_empty()));
    drop(alice); // Tab closed before /me.
    let mut next = AppState::default();
    next.chat.install_test_storage(storage);
    next.apply_url("/");
    assert!(bind_me(&mut next, &format!(r#"{{"user":"{user}"}}"#)));
    assert!(next.chat.landing_edit().text.is_empty());
    assert!(STORE.with(|m| m.borrow().is_empty()));
}

#[test]
fn bob_cannot_claim_alices_hintless_share_after_tab_close() {
    hintless_reload("bob");
}

#[test]
fn alice_also_loses_hintless_share_after_reload() {
    hintless_reload("alice");
}

#[test]
fn hintless_share_is_lost_even_without_reload() {
    store_reset();
    let mut s = AppState::default();
    s.chat.install_test_storage(plain_store(None));
    s.apply_url("/share?text=privat");
    assert!(STORE.with(|m| m.borrow().is_empty()));
    assert!(bind_me(&mut s, r#"{"user":"alice"}"#));
    assert!(s.chat.landing_edit().text.is_empty());
    assert!(STORE.with(|m| m.borrow().is_empty()));
}

#[test]
fn legacy_anonymous_handoff_is_deleted_even_if_a_hint_appears() {
    for hint in [None, Some("bob")] {
        store_reset();
        let storage = plain_store(hint);
        (storage.set)(PENDING_SHARE, "\nprivat").unwrap();
        let mut s = AppState::default();
        s.chat.install_test_storage(storage);
        s.apply_url("/");
        assert!(bind_me(&mut s, r#"{"user":"bob"}"#));
        assert!(s.chat.landing_edit().text.is_empty());
        assert!(STORE.with(|m| m.borrow().is_empty()));
    }
}

#[test]
fn deleted_or_changed_hint_before_me_discards_even_a_matching_owner() {
    for hint in [None, Some("bob")] {
        store_reset();
        let mut s = AppState::default();
        let storage = plain_store(Some("alice"));
        s.chat.install_test_storage(storage);
        s.apply_url("/share?text=privat");
        assert_eq!(
            (storage.get)(PENDING_SHARE).unwrap().as_deref(),
            Some("alice\nprivat")
        );
        s.chat.install_test_storage(plain_store(hint));
        assert!(bind_me(&mut s, r#"{"user":"alice"}"#));
        assert!(s.chat.landing_edit().text.is_empty());
        assert!(STORE.with(|m| m.borrow().is_empty()));
    }
}

#[test]
fn failed_me_offers_retry_and_recovers_pending_seed() {
    store_reset();
    let (mut s, _) = cold("/share?text=retry");
    let visit = s.first_run.visit;
    assert!(settle_owner(&mut s, visit, None));
    let mut rt = Runtime::new(s, crate::app::view, (390., 760.), Env::new(false, 1.));
    rt.frame(0.);
    assert!(has(&rt, "landing-owner-retry"));
    assert!(!rt.state.chat.landing_ready());
    enter(&mut rt, "landing-owner-retry");
    assert!(!rt.state.first_run.owner_failed);
    rt.update(move |s, _| {
        assert!(settle_owner(s, visit, Some(r#"{"user":"alice"}"#)));
    });
    rt.frame(0.016);
    assert!(has(&rt, "composer") && rt.state.chat.can_send_landing());
    assert_eq!(rt.state.chat.landing_edit().text, "retry");
    assert!(!has(&rt, "landing-owner-retry"));
}
