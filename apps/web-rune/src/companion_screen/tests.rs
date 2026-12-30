use super::*;
use crate::history::Session;
use rune::{Env, Key, KeyEvent, Mods, Runtime};

mod more;
mod review;

const COMPANIONS: &str = r#"[{"id":"c1","agentID":"a1","sessionID":"s1","displayName":"Milo"},{"id":"c2","agentID":"a1","sessionID":"s2","displayName":"Nia","petID":"pet_1","petNickname":"Bo"}]"#;
const ONE: &str = r#"[{"id":"c1","agentID":"a1","sessionID":"s1","displayName":"Milo"}]"#;
const PETS: &str = r#"{"pets":[{"id":"pet_1","name":"Mia","atlas":{"width":1536,"height":2288,"version":2}},{"id":"pet_2","name":"Bo","atlas":{"width":1536,"height":1872,"version":1}}]}"#;
const JOBS: &str = r#"{"jobs":[
{"id":"j1","kind":"subagent","status":"running","title":"research","sessionID":"s1","childSessionID":"kid1","started":300},
{"id":"j2","kind":"shell","status":"completed","title":"build","sessionID":"kid1","started":200},
{"id":"j3","kind":"shell","status":"running","title":"foreign","sessionID":"s9","started":100}]}"#;

fn session(id: &str, parent: Option<&str>, paused: bool) -> Session {
    Session {
        id: id.into(),
        title: id.into(),
        parent: parent.map(str::to_owned),
        updated: 0.,
        pinned: false,
        archived: false,
        paused,
    }
}

/// Mirrors the wasm spawn completion: one full-parse determination
/// (`finish_companions`), then settle the companion page (chat enter +
/// activity begin + deferred arrival focus).
fn settle(s: &mut AppState, tx: &mut Tx, sessions: Vec<Session>, companions: Option<&str>) {
    let full = companions
        .map(|body| crate::history::parse_companions(body).expect("companions"));
    let route = s.route.clone();
    assert!(s.history.finish_companions(
        s.history.generation,
        &route,
        Some(sessions),
        full,
    ));
    on_history_settled(s, tx);
}

fn runtime(path: &str) -> Runtime<AppState> {
    let mut rt = Runtime::new(
        AppState::from_url(path),
        crate::app::view,
        (1280., 720.),
        Env::new(false, 1.),
    );
    rt.frame(0.016);
    rt
}
fn has(rt: &Runtime<AppState>, id: &str) -> bool {
    rt.elements()
        .iter()
        .any(|e| e.test_id.as_deref() == Some(id))
}
fn focused(rt: &Runtime<AppState>, key: &str) -> bool {
    rt.elements()
        .iter()
        .any(|e| e.focused && e.key.as_deref() == Some(key))
}
fn press(rt: &mut Runtime<AppState>, key: &str) {
    rt.update(|_, tx| tx.focus(key.to_owned(), false));
    rt.frame(0.016);
    rt.key(KeyEvent {
        key: Key::Enter,
        mods: Mods::default(),
    });
    rt.frame(0.016);
    rt.frame(0.016);
}
fn key(rt: &mut Runtime<AppState>, key: Key) {
    rt.key(KeyEvent {
        key,
        mods: Mods::default(),
    });
    // Two frames like `press`: the element snapshot lags one frame behind
    // the state change a key dispatch makes.
    rt.frame(0.016);
    rt.frame(0.016);
}
fn ready_companion() -> Runtime<AppState> {
    let mut rt = runtime("/agent/c1");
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
    rt.frame(0.016);
    rt
}
fn answer_pets(rt: &mut Runtime<AppState>) {
    rt.update(|s, tx| {
        let ticket = s.companion.pets_ticket.expect("pets ticket");
        assert!(browser::complete(
            s,
            tx,
            FetchJob::Pets(ticket),
            Some((200, PETS.into()))
        ));
    });
    rt.frame(0.016);
}

