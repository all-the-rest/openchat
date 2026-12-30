use super::super::tools::{PanelDone, PanelReadKind, PanelStatus};
use super::*;

const TOOLS: &str = r#"{"tools":[
{"name":"t1","description":"reads","classification":"read","enabled":true,"mode":"allow","pending":false,"fingerprint":"fp1","inputSchema":{"type":"object","required":["name"],"properties":{"name":{"type":"string"},"count":{"type":"integer","default":2},"flag":{"type":"boolean"},"mode":{"type":"string","enum":["a","b"]}}}},
{"name":"t2","description":"writes","classification":"write","enabled":false,"mode":"ask","pending":true,"approvedDescription":"old writes","approvedClassification":"read","fingerprint":"fp2"},
{"name":"t3","description":"","classification":"odd","enabled":true,"mode":"block","pending":false}
]}"#;

fn by_key(rt: &Runtime<AppState>, key: &str) -> bool {
    rt.elements().iter().any(|e| e.key.as_deref() == Some(key))
}

#[test]
fn runtime_tools_panel_render_and_focus() {
    let mut rt = runtime(ready_app());
    rt.update(|s, tx| {
        tx.focus(tools::toggle_key("mine"), false);
        let _ = s.apps.toggle_panel("mine");
        let panel = s.apps.panel_ref("mine").unwrap();
        let (seq, epoch) = (panel.seq, panel.epoch);
        assert!(browser::complete(
            s,
            tx,
            s.apps.visit,
            Job::PanelRead {
                seq,
                epoch,
                server: "mine".into(),
                kind: PanelReadKind::Load,
            },
            resp(200, TOOLS)
        ));
    });
    rt.frame(0.016);
    for id in [
        "apps-tools-toggle",
        "apps-tools-panel",
        "apps-tools-status",
        "apps-tools-list",
        "apps-tool",
        "apps-tool-pending",
        "apps-tool-rule",
        "apps-tool-run-open",
        "apps-tools-review",
        "apps-tools-pending",
    ] {
        assert!(has(&rt, id), "{id}");
    }
    assert!(by_key(&rt, &tools::refresh_key("mine")));
    assert!(by_key(&rt, &tools::tool_toggle_key("mine", "t1")));
    assert!(by_key(
        &rt,
        &format!("{}-trigger", tools::tool_mode_key("mine", "t1"))
    ));

    // Busy parks on the status; settle restores the same control.
    // (Separate updates: Rune snapshots focus at update start.)
    rt.update(|s, tx| {
        tx.focus(tools::tool_toggle_key("mine", "t1"), false);
        assert!(
            s.apps
                .begin_patch("mine", "t1", tools::PatchKind::Enabled(false))
                .is_some()
        );
        s.apps.park_panel_focus("mine", tx);
    });
    rt.frame(0.016);
    assert_eq!(
        focused_key(&rt).as_deref(),
        Some(tools::status_key("mine").as_str())
    );
    rt.update(|s, tx| {
        let panel = s.apps.panel_ref("mine").unwrap();
        let (seq, epoch) = (panel.seq, panel.epoch);
        assert!(browser::complete(
            s,
            tx,
            s.apps.visit,
            Job::PanelPatch {
                seq,
                epoch,
                server: "mine".into(),
                tool: "t1".into(),
                body: "{\"enabled\":false}".into(),
            },
            resp(200, r#"{"name":"t1","description":"reads","classification":"read","enabled":false,"mode":"allow","pending":false,"fingerprint":"fp1"}"#)
        ));
    });
    rt.frame(0.016);
    assert_eq!(
        focused_key(&rt).as_deref(),
        Some(tools::tool_toggle_key("mine", "t1").as_str())
    );

    // Leaving connected (via a fresh apps read) collapses the panel and
    // settles focus inside it onto the toggle.
    rt.update(|_s, tx| {
        tx.focus(tools::status_key("mine"), false);
    });
    rt.frame(0.016);
    rt.update(|s, tx| {
        let job = s.apps.begin_load(true).unwrap();
        let Job::Load(seq) = job else { unreachable!() };
        let body = APPS.replacen(r#""status":"connected""#, r#""status":"disabled""#, 1);
        assert!(browser::complete(
            s,
            tx,
            s.apps.visit,
            Job::Load(seq),
            resp(200, &body)
        ));
        let panel = s.apps.panel_ref("mine").unwrap();
        assert!(!panel.expanded, "panel expanded after reset");
        assert_eq!(panel.status, PanelStatus::Idle);
    });
    rt.frame(0.1);
    rt.frame(0.1);
    rt.frame(0.1);
    assert!(!has(&rt, "apps-tools-panel"));
    assert!(by_key(&rt, "apps-server-connect-mine"));
    assert_eq!(
        focused_key(&rt).as_deref(),
        Some(tools::toggle_key("mine").as_str())
    );
}

#[test]
fn runtime_run_form_render() {
    let mut s = ready_app();
    {
        let panel = s.apps.panel("mine");
        panel.expanded = true;
        panel.status = PanelStatus::Ready;
        panel.detail = Some(tools_detail_from(200, TOOLS).unwrap());
    }
    let mut rt = runtime(s);
    rt.update(|s, tx| {
        s.apps.toggle_run_form("mine", "t1", tx);
    });
    rt.frame(0.016);
    for id in [
        "apps-tool-run-form",
        "apps-tool-run-status",
        "apps-tool-run-result-region",
    ] {
        assert!(has(&rt, id), "{id}");
    }
    assert!(by_key(&rt, &tools::run_field_key("mine", "t1", "name")));
    assert!(by_key(&rt, &tools::run_submit_key("mine", "t1")));
    assert!(by_key(&rt, &tools::run_close_key("mine", "t1")));
    // Invalid submit marks the first field and focuses it; no job starts.
    let mut rt2 = runtime(ready_app());
    rt2.update(|s, tx| {
        s.apps.panel("mine").expanded = true;
        s.apps.panel("mine").status = PanelStatus::Ready;
        s.apps.panel("mine").detail = Some(tools_detail_from(200, TOOLS).unwrap());
        s.apps.toggle_run_form("mine", "t1", tx);
        assert!(s.apps.submit_run_form("mine", "t1", tx).is_none());
    });
    rt2.frame(0.016);
    let focused_path = rt2
        .elements()
        .iter()
        .find(|e| e.focused)
        .map(|e| e.path.clone())
        .unwrap_or_default();
    assert!(
        focused_path.contains(&tools::run_field_key("mine", "t1", "name")),
        "focused_path={focused_path}"
    );
}

fn loaded_app() -> AppState {
    let mut s = ready_app();
    let panel = s.apps.panel("mine");
    panel.expanded = true;
    panel.status = PanelStatus::Ready;
    panel.detail = Some(tools_detail_from(200, TOOLS).unwrap());
    s
}

fn refresh_with(rt: &mut Runtime<AppState>, body: &str) {
    rt.update(|s, _| {
        let job = s.apps.begin_refresh("mine").unwrap();
        let Job::PanelRefresh { seq, epoch, .. } = job else {
            unreachable!()
        };
        assert!(matches!(
            s.apps.finish_refresh(
                "mine",
                epoch,
                seq,
                Ok(tools_detail_from(200, body).unwrap())
            ),
            PanelDone::Applied
        ));
    });
    rt.frame(0.016);
}

#[test]
fn run_form_bound_to_tool_identity() {
    let changed_schema = TOOLS.replacen(
        r#""count":{"type":"integer","default":2}"#,
        r#""count":{"type":"integer","default":2},"extra":{"type":"string"}"#,
        1,
    );
    let mut rt = runtime(loaded_app());
    rt.update(|s, tx| {
        s.apps.toggle_run_form("mine", "t1", tx);
        let form = s
            .apps
            .panel_ref("mine")
            .unwrap()
            .run_forms
            .get("t1")
            .expect("form open");
        assert_eq!(form.fingerprint.as_deref(), Some("fp1"));
    });
    rt.update(|s, _| {
        let panel = s.apps.panel("mine");
        panel
            .run_forms
            .get_mut("t1")
            .unwrap()
            .texts
            .get_mut("name")
            .unwrap()
            .text = "typed".into();
    });
    // Unchanged refresh (same fingerprint + schema): values preserved.
    refresh_with(&mut rt, TOOLS);
    rt.update(|s, _| {
        let form = s
            .apps
            .panel_ref("mine")
            .unwrap()
            .run_forms
            .get("t1")
            .expect("form preserved on unchanged refresh");
        assert_eq!(form.texts["name"].text, "typed");
    });
    // Schema-changed refresh (same fingerprint): form invalidated.
    refresh_with(&mut rt, &changed_schema);
    rt.update(|s, _| {
        assert!(
            !s.apps
                .panel_ref("mine")
                .unwrap()
                .run_forms
                .contains_key("t1")
        );
    });
    // Vanished, then reintroduced under a new fingerprint: the old form
    // is gone for good; reopening binds the new identity afresh.
    let without_t1 = r#"{"tools":[{"name":"t2","description":"w","classification":"write","enabled":false,"mode":"ask","pending":true}]}"#;
    rt.update(|s, tx| s.apps.toggle_run_form("mine", "t1", tx));
    rt.frame(0.016);
    refresh_with(&mut rt, without_t1);
    let reintroduced = TOOLS.replacen("\"fingerprint\":\"fp1\"", "\"fingerprint\":\"fp9\"", 1);
    refresh_with(&mut rt, &reintroduced);
    rt.update(|s, tx| {
        assert!(
            !s.apps
                .panel_ref("mine")
                .unwrap()
                .run_forms
                .contains_key("t1")
        );
        s.apps.toggle_run_form("mine", "t1", tx);
        let form = s
            .apps
            .panel_ref("mine")
            .unwrap()
            .run_forms
            .get("t1")
            .expect("fresh form");
        assert_eq!(form.fingerprint.as_deref(), Some("fp9"));
        assert_eq!(form.texts["name"].text, "");
    });
    // Submit-time defense: a detail swapped without reconcile cannot be
    // serialized from the superseded form.
    rt.update(|s, tx| {
        s.apps.panel("mine").detail = Some(tools_detail_from(200, TOOLS).unwrap());
        assert!(s.apps.submit_run_form("mine", "t1", tx).is_none());
        assert!(
            !s.apps
                .panel_ref("mine")
                .unwrap()
                .run_forms
                .contains_key("t1")
        );
    });
}

#[test]
fn run_refusal_survives_failed_sync() {
    // 409 ask-mode refusal -> follow-up GET fails 502: React keeps the
    // refusal wording (original error, local mode) AND reports the sync
    // failure separately; the GET error must not replace the refusal.
    let mut st = ready_state();
    {
        let panel = st.panel("mine");
        panel.expanded = true;
        panel.status = PanelStatus::Ready;
        panel.detail = Some(tools_detail_from(200, TOOLS).unwrap());
        panel.detail.as_mut().unwrap().tools[0].mode = "ask".into();
    }
    let conflict = Failure {
        status: 409,
        code: Some("conflict".into()),
        retry_after: None,
    };
    let job = st
        .begin_run("mine", "t1", "{\"arguments\":{}}".into())
        .unwrap();
    let Job::PanelRun { seq, epoch, .. } = job else {
        unreachable!()
    };
    match st.finish_run("mine", epoch, seq, "t1", Err(conflict)) {
        PanelDone::SyncJob(Job::PanelRead {
            kind: PanelReadKind::Sync,
            seq: sseq,
            epoch: sepoch,
            ..
        }) => {
            let get_failure = Failure {
                status: 502,
                code: None,
                retry_after: None,
            };
            assert!(matches!(
                st.finish_sync("mine", sepoch, sseq, Err(get_failure.clone()), &get_failure),
                PanelDone::Applied
            ));
        }
        _other => panic!("expected sync continuation"),
    }
    let panel = st.panel_ref("mine").unwrap();
    assert!(panel.sync_failed);
    assert_eq!(panel.notice.as_ref().unwrap().key, "apps.tools.syncFailed");
    let view = panel.run_view_for(panel.tool("t1").unwrap());
    assert_eq!(
        view.error.as_ref().unwrap().key,
        "apps.toolRun.needsApproval"
    );
}

#[test]
fn run_form_close_settles_to_opener() {
    let mut rt = runtime(loaded_app());
    rt.update(|s, tx| s.apps.toggle_run_form("mine", "t1", tx));
    rt.frame(0.016);
    // Focus the form's own Close button, then activate it: focus must
    // land on the Run opener, not nowhere.
    rt.update(|s, tx| tx.focus(tools::run_close_key("mine", "t1"), false));
    rt.frame(0.016);
    assert_eq!(
        focused_key(&rt).as_deref(),
        Some(tools::run_close_key("mine", "t1").as_str())
    );
    rt.update(|s, tx| s.apps.toggle_run_form("mine", "t1", tx));
    rt.frame(0.016);
    assert_eq!(
        focused_key(&rt).as_deref(),
        Some(tools::run_open_key("mine", "t1").as_str())
    );
}
