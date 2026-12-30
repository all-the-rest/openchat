use super::*;
use rune::Env;

const INFO: &str = r#"{"server":{"version":"1.2"},"host":{"reachable":false},"dictation":{"enabled":true},"artifacts":{"available":false}}"#;
const POLICY: &str = r#"{"configured":true,"invalid":false,"paidDailyCap":2,"paidTurnsToday":1,"turnsToday":5,"chain":[{"providerID":"a","modelID":"b","variant":"fast","isFree":true},{"providerID":"x","modelID":"y"}]}"#;

fn find<'a>(node: &'a Value, id: &str) -> Option<&'a Value> {
    if node.get("key").and_then(Value::as_str) == Some(id) {
        return Some(node);
    }
    node.get("children")?
        .as_array()?
        .iter()
        .find_map(|n| find(n, id))
}
fn name<'a>(tree: &'a Value, id: &str) -> &'a str {
    find(tree, id)
        .and_then(|n| n.get("name"))
        .and_then(Value::as_str)
        .unwrap_or_else(|| panic!("missing {id}"))
}
fn render(info: InfoLoad, fallback: FallbackLoad) -> Value {
    let mut state = AppState::from_url("/settings");
    state.settings_index.info = info;
    state.settings_index.fallback = fallback;
    let size = (1280.0, 1100.0);
    let mut rt = rune::AppSpec::without_init("OpenChat", size, crate::app::view)
        .with_state(state)
        .headless_runtime(size, Env::new(false, 1.0));
    rt.frame(0.0);
    rt.accessibility_json()
}
fn policy() -> FallbackStatus {
    fallback_from(200, POLICY).unwrap()
}
fn showing(data: FallbackStatus) -> Value {
    render(InfoLoad::Loading, FallbackLoad::Ready(Box::new(data)))
}

