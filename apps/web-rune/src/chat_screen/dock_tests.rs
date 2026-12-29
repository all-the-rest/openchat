use super::*;
use crate::bridge::PromptOutcome;
use rune::{
    Env, Key, KeyEvent, Mods, Runtime, TextEdit,
    rune_json::{Value, parse_owned},
};

fn state() -> AppState {
    let mut s = AppState::from_url("/c/a");
    s.chat.status = ChatLoadStatus::Ready;
    composer_host::permissions(&mut s.chat.composer, &Value::Array(vec![]));
    assert!(draft_store::bind_owner(&mut s, "alice".into()));
    s.chat.drafts.reader = Some(|_| Ok(None));
    s.chat.composer.edit = TextEdit::new("hello");
    s
}
fn ok(s: &mut ChatState, f: SendFlight) {
    assert!(s.finish_send(
        f,
        Ok(PromptOutcome {
            queued: false,
            notices: vec![]
        }),
        "en"
    ));
}
fn find<'a>(node: &'a Value, key: &str) -> Option<&'a Value> {
    if node.get("key").and_then(Value::as_str) == Some(key) {
        return Some(node);
    }
    node.get("children")?
        .as_array()?
        .iter()
        .find_map(|n| find(n, key))
}
#[test]
fn pinned_dock_outside_scroll_in_chat_and_both_shell_widths() {
    for (shell, width) in [(false, 390.), (true, 390.), (true, 1280.)] {
        let mut s = state();
        s.chat.submitting = true;
        s.chat.messages = messages_from(
            200,
            &format!(
                r#"[{{"id":"m","role":"user","parts":[{{"id":"t","type":"text","text":"{}"}}]}}]"#,
                "long ".repeat(1500)
            ),
        )
        .unwrap();
        let mut rt = Runtime::new(
            s,
            if shell { crate::app::view } else { view },
            (width, 760.),
            Env::new(false, 1.),
        );
        rt.frame(0.);
        let tree = rt.accessibility_json();
        let scroll = find(&tree, "chat-scroll").expect("transcript viewport");
        assert!(find(scroll, "chat-transcript").is_some());
        assert!(find(scroll, "composer-dropzone").is_none());
        assert!(find(&tree, "stop").is_some());
        let rect = |id: &str| {
            rt.elements()
                .iter()
                .find(|e| e.key.as_deref() == Some(id))
                .unwrap()
                .rect
        };
        let [_, y, _, h] = rect("chat-scroll");
        let [_, top, _, height] = rect("composer-dropzone");
        assert!(
            h > 0. && top >= y + h - 1. && top + height <= 761.,
            "{shell} {width} {y} {h} {top} {height}"
        );
    }
}
#[test]
fn permission_offline_and_unreachable_guard_both_paths() {
    for guard in 0..3 {
        let mut s = state();
        let draft = &mut s.chat.composer;
        match guard {
            0 => draft.offline = true,
            1 => draft.unreachable = true,
            _ => {
                draft.permissions.insert("p".into());
            }
        }
        assert_eq!(draft.disabled(), guard != 1);
        assert!(s.chat.submit_draft(false).is_none());
        assert!(s.chat.submit_draft(true).is_none());
        let mut rt = Runtime::new(s, view, (420., 740.), Env::new(false, 1.));
        rt.frame(0.);
        let tree = rt.accessibility_json();
        let disabled = |id| {
            find(&tree, id)
                .unwrap()
                .get("states")
                .and_then(Value::as_array)
                .is_some_and(|states| states.iter().any(|v| v.as_str() == Some("disabled")))
        };
        assert!(disabled("send"));
        assert_eq!(disabled("input"), guard != 1);
        rt.update(|_, tx| tx.focus("composer", false));
        rt.frame(0.016);
        rt.key(KeyEvent {
            key: Key::Enter,
            mods: Mods::default(),
        });
        rt.frame(0.016);
        assert_eq!(
            rt.state.chat.composer.edit.text,
            if guard == 1 { "hello\n" } else { "hello" }
        );
        assert!(rt.state.chat.action_error.is_none());
    }
}
#[test]
fn permission_snapshot_does_not_resurrect_replies_or_drop_live_asks() {
    let mut s = state().chat;
    for raw in [
        r#"{"type":"permission.asked","data":{"sessionID":"a","id":"new","tool":"read","action":"read"}}"#,
        r#"{"type":"permission.replied","data":{"sessionID":"a","requestID":"old"}}"#,
    ] {
        s.apply_stream_event(&parse_owned(raw).unwrap(), "en");
    }
    composer_host::permissions(
        &mut s.composer,
        &parse_owned(r#"{"requests":[{"id":"old"},{"id":"initial"}]}"#).unwrap(),
    );
    assert_eq!(
        s.composer.permissions,
        HashSet::from(["new".into(), "initial".into()])
    );
}
#[test]
fn round_trip_ack_and_identity_reset() {
    let mut s = state().chat;
    s.park_draft();

    s.enter("b", None);
    assert!(!s.composer.has_text());
    s.composer.edit = TextEdit::new("other");
    s.enter("a", None);
    assert_eq!(s.composer.edit.text, "hello");
    s.status = ChatLoadStatus::Ready;
    composer_host::permissions(&mut s.composer, &Value::Array(vec![]));
    let f = s.submit_draft(true).unwrap();
    ok(&mut s, f);
    s.enter("b", None);
    assert_eq!(s.composer.edit.text, "other");
    s.enter("a", None);
    assert!(!s.composer.has_text());
    s.invalidate();
    s.enter("b", None);
    assert!(!s.composer.has_text());
}
#[test]
fn pending_fills_replace_then_append_and_never_resend() {
    let mut rt = Runtime::new(state(), view, (400., 760.), Env::new(false, 1.));
    rt.frame(0.);
    rt.update(|s, tx| {
        s.chat.fill_composer("b", "old", false, tx);
        s.chat.fill_composer("b", "new", false, tx);
        s.chat.fill_composer("b", "seed", true, tx);
        assert_eq!(s.chat.composer.edit.text, "hello");
        s.chat.enter("b", None);
        assert_eq!(s.chat.composer.edit.text, "new\n\nseed");
        assert!(s.chat.messages.is_empty());
        s.chat.composer.edit = TextEdit::new("edited");
        s.chat.enter("a", None);
        s.chat.enter("b", None);
        assert_eq!(s.chat.composer.edit.text, "edited");
        s.chat.fill_composer("c", "private", false, tx);
        s.chat.invalidate();
        s.chat.enter("c", None);
        assert!(!s.chat.composer.has_text());
    });
}
#[test]
fn sticky_completion_and_default_wire_choice() {
    let mut s = state().chat;
    let f = s.submit_draft(true).unwrap();
    assert!(f.choice.model.is_none() && f.choice.agent.is_none() && f.choice.variant.is_none());
    ok(&mut s, f);
    s.options.models=crate::models_screen::models_from(200,r#"[{"id":"m","name":"Model","providerID":"p","providerName":"P","variants":["high"],"capabilities":{"reasoning":true}}]"#).unwrap();
    s.options.select(0, "m");
    s.options.select(1, "agent");
    s.options.select(2, "high");
    for _ in 0..2 {
        s.composer.edit = TextEdit::new("next");
        let f = s.submit_draft(false).unwrap();
        assert_eq!(f.choice.model.as_deref(), Some("m"));
        assert_eq!(f.choice.agent.as_deref(), Some("agent"));
        assert_eq!(f.choice.variant.as_deref(), Some("high"));
        ok(&mut s, f);
    }
}
#[test]
fn uploads_gate_send_use_stored_name_and_consume_only_sent_chips() {
    let mut s = state().chat;
    let id = s.composer.uploads.add("file".into(), "2B".into());
    assert!(s.submit_draft(true).is_none());
    s.composer.uploads.finish(id, r#"{"name":"file-1"}"#);
    let bad = s.composer.uploads.add("bad".into(), "2B".into());
    s.composer
        .uploads
        .finish(bad, r#"{"code":"quota_exceeded"}"#);
    let f = s.submit_draft(true).unwrap();
    assert_eq!(
        f.text,
        "hello\n\nAttached files:\n- file-1 (/workspace/chats/a/files/file-1)"
    );
    let later = s.composer.uploads.add("second".into(), "2B".into());
    s.composer.uploads.finish(later, r#"{"name":"second"}"#);
    ok(&mut s, f);
    assert_eq!(
        s.composer.uploads.prompt("a", "next"),
        "next\n\nAttached files:\n- second (/workspace/chats/a/files/second)"
    );
    s.composer.uploads.remove(later);
    assert!(!s.composer.uploads.finish(later, "{}"));
    s.enter("b", None);
    assert_eq!(s.composer.uploads.prompt("b", "hello"), "hello");
}

#[test]
fn options_and_attachment_controls_render_with_catalogues() {
    let mut s = state();
    s.chat.options.open = true;
    s.chat.options.models=crate::models_screen::models_from(200,r#"[{"id":"m","name":"Model","providerID":"p","providerName":"P","variants":["high"],"capabilities":{"reasoning":true}}]"#).unwrap();
    s.chat.options.agents =
        crate::agents_screen::agents_from(200, r#"[{"id":"a","name":"A"},{"id":"b","name":"B"}]"#)
            .unwrap();
    s.chat.composer.uploads.open = true;
    s.chat.composer.uploads.add("file".into(), "3B".into());
    let mut rt = Runtime::new(s, view, (390., 820.), Env::new(false, 1.));
    rt.frame(0.);
    for id in [
        "composer-options-trigger",
        "composer-options-menu",
        "model-select",
        "agent-select",
        "effort-select",
        "attach-button",
        "composer-add-menu",
        "composer-add-files",
    ] {
        assert!(
            rt.elements()
                .iter()
                .any(|e| e.test_id.as_deref() == Some(id)),
            "{id}"
        );
    }
    let tree = rt.accessibility_json();
    assert!(find(&tree, "attachment-remove-1").is_some());
    assert!(find(&tree, "attachment-uploading-1").is_some());
}

#[test]
fn permissions_fail_closed_before_load_and_on_failure_until_retry() {
    use composer::PermissionLoad::*;
    for enter in [false, true] {
        let mut s = AppState::from_url("/c/a").chat;
        s.status = ChatLoadStatus::Ready;
        s.composer.edit = TextEdit::new("draft");
        assert_eq!(s.composer.permission_load, Unresolved);
        assert!(s.composer.disabled());
        assert!(s.submit_draft(enter).is_none());
        for invalid in [Value::Null, parse_owned(r#"{"requests":[{}]}"#).unwrap()] {
            composer_host::permissions(&mut s.composer, &invalid);
            assert_eq!(s.composer.permission_load, Failed);
            assert!(s.composer.disabled());
            assert!(s.submit_draft(enter).is_none());
        }
        composer_host::permissions(&mut s.composer, &Value::Array(vec![]));
        assert_eq!(s.composer.permission_load, Loaded);
        assert!(s.submit_draft(enter).is_some());
    }
}

#[test]
fn permission_events_during_snapshot_cannot_bypass_the_guard() {
    let mut s = AppState::from_url("/c/a").chat;
    s.status = ChatLoadStatus::Ready;
    s.composer.edit = TextEdit::new("draft");
    s.composer
        .permission_event(&parse_owned(r#"{"requestID":"old"}"#).unwrap(), false);
    assert!(s.submit_draft(false).is_none());
    s.composer
        .permission_event(&parse_owned(r#"{"id":"new"}"#).unwrap(), true);
    composer_host::permissions(&mut s.composer, &parse_owned(r#"[{"id":"old"}]"#).unwrap());
    assert!(s.submit_draft(true).is_none());
    s.composer
        .permission_event(&parse_owned(r#"{"requestID":"new"}"#).unwrap(), false);
    assert!(s.submit_draft(true).is_some());
}

#[test]
fn late_owner_rotation_rejects_reused_upload_id_and_requires_new_snapshot() {
    let mut s = state();
    let generation = s.chat.generation;
    let epoch = s.chat.stream_epoch.get();
    let old = s.chat.composer.uploads.add("old".into(), "2B".into());
    assert!(!draft_store::bind_owner(&mut s, "bob".into()));
    assert!(s.chat.generation > generation && s.chat.stream_epoch.get() > epoch);
    assert_eq!(s.chat.status, ChatLoadStatus::Loading);
    assert_eq!(
        s.chat.composer.permission_load,
        composer::PermissionLoad::Unresolved
    );
    assert!(s.chat.composer.disabled());
    let new = s.chat.composer.uploads.add("new".into(), "2B".into());
    assert_eq!(old, new);
    assert!(
        !s.chat
            .finish_upload(generation, epoch, old, r#"{"name":"wrong"}"#)
    );
    assert!(
        !s.chat
            .finish_upload(s.chat.generation, epoch, old, r#"{"name":"wrong"}"#)
    );
    assert!(s.chat.composer.uploads.uploading());
    assert!(s.chat.finish_upload(
        s.chat.generation,
        s.chat.stream_epoch.get(),
        new,
        r#"{"name":"right"}"#
    ));
    assert!(
        s.chat
            .composer
            .uploads
            .prompt("a", "next")
            .contains("right")
    );
}

#[test]
fn late_owner_rotation_drops_old_send_and_queued_enter() {
    let mut s = state();
    let old = s.chat.submit_draft(true).unwrap();
    s.chat.composer.edit = TextEdit::new("later");
    assert!(s.chat.submit_draft(true).is_none());
    assert!(!draft_store::bind_owner(&mut s, "bob".into()));
    assert!(draft_store::bind_owner(&mut s, "bob".into()));
    s.chat.status = ChatLoadStatus::Ready;
    composer_host::permissions(&mut s.chat.composer, &Value::Array(vec![]));
    s.chat.composer.edit = TextEdit::new("hello");
    let new = s.chat.submit_draft(false).unwrap();
    assert!(!s.chat.finish_send(
        old,
        Ok(PromptOutcome {
            queued: false,
            notices: vec![]
        }),
        "en"
    ));
    assert!(s.chat.composer.sending());
    assert_eq!(s.chat.composer.edit.text, "hello");
    assert!(s.chat.composer.intent.is_none());
    ok(&mut s.chat, new);
    assert!(s.chat.take_queued_enter().is_none());
}

#[test]
fn delayed_auth_fills_merge_only_after_read_and_do_not_cross_identity() {
    for reset in [false, true] {
        let mut rt = Runtime::new(
            AppState::from_url("/c/a"),
            view,
            (420., 740.),
            Env::new(false, 1.),
        );
        rt.frame(0.);
        rt.update(move |s, tx| {
            s.chat.fill_composer("a", "seed", true, tx);
            s.chat.fill_composer("b", "replacement", false, tx);
            s.chat.enter("b", None);
            assert!(!s.chat.composer.has_text());
            s.chat.enter("a", None);
            assert!(!s.chat.composer.has_text());
            if reset {
                crate::history::identity_boundary(s);
            }
            let owner = if reset { "bob" } else { "alice" };
            assert!(draft_store::bind_with(s, owner.into(), &|key| {
                assert!(key.starts_with(&format!("openchat.rune.draft.{owner}:")));
                Ok(Some("stored".into()))
            }));
            assert_eq!(
                s.chat.composer.edit.text,
                if reset { "stored" } else { "stored\n\nseed" }
            );
            s.chat.enter("b", None);
            assert_eq!(
                s.chat.composer.edit.text,
                if reset { "" } else { "replacement" }
            );
        });
    }
}

#[test]
fn lost_stream_requires_authoritative_snapshot_after_open() {
    use crate::bridge::StreamFrame::*;
    for (lost, opened) in [
        (Ok(Closed), Open),
        (Err("bridge".into()), Open),
        (Ok(Error), Reconnected),
    ] {
        let mut s = state().chat;
        let empty = Value::Array(vec![]);
        assert!(s.permission_frame(&Ok(Open)));
        let initial = s.composer.refresh_id.get();
        assert!(composer_host::finish_permissions(&mut s, initial, &empty));
        assert!(!s.composer.disabled());
        assert!(!s.permission_frame(&lost));
        assert!(s.submit_draft(true).is_none());
        let gap = s.composer.refresh_id.get();
        assert!(!composer_host::finish_permissions(&mut s, gap, &empty));
        assert!(s.permission_frame(&Ok(opened)));
        assert!(!composer_host::finish_permissions(&mut s, initial, &empty));
        assert!(!composer_host::finish_permissions(&mut s, gap, &empty));
        s.composer
            .permission_event(&parse_owned(r#"{"requestID":"unrelated"}"#).unwrap(), false);
        assert!(s.submit_draft(false).is_none());
        let fresh = s.composer.refresh_id.get();
        let snapshot = parse_owned(r#"{"requests":[{"id":"created-during-gap"}]}"#).unwrap();
        assert!(composer_host::finish_permissions(&mut s, fresh, &snapshot));
        assert!(s.submit_draft(true).is_none());
        s.composer.permission_event(
            &parse_owned(r#"{"requestID":"created-during-gap"}"#).unwrap(),
            false,
        );
        assert!(s.submit_draft(false).is_some());
    }
}

#[test]
fn failed_storage_read_retains_append_until_same_owner_retry() {
    let mut rt = Runtime::new(
        AppState::from_url("/c/a"),
        view,
        (420., 740.),
        Env::new(false, 1.),
    );
    rt.frame(0.);
    rt.update(|s, tx| {
        s.chat.fill_composer("a", "seed", true, tx);
        assert!(draft_store::bind_with(s, "alice".into(), &|_| Err(
            "refused".into()
        )));
        assert!(!s.chat.composer.has_text());
        assert!(draft_store::bind_with(s, "alice".into(), &|key| {
            assert_eq!(key, "openchat.rune.draft.alice:a");
            Ok(Some("original".into()))
        }));
        assert_eq!(s.chat.composer.edit.text, "original\n\nseed");
        draft_store::retry_pending(&mut s.chat, &|_| panic!("must only consume once"));
    });
}

#[test]
fn confirmed_missing_key_can_seed_append_during_reconnect() {
    let mut rt = Runtime::new(
        AppState::from_url("/c/a"),
        view,
        (420., 740.),
        Env::new(false, 1.),
    );
    rt.frame(0.);
    rt.update(|s, tx| {
        s.chat.fill_composer("a", "seed", true, tx);
        assert!(draft_store::bind_with(s, "alice".into(), &|_| Err(
            "unavailable".into()
        )));
        draft_store::retry_pending(&mut s.chat, &|_| Ok(None));
        assert_eq!(s.chat.composer.edit.text, "seed");
    });
}
