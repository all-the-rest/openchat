use super::*;
use rune::{Env, Key, KeyEvent, Mods, Runtime, rune_json};
type Task = (Ticket, Job);
fn target() -> Target {
    Target {
        session: "s".into(),
        doc: "d".into(),
        clicked: "v1".into(),
        content: "a".repeat(64),
        kind: "text".into(),
        title: "Clicked".into(),
    }
}
fn row_json(n: u64) -> String {
    let content = char::from(b'a' + n as u8 - 1).to_string().repeat(64);
    format!(
        r#"{{"documentID":"d","versionID":"v{n}","parentVersionID":"v{}","version":{n},"kind":"text","title":"Title {n}","createdAt":"2026-01-01","contentID":"{content}","bytes":3,"url":"not-used","expiresAt":"2026-01-02"}}"#,
        n - 1
    )
}
fn list(head: u64) -> String {
    format!(
        "[{}]",
        (1..=head).rev().map(row_json).collect::<Vec<_>>().join(",")
    )
}
fn response(e: &mut State, (ticket, job): Task, status: u16, body: &str) -> Option<Task> {
    e.complete(ticket, job, status, body.into())
}
fn ready() -> State {
    let mut e = State::default();
    let task = e.start(target()).unwrap();
    let load = response(&mut e, task, 200, &list(2)).unwrap();
    assert_eq!(
        browser::request(&target(), &load.1).url,
        viewer::path(&"b".repeat(64), true)
    );
    response(&mut e, load, 200, "two");
    e
}
fn edit(e: &mut State, text: &str) {
    e.draft = TextEdit::new(text);
    e.edited()
}
fn body(task: &Task) -> rune_json::Value {
    let request = browser::request(&target(), &task.1);
    assert_eq!(request.method, "POST");
    assert_eq!(request.url, "/api/artifacts/documents");
    rune_json::parse_owned(&request.body.unwrap()).unwrap()
}
fn conflict() -> State {
    let mut e = ready();
    edit(&mut e, "mine");
    let save = e.save().unwrap();
    let raw = format!(
        r#"{{"error":{{"code":"artifact_conflict"}},"current":{},"parent":{},"parentVersionID":"v2"}}"#,
        row_json(3),
        row_json(2)
    );
    let compare = response(&mut e, save, 409, &raw).unwrap();
    response(&mut e, compare, 200, "theirs");
    e
}
#[test]
fn endpoints_and_owner_payload() {
    assert_eq!(
        versions_url("a &/ü"),
        "/api/artifacts/documents/a%20%26%2F%C3%BC/versions"
    );
    let mut e = ready();
    assert_eq!(e.source, "two");
    edit(&mut e, "new\n\"text\"");
    let save = e.save().unwrap();
    let value = body(&save);
    let rune_json::Value::Object(fields) = &value else {
        panic!()
    };
    assert_eq!(fields.len(), 6);
    for (field, expected) in [
        ("sessionID", "s"),
        ("documentID", "d"),
        ("parentVersionID", "v2"),
        ("title", "Title 2"),
        ("kind", "text"),
        ("content", "new\n\"text\""),
    ] {
        assert_eq!(value.get(field).unwrap().as_str(), Some(expected));
    }
    assert!(e.save().is_none());
}
#[test]
fn success_rebases_without_erasing_later_typing() {
    let mut e = ready();
    edit(&mut e, "first");
    let save = e.save().unwrap();
    edit(&mut e, "later");
    response(&mut e, save, 201, &row_json(3));
    assert_eq!(e.source, "first");
    assert_eq!(e.draft.text, "later");
    assert_eq!(e.saved, None);
    let next = e.save().unwrap();
    assert_eq!(
        body(&next).get("parentVersionID").unwrap().as_str(),
        Some("v3")
    );
    response(&mut e, next, 201, &row_json(4));
    assert!(!e.dirty());
    assert_eq!(e.saved, Some(4));
    assert_eq!(e.versions.len(), 4);
}
#[test]
fn invalid_failure_and_malformed_success_are_retryable() {
    let mut e = ready();
    edit(&mut e, "mine");
    for (status, raw) in [
        (400, "bad"),
        (500, ""),
        (0, ""),
        (409, "{}"),
        (201, "{}"),
        (201, &row_json(4)[..]),
    ] {
        let task = e.save().unwrap();
        response(&mut e, task, status, raw);
        assert_eq!(
            e.error,
            Some(if status == 400 {
                "document.saveRejected"
            } else {
                "document.saveFailed"
            })
        );
        assert_eq!(e.draft.text, "mine");
        assert!(e.can_save());
    }
    edit(&mut e, "  \n");
    assert!(!e.can_save());
    edit(&mut e, &"😀".repeat(CAP / 4));
    assert!(e.can_save());
    edit(&mut e, &"😀".repeat(CAP / 4 + 1));
    assert!(!e.can_save());
}
#[test]
fn conflict_compare_and_explicit_keep_mine() {
    let mut e = conflict();
    assert_eq!(
        e.conflict.as_ref().unwrap().source.as_deref(),
        Some("theirs")
    );
    assert_eq!(e.draft.text, "mine");
    assert!(!e.can_save());
    let refresh = e.resolve(Choice::Mine).unwrap();
    let post = response(&mut e, refresh, 200, &list(3)).unwrap();
    let payload = body(&post);
    assert_eq!(payload.get("parentVersionID").unwrap().as_str(), Some("v3"));
    assert_eq!(payload.get("content").unwrap().as_str(), Some("mine"));
    response(&mut e, post, 201, &row_json(4));
    assert!(e.conflict.is_none() && !e.dirty());
    assert_eq!(e.source, "mine");
}
#[test]
fn conflict_head_moved_renews_comparison_instead_of_saving_or_discarding() {
    for choice in [Choice::Mine, Choice::Theirs] {
        let mut e = conflict();
        let refresh = e.resolve(choice).unwrap();
        let compare = response(&mut e, refresh, 200, &list(4)).unwrap();
        assert!(matches!(compare.1, Job::Compare(_)));
        response(&mut e, compare, 200, "four");
        assert_eq!(e.draft.text, "mine");
        assert_eq!(e.conflict.as_ref().unwrap().source.as_deref(), Some("four"));
        let refresh = e.resolve(Choice::Theirs).unwrap();
        let load = response(&mut e, refresh, 200, &list(4)).unwrap();
        response(&mut e, load, 200, "four");
        assert_eq!(e.draft.text, "four");
        assert!(e.conflict.is_none());
        assert!(!e.dirty());
    }
}
#[test]
fn failed_or_stale_load_current_preserves_conflict_and_local_text() {
    for status in [200, 500] {
        let mut e = conflict();
        let job = e.resolve(Choice::Theirs).unwrap();
        let load = response(&mut e, job, 200, &list(3)).unwrap();
        if status == 200 {
            edit(&mut e, "later")
        }
        response(&mut e, load, status, "third");
        assert_eq!(e.draft.text, if status == 200 { "later" } else { "mine" });
        assert!(e.conflict.is_some())
    }
}
#[test]
fn restore_is_a_confirmed_new_version_and_never_uses_old_parent() {
    let mut e = ready();
    let c = e.confirmation(Some("v1".into())).unwrap();
    assert!(e.confirm(&c).is_none());
    e.confirm = Some(c.clone());
    let load = e.confirm(&c).unwrap();
    assert_eq!(
        browser::request(&target(), &load.1).url,
        viewer::path(&target().content, true)
    );
    let post = response(&mut e, load, 200, "one").unwrap();
    let payload = body(&post);
    assert_eq!(payload.get("parentVersionID").unwrap().as_str(), Some("v2"));
    assert_eq!(payload.get("content").unwrap().as_str(), Some("one"));
    response(&mut e, post, 201, &row_json(3));
    assert_eq!(e.draft.text, "one");
    assert_eq!(e.head().unwrap().number, 3);
    assert!(e.confirm(&c).is_none());
}
#[test]
fn restore_cancelled_by_typing_before_source_returns() {
    let mut e = ready();
    let c = e.confirmation(Some("v1".into())).unwrap();
    e.confirm = Some(c.clone());
    let load = e.confirm(&c).unwrap();
    edit(&mut e, "later");
    assert!(response(&mut e, load, 200, "one").is_none());
    assert_eq!(e.draft.text, "later");
}
#[test]
fn read_only_fallback_never_posts_and_retry_uses_the_head() {
    let mut e = State::default();
    let first = e.start(target()).unwrap();
    let fallback = response(&mut e, first, 200, &list(2).replace("\"d\"", "\"other\"")).unwrap();
    assert_eq!(
        browser::request(&target(), &fallback.1).url,
        viewer::path(&target().content, true)
    );
    response(&mut e, fallback, 200, "clicked");
    assert_eq!(e.phase, Phase::ReadOnly);
    assert!(e.save().is_none());
    let retry = e.resolve(Choice::Open).unwrap();
    let load = response(&mut e, retry, 200, &list(3)).unwrap();
    response(&mut e, load, 404, "");
    assert_eq!(e.phase, Phase::SourceError);
}
#[test]
fn same_lineage_survives_fold_and_discard_is_bound_to_revision() {
    let mut e = ready();
    edit(&mut e, "local");
    e.hide();
    assert!(e.start(target()).is_none());
    assert_eq!(e.draft.text, "local");
    let mut other = target();
    other.doc = "other".into();
    assert!(e.start(other.clone()).is_none());
    let old = e.confirm.clone().unwrap();
    edit(&mut e, "later");
    assert!(e.confirm(&old).is_none());
    e.start(other);
    let current = e.confirm.clone().unwrap();
    assert!(e.confirm(&current).is_some());
    assert_eq!(e.target.unwrap().doc, "other");
    assert!(e.draft.text.is_empty());
}
#[test]
fn route_and_identity_invalidate_confirm_and_inflight_jobs() {
    for identity in [true, false] {
        let mut s = AppState::from_url("/c/s");
        s.editor = conflict();
        let job = s.editor.resolve(Choice::Mine).unwrap();
        if identity {
            crate::history::identity_boundary(&mut s)
        } else {
            s.apply_url("/library")
        }
        assert!(response(&mut s.editor, job, 200, &list(3)).is_none());
        assert!(
            s.editor.conflict.is_none()
                && s.editor.target.is_none()
                && s.editor.draft.text.is_empty()
        );
    }
}
#[test]
fn email_rebuild_keeps_shell_and_only_edits_fields() {
    let source = "<HTML><head><title>Hi &amp; &#x1f600; &copy; &unknown;</title><style>x</style></head><body class='x'>old</body></HTML>";
    let mut fields = email::Fields::default();
    fields.load(source);
    assert_eq!(fields.subject.text, "Hi & 😀 © &unknown;");
    fields.subject = TextEdit::new("<New> & \"X\" &what;");
    fields.body = TextEdit::new("<p>new</p>");
    assert_eq!(
        fields.rebuild(source).unwrap(),
        "<!doctype html><HTML><head><title>&lt;New&gt; &amp; &quot;X&quot; &what;</title><style>x</style></head><body class='x'><p>new</p></body></HTML>"
    );
    fields.load("<html>broken");
    assert!(!fields.readable);
    assert!(fields.rebuild("<html>broken").is_none());
}
#[test]
fn recipients_are_ephemeral_and_never_reach_the_version_request() {
    let mut e = ready();
    e.target.as_mut().unwrap().kind = "html-email".into();
    e.versions[0].kind = "html-email".into();
    let source = "<html><body>Hi<br>there &amp; all</body></html>";
    e.set_draft(source.into());
    e.email.recipients[0] = TextEdit::new(" a@x ; malformed , ; ");
    e.email.recipients[1] = TextEdit::new("b&c@example.org");
    e.email.recipients[2] = TextEdit::new("private");
    assert_eq!(
        e.email.mailto(),
        "mailto:a%40x%2Cmalformed?cc=b%26c%40example.org&bcc=private&body=Hi%0Athere%20%26%20all"
    );
    assert!(
        e.email
            .copy(source)
            .starts_with("To: a@x, malformed\nCc: b&c@example.org\nBcc: private\n\n")
    );
    let job = e.save().unwrap();
    let wire = browser::request(e.target.as_ref().unwrap(), &job.1)
        .body
        .unwrap();
    assert!(!wire.contains("private") && !wire.contains("malformed"));
    e.hide();
    assert!(e.email.recipients.iter().all(|e| e.text.is_empty()));
}
#[test]
fn native_previews_are_text_only() {
    assert_eq!(
        email::plain("<img src='https://invalid'><p>Hi &lt;x&gt;</p>"),
        "Hi <x>"
    );
    let md = sections::markdown("**Bold** [text](https://invalid) ![alt](https://invalid)");
    assert!(md.contains("Bold") && !md.contains("https://"));
}
#[test]
fn revision_inserts_once_and_never_sends() {
    let mut s = AppState::from_url("/c/s");
    s.editor = ready();
    s.editor.instruction = TextEdit::new("shorten");
    view::revision(&mut s);
    assert!(s.chat.revision_text().contains("@doc:d@v2"));
    assert!(s.chat.revision_text().ends_with("\n\nshorten"));
    s.editor.instruction = TextEdit::new("retained");
    view::revision(&mut s);
    assert_eq!(s.editor.instruction.text, "retained");
    assert!(!s.chat.submitting);
}
#[test]
fn editor_owns_announcements_over_dictation() {
    let mut rt = runtime(ready());
    rt.state.chat.recording_fixture();
    rt.frame(0.016);
    assert!(rt.state.editor.visible(&rt.state.route));
    assert!(crate::chat_screen::dictation::announcement(&rt.state).is_none());
    assert!(!has(&rt, "dictation-announcer"));
}
fn runtime(editor: State) -> Runtime<AppState> {
    let mut s = AppState::from_url("/c/s");
    s.chat.status = crate::chat_screen::ChatLoadStatus::Ready;
    let raw=r#"[{"id":"m","sessionID":"s","role":"assistant","parts":[{"type":"artifact","id":"p","artifactID":"CONTENT","title":"Clicked","document":{"documentID":"d","versionID":"v1","version":1,"kind":"text"}}]}]"#.replace("CONTENT",&target().content);
    s.chat.messages = crate::chat_screen::messages_from(200, &raw).unwrap();
    s.editor = editor;
    s.editor.opener = "document-edit-p".into();
    let mut rt = Runtime::new(s, crate::app::view, (1280., 900.), Env::new(false, 1.));
    rt.frame(0.016);
    rt
}
fn has(rt: &Runtime<AppState>, id: &str) -> bool {
    rt.elements()
        .iter()
        .any(|e| !e.exiting && e.test_id.as_deref() == Some(id))
}
fn focus(rt: &Runtime<AppState>) -> Option<String> {
    rt.elements()
        .iter()
        .find(|e| e.focused)
        .and_then(|e| e.key.clone())
}
fn escape(rt: &mut Runtime<AppState>) {
    rt.key(KeyEvent {
        key: Key::Escape,
        mods: Mods::default(),
    });
    rt.frame(0.016);
}
#[test]
fn transcript_edit_and_escape_restore_the_opener() {
    let mut rt = runtime(State::default());
    assert!(has(&rt, "document-part-edit"));
    rt.update(|_, tx| tx.focus("document-edit-p", false));
    rt.frame(0.016);
    rt.accessibility_action("document-edit-p", rune::a11y::Action::Click, None);
    rt.frame(0.016);
    assert!(rt.state.editor.open);
    assert!(has(&rt, "session-files-panel"));
    assert!(matches!(
        focus(&rt).as_deref(),
        Some("document-panel-heading" | "session-files-toggle" | "session-files-panel-close")
    ));
    escape(&mut rt);
    assert!(!rt.state.editor.open);
    assert_eq!(focus(&rt).as_deref(), Some("document-edit-p"));
}
#[test]
fn conflict_panel_and_dirty_escape() {
    let mut rt = runtime(conflict());
    for id in [
        "document-version-line",
        "document-editor-source",
        "document-tab-source",
        "document-tab-preview",
        "document-byte-counter",
        "document-save",
        "document-conflict",
        "document-conflict-current",
        "document-conflict-draft",
        "document-load-current",
        "document-save-on-top",
        "document-version-list",
        "document-current-badge",
        "document-restore",
        "document-ask-revision",
    ] {
        assert!(has(&rt, id), "{id}");
    }
    escape(&mut rt);
    assert!(has(&rt, "document-discard-prompt"));
    escape(&mut rt);
    assert!(rt.state.editor.open && rt.state.editor.confirm.is_none());
    assert_eq!(rt.state.editor.draft.text, "mine");
}
#[test]
fn email_surface_exposes_only_native_preview() {
    let mut e = ready();
    e.target.as_mut().unwrap().kind = "html-email".into();
    e.versions[0].kind = "html-email".into();
    e.set_draft("<html><body><script>alert(1)</script><img src='x'>Hi</body></html>".into());
    e.preview = true;
    let rt = runtime(e);
    for id in [
        "email-subject",
        "email-body",
        "email-to",
        "email-cc",
        "email-bcc",
        "email-copy",
        "email-open-in-mail",
        "email-preview",
        "email-tab-preview",
        "email-tab-source",
    ] {
        assert!(has(&rt, id), "{id}");
    }
    assert!(!has(&rt, "artifact-media-seat") && !has(&rt, "document-ask-revision"));
}
#[test]
fn palette_copy_feedback_uses_the_mounted_editor_status() {
    let _locale = crate::i18n::locale_lock();
    let mut rt = runtime(ready());
    for (ok, key) in [(true, "palette.copied"), (false, "palette.copyFailed")] {
        rt.update(|s, tx| {
            assert!(crate::palette::capture(
                s,
                &KeyEvent {
                    key: Key::Command('k'),
                    mods: Mods::CMD,
                },
                tx
            ));
        });
        rt.frame(0.016);
        rt.update(move |s, tx| crate::palette::finish_test_copy(s, tx, ok));
        rt.frame(0.016);
        let tree = rt.accessibility_json().to_string();
        assert!(tree.contains("document-save-status"));
        assert!(tree.contains(t(key)));
        assert!(!has(&rt, "palette-status"));
    }
}

