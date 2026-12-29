use super::*;
use rune::{Env, TextEdit as RuneTextEdit};

#[test]
fn create_then_remove_reloads_are_independent() {
    let mut s = ready_state();
    s.branch = RuneTextEdit::new("feat/new");
    let create = s.begin_create().expect("create ticket");
    assert!(matches!(
        s.apply_create(
            create.generation,
            create.seq,
            CreateResult::Created(row("/w/new", Some("feat/new")))
        ),
        CreateApply::Reload
    ));
    assert_eq!(s.pending_reloads.len(), 1);
    // A removal may overlap the post-create reload (React has independent flags).
    assert!(s.open_remove(NOTES));
    let remove = s.begin_remove(false).expect("remove ticket");
    assert!(matches!(
        s.apply_remove(remove.generation, remove.seq, RemoveResult::Removed),
        RemoveApply::Removed
    ));
    assert_eq!(
        s.pending_reloads.len(),
        2,
        "remove reload must not overwrite the create reload"
    );
    assert!(s.creating, "create still waits for its own reload");

    let created = WorktreeList {
        rows: vec![
            row(NOTES, Some("feat/notes")),
            row(RELEASE, None),
            row("/w/new", Some("feat/new")),
        ],
        project_id: Some("proj_1".into()),
    };
    let applied = s
        .apply_reload(create.generation, create.reload_seq, Some(created))
        .expect("create reload");
    assert!(applied.from_create && applied.loaded);
    assert!(!s.creating, "creating clears on its own reload");
    assert_eq!(s.pending_reloads.len(), 1);
    assert!(
        s.apply_reload(
            remove.generation,
            remove.reload_seq + 1,
            Some(WorktreeList::default())
        )
        .is_none(),
        "stale reload seq is ignored"
    );
    assert_eq!(s.pending_reloads.len(), 1);

    let removed = WorktreeList {
        rows: vec![row(RELEASE, None)],
        project_id: Some("proj_1".into()),
    };
    let applied = s
        .apply_reload(remove.generation, remove.reload_seq, Some(removed))
        .expect("remove reload");
    assert!(!applied.from_create && applied.loaded);
    assert_eq!(s.rows, vec![row(RELEASE, None)]);
    assert!(s.pending_reloads.is_empty());
    assert!(!s.creating && !s.removing());
    s.branch = RuneTextEdit::new("feat/again");
    assert!(s.begin_create().is_some(), "create is usable again");
}

#[test]
fn remove_then_create_reloads_are_independent() {
    let mut s = ready_state();
    assert!(s.open_remove(NOTES));
    let remove = s.begin_remove(false).expect("remove ticket");
    assert!(matches!(
        s.apply_remove(remove.generation, remove.seq, RemoveResult::Removed),
        RemoveApply::Removed
    ));
    assert_eq!(s.pending_reloads.len(), 1);
    s.branch = RuneTextEdit::new("feat/new");
    let create = s.begin_create().expect("create ticket");
    assert!(matches!(
        s.apply_create(
            create.generation,
            create.seq,
            CreateResult::Created(row("/w/new", None))
        ),
        CreateApply::Reload
    ));
    assert_eq!(
        s.pending_reloads.len(),
        2,
        "create reload must not overwrite the remove reload"
    );
    assert!(s.creating);

    // The newer create reload settles before the older remove reload.
    let applied = s
        .apply_reload(
            create.generation,
            create.reload_seq,
            Some(WorktreeList {
                rows: vec![
                    row(NOTES, Some("feat/notes")),
                    row(RELEASE, None),
                    row("/w/new", Some("feat/new")),
                ],
                project_id: Some("proj_1".into()),
            }),
        )
        .expect("create reload");
    assert!(applied.from_create && applied.loaded);
    assert!(!s.creating);
    assert_eq!(s.pending_reloads.len(), 1);

    let applied = s
        .apply_reload(
            remove.generation,
            remove.reload_seq,
            Some(WorktreeList {
                rows: vec![row(RELEASE, None)],
                project_id: Some("proj_1".into()),
            }),
        )
        .expect("remove reload");
    assert!(!applied.from_create && applied.loaded);
    assert_eq!(s.rows, vec![row(RELEASE, None)]);
    assert!(s.pending_reloads.is_empty());
    assert!(!s.creating && !s.removing());
}

