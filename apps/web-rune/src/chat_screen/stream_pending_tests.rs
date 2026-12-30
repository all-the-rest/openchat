//! Companion pending-refresh stream ownership: a frame whose read
//! verdicts inactive while the companions read is pending (reload) must
//! stop consistently — generation cleared — so same-session settlement
//! restarts the stream instead of skipping over a dead loop; failure
//! settlement tears the session down and recovery reopens cleanly.
use super::*;
use crate::app::AppState;
use rune::{Env, Runtime};

const ONE: &str = r#"[{"id":"c1","agentID":"a1","sessionID":"s1","displayName":"Milo"}]"#;

fn companion_state() -> AppState {
    let mut s = AppState::from_url("/agent/c1");
    let route = s.route.clone();
    assert!(s.history.finish_companions(
        s.history.generation,
        &route,
        Some(vec![]),
        crate::history::parse_companions(ONE),
    ));
    s.chat.enter("s1", None);
    let g = s.chat.generation;
    s.chat.stream_generation.set(Some(g));
    s.chat.stream_connected.set(true);
    s
}

fn runtime(s: AppState) -> Runtime<AppState> {
    let mut rt = Runtime::new(s, crate::app::view, (1280., 720.), Env::new(false, 1.));
    rt.frame(0.016);
    rt
}

/// Mirrors `read_next`'s guarded callback verdict for one arriving frame.
fn frame_while_pending(s: &mut AppState, generation: u64) {
    let id = s.chat.session_id.clone();
    if !active(s, &id, generation) {
        assert!(!s.chat.stop_generation(generation), "reload already stopped the stream");
        return;
    }
    panic!("frame must verdict inactive while pending");
}

#[test]
fn refresh_frame_during_pending_restarts_on_same_session_settlement() {
    let mut rt = runtime(companion_state());
    let g = rt.state.chat.generation;
    assert!(active(&rt.state, "s1", g), "stream established");
    // Pause/resume-style reload: history pending, same session bound.
    crate::history::reload(&mut rt.state);
    assert!(rt.state.history.pending);
    assert!(!crate::chat_screen::route_matches_session(&rt.state, "s1"));
    // A frame arrives during the pending refresh: the read stops, and
    // stopping must clear the owned generation.
    frame_while_pending(&mut rt.state, g);
    assert_eq!(rt.state.chat.stream_generation.get(), None);
    assert!(!rt.state.chat.stream_connected.get());
    // Settlement succeeds with the same session: generation preserved,
    // active again, and `ensure_stream` will not skip the restart.
    rt.update(|s, tx| {
        let route = s.route.clone();
        assert!(s.history.finish_companions(
            s.history.generation,
            &route,
            Some(vec![]),
            crate::history::parse_companions(ONE),
        ));
        crate::companion_screen::on_history_settled(s, tx);
    });
    rt.frame(0.016);
    assert_eq!(rt.state.chat.generation, g, "same-session settlement");
    assert_eq!(rt.state.chat.session_id, "s1");
    assert!(active(&rt.state, "s1", g), "active again after settlement");
    assert_ne!(
        rt.state.chat.stream_generation.get(),
        Some(g),
        "ensure_stream restart not skipped by a stale generation"
    );
    // A subsequent frame is processed on the restarted stream path.
    assert!(rt.state.chat.permission_frame(&Ok(crate::bridge::StreamFrame::Open)));
    assert!(rt.state.chat.stream_connected.get());
}