#[test]
fn save_settle_only_moves_parked_focus_and_invalidates_the_clicked_preview() {
    let mut e = ready();
    edit(&mut e, "third");
    let (ticket, job) = e.save().unwrap();
    let mut rt = runtime(e);
    rt.update(|_, tx| tx.focus("document-tab-preview", false));
    rt.frame(0.016);
    assert_eq!(focus(&rt).as_deref(), Some("document-tab-preview"));
    rt.update(move |s, tx| assert!(settle(s, tx, ticket, job, 201, row_json(3))));
    rt.frame(0.016);
    assert_eq!(focus(&rt).as_deref(), Some("document-tab-preview"));
    assert_eq!(
        rt.state.chat.document_heads.get(&("d".into(), "v1".into())),
        Some(&("c".repeat(64), 3))
    );
}
#[test]
fn mixed_lineage_uses_current_kind_and_title_not_clicked_metadata() {
    let mut e = State::default();
    let task = e.start(target()).unwrap();
    let rows = list(2).replacen("\"text\"", "\"markdown\"", 1);
    let load = response(&mut e, task, 200, &rows).unwrap();
    response(&mut e, load, 200, "## heading");
    edit(&mut e, "revised");
    let post = e.save().unwrap();
    assert_eq!(body(&post).get("kind").unwrap().as_str(), Some("markdown"));
    assert_eq!(body(&post).get("title").unwrap().as_str(), Some("Title 2"));
    assert_eq!(e.versions[1].kind, "text");
}
#[test]
fn second_409_after_keep_mine_reopens_comparison_and_failure_keeps_original_base() {
    for status in [409, 500] {
        let mut e = conflict();
        let task = e.resolve(Choice::Mine).unwrap();
        let post = response(&mut e, task, 200, &list(3)).unwrap();
        let raw = format!(
            r#"{{"error":{{"code":"artifact_conflict"}},"current":{},"parent":{},"parentVersionID":"v3"}}"#,
            row_json(4),
            row_json(3)
        );
        let comparison = response(&mut e, post, status, &raw);
        assert_eq!(e.draft.text, "mine");
        assert_eq!(e.head().unwrap().number, 2);
        if status == 409 {
            assert!(matches!(comparison.unwrap().1, Job::Compare(_)));
            assert_eq!(e.conflict.unwrap().current.unwrap().number, 4);
        } else {
            assert_eq!(e.error, Some("document.saveFailed"));
            assert!(e.conflict.is_some());
        }
    }
}
#[test]
fn parked_conflict_and_restore_action_focus() {
    let mut e = conflict();
    let c = e.conflict.as_ref().unwrap();
    let (ticket, job) = e.begin(Job::Compare(c.current.clone().unwrap()));
    let mut rt = runtime(e);
    rt.update(|_, tx| tx.focus("document-save-status", false));
    rt.frame(0.016);
    rt.update(move |s, tx| assert!(settle(s, tx, ticket, job, 200, "current".into())));
    rt.frame(0.016);
    assert_eq!(focus(&rt).as_deref(), Some("document-load-current"));
    rt.accessibility_action("document-restore-v1", rune::a11y::Action::Click, None);
    rt.frame(0.016);
    assert_eq!(focus(&rt).as_deref(), Some("document-restore-cancel"));
    rt.accessibility_action("document-restore-cancel", rune::a11y::Action::Click, None);
    rt.frame(0.016);
    assert_eq!(focus(&rt).as_deref(), Some("document-restore-v1"));
}
