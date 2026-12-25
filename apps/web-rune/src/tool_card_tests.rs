//! Headless tests for the `openchat-tool-card` Rune island (#165, #261).

use super::*;
use rune::{Env, Runtime};

const DT: f64 = 1.0 / 60.0;
const INPUT_PANEL: &str = "tool-input-panel-1";
const OUTPUT_PANEL: &str = "tool-output-panel-1";

fn props_json() -> String {
    format!(
        r#"{{
            "name": "read_file",
            "durationText": "420 ms",
            "status": "success",
            "statusText": "Done",
            "errorTitle": null,
            "errorText": null,
            "errorHeight": null,
            "inputText": "src/index.ts",
            "inputLabel": "Input",
            "inputPanelId": "{INPUT_PANEL}",
            "inputExpanded": false,
            "inputFull": false,
            "outputText": "export const value = 1",
            "outputLabel": "Output",
            "outputPanelId": "{OUTPUT_PANEL}",
            "outputExpanded": false,
            "outputFull": false,
            "showFullText": "Show full",
            "showLessText": "Show less"
        }}"#
    )
}

fn state() -> ToolCardState {
    ToolCardState::from_props(parse_props(&props_json()).unwrap())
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

fn web_items(rt: &Runtime<ToolCardState>) -> Vec<Value> {
    rune_json::parse_owned(&rt.a11y_json())
        .expect("valid web a11y json")
        .as_array()
        .expect("web a11y items array")
        .to_vec()
}

fn web_panel<'a>(items: &'a [Value], id: &str) -> Option<&'a Value> {
    items.iter().find(|item| item.get("i").and_then(Value::as_str) == Some(id))
}

fn name(node: &Value) -> &str {
    node.get("name").and_then(Value::as_str).unwrap_or_default()
}

fn controls(node: &Value) -> Option<&str> {
    node.get("controls")
        .and_then(Value::as_array)
        .and_then(|ids| ids.first())
        .and_then(Value::as_str)
}

fn elem(rt: &Runtime<ToolCardState>, key: &str) -> rune::ElementInfo {
    rt.elements()
        .into_iter()
        .find(|el| el.key.as_deref() == Some(key))
        .unwrap_or_else(|| panic!("no live element keyed {key}"))
}

/// Mirrors `errorHeight` in `apps/web/src/render/ToolCard.tsx`: 41 pt chrome,
/// 18 pt per wrapped line (48 chars per line), capped at 96 pt of text.
fn host_error_height(error: Option<&str>) -> f32 {
    let Some(error) = error else { return 0.0 };
    let lines: usize = error
        .split('\n')
        .map(|line| line.chars().count().div_ceil(48).max(1))
        .sum();
    41.0 + (lines * 18).clamp(18, 96) as f32
}

fn seat_height(state: &ToolCardState) -> f32 {
    let section = |part: &Option<DetailSectionProps>| match part {
        None => 0.0,
        Some(part) if !part.expanded => 33.0,
        Some(part) if truncated(&part.text) => 353.0,
        Some(_) => 329.0,
    };
    34.0
        + section(&state.props.input)
        + section(&state.props.output)
        + host_error_height(state.props.error_text.as_deref())
}

fn runtime(state: ToolCardState) -> Runtime<ToolCardState> {
    let seat = (390.0, seat_height(&state));
    let mut rt = rune::AppSpec::without_init("OpenChat", seat, view)
        .with_state(state)
        .headless_runtime(seat, Env::new(true, 1.0));
    rt.frame(0.0);
    rt
}