#[test]
fn refresh_frame_during_pending_then_failure_tears_down_and_recovers() {
    let mut rt = runtime(companion_state());
    let g = rt.state.chat.generation;
    rt.state.chat.set_composer_text("draft for milo");
    crate::history::reload(&mut rt.state);
    frame_while_pending(&mut rt.state, g);
    // Failure settlement: session binding cleared, stream stopped.
    rt.update(|s, tx| {
        let route = s.route.clone();
        assert!(s.history.finish_companions(
            s.history.generation,
            &route,
            Some(vec![]),
            None,
        ));
        crate::companion_screen::on_history_settled(s, tx);
    });
    assert!(rt.state.chat.session_id.is_empty(), "session cleared");
    assert_eq!(rt.state.chat.stream_generation.get(), None);
    assert!(!crate::chat_screen::route_matches_session(&rt.state, "s1"));
    // Recovery reopens the same session with its parked draft restored.
    rt.update(|s, tx| {
        crate::history::reload(s);
        let route = s.route.clone();
        assert!(s.history.finish_companions(
            s.history.generation,
            &route,
            Some(vec![]),
            crate::history::parse_companions(ONE),
        ));
        crate::companion_screen::on_history_settled(s, tx);
    });
    assert_eq!(rt.state.chat.session_id, "s1");
    assert!(crate::chat_screen::route_matches_session(&rt.state, "s1"));
    assert_eq!(rt.state.chat.composer_text(), "draft for milo");
    let g2 = rt.state.chat.generation;
    assert!(active(&rt.state, "s1", g2), "streamable again after recovery");
    assert_ne!(rt.state.chat.stream_generation.get(), Some(g2));
}

fn settle(rt: &mut Runtime<AppState>, success: bool) {
    rt.update(|s, tx| {
        assert!(s.history.finish_companions(
            s.history.generation,
            &s.route,
            Some(vec![]),
            success.then(|| crate::history::parse_companions(ONE).unwrap()),
        ));
        crate::companion_screen::on_history_settled(s, tx);
    });
}

