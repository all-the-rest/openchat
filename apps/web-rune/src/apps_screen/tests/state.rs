use super::super::google::{GooglePhase, ServerGoogle};
use super::super::servers::{ActionDone, CreateDone, CreatedTestNext, RemoveDone, ToolsState};
use super::*;

#[test]
fn load_and_row_action_settle() {
    let mut rt = runtime(AppState::from_url("/apps"));
    rt.update(|s, tx| {
        let job = s.apps.begin_load(false).unwrap();
        let Job::Load(seq) = job else { unreachable!() };
        assert!(!browser::complete(
            s,
            tx,
            s.apps.visit + 9,
            Job::Load(seq),
            resp(200, APPS)
        ));
        assert_eq!(s.apps.status, LoadStatus::Loading);
        assert!(browser::complete(
            s,
            tx,
            s.apps.visit,
            Job::Load(seq),
            resp(200, APPS)
        ));
        assert_eq!(s.apps.status, LoadStatus::Ready);
        // Stale load ticket drops whole.
        let job = s.apps.begin_load(true).unwrap();
        let Job::Load(seq2) = job else { unreachable!() };
        assert!(
            !s.apps
                .finish_load(seq2 - 1, true, s.apps.feedback, None, tx)
                .is_some()
        );
        // Row action: success -> notice + reload job.
        let mine = s.apps.data.as_ref().unwrap().servers[0].clone();
        let job = s
            .apps
            .begin_action(&mine, ServerAction::Disconnect)
            .unwrap();
        assert!(s.apps.busy.is_some());
        assert!(s.apps.begin_action(&mine, ServerAction::Connect).is_none());
        let Job::ServerAction { seq: aseq, .. } = job else {
            unreachable!()
        };
        assert!(matches!(
            s.apps.finish_action(aseq - 1, Ok(Probe::default())),
            ActionDone::Stale
        ));
        assert!(s.apps.busy.is_some());
        match s.apps.finish_action(aseq, Ok(Probe::default())) {
            ActionDone::Reload(job) => assert!(job.is_some()),
            _other => panic!("unexpected action outcome"),
        }
        assert_eq!(
            s.apps.notice.as_ref().unwrap().key,
            "apps.action.disconnectDone"
        );
        // Newest feedback wins: a stale silent failure must not banner.
        let stale_feedback = s.apps.feedback;
        s.apps.feedback += 1;
        let done = s
            .apps
            .finish_load(s.apps.load_seq, true, stale_feedback, None, tx);
        assert!(done.is_some());
        assert!(s.apps.banner.is_none());
        assert!(s.apps.notice.is_some());
    });
}

#[test]
fn row_action_failure_and_capability_learning() {
    let mut st = ready_state();
    let broken = st.data.as_ref().unwrap().servers[1].clone();
    let job = st.begin_action(&broken, ServerAction::Test).unwrap();
    let Job::ServerAction { seq, .. } = job else {
        unreachable!()
    };
    let failure = Failure {
        status: 501,
        code: None,
        retry_after: None,
    };
    assert!(matches!(
        st.finish_action(seq, Err(failure)),
        ActionDone::Failed
    ));
    assert!(st.busy.is_none());
    assert!(!st.cap(Capability::Test));
    assert_eq!(st.banner.as_ref().unwrap().key, "apps.error.unsupported");
}

#[test]
fn remove_flow_binds_target() {
    let mut st = ready_state();
    let mine = st.data.as_ref().unwrap().servers[0].clone();
    st.open_remove(mine, "apps-server-remove-mine".into());
    assert_eq!(st.remove.target.as_ref().unwrap().name, "mine");
    let job = st.begin_remove().unwrap();
    assert!(st.begin_remove().is_none());
    let Job::DeleteServer { seq, .. } = job else {
        unreachable!()
    };
    assert_eq!(st.finish_remove(seq - 1, Ok(())), RemoveDone::Stale);
    let failure = Failure {
        status: 500,
        code: None,
        retry_after: None,
    };
    assert_eq!(st.finish_remove(seq, Err(failure)), RemoveDone::Failed);
    assert!(st.remove.target.is_some());
    assert_eq!(st.remove.problem.as_ref().unwrap().key, "apps.error.failed");
    let job = st.begin_remove().unwrap();
    let Job::DeleteServer { seq, .. } = job else {
        unreachable!()
    };
    assert_eq!(st.finish_remove(seq, Ok(())), RemoveDone::Removed);
    assert!(st.remove.target.is_none());
    assert_eq!(st.notice.as_ref().unwrap().key, "apps.action.removeDone");
    // Cancel returns the opener; busy cancel is refused.
    st.open_remove(server("x", "connected", Some("api")), "op".into());
    assert_eq!(st.cancel_remove().as_deref(), Some("op"));
    assert!(st.remove.target.is_none());
}

