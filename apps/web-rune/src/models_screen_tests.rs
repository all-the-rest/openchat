use super::*;
use rune::{Env, Runtime};

const ONE: &str = r#"{"id":"a","name":"First","providerID":"z","providerName":"Zen"}"#;
const LIST: &str = r#"[
 {"id":"a","name":"First","providerID":"z","providerName":"Zen","contextLimit":1234567,"default":true,
 "status":"deprecated","capabilities":{"tools":true,"reasoning":true,"image":true}},
 {"id":"b","name":"Second","providerID":"y","providerName":"Yellow","status":"alpha"},
 {"id":"c","name":"Third","providerID":"z","providerName":"Zen","status":"beta"},
 {"id":"d","name":"Fourth","providerID":"y","providerName":"Yellow","contextLimit":0}
]"#;

#[test]
fn unwraps_like_client_but_requires_identities() {
    let models = models_from(200, LIST).unwrap();
    assert_eq!(
        models_from(201, &format!(r#"{{"models":{LIST}}}"#)),
        Some(models)
    );
    assert_eq!(models_from(200, r#"{"models":false}"#), Some(vec![]));
    assert_eq!(models_from(200, &format!("[{ONE},{{}}]")), None);
    assert_eq!(models_from(200, "["), None);
    assert_eq!(models_from(503, LIST), None);
    let m = models_from(200, &format!("[{ONE}]")).unwrap().remove(0);
    assert_eq!(m.status, "active");
    assert_eq!(m.context_limit, 0);
    assert!(!m.default && !m.tools && !m.reasoning && !m.image);
}

#[test]
fn distinguishes_host_unset_unavailable_and_present() {
    assert_eq!(host_default_from(200, r#"{"model":null}"#), Some(None));
    assert_eq!(host_default_from(403, r#"{"model":null}"#), None);
    assert_eq!(host_default_from(200, "{}"), None);
    assert_eq!(host_default_from(200, r#"{"model":{}}"#), None);
    let m = host_default_from(200, &format!(r#"{{"model":{ONE}}}"#))
        .unwrap()
        .unwrap();
    assert_eq!(m.context(), "Zen First (a)");
}

#[test]
fn groups_in_first_seen_order() {
    let models = models_from(200, LIST).unwrap();
    assert_eq!(
        providers_groups(&models),
        vec![("z", "Zen", vec![0, 2]), ("y", "Yellow", vec![1, 3])]
    );
}

#[test]
fn completion_round_trips_and_preserves_agent_only() {
    // Plain key: the bridge host's scopedStorage applies the account
    // namespace exactly once (pinned by the TS bridge-host interop test).
    assert_eq!(COMPLETION_KEY, "openchat.completion");
    for raw in [
        None,
        Some("not json"),
        Some("null"),
        Some(r#"{"model":"","variant":false,"agent":3}"#),
    ] {
        assert_eq!(completion_from(raw), CompletionChoice::default());
    }
    let mut c = completion_from(Some(r#"{"model":"a","variant":"high","agent":"x\"y"}"#));
    assert_eq!(c.variant.as_deref(), Some("high"));
    assert_eq!(completion_from(Some(&completion_to_json(&c))), c);
    c.set_model(Some("b".into()));
    assert_eq!(c.model.as_deref(), Some("b"));
    assert_eq!(c.variant, None);
    c.variant = Some("low".into());
    c.set_model(None);
    assert_eq!(
        completion_to_json(&c),
        r#"{"model":null,"variant":null,"agent":"x\"y"}"#
    );
}

#[test]
fn groups_tokens_by_locale() {
    assert_eq!(format_tokens(0, "en"), "0");
    assert_eq!(format_tokens(123, "de"), "123");
    assert_eq!(format_tokens(1000, "de"), "1.000");
    assert_eq!(format_tokens(1234567, "en"), "1,234,567");
    assert_eq!(format_tokens(1234567, "de"), "1.234.567");
}

fn runtime() -> Runtime<AppState> {
    let size = (1280., 2400.);
    let mut rt = rune::AppSpec::without_init("OpenChat", size, crate::app::view)
        .with_state(AppState::from_url("/settings/models"))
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
        .find_map(|node| find(node, field, value))
}

fn name<'a>(tree: &'a Value, key: &str) -> Option<&'a str> {
    find(tree, "key", key)?.get("name")?.as_str()
}

fn tree(rt: &mut Runtime<AppState>) -> Value {
    rt.frame(1. / 60.);
    let tree = rt.accessibility_json();
    assert!(find(&tree, "key", STATUS).is_some());
    assert!(find(&tree, "key", "host-default-model").is_some());
    tree
}

#[test]
fn catalogue_and_host_states_are_independent() {
    let _locale = crate::i18n::locale_lock();
    let mut rt = runtime();
    let loading = tree(&mut rt);
    assert_eq!(
        name(&loading, "models-loading"),
        Some(t("settings.loading"))
    );
    assert_eq!(
        name(&loading, "host-default-model"),
        Some(t("settings.loading"))
    );
    rt.update(|s, _| {
        s.models.load = Load::Error;
        s.models.host_default = HostDefault::Unavailable;
    });
    let error = tree(&mut rt);
    assert_eq!(
        name(&error, "models-load-failed"),
        Some(t("settings.modelsLoadFailed"))
    );
    assert_eq!(name(&error, "models-retry"), Some(t("approvals.retry")));
    assert_eq!(
        name(&error, "host-default-model"),
        Some(t("settings.hostDefaultUnavailable"))
    );
    rt.update(|s, _| {
        s.models.load = Load::Ready;
        s.models.host_default = HostDefault::Unset;
    });
    let empty = tree(&mut rt);
    assert!(find(&empty, "name", t("settings.modelsEmpty")).is_some());
    assert!(find(&empty, "name", t("settings.modelsBrowserDefaultHint")).is_none());
    assert_eq!(
        name(&empty, "host-default-model"),
        Some(t("settings.hostDefaultUnset"))
    );
}

fn ready() -> Runtime<AppState> {
    let mut rt = runtime();
    rt.update(|s, _| {
        s.models.models = models_from(200, LIST).unwrap();
        s.models.load = Load::Ready;
        s.models.host_default = HostDefault::Model(models_from(200, LIST).unwrap().remove(1));
    });
    rt.frame(1. / 60.);
    rt
}

#[test]
fn renders_provider_rows_status_and_only_reported_metadata() {
    let _locale = crate::i18n::locale_lock();
    let v = tree(&mut ready());
    assert_eq!(name(&v, "host-default-model"), Some("Second"));
    for name in [
        "Zen", "Yellow", "First", "Second", "Third", "Fourth", "a", "b", "c", "d",
    ] {
        assert!(find(&v, "name", name).is_some(), "{name}");
    }
    for key in [
        "chat.deprecated",
        "settings.modelStatusAlpha",
        "settings.modelStatusBeta",
        "settings.modelsHostDefault",
        "chat.capabilityTools",
        "chat.capabilityReasoning",
        "chat.capabilityImage",
        "settings.modelsBrowserDefaultHint",
    ] {
        assert!(find(&v, "name", t(key)).is_some(), "{key}");
    }
    assert!(
        find(
            &v,
            "name",
            &interpolate("chat.contextWindow", "tokens", "1,234,567")
        )
        .is_some()
    );
    assert!(
        find(
            &v,
            "name",
            &interpolate("chat.contextWindow", "tokens", "0")
        )
        .is_none()
    );
    assert!(find(&v, "name", "active").is_none());
}

fn focused(rt: &mut Runtime<AppState>, key: &str) -> bool {
    rt.elements()
        .into_iter()
        .any(|e| e.key.as_deref() == Some(key) && e.focused)
}

#[tear_pbt::test]
fn model_writes_merge_the_latest_agent() {
    use tear_pbt::prelude::*;
    property(gens::u16_range(0..=999), |_cx, id| {
        let agent = format!("agent-{id}");
        let latest = format!(r#"{{"agent":"{agent}","model":"other","variant":"high"}}"#);
        for model in [Some("selected".to_owned()), None] {
            for raw in [Some(latest.clone()), None] {
                let mut choice = completion_from(Some(r#"{"agent":"old","variant":"low"}"#));
                let expected = raw.as_ref().map(|_| agent.clone());
                choice.select_model(model.clone(), Ok(raw));
                let saved = completion_from(Some(&completion_to_json(&choice)));
                prop_assert_eq!(saved.agent, expected);
                prop_assert_eq!(saved.model, model.clone());
                prop_assert_eq!(saved.variant, None);
            }
        }
    })
    .id("model_writes_merge_the_latest_agent")
    .check();
}

#[test]
fn actions_have_contextual_names_and_park_even_without_storage() {
    let _locale = crate::i18n::locale_lock();
    let mut rt = ready();
    rt.update(|s, _| s.models.choice.agent = Some("cached".into()));
    let v = tree(&mut rt);
    let label = format!("{}: Zen First (a)", t("settings.modelsUseDefault"));
    assert_eq!(name(&v, "model-set-default-a"), Some(label.as_str()));
    assert!(name(&v, "model-clear-default").is_none());
    let _ = rt.accessibility_action("model-set-default-a", rune::a11y::Action::Click, None);
    let selected = tree(&mut rt);
    assert!(focused(&mut rt, STATUS));
    assert_eq!(rt.state.models.choice.model.as_deref(), Some("a"));
    assert!(rt.state.models.unsaved);
    assert_eq!(rt.state.models.choice.agent.as_deref(), Some("cached"));
    assert_eq!(
        rt.state.models.announcement,
        interpolate("settings.modelsDefaultSet", "model", "First")
    );
    assert!(find(&selected, "name", t("settings.modelsBrowserDefault")).is_some());
    assert!(name(&selected, "model-set-default-a").is_none());
    let label = format!("{}: Zen First (a)", t("settings.modelsClearDefault"));
    assert_eq!(name(&selected, "model-clear-default"), Some(label.as_str()));
    let _ = rt.accessibility_action("model-clear-default", rune::a11y::Action::Click, None);
    let cleared = tree(&mut rt);
    assert!(focused(&mut rt, STATUS));
    assert_eq!(rt.state.models.choice.model, None);
    assert!(rt.state.models.unsaved);
    assert_eq!(rt.state.models.choice.agent.as_deref(), Some("cached"));
    assert_eq!(
        name(&cleared, STATUS),
        Some(t("settings.modelsDefaultCleared"))
    );
    rt.update(|s, _| s.models.choice.model = Some("gone".into()));
    assert!(
        name(&tree(&mut rt), "model-clear-default")
            .unwrap()
            .ends_with(": gone")
    );
}

#[test]
fn retry_focus_only_settles_if_still_displaced() {
    let mut rt = runtime();
    for load in [Load::Error, Load::Ready] {
        rt.update(retry);
        tree(&mut rt);
        assert!(focused(&mut rt, STATUS));
        let target = if load == Load::Error {
            "models-retry"
        } else {
            HEADING
        };
        rt.update(move |s, tx| {
            s.models.load = load;
            settle_retry_focus(tx, &s.models.load);
        });
        tree(&mut rt);
        assert!(focused(&mut rt, target));
    }
    rt.update(|_, tx| tx.focus("settings-nav-link-models", false));
    tree(&mut rt);
    rt.update(|_, tx| settle_retry_focus(tx, &Load::Ready));
    tree(&mut rt);
    assert!(focused(&mut rt, "settings-nav-link-models"));
}

#[test]
fn new_visit_invalidates_requests_but_same_route_reapply_does_not() {
    let mut s = AppState::from_url("/settings/models");
    let generation = (s.models.visit, s.models.request);
    s.models.load = Load::Error;
    s.apply_url("/settings/models?q=1");
    assert_eq!(s.models.load, Load::Error);
    assert_eq!((s.models.visit, s.models.request), generation);
    s.apply_url("/settings");
    s.apply_url("/settings/models");
    assert_eq!(s.models.load, Load::Loading);
    assert!(s.models.visit > generation.0 && s.models.request > generation.1);
}