#[test]
fn endpoints_match_react_paths() {
    let odd = "a/b c+d?";
    let enc = "%2F%20%2B%3F";
    let r = create_request("Milo", None);
    assert_eq!(
        (r.method.as_str(), r.url.as_str()),
        ("POST", "/api/companions")
    );
    assert_eq!(r.body.as_deref(), Some(r#"{"displayName":"Milo"}"#));
    let r = create_request("Milo", Some("ag"));
    assert_eq!(
        r.body.as_deref(),
        Some(r#"{"displayName":"Milo","agentID":"ag"}"#)
    );
    let patch = PetPatch {
        pet_id: Some("preset:cat".into()),
        pet_nickname: Some("Bo".into()),
    };
    let r = update_request(odd, &patch);
    assert_eq!(r.method, "PATCH");
    assert_eq!(
        r.url,
        format!("/api/companions/{}", crate::chat_screen::encode(odd))
    );
    assert!(r.url.contains("%2F") && r.url.contains("%20"), "{}", r.url);
    let _ = enc;
    let checks = [
        (pause_request(odd), "POST", format!("/pause")),
        (resume_request(odd), "POST", format!("/resume")),
        (freeze_request(odd), "POST", format!("/freeze")),
        (unfreeze_request(odd), "POST", format!("/unfreeze")),
        (delete_request(odd), "DELETE", String::new()),
        (interrupt_request(odd), "POST", String::new()),
    ];
    for (request, method, suffix) in checks {
        assert_eq!(request.method, method);
        assert!(request.url.ends_with(&suffix), "{}", request.url);
        assert_eq!(request.body.as_deref(), Some("{}"));
    }
    assert_eq!(pause_request("x").url, "/api/companions/x/pause");
    assert_eq!(interrupt_request("x").url, "/api/sessions/x/interrupt");
    let r = prompt_request("x", "hi");
    assert_eq!(r.url, "/api/sessions/x/prompt");
    assert_eq!(
        r.body.as_deref(),
        Some(r#"{"text":"hi","delivery":"queue"}"#)
    );
    assert_eq!(
        sheet_for_pet(Some("pet_1"), &[]).0,
        "/pets/cat-spritesheet.png"
    );
}

#[test]
fn status_and_pet_state_derivation() {
    use CompanionStatus::*;
    assert_eq!(companion_status(Some(true), Some(true)), Some(Waiting));
    assert_eq!(companion_status(Some(true), Some(false)), Some(Paused));
    assert_eq!(companion_status(Some(false), Some(false)), Some(Active));
    assert_eq!(companion_status(Some(false), None), None);
    assert_eq!(companion_status(None, Some(false)), None);
    assert_eq!(companion_status(None, None), None);
    assert_eq!(
        companion_pet_state(Some(false), Some(true)),
        PetState::Waiting
    );
    assert_eq!(
        companion_pet_state(Some(true), Some(false)),
        PetState::Waiting
    );
    assert_eq!(
        companion_pet_state(Some(false), Some(false)),
        PetState::Idle
    );
    assert_eq!(companion_pet_state(None, None), PetState::Idle);
}

#[test]
fn sprite_atlas_mapping() {
    assert_eq!(atlas_rows(1), 9);
    assert_eq!(atlas_rows(2), 11);
    assert_eq!(look_cell(0., 2), (9, 0));
    assert_eq!(look_cell(15., 2), (10, 7));
    assert_eq!(look_cell(16., 2), (9, 0));
    assert_eq!(look_cell(-1., 2), (10, 7));
    assert_eq!(look_cell(f64::NAN, 2), (9, 0));
    assert_eq!(look_cell(3., 1), (0, 0));
    let frame = frame_for(PetState::Waiting, None, false, 2, false);
    assert_eq!(
        (frame.row, frame.col, frame.frames, frame.mode),
        (6, 0, 6, Playback::Loop)
    );
    assert_eq!(frame_for(PetState::Failed, None, true, 2, false).col, 7);
    let done = frame_for(PetState::Waving, None, true, 2, false);
    assert_eq!((done.row, done.mode), (0, Playback::None));
    assert_eq!(
        frame_for(PetState::Idle, None, false, 2, true).mode,
        Playback::None
    );
    assert_eq!(frame_at(PetState::Idle, 0), (0, false));
    assert_eq!(frame_at(PetState::Idle, 120 * 7), (1, false));
    assert_eq!(frame_at(PetState::Waving, 120 * 4), (3, true));
    assert_eq!(frame_at(PetState::Failed, 120 * 9), (7, true));
}

#[test]
fn page_resolution_states() {
    let mut rt = runtime("/agent/c1");
    assert!(has(&rt, "companion-page-loading"));
    rt.update(|s, tx| settle(s, tx, vec![session("s1", None, false)], None));
    // settle() with companions=None keeps records empty but finish marks failed.
    rt.frame(0.016);
    assert!(has(&rt, "companion-page-failed"), "failed state");
    assert!(has(&rt, "companion-page-retry"));

    let mut rt = runtime("/agent/ghost");
    rt.update(|s, tx| settle(s, tx, vec![session("s1", None, false)], Some(ONE)));
    rt.frame(0.016);
    assert!(has(&rt, "companion-page-missing"));
    assert!(has(&rt, "companion-page-home"));

    let rt = ready_companion();
    for id in [
        "companion-header",
        "companion-header-profile",
        "companion-header-call",
        "companion-header-activity",
        "companion-header-customise",
        "companion-header-more",
        "chat-screen",
        "companion-nav",
        "companion-list",
    ] {
        assert!(has(&rt, id), "{id}");
    }
    assert!(
        rt.elements()
            .iter()
            .any(|e| e.test_id.as_deref() == Some("companion-row")),
        "rows"
    );
    assert!(
        rt.elements()
            .iter()
            .any(|e| e.key.as_deref() == Some("companion-row-c1")),
        "row key"
    );
}

#[test]
fn more_menu_pause_completion_and_stale_drop() {
    let mut rt = ready_companion();
    press(&mut rt, "companion-header-more");
    assert!(has(&rt, "companion-more-menu"));
    assert!(has(&rt, "companion-more-browser"));
    assert!(has(&rt, "companion-more-profile"));
    assert!(has(&rt, "companion-more-pause"));
    press(&mut rt, "companion-more-pause");
    assert!(rt.state.companion.header_pause.is_some());
    let ticket = match rt.state.companion.header_pause.as_ref().unwrap() {
        t => HeaderPauseTicket {
            visit: t.visit,
            seq: t.seq,
            menu_seq: t.menu_seq,
            companion: t.companion.clone(),
            paused_now: t.paused_now,
        },
    };
    let job = FetchJob::HeaderPause {
        ticket: HeaderPauseTicket {
            visit: ticket.visit,
            seq: ticket.seq,
            menu_seq: ticket.menu_seq,
            companion: ticket.companion.clone(),
            paused_now: ticket.paused_now,
        },
        request: pause_request("c1"),
    };
    // A completion from a since-closed menu still applies the pause (and
    // refreshes sessions) but must not close the reopened menu.
    rt.update(|s, _tx| s.companion.menu_seq += 1);
    rt.update(|s, tx| assert!(browser::complete(s, tx, job, Some((200, "{}".into())))));
    rt.frame(0.016);
    assert!(rt.state.companion.header_pause.is_none());
    assert_eq!(
        rt.state.companion.panel,
        Panel::More,
        "reopened menu untouched"
    );
    assert!(rt.state.history.pending, "sessions refresh re-armed");
}

#[test]
fn profile_delete_confirm_escape_and_delete_home() {
    let mut rt = ready_companion();
    press(&mut rt, "companion-profile-trigger-c1");
    assert!(has(&rt, "companion-profile"));
    assert!(has(&rt, "companion-profile-pet"));
    assert!(has(&rt, "companion-profile-name"));
    assert!(has(&rt, "companion-profile-pause"));
    assert!(has(&rt, "companion-profile-freeze"));
    assert!(has(&rt, "companion-profile-delete"));
    press(&mut rt, "companion-profile-delete");
    assert!(has(&rt, "companion-delete-confirm-panel"));
    assert!(has(&rt, "companion-delete-confirm"));
    assert!(
        focused(&rt, "companion-delete-cancel"),
        "confirm focuses Cancel"
    );
    key(&mut rt, Key::Escape);
    assert!(
        rt.state.companion.profile_view == ProfileView::Menu,
        "Escape steps back to the menu"
    );
    for _ in 0..60 {
        rt.frame(0.016);
        if !has(&rt, "companion-delete-confirm-panel") {
            break;
        }
    }
    assert!(
        !has(&rt, "companion-delete-confirm-panel"),
        "Escape returns to menu"
    );
    assert!(has(&rt, "companion-profile-delete"));
    press(&mut rt, "companion-profile-delete");
    press(&mut rt, "companion-delete-confirm");
    assert!(rt.state.companion.profile_ticket.is_some());
    rt.update(|s, tx| {
        let stored = s.companion.profile_ticket.as_ref().unwrap();
        let ticket = ProfileTicket {
            visit: stored.visit,
            seq: stored.seq,
            companion: "c1".into(),
            version: "s1".into(),
            action: ProfileAction::Delete,
        };
        assert!(browser::complete(
            s,
            tx,
            FetchJob::Profile {
                ticket,
                request: delete_request("c1")
            },
            Some((200, "{}".into()))
        ));
    });
    rt.frame(0.016);
    assert!(rt.state.history.companion("c1").is_none());
    assert!(
        rt.state.route == Route::Home,
        "delete on companion route goes home"
    );
}

#[test]
fn companion_sidebar_draws_the_assigned_sheet() {
    let mut rt = runtime("/");
    rt.update(|s, _| spawn_load(s));
    let records = COMPANIONS.replace("Nia", "Sheet 1798654177276-t3hm1");
    rt.update(|s, tx| settle(s, tx, vec![session("s2", None, false)], Some(&records)));
    rt.frame(0.016);
    answer_pets(&mut rt);
    assert!(rt.web_images().iter().any(|img| img.url.as_ref() == "/api/pets/pet_1/sheet"));
}

#[test]
fn pet_selection_dirty_save_and_create_seed() {
    let mut rt = ready_companion();
    answer_pets(&mut rt);
    press(&mut rt, "companion-header-customise");
    assert!(has(&rt, "pet-selection-dialog"));
    assert!(has(&rt, "pet-selection-preview"));
    assert!(has(&rt, "pet-selection-nickname"));
    assert!(has(&rt, "pet-selection-create"));
    assert!(!has(&rt, "pet-selection-save"), "clean draft hides Save");
    press(&mut rt, "pet-choice-pet_1");
    assert!(has(&rt, "pet-selection-save"), "dirty draft shows Save");
    press(&mut rt, "pet-selection-save");
    assert!(rt.state.companion.pet_ticket.is_some());
    let wrong = FetchJob::PetSave {
        ticket: PetTicket {
            visit: rt.state.companion.pet_ticket.as_ref().unwrap().visit,
            seq: 9999,
            companion: "c1".into(),
            version: "s1".into(),
            selected: "pet_1".into(),
            nickname: String::new(),
        },
        request: update_request("c1", &PetPatch::default()),
    };
    rt.update(|s, tx| assert!(!browser::complete(s, tx, wrong, Some((200, "{}".into())))));
    rt.update(|s, tx| {
        let stored = s.companion.pet_ticket.as_ref().unwrap();
        let ticket = PetTicket {
            visit: stored.visit,
            seq: stored.seq,
            companion: "c1".into(),
            version: "s1".into(),
            selected: "pet_1".into(),
            nickname: String::new(),
        };
        let body = r#"{"id":"c1","sessionID":"s1","displayName":"Milo","petID":"pet_1"}"#;
        assert!(browser::complete(
            s,
            tx,
            FetchJob::PetSave {
                ticket,
                request: update_request("c1", &PetPatch::default())
            },
            Some((200, body.into()))
        ));
    });
    for _ in 0..40 {
        rt.frame(0.016);
    }
    assert!(!has(&rt, "pet-selection-dialog"), "save closes dialog");
    assert_eq!(
        rt.state.history.companion("c1").unwrap().pet_id.as_deref(),
        Some("pet_1")
    );
}

#[test]
fn create_dialog_validation_success_no_navigate() {
    let mut rt = runtime("/");
    rt.update(|s, tx| settle(s, tx, vec![session("s1", None, false)], Some(ONE)));
    rt.frame(0.016);
    press(&mut rt, "companion-new");
    assert!(has(&rt, "companion-create-dialog"));
    assert!(has(&rt, "companion-create-name"));
    assert!(has(&rt, "companion-create-agent"));
    assert!(has(&rt, "companion-create-submit"));
    press(&mut rt, "companion-create-submit");
    rt.frame(0.016);
    assert!(
        has(&rt, "companion-create-name-error"),
        "empty name rejected"
    );
    rt.update(|s, _| s.companion.create_name = TextEdit::new("x".repeat(81)));
    press(&mut rt, "companion-create-submit");
    assert!(
        has(&rt, "companion-create-name-error"),
        "overlong name rejected"
    );
    rt.update(|s, _| s.companion.create_name = TextEdit::new("Newpal"));
    press(&mut rt, "companion-create-submit");
    assert!(rt.state.companion.create_ticket.is_some());
    rt.update(|s, tx| {
        let stored = s.companion.create_ticket.as_ref().unwrap();
        let ticket = CreateTicket {
            visit: stored.visit,
            seq: stored.seq,
            name: "Newpal".into(),
            agent: None,
        };
        let body = r#"{"id":"c9","sessionID":"s9x","displayName":"Newpal"}"#;
        assert!(browser::complete(
            s,
            tx,
            FetchJob::Create {
                ticket,
                request: create_request("Newpal", None)
            },
            Some((200, body.into()))
        ));
    });
    for _ in 0..40 {
        rt.frame(0.016);
    }
    assert!(!has(&rt, "companion-create-dialog"));
    assert!(
        rt.state.route == Route::Home,
        "create dialog never navigates"
    );
    assert!(rt.state.history.companion("c9").is_some());
    rt.update(|s, tx| settle(s, tx, vec![session("s1", None, false)], Some(COMPANIONS)));
    rt.frame(0.016);
    // companion_limit surfaces the limit copy, ticket cleared for retry.
    press(&mut rt, "companion-new");
    rt.update(|s, _| s.companion.create_name = TextEdit::new("Again"));
    press(&mut rt, "companion-create-submit");
    rt.update(|s, tx| {
        let stored = s.companion.create_ticket.as_ref().unwrap();
        let ticket = CreateTicket {
            visit: stored.visit,
            seq: stored.seq,
            name: "Again".into(),
            agent: None,
        };
        let body = r#"{"error":{"code":"companion_limit"}}"#;
        assert!(browser::complete(
            s,
            tx,
            FetchJob::Create {
                ticket,
                request: create_request("Again", None)
            },
            Some((409, body.into()))
        ));
    });
    rt.frame(0.016);
    assert!(has(&rt, "companion-create-error"));
    assert!(rt.state.companion.create_ticket.is_none());
    assert_eq!(
        rt.state.companion.create_error,
        Some("companion.create.limitReached")
    );
}
