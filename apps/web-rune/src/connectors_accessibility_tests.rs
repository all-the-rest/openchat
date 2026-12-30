use super::*;
use rune::{Key, KeyEvent, Mods};

fn assert_announcement(rt: &Runtime<ConnectorsState>, key: &str, role: &str, expected_text: &str) {
    let tree = rt.accessibility_json();
    let node = by_key(&tree, key).unwrap_or_else(|| panic!("missing announcement {key}"));
    assert_eq!(
        node.get("role").and_then(Value::as_str),
        Some(role),
        "role for {key}",
    );
    assert_eq!(
        node.get("name").and_then(Value::as_str),
        Some(expected_text),
        "announced text for {key}",
    );
}

#[test]
fn loading_and_error_copy_are_announced_with_the_visible_text() {
    let _locale = crate::i18n::locale_lock();
    let loading_state = ConnectorsState::from_props(ConnectorsProps {
        status: "loading".into(),
        available: true,
        ..ConnectorsProps::default()
    });
    let mut loading_rt = rune::AppSpec::without_init("OpenChat", NARROW_CANVAS, view)
        .with_state(loading_state)
        .headless_runtime(NARROW_CANVAS, Env::new(true, 1.0));
    loading_rt.frame(0.0);
    assert_announcement(
        &loading_rt,
        "connectors-loading-copy",
        "status",
        i18n::text(i18n::key("apps.loading")),
    );

    let mut error_rt = rune::AppSpec::without_init("OpenChat", NARROW_CANVAS, view)
        .with_state(error_state())
        .headless_runtime(NARROW_CANVAS, Env::new(true, 1.0));
    error_rt.frame(0.0);
    assert_announcement(
        &error_rt,
        "connectors-error-copy",
        "alert",
        i18n::text(i18n::key("apps.loadFailed")),
    );
}

#[test]
fn empty_state_remains_visible_without_a_phantom_server_list() {
    let _locale = crate::i18n::locale_lock();
    let props = ConnectorsProps {
        status: "ready".into(),
        available: true,
        ..ConnectorsProps::default()
    };
    let mut rt = rune::AppSpec::without_init("OpenChat", NARROW_CANVAS, view)
        .with_state(ConnectorsState::from_props(props))
        .headless_runtime(NARROW_CANVAS, Env::new(true, 1.0));
    rt.frame(0.0);
    let tree = rt.accessibility_json();
    let empty = by_key(&tree, "connectors-empty-copy").expect("empty-state copy");
    assert_eq!(
        empty.get("name").and_then(Value::as_str),
        Some(i18n::text(i18n::key("apps.noServers"))),
    );
    assert!(by_key(&tree, "connectors-list").is_none());
    assert!(by_key(&tree, "connectors-open-apps").is_some());
}

#[test]
fn focused_retry_activates_with_return_and_space() {
    for (key, label) in [(Key::Enter, "Return"), (Key::Text(" ".into()), "Space")] {
        let mut rt = rune::AppSpec::without_init("OpenChat", NARROW_CANVAS, view)
            .with_state(error_state())
            .headless_runtime(NARROW_CANVAS, Env::new(true, 1.0));
        rt.frame(0.0);
        rt.update(|_, tx| tx.focus("connectors-retry", true));
        rt.frame(DT);

        assert!(
            rt.elements().iter().any(|element| {
                element.key.as_deref() == Some("connectors-retry") && element.focused
            }),
            "Retry should be focused before {label} activation",
        );
        rt.key(KeyEvent {
            key,
            mods: Mods::default(),
        });
        rt.frame(DT);
        assert_eq!(rt.state.retries, 1, "{label} activates focused Retry");
    }
}

#[test]
fn google_retry_stays_present_and_focused_across_host_status_updates() {
    let _locale = crate::i18n::locale_lock();
    let mut props = ready();
    props.servers.push(Server {
        name: "openchat-gmail".into(),
        title: "Gmail".into(),
        status: "connected".into(),
    });
    props.google_state = Some(GoogleState::Connected);
    let mut rt = rune::AppSpec::without_init("OpenChat", NARROW_CANVAS, view)
        .with_state(ConnectorsState::from_props(props))
        .headless_runtime(NARROW_CANVAS, Env::new(true, 1.0));
    rt.frame(0.0);
    assert!(by_key(&rt.accessibility_json(), "connectors-google-retry").is_none());

    rt.update(|state, tx| {
        state.props.google_state = Some(GoogleState::NotConfigured);
        tx.invalidate_memos_by_prefix("");
        tx.request_urgent_frame();
    });
    rt.frame(DT);
    assert!(by_key(&rt.accessibility_json(), "connectors-google-retry").is_none());
    rt.update(|state, tx| {
        state.props.google_state = Some(GoogleState::Connected);
        state.props.google_status = "error".into();
        state.props.google_retry_available = true;
        tx.invalidate_memos_by_prefix("");
        tx.request_urgent_frame();
    });
    rt.frame(DT);
    assert!(by_key(&rt.accessibility_json(), "connectors-google-retry").is_some());
    rt.update(|_, tx| tx.focus("connectors-google-retry", true));
    rt.frame(DT);
    for (status, refresh) in [
        ("loading", false),
        ("ready", true),
        ("loading", true),
        ("error", false),
    ] {
        rt.update(|state, tx| {
            state.props.google_status = status.into();
            state.props.google_refresh_available = refresh;
            tx.invalidate_memos_by_prefix("");
            tx.request_urgent_frame();
        });
        rt.frame(DT);
        let label = if refresh {
            "settings.connectorsGoogleRefresh"
        } else {
            "settings.connectorsGoogleRetry"
        };
        assert_announcement(
            &rt,
            "connectors-google-retry",
            "button",
            i18n::text(i18n::key(label)),
        );
        assert!(
            rt.elements().iter().any(|element| {
                element.key.as_deref() == Some("connectors-google-retry") && element.focused
            }),
            "Google Retry retains focus while status is {status}",
        );
    }
}