#[test]
fn props_parse_strictly_including_nulls_and_unknown_status() {
    let parsed = parse_props(&props_json()).unwrap();
    assert_eq!(parsed.name, "read_file");
    assert_eq!(parsed.duration_text.as_deref(), Some("420 ms"));
    assert_eq!(parsed.status, Status::Success);
    assert_eq!(parsed.status_text, "Done");
    assert_eq!(parsed.error_title, None);
    assert_eq!(parsed.error_text, None);
    assert_eq!(parsed.input.as_ref().unwrap().panel_id, INPUT_PANEL);
    assert_eq!(parsed.output.as_ref().unwrap().panel_id, OUTPUT_PANEL);
    assert_eq!(parsed.show_full_text, "Show full");

    // Null optionals, empty detail text, and an error section are legal.
    let minimal = parse_props(
        &props_json()
            .replace("\"durationText\": \"420 ms\"", "\"durationText\": null")
            .replace("\"inputText\": \"src/index.ts\"", "\"inputText\": \"\"")
            .replace("\"outputText\": \"export const value = 1\"", "\"outputText\": null")
            .replace("\"status\": \"success\"", "\"status\": \"error\"")
            .replace("\"errorTitle\": null", "\"errorTitle\": \"Error\"")
            .replace("\"errorText\": null", "\"errorText\": \"File not found\"")
            .replace("\"errorHeight\": null", "\"errorHeight\": 59"),
    )
    .unwrap();
    assert_eq!(minimal.duration_text, None);
    assert_eq!(minimal.input.as_ref().unwrap().text, "");
    assert!(minimal.output.is_none());
    assert_eq!(minimal.error_text.as_deref(), Some("File not found"));
    assert_eq!(minimal.error_height, Some(59));
    assert_eq!(minimal.status, Status::Error);

    // The worst-case 137 pt error height is accepted as well.
    assert_eq!(
        parse_props(&props_json().replace("\"errorHeight\": null", "\"errorHeight\": 137"))
            .unwrap()
            .error_height,
        Some(137)
    );

    let base = props_json();
    let replace = |from: &str, to: &str| base.replace(from, to);
    for (json, why) in [
        ("[]".to_owned(), "props must be an object"),
        ("{}".to_owned(), "missing everything"),
        (replace("\"name\": \"read_file\"", "\"name\": 7"), "name must be a string"),
        (replace("\"name\": \"read_file\"", ""), "missing name"),
        (replace("\"durationText\": \"420 ms\"", "\"durationText\": \"\""), "blank duration"),
        (replace("\"durationText\": \"420 ms\"", "\"durationText\": 1"), "duration must be a string"),
        (replace("\"status\": \"success\"", "\"status\": \"pending\""), "unknown status"),
        (replace("\"status\": \"success\"", "\"status\": null"), "status must be a string"),
        (replace("\"statusText\": \"Done\"", "\"statusText\": \"\""), "blank status text"),
        (replace("\"errorText\": null", "\"errorText\": \"\""), "blank error text"),
        (replace("\"errorText\": null", "\"errorText\": \"boom\""), "error text needs a title"),
        (replace("\"inputText\": \"src/index.ts\"", "\"inputText\": 1"), "input text must be a string"),
        (replace("\"inputLabel\": \"Input\"", "\"inputLabel\": \"\""), "blank input label"),
        (replace("\"inputExpanded\": false", "\"inputExpanded\": \"yes\""), "input state must be boolean"),
        (replace("\"outputFull\": false", "\"outputFull\": 1"), "output full must be boolean"),
        (replace(INPUT_PANEL, "input panel"), "input panel id must be an anchor"),
        (replace(OUTPUT_PANEL, INPUT_PANEL), "panel ids must differ"),
        (replace("\"showLessText\": \"Show less\"", "\"showLessText\": \"\""), "blank show less"),
    ] {
        assert!(parse_props(&json).is_err(), "reject {why}: {json}");
    }

    let with_error = |height: &str| {
        base.replace("\"errorTitle\": null", "\"errorTitle\": \"Error\"")
            .replace("\"errorText\": null", "\"errorText\": \"boom\"")
            .replace("\"errorHeight\": null", &format!("\"errorHeight\": {height}"))
    };
    let missing_height = base
        .replace("\"errorTitle\": null", "\"errorTitle\": \"Error\"")
        .replace("\"errorText\": null", "\"errorText\": \"boom\"");
    for (json, why) in [
        (missing_height, "missing errorHeight with errorText"),
        (with_error("null"), "null errorHeight with errorText"),
        (with_error("59.5"), "non-integer errorHeight"),
        (with_error("-1"), "negative errorHeight"),
        (with_error("0"), "zero errorHeight"),
        (with_error("501"), "errorHeight above 500"),
        (with_error("\"59\""), "string errorHeight"),
        (with_error("true"), "boolean errorHeight"),
    ] {
        assert!(parse_props(&json).is_err(), "reject {why}: {json}");
    }
}

