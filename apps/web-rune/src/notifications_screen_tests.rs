use super::*;
use rune::{Env, rune_json::Value};

#[test]
fn load_precedence_and_controls() {
    use PushMode::*;
    for (supported, permission, key, enabled, mode, disabled) in [
        (false, "denied", "key", None, Unsupported, true),
        (true, "granted", "", None, Unsupported, true),
        (true, "denied", "key", None, Error, false),
        (true, "denied", "key", Some(true), Denied, true),
        (true, "default", "key", Some(false), Off, false),
        (true, "granted", "key", Some(true), On, false),
    ] {
        let mut n = NotificationsState::default();
        assert!(n.busy() && n.controls_disabled());
        let prefs = enabled.map(|enabled| PushPreferences {
            enabled,
            ..Default::default()
        });
        assert!(n.apply_load(0, supported, permission, key.into(), prefs));
        assert_eq!(n.mode, mode);
        assert_eq!(n.controls_disabled(), disabled);
        assert!(!n.busy());
        assert_eq!(n.on(), mode == On);
        assert_eq!(n.error_kind, (mode == Error).then_some(PushErrorKind::Load));
        assert_eq!(
            n.unsupported_reason == UnsupportedReason::NotConfigured,
            supported && key.is_empty()
        );
        assert_eq!(n.retry_action(), None);
    }
}

#[test]
fn strict_preference_and_key_parsing() {
    let body = r#"{"enabled":true,"turns":false,"permissions":true,"automations":false}"#;
    assert_eq!(
        preferences_from(200, body),
        Some(PushPreferences {
            enabled: true,
            turns: false,
            permissions: true,
            automations: false
        })
    );
    assert_eq!(preferences_from(403, body), None);
    assert_eq!(preferences_from(200, &body.replace("turns", "other")), None);
    assert_eq!(preferences_from(200, &body.replace("true", "1")), None);
    assert_eq!(preferences_from(200, "invalid"), None);
    assert_eq!(vapid_key_from(r#"{"publicKey":"key"}"#), "key");
    assert_eq!(vapid_key_from(r#"{"publicKey":42}"#), "");
    assert_eq!(vapid_key_from("invalid"), "");
}

#[test]
fn toggle_gating_failure_and_retry() {
    use FailedAction::*;
    use PushMode::*;
    for mode in [Loading, On, Off, Denied, Error, Unsupported] {
        for action in [Master, Turns, Automations, Permissions] {
            let mut n = NotificationsState {
                mode,
                ..Default::default()
            };
            let attempt = n.begin(action);
            assert_eq!(
                attempt.is_some(),
                mode == On || (mode == Off && action == Master)
            );
            if let Some((_, previous)) = attempt {
                assert!(n.busy());
                assert!(n.begin(action).is_none());
                n.apply_failure(previous, action);
                assert_eq!(n.mode, mode);
                assert_eq!(n.error_kind, Some(PushErrorKind::Update));
                assert_eq!(n.retry_action(), Some(action));
                assert!(n.begin(action).is_some());
                assert_eq!(n.retry_action(), None);
                assert_eq!(n.error_kind, None);
            }
        }
    }
}

#[test]
fn reset_invalidates_pending_load_and_clears_failed_action() {
    let mut n = NotificationsState::default();
    n.reset();
    let stale = n.generation;
    n.public_key = "key".into();
    n.preferences.turns = false;
    n.apply_failure(PushMode::On, FailedAction::Turns);
    n.reset();
    assert!(!n.apply_load(
        stale,
        true,
        "granted",
        "old".into(),
        Some(Default::default())
    ));
    assert!(n.busy());
    assert_eq!(n.preferences, PushPreferences::default());
    assert_eq!(n.public_key, "");
    assert_eq!(n.failed_action, None);
    assert_eq!(n.error_kind, None);
}

fn by_key<'a>(node: &'a Value, key: &str) -> Option<&'a Value> {
    if node.get("key").and_then(Value::as_str) == Some(key) {
        return Some(node);
    }
    node.get("children")?
        .as_array()?
        .iter()
        .find_map(|child| by_key(child, key))
}

fn render(mode: PushMode, error_kind: Option<PushErrorKind>) -> Value {
    let mut state = AppState::from_url("/settings/notifications");
    state.notifications = NotificationsState {
        mode,
        error_kind,
        ..Default::default()
    };
    state.notifications.preferences.turns = false;
    let size = (1280., 1100.);
    let mut runtime = rune::AppSpec::without_init("OpenChat", size, crate::app::view)
        .with_state(state)
        .headless_runtime(size, Env::new(false, 1.));
    runtime.frame(0.);
    runtime.accessibility_json()
}

fn has_state(tree: &Value, key: &str, flag: &str) -> bool {
    let node = by_key(tree, key).unwrap_or_else(|| panic!("missing {key}"));
    node.get("states")
        .and_then(Value::as_array)
        .is_some_and(|states| states.iter().any(|s| s.as_str() == Some(flag)))
}

#[test]
fn switches_and_hint_follow_mode() {
    use PushMode::*;
    for mode in [Loading, Denied, On, Off] {
        let tree = render(mode, None);
        assert_eq!(
            has_state(&tree, "notifications-master", "disabled"),
            matches!(mode, Loading | Denied)
        );
        for category in ["turns", "automations", "permissions"] {
            assert_eq!(
                has_state(
                    &tree,
                    &format!("notifications-category-{category}"),
                    "disabled"
                ),
                mode != On
            );
        }
        assert!(!has_state(&tree, "notifications-category-turns", "checked"));
        assert_eq!(
            by_key(&tree, "notifications-denied").is_some(),
            mode == Denied
        );
        assert!(by_key(&tree, "notifications-background-hint").is_some());
    }
    let tree = render(Unsupported, None);
    assert!(by_key(&tree, "notifications-unsupported").is_some());
    assert!(by_key(&tree, "notifications-master").is_none());
    assert!(by_key(&tree, "notifications-category-turns").is_none());
    assert!(by_key(&tree, "notifications-background-hint").is_none());
}

#[test]
fn failures_show_localized_copy_and_retry() {
    for (mode, kind, key) in [
        (
            PushMode::Error,
            PushErrorKind::Load,
            "notifications.loadFailed",
        ),
        (PushMode::On, PushErrorKind::Update, "notifications.error"),
    ] {
        let tree = render(mode, Some(kind));
        let message = by_key(&tree, "notifications-error-message").unwrap();
        assert_eq!(message.get("name").and_then(Value::as_str), Some(copy(key)));
        assert!(by_key(&tree, "notifications-retry").is_some());
    }
}
