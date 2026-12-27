use super::*;
use rune::{Env, Runtime};

// The shipped seats: the header row alone, and the header plus the
// `max-h-96` panel (apps/web/src/render/ReasoningBlock.tsx).
const COLLAPSED: (f32, f32) = (390.0, 32.0);
const EXPANDED: (f32, f32) = (390.0, 416.0);
const PANEL_ID: &str = "reasoning-panel-1";
const DT: f64 = 1.0 / 60.0;

fn props_json(streaming: bool, expanded: bool) -> String {
    format!(
        r#"{{
            "title": "Reasoning",
            "streamingText": "Reasoning in progress",
            "text": "Checking the transcript before answering.",
            "streaming": {streaming},
            "expanded": {expanded},
            "panelId": "{PANEL_ID}"
        }}"#
    )
}

fn state(streaming: bool, expanded: bool) -> ReasoningBlockState {
    ReasoningBlockState::from_props(parse_props(&props_json(streaming, expanded)).unwrap())
}

fn streaming_state() -> ReasoningBlockState {
    state(true, true)
}

fn settled_state() -> ReasoningBlockState {
    state(false, false)
}

fn app(streaming: bool) -> rune::App<ReasoningBlockState> {
    rune::App::new(rune::AppSpec::new(
        "OpenChat",
        if streaming { EXPANDED } else { COLLAPSED },
        if streaming { streaming_state } else { settled_state },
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

fn web_items(rt: &Runtime<ReasoningBlockState>) -> Vec<Value> {
    rune_json::parse_owned(&rt.a11y_json())
        .expect("valid web a11y json")
        .as_array()
        .expect("web a11y items array")
        .to_vec()
}

fn web_panel<'a>(items: &'a [Value], id: &str) -> Option<&'a Value> {
    items
        .iter()
        .find(|item| item.get("i").and_then(Value::as_str) == Some(id))
}

fn name(node: &Value) -> &str {
    node.get("name").and_then(Value::as_str).unwrap_or_default()
}

fn states(node: &Value) -> Vec<&str> {
    node.get("states")
        .and_then(Value::as_array)
        .map(|states| states.iter().filter_map(Value::as_str).collect())
        .unwrap_or_default()
}

fn controls(node: &Value) -> Option<&str> {
    node.get("controls")
        .and_then(Value::as_array)
        .and_then(|ids| ids.first())
        .and_then(Value::as_str)
}

fn toggle(rt: &Runtime<ReasoningBlockState>) -> Value {
    by_key(&rt.accessibility_json(), "reasoning-toggle")
        .expect("the header button is in the tree")
        .clone()
}

#[test]
fn props_parse_a_strict_reasoning_block() {
    let parsed = parse_props(&props_json(true, true)).unwrap();
    assert_eq!(parsed.title, "Reasoning");
    assert_eq!(parsed.streaming_text, "Reasoning in progress");
    assert_eq!(parsed.text, "Checking the transcript before answering.");
    assert!(parsed.streaming);
    assert!(parsed.expanded);
    assert_eq!(parsed.panel_id, PANEL_ID);

    // An empty text is legal at the start of a stream.
    let empty = parse_props(
        r#"{"title":"Reasoning","streamingText":"Reasoning in progress","text":"","streaming":true,"expanded":true,"panelId":"reasoning-panel-1"}"#,
    )
    .unwrap();
    assert_eq!(empty.text, "");

    assert!(parse_props("[]").is_err(), "props must be an object");
    assert!(parse_props("{}").is_err(), "missing everything");
    assert!(
        parse_props(
            r#"{"streamingText":"Reasoning in progress","text":"x","streaming":false,"expanded":false,"panelId":"reasoning-panel-1"}"#
        )
        .is_err(),
        "missing title"
    );
    assert!(
        parse_props(
            r#"{"title":"","streamingText":"Reasoning in progress","text":"x","streaming":false,"expanded":false,"panelId":"reasoning-panel-1"}"#
        )
        .is_err(),
        "blank title"
    );
    assert!(
        parse_props(
            r#"{"title":"Reasoning","text":"x","streaming":false,"expanded":false,"panelId":"reasoning-panel-1"}"#
        )
        .is_err(),
        "missing streaming text"
    );
    assert!(
        parse_props(
            r#"{"title":"Reasoning","streamingText":"","text":"x","streaming":false,"expanded":false,"panelId":"reasoning-panel-1"}"#
        )
        .is_err(),
        "blank streaming text"
    );
    assert!(
        parse_props(
            r#"{"title":"Reasoning","streamingText":"…","streaming":false,"expanded":false,"panelId":"reasoning-panel-1"}"#
        )
        .is_err(),
        "missing text"
    );
    assert!(
        parse_props(
            r#"{"title":"Reasoning","streamingText":"…","text":7,"streaming":false,"expanded":false,"panelId":"reasoning-panel-1"}"#
        )
        .is_err(),
        "text must be a string"
    );
    assert!(
        parse_props(
            r#"{"title":"Reasoning","streamingText":"…","text":"x","expanded":false,"panelId":"reasoning-panel-1"}"#
        )
        .is_err(),
        "missing streaming"
    );
    assert!(
        parse_props(
            r#"{"title":"Reasoning","streamingText":"…","text":"x","streaming":"yes","expanded":false,"panelId":"reasoning-panel-1"}"#
        )
        .is_err(),
        "streaming must be a boolean"
    );
    assert!(
        parse_props(
            r#"{"title":"Reasoning","streamingText":"…","text":"x","streaming":false,"panelId":"reasoning-panel-1"}"#
        )
        .is_err(),
        "missing expanded"
    );
    assert!(
        parse_props(
            r#"{"title":"Reasoning","streamingText":"…","text":"x","streaming":false,"expanded":"yes","panelId":"reasoning-panel-1"}"#
        )
        .is_err(),
        "expanded must be a boolean"
    );
    assert!(
        parse_props(
            r#"{"title":"Reasoning","streamingText":"…","text":"x","streaming":false,"expanded":false}"#
        )
        .is_err(),
        "missing panelId"
    );
    assert!(
        parse_props(
            r#"{"title":"Reasoning","streamingText":"…","text":"x","streaming":false,"expanded":false,"panelId":""}"#
        )
        .is_err(),
        "blank panelId"
    );
    assert!(
        parse_props(
            r#"{"title":"Reasoning","streamingText":"…","text":"x","streaming":false,"expanded":false,"panelId":7}"#
        )
        .is_err(),
        "panelId must be a string"
    );
    assert!(
        parse_props(
            r#"{"title":"Reasoning","streamingText":"…","text":"x","streaming":false,"expanded":false,"panelId":"reasoning panel"}"#
        )
        .is_err(),
        "panelId must be an anchor id"
    );
}

#[test]
fn streaming_header_is_expanded_with_indicator_and_announces_once() {
    let mut rt: Runtime<ReasoningBlockState> =
        app(true).headless_runtime(EXPANDED, Env::new(true, 1.0));
    rt.frame(0.0);
    assert_eq!(
        rt.take_announcements(),
        vec![("Reasoning in progress".to_owned(), LiveRegion::Polite)],
        "an island mounting mid-stream announces once"
    );
    // Frames alone never re-announce.
    rt.frame(DT);
    assert!(rt.take_announcements().is_empty());
    let tree = rt.accessibility_json();

    let button = by_key(&tree, "reasoning-toggle").expect("header button");
    assert_eq!(button.get("role").and_then(Value::as_str), Some("button"));
    assert_eq!(name(button), "Reasoning");
    assert!(states(button).contains(&"expanded"), "host passed expanded");
    assert_eq!(
        controls(button),
        Some(PANEL_ID),
        "the header controls the prop-named panel"
    );

    let panel = by_key(&tree, PANEL_ID).expect("the labelled panel is in the tree");
    assert_eq!(panel.get("role").and_then(Value::as_str), Some("group"));
    assert_eq!(name(panel), "Reasoning");

    // The browser mirror also carries the labelled group with the prop id.
    let web = web_items(&rt);
    let web_panel = web_panel(&web, PANEL_ID).expect("the labelled panel mirrors to the DOM");
    assert_eq!(web_panel.get("k").and_then(Value::as_str), Some("group"));
    assert_eq!(web_panel.get("o").and_then(Value::as_str), Some("group"));
    assert_eq!(web_panel.get("t").and_then(Value::as_str), Some("Reasoning"));

    // The panel text is visible while expanded.
    assert_eq!(
        name(by_key(&tree, "reasoning-text").expect("panel text")),
        "Checking the transcript before answering."
    );
    // There is no always-mounted status node; the dots are decorative.
    assert!(by_key(&tree, "reasoning-streaming-text").is_none());
    assert!(by_key(&tree, "reasoning-streaming").is_none(), "the dots are decorative");
}

#[test]
fn settled_block_is_collapsed_and_silent() {
    let mut rt: Runtime<ReasoningBlockState> =
        app(false).headless_runtime(COLLAPSED, Env::new(true, 1.0));
    rt.frame(0.0);
    assert!(rt.take_announcements().is_empty());
    let tree = rt.accessibility_json();

    let button = by_key(&tree, "reasoning-toggle").expect("header button");
    assert!(states(button).contains(&"collapsed"));
    // The panel key stays in the tree, so aria-controls resolves while closed.
    assert_eq!(controls(button), Some(PANEL_ID));
    let panel = by_key(&tree, PANEL_ID).expect("the closed panel is in the tree");
    assert_eq!(panel.get("role").and_then(Value::as_str), Some("group"));
    assert_eq!(name(panel), "Reasoning");
    let web = web_items(&rt);
    let web_panel = web_panel(&web, PANEL_ID).expect("the closed panel mirrors to the DOM");
    assert_eq!(web_panel.get("k").and_then(Value::as_str), Some("group"));
    assert_eq!(web_panel.get("o").and_then(Value::as_str), Some("group"));
    assert!(by_key(&tree, "reasoning-text").is_none(), "the panel is hidden");
    assert!(by_key(&tree, "reasoning-streaming-text").is_none());
    assert!(by_key(&tree, "reasoning-streaming").is_none());
}

#[test]
fn pressing_the_header_reports_the_next_state() {
    // The seat follows the disclosure in the host; the test resizes it like
    // the host does, so the panel has room once expanded.
    let mut rt: Runtime<ReasoningBlockState> =
        rune::App::new(rune::AppSpec::new("OpenChat", COLLAPSED, settled_state, view))
            .headless_runtime(COLLAPSED, Env::new(true, 1.0));
    rt.frame(0.0);
    assert!(states(&toggle(&rt)).contains(&"collapsed"));

    rt.click("reasoning-toggle");
    rt.frame(DT);
    assert!(rt.state.props.expanded, "the island toggled optimistically");
    assert_eq!(
        rt.state.last,
        Some(
            rune_json::parse_owned(r#"{"action":"set-expanded","payload":{"expanded":true}}"#,)
                .unwrap()
        ),
        "the host hears the next state"
    );
    assert!(states(&toggle(&rt)).contains(&"expanded"));
    assert_eq!(
        name(by_key(&rt.accessibility_json(), "reasoning-text").expect("panel text")),
        "Checking the transcript before answering."
    );

    rt.click("reasoning-toggle");
    rt.frame(DT);
    assert!(!rt.state.props.expanded);
    assert_eq!(
        rt.state.last,
        Some(
            rune_json::parse_owned(r#"{"action":"set-expanded","payload":{"expanded":false}}"#,)
                .unwrap()
        )
    );
    assert!(states(&toggle(&rt)).contains(&"collapsed"));
    assert!(by_key(&rt.accessibility_json(), "reasoning-text").is_none());
}

#[test]
fn host_props_replace_the_state_and_toggle_reports_the_next_value() {
    let mut block = state(false, false);
    assert!(!block.props.expanded);

    // The host owns the disclosure state: apply adopts `expanded` verbatim
    // and never forces it from a streaming change.
    let mut props = parse_props(&props_json(true, true)).unwrap();
    block.apply(props.clone());
    assert!(block.props.expanded, "apply adopts the host's expanded state");
    assert!(block.props.streaming);

    props.expanded = false;
    props.text = "more".into();
    block.apply(props);
    assert!(!block.props.expanded, "apply adopts the host's collapsed state");

    // Toggling flips optimistically, emits the next value, and the host
    // echoes it back through apply.
    block.toggle();
    assert!(block.props.expanded);
    assert_eq!(block.last, Some(expanded_detail(true)));
    block.toggle();
    assert!(!block.props.expanded);
    assert_eq!(block.last, Some(expanded_detail(false)));
}

#[test]
fn streaming_start_announces_once_and_text_updates_stay_silent() {
    let mut rt: Runtime<ReasoningBlockState> =
        app(false).headless_runtime(COLLAPSED, Env::new(true, 1.0));
    rt.frame(0.0);
    assert!(rt.take_announcements().is_empty());

    let mut props = parse_props(&props_json(true, true)).unwrap();
    rt.update(|s, tx| s.apply_and_announce(props.clone(), tx));
    rt.frame(DT);
    assert_eq!(
        rt.take_announcements(),
        vec![("Reasoning in progress".to_owned(), LiveRegion::Polite)],
        "false → true streaming announces once"
    );

    for n in 1..=3 {
        props.text = format!("partial reasoning {n}");
        rt.update(|s, tx| s.apply_and_announce(props.clone(), tx));
        rt.frame(DT);
        assert!(rt.take_announcements().is_empty(), "text delta {n} stayed silent");
    }

    props.streaming = false;
    props.expanded = false;
    rt.update(|s, tx| s.apply_and_announce(props.clone(), tx));
    rt.frame(DT);
    assert!(rt.take_announcements().is_empty(), "settling stays silent");

    props.streaming = true;
    props.expanded = true;
    rt.update(|s, tx| s.apply_and_announce(props, tx));
    rt.frame(DT);
    assert_eq!(
        rt.take_announcements(),
        vec![("Reasoning in progress".to_owned(), LiveRegion::Polite)],
        "a new stream announces again"
    );
}

#[test]
fn long_unbroken_reasoning_wraps_inside_the_panel_without_horizontal_overflow() {
    let text = "R".repeat(2_000);
    let mut props = parse_props(&props_json(false, true)).unwrap();
    props.text = text;
    let mut rt: Runtime<ReasoningBlockState> =
        rune::AppSpec::without_init("OpenChat", EXPANDED, view)
            .with_state(ReasoningBlockState::from_props(props))
            .headless_runtime(EXPANDED, Env::new(true, 1.0));
    rt.frame(0.0);

    let (max_x, max_y) = rt.scroll_max_f64("reasoning-scroll").expect("panel scrolls");
    assert_eq!(max_x, 0.0, "no horizontal overflow");
    assert!(max_y > 0.0, "many wrapped lines overflow vertically");
    let panel_text = rt
        .elements()
        .into_iter()
        .find(|el| el.key.as_deref() == Some("reasoning-text"))
        .expect("panel text is live");
    assert!(panel_text.rect[0] >= 0.0);
    assert!(
        panel_text.rect[0] + panel_text.rect[2] <= f32::from(EXPANDED.0),
        "wrapped text stays inside the seat width"
    );
}

#[test]
fn tab_reaches_the_overflowing_reasoning_panel_and_keys_scroll_it() {
    use rune::{Key, KeyEvent, Mods};

    let text = (0..120)
        .map(|i| format!("Line {i}: checking the transcript before answering."))
        .collect::<Vec<_>>()
        .join("\n");
    let mut props = parse_props(&props_json(false, true)).unwrap();
    props.text = text;
    let mut rt: Runtime<ReasoningBlockState> =
        rune::AppSpec::without_init("OpenChat", EXPANDED, view)
            .with_state(ReasoningBlockState::from_props(props))
            .headless_runtime(EXPANDED, Env::new(true, 1.0));
    rt.set_tab_visits_controls(true);
    rt.frame(0.0);

    let elem = |rt: &Runtime<ReasoningBlockState>, key: &str| {
        rt.elements()
            .into_iter()
            .find(|el| el.key.as_deref() == Some(key))
            .unwrap_or_else(|| panic!("no live element keyed {key}"))
    };
    assert!(elem(&rt, "reasoning-scroll").rect[3] <= 384.0, "panel stays within its 384 pt cap");
    let (max_x, max_y) = rt.scroll_max_f64("reasoning-scroll").expect("panel scrolls");
    assert_eq!(max_x, 0.0, "no horizontal overflow");
    assert!(max_y > 0.0, "long reasoning overflows the 384 pt panel cap");
    assert_eq!(rt.scroll_offset_f64("reasoning-scroll").unwrap().1, 0.0);

    // First Tab focuses the disclosure button; a second Tab reaches the
    // scroll viewport (both are focusable in tree order).
    rt.key(KeyEvent { key: Key::Tab, mods: Mods::default() });
    rt.frame(DT);
    assert!(elem(&rt, "reasoning-toggle").focused, "Tab focuses the disclosure button");
    rt.key(KeyEvent { key: Key::Tab, mods: Mods::default() });
    rt.frame(DT);
    let focused = elem(&rt, "reasoning-scroll");
    assert!(focused.focused && focused.focus_visible, "Tab focuses the scroller with a visible ring");

    // Arrow Down and Page Down scroll the focused viewport.
    rt.key(KeyEvent { key: Key::Down, mods: Mods::default() });
    rt.frame(DT);
    let after_down = rt.scroll_offset_f64("reasoning-scroll").unwrap().1;
    assert!(after_down > 0.0, "Down scrolls the focused reasoning viewport");
    rt.key(KeyEvent { key: Key::PageDown, mods: Mods::default() });
    rt.frame(DT);
    let after_page = rt.scroll_offset_f64("reasoning-scroll").unwrap().1;
    assert!(after_page > after_down, "PageDown scrolls further");
    assert!(after_page <= max_y);

    // Disclosure semantics stay intact while the panel scrolls.
    let button = toggle(&rt);
    assert!(states(&button).contains(&"expanded"));
    assert_eq!(controls(&button), Some(PANEL_ID));
    assert_eq!(
        name(by_key(&rt.accessibility_json(), PANEL_ID).expect("labelled panel")),
        "Reasoning"
    );
}

#[test]
fn typography_and_title_contrast_match_the_react_disclosure() {
    let mut rt: Runtime<ReasoningBlockState> =
        app(true).headless_runtime(EXPANDED, Env::new(true, 1.0));
    rt.frame(0.0);
    let elements = rt.elements();
    let by = |key: &str| {
        elements
            .iter()
            .find(|el| el.key.as_deref() == Some(key))
            .unwrap_or_else(|| panic!("no live element keyed {key}"))
    };

    let title = by("reasoning-title");
    let title_style = title.text_style.as_ref().expect("title text style");
    assert_eq!((title_style.size, title_style.weight), (12.0, 500.0));
    let tokens = Tokens::resolve(true);
    assert_eq!(title.text_color, Some(tokens.text_secondary()));
    assert!(
        tokens.contrast(tokens.text_secondary(), tokens.bg_surface()) >= 4.5,
        "title colour reaches AA on the card surface"
    );
    // Decorative glyphs stay muted.
    assert_eq!(by("reasoning-chevron").text_color, Some(tokens.text_muted()));
    assert_eq!(by("reasoning-icon").text_color, Some(tokens.text_muted()));
    assert_eq!(by("reasoning-streaming").text_color, Some(tokens.text_muted()));

    let body = by("reasoning-text").text_style.as_ref().expect("panel text style");
    assert_eq!((body.size, body.weight), (13.0, 400.0));
}