#[test]
fn header_shows_name_status_duration_and_secondary_label() {
    let rt = runtime(state());
    let tree = rt.accessibility_json();
    assert_eq!(name(by_key(&tree, "tool-name").unwrap()), "read_file");
    assert_eq!(name(by_key(&tree, "tool-duration").unwrap()), "420 ms");
    assert_eq!(name(by_key(&tree, "tool-status-label").unwrap()), "Done");
    assert!(by_key(&tree, "tool-icon").is_none(), "decorative icon hidden");
    assert!(by_key(&tree, "tool-status-dot").is_none(), "decorative dot hidden");

    let style = elem(&rt, "tool-name").text_style.unwrap();
    assert_eq!((style.size, style.weight), (13.0, 400.0));
    assert!(style.family.as_deref().is_some_and(|f| f.to_lowercase().contains("mono")));
    let status = elem(&rt, "tool-status-label");
    assert_eq!(status.text_color, Some(Tokens::resolve(true).text_secondary()));
    for dark in [false, true] {
        let t = Tokens::resolve(dark);
        assert!(
            t.contrast(t.text_secondary(), t.bg_surface()) >= 4.5,
            "status label AA in dark={dark}"
        );
        assert!(
            t.contrast(t.danger(), t.bg_surface()) >= 4.5,
            "error text AA in dark={dark}"
        );
    }
    for (raw, expected) in [
        ("queued", Tokens::resolve(true).text_muted()),
        ("running", Tokens::resolve(true).accent()),
        ("success", Tokens::resolve(true).success()),
        ("error", Tokens::resolve(true).danger()),
    ] {
        let mut props = parse_props(&props_json()).unwrap();
        props.status = Status::parse(raw).unwrap();
        let rt = runtime(ToolCardState::from_props(props));
        assert_eq!(elem(&rt, "tool-status-dot").text_color, Some(expected));
    }
}

#[test]
fn labelled_panels_resolve_for_aria_controls_collapsed_and_expanded() {
    let rt = runtime(state());
    let tree = rt.accessibility_json();
    for (section, panel_id, label) in [
        ("input", INPUT_PANEL, "Input"),
        ("output", OUTPUT_PANEL, "Output"),
    ] {
        let toggle = by_key(&tree, &format!("tool-{section}-toggle")).unwrap();
        assert_eq!(toggle.get("role").and_then(Value::as_str), Some("button"));
        assert_eq!(name(toggle), label);
        assert_eq!(controls(toggle), Some(panel_id));
        assert!(by_key(&tree, panel_id).is_some(), "closed panel stays in the tree");
        let web = web_items(&rt);
        let panel = web_panel(&web, panel_id).expect("closed panel mirrors to the DOM");
        assert_eq!(panel.get("k").and_then(Value::as_str), Some("group"));
        assert_eq!(panel.get("o").and_then(Value::as_str), Some("group"));
        assert_eq!(panel.get("t").and_then(Value::as_str), Some(label));
        assert!(
            by_key(&tree, &format!("tool-{section}-text")).is_none(),
            "collapsed text is not in the tree"
        );
    }

    let mut props = parse_props(&props_json()).unwrap();
    props.input.as_mut().unwrap().expanded = true;
    props.output.as_mut().unwrap().expanded = true;
    let rt = runtime(ToolCardState::from_props(props));
    let tree = rt.accessibility_json();
    for (section, panel_id, text) in [
        ("input", INPUT_PANEL, "src/index.ts"),
        ("output", OUTPUT_PANEL, "export const value = 1"),
    ] {
        let toggle = by_key(&tree, &format!("tool-{section}-toggle")).unwrap();
        assert_eq!(controls(toggle), Some(panel_id));
        let panel = by_key(&tree, panel_id).unwrap();
        assert_eq!(name(panel), if section == "input" { "Input" } else { "Output" });
        assert_eq!(name(by_key(&tree, &format!("tool-{section}-text")).unwrap()), text);
        let web = web_items(&rt);
        assert_eq!(
            web_panel(&web, panel_id).unwrap().get("o").and_then(Value::as_str),
            Some("group")
        );
    }
}