#[test]
fn info_projects_required_fields_and_nullable_server() {
    let _locale = crate::i18n::locale_lock();
    let info = info_from(200, INFO).unwrap();
    assert_eq!(
        info,
        ServerInfoSimplified {
            version: Some("1.2".into()),
            reachable: false,
            dictation: true,
            artifacts: false
        }
    );
    let tree = render(InfoLoad::Loaded(info), FallbackLoad::Loading);
    assert_eq!(
        name(&tree, "settings-section-index"),
        tr("settings.serverStatus")
    );
    assert_eq!(name(&tree, "status-version"), "1.2");
    assert_eq!(name(&tree, "status-host"), tr("settings.hostUnreachable"));
    assert_eq!(name(&tree, "status-dictation"), tr("settings.available"));
    assert_eq!(name(&tree, "status-documents"), tr("settings.unavailable"));
    let offline = info_from(200, &INFO.replace(r#"{"version":"1.2"}"#, "null")).unwrap();
    assert_eq!(offline.version, None);
    let tree = render(InfoLoad::Loaded(offline), FallbackLoad::Loading);
    assert_eq!(name(&tree, "status-version"), tr("settings.unavailable"));
}

#[test]
fn rejects_failed_and_incomplete_responses() {
    for key in ["reachable", "enabled", "available"] {
        assert!(info_from(200, &INFO.replace(key, "missing")).is_none());
    }
    assert!(info_from(300, INFO).is_none());
    assert!(info_from(200, "{").is_none());
    assert!(fallback_from(503, POLICY).is_none());
    assert!(fallback_from(200, &POLICY.replace("modelID", "wrong")).is_none());
    assert!(fallback_from(200, "{}").is_none());
}

#[test]
fn loading_and_errors() {
    let _locale = crate::i18n::locale_lock();
    let tree = render(InfoLoad::Loading, FallbackLoad::Loading);
    assert_eq!(name(&tree, "status-failed"), tr("settings.loadFailed"));
    assert_eq!(name(&tree, "fallback-loading"), tr("settings.loading"));
    let tree = render(InfoLoad::Failed, FallbackLoad::Error);
    assert_eq!(name(&tree, "status-failed"), tr("settings.loadFailed"));
    assert_eq!(
        name(&tree, "fallback-failed"),
        tr("settings.fallbackLoadFailed")
    );
    assert_eq!(name(&tree, RETRY), tr("settings.fallbackRetry"));
}

#[test]
fn invalid_precedes_unconfigured_and_ledger_warning_is_independent() {
    let _locale = crate::i18n::locale_lock();
    for (code, detail) in [
        ("entry", "settings.fallbackInvalidEntry"),
        ("chain_json", "settings.fallbackInvalidChainJson"),
        ("chain_shape", "settings.fallbackInvalidChainShape"),
    ] {
        let body = format!(
            r#"{{"invalid":true,"invalidReasonCode":"{code}","configured":false,"chain":[],"paidDailyCap":0,"paidTurnsToday":0,"turnsToday":0,"ledgerError":true}}"#
        );
        let tree = showing(fallback_from(200, &body).unwrap());
        assert_eq!(name(&tree, "fallback-invalid-detail"), tr(detail));
        assert_eq!(name(&tree, "fallback-invalid-code"), code);
        assert!(find(&tree, "fallback-ledger-error").is_some());
        assert!(find(&tree, "fallback-unconfigured").is_none());
        assert!(find(&tree, "fallback-read-only").is_none());
    }
    let mut data = policy();
    data.configured = false;
    data.chain.clear();
    let tree = showing(data);
    assert_eq!(
        name(&tree, "fallback-unconfigured"),
        tr("settings.fallbackUnconfigured")
    );
    assert!(find(&tree, "fallback-cap").is_none());
}

#[test]
fn configured_policy_and_number_display() {
    let _locale = crate::i18n::locale_lock();
    assert_eq!(format_number(2.5), "2.5");
    assert_eq!(format_number(2.0), "2");
    assert_eq!(format_number(-0.0), "0");
    let data = policy();
    assert!(!data.ledger_error);
    assert_eq!(data.chain[0].variant.as_deref(), Some("fast"));
    assert_eq!(data.chain[0].free, Some(true));
    assert_eq!(data.chain[1].free, None);
    assert_eq!(data.chain[1].variant, None);
    let tree = showing(data);
    assert_eq!(name(&tree, "fallback-model-0"), "a/b");
    assert!(name(&tree, "fallback-variant-0").contains("fast"));
    assert_eq!(name(&tree, "fallback-free-0"), tr("settings.fallbackFree"));
    assert!(find(&tree, "fallback-free-1").is_none());
    assert_eq!(
        name(&tree, "fallback-cap"),
        i18n::format(
            i18n::key("settings.fallbackCapValue"),
            &[("cap", i18n::Arg::Int(2))]
        )
    );
    assert_eq!(name(&tree, "fallback-paid-today"), "1");
    assert_eq!(name(&tree, "fallback-turns-today"), "5");
    assert_eq!(
        name(&tree, "fallback-read-only"),
        tr("settings.fallbackReadOnly")
    );
    let mut data = policy();
    data.cap = 0.0;
    assert_eq!(
        name(&showing(data), "fallback-cap"),
        tr("settings.fallbackCapOff")
    );
}

#[test]
fn stale_completions_are_ignored_and_retry_does_not_invalidate_info() {
    let mut state = IndexState::default();
    let (old, first) = state.begin();
    let (current, second) = state.begin();
    assert!(!state.finish_info(old, None));
    assert_eq!(state.finish_fallback(first, None), None);
    assert_eq!(state.finish_fallback(second, None), Some(RETRY));
    let retry = state.begin_fallback();
    assert_eq!(state.finish_fallback(second, Some(policy())), None);
    assert!(matches!(state.fallback, FallbackLoad::Loading));
    assert!(state.finish_info(current, info_from(200, INFO)));
    assert_eq!(state.finish_fallback(retry, Some(policy())), Some(HEADING));
}

fn retry_runtime() -> rune::Runtime<AppState> {
    let mut state = AppState::from_url("/settings");
    state.settings_index.fallback = FallbackLoad::Error;
    let size = (1280.0, 1100.0);
    let mut rt = rune::AppSpec::without_init("OpenChat", size, crate::app::view)
        .with_state(state)
        .headless_runtime(size, Env::new(false, 1.0));
    rt.frame(0.0);
    rt
}

fn focused_key(rt: &rune::Runtime<AppState>) -> Option<String> {
    rt.elements()
        .into_iter()
        .find(|element| element.focused)
        .map(|element| element.key.unwrap_or_default())
}

#[test]
fn retry_settle_focuses_target_only_while_displaced() {
    // Parked on the status region at completion -> settle to the heading.
    // (Focus moves commit on frame boundaries; settle runs in a later
    // completion update, so the phases are separate updates here.)
    let mut rt = retry_runtime();
    rt.update(|_, tx| tx.focus("fallback-status", false));
    rt.frame(1.0 / 60.0);
    rt.update(|_, tx| settle_retry_focus(tx, HEADING));
    rt.frame(1.0 / 60.0);
    assert_eq!(focused_key(&rt).as_deref(), Some(HEADING));

    // User moved focus into the nav search meanwhile -> never steal it.
    let mut rt = retry_runtime();
    rt.update(|_, tx| tx.focus("fallback-status", false));
    rt.frame(1.0 / 60.0);
    rt.update(|_, tx| tx.focus("settings-search", true));
    rt.frame(1.0 / 60.0);
    let before = focused_key(&rt);
    assert_ne!(before.as_deref(), Some(HEADING));
    rt.update(|_, tx| settle_retry_focus(tx, HEADING));
    rt.frame(1.0 / 60.0);
    assert_eq!(focused_key(&rt), before);

    // Error outcome settles to the retry button while parked.
    let mut rt = retry_runtime();
    rt.update(|_, tx| tx.focus("fallback-status", false));
    rt.frame(1.0 / 60.0);
    rt.update(|_, tx| settle_retry_focus(tx, RETRY));
    rt.frame(1.0 / 60.0);
    assert_eq!(focused_key(&rt).as_deref(), Some(RETRY));
}