#[test]
fn google_status_error_offers_a_google_only_host_retry() {
    let _locale = crate::i18n::locale_lock();
    let mut props = ready();
    props.google_status = "error".into();
    props.google_retry_available = true;
    props.servers.push(Server {
        name: "openchat-gmail".into(),
        title: "Gmail".into(),
        status: "connected".into(),
    });
    let mut rt = rune::AppSpec::without_init("OpenChat", NARROW_CANVAS, view)
        .with_state(ConnectorsState::from_props(props))
        .headless_runtime(NARROW_CANVAS, Env::new(true, 1.0));
    rt.frame(0.0);
    let tree = rt.accessibility_json();
    let message = by_key(&tree, "connectors-google-error-copy").expect("Google status error");
    assert_eq!(
        message.get("name").and_then(Value::as_str),
        Some(i18n::text(i18n::key(
            "settings.connectorsGoogleStatusFailed"
        ))),
    );
    let retry = by_key(&tree, "connectors-google-retry").expect("Google-only Retry");
    assert_eq!(retry.get("role").and_then(Value::as_str), Some("button"));
    let (retry_rect, _) = rt
        .presented("connectors-google-retry")
        .expect("Google Retry geometry");
    assert!(
        retry_rect[3] >= 44.0,
        "Google Retry is too short: {retry_rect:?}",
    );

    rt.click("connectors-google-retry");
    rt.frame(DT);
    assert_eq!(rt.state.google_retries, 1);
    assert_eq!(rt.state.retries, 0);
}

#[test]
fn terminal_google_status_overrides_stale_retry_flags() {
    let _locale = crate::i18n::locale_lock();
    for (status, key) in [
        ("forbidden", "settings.connectorsGoogleStatusForbidden"),
        ("unsupported", "settings.connectorsGoogleStatusUnsupported"),
    ] {
        let mut props = parse_props(&format!(
            r#"{{"status":"ready","available":true,
            "servers":[{{"name":"openchat-gmail","status":"connected"}}],
            "googleStatus":"{status}","googleRetryAvailable":true,"googleRefreshAvailable":true}}"#
        ))
        .unwrap();
        assert_eq!(props.google_status, status);
        assert!(props.google_refresh_available);
        props.google_state = Some(GoogleState::Connected);
        let mut rt = rune::AppSpec::without_init("OpenChat", NARROW_CANVAS, view)
            .with_state(ConnectorsState::from_props(props))
            .headless_runtime(NARROW_CANVAS, Env::new(true, 1.0));
        rt.frame(0.0);
        let tree = rt.accessibility_json();
        let message = by_key(&tree, "connectors-google-error-copy").unwrap();
        assert_eq!(
            message.get("name").and_then(Value::as_str),
            Some(i18n::text(i18n::key(key)))
        );
        assert_ne!(
            message.get("role").and_then(Value::as_str),
            Some("status"),
            "host live region is the single announcer"
        );
        assert!(by_key(&tree, "connectors-google-retry").is_none());
        assert!(
            by_key(&tree, "connector-0")
                .unwrap()
                .to_string()
                .contains("Connected")
        );
    }
}

#[test]
fn action_focus_ink_contrasts_with_adjacent_surfaces() {
    for dark in [false, true] {
        let t = Tokens::resolve(dark);
        let hover = crate::theme::opaque_over(t.bg_hover(), t.bg_surface());
        let pressed = crate::theme::opaque_over(t.bg_selected(), t.bg_surface());
        for background in [t.bg_app(), t.bg_surface(), hover, pressed] {
            assert!(
                t.contrast(t.text_primary(), background) >= 3.0,
                "dark={dark}: {background:?}"
            );
        }
    }
}
