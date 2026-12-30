use super::super::*;
use super::*;
use rune::{Env, Key, KeyEvent, Mods, TextEdit as RuneTextEdit};

fn runtime_with(state: State) -> rune::Runtime<AppState> {
    let mut app = AppState::from_url("/worktrees");
    app.worktrees = state;
    let mut rt = rune::Runtime::new(app, view, (800.0, 1400.0), Env::new(false, 1.0));
    rt.frame(0.0);
    rt
}
fn elem<'a>(rt: &'a rune::Runtime<AppState>, key: &str) -> rune::ElementInfo {
    rt.elements()
        .into_iter()
        .find(|el| el.key.as_deref() == Some(key) && !el.exiting)
        .unwrap_or_else(|| panic!("no element keyed {key}"))
}
fn by_testid(rt: &rune::Runtime<AppState>, id: &str) -> Vec<rune::ElementInfo> {
    rt.elements()
        .into_iter()
        .filter(|el| el.test_id.as_deref() == Some(id) && !el.exiting)
        .collect()
}
fn focused_key(rt: &rune::Runtime<AppState>) -> Option<String> {
    rt.elements()
        .iter()
        .find(|e| e.focused)
        .and_then(|e| e.key.clone())
}
fn click(rt: &mut rune::Runtime<AppState>, key: &str) {
    let _ = rt.accessibility_action(key, rune::a11y::Action::Click, None);
    rt.frame(1.0 / 60.0);
}

#[test]
fn render_ready_rows_match_react_testids_and_labels() {
    let _locale = crate::i18n::locale_lock();
    let rt = runtime_with(ready_state());
    for id in [
        "worktrees-note",
        "worktrees-project",
        "worktrees-list",
        "worktree-create-submit",
        STATUS,
    ] {
        assert!(!by_testid(&rt, id).is_empty(), "missing testid {id}");
    }
    assert_eq!(by_testid(&rt, "worktree-row").len(), 2);
    let directories: Vec<String> = by_testid(&rt, "worktree-directory")
        .iter()
        .filter_map(|el| el.text.clone())
        .collect();
    assert_eq!(directories, vec![NOTES.to_owned(), RELEASE.to_owned()]);
    assert_eq!(by_testid(&rt, "worktree-branch").len(), 1);
    assert_eq!(by_testid(&rt, "worktree-branch-unknown").len(), 1);
    assert_eq!(
        elem(&rt, &remove_button_key(NOTES)).label.as_deref(),
        Some(
            fmt(
                "worktrees.action.remove",
                &[("directory", Arg::Text(NOTES))]
            )
            .as_str()
        )
    );
    assert_eq!(
        elem(&rt, "worktrees-project").text.as_deref(),
        Some(fmt("worktrees.project", &[("project", Arg::Text("proj_1"))]).as_str())
    );
    for key in [
        BRANCH_KEY,
        FROM_KEY,
        NAME_KEY,
        "worktrees-create-heading",
        HEADING,
    ] {
        elem(&rt, key);
    }
    // The persistent announcer is mounted in every state (inside the
    // screen subtree, approvals lesson).
    assert!(elem(&rt, STATUS).focusable);
}

#[test]
fn render_loading_empty_and_error_states() {
    let _locale = crate::i18n::locale_lock();
    let loading = runtime_with(State::default());
    assert_eq!(by_testid(&loading, "worktrees-loading").len(), 1);
    assert!(by_testid(&loading, "worktrees-list").is_empty());
    elem(&loading, STATUS);

    let empty = runtime_with(ready(vec![]));
    assert_eq!(by_testid(&empty, "worktrees-empty").len(), 1);
    elem(&empty, STATUS);

    let mut err = State::default();
    err.status = LoadStatus::Error;
    let rt = runtime_with(err);
    let banner = elem(&rt, "worktrees-load-error");
    assert_eq!(banner.text.as_deref(), Some(t("worktrees.loadFailed")));
    elem(&rt, RETRY);
    elem(&rt, STATUS);
}

#[test]
fn note_seat_renders_at_catalog_height() {
    let _locale = crate::i18n::locale_lock();
    let mut app = AppState::from_url("/worktrees");
    app.worktrees = ready_state();
    let mut rt = rune::Runtime::new(app, view, (320.0, 1400.0), Env::new(false, 1.0));
    rt.frame(0.0);
    let seat = crate::islands::worktrees_note_copy::host_seat(t("worktrees.note"))
        .expect("catalog seat fits");
    let note = elem(&rt, "worktrees-note");
    assert_eq!(
        note.rect[3],
        seat as f32 + 2.0,
        "note height mirrors the host seat"
    );
}

#[test]
fn app_dispatch_renders_the_screen_for_the_route() {
    let mut rt = rune::Runtime::new(
        AppState::from_url("/worktrees"),
        crate::app::view,
        (800.0, 1200.0),
        Env::new(false, 1.0),
    );
    rt.frame(0.0);
    assert_eq!(
        rt.elements()
            .iter()
            .filter(|el| el.key.as_deref() == Some("worktrees-screen"))
            .count(),
        1
    );
    assert!(!by_testid(&rt, "worktrees-loading").is_empty());
}