#[test]
fn toggling_disclosure_and_full_text_emits_intents_and_adopts_host_props() {
    let mut props = parse_props(&props_json()).unwrap();
    props.output.as_mut().unwrap().text = "x".repeat(2_500);
    // The host resizes the seat on every change intent; give this headless
    // runtime the largest seat it will reach so every button is in bounds.
    props.input.as_mut().unwrap().expanded = true;
    props.output.as_mut().unwrap().expanded = true;
    props.output.as_mut().unwrap().full = true;
    let seat = (390.0, seat_height(&ToolCardState::from_props(props.clone())));
    props.input.as_mut().unwrap().expanded = false;
    props.output.as_mut().unwrap().expanded = false;
    props.output.as_mut().unwrap().full = false;
    let mut rt = rune::AppSpec::without_init("OpenChat", seat, view)
        .with_state(ToolCardState::from_props(props))
        .headless_runtime(seat, Env::new(true, 1.0));
    rt.frame(0.0);
    assert_eq!(rt.scroll_max_f64("tool-output-scroll"), None);

    rt.click("tool-input-toggle");
    rt.frame(DT);
    assert_eq!(rt.state.last, Some(change_detail(Section::Input, true)));
    assert_eq!(name(by_key(&rt.accessibility_json(), "tool-input-text").unwrap()), "src/index.ts");

    rt.click("tool-output-toggle");
    rt.frame(DT);
    assert_eq!(rt.state.last, Some(change_detail(Section::Output, true)));
    let truncated = name(by_key(&rt.accessibility_json(), "tool-output-text").unwrap()).to_owned();
    assert_eq!(truncated.chars().count(), TRUNCATE_AT + 1);
    assert!(truncated.ends_with('…'));
    assert_eq!(name(by_key(&rt.accessibility_json(), "tool-output-full").unwrap()), "Show full");

    rt.click("tool-output-full");
    rt.frame(DT);
    assert_eq!(rt.state.last, Some(full_detail(Section::Output, true)));
    assert_eq!(name(by_key(&rt.accessibility_json(), "tool-output-text").unwrap()).len(), 2_500);
    assert_eq!(name(by_key(&rt.accessibility_json(), "tool-output-full").unwrap()), "Show less");
    rt.click("tool-output-full");
    rt.frame(DT);
    assert_eq!(rt.state.last, Some(full_detail(Section::Output, false)));

    // Host props replace all four states (locale remount must not diverge).
    let mut fresh = parse_props(&props_json()).unwrap();
    fresh.output.as_mut().unwrap().text = "x".repeat(2_500);
    fresh.input.as_mut().unwrap().expanded = true;
    fresh.output.as_mut().unwrap().expanded = true;
    fresh.output.as_mut().unwrap().full = true;
    rt.update(|s, _tx| s.apply(fresh));
    rt.frame(DT);
    assert_eq!(name(by_key(&rt.accessibility_json(), "tool-output-full").unwrap()), "Show less");
    assert!(by_key(&rt.accessibility_json(), "tool-input-text").is_some());
    assert_eq!(
        name(by_key(&rt.accessibility_json(), "tool-output-text").unwrap()).len(),
        2_500
    );
}

#[test]
fn error_section_shows_title_and_text_in_danger_without_alert_role() {
    let mut props = parse_props(&props_json()).unwrap();
    props.status = Status::Error;
    props.status_text = "Error".into();
    props.error_title = Some("Error".into());
    props.error_text = Some("File not found: missing.txt".into());
    props.error_height = Some(59);
    let rt = runtime(ToolCardState::from_props(props));
    let tree = rt.accessibility_json();
    assert_eq!(name(by_key(&tree, "tool-error-title").unwrap()), "Error");
    assert_eq!(
        name(by_key(&tree, "tool-error-text").unwrap()),
        "File not found: missing.txt"
    );
    assert_ne!(
        by_key(&tree, "tool-error").unwrap().get("role").and_then(Value::as_str),
        Some("alert"),
        "no assertive alert role"
    );
    assert!(
        !web_items(&rt).iter().any(|item| item.get("o").and_then(Value::as_str) == Some("alert")),
        "no assertive alert role in the browser mirror"
    );
    let danger = Tokens::resolve(true).danger();
    assert_eq!(elem(&rt, "tool-error-title").text_color, Some(danger));
    assert_eq!(elem(&rt, "tool-error-text").text_color, Some(danger));
}

#[test]
fn long_unbroken_text_wraps_inside_the_panel_without_horizontal_overflow() {
    let mut props = parse_props(&props_json()).unwrap();
    props.input.as_mut().unwrap().text = format!("{}END", "X".repeat(3_000));
    props.input.as_mut().unwrap().expanded = true;
    props.input.as_mut().unwrap().full = true;
    let rt = runtime(ToolCardState::from_props(props));
    let (max_x, max_y) = rt.scroll_max_f64("tool-input-scroll").expect("panel scrolls");
    assert_eq!(max_x, 0.0, "no horizontal overflow");
    assert!(max_y > 0.0, "wrapped lines overflow vertically");
    assert_eq!(elem(&rt, "tool-input-scroll").rect[3], PANEL_H);
    let text = elem(&rt, "tool-input-text");
    assert!(text.rect[0] >= 0.0 && text.rect[0] + text.rect[2] <= 390.0);
}

