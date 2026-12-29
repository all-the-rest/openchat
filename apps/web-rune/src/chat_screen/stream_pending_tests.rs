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
        assert!(s.chat.stop_generation(generation), "owned stream stopped");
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
