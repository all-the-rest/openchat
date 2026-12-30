use super::*;
use rune::{Env, Runtime};

const LIST: &str = r#"[{"id":"a","name":"Alpha","description":"Plans tasks"},{"id":"b","name":"Beta","description":""},{"id":"c","name":"Gamma"}]"#;
const SEED: &str = r#"{"model":"m","variant":"high","agent":"a"}"#;
#[test]
fn catalogue_envelopes_and_identity_validation() {
    let entries = agents_from(200, LIST).unwrap();
    assert_eq!(entries[0].description.as_deref(), Some("Plans tasks"));
    assert_eq!(entries[1].description.as_deref(), Some(""));
    assert_eq!(entries[2].description, None);
    assert_eq!(
        agents_from(201, &format!(r#"{{"agents":{LIST}}}"#)),
        Some(entries)
    );
    for body in ["garbage", "null", "{}", r#"{"agents":3}"#] {
        assert_eq!(agents_from(200, body), Some(vec![]));
    }
    for body in [
        r#"[{"name":"Only"}]"#,
        r#"[{"id":"a","name":"Alpha"},{"id":"b"}]"#,
        r#"[{"id":1,"name":"Wrong"}]"#,
    ] {
        assert_eq!(agents_from(200, body), None);
    }
    assert_eq!(agents_from(503, LIST), None);
}
#[test]
fn completion_keeps_model_and_variant() {
    assert_eq!(COMPLETION_KEY, "openchat.completion");
    assert_eq!(
        completion_from(Some(r#"{"model":"","variant":false,"agent":4}"#)),
        CompletionChoice::default()
    );
    let mut choice = completion_from(Some(SEED));
    for agent in [Some("x\"y".to_owned()), None] {
        choice.agent = agent.clone();
        let restored = completion_from(Some(&completion_to_json(&choice)));
        assert_eq!(restored.model.as_deref(), Some("m"));
        assert_eq!(restored.variant.as_deref(), Some("high"));
        assert_eq!(restored.agent, agent);
    }
}
#[test]
fn visits_invalidate_old_requests_without_discarding_tab_choice() {
    let mut app = AppState::from_url("/settings/agents");
    let s = &mut app.settings.agents;
    let (visit, request) = (s.visit, s.request);
    assert!(s.finish(request, agents_from(200, LIST)));
    s.refresh_choice(|| Ok(Some(SEED.into())));
    s.announcement = "done".into();
    app.apply_url("/settings/agents?q=1");
    assert_eq!(app.settings.agents.status, AgentsStatus::Ready);
    app.apply_url("/settings");
    app.apply_url("/settings/agents");
    let s = &mut app.settings.agents;
    assert!(s.visit > visit && s.request > request);
    assert!(s.agents.is_empty() && s.announcement.is_empty());
    assert!(!s.finish(request, None));
    assert_eq!(s.status, AgentsStatus::Loading);
    s.unsaved = true;
    s.refresh_choice(|| panic!("must not read storage"));
    assert_eq!(s.choice_agent.as_deref(), Some("a"));
    s.unsaved = false;
    s.refresh_choice(|| Ok(None));
    assert_eq!(s.choice_agent, None);
}
fn runtime() -> Runtime<AppState> {
    let size = (1280., 2400.);
    let mut rt = rune::AppSpec::without_init("OpenChat", size, crate::app::view)
        .with_state(AppState::from_url("/settings/agents"))
        .headless_runtime(size, Env::new(false, 1.));
    rt.frame(0.);
    rt
}
fn find<'a>(tree: &'a Value, field: &str, value: &str) -> Option<&'a Value> {
    if tree.get(field).and_then(Value::as_str) == Some(value) {
        return Some(tree);
    }
    tree.get("children")?
        .as_array()?
        .iter()
        .find_map(|child| find(child, field, value))
}
fn name<'a>(tree: &'a Value, key: &str) -> Option<&'a str> {
    find(tree, "key", key)?.get("name")?.as_str()
}
fn tree(rt: &mut Runtime<AppState>) -> Value {
    rt.frame(1. / 60.);
    let v = rt.accessibility_json();
    assert!(find(&v, "key", STATUS).is_some());
    for key in [
        "settings.agentsBrowserDefaultHint",
        "settings.personalization",
        "settings.agentsDescription",
    ] {
        assert!(find(&v, "name", t(key)).is_some(), "{key}");
    }
    assert_eq!(
        name(&v, "agents-approvals"),
        Some(t("settings.agentsApprovalsLink"))
    );
    v
}
fn focused(rt: &mut Runtime<AppState>, key: &str) -> bool {
    rt.elements()
        .into_iter()
        .any(|e| e.key.as_deref() == Some(key) && e.focused)
}
#[test]
fn loading_error_retry_and_empty_keep_status_and_footer() {
    let _locale = crate::i18n::locale_lock();
    let mut rt = runtime();
    assert_eq!(
        name(&tree(&mut rt), "agents-loading"),
        Some(t("settings.loading"))
    );
    rt.update(|app, _| app.settings.agents.status = AgentsStatus::Error);
    for result in [None, Some(vec![])] {
        let error = tree(&mut rt);
        assert_eq!(
            name(&error, "agents-load-failed"),
            Some(t("settings.agentsLoadFailed"))
        );
        assert_eq!(name(&error, RETRY), Some(t("approvals.retry")));
        let request = rt.state.settings.agents.request;
        let _ = rt.accessibility_action(RETRY, rune::a11y::Action::Click, None);
        tree(&mut rt);
        assert!(focused(&mut rt, STATUS));
        assert!(rt.state.settings.agents.request > request);
        let target = if result.is_some() { HEADING } else { RETRY };
        rt.update(move |app, tx| {
            let s = &mut app.settings.agents;
            assert!(s.finish(s.request, result));
            settle(tx, &s.status);
        });
        tree(&mut rt);
        assert!(focused(&mut rt, target));
    }
    assert!(find(&tree(&mut rt), "name", t("settings.agentsEmpty")).is_some());
    rt.update(|_, tx| tx.focus("settings-nav-link-agents", false));
    tree(&mut rt);
    rt.update(|_, tx| settle(tx, &AgentsStatus::Ready));
    tree(&mut rt);
    assert!(focused(&mut rt, "settings-nav-link-agents"));
}
#[test]
fn rows_and_contextual_actions_park_on_status() {
    let _locale = crate::i18n::locale_lock();
    let mut rt = runtime();
    rt.update(|app, _| {
        let s = &mut app.settings.agents;
        assert!(s.finish(s.request, agents_from(200, LIST)));
    });
    let ready = tree(&mut rt);
    for label in ["Alpha", "a", "Plans tasks", "Beta", "b", "Gamma", "c"] {
        assert!(find(&ready, "name", label).is_some(), "{label}");
    }
    let key = "agent-set-default-a";
    let label = format!("{} Alpha", t("settings.agentsUseDefault"));
    assert_eq!(name(&ready, key), Some(label.as_str()));
    assert!(name(&ready, CLEAR).is_none());
    let _ = rt.accessibility_action(key, rune::a11y::Action::Click, None);
    let selected = tree(&mut rt);
    assert!(focused(&mut rt, STATUS));
    assert!(name(&selected, key).is_none());
    assert!(find(&selected, "name", t("settings.agentsBrowserDefault")).is_some());
    assert!(name(&selected, STATUS).unwrap().contains("Alpha"));
    let clear = t("settings.agentsClearDefault");
    assert_eq!(
        name(&selected, CLEAR),
        Some(format!("{clear}: Alpha").as_str())
    );
    let _ = rt.accessibility_action(CLEAR, rune::a11y::Action::Click, None);
    let cleared = tree(&mut rt);
    assert!(focused(&mut rt, STATUS));
    assert_eq!(
        name(&cleared, STATUS),
        Some(t("settings.agentsDefaultCleared"))
    );
    assert!(name(&cleared, CLEAR).is_none());
    assert!(name(&cleared, key).is_some());
    rt.update(|app, _| app.settings.agents.choice_agent = Some("gone".into()));
    assert_eq!(
        name(&tree(&mut rt), CLEAR),
        Some(format!("{clear}: gone").as_str())
    );
}
