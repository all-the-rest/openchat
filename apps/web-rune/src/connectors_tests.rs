use super::*;
use rune::{Env, Runtime};
use tear_pbt::prelude::*;

// SettingsLayout and nested page padding leave 326pt at a 390px outer viewport.
const NARROW_CANVAS: (f32, f32) = (326.0, 760.0);
// SettingsLayout's desktop navigation and page padding leave 588pt at 1280px outer.
const DESKTOP_CANVAS: (f32, f32) = (588.0, 800.0);
const DT: f64 = 1.0 / 60.0;

fn ready() -> ConnectorsProps {
    ConnectorsProps {
        status: "ready".into(),
        available: true,
        servers: vec![
            Server {
                name: "github".into(),
                title: "GitHub".into(),
                status: "connected".into(),
            },
            Server {
                name: "files".into(),
                title: "Files".into(),
                status: "needs_auth".into(),
            },
        ],
        google_state: None,
        google_status: "ready".into(),
        google_retry_available: false,
        google_refresh_available: false,
    }
}

fn ready_state() -> ConnectorsState {
    ConnectorsState::from_props(ready())
}

fn error_state() -> ConnectorsState {
    ConnectorsState::from_props(ConnectorsProps {
        status: "error".into(),
        ..ConnectorsProps::default()
    })
}

