use super::*;
use crate::bridge::{PromptFailure, PromptOutcome, StreamFrame};
use rune::rune_json::parse_owned;
use tear_pbt::prelude::*;

#[tear_pbt::test]
fn scoped_events_and_load_races() {
    property(gens::usize_range(0..=127), |_cx, bits| {
        let mut s = queued_chat();
        let silent = bits & 1 != 0;
        if !silent { s.status = ChatLoadStatus::Loading; }
        let g = s.start_load_inner(silent).unwrap();
        let stale = s.inbox.clone();
        let cancel = s.begin_cancel_queued("q").unwrap();
        let delivered = bits & 2 != 0;
        if delivered {
            event(&mut s,"session.inbox.delivered",r#"{"sessionID":"a","messageID":"q"}"#);
        }
        event(&mut s,"session.inbox.enqueued",r#"{"sessionID":"a","messageID":"n","delivery":"queue","kind":"user","text":"new"}"#);
        event(&mut s,"session.usage.updated",r#"{"sessionID":"a","tokens":{"input":1,"output":2,"reasoning":3,"cache":{"read":4,"write":5}}}"#);
        send(&mut s);
        send(&mut s);
        let scope = ["",r#""sessionID":null,"#,r#""sessionID":4,"#,r#""sessionID":"b","#][(bits>>2)&3];
        let kind = ["session.error","session.interrupted","session.text.delta","session.message.completed"][(bits>>4)&3];
        let data = format!(r#"{{{scope}"messageID":"m","delta":"bad","message":"bad"}}"#);
        prop_assert!(!event(&mut s,kind,&data));
        let mut flight = Some(cancel);
        if bits & 64 != 0 { s.finish_cancel_queued(flight.take().unwrap(),false); }
        s.apply_load(g,"a",Some(TranscriptData{inbox:stale,..Default::default()}));
        if let Some(f) = flight { s.finish_cancel_queued(f,false); }
        prop_assert!(s.inbox.iter().any(|e| e.id=="q") != delivered);
        prop_assert!(s.inbox.iter().any(|e| e.id=="n"));
        // Both sends queue behind the pre-existing pending inbox entry.
        prop_assert!(s.usage.is_some() && s.is_queued() && s.pending_queue.len() == 2 && !s.submitting);
        prop_assert!(s.action_error == Some(ChatErrorKind::Cancel));
    }).id("scoped_events_and_load_races").check();
}

fn delivery_patch(s: &mut ChatState) {
    assert!(event(
        s,
        "session.inbox.delivery.changed",
        r#"{"sessionID":"a","messageID":"q","delivery":"steer"}"#
    ));
}

fn streaming_snapshot() -> TranscriptData {
    let mut source = chat();
    delta(&mut source);
    TranscriptData {
        messages: source.messages,
        inbox: queued_chat().inbox,
        ..Default::default()
    }
}

#[test]
fn terminal_before_first_snapshot_resolves_missing_assistant() {
    for (kind, expected) in [
        ("session.message.completed", MessageStatus::Complete),
        ("session.interrupted", MessageStatus::Stopped),
    ] {
        let mut s = chat();
        let g = s.start_load().unwrap();
        assert!(event(&mut s, kind, r#"{"sessionID":"a","messageID":"m"}"#));
        assert!(s.messages.is_empty());
        s.apply_load(g, "a", Some(streaming_snapshot()));
        assert_eq!(s.last_assistant_status(), Some(expected));
        assert!(!s.is_running());
    }
}

#[test]
fn delivery_patch_survives_initial_and_silent_snapshot_without_local_entry() {
    for silent in [false, true] {
        let mut s = chat();
        if silent {
            s.status = ChatLoadStatus::Ready;
        }
        let g = s.start_load_inner(silent).unwrap();
        delivery_patch(&mut s);
        assert!(s.inbox.is_empty());
        s.apply_load(g, "a", Some(streaming_snapshot()));
        assert_eq!(s.inbox.len(), 1);
        assert_eq!(s.inbox[0].delivery, model::InboxDelivery::Steer);
        assert_eq!(s.inbox[0].text, "hi");
    }
}

#[test]
fn failed_cancel_restores_patched_delivery() {
    let mut s = queued_chat();
    let flight = s.begin_cancel_queued("q").unwrap();
    delivery_patch(&mut s);
    s.finish_cancel_queued(flight, false);
    assert_eq!(s.inbox.len(), 1);
    assert_eq!(s.inbox[0].delivery, model::InboxDelivery::Steer);
}

#[test]
fn queued_failure_before_first_delta_preserves_submission_and_other_queue() {
    let mut s = chat();
    let first = send(&mut s);
    let second = send(&mut s);
    s.finish_send(second, Err(Default::default()), "en");
    assert!(s.submitting && !s.is_queued());
    let third = send(&mut s);
    assert!(s.is_queued());
    s.finish_send(first, Err(Default::default()), "en");
    assert!(!s.submitting && s.is_queued());
    s.finish_send(third, Err(Default::default()), "en");
    assert!(!s.is_running() && !s.is_queued());
}

#[test]
fn send_after_active_failure_queues_behind_pending() {
    let mut s = chat();
    let f1 = send(&mut s);
    let f2 = send(&mut s);
    let f2_id = s.pending_queue.iter().next().unwrap().clone();
    s.finish_send(f1, Err(Default::default()), "en");
    assert!(!s.is_running() && s.is_queued());
    assert!(s.pending_queue.contains(&f2_id));
    let f3 = send(&mut s);
    assert!(!s.submitting);
    assert!(s.pending_queue.contains(&f2_id));
    assert_eq!(s.pending_queue.len(), 2);
    assert_eq!(s.submission_id, None);
    s.finish_send(f2, Err(Default::default()), "en");
    assert!(s.is_queued());
    s.finish_send(f3, Err(Default::default()), "en");
    assert!(!s.is_running() && !s.is_queued());
}

#[test]
fn send_after_load_terminal_queues_behind_pending() {
    let mut s = chat();
    s.status = ChatLoadStatus::Ready;
    let _f1 = send(&mut s);
    let _f2 = send(&mut s);
    let f2_id = s.pending_queue.iter().next().unwrap().clone();
    let g = s.start_load_inner(true).unwrap();
    let mut snapshot = streaming_snapshot();
    snapshot.messages[0].status = MessageStatus::Complete;
    s.apply_load(g, "a", Some(snapshot));
    assert!(!s.submitting && !s.is_running() && s.is_queued());
    assert!(s.pending_queue.contains(&f2_id));
    let _f3 = send(&mut s);
    assert!(!s.submitting);
    assert_eq!(s.pending_queue.len(), 2);
    assert!(s.pending_queue.contains(&f2_id));
}

#[tear_pbt::test]
fn terminal_delivery_and_send_orderings() {
    property(gens::usize_range(0..=127), |_cx, bits| {
        let mut s = chat();
        let silent = bits & 1 != 0;
        if silent {
            s.status = ChatLoadStatus::Ready;
        }
        let g = s.start_load_inner(silent).unwrap();
        let mut cancel = None;
        if bits & 2 != 0 {
            s.inbox = queued_chat().inbox;
            cancel = s.begin_cancel_queued("q");
        }
        let interrupted = bits & 4 != 0;
        let kind = if interrupted {
            "session.interrupted"
        } else {
            "session.message.completed"
        };
        if bits & 8 == 0 {
            delivery_patch(&mut s);
        }
        event(&mut s, kind, r#"{"sessionID":"a","messageID":"m"}"#);
        if bits & 8 != 0 {
            delivery_patch(&mut s);
        }
        if bits & 16 != 0
            && let Some(f) = cancel.take()
        {
            s.finish_cancel_queued(f, false);
        }
        s.apply_load(g, "a", Some(streaming_snapshot()));
        if let Some(f) = cancel {
            s.finish_cancel_queued(f, false);
        }
        prop_assert!(!s.is_running());
        prop_assert!(s.inbox.len() == 1 && s.inbox[0].delivery == model::InboxDelivery::Steer);
        event(
            &mut s,
            "session.inbox.delivered",
            r#"{"sessionID":"a","messageID":"q"}"#,
        );
        let active = send(&mut s);
        let mut pending = vec![send(&mut s), send(&mut s)];
        let failed = pending.remove((bits >> 5) & 1);
        if bits & 64 != 0 {
            s.finish_send(active, Err(Default::default()), "en");
        }
        s.finish_send(failed, Err(Default::default()), "en");
        prop_assert!(s.submitting == (bits & 64 == 0));
        prop_assert!(s.is_queued());
        let before = s.pending_queue.clone();
        let late = send(&mut s);
        let added: Vec<_> = s.pending_queue.difference(&before).collect();
        prop_assert!(added.len() == 1);
        prop_assert!(s.submission_id.as_ref() != Some(added[0]));
        if bits & 64 != 0 {
            prop_assert!(!s.submitting);
        }
        s.finish_send(pending.pop().unwrap(), Err(Default::default()), "en");
        prop_assert!(s.is_queued());
        s.finish_send(late, Err(Default::default()), "en");
        prop_assert!(!s.is_queued());
    })
    .id("terminal_delivery_and_send_orderings")
    .check();
}

#[test]
fn reconnect_coalesces_and_only_a_new_terminal_settles_submission() {
    let mut s = chat();
    delta(&mut s);
    s.messages[0].status = MessageStatus::Complete;
    let mut snapshot = TranscriptData {
        messages: s.messages.clone(),
        ..Default::default()
    };
    send(&mut s);
    let g = s.start_load().unwrap();
    for _ in 0..2 {
        assert!(s.start_load_inner(true).is_none());
    }
    s.apply_load(g, "a", Some(snapshot.clone()));
    assert!(s.submitting && s.pending_resync.take());
    assert!(!s.pending_resync.take());
    let g = s.start_load_inner(true).unwrap();
    snapshot.messages[0].id = "next".into();
    s.apply_load(g, "a", Some(snapshot.clone()));
    assert!(!s.is_running());
    let g = s.start_load_inner(true).unwrap();
    send(&mut s);
    snapshot.messages[0].id = "unrelated".into();
    s.apply_load(g, "a", Some(snapshot));
    assert!(s.submitting);
}
fn chat() -> ChatState {
    let mut s = ChatState::default();
    s.enter("a", None);
    s
}
fn event(s: &mut ChatState, kind: &str, data: &str) -> bool {
    let raw = format!(r#"{{"type":"{kind}","data":{data}}}"#);
    s.apply_stream_event(&parse_owned(&raw).unwrap(), "en")
}
fn delta(s: &mut ChatState) {
    assert!(event(
        s,
        "session.text.delta",
        r#"{"sessionID":"a","messageID":"m","delta":"chunk"}"#
    ));
}
fn send(s: &mut ChatState) -> SendFlight {
    s.begin_send(" hi ", Default::default()).unwrap()
}
#[test]
fn sends_during_load_reconcile_one_copy_per_persisted_user() {
    let mut s = chat();
    let g = s.start_load().unwrap();
    send(&mut s);
    send(&mut s);
    send(&mut s);
    let mut persisted = s.messages[0].clone();
    persisted.id = "server".into();
    assert!(s.apply_load(
        g,
        "a",
        Some(TranscriptData {
            messages: vec![persisted],
            ..Default::default()
        })
    ));
    assert_eq!(s.messages.len(), 3);
    assert_eq!(s.messages[0].id, "server");
    assert_eq!(s.messages[1].id, "local-msg-2");
    assert_eq!(message_text(&s.messages[2]), "hi");
}
#[test]
fn merge_prefers_terminal_snapshot_and_keeps_removals() {
    let mut s = chat();
    send(&mut s);
    delta(&mut s);
    let before = s.messages.clone();
    s.messages.remove(0);
    delta(&mut s);
    let merged = merge_while_loading(&before, &s.messages, before.clone());
    assert_eq!(merged, s.messages);
    let mut snapshot = before.clone();
    snapshot[1].status = MessageStatus::Complete;
    assert_eq!(
        merge_while_loading(&before, &s.messages, snapshot.clone()),
        snapshot[1..]
    );
}
#[test]
fn silent_failure_and_stale_a_b_a_load_preserve_current_state() {
    let mut s = chat();
    s.status = ChatLoadStatus::Ready;
    delta(&mut s);
    let old = s.start_load_inner(true).unwrap();
    assert!(!s.apply_load(old, "a", None));
    assert_eq!(s.status, ChatLoadStatus::Ready);
    assert_eq!(s.messages.len(), 1);
    let flight = send(&mut s);
    s.enter("b", None);
    s.enter("a", None);
    let current = s.start_load().unwrap();
    assert!(!s.apply_load(old, "a", Some(Default::default())));
    assert!(!s.finish_send(flight, Err(Default::default()), "en"));
    assert_eq!(s.started.get(), Some(current));
    assert!(s.messages.is_empty());
    assert_eq!(s.action_error, None);
}
#[test]
fn foreign_empty_and_stale_frames_have_no_effect() {
    let mut s = chat();
    send(&mut s);
    for data in [r#"{"sessionID":""}"#, r#"{"sessionID":"b"}"#] {
        assert!(!event(&mut s, "session.interrupted", data));
    }
    assert!(s.submitting && !s.stopped);
    s.enter("b", None);
    assert!(!event(&mut s, "session.error", r#"{"sessionID":"a"}"#));
    assert!(s.messages.is_empty());
    assert!(!s.is_running());
    assert!(!format!("{:?}", StreamFrame::Event("secret".into())).contains("secret"));
}
#[test]
fn all_terminals_clear_submission() {
    for kind in [
        "session.message.completed",
        "session.interrupted",
        "session.error",
        "session.execution.failed",
        "session.execution.succeeded",
    ] {
        let mut s = chat();
        send(&mut s);
        assert!(s.submitting);
        assert!(event(&mut s, kind, r#"{"sessionID":"a"}"#));
        assert!(!s.submitting, "{kind}");
    }
}
#[test]
fn denial_notices_resolve_tools_once_and_skip_expired() {
    let mut s = chat();
    event(
        &mut s,
        "permission.asked",
        r#"{"sessionID":"a","id":"r","tool":"read_file"}"#,
    );
    for data in [
        r#"{"sessionID":"a","requestID":"r","decision":"deny"}"#,
        r#"{"sessionID":"a","requestID":"r","decision":"deny"}"#,
        r#"{"sessionID":"a","requestID":"unknown","decision":"deny"}"#,
        r#"{"sessionID":"a","requestID":"old","decision":"deny","outcome":"expired"}"#,
    ] {
        event(&mut s, "permission.replied", data);
    }
    assert!(s.asked_tools.is_empty());
    assert_eq!(s.messages.len(), 2);
    assert!(message_text(&s.messages[0]).contains("read_file"));
    assert!(!message_text(&s.messages[1]).contains("read_file"));
}
#[test]
fn strict_usage_preserves_last_good_report() {
    let mut s = chat();
    event(
        &mut s,
        "session.usage.updated",
        r#"{"sessionID":"a","tokens":{"input":1,"output":2,"reasoning":3,"cache":{"read":4,"write":5}}}"#,
    );
    event(
        &mut s,
        "session.usage.updated",
        r#"{"sessionID":"a","tokens":{"input":99,"output":2}}"#,
    );
    assert_eq!(s.usage.unwrap().input, 1.);
}
#[test]
fn send_success_keeps_optimistic_message_and_localizes_notices() {
    let mut s = chat();
    assert!(s.begin_send(" ", Default::default()).is_none());
    let f = send(&mut s);
    s.finish_send(
        f,
        Ok(PromptOutcome {
            queued: true,
            notices: vec![PromptNotice::ContextCompacted],
        }),
        "de",
    );
    assert!(s.is_queued());
    assert_eq!(s.messages.len(), 2);
    assert_eq!(s.messages[1].role, Role::System);
    assert_eq!(
        message_text(&s.messages[1]),
        crate::i18n::text_in(
            crate::i18n::locale_index("de"),
            crate::i18n::key("chat.contextCompactedNotice")
        )
    );
}
#[test]
fn paused_requires_known_state_conflict_status_and_signal() {
    for (known, status, code, like, paused) in [
        (true, 409, "conflict", false, true),
        (true, 409, "other", true, true),
        (false, 409, "conflict", true, false),
        (true, 500, "conflict", true, false),
        (true, 409, "other", false, false),
    ] {
        let mut s = chat();
        s.set_known_paused(known);
        let f = send(&mut s);
        s.finish_send(
            f,
            Err(PromptFailure {
                status,
                code: Some(code.into()),
                paused_like: like,
            }),
            "en",
        );
        assert_eq!(
            s.action_error,
            Some(if paused {
                ChatErrorKind::SendPaused
            } else {
                ChatErrorKind::Send
            })
        );
        assert!(s.messages.is_empty());
        assert!(!s.is_running() && !s.is_queued());
    }
}
#[cfg(not(target_arch = "wasm32"))]
#[test]
fn native_actions_fail_closed_and_rollback() {
    let mut state = AppState::default();
    state.apply_url("/c/a");
    state.chat.enter("a", None);
    let f = send(&mut state.chat);
    spawn_send(&mut state, f);
    assert!(state.chat.messages.is_empty());
    assert_eq!(state.chat.action_error, Some(ChatErrorKind::Send));
    spawn_stop(&mut state);
    assert_eq!(state.chat.action_error, Some(ChatErrorKind::Stop));
    spawn_compact(&mut state, None);
    assert_eq!(state.chat.action_error, Some(ChatErrorKind::Compact));
    event(
        &mut state.chat,
        "session.inbox.enqueued",
        r#"{"sessionID":"a","messageID":"q","delivery":"queue","kind":"user","text":"hi"}"#,
    );
    let f = state.chat.begin_cancel_queued("q").unwrap();
    assert!(state.chat.inbox.is_empty());
    spawn_cancel_queued(&mut state, f);
    assert_eq!(state.chat.inbox.len(), 1);
    assert_eq!(state.chat.action_error, Some(ChatErrorKind::Cancel));
}
#[test]
fn status_precedence() {
    let mut s = chat();
    s.status = ChatLoadStatus::Ready;
    assert_eq!(s.status_key(), "chat.statusReady");
    delta(&mut s);
    s.messages[0].status = MessageStatus::Error;
    assert_eq!(s.status_key(), "chat.statusError");
    s.stopped = true;
    assert_eq!(s.status_key(), "chat.statusStopped");
    s.messages[0].status = MessageStatus::Streaming;
    assert_eq!(s.status_key(), "chat.statusStreaming");
    s.submitting = true;
    assert_eq!(s.status_key(), "chat.statusSubmitting");
    s.queued_opt = true;
    assert_eq!(s.status_key(), "chat.statusQueued");
}

fn queued_chat() -> ChatState {
    let mut s = chat();
    s.status = ChatLoadStatus::Ready;
    event(
        &mut s,
        "session.inbox.enqueued",
        r#"{"sessionID":"a","messageID":"q","delivery":"queue","kind":"user","text":"hi"}"#,
    );
    s.queued_opt = true;
    s
}

#[test]
fn cancel_last_clears_optimistic_queue_without_event() {
    let mut s = queued_chat();
    let f = s.begin_cancel_queued("q").unwrap();
    s.finish_cancel_queued(f, true);
    assert!(!s.queued_opt);
    assert_eq!(s.status_key(), "chat.statusReady");
}

#[test]
fn cancel_one_of_many_preserves_queue() {
    let mut s = queued_chat();
    event(
        &mut s,
        "session.inbox.enqueued",
        r#"{"sessionID":"a","messageID":"other","delivery":"queue","kind":"user","text":"more"}"#,
    );
    let f = s.begin_cancel_queued("q").unwrap();
    s.finish_cancel_queued(f, true);
    assert!(s.queued_opt);
    assert_eq!(s.inbox.len(), 1);
    assert_eq!(s.status_key(), "chat.statusQueued");
}

#[test]
fn cancel_failure_rolls_back_both_queue_sources() {
    let mut s = queued_chat();
    let before = s.inbox.clone();
    let f = s.begin_cancel_queued("q").unwrap();
    s.finish_cancel_queued(f, false);
    assert_eq!(s.inbox, before);
    assert!(s.queued_opt);
    assert_eq!(s.action_error, Some(ChatErrorKind::Cancel));
}

#[test]
fn silent_recovery_can_replace_initial_error() {
    let mut s = chat();
    s.status = ChatLoadStatus::Error;
    let g = s.start_load_inner(true).unwrap();
    let mut source = chat();
    send(&mut source);
    assert!(s.apply_load(
        g,
        "a",
        Some(TranscriptData {
            messages: source.messages,
            ..Default::default()
        })
    ));
    assert_eq!(s.status, ChatLoadStatus::Ready);
    assert_eq!(message_text(&s.messages[0]), "hi");
}

#[test]
fn failed_silent_recovery_preserves_error_and_messages() {
    let mut s = chat();
    delta(&mut s);
    let before = s.messages.clone();
    s.status = ChatLoadStatus::Error;
    let g = s.start_load_inner(true).unwrap();
    assert!(!s.apply_load(g, "a", None));
    assert_eq!(s.status, ChatLoadStatus::Error);
    assert_eq!(s.messages, before);
    assert!(s.start_load_inner(true).is_some());
}

#[test]
fn remount_after_discarded_send_does_not_queue_next_prompt() {
    let mut state = AppState::default();
    state.apply_url("/c/a");
    state.chat.status = ChatLoadStatus::Ready;
    let pending = send(&mut state.chat);
    state.apply_url("/c/a/target");
    assert!(state.chat.submitting, "warm retarget is not a remount");
    state.apply_url("/");
    spawn_load(&state);
    drop(pending); // no completion or terminal frame while away
    state.apply_url("/c/a");
    let s = &mut state.chat;
    let g = s.start_load_inner(true).unwrap();
    let completed = TranscriptData {
        messages: s.messages.clone(),
        ..Default::default()
    };
    assert!(s.apply_load(g, "a", Some(completed)));
    assert!(!s.submitting);
    send(s);
    assert!(s.submitting);
    assert!(!s.is_queued());
}
