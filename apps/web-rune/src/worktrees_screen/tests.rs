use super::*;

#[cfg(test)]
#[path = "render_tests.rs"]
mod render_tests;
#[cfg(test)]
#[path = "state_tests.rs"]
mod state_tests;
use crate::islands::remove_worktree_copy;
use rune::rune_json::Value;
use rune::{Env, Key, KeyEvent, Mods, TextEdit as RuneTextEdit};

const NOTES: &str = "/workspace/.worktrees/notes";
const RELEASE: &str = "/workspace/.worktrees/release";

fn row(directory: &str, branch: Option<&str>) -> WorktreeInfo {
    WorktreeInfo {
        directory: directory.into(),
        branch: branch.map(str::to_owned),
    }
}
fn ready(rows: Vec<WorktreeInfo>) -> State {
    State {
        status: LoadStatus::Ready,
        project_id: Some("proj_1".into()),
        rows,
        ..State::default()
    }
}
fn ready_state() -> State {
    ready(vec![row(NOTES, Some("feat/notes")), row(RELEASE, None)])
}
fn body_of(request: &FetchRequest) -> Value {
    rune::rune_json::parse_owned(request.body.as_deref().expect("body")).expect("json body")
}
fn outcome(status: u16, code: &str) -> HttpOutcome {
    HttpOutcome::Response(
        status,
        format!(r#"{{"error":{{"code":"{code}","message":"x"}}}}"#),
    )
}

#[test]
fn list_normalize_matches_react_envelope() {
    let body = r#"{"projectID":"proj_1","worktrees":[
        {"directory":"/w/a","branch":"feat/a","name":"a","strategy":"s"},
        {"directory":"/w/b"},
        {"directory":"/w/c","branch":7},
        {"directory":"/w/d","branch":""},
        {"directory":"","branch":"x"},
        {"branch":"no-directory"},
        {"directory":"/w/a","branch":"dupe"}]}"#;
    let list = list_from(200, body).expect("list");
    assert_eq!(list.project_id.as_deref(), Some("proj_1"));
    assert_eq!(
        list.rows,
        vec![
            row("/w/a", Some("feat/a")),
            row("/w/b", None),
            row("/w/c", None),
            row("/w/d", None),
        ]
    );
    // React tolerates a missing/non-array list and keeps the project.
    let bare = list_from(200, r#"{"projectID":"p"}"#).expect("bare");
    assert_eq!(bare.rows, vec![]);
    assert_eq!(bare.project_id.as_deref(), Some("p"));
    for body in ["[]", "42", "\"x\"", "null"] {
        let list = list_from(200, body).expect("non-object root reads empty");
        assert_eq!(list, WorktreeList::default(), "{body}");
    }
    for (status, body) in [(500, body), (200, "garbage"), (200, "")] {
        assert_eq!(list_from(status, body), None, "{status} {body}");
    }
    assert_eq!(
        list_from(
            200,
            r#"{"projectID":7,"worktrees":[{"directory":"/w/a","branch":null}]}"#
        )
        .expect("list"),
        WorktreeList {
            rows: vec![row("/w/a", None)],
            project_id: None
        }
    );
}