fn pending_transcript(success: bool) {
    let mut rt = runtime(companion_state());
    let g = rt.state.chat.start_load().unwrap();
    let epoch = rt.state.chat.stream_epoch.get();
    crate::history::reload(&mut rt.state);
    // The response hits the production callback guard during the reload.
    assert!(!current(&rt.state, "s1", g, epoch));
    assert_eq!(rt.state.chat.started.get(), None);
    settle(&mut rt, success);
    if !success {
        assert!(rt.state.chat.session_id.is_empty());
        crate::history::reload(&mut rt.state);
        settle(&mut rt, true);
    } else {
        assert_eq!(rt.state.chat.generation, g);
    }
    let next = rt.state.chat.start_load().unwrap();
    assert!(!current(&rt.state, "s1", g, epoch));
    assert_eq!(rt.state.chat.started.get(), Some(next));
    rt.update(|s, tx| {
        assert!(current(s, "s1", next, s.chat.stream_epoch.get()));
        let data = TranscriptData {
            messages: messages_from(200, r#"[{"id":"m","role":"user","parts":[{"id":"p","type":"text","text":"hello"}]}]"#).unwrap(),
            ..Default::default()
        };
        assert!(s.chat.finish_load(next, "s1", Some(data), tx));
    });
    rt.frame(0.016);
    assert_eq!(rt.state.chat.started.get(), None);
    assert!(rt.elements().iter().any(|e| e.test_id.as_deref() == Some("message-user")));
}

#[test]
fn pending_transcript_redrives_on_same_session() {
    pending_transcript(true);
}

#[test]
fn pending_transcript_recovers_after_failure() {
    pending_transcript(false);
}

#[test]
fn pending_reload_releases_actions_uploads_and_permission_snapshot() {
    let mut rt = runtime(companion_state());
    let chat = &mut rt.state.chat;
    let g = chat.generation;
    let epoch = chat.stream_epoch.get();
    chat.status = ChatLoadStatus::Ready;
    chat.composer.permission_load = composer::PermissionLoad::Loaded;
    chat.set_composer_text("draft");
    chat.submit_draft(true).unwrap();
    chat.begin_send("queued", Default::default()).unwrap();
    chat.inbox = inbox_from(200, r#"{"entries":[{"id":"q","sessionID":"s1","kind":"user","delivery":"queue","created":2}]}"#);
    chat.begin_cancel_queued("q").unwrap();
    let upload = chat.composer.uploads.add("old".into(), "1B".into());
    let ticket = chat.composer.refresh_id.get();
    assert_eq!(chat.start_load_inner(true), Some(g));
    crate::history::reload(&mut rt.state);
    assert!(!current(&rt.state, "s1", g, epoch));
    assert!(!rt.state.chat.finish_upload(g, epoch, upload, "{}"));
    let empty = rune::rune_json::parse_owned("[]").unwrap();
    assert!(!composer_host::finish_permissions(&mut rt.state.chat, ticket, &empty));
    settle(&mut rt, true);
    let chat = &mut rt.state.chat;
    assert!(!chat.composer.sending() && !chat.submitting && !chat.is_queued());
    assert!(chat.cancelling.is_empty());
    assert!(!chat.composer.uploads.uploading());
    assert_eq!(chat.start_load_inner(true), Some(g));
    assert!(chat.apply_load(g, "s1", Some(TranscriptData::default())));
    assert!(chat.permission_frame(&Ok(bridge::StreamFrame::Open)));
    let fresh = chat.composer.refresh_id.get();
    assert!(!composer_host::finish_permissions(chat, ticket, &empty));
    assert!(composer_host::finish_permissions(chat, fresh, &empty));
    let new = chat.composer.uploads.add("new".into(), "1B".into());
    assert!(!chat.finish_upload(g, epoch, upload, "{}"));
    assert!(chat.finish_upload(g, chat.stream_epoch.get(), new, r#"{"name":"new"}"#));
    assert!(chat.submit_draft(true).is_some());
}

#[test]
fn ordinary_chat_keeps_flights_on_history_reload() {
    let mut s = AppState::from_url("/c/s1");
    s.chat.enter("s1", None);
    let g = s.chat.start_load().unwrap();
    let epoch = s.chat.stream_epoch.get();
    crate::history::reload(&mut s);
    assert!(current(&s, "s1", g, epoch));
    assert_eq!(s.chat.started.get(), Some(g));
}

#[test]
fn last_permission_reply_flushes_only_a_pending_landing_send_once() {
    for send in [true, false] {
        let mut s = AppState::default();
        assert!(draft_store::bind_owner(&mut s, "alice".into()));
        s.chat.drafts.reader = Some(|_| Ok(None));
        s.chat.ingest_landing_seed("landing prompt");
        s.chat.snapshot_landing(true, send);
        s.apply_url("/c/fresh");
        s.chat.finish_landing(Some("fresh"));
        s.chat.status = ChatLoadStatus::Ready;
        s.chat.composer.verified = true;
        s.chat.provider_host(true);
        let snapshot = rune::rune_json::parse_owned(r#"[{"id":"a"},{"id":"b"}]"#).unwrap();
        composer_host::permissions(&mut s.chat.composer, &snapshot);
        draft_store::send_initial(&mut s);
        assert_eq!(s.chat.composer.initial.is_some(), send);
        let reply = |s: &mut AppState, id: &str| {
            assert!(receive_event(s, &format!(r#"{{"type":"permission.replied","data":{{"sessionID":"fresh","requestID":"{id}"}}}}"#)));
        };
        reply(&mut s, "a");
        assert_eq!(s.chat.local_counter, 0);
        assert_eq!(s.chat.composer.initial.is_some(), send);
        reply(&mut s, "b");
        assert!(s.chat.composer.initial.is_none());
        reply(&mut s, "b");
        // The native POST stub immediately rolls the optimistic row back.
        // Its monotonic local ID and send failure still record the attempt.
        assert_eq!(s.chat.local_counter, u64::from(send));
        assert_eq!(s.chat.action_error, send.then_some(ChatErrorKind::Send));
        assert_eq!(s.chat.composer.edit.text, "landing prompt");
    }
}