#[test]
fn add_create_draft_snapshot_discipline() {
    let mut st = ready_state();
    st.open_add("apps-add-open".into());
    st.add.name = TextEdit::new("newone");
    st.add.url = TextEdit::new("https://e.com");
    assert!(matches!(st.submit_add(), Ok(None))); // ack unticked
    st.add.ack = true;
    // First-error field wins in React insertion order (name before url).
    st.add.name = TextEdit::new("bad name");
    st.add.url = TextEdit::new("nope");
    assert!(matches!(st.submit_add(), Err("name")));
    assert!(!st.add.creating);
    st.add.name = TextEdit::new("newone");
    st.add.url = TextEdit::new("https://e.com");
    st.add.auth_mode = AuthMode::Bearer;
    st.add.auth_value = TextEdit::new("secret1");
    let job = st.submit_add().unwrap().unwrap();
    let Job::CreateServer { seq, body } = job else {
        unreachable!()
    };
    assert!(body.contains("secret1"));
    assert!(st.add.creating);
    // Newer typing is never erased by the settling answer.
    st.add.auth_value = TextEdit::new("secret2");
    assert_eq!(
        st.finish_create(
            seq - 1,
            Ok(Created {
                name: "newone".into(),
                status: "pending".into()
            })
        ),
        CreateDone::Stale
    );
    match st.finish_create(
        seq,
        Ok(Created {
            name: "newone".into(),
            status: "pending".into(),
        }),
    ) {
        CreateDone::Created(name) => assert_eq!(name, "newone"),
        other => panic!("{other:?}"),
    }
    assert_eq!(st.add.auth_value.text, "secret2");
    assert!(!st.add.creating);
    // Unchanged credential is dropped on failure too.
    let mut st = ready_state();
    st.open_add("o".into());
    st.add.name = TextEdit::new("n2");
    st.add.url = TextEdit::new("https://e.com");
    st.add.ack = true;
    st.add.auth_mode = AuthMode::Bearer;
    st.add.auth_value = TextEdit::new("tok");
    let Job::CreateServer { seq, .. } = st.submit_add().unwrap().unwrap() else {
        unreachable!()
    };
    let failure = Failure {
        status: 409,
        code: None,
        retry_after: None,
    };
    assert_eq!(st.finish_create(seq, Err(failure)), CreateDone::Failed);
    assert_eq!(st.add.auth_value.text, "");
    assert_eq!(
        st.add.server_error.as_ref().unwrap().key,
        "apps.error.nameExists"
    );
}

#[test]
fn created_test_chain() {
    let _locale = crate::i18n::locale_lock();
    let mut st = ready_state();
    st.open_add("o".into());
    st.add.created = Some(Created {
        name: "newone".into(),
        status: "pending".into(),
    });
    let Job::CreatedTest { seq, name } = st.begin_created_test().unwrap() else {
        unreachable!()
    };
    assert_eq!(name, "newone");
    assert!(st.begin_created_test().is_none());
    let probe = Probe {
        status: "ready".into(),
        error: None,
        tools: vec!["t1".into()],
    };
    assert_eq!(
        st.finish_created_test(seq, Ok(probe)),
        CreatedTestNext::Connect("newone".into())
    );
    assert!(st.add.testing);
    match st.finish_created_connect(seq, Ok(())) {
        CreatedTestNext::Refresh => {}
        other => panic!("{other:?}"),
    }
    let tools_job = st.after_created_refresh(true).unwrap();
    assert!(matches!(tools_job, Job::CreatedTools { .. }));
    let Job::CreatedTools {
        seq: tseq,
        dialog_gen: tgen,
        name: tname,
        fallback,
    } = tools_job
    else {
        unreachable!()
    };
    assert_eq!(fallback, ["t1"]);
    assert!(st.add.testing);
    let tool = ToolPreview {
        name: "t1".into(),
        classification: "read".into(),
    };
    assert!(st.finish_tools(tseq, tgen, &tname, fallback, Ok(vec![tool])));
    assert!(!st.add.testing);
    assert_eq!(st.add.status_text.as_deref(), Some(t("apps.add.testReady")));
    // Non-ready probe: refresh-after-failure finishes testing.
    let mut st = ready_state();
    st.open_add("o".into());
    st.add.created = Some(Created {
        name: "n".into(),
        status: "pending".into(),
    });
    let Job::CreatedTest { seq, .. } = st.begin_created_test().unwrap() else {
        unreachable!()
    };
    let probe = Probe {
        status: "failed".into(),
        error: Some("timeout".into()),
        tools: vec![],
    };
    assert_eq!(
        st.finish_created_test(seq, Ok(probe)),
        CreatedTestNext::Refresh
    );
    assert_eq!(
        st.add.test_failure.as_deref(),
        Some(t("apps.add.testFailedTimeout"))
    );
    assert!(st.after_created_refresh(false).is_none());
    assert!(!st.add.testing);
    // Learned-unsupported tools: fallback names render synchronously.
    let mut st = ready_state();
    st.learn(Capability::ListTools);
    st.open_add("o".into());
    st.add.created = Some(Created {
        name: "n".into(),
        status: "pending".into(),
    });
    assert!(st.begin_tools(vec!["fb".into()]).is_none());
    assert_eq!(st.add.tools_state, ToolsState::Ready);
    assert_eq!(st.add.tools[0].name, "fb");
}