#[test]
fn double_supersession_keeps_every_operation_reload() {
    let mut s = ready_state();
    // Three overlapping operations: remove -> create -> remove, each with its
    // own reload ticket; a single slot would lose the first two by now.
    assert!(s.open_remove(NOTES));
    let remove1 = s.begin_remove(false).expect("remove 1");
    assert!(matches!(
        s.apply_remove(remove1.generation, remove1.seq, RemoveResult::Removed),
        RemoveApply::Removed
    ));
    assert_eq!(s.pending_reloads.len(), 1);

    s.branch = RuneTextEdit::new("feat/new");
    let create = s.begin_create().expect("create ticket");
    assert!(matches!(
        s.apply_create(
            create.generation,
            create.seq,
            CreateResult::Created(row("/w/new", None))
        ),
        CreateApply::Reload
    ));
    assert_eq!(s.pending_reloads.len(), 2);
    assert!(s.creating);

    assert!(s.open_remove(RELEASE));
    let remove2 = s.begin_remove(true).expect("remove 2");
    assert!(matches!(
        s.apply_remove(remove2.generation, remove2.seq, RemoveResult::Removed),
        RemoveApply::Removed
    ));
    assert_eq!(s.pending_reloads.len(), 3);
    assert!(s.creating, "create reload is still pending");

    // Settle in reverse order: every ticket resolves exactly once.
    let applied = s
        .apply_reload(
            remove2.generation,
            remove2.reload_seq,
            Some(WorktreeList {
                rows: vec![row(NOTES, Some("feat/notes")), row("/w/new", None)],
                project_id: Some("proj_1".into()),
            }),
        )
        .expect("remove 2 reload");
    assert!(!applied.from_create && applied.loaded);
    assert_eq!(s.pending_reloads.len(), 2);
    assert!(s.creating, "creating waits for the create reload only");

    let applied = s
        .apply_reload(
            create.generation,
            create.reload_seq,
            Some(WorktreeList {
                rows: vec![row(NOTES, Some("feat/notes")), row("/w/new", None)],
                project_id: Some("proj_1".into()),
            }),
        )
        .expect("create reload");
    assert!(applied.from_create && applied.loaded);
    assert!(!s.creating);
    assert_eq!(s.pending_reloads.len(), 1);

    let applied = s
        .apply_reload(
            remove1.generation,
            remove1.reload_seq,
            Some(WorktreeList {
                rows: vec![row(RELEASE, None)],
                project_id: Some("proj_1".into()),
            }),
        )
        .expect("remove 1 reload");
    assert!(!applied.from_create && applied.loaded);
    assert!(s.pending_reloads.is_empty());
    assert_eq!(s.rows, vec![row(RELEASE, None)]);
    assert!(!s.creating && !s.removing());
}

#[test]
fn empty_2xx_list_body_is_a_load_error() {
    for status in [200, 204] {
        assert_eq!(
            list_from_outcome(&HttpOutcome::Response(status, String::new())),
            None,
            "empty {status} body is not a usable list"
        );
    }
    let mut s = ready_state();
    s.branch = RuneTextEdit::new("feat/new");
    let create = s.begin_create().expect("create ticket");
    assert!(matches!(
        s.apply_create(
            create.generation,
            create.seq,
            CreateResult::Created(row("/w/new", None))
        ),
        CreateApply::Reload
    ));
    let applied = s
        .apply_reload(
            create.generation,
            create.reload_seq,
            list_from_outcome(&HttpOutcome::Response(204, String::new())),
        )
        .expect("reload consumed");
    assert!(applied.from_create && !applied.loaded);
    assert!(!s.creating);
    assert_eq!(s.status, LoadStatus::Error);
    let mut loading = State::default();
    let request = loading.start_load().expect("arm");
    assert!(
        loading.apply_load(
            loading.generation,
            request,
            list_from_outcome(&HttpOutcome::Transport)
        )
    );
    assert_eq!(loading.status, LoadStatus::Error);
}

#[test]
fn create_reload_success_settles_focus_from_status_to_submit() {
    let mut app = AppState::from_url("/worktrees");
    // Keep SUBMIT enabled (React disables it when the branch draft is empty,
    // so a focus request on a disabled control is intentionally dropped).
    app.worktrees.branch = RuneTextEdit::new("feat/next");
    let mut rt = rune::Runtime::new(
        app,
        crate::worktrees_screen::view,
        (800.0, 1400.0),
        Env::new(false, 1.0),
    );
    rt.frame(0.0);
    rt.update(|_, tx| tx.focus(STATUS, false));
    rt.frame(0.0);
    assert!(
        rt.elements()
            .iter()
            .any(|e| e.focused && e.key.as_deref() == Some(STATUS))
    );
    rt.update(|_, tx| browser::settle(tx, SUBMIT));
    rt.frame(0.0);
    assert!(
        rt.elements()
            .iter()
            .any(|e| e.focused && e.key.as_deref() == Some(SUBMIT)),
        "post-create success restores focus to the submit button, not the announcer"
    );
    rt.update(|_, tx| tx.focus(HEADING, false));
    rt.frame(0.0);
    rt.update(|_, tx| browser::settle(tx, SUBMIT));
    rt.frame(0.0);
    assert!(
        rt.elements()
            .iter()
            .any(|e| e.focused && e.key.as_deref() == Some(HEADING)),
        "displaced-only settle preserves focus moved elsewhere"
    );
}
