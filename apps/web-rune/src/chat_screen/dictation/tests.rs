use super::*;
use crate::app::view as shell;
use rune::{Env, Key, KeyEvent, Mods, Runtime, TextEdit, rune_json::parse_owned};

fn value(raw: &str) -> Value {
    parse_owned(raw).unwrap()
}
fn state() -> AppState {
    let mut s = AppState::from_url("/c/a");
    s.chat.status = ChatLoadStatus::Ready;
    s.chat.mic().visit.set(1);
    s
}
fn local() -> AppState {
    let mut s = state();
    assert!(s.chat.receive(1,&value(r#"{"seq":0,"type":"config","config":{"enabled":true,"local":{"available":true},"server":{"available":true}},"version":"v","total":135266304}"#)));
    s
}
fn runtime(s: AppState, width: f32) -> Runtime<AppState> {
    let mut rt = Runtime::new(s, shell, (width, 850.), Env::new(false, 1.));
    rt.frame(0.016);
    rt.frame(0.016);
    rt
}
fn has(rt: &Runtime<AppState>, id: &str) -> bool {
    rt.elements()
        .iter()
        .any(|e| !e.exiting && e.test_id.as_deref() == Some(id))
}
#[test]
fn disabled_missing_and_limits() {
    for raw in [
        r#"{}"#,
        r#"{"config":{"enabled":"yes"}}"#,
        r#"{"config":{"enabled":false}}"#,
    ] {
        assert!(Config::parse(&value(raw)).is_none());
    }
    let c = Config::parse(&value(
        r#"{"config":{"enabled":true,"maxSeconds":-1,"maxBytes":0}}"#,
    ))
    .unwrap();
    assert_eq!(
        (c.seconds, c.bytes, c.local, c.server),
        (120, 25 * 1024 * 1024, false, true)
    );
    let c = Config::parse(&value(
        r#"{"config":{"enabled":true,"maxSeconds":3,"maxBytes":12,"local":{"available":true}}}"#,
    ))
    .unwrap();
    assert_eq!(
        (c.seconds, c.bytes, c.local, c.server),
        (3, 12, true, false)
    );
    assert!(!has(&runtime(state(), 390.), "dictation"));
}
#[test]
fn local_consent_and_cache_lifecycle() {
    let mut s = local();
    let d = &mut s.chat.composer.dictation;
    assert!(d.ask());
    d.action(Action::Toggle);
    assert!(d.commands.borrow().is_empty());
    d.action(Action::Decline);
    assert!(!d.ask() && !d.local());
    d.action(Action::Accept);
    assert!(d.local() && !d.ask());
    assert_eq!(*d.commands.borrow(), ["declined", "accepted", "load"]);
    d.event(&value(r#"{"type":"progress","loaded":55,"resumed":true}"#));
    assert_eq!(d.progress, Some((55, 135266304, true)));
    d.event(&value(r#"{"type":"ready"}"#));
    assert!(d.cached && d.progress.is_none());
    d.action(Action::Forget);
    assert_eq!(d.phase, Phase::Deleting);
    d.event(&value(r#"{"type":"forgot"}"#));
    assert!(d.ask());
    d.action(Action::Server);
    assert!(!d.local());
    d.config.as_mut().unwrap().server = false;
    assert!(d.local() && d.ask());
    d.cached = true;
    assert!(!d.ask());
}
#[test]
fn version_migration_threshold() {
    for (total, choice) in [
        (109, Choice::Accepted),
        (110, Choice::None),
        (90, Choice::None),
    ] {
        let mut s = state();
        let d = &mut s.chat.composer.dictation;
        d.event(&value(&format!(r#"{{"type":"config","config":{{"enabled":true,"local":{{"available":true}}}},"version":"new","total":{total},"consent":{{"version":"old","totalBytes":100,"decision":"accepted"}}}}"#)));
        assert_eq!(d.choice, choice);
        assert_eq!(*d.commands.borrow(), [choice.op()]);
    }
}
#[test]
fn capture_fallback_retry_and_selection() {
    let mut s = local();
    let d = &mut s.chat.composer.dictation;
    d.action(Action::Accept);
    d.action(Action::Toggle);
    assert_eq!(d.phase, Phase::Requesting);
    d.event(&value(r#"{"type":"recording"}"#));
    d.event(&value(r#"{"type":"release","ms":349}"#));
    assert_eq!(d.phase, Phase::Recording);
    d.event(&value(r#"{"type":"release","ms":350}"#));
    assert_eq!(d.phase, Phase::Stopping);
    d.event(&value(r#"{"type":"stopping","limit":"time"}"#));
    assert!(d.notice().unwrap().contains("2:00"));
    d.event(&value(r#"{"type":"captured","bytes":6}"#));
    assert_eq!(d.phase, Phase::Transcribing);
    d.event(&value(
        r#"{"type":"localError","code":"model_unavailable"}"#,
    ));
    assert_eq!(
        *d.commands.borrow(),
        [
            "accepted", "load", "start", "stop", "local", "server", "upload"
        ]
    );
    d.event(&value(
        r#"{"type":"serverError","code":"stt_timeout","status":413}"#,
    ));
    assert_eq!(d.phase, Phase::Error("dictation.error.timeout"));
    d.action(Action::Retry);
    assert_eq!(d.commands.borrow().last(), Some(&"upload"));
    s.chat.composer.edit = TextEdit::new("a🌼b");
    s.chat.composer.edit.set_selection(1, 5);
    assert!(
        !s.chat
            .receive(1, &value(r#"{"type":"result","seq":1,"text":"late"}"#))
    );
    assert!(
        s.chat
            .receive(1, &value(r#"{"type":"result","seq":2,"text":" hey "}"#))
    );
    assert_eq!(s.chat.composer_text(), "aheyb");
    assert!(!s.chat.submitting);
    assert_eq!(s.chat.mic().phase, Phase::Idle);
    s.chat.composer.edit.insert("!");
    assert_eq!(s.chat.composer_text(), "ahey!b");
}
#[test]
fn teardown_drops_late_callbacks() {
    for how in ["session", "route", "identity", "reset", "suspend"] {
        let mut s = state();
        s.chat.recording_fixture();
        s.chat
            .composer
            .dictation
            .event(&value(r#"{"type":"captured","bytes":4}"#));
        match how {
            "session" => s.apply_url("/c/b"),
            "route" => s.apply_url("/search"),
            "identity" => s.chat.invalidate(),
            "reset" => s.chat.composer.dictation.reset(),
            _ => crate::chat_screen::suspend(&s.chat),
        }
        assert!(
            !s.chat
                .receive(1, &value(r#"{"type":"result","seq":1,"text":"late"}"#))
        );
        assert!(!s.chat.receive(
            1,
            &value(r#"{"type":"config","seq":0,"config":{"enabled":true}}"#)
        ));
        assert_eq!(s.chat.composer_text(), "");
    }
}
#[test]
fn no_blob_retry_asks_again_and_local_only_never_uploads() {
    let mut s = local();
    let d = &mut s.chat.composer.dictation;
    d.config.as_mut().unwrap().server = false;
    d.action(Action::Accept);
    d.action(Action::Toggle);
    d.event(&value(
        r#"{"type":"captureError","code":"NotAllowedError"}"#,
    ));
    assert_eq!(d.phase, Phase::Error("dictation.error.permission"));
    d.action(Action::Retry);
    assert_eq!(d.phase, Phase::Requesting);
    d.event(&value(r#"{"type":"recording"}"#));
    d.event(&value(r#"{"type":"captured","bytes":4}"#));
    d.event(&value(r#"{"type":"localError","code":"empty_transcript"}"#));
    assert_eq!(d.phase, Phase::Error(EMPTY));
    assert!(!d.retry_blob && !d.commands.borrow().contains(&"upload"));
    assert_eq!(
        capture_error("NotSupportedError"),
        "dictation.error.unsupported"
    );
    assert_eq!(capture_error("NotFoundError"), "dictation.error.noDevice");
    assert_eq!(server_error("network", 0), "dictation.error.network");
    assert_eq!(server_error("", 503), "dictation.error.unavailable");
    assert_eq!(local_error("out_of_memory"), "dictation.error.outOfMemory");
    assert_eq!(local_error("arbitrary"), "dictation.error.failed");
}
#[test]
fn dialog_focus_and_controls() {
    let mut rt = runtime(local(), 390.);
    for id in [
        "dictation-consent",
        "dictation-consent-download",
        "dictation-consent-cancel",
        "dictation-consent-server",
    ] {
        assert!(has(&rt, id), "{id}");
    }
    rt.key(KeyEvent {
        key: Key::Escape,
        mods: Mods::default(),
    });
    rt.frame(0.016);
    rt.frame(0.016);
    assert_eq!(rt.state.chat.mic().choice, Choice::None);
    assert!(rt.state.chat.mic().commands.borrow().is_empty());
    assert!(!has(&rt, "dictation-consent"));
    assert!(!has(&rt, "dictation-use-local"));
    assert!(
        rt.elements()
            .iter()
            .any(|e| e.focused && e.key.as_deref() == Some("dictation"))
    );
    rt.state.chat.composer.dictation.action(Action::Toggle);
    assert!(rt.state.chat.mic().ask());
    assert!(rt.state.chat.mic().commands.borrow().is_empty());
    rt.state.chat.composer.dictation.action(Action::Decline);
    assert_eq!(*rt.state.chat.mic().commands.borrow(), ["declined"]);
}

#[test]
fn declined_without_server_discards_initial_and_retry_audio() {
    let mut s = local();
    let d = &mut s.chat.composer.dictation;
    d.config.as_mut().unwrap().server = false;
    d.action(Action::Decline);
    d.action(Action::Toggle);
    d.event(&value(r#"{"type":"recording"}"#));
    d.action(Action::Stop);
    d.event(&value(r#"{"type":"captured","bytes":6}"#));
    assert_eq!(d.phase, Phase::Error("dictation.error.unavailable"));
    assert!(!d.retry_blob);
    assert_eq!(
        *d.commands.borrow(),
        ["declined", "start", "stop", "discard"]
    );
    // Even if a previously retryable blob remains, re-check on each attempt.
    d.retry_blob = true;
    d.action(Action::Retry);
    assert_eq!(d.phase, Phase::Error("dictation.error.unavailable"));
    assert!(!d.retry_blob);
    assert!(!d.commands.borrow().contains(&"upload"));
}

#[test]
fn unavailable_engine_is_not_actionable() {
    let mut s = state();
    s.chat.receive(1,&value(r#"{"seq":0,"type":"config","config":{"enabled":true,"local":{"available":true}},"unsupported":true}"#));
    let d = &mut s.chat.composer.dictation;
    d.action(Action::Toggle);
    d.action(Action::Retry);
    assert!(d.commands.borrow().is_empty());
    let rt = runtime(s, 390.);
    assert!(!has(&rt, "dictation"));
    assert!(!has(&rt, "dictation-consent"));
    assert!(has(&rt, "dictation-unavailable"));
}

fn deferred() -> AppState {
    let mut s = state();
    s.chat.recording_fixture();
    s.chat
        .composer
        .edit
        .ime(&rune::edit::Ime::Preedit("に".into(), None, vec![]));
    assert!(s.chat.composer.edit.is_composing());
    assert!(
        s.chat
            .receive(1, &value(r#"{"type":"captured","bytes":3,"seq":1}"#))
    );
    assert!(
        s.chat
            .receive(1, &value(r#"{"type":"result","text":"spoken","seq":1}"#))
    );
    assert_eq!(s.chat.mic().pending_insert, "spoken");
    assert!(!s.chat.composer_text().contains("spoken"));
    s
}
#[test]
fn composition_commit_and_cancel_flush_exactly_once() {
    for commit in [true, false] {
        let mut s = deferred();
        if commit {
            s.chat
                .composer
                .edit
                .ime(&rune::edit::Ime::Commit("日".into()));
        } else {
            s.chat.composer.edit.cancel_composition();
        }
        assert!(s.chat.insertion_ready());
        let mut rt = runtime(s, 390.);
        assert!(rt.state.chat.mic().pending_insert.is_empty());
        rt.state.chat.flush_dictation();
        assert_eq!(
            rt.state.chat.composer_text(),
            if commit { "日spoken" } else { "spoken" }
        );
    }
}
#[test]
fn composition_queue_dies_with_visit_or_composer() {
    for op in ["session", "route", "identity", "reset", "suspend"] {
        let mut s = deferred();
        match op {
            "session" => s.apply_url("/c/b"),
            "route" => s.apply_url("/search"),
            "identity" => s.chat.invalidate(),
            "reset" => s.chat.composer.dictation.reset(),
            _ => crate::chat_screen::suspend(&s.chat),
        }
        s.chat.composer.edit.cancel_composition();
        s.chat.flush_dictation();
        assert!(!s.chat.composer_text().contains("spoken"));
        assert!(!s.chat.insertion_ready());
    }
}
#[test]
fn speech_uses_canonical_language_and_discloses_server_fallback() {
    for (tag, lang) in [("de-DE", "de"), ("en-US", "en")] {
        assert_eq!(i18n::canonical_locale(tag), Ok(lang));
        let index = i18n::locale_index(tag);
        for key in ["dictation.download.fallback", "dictation.path.fallback"] {
            let message = i18n::text_in(index, i18n::key(key));
            assert!(message.to_lowercase().contains("server"));
            assert!(message.contains(if lang == "de" {
                "automatisch"
            } else {
                "automatically"
            }));
        }
    }
}
#[test]
fn chat_copy_and_recording_share_one_live_region() {
    let _locale = crate::i18n::locale_lock();
    fn node<'a>(v: &'a Value, key: &str) -> Option<&'a Value> {
        if v.get("key").and_then(Value::as_str) == Some(key) {
            return Some(v);
        }
        v.get("children")?.as_array()?.iter().find_map(|c| node(c, key))
    }
    for (width, drawer) in [(390., false), (390., true), (1280., false)] {
        let mut s = state();
        s.history.narrow_open = drawer;
        s.chat.recording_fixture();
        let mut rt = runtime(s, width);
        for notice in [None, Some("palette.copied"), None] {
            rt.update(|s, _| s.palette.notice = notice);
            rt.frame(0.016);
            let tree = rt.accessibility_json();
            let mut live = ["palette-status", "dictation-announcer", "nav-approvals-live"]
                .into_iter()
                .filter_map(|key| node(&tree, key))
                .filter(|n| n.get("states").is_some_and(|v| v.to_string().contains("live-polite")));
            let status = live.next().expect("shell announcer");
            assert!(live.next().is_none(), "{width} {drawer}");
            assert_eq!(
                status.get("name").and_then(Value::as_str),
                Some(t(notice.unwrap_or("dictation.recording")))
            );
        }
    }
}
#[test]
fn shell_announcer_and_pill() {
    let _locale = crate::i18n::locale_lock();
    for (width, agent) in [(390., false), (1280., false), (1280., true)] {
        let mut s = state();
        if agent {
            s.apply_url("/agent/c1");
            let rows = crate::history::parse_companions(
                r#"[{"id":"c1","agentID":"agent","sessionID":"a","displayName":"A"}]"#,
            );
            assert!(s.history.finish_companions(
                s.history.generation,
                &s.route,
                Some(vec![]),
                rows
            ));
        }
        s.chat.recording_fixture();
        assert_eq!(announcement(&s).as_deref(), Some(t("dictation.recording")));
        let rt = runtime(s, width);
        for id in [
            "dictation",
            "dictation-path",
            "dictation-pill",
            "dictation-elapsed",
            "dictation-level",
            "dictation-stop",
            "dictation-cancel",
        ] {
            assert!(has(&rt, id), "{id} {width} {agent}");
        }
        assert_eq!(has(&rt, "companion-announcer"), agent);
        assert_eq!(has(&rt, "dictation-announcer"), width < 500.);
        assert_eq!(has(&rt, "nav-approvals-live"), width > 500.);
    }
}