#[test]
fn google_state_machine() {
    let mut card = google::Card::default();
    let job = card.begin_status(false).unwrap();
    let Job::GoogleStatus { seq, .. } = job else {
        unreachable!()
    };
    assert!(!card.settled);
    let status = google_from(200, GOOGLE_OK).unwrap();
    assert!(card.finish_status(seq, false, 0, 0, Ok(status)));
    assert_eq!(
        card.server_state,
        ServerGoogle::Known(GoogleState::Disconnected)
    );
    assert_eq!(card.phase, GooglePhase::Ready);
    // Recheck stale after a reset drops whole.
    let job = card.begin_recheck(true).unwrap();
    let Job::GoogleStatus { seq, op, reset, .. } = job else {
        unreachable!()
    };
    card.apply_reset();
    assert!(card.busy.is_none());
    assert!(!card.finish_status(
        seq,
        true,
        op,
        reset,
        Ok(google_from(200, GOOGLE_OK).unwrap())
    ));
    // Transient failure keeps the last settled state behind Retry.
    let job = card.begin_status(false).unwrap();
    let Job::GoogleStatus { seq, .. } = job else {
        unreachable!()
    };
    let failure = Failure {
        status: 502,
        code: None,
        retry_after: None,
    };
    assert!(card.finish_status(seq, false, 0, 0, Err(failure)));
    assert_eq!(card.phase, GooglePhase::Error);
    assert_eq!(
        card.server_state,
        ServerGoogle::Known(GoogleState::Disconnected)
    );
    assert!(card.status.is_some());
    // Retry settle targets the heading on success.
    let job = card.begin_retry().unwrap();
    assert!(job.request().url.ends_with("/auth/google/status"));
    let Job::GoogleStatus {
        seq,
        op,
        reset,
        recheck,
    } = job
    else {
        unreachable!()
    };
    assert!(recheck);
    assert!(card.finish_status(
        seq,
        true,
        op,
        reset,
        Ok(google_from(200, GOOGLE_OK).unwrap())
    ));
    assert_eq!(card.take_settle().as_deref(), Some(google::GOOGLE_HEADING));
    // Unsupported hides the card and un-marks rows.
    let job = card.begin_status(false).unwrap();
    let Job::GoogleStatus { seq, .. } = job else {
        unreachable!()
    };
    let failure = Failure {
        status: 501,
        code: None,
        retry_after: None,
    };
    assert!(card.finish_status(seq, false, 0, 0, Err(failure)));
    assert_eq!(card.phase, GooglePhase::Gone);
    assert_eq!(card.server_state, ServerGoogle::Unknown);
    // Connect guards and login failure.
    let mut card = google::Card::default();
    assert!(card.begin_connect().is_none()); // not ready
    let job = card.begin_status(false).unwrap();
    let Job::GoogleStatus { seq, .. } = job else {
        unreachable!()
    };
    assert!(card.finish_status(seq, false, 0, 0, Ok(google_from(200, GOOGLE_OK).unwrap())));
    let job = card.begin_connect().unwrap();
    assert!(card.begin_connect().is_none());
    let Job::GoogleLogin(lseq) = job else {
        unreachable!()
    };
    assert!(!card.finish_login(lseq - 1, Failure::network()));
    assert!(card.finish_login(lseq, Failure::network()));
    assert_eq!(card.busy, None);
    assert_eq!(card.problem.as_ref().unwrap().key, "apps.error.failed");
    // Disconnect: confirm bound, failure keeps dialog + problem.
    card.status = Some(
        google_from(
            200,
            r#"{"state":"connected","account":"a@b.c","scopes":[]}"#,
        )
        .unwrap(),
    );
    card.open_disconnect("apps-google-disconnect".into());
    assert!(card.confirm_open);
    let job = card.begin_disconnect().unwrap();
    let Job::GoogleDisconnect(dseq) = job else {
        unreachable!()
    };
    assert_eq!(card.cancel_disconnect(), None);
    let failure = Failure {
        status: 500,
        code: None,
        retry_after: None,
    };
    assert!(card.finish_disconnect(dseq, Err(failure)).is_some());
    assert!(card.confirm_open);
    assert!(card.problem.is_some());
    let job = card.begin_disconnect().unwrap();
    let Job::GoogleDisconnect(dseq) = job else {
        unreachable!()
    };
    assert!(card.finish_disconnect(dseq, Ok(())).is_some());
    assert!(!card.confirm_open && card.just_disconnected);
}

