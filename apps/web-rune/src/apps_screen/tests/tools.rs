use super::super::tool_run::{
    RunFieldKind, RunForm, format_run_result, parse_tool_run_form, run_body, run_field_errors,
};
use super::super::tools::{PanelDone, PanelReadKind, PanelStatus};
use super::*;
use rune::rune_json::Value;

const TOOLS: &str = r#"{"tools":[
{"name":"t1","description":"reads","classification":"read","enabled":true,"mode":"allow","pending":false,"fingerprint":"fp1","inputSchema":{"type":"object","required":["name"],"properties":{"name":{"type":"string"},"count":{"type":"integer","default":2},"flag":{"type":"boolean"},"mode":{"type":"string","enum":["a","b"]}}}},
{"name":"t2","description":"writes","classification":"write","enabled":false,"mode":"ask","pending":true,"approvedDescription":"old writes","approvedClassification":"read","fingerprint":"fp2"},
{"name":"t3","description":"","classification":"odd","enabled":true,"mode":"block","pending":false}
]}"#;

fn by_key(rt: &Runtime<AppState>, key: &str) -> bool {
    rt.elements().iter().any(|e| e.key.as_deref() == Some(key))
}

fn loaded_panel() -> State {
    let mut st = ready_state();
    let panel = st.panel("mine");
    panel.expanded = true;
    panel.status = PanelStatus::Ready;
    panel.detail = Some(tools_detail_from(200, TOOLS).unwrap());
    panel.snapshot = panel.detail.as_ref().map(|d| d.tools.clone());
    st
}

fn failure(status: u16, code: Option<&str>) -> Failure {
    Failure {
        status,
        code: code.map(str::to_owned),
        retry_after: None,
    }
}

#[test]
fn tool_endpoint_mapping_exact() {
    let name = "a/b ü+";
    let enc = "a%2Fb%20%C3%BC%2B";
    let tool = "x/y ü";
    let tenc = "x%2Fy%20%C3%BC";
    for (job, method, url, body) in [
        (
            Job::PanelRead {
                seq: 1,
                epoch: 0,
                server: name.into(),
                kind: PanelReadKind::Load,
            },
            "GET",
            format!("/api/apps/{enc}/tools"),
            None,
        ),
        (
            Job::PanelPatch {
                seq: 1,
                epoch: 0,
                server: name.into(),
                tool: tool.into(),
                body: "{\"enabled\":false}".into(),
            },
            "PATCH",
            format!("/api/apps/{enc}/tools/{tenc}"),
            Some("{\"enabled\":false}"),
        ),
        (
            Job::PanelRefresh {
                seq: 1,
                epoch: 0,
                server: name.into(),
            },
            "POST",
            format!("/api/apps/{enc}/tools/refresh"),
            Some("{}"),
        ),
        (
            Job::PanelApprove {
                seq: 1,
                epoch: 0,
                server: name.into(),
                body: "{\"tools\":[\"t1\"]}".into(),
            },
            "POST",
            format!("/api/apps/{enc}/tools/approve"),
            Some("{\"tools\":[\"t1\"]}"),
        ),
        (
            Job::PanelRun {
                seq: 1,
                epoch: 0,
                server: name.into(),
                tool: tool.into(),
                body: "{\"arguments\":{}}".into(),
            },
            "POST",
            format!("/api/apps/{enc}/tools/{tenc}/run"),
            Some("{\"arguments\":{}}"),
        ),
    ] {
        let req = job.request();
        assert_eq!(req.method, method);
        assert_eq!(req.url, url);
        assert_eq!(req.body.as_deref(), body);
    }
}

