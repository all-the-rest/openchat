use super::*;
use crate::bridge::PromptOutcome;
use rune::{Env, Key, KeyEvent, Mods, Runtime, TextEdit};
use tear_pbt::prelude::*;

fn ready(value: &str) -> ChatState {
    let mut s = ChatState::default();
    s.enter("a", None);
    s.status = ChatLoadStatus::Ready;
    composer_host::permissions(&mut s.composer, &rune::rune_json::Value::Array(vec![]));
    s.composer.edit = TextEdit::new(value);
    s
}
fn ack(s: &mut ChatState, f: SendFlight) -> bool {
    s.finish_send(
        f,
        Ok(PromptOutcome {
            queued: false,
            notices: vec![],
        }),
        "en",
    )
}

#[test]
fn guarded_trim_and_clear_only_on_ack() {
    for value in ["", " \t\n", " /GOAL test"] {
        let mut s = ready(value);
        assert!(s.submit_draft(true).is_none());
        assert!(s.messages.is_empty());
    }
    let mut s = ready("  //goal  ");
    let f = s.submit_draft(true).unwrap();
    assert_eq!(message_text(&s.messages[0]), "//goal");
    assert_eq!(s.composer.edit.text, "  //goal  ");
    assert!(s.submit_draft(true).is_none());
    assert!(ack(&mut s, f));
    assert!(!s.composer.has_text());
    assert!(s.take_queued_enter().is_none());
}

#[test]
fn retarget_preserves_draft_but_switch_and_invalidation_drop_it() {
    let mut s = ready("a draft");
    let f = s.submit_draft(true).unwrap();
    s.enter("a", Some("target"));
    assert!(s.composer.has_text());
    s.enter("b", None);
    assert!(!s.composer.has_text() && !s.composer.sending());
    s.composer.edit = TextEdit::new("b draft");
    assert!(!ack(&mut s, f));
    assert_eq!(s.composer.edit.text, "b draft");
    s.invalidate();
    assert!(!s.composer.has_text());
}

#[tear_pbt::test]
fn post_window_replays_only_unchanged_new_intent_once() {
    property(gens::usize_range(0..=63), |_cx, bits| {
        let mut s = ready("first");
        s.submitting = bits & 1 != 0;
        let f = s.submit_draft(true).unwrap();
        let drafts = ["first", "second", " ", "third"];
        let intent = drafts[(bits >> 1) & 3];
        let latest = drafts[(bits >> 3) & 3];
        s.composer.edit = TextEdit::new(intent);
        assert!(s.submit_draft(true).is_none());
        s.composer.edit = TextEdit::new(latest);
        let success = bits & 32 != 0;
        if success {
            ack(&mut s, f);
        } else {
            s.finish_send(f, Err(Default::default()), "en");
        }
        let next = s.take_queued_enter();
        assert_eq!(
            next.is_some(),
            success && intent == latest && matches!(intent, "second" | "third")
        );
        if next.is_some() {
            assert!(s.is_queued());
        }
        assert!(s.take_queued_enter().is_none());
        assert_eq!(
            s.composer.edit.text,
            if success && latest == "first" {
                ""
            } else {
                latest
            }
        );
    })
    .id("composer_post_window")
    .check();
}

fn runtime() -> Runtime<AppState> {
    let mut state = AppState::from_url("/c/a");
    state.chat = ready("");
    state.chat.drafts.reader = Some(|_| Ok(None));
    assert!(draft_store::bind_owner(&mut state, "alice".into()));
    let mut rt = Runtime::new(state, view, (420., 740.), Env::new(false, 1.));
    rt.frame(0.);
    rt
}
fn has(rt: &Runtime<AppState>, id: &str) -> bool {
    rt.elements()
        .iter()
        .any(|e| e.test_id.as_deref() == Some(id))
}
#[test]
fn fill_scopes_appends_replaces_and_running_shows_secondary_send() {
    let mut rt = runtime();
    for id in ["composer-dropzone", "composer", "composer-actions", "send"] {
        assert!(has(&rt, id));
    }
    assert!(!has(&rt, "stop"));
    rt.update(|s, _| s.chat.submitting = true);
    rt.frame(0.016);
    // Let outgoing Kit controls finish their exit transition.
    for _ in 0..30 {
        rt.frame(0.016);
    }
    assert!(has(&rt, "stop") && !has(&rt, "send"));
    rt.update(|s, tx| {
        s.chat.fill_composer("a", "one", false, tx);
        s.chat.fill_composer("a", "two", true, tx);
        s.chat.fill_composer("b", "wrong", false, tx);
    });
    rt.frame(0.016);
    assert_eq!(rt.state.chat.composer.edit.text, "one\n\ntwo");
    assert!(rt.state.chat.messages.is_empty());
    assert!(has(&rt, "stop") && has(&rt, "send"));
}
#[test]
fn return_submits_shift_inserts_and_native_failure_keeps_draft() {
    for cmd in [false, true] {
        let mut rt = runtime();
        rt.update(|s, tx| s.chat.fill_composer("a", "hello", false, tx));
        rt.frame(0.016);
        for shift in [true, false] {
            rt.key(KeyEvent {
                key: Key::Enter,
                mods: Mods {
                    shift,
                    cmd: cmd && !shift,
                    ..Default::default()
                },
            });
            rt.frame(0.016);
            assert_eq!(rt.state.chat.composer.edit.text, "hello\n");
            assert_eq!(rt.state.chat.action_error.is_some(), !shift);
        }
    }
}