#[test]
fn destination_resets_visit() {
    let mut s = AppState::from_url("/apps");
    let visit = s.apps.visit;
    s.apps.data = Some(apps_from(200, APPS).unwrap());
    s.apps.notice = Some(Notice::new("apps.error.failed"));
    crate::apps_screen::destination(&mut s);
    assert_eq!(s.apps.visit, visit + 1);
    assert!(s.apps.data.is_none() && s.apps.notice.is_none());
    assert_eq!(s.apps.status, LoadStatus::Loading);
}

#[test]
fn created_tools_preview_bound_to_dialog() {
    // Both openings restart tools_seq at 1; only the dialog generation
    // plus the created-server identity tell A's preview from B's.
    let mut st = ready_state();
    st.open_add("o".into());
    st.add.created = Some(Created {
        name: "aaa".into(),
        status: "pending".into(),
    });
    let Job::CreatedTools {
        seq: aseq,
        dialog_gen: agen,
        name: aname,
        ..
    } = st.begin_tools(vec![]).unwrap()
    else {
        unreachable!()
    };
    st.open_add("o".into());
    st.add.created = Some(Created {
        name: "bbb".into(),
        status: "pending".into(),
    });
    let Job::CreatedTools {
        seq: bseq,
        dialog_gen: bgen,
        name: bname,
        ..
    } = st.begin_tools(vec![]).unwrap()
    else {
        unreachable!()
    };
    assert_eq!((aseq, bseq), (1, 1));
    assert_ne!(agen, bgen);
    let preview = vec![ToolPreview {
        name: "ta".into(),
        classification: "read".into(),
    }];
    // A's late tools answer must not render under B's dialog.
    assert!(!st.finish_tools(aseq, agen, &aname, vec![], Ok(preview.clone())));
    assert!(st.add.tools.is_empty());
    assert_eq!(st.add.tools_state, ToolsState::Loading);
    // Nor may A's stale 501 withdraw the capability B (and the page) use.
    let fail501 = Failure {
        status: 501,
        code: None,
        retry_after: None,
    };
    assert!(!st.finish_tools(aseq, agen, &aname, vec![], Err(fail501)));
    assert!(st.cap(Capability::ListTools));
    // Server-name mismatch inside the same dialog also drops whole.
    assert!(!st.finish_tools(bseq, bgen, "zzz", vec![], Ok(vec![])));
    // B's own preview still applies in B's dialog.
    assert!(st.finish_tools(bseq, bgen, &bname, vec![], Ok(preview)));
    assert_eq!(st.add.tools[0].name, "ta");
}

#[test]
fn url_validation_whatwg_numeric() {
    // Expected outcomes derived from React validation.ts (raw checks +
    // `new URL` normalization + parsed-host classification), node-verified:
    // 134744072 -> 8.8.8.8 (public), 0x7f.1 -> 127.0.0.1 (loopback),
    // 0177.0.0.1 -> 127.0.0.1 (octal loopback), [8.8.8.8] throws.
    let url_err = |url: &str| validation::validate("ok", "", url, AuthMode::None, "", "")[2];
    for url in [
        "http://134744072",
        "http://0x08080808",
        "http://8.8.8.8",
        "http://example.com",
        "http://08.1",
        "http://1.2.3.4.5",
        "http://256.1.1.1",
        "https://[not-an-ip]",
        "http://[8.8.8.8]",
        "https://[8.8.8.8]",
        // Empty numeric labels throw in WHATWG parsing (node-verified);
        // an empty component must never read as 0.
        "http://127..1",
        "http://10..0.1",
        "https://8..8.8",
        "http://.1.2.3",
    ] {
        assert_eq!(url_err(url), Some("apps.add.urlInvalid"), "{url}");
    }
    for url in [
        "http://0x7f.1",
        "http://0177.0.0.1",
        "http://2130706433",
        "http://127.1",
        "http://localhost",
        "http://printer.local",
        "http://192.168.1.20",
        "http://myhost",
        "http://[::1]",
        "https://134744072",
        "https://0x08080808",
        "https://[::1]",
    ] {
        assert_eq!(url_err(url), None, "{url}");
    }
}