#[test]
fn tool_payload_and_skills_fail_safe() {
    let detail = tools_detail_from(200, TOOLS).unwrap();
    assert_eq!(detail.tools.len(), 3);
    assert_eq!(
        detail.tools[1].approved_description.as_deref(),
        Some("old writes")
    );
    assert_eq!(detail.tools[0].fingerprint.as_deref(), Some("fp1"));
    assert!(tools_detail_from(500, TOOLS).is_none());
    assert!(tools_detail_from(200, "{}").is_none());
    assert!(tools_detail_from(200, r#"{"tools":[{"name":"a"},{"name":"a"}]}"#).is_none());
    assert!(tools_detail_from(200, r#"{"tools":[{}]}"#).is_none());
    let row = tool_policy_row_from(
        200,
        r#"{"name":"t9","classification":"read","enabled":true,"mode":"ask","pending":false}"#,
    )
    .unwrap();
    assert_eq!(row.name, "t9");
    assert!(tool_policy_row_from(200, "{}").is_none());

    let data = apps_from(
        200,
        r#"{"available":true,"servers":[],"skills":[{"id":"s1","name":"One","description":"d","autoinvoke":true},{"id":"s2"}]}"#,
    )
    .unwrap();
    assert_eq!(data.skills.len(), 2);
    assert!(data.skills[0].autoinvoke);
    assert_eq!(data.skills[1].name, "s2");
    assert!(
        apps_from(
            200,
            r#"{"available":true,"servers":[],"skills":[{"id":"s"},{"id":"s"}]}"#
        )
        .is_none()
    );
    assert!(apps_from(200, r#"{"available":true,"servers":[],"skills":{}}"#).is_none());
}

#[test]
fn tool_diff_classification() {
    let before = tools_detail_from(200, TOOLS).unwrap().tools;
    let after_body = r#"{"tools":[
{"name":"t1","description":"reads changed","classification":"read","enabled":true,"mode":"allow","pending":false,"fingerprint":"fp9"},
{"name":"t2","description":"writes","classification":"write","enabled":false,"mode":"ask","pending":false,"fingerprint":"fp2"},
{"name":"t4","description":"new","classification":"read","enabled":false,"mode":"ask","pending":true}
]}"#;
    let after = tools_detail_from(200, after_body).unwrap().tools;
    let diff = tools::diff_tools(&before, &after);
    assert_eq!(
        diff.added
            .iter()
            .map(|t| t.name.as_str())
            .collect::<Vec<_>>(),
        ["t4"]
    );
    assert_eq!(
        diff.changed
            .iter()
            .map(|t| t.name.as_str())
            .collect::<Vec<_>>(),
        ["t1"]
    );
    assert_eq!(
        diff.removed
            .iter()
            .map(|t| t.name.as_str())
            .collect::<Vec<_>>(),
        ["t3"]
    );
    assert_eq!(diff.count(), 3);
    // Pending flip + approved-description departure both count as changed.
    let before2 = tools_detail_from(
        200,
        r#"{"tools":[{"name":"x","description":"d","classification":"read","enabled":false,"mode":"ask","pending":false}]}"#,
    )
    .unwrap()
    .tools;
    let after2 = tools_detail_from(
        200,
        r#"{"tools":[{"name":"x","description":"d2","classification":"read","enabled":false,"mode":"ask","pending":true,"approvedDescription":"d1","fingerprint":"f"}]}"#,
    )
    .unwrap()
    .tools;
    let diff2 = tools::diff_tools(&before2, &after2);
    assert_eq!(diff2.changed.len(), 1);
    assert!(!diff2.has_changes() || diff2.count() == 1);
}

#[test]
fn run_form_schema_caps_and_coercion() {
    let schema = rune_json::parse_owned(
        r#"{"type":"object","required":["name","n"],"properties":{"name":{"type":"string"},"n":{"type":"integer"},"f":{"type":"number"},"flag":{"type":"boolean","default":true},"mode":{"type":"string","enum":["a","b"],"default":"b"}}}"#,
    )
    .unwrap();
    let fields = parse_tool_run_form(Some(&schema)).unwrap();
    assert_eq!(fields.len(), 5);
    assert_eq!(fields[3].default_bool, Some(true));
    assert_eq!(fields[4].default_text.as_deref(), Some("b"));
    // 33 fields exceeds the cap; nested shapes and truncations unsupported.
    let many: String = (0..33)
        .map(|i| format!(r#""f{i}":{{"type":"string"}}"#))
        .collect::<Vec<_>>()
        .join(",");
    let many_schema =
        rune_json::parse_owned(&format!(r#"{{"type":"object","properties":{{{many}}}}}"#)).unwrap();
    assert!(parse_tool_run_form(Some(&many_schema)).is_none());
    let nested =
        rune_json::parse_owned(r#"{"type":"object","properties":{"o":{"type":"object"}}}"#)
            .unwrap();
    assert!(parse_tool_run_form(Some(&nested)).is_none());
    let trunc = rune_json::parse_owned(r#"{"_truncated":true}"#).unwrap();
    assert!(parse_tool_run_form(Some(&trunc)).is_none());
    assert_eq!(parse_tool_run_form(None), Some(Vec::new()));

    let tool = tools_detail_from(200, TOOLS).unwrap().tools[0].clone();
    let mut form = RunForm::new(&tool);
    assert!(form.supported);
    assert_eq!(form.fields.len(), 4);
    form.texts.get_mut("name").unwrap().text = "hi".into();
    form.texts.get_mut("count").unwrap().text = "1.5".into();
    let errors = run_field_errors(&form);
    assert_eq!(errors.len(), 1);
    assert_eq!(errors[0].0, "count");
    assert_eq!(errors[0].1.key, "apps.toolRun.invalidNumber");
    form.texts.get_mut("count").unwrap().text = "3".into();
    form.bools.insert("flag".into(), Some(false));
    form.texts.get_mut("mode").unwrap().text = "zzz".into();
    let errors = run_field_errors(&form);
    assert_eq!(errors[0].1.key, "apps.toolRun.invalidEnum");
    form.texts.get_mut("mode").unwrap().text = "a".into();
    let body = run_body(&form).unwrap();
    let parsed = rune_json::parse_owned(&body).unwrap();
    assert_eq!(
        parsed
            .get("arguments")
            .unwrap()
            .get("name")
            .unwrap()
            .as_str(),
        Some("hi")
    );
    assert_eq!(
        parsed
            .get("arguments")
            .unwrap()
            .get("count")
            .unwrap()
            .as_i64(),
        Some(3)
    );
    assert_eq!(
        parsed
            .get("arguments")
            .unwrap()
            .get("flag")
            .unwrap()
            .as_bool(),
        Some(false)
    );
    assert!(!body.contains("approved"));

    // Required blank and untouched optional boolean.
    let mut form2 = RunForm::new(&tool);
    let errors2 = run_field_errors(&form2);
    assert_eq!(errors2[0].1.key, "apps.toolRun.missingRequired");
    form2.texts.get_mut("name").unwrap().text = "x".into();
    let body2 = run_body(&form2).unwrap();
    assert!(!body2.contains("flag"));
    assert!(matches!(form2.fields[0].kind, RunFieldKind::Str));
}

#[test]
fn run_result_utf16_cap() {
    let big = format!("{}x", "😀".repeat(2000));
    let outcome = format_run_result(&Value::String(big));
    assert!(outcome.truncated);
    assert_eq!(outcome.text.encode_utf16().count(), 4000);
    assert!(!outcome.text.contains('x'));
    let small = format_run_result(&Value::String("ok".into()));
    assert!(!small.truncated);
    let obj = rune_json::parse_owned(r#"{"a":1}"#).unwrap();
    let pretty = format_run_result(&obj);
    assert!(pretty.text.contains('\n'));
}

#[test]
fn panel_lazy_load_and_patch_flows() {
    let mut st = ready_state();
    let job = st.toggle_panel("mine").unwrap();
    let Job::PanelRead {
        seq, epoch, kind, ..
    } = job
    else {
        unreachable!()
    };
    assert_eq!(kind, PanelReadKind::Load);
    assert_eq!(st.panel_ref("mine").unwrap().status, PanelStatus::Loading);
    assert!(matches!(
        st.finish_panel_load(
            "mine",
            epoch,
            seq - 1,
            Ok(tools_detail_from(200, TOOLS).unwrap())
        ),
        PanelDone::Stale
    ));
    assert!(matches!(
        st.finish_panel_load(
            "mine",
            epoch,
            seq,
            Ok(tools_detail_from(200, TOOLS).unwrap())
        ),
        PanelDone::Applied
    ));
    assert_eq!(st.panel_ref("mine").unwrap().status, PanelStatus::Ready);
    // Collapse/re-expand never refetches the cached read.
    assert!(st.toggle_panel("mine").is_none());
    assert!(st.toggle_panel("mine").is_none());

    // Toggle patch: busy lock, exact body, merged row, run state cleared.
    let panel = st.panel("mine");
    panel.run_states.insert(
        "t1".into(),
        tool_run::RunView {
            outcome: Some(tool_run::RunOutcome {
                text: "old".into(),
                truncated: false,
            }),
            error: None,
            fingerprint: Some("fp1".into()),
        },
    );
    let job = st
        .begin_patch("mine", "t1", tools::PatchKind::Enabled(false))
        .unwrap();
    let Job::PanelPatch {
        seq, epoch, body, ..
    } = job
    else {
        unreachable!()
    };
    assert_eq!(body, "{\"enabled\":false}");
    assert!(
        st.begin_patch("mine", "t1", tools::PatchKind::Enabled(true))
            .is_none()
    );
    let mut row = tools_detail_from(200, TOOLS).unwrap().tools[0].clone();
    row.enabled = false;
    assert!(matches!(
        st.finish_patch("mine", epoch, seq, "t1", Ok(row)),
        PanelDone::Applied
    ));
    let panel = st.panel_ref("mine").unwrap();
    assert!(!panel.tool("t1").unwrap().enabled);
    assert!(!panel.run_states.contains_key("t1"));
    assert!(panel.banner.is_none() && panel.notice.is_none());

    // Mode patch sets the saved notice.
    let job = st
        .begin_patch("mine", "t1", tools::PatchKind::Mode("ask".into()))
        .unwrap();
    let Job::PanelPatch {
        seq, epoch, body, ..
    } = job
    else {
        unreachable!()
    };
    assert_eq!(body, "{\"mode\":\"ask\"}");
    let mut row = st.panel_ref("mine").unwrap().tool("t1").unwrap().clone();
    row.mode = "ask".into();
    assert!(matches!(
        st.finish_patch("mine", epoch, seq, "t1", Ok(row)),
        PanelDone::Applied
    ));
    assert_eq!(
        st.panel_ref("mine").unwrap().notice.as_ref().unwrap().key,
        "apps.tools.modeSaved"
    );
}

#[test]
fn panel_patch_race_syncs_and_run_refusal_wording() {
    let mut st = loaded_panel();
    let job = st
        .begin_patch("mine", "t1", tools::PatchKind::Enabled(false))
        .unwrap();
    let Job::PanelPatch { seq, epoch, .. } = job else {
        unreachable!()
    };
    match st.finish_patch(
        "mine",
        epoch,
        seq,
        "t1",
        Err(failure(409, Some("conflict"))),
    ) {
        PanelDone::SyncJob(Job::PanelRead {
            kind: PanelReadKind::Sync,
            seq: sseq,
            epoch: sepoch,
            ..
        }) => {
            let fresh = tools_detail_from(200, TOOLS).unwrap();
            assert!(matches!(
                st.finish_sync("mine", sepoch, sseq, Ok(fresh), &Failure::network()),
                PanelDone::Applied
            ));
        }
        _other => panic!("expected sync continuation"),
    }
    assert_eq!(
        st.panel_ref("mine").unwrap().banner.as_ref().unwrap().key,
        "apps.toolError.pendingEnable"
    );

    // Run refusal: sync re-read drives the mode wording (ask here).
    st.panel("mine").notice = None;
    let job = st
        .begin_run("mine", "t1", "{\"arguments\":{}}".into())
        .unwrap();
    let Job::PanelRun { seq, epoch, .. } = job else {
        unreachable!()
    };
    match st.finish_run(
        "mine",
        epoch,
        seq,
        "t1",
        Err(failure(409, Some("conflict"))),
    ) {
        PanelDone::SyncJob(Job::PanelRead {
            kind: PanelReadKind::Sync,
            seq: sseq,
            epoch: sepoch,
            ..
        }) => {
            let mut fresh = tools_detail_from(200, TOOLS).unwrap();
            fresh.tools[0].mode = "ask".into();
            assert!(matches!(
                st.finish_sync("mine", sepoch, sseq, Ok(fresh), &Failure::network()),
                PanelDone::Applied
            ));
        }
        _other => panic!("expected run sync continuation"),
    }
    let panel = st.panel_ref("mine").unwrap();
    let view = panel.run_view_for(panel.tool("t1").unwrap());
    assert_eq!(
        view.error.as_ref().unwrap().key,
        "apps.toolRun.needsApproval"
    );
    assert!(panel.busy.is_none());
}

#[test]
fn panel_refresh_and_approve_flows() {
    let mut st = loaded_panel();
    let job = st.begin_refresh("mine").unwrap();
    let Job::PanelRefresh { seq, epoch, .. } = job else {
        unreachable!()
    };
    let changed_body = r#"{"tools":[{"name":"t1","description":"reads","classification":"read","enabled":true,"mode":"allow","pending":false,"fingerprint":"fp1"},{"name":"t9","description":"new","classification":"read","enabled":false,"mode":"ask","pending":true}]}"#;
    assert!(matches!(
        st.finish_refresh(
            "mine",
            epoch,
            seq,
            Ok(tools_detail_from(200, changed_body).unwrap())
        ),
        PanelDone::Applied
    ));
    let panel = st.panel_ref("mine").unwrap();
    assert_eq!(
        panel.notice.as_ref().unwrap().key,
        "apps.tools.refreshChanged"
    );
    assert_eq!(
        panel.notice.as_ref().unwrap().var,
        Some(("count", "4".into()))
    );
    assert!(panel.diff.is_some());

    // Approving one of two pending tools keeps the snapshot diff; approving
    // the last advances the snapshot and clears the diff.
    let job = st
        .begin_approve("mine", Some(vec!["t9".into()]), "approve:t9".into())
        .unwrap();
    let Job::PanelApprove {
        seq, epoch, body, ..
    } = job
    else {
        unreachable!()
    };
    assert_eq!(body, "{\"tools\":[\"t9\"]}");
    let still_pending = tools_detail_from(
        200,
        r#"{"tools":[{"name":"t9","description":"new","classification":"read","enabled":false,"mode":"ask","pending":true}]}"#,
    )
    .unwrap();
    assert!(matches!(
        st.finish_approve("mine", epoch, seq, Ok(still_pending)),
        PanelDone::Applied
    ));
    assert!(st.panel_ref("mine").unwrap().diff.is_some());
    let job = st
        .begin_approve("mine", None, "approve-all:".into())
        .unwrap();
    let Job::PanelApprove {
        seq, epoch, body, ..
    } = job
    else {
        unreachable!()
    };
    assert_eq!(body, "{\"all\":true}");
    let approved = tools_detail_from(
        200,
        r#"{"tools":[{"name":"t9","description":"new","classification":"read","enabled":false,"mode":"ask","pending":false}]}"#,
    )
    .unwrap();
    assert!(matches!(
        st.finish_approve("mine", epoch, seq, Ok(approved)),
        PanelDone::Applied
    ));
    let panel = st.panel_ref("mine").unwrap();
    assert!(panel.diff.is_none());
    assert_eq!(panel.notice.as_ref().unwrap().key, "apps.tools.approved");
}

#[test]
fn panel_run_success_and_vanished_tool() {
    let mut st = loaded_panel();
    let job = st
        .begin_run("mine", "t1", "{\"arguments\":{\"name\":\"x\"}}".into())
        .unwrap();
    let Job::PanelRun { seq, epoch, .. } = job else {
        unreachable!()
    };
    let result = rune_json::parse_owned(r#""done""#).unwrap();
    assert!(matches!(
        st.finish_run("mine", epoch, seq, "t1", Ok(result)),
        PanelDone::Applied
    ));
    let panel = st.panel_ref("mine").unwrap();
    let view = panel.run_view_for(panel.tool("t1").unwrap());
    assert_eq!(view.outcome.as_ref().unwrap().text, "done");

    // Vanished after a refusal re-read: run state cleared, tool named.
    let job = st
        .begin_run("mine", "t1", "{\"arguments\":{}}".into())
        .unwrap();
    let Job::PanelRun { seq, epoch, .. } = job else {
        unreachable!()
    };
    match st.finish_run("mine", epoch, seq, "t1", Err(failure(404, None))) {
        PanelDone::SyncJob(Job::PanelRead {
            seq: sseq,
            epoch: sepoch,
            ..
        }) => {
            let empty = tools_detail_from(200, r#"{"tools":[]}"#).unwrap();
            assert!(matches!(
                st.finish_sync("mine", sepoch, sseq, Ok(empty), &Failure::network()),
                PanelDone::Applied
            ));
        }
        _other => panic!("expected sync"),
    }
    let panel = st.panel_ref("mine").unwrap();
    assert!(!panel.run_states.contains_key("t1"));
    assert_eq!(panel.notice.as_ref().unwrap().key, "apps.tools.toolGone");
}

#[test]
fn panel_unsupported_withdraws_toggle() {
    let mut st = ready_state();
    let job = st.toggle_panel("mine").unwrap();
    let Job::PanelRead { seq, epoch, .. } = job else {
        unreachable!()
    };
    assert!(matches!(
        st.finish_panel_load("mine", epoch, seq, Err(failure(501, None))),
        PanelDone::LearnedUnsupported
    ));
    let mut rt = runtime(AppState::from_url("/apps"));
    rt.update(|s, tx| {
        s.apps = st;
        s.apps.learn_tools_unsupported("mine", tx);
        assert!(!s.apps.cap(Capability::ListTools));
    });
    rt.frame(0.016);
    assert!(!has(&rt, "apps-tools-toggle"));
}