#[test]
fn error_code_only_structured_non2xx() {
    assert_eq!(
        outcome(409, "worktree_dirty").error_code().as_deref(),
        Some("worktree_dirty")
    );
    assert_eq!(outcome(200, "worktree_dirty").error_code(), None);
    assert_eq!(HttpOutcome::Transport.error_code(), None);
    assert_eq!(
        HttpOutcome::Response(409, "not json".into()).error_code(),
        None
    );
    assert_eq!(
        HttpOutcome::Response(409, r#"{"error":{"code":7}}"#.into()).error_code(),
        None
    );
    assert_eq!(
        HttpOutcome::Response(409, r#"{"error":"worktree_dirty"}"#.into()).error_code(),
        None
    );
}

#[test]
fn create_problem_mapping_failed_exists_limit() {
    for (out, expected) in [
        (outcome(409, "worktree_exists"), CreateProblem::Exists),
        (outcome(409, "worktree_limit"), CreateProblem::Limit),
        (outcome(400, "worktree_invalid"), CreateProblem::Failed),
        (outcome(500, "other"), CreateProblem::Failed),
        (HttpOutcome::Transport, CreateProblem::Failed),
        (
            HttpOutcome::Response(201, r#"{"branch":"x"}"#.into()),
            CreateProblem::Failed,
        ),
        (
            HttpOutcome::Response(201, "garbage".into()),
            CreateProblem::Failed,
        ),
    ] {
        assert_eq!(
            create_result_from(&out),
            CreateResult::Problem(expected),
            "{out:?}"
        );
    }
    let created =
        HttpOutcome::Response(201, r#"{"directory":"/w/new","branch":"feat/new"}"#.into());
    assert_eq!(
        create_result_from(&created),
        CreateResult::Created(row("/w/new", Some("feat/new")))
    );
}

#[test]
fn remove_problem_mapping_dirty_unknown_failed() {
    for (out, expected) in [
        (outcome(409, "worktree_dirty"), RemoveProblem::Dirty),
        (outcome(404, "worktree_unknown"), RemoveProblem::Unknown),
        (outcome(500, "other"), RemoveProblem::Failed),
        (HttpOutcome::Transport, RemoveProblem::Failed),
    ] {
        assert_eq!(
            remove_result_from(&out),
            RemoveResult::Problem(expected),
            "{out:?}"
        );
    }
    assert_eq!(
        remove_result_from(&HttpOutcome::Response(200, r#"{"ok":true}"#.into())),
        RemoveResult::Removed
    );
    assert_eq!(
        remove_result_from(&HttpOutcome::Response(204, String::new())),
        RemoveResult::Removed
    );
}

#[test]
fn create_request_trims_and_omits_empty_optionals() {
    let mut s = ready_state();
    s.branch = RuneTextEdit::new("  feat/x  ");
    s.from = RuneTextEdit::new(" main ");
    s.name = RuneTextEdit::new("   ");
    let ticket = s.begin_create().expect("ticket");
    assert_eq!(ticket.ref_name, "feat/x");
    assert_eq!(ticket.request.method, "POST");
    assert_eq!(ticket.request.url, LIST_URL);
    assert_eq!(
        body_of(&ticket.request),
        rune::rune_json::parse_owned(r#"{"branch":"feat/x","from":"main"}"#).unwrap()
    );
    assert!(s.creating);
    assert!(
        s.begin_create().is_none(),
        "second submit while creating is a no-op"
    );

    let mut blank = ready_state();
    blank.branch = RuneTextEdit::new("   ");
    assert!(blank.begin_create().is_none());
    assert!(!blank.creating);

    let mut named = ready_state();
    named.branch = RuneTextEdit::new("feat/y");
    named.name = RuneTextEdit::new(" Why ");
    let ticket = named.begin_create().expect("ticket");
    assert_eq!(
        body_of(&ticket.request),
        rune::rune_json::parse_owned(r#"{"branch":"feat/y","name":"Why"}"#).unwrap()
    );
}

#[test]
fn create_success_clears_fields_sets_notice_and_reload_applies() {
    let _locale = crate::i18n::locale_lock();
    let mut s = ready_state();
    s.branch = RuneTextEdit::new("feat/new");
    s.from = RuneTextEdit::new("main");
    let ticket = s.begin_create().expect("ticket");
    let (generation, seq, reload_seq) = (ticket.generation, ticket.seq, ticket.reload_seq);
    // Stale seq: ignored, fields and busy state untouched.
    assert!(matches!(
        s.apply_create(
            generation,
            seq + 1,
            CreateResult::Created(row("/w/x", Some("feat/x")))
        ),
        CreateApply::Ignored
    ));
    assert_eq!(s.branch.text, "feat/new");
    assert!(s.creating);
    // Created without a reported branch falls back to the submitted ref.
    assert!(matches!(
        s.apply_create(
            generation,
            seq,
            CreateResult::Created(row("/workspace/.worktrees/feat-new", None))
        ),
        CreateApply::Reload
    ));
    assert_eq!(s.branch.text, "");
    assert_eq!(s.from.text, "");
    assert_eq!(s.name.text, "");
    assert!(s.creating, "busy until the reload settles, like React");
    assert_eq!(s.create_problem, None);
    let expected = fmt(
        "worktrees.create.created",
        &[
            ("directory", Arg::Text("/workspace/.worktrees/feat-new")),
            ("branch", Arg::Text("feat/new")),
        ],
    );
    assert_eq!(s.notice.as_deref(), Some(expected.as_str()));
    assert_eq!(
        s.rows.len(),
        2,
        "no optimistic insert; the reload is authoritative"
    );

    // Stale reload seq resurrects nothing.
    let stale = WorktreeList {
        rows: vec![row("/w/stale", None)],
        project_id: None,
    };
    assert!(
        s.apply_reload(generation, reload_seq + 1, Some(stale))
            .is_none()
    );
    assert_eq!(s.rows.len(), 2);
    assert!(s.creating);

    let fresh = WorktreeList {
        rows: vec![
            row(NOTES, Some("feat/notes")),
            row(RELEASE, None),
            row("/workspace/.worktrees/feat-new", Some("feat/new")),
        ],
        project_id: Some("proj_1".into()),
    };
    let applied = s
        .apply_reload(generation, reload_seq, Some(fresh))
        .expect("reload");
    assert!(applied.from_create && applied.loaded);
    assert!(!s.creating);
    assert_eq!(s.rows.len(), 3);
    assert_eq!(s.status, LoadStatus::Ready);
}

#[test]
fn create_failure_keeps_fields_and_sets_problem() {
    let mut s = ready_state();
    s.branch = RuneTextEdit::new("feat/dup");
    let ticket = s.begin_create().expect("ticket");
    assert!(matches!(
        s.apply_create(
            ticket.generation,
            ticket.seq,
            CreateResult::Problem(CreateProblem::Exists)
        ),
        CreateApply::Failed
    ));
    assert!(!s.creating);
    assert_eq!(
        s.branch.text, "feat/dup",
        "React keeps the draft on failure"
    );
    assert_eq!(s.create_problem, Some(CreateProblem::Exists));
    assert_eq!(CreateProblem::Exists.key(), "worktrees.create.exists");
    assert_eq!(s.notice, None);
}

#[test]
fn remove_dirty_refusal_is_shown_not_autoforced_then_force_works() {
    let mut s = ready_state();
    s.notice = Some("created earlier".into());
    assert!(s.open_remove(NOTES));
    assert_eq!(s.target.as_ref().unwrap().directory, NOTES);
    assert_eq!(
        s.opener_key.as_deref(),
        Some(remove_button_key(NOTES).as_str())
    );
    assert_eq!(s.remove_problem, None);

    let plain = s.begin_remove(false).expect("plain ticket");
    assert_eq!(plain.request.method, "DELETE");
    assert!(
        plain.request.url.contains("force=false"),
        "{}",
        plain.request.url
    );
    assert!(
        plain
            .request
            .url
            .contains(&crate::chat_screen::encode(NOTES))
    );
    assert_eq!(plain.request.body.as_deref(), Some("{}"));
    assert!(s.removing());
    assert!(s.begin_remove(true).is_none(), "one flight at a time");

    // The dirty refusal applies as a problem; nothing retries forced.
    assert!(matches!(
        s.apply_remove(
            plain.generation,
            plain.seq,
            RemoveResult::Problem(RemoveProblem::Dirty)
        ),
        RemoveApply::Problem(REMOVE_CONFIRM)
    ));
    assert!(!s.removing());
    assert_eq!(
        s.target.as_ref().unwrap().directory,
        NOTES,
        "dialog stays open"
    );
    assert_eq!(s.remove_problem, Some(RemoveProblem::Dirty));
    assert_eq!(RemoveProblem::Dirty.key(), "worktrees.remove.dirty");

    // Only the dialog's explicit Force action sends force=true.
    let forced = s.begin_remove(true).expect("force ticket");
    assert!(
        forced.request.url.contains("force=true"),
        "{}",
        forced.request.url
    );
    assert!(matches!(
        s.apply_remove(forced.generation, forced.seq, RemoveResult::Removed),
        RemoveApply::Removed
    ));
    assert_eq!(s.target, None);
    assert_eq!(s.notice, None, "React clears the notice on removal");
    assert_eq!(s.rows.len(), 2, "rows wait for the authoritative reload");

    let applied = s
        .apply_reload(
            forced.generation,
            forced.reload_seq,
            Some(WorktreeList {
                rows: vec![row(RELEASE, None)],
                project_id: Some("proj_1".into()),
            }),
        )
        .expect("reload");
    assert!(!applied.from_create && applied.loaded);
    assert_eq!(s.rows, vec![row(RELEASE, None)]);
}

#[test]
fn remove_focus_target_prefers_opener_then_heading() {
    let mut s = ready_state();
    assert!(s.open_remove(NOTES));
    assert_eq!(s.focus_target(false), remove_button_key(NOTES));
    assert_eq!(s.focus_target(true), HEADING);
    // Opener gone (e.g. a reload dropped the row): heading fallback.
    s.rows.retain(|r| r.directory != NOTES);
    assert_eq!(s.focus_target(false), HEADING);
    // Cancel returns focus to the (restored) opener and clears state.
    s.rows.push(row(NOTES, Some("feat/notes")));
    assert_eq!(
        s.cancel_remove().as_deref(),
        Some(remove_button_key(NOTES).as_str())
    );
    assert_eq!(s.target, None);
    assert_eq!(s.opener_key, None);
    assert!(s.cancel_remove().is_none(), "no dialog, no cancel");

    // Cancel is refused during a removal flight (React guard).
    assert!(s.open_remove(RELEASE));
    let _ticket = s.begin_remove(false).expect("ticket");
    assert!(s.cancel_remove().is_none());
    assert!(s.target.is_some());
}

#[test]
fn load_apply_retry_token_and_stale_generation() {
    let mut s = State::default();
    assert_eq!(s.status, LoadStatus::Loading);
    let request = s.start_load().expect("arm");
    assert!(s.start_load().is_none(), "same flight does not re-arm");
    let list = WorktreeList {
        rows: vec![row(NOTES, Some("feat/notes"))],
        project_id: Some("proj_1".into()),
    };
    assert!(
        !s.apply_load(99, request, Some(list.clone())),
        "stale generation"
    );
    assert!(s.apply_load(s.generation, request, Some(list.clone())));
    assert_eq!(s.status, LoadStatus::Ready);
    assert_eq!(s.rows.len(), 1);
    assert!(
        !s.apply_load(s.generation, request, Some(list)),
        "consumed token"
    );

    // Failure lands on Error; a retry re-arms a fresh token.
    let mut s = State::default();
    let request = s.start_load().expect("arm");
    assert!(s.apply_load(s.generation, request, None));
    assert_eq!(s.status, LoadStatus::Error);
    assert!(s.start_load().is_none(), "no load flight outside Loading");
    s.status = LoadStatus::Loading;
    s.request = s.request.wrapping_add(1);
    let retry = s.start_load().expect("retry arm");
    assert_ne!(retry, request);
    assert!(
        !s.apply_load(s.generation, request, None),
        "pre-retry token is stale"
    );
}

#[test]
fn reset_invalidates_every_flight_kind() {
    let mut app = AppState::from_url("/worktrees");
    app.worktrees = ready_state();
    app.worktrees.branch = RuneTextEdit::new("feat/x");
    let create = app.worktrees.begin_create().expect("create");
    assert!(app.worktrees.open_remove(NOTES));
    let remove = app.worktrees.begin_remove(false).expect("remove");
    let load_request = {
        app.worktrees.status = LoadStatus::Loading;
        app.worktrees.start_load().expect("load")
    };
    let generation = app.worktrees.generation;
    reset(&mut app);
    let w = &mut app.worktrees;
    assert_eq!(w.status, LoadStatus::Loading);
    assert!(w.rows.is_empty() && w.project_id.is_none() && w.target.is_none());
    assert!(!w.creating && !w.removing());
    assert!(matches!(
        w.apply_create(
            create.generation,
            create.seq,
            CreateResult::Created(row("/w/x", None))
        ),
        CreateApply::Ignored
    ));
    assert!(matches!(
        w.apply_remove(remove.generation, remove.seq, RemoveResult::Removed),
        RemoveApply::Ignored
    ));
    assert!(!w.apply_load(generation, load_request, None));
    assert!(
        w.apply_reload(remove.generation, remove.reload_seq, None)
            .is_none()
    );
    assert_eq!(w.rows, vec![], "nothing resurrects after the boundary");
    assert_eq!(w.notice, None);
}

#[test]
fn seat_helpers_match_copy_modules() {
    // Note: 18 cols, 20 pt/line + 16 pt padding, +2 pt borders natively.
    let note = t("worktrees.note");
    let seat = crate::islands::worktrees_note_copy::host_seat(note).expect("catalog seat");
    assert_eq!(note_min_height(note), Some(seat as f32 + 2.0));
    assert_eq!(note_min_height(""), Some(38.0));
    assert_eq!(
        note_min_height(&"z".repeat(crate::islands::worktrees_note_copy::NOTE_COLUMNS * 15)),
        Some(318.0)
    );
    assert_eq!(
        note_min_height(&"z".repeat(crate::islands::worktrees_note_copy::NOTE_COLUMNS * 16)),
        None,
        "oversized copy keeps natural height"
    );
    // Dialog: island seat minus the Kit-rendered title portion.
    let title = "Remove this worktree?";
    let body = fmt("worktrees.remove.body", &[("directory", Arg::Text("foo"))]);
    let dirty = t("worktrees.remove.dirtyBody");
    let seat = remove_worktree_copy::host_seat(title, &body, dirty).expect("dialog seat");
    let title_lines = title
        .chars()
        .count()
        .div_ceil(remove_worktree_copy::TITLE_COLUMNS)
        .max(1);
    assert_eq!(
        dialog_body_min_height(title, Some(seat)),
        Some((seat - title_lines as i32 * 24 - 12).max(40) as f32)
    );
    let long_body = fmt(
        "worktrees.remove.body",
        &[("directory", Arg::Text(&"/w/".repeat(200)))],
    );
    assert_eq!(
        remove_worktree_copy::host_seat(title, &long_body, dirty),
        None
    );
    assert_eq!(dialog_body_min_height(title, None), None);
}