#[test]
fn remove_dialog_opens_on_cancel_focuses_and_escape_restores() {
    let _locale = crate::i18n::locale_lock();
    let mut rt = runtime_with(ready_state());
    click(&mut rt, &remove_button_key(NOTES));
    rt.frame(1.0 / 60.0);
    // Alertdialog copy: title is the Kit heading, body and dirty-body
    // paragraphs name the force case before any button is pressed.
    let tree = rt.accessibility_json().to_string();
    assert!(tree.contains(t("worktrees.remove.title")), "{tree}");
    assert!(
        tree.contains(&fmt(
            "worktrees.remove.body",
            &[("directory", Arg::Text(NOTES))]
        )),
        "{tree}"
    );
    assert!(tree.contains(t("worktrees.remove.dirtyBody")), "{tree}");
    for key in [REMOVE_CANCEL, REMOVE_CONFIRM, REMOVE_FORCE] {
        elem(&rt, key);
    }
    assert_eq!(
        focused_key(&rt).as_deref(),
        Some(REMOVE_CANCEL),
        "focus lands on safe Cancel"
    );
    rt.key(KeyEvent {
        key: Key::Escape,
        mods: Mods::default(),
    });
    rt.frame(1.0 / 60.0);
    assert!(
        rt.elements()
            .iter()
            .all(|el| el.key.as_deref() != Some(REMOVE_CONFIRM) || el.exiting),
        "dialog closed on Escape"
    );
    assert_eq!(
        focused_key(&rt).as_deref(),
        Some(remove_button_key(NOTES).as_str()),
        "focus returns to the opener row button"
    );
}

#[test]
fn remove_dialog_testid_resolves_once_when_open_and_absent_when_closed() {
    let mut rt = runtime_with(ready_state());
    assert!(by_testid(&rt, DIALOG_KEY).is_empty());
    assert!(
        by_testid(&rt, DIALOG_CONTENT).is_empty(),
        "no invented worktree-remove-content testid"
    );
    click(&mut rt, &remove_button_key(NOTES));
    rt.frame(1.0 / 60.0);
    assert_eq!(by_testid(&rt, DIALOG_KEY).len(), 1);
    assert!(by_testid(&rt, DIALOG_CONTENT).is_empty());
    rt.key(KeyEvent {
        key: Key::Escape,
        mods: Mods::default(),
    });
    rt.frame(1.0 / 60.0);
    assert!(by_testid(&rt, DIALOG_KEY).is_empty());
}

#[test]
fn oversized_remove_dialog_keeps_actions_inside_panel() {
    let long = format!("/workspace/.worktrees/{}", "x".repeat(380));
    assert!(long.len() >= 400);
    let mut state = ready(vec![row(&long, Some("feat/long"))]);
    assert!(state.open_remove(&long));
    let mut app = AppState::from_url("/worktrees");
    app.worktrees = state;
    let mut rt = rune::Runtime::new(app, view, (320.0, 240.0), Env::new(false, 1.0));
    rt.frame(0.0);
    let panel = elem(&rt, &format!("{DIALOG_KEY}-dialog"));
    let [px, py, pw, ph] = panel.rect;
    assert!(ph <= 240.0 - 32.0 + 0.5, "fit panel capped to viewport: {panel:?}");
    for key in [REMOVE_CANCEL, REMOVE_CONFIRM, REMOVE_FORCE] {
        let button = elem(&rt, key);
        let [bx, by, bw, bh] = button.rect;
        assert!(
            bx >= px - 0.5 && bx + bw <= px + pw + 0.5,
            "{key} outside panel horizontally: {button:?} in {panel:?}"
        );
        assert!(
            by >= py - 0.5 && by + bh <= py + ph + 0.5,
            "{key} outside panel vertically: {button:?} in {panel:?}"
        );
    }
    assert_eq!(by_testid(&rt, DIALOG_KEY).len(), 1);
}

#[test]
fn create_submit_without_bridge_shows_generic_failure_and_keeps_draft() {
    let _locale = crate::i18n::locale_lock();
    let mut rt = runtime_with(ready_state());
    rt.update(|state, _| {
        state.worktrees.branch = RuneTextEdit::new("feat/headless");
    });
    rt.frame(1.0 / 60.0);
    click(&mut rt, SUBMIT);
    let error = elem(&rt, CREATE_ERROR);
    assert_eq!(error.text.as_deref(), Some(t("worktrees.create.failed")));
    assert_eq!(rt.state.worktrees.branch.text, "feat/headless");
    assert_eq!(
        rt.state.worktrees.create_problem,
        Some(CreateProblem::Failed)
    );
}

#[test]
fn remove_confirm_without_bridge_shows_failure_and_stays_open() {
    let _locale = crate::i18n::locale_lock();
    let mut rt = runtime_with(ready_state());
    click(&mut rt, &remove_button_key(RELEASE));
    rt.frame(1.0 / 60.0);
    click(&mut rt, REMOVE_CONFIRM);
    let error = elem(&rt, "worktree-remove-error");
    assert_eq!(error.text.as_deref(), Some(t("worktrees.remove.failed")));
    assert_eq!(
        rt.state.worktrees.target.as_ref().unwrap().directory,
        RELEASE
    );
    assert_eq!(
        rt.state.worktrees.remove_problem,
        Some(RemoveProblem::Failed)
    );
    // The plain confirm never sent force: the retained ticket-free
    // failure is the generic one, and Force remains a separate action.
    elem(&rt, REMOVE_FORCE);
}