fn app() -> rune::App<ConnectorsState> {
    rune::App::new(rune::AppSpec::new(
        "OpenChat",
        NARROW_CANVAS,
        ready_state,
        view,
    ))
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

#[test]
fn props_parse_with_defaults() {
    let parsed = parse_props(
        r#"{"status":"ready","available":true,"servers":[{"name":"github","status":"connected"}]}"#,
    )
    .unwrap();
    assert_eq!(parsed.status, "ready");
    assert!(parsed.available);
    assert_eq!(parsed.servers.len(), 1);
    assert_eq!(parsed.servers[0].name, "github");
    // No title: the name is the display label.
    assert_eq!(parsed.servers[0].title, "github");
    // An empty title from the host is the same as a missing one.
    let empty =
        parse_props(r#"{"servers":[{"name":"files","title":"","status":"connected"}]}"#).unwrap();
    assert_eq!(empty.servers[0].title, "files");
    assert_eq!(parse_props("{}").unwrap().status, "loading");
    assert_eq!(parse_props("{}").unwrap().google_status, "loading");
    assert!(!parse_props("{}").unwrap().google_retry_available);
    assert!(
        parse_props(r#"{"googleRetryAvailable":true}"#)
            .unwrap()
            .google_retry_available
    );
    assert!(
        !parse_props(r#"{"googleRetryAvailable":"true"}"#)
            .unwrap()
            .google_retry_available
    );
    assert_eq!(
        parse_props(r#"{"googleStatus":"error"}"#)
            .unwrap()
            .google_status,
        "error",
    );
    assert!(parse_props("[]").is_err());
}

#[test]
fn props_parse_only_supported_google_states() {
    for value in ["disconnected", "connected", "needs_auth", "not_configured"] {
        let props = parse_props(&format!(r#"{{"googleState":"{value}"}}"#)).unwrap();
        assert_eq!(props.google_state, GoogleState::parse(value));
    }
    for json in [
        r#"{"googleState":null}"#,
        r#"{"googleState":"unsupported"}"#,
        r#"{}"#,
    ] {
        assert_eq!(parse_props(json).unwrap().google_state, None);
    }
}

#[tear_pbt::test]
fn google_state_parser_round_trips_only_canonical_values() {
    const CASES: [(&str, Option<GoogleState>); 12] = [
        ("disconnected", Some(GoogleState::Disconnected)),
        ("connected", Some(GoogleState::Connected)),
        ("needs_auth", Some(GoogleState::NeedsAuth)),
        ("not_configured", Some(GoogleState::NotConfigured)),
        ("Disconnected", None),
        ("CONNECTED", None),
        ("connected ", None),
        (" connected", None),
        ("needs-auth", None),
        ("needs auth", None),
        ("not-configured", None),
        ("not_configured ", None),
    ];

    property(gens::u8_range(0..=11), |_cx, choice| {
        let (wire, expected) = CASES[usize::from(choice)];
        prop_assert_eq!(GoogleState::parse(wire), expected);
        if let Some(state) = expected {
            let canonical = match state {
                GoogleState::Disconnected => "disconnected",
                GoogleState::Connected => "connected",
                GoogleState::NeedsAuth => "needs_auth",
                GoogleState::NotConfigured => "not_configured",
            };
            prop_assert_eq!(wire, canonical);
            prop_assert_eq!(GoogleState::parse(canonical), Some(state));
        }
    })
    .example(0)
    .example(1)
    .example(2)
    .example(3)
    .example(4)
    .example(5)
    .example(6)
    .example(7)
    .example(8)
    .example(9)
    .example(10)
    .example(11)
    .id("google_state_parser_round_trips_only_canonical_values")
    .check();
}

#[test]
fn both_google_sidecar_name_generations_follow_each_known_state() {
    let _locale = crate::i18n::locale_lock();
    let names = [
        "gmail-mcp",
        "calendar-mcp",
        "openchat-gmail",
        "openchat-calendar",
    ];
    let states = [
        (
            GoogleState::Disconnected,
            Some("apps.google.sidecarSignInNote"),
        ),
        (
            GoogleState::NeedsAuth,
            Some("apps.google.sidecarSignInNote"),
        ),
        (
            GoogleState::NotConfigured,
            Some("apps.google.sidecarNotConfiguredNote"),
        ),
        (GoogleState::Connected, None),
    ];

    for name in names {
        let server = Server {
            name: name.into(),
            title: name.into(),
            status: "failed".into(),
        };
        for (state, expected_note) in states {
            let expected_status = if state == GoogleState::Connected {
                "failed"
            } else {
                "needs_auth"
            };
            assert_eq!(
                google_sidecar_status(&server, Some(state)),
                expected_status,
                "{name} with {state:?}",
            );
            assert_eq!(
                google_sidecar_note(&server, Some(state)).map(i18n::text),
                expected_note.map(|key| i18n::text(i18n::key(key))),
                "{name} with {state:?}",
            );
        }
    }
}

#[test]
fn unknown_google_status_is_neutral_and_unknown_server_names_keep_host_status() {
    let google_names = [
        "gmail-mcp",
        "calendar-mcp",
        "openchat-gmail",
        "openchat-calendar",
    ];
    for name in google_names {
        let server = Server {
            name: name.into(),
            title: name.into(),
            status: "connected".into(),
        };
        assert_eq!(google_sidecar_status(&server, None), "unknown");
        assert_eq!(google_sidecar_note(&server, None), None);
    }

    let unknown = Server {
        name: "google-mail-bridge".into(),
        title: "Unknown".into(),
        status: "connected".into(),
    };
    assert_eq!(
        google_sidecar_status(&unknown, Some(GoogleState::NotConfigured)),
        "connected",
    );
    assert_eq!(
        google_sidecar_note(&unknown, Some(GoogleState::NotConfigured)),
        None,
    );
}

#[test]
fn rendered_google_notes_match_state_and_connected_keeps_transport_status() {
    let _locale = crate::i18n::locale_lock();
    let cases = [
        (
            GoogleState::Disconnected,
            Some("apps.google.sidecarSignInNote"),
            "Needs auth",
        ),
        (
            GoogleState::NeedsAuth,
            Some("apps.google.sidecarSignInNote"),
            "Needs auth",
        ),
        (
            GoogleState::NotConfigured,
            Some("apps.google.sidecarNotConfiguredNote"),
            "Needs auth",
        ),
        (GoogleState::Connected, None, "Failed"),
    ];

    for (state, note_key, expected_status) in cases {
        let props = ConnectorsProps {
            status: "ready".into(),
            available: true,
            servers: vec![Server {
                name: "openchat-gmail".into(),
                title: "Gmail".into(),
                status: "failed".into(),
            }],
            google_state: Some(state),
            google_status: "ready".into(),
            google_retry_available: false,
            google_refresh_available: false,
        };
        let mut rt = rune::AppSpec::without_init("OpenChat", NARROW_CANVAS, view)
            .with_state(ConnectorsState::from_props(props))
            .headless_runtime(NARROW_CANVAS, Env::new(true, 1.0));
        rt.frame(0.0);
        let tree = rt.accessibility_json();
        let row = by_key(&tree, "connector-0").expect("Google sidecar row");
        assert!(row.to_string().contains(expected_status));
        match note_key {
            Some(key) => {
                let elements = rt.elements();
                let note = elements
                    .iter()
                    .find(|element| element.key.as_deref() == Some("connector-google-note"))
                    .expect("Google note element");
                assert_eq!(
                    note.text.as_deref(),
                    Some(i18n::text(i18n::key(key))),
                    "localized note for {state:?}",
                );
            }
            None => assert!(
                rt.elements()
                    .iter()
                    .all(|element| element.key.as_deref() != Some("connector-google-note"))
            ),
        }
    }
}

fn assert_rendered_copy_aa(
    rt: &Runtime<ConnectorsState>,
    copy_key: &str,
    background_key: &str,
    tokens: &Tokens,
    dark: bool,
) {
    let elements = rt.elements();
    let copy = elements
        .iter()
        .find(|element| element.key.as_deref() == Some(copy_key))
        .unwrap_or_else(|| panic!("missing rendered copy {copy_key}"));
    let background = elements
        .iter()
        .find(|element| element.key.as_deref() == Some(background_key))
        .unwrap_or_else(|| panic!("missing rendered background {background_key}"));
    let ink = copy
        .text_color
        .unwrap_or_else(|| panic!("{copy_key} has no rendered text color"));
    let contrast = tokens.contrast(ink, background.fill);

    assert!(
        contrast >= 4.5,
        "{copy_key} contrast on {background_key} is {contrast:.2}:1 in dark={dark}",
    );
}

#[test]
fn rendered_body_copy_reaches_aa_on_its_background_in_both_themes() {
    for dark in [false, true] {
        let tokens = Tokens::resolve(dark);

        let note_state = ConnectorsState::from_props(ConnectorsProps {
            status: "ready".into(),
            available: true,
            servers: vec![Server {
                name: "openchat-gmail".into(),
                title: "Gmail".into(),
                status: "needs_auth".into(),
            }],
            google_state: Some(GoogleState::NotConfigured),
            google_status: "ready".into(),
            google_retry_available: false,
            google_refresh_available: false,
        });
        let mut rt = rune::AppSpec::without_init("OpenChat", NARROW_CANVAS, view)
            .with_state(note_state)
            .headless_runtime(NARROW_CANVAS, Env::new(dark, 1.0));
        rt.frame(0.0);
        assert_rendered_copy_aa(
            &rt,
            "connectors-description",
            "connectors-root",
            tokens,
            dark,
        );
        assert_rendered_copy_aa(&rt, "connector-google-note", "connector-0", tokens, dark);

        let cases = [
            (
                "connectors-loading-copy",
                ConnectorsProps {
                    status: "loading".into(),
                    available: true,
                    ..ConnectorsProps::default()
                },
            ),
            (
                "connectors-unavailable-copy",
                ConnectorsProps {
                    status: "ready".into(),
                    available: false,
                    ..ConnectorsProps::default()
                },
            ),
            (
                "connectors-empty-copy",
                ConnectorsProps {
                    status: "ready".into(),
                    available: true,
                    ..ConnectorsProps::default()
                },
            ),
        ];
        for (copy_key, props) in cases {
            let mut rt = rune::AppSpec::without_init("OpenChat", NARROW_CANVAS, view)
                .with_state(ConnectorsState::from_props(props))
                .headless_runtime(NARROW_CANVAS, Env::new(dark, 1.0));
            rt.frame(0.0);
            assert_rendered_copy_aa(&rt, copy_key, "connectors-root", tokens, dark);
        }
    }
}

fn assert_wrapped_text_fits_canvas(
    rt: &Runtime<ConnectorsState>,
    key: &str,
    canvas: (f32, f32),
    label: &str,
    expect_wrap: bool,
) {
    let elements = rt.elements();
    let element = elements
        .iter()
        .find(|element| element.key.as_deref() == Some(key))
        .unwrap_or_else(|| panic!("missing text element {key}"));
    let (rect, opacity) = rt
        .presented(key)
        .unwrap_or_else(|| panic!("missing presented text element {key}"));
    let [x, _, width, _] = rect;
    let [text_width, text_height] = element
        .text_size
        .unwrap_or_else(|| panic!("missing text geometry {key}"));
    let line_height = element.text_style.as_ref().expect("text style").line_height;

    assert!(element.wrap, "{key} should wrap");
    assert!(opacity > 0.0, "{key} should be visible");
    assert!(
        x >= -0.5 && x + width <= canvas.0 + 0.5,
        "{key} exceeds {label} canvas ({}pt wide): {rect:?}",
        canvas.0,
    );
    assert!(
        text_width <= width + 0.5,
        "{key} text width {text_width} exceeds its {width}-pt rect",
    );
    assert!(text_height >= line_height, "{key} has no visible text line");
    if expect_wrap {
        assert!(
            text_height > line_height,
            "{key} should wrap on the {label} canvas",
        );
    }
}

#[test]
fn outer_390_canvas_326_and_outer_1280_canvas_588_copy_fit() {
    for (label, canvas) in [
        ("390px outer / 326pt canvas", NARROW_CANVAS),
        ("1280px outer / 588pt canvas", DESKTOP_CANVAS),
    ] {
        let mut props = demo_props();
        props.google_state = Some(GoogleState::NotConfigured);
        props.servers.truncate(1);
        props.servers[0].title =
            "Synthetic Gmail with a deliberately long title that must wrap without clipping".into();
        let mut rt = rune::AppSpec::without_init("OpenChat", canvas, view)
            .with_state(ConnectorsState::from_props(props))
            .headless_runtime(canvas, Env::new(true, 1.0));
        rt.frame(0.0);

        for key in [
            "connectors-description",
            "connector-google-note",
            "connector-title-0",
        ] {
            assert_wrapped_text_fits_canvas(&rt, key, canvas, label, canvas == NARROW_CANVAS);
        }
    }
}

#[cfg(not(target_arch = "wasm32"))]
#[test]
fn native_review_scenes_are_registered_with_synthetic_sidecars() {
    let _locale = crate::i18n::locale_lock();
    let expected = [
        ("unknown", None),
        ("connected", Some(GoogleState::Connected)),
        ("disconnected", Some(GoogleState::Disconnected)),
        ("needs-auth", Some(GoogleState::NeedsAuth)),
        ("not-configured", Some(GoogleState::NotConfigured)),
        ("google-status-error", Some(GoogleState::Connected)),
        ("google-status-forbidden", None),
        ("google-status-unsupported", None),
    ];
    let spec = preview_spec();
    assert_eq!(spec.scenes.len(), expected.len());

    for ((name, apply), (expected_name, google_state)) in spec.scenes.iter().zip(expected) {
        assert_eq!(*name, expected_name);
        let mut state = demo_state();
        apply(&mut state);
        assert_eq!(state.props.google_state, google_state, "{name}");
        assert_eq!(
            state.props.google_status,
            name.strip_prefix("google-status-").unwrap_or("ready"),
            "{name}",
        );
        assert_eq!(
            state.props.google_retry_available,
            *name == "google-status-error",
            "{name}",
        );
        assert_eq!(state.props.servers[0].title, "Synthetic Gmail");
        assert_eq!(state.props.servers[1].title, "Synthetic Calendar");
        assert_eq!(
            google_sidecar_note(&state.props.servers[0], state.props.google_state).map(i18n::text),
            google_state.and_then(GoogleState::note_key).map(i18n::text),
            "{name}",
        );
    }
}

#[test]
fn ready_lists_servers_with_their_status() {
    let _locale = crate::i18n::locale_lock();
    let mut rt: Runtime<ConnectorsState> =
        app().headless_runtime(NARROW_CANVAS, Env::new(true, 1.0));
    rt.frame(0.0);
    let tree = rt.accessibility_json();
    let (action_rect, _) = rt
        .presented("connectors-open-apps")
        .expect("Open Apps action geometry");
    assert!(
        action_rect[3] >= 44.0,
        "Open Apps action is too short at 390px outer / 326pt canvas: {action_rect:?}",
    );
    let list = by_key(&tree, "connectors-list").expect("server list");
    assert_eq!(list.get("role").and_then(Value::as_str), Some("list"));
    let items = list
        .get("children")
        .and_then(Value::as_array)
        .expect("server list children");
    assert_eq!(items.len(), 2, "one listitem per server row");
    assert!(
        items
            .iter()
            .all(|item| item.get("role").and_then(Value::as_str) == Some("list-item")),
        "every server row has listitem semantics: {items:#?}",
    );
    assert!(
        by_key(list, "connectors-open-apps").is_none(),
        "Open Apps stays outside the server list",
    );
    let github = by_key(&tree, "connector-0").expect("first server row");
    assert!(github.to_string().contains("GitHub"));
    assert!(github.to_string().contains("Connected"));
    let files = by_key(&tree, "connector-1").expect("second server row");
    assert!(files.to_string().contains("Needs auth"));
}

#[test]
fn error_offers_retry_and_retry_is_reported() {
    let mut rt: Runtime<ConnectorsState> = rune::App::new(rune::AppSpec::new(
        "OpenChat",
        NARROW_CANVAS,
        error_state,
        view,
    ))
    .headless_runtime(NARROW_CANVAS, Env::new(true, 1.0));
    rt.frame(0.0);
    let tree = rt.accessibility_json();
    assert!(by_key(&tree, "connectors-retry").is_some());
    let (action_rect, _) = rt
        .presented("connectors-retry")
        .expect("Retry action geometry");
    assert!(
        action_rect[3] >= 44.0,
        "Retry action is too short at 390px outer / 326pt canvas: {action_rect:?}",
    );
    rt.click("connectors-retry");
    rt.frame(DT);
    assert_eq!(rt.state.retries, 1);
}

#[path = "connectors_accessibility_tests.rs"]
mod accessibility;