#[test]
fn tab_reaches_the_overflowing_panel_and_keys_scroll_it() {
    use rune::{Key, KeyEvent, Mods};

    let long = (0..120)
        .map(|i| format!("Line {i}: checking the tool output before answering."))
        .collect::<Vec<_>>()
        .join("\n");
    let mut props = parse_props(&props_json()).unwrap();
    props.output.as_mut().unwrap().text = long;
    props.output.as_mut().unwrap().expanded = true;
    props.output.as_mut().unwrap().full = true;
    let seat = (390.0, seat_height(&ToolCardState::from_props(props.clone())));
    let mut rt = rune::AppSpec::without_init("OpenChat", seat, view)
        .with_state(ToolCardState::from_props(props))
        .headless_runtime(seat, Env::new(true, 1.0));
    rt.set_tab_visits_controls(true);
    rt.frame(0.0);
    let (max_x, max_y) = rt.scroll_max_f64("tool-output-scroll").expect("panel scrolls");
    assert_eq!(max_x, 0.0);
    assert!(max_y > 0.0);
    assert_eq!(rt.scroll_offset_f64("tool-output-scroll").unwrap().1, 0.0);

    // Input toggle, input panel (collapsed), output toggle, output scroller.
    for _ in 0..3 {
        rt.key(KeyEvent { key: Key::Tab, mods: Mods::default() });
        rt.frame(DT);
    }
    let focused = elem(&rt, "tool-output-scroll");
    assert!(focused.focused && focused.focus_visible, "Tab reaches the scroller");
    rt.key(KeyEvent { key: Key::Down, mods: Mods::default() });
    rt.frame(DT);
    let after_down = rt.scroll_offset_f64("tool-output-scroll").unwrap().1;
    assert!(after_down > 0.0, "Down scrolls the focused panel");
    rt.key(KeyEvent { key: Key::PageDown, mods: Mods::default() });
    rt.frame(DT);
    let after_page = rt.scroll_offset_f64("tool-output-scroll").unwrap().1;
    assert!(after_page > after_down && after_page <= max_y);
}

#[test]
fn seat_bounds_hold_content_and_focus_rings_in_every_state() {
    let mut props = parse_props(&props_json()).unwrap();
    props.error_title = Some("Error".into());
    props.error_text = Some("File not found: missing.txt".into());
    props.error_height = Some(59);
    props.input.as_mut().unwrap().expanded = true;
    props.input.as_mut().unwrap().text = "x".repeat(2_500);
    props.output.as_mut().unwrap().expanded = true;
    props.output.as_mut().unwrap().text = "y".repeat(2_500);
    let mut state = ToolCardState::from_props(props);
    for full in [false, true] {
        state.props.input.as_mut().unwrap().full = full;
        state.props.output.as_mut().unwrap().full = full;
        let seat = (390.0, seat_height(&state));
        let mut rt = rune::AppSpec::without_init("OpenChat", seat, view)
            .with_state(ToolCardState::from_props(state.props.clone()))
            .headless_runtime(seat, Env::new(true, 1.0));
        rt.set_tab_visits_controls(true);
        rt.frame(0.0);
        for element in rt.elements() {
            let key = element.key.unwrap_or_default();
            assert!(element.rect[0] >= 0.0, "{key} starts inside");
            assert!(element.rect[0] + element.rect[2] <= seat.0, "{key} fits width");
            // Scrollable text runs taller than its viewport by design; the
            // viewport itself must stay inside the seat.
            if !matches!(key.as_str(), "tool-input-text" | "tool-output-text" | "tool-error-text") {
                assert!(
                    element.rect[1] + element.rect[3] <= seat.1,
                    "{key} fits height (seat {})",
                    seat.1
                );
            }
        }
        assert_eq!(elem(&rt, "tool-input-scroll").rect[3], PANEL_H);
        assert_eq!(elem(&rt, "tool-output-scroll").rect[3], PANEL_H);
        // Every control takes keyboard focus with a visible ring inside the seat.
        for _ in 0..7 {
            rt.key(rune::KeyEvent { key: rune::Key::Tab, mods: rune::Mods::default() });
            rt.frame(DT);
            for element in rt.elements().into_iter().filter(|el| el.focused) {
                assert!(element.focus_visible, "focus ring visible on {}", element.key.unwrap_or_default());
                assert!(
                    element.rect[1] + element.rect[3] + 4.0 <= seat.1,
                    "focus ring on {} fits the seat",
                    element.key.unwrap_or_default()
                );
            }
        }
    }
}

#[test]
fn five_line_error_fills_its_host_seat_without_scrolling() {
    let message = [
        "Line 1: cannot open the requested file.",
        "Line 2: check the working directory.",
        "Line 3: the path may have moved.",
        "Line 4: no fallback was configured.",
        "Line 5: aborting the tool call.",
    ]
    .join("\n");
    let height = host_error_height(Some(&message)) as i32;
    assert_eq!(height, 131, "41 chrome + 5 wrapped lines * 18");
    let mut props = parse_props(&props_json()).unwrap();
    props.input = None;
    props.output = None;
    props.error_title = Some("Error".into());
    props.error_text = Some(message);
    props.error_height = Some(height);
    let state = ToolCardState::from_props(props);
    let seat = (390.0, seat_height(&state));
    assert_eq!(seat.1, 165.0);
    let mut rt = rune::AppSpec::without_init("OpenChat", seat, view)
        .with_state(state)
        .headless_runtime(seat, Env::new(true, 1.0));
    rt.frame(0.0);

    let scroll = elem(&rt, "tool-error-scroll");
    assert!(
        scroll.rect[3] >= 80.0,
        "the 5-line error viewport is {} pt tall",
        scroll.rect[3]
    );
    let (max_x, max_y) = rt.scroll_max_f64("tool-error-scroll").expect("error scrolls");
    assert_eq!(max_x, 0.0);
    assert_eq!(max_y, 0.0, "all 5 lines are visible without scrolling");
    let error = elem(&rt, "tool-error");
    assert_eq!(error.rect[3], 131.0);
    assert!(error.rect[1] + error.rect[3] <= seat.1);
    assert!(
        seat.1 - (error.rect[1] + error.rect[3]) <= 4.0,
        "no blank surface below the error (gap {})",
        seat.1 - (error.rect[1] + error.rect[3])
    );
    assert!(elem(&rt, "tool-header").rect[1] < error.rect[1], "header precedes error");
}

#[test]
fn long_error_wraps_and_scrolls_by_keyboard_inside_its_reserved_height() {
    use rune::{Key, KeyEvent, Mods};

    let mut lines = vec![format!("{}: unbroken tool error token", "E".repeat(120))];
    for i in 0..20 {
        lines.push(format!("Line {i}: the tool failed while reading the file."));
    }
    let message = lines.join("\n");
    let height = host_error_height(Some(&message)) as i32;
    assert_eq!(height, 137, "worst-case 96 pt text + 41 pt chrome");
    let mut props = parse_props(&props_json()).unwrap();
    props.input = None;
    props.output = None;
    props.error_title = Some("Error".into());
    props.error_text = Some(message);
    props.error_height = Some(height);
    let state = ToolCardState::from_props(props);
    let seat = (390.0, seat_height(&state));
    assert_eq!(seat.1, 171.0);
    let mut rt = rune::AppSpec::without_init("OpenChat", seat, view)
        .with_state(state)
        .headless_runtime(seat, Env::new(true, 1.0));
    rt.set_tab_visits_controls(true);
    rt.frame(0.0);

    let scroll = elem(&rt, "tool-error-scroll");
    assert_eq!(scroll.rect[3], 102.0, "reserved 96 pt text plus 6 pt slack");
    let (max_x, max_y) = rt.scroll_max_f64("tool-error-scroll").expect("error scrolls");
    assert_eq!(max_x, 0.0, "long token wraps without horizontal overflow");
    assert!(max_y > 0.0, "long error overflows the capped text viewport");
    let text = elem(&rt, "tool-error-text");
    assert!(text.rect[0] >= 0.0 && text.rect[0] + text.rect[2] <= seat.0);

    // With no detail sections, the first Tab focuses the error viewport.
    rt.key(KeyEvent { key: Key::Tab, mods: Mods::default() });
    rt.frame(DT);
    let focused = elem(&rt, "tool-error-scroll");
    assert!(focused.focused && focused.focus_visible, "Tab focuses the error scroller");
    rt.key(KeyEvent { key: Key::Down, mods: Mods::default() });
    rt.frame(DT);
    let after_down = rt.scroll_offset_f64("tool-error-scroll").unwrap().1;
    assert!(after_down > 0.0, "Down scrolls the error viewport");
    rt.key(KeyEvent { key: Key::PageDown, mods: Mods::default() });
    rt.frame(DT);
    let after_page = rt.scroll_offset_f64("tool-error-scroll").unwrap().1;
    assert!(after_page > after_down && after_page <= max_y);
}
