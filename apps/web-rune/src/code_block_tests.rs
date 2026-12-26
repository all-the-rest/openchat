use super::*;
use rune::{Env, Runtime};

const SIZE: (f32, f32) = (390.0, 81.0);
const DT: f64 = 1.0 / 60.0;
const SNIPPET: &str = "let x = 1";

/// A small TypeScript-flavoured snippet exercising the token vocabulary.
const CODE: &str = "const answer: number = 42 // note\n";

fn json_str(text: &str) -> String {
    rune_json::to_string(&Value::String(text.to_owned())).expect("encodable string")
}

fn props_json() -> String {
    let tokens = [
        ("const ", Tone::Keyword),
        ("answer", Tone::Variable),
        (": ", Tone::Punctuation),
        ("number", Tone::Type),
        (" = ", Tone::Plain),
        ("42", Tone::Number),
        (" ", Tone::Plain),
        ("// note", Tone::Comment),
        ("\n", Tone::Plain),
    ];
    let mut cursor = 0usize;
    let mut encoded = Vec::new();
    for (text, tone) in tokens {
        let start = cursor;
        cursor += text.len();
        encoded.push(format!(
            r#"{{"text":{},"tone":"{}","start":{},"end":{}}}"#,
            json_str(text),
            tone.id(),
            start,
            cursor
        ));
    }
    raw_props(&[
        ("code", Some(json_str(CODE))),
        ("languageText", Some(json_str("ts"))),
        ("wrapLabel", Some(json_str("Toggle line wrapping"))),
        ("copyLabel", Some(json_str("Copy code"))),
        ("copiedText", Some(json_str("Copied"))),
        ("tokens", Some(json_str(&format!("[{}]", encoded.join(","))))),
        ("wrapped", Some("false".into())),
        ("copied", Some("false".into())),
    ])
}

fn raw_props(fields: &[(&str, Option<String>)]) -> String {
    let body = fields
        .iter()
        .filter_map(|(name, value)| value.as_ref().map(|v| format!("\"{name}\": {v}")))
        .collect::<Vec<_>>()
        .join(",\n");
    format!("{{{body}}}")
}

fn default_fields() -> Vec<(&'static str, Option<String>)> {
    let tokens = format!(
        r#"[{{"text":"{SNIPPET}","tone":"plain","start":0,"end":{}}}]"#,
        SNIPPET.len()
    );
    vec![
        ("code", Some(json_str(SNIPPET))),
        ("languageText", Some(json_str("ts"))),
        ("wrapLabel", Some(json_str("Toggle line wrapping"))),
        ("copyLabel", Some(json_str("Copy code"))),
        ("copiedText", Some(json_str("Copied"))),
        ("tokens", Some(json_str(&tokens))),
        ("wrapped", Some("false".into())),
        ("copied", Some("false".into())),
    ]
}

fn with(field: &str, value: &str) -> String {
    let mut fields = default_fields();
    for (name, slot) in &mut fields {
        if *name == field {
            *slot = Some(value.into());
        }
    }
    raw_props(&fields)
}

fn without(field: &str) -> String {
    let mut fields = default_fields();
    for (name, slot) in &mut fields {
        if *name == field {
            *slot = None;
        }
    }
    raw_props(&fields)
}

fn with_tokens(tokens: &str) -> String {
    with("tokens", &json_str(tokens))
}

fn props() -> CodeBlockProps {
    parse_props(&props_json()).expect("valid host props")
}

fn state() -> CodeBlockState {
    CodeBlockState::from_props(props())
}

fn app_with(code: &str, wrapped: bool) -> rune::App<CodeBlockState> {
    let mut p = props();
    p.code = code.into();
    p.tokens = vec![Token { start: 0, end: code.len(), tone: Tone::Plain }];
    p.wrapped = wrapped;
    let size = (SIZE.0, seat_height(code, wrapped));
    rune::AppSpec::without_init("OpenChat", size, view)
        .with_state(CodeBlockState::from_props(p))
}

fn app() -> rune::App<CodeBlockState> {
    rune::App::new(rune::AppSpec::new("OpenChat", SIZE, state, view))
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

fn name(node: &Value) -> &str {
    node.get("name").and_then(Value::as_str).unwrap_or_default()
}

fn web_items(rt: &Runtime<CodeBlockState>) -> Vec<Value> {
    rune::rune_json::parse_owned(&rt.a11y_json())
        .expect("valid web a11y json")
        .as_array()
        .expect("web a11y items array")
        .to_vec()
}

fn web_by_test_id<'a>(items: &'a [Value], id: &str) -> Option<&'a Value> {
    items.iter().find(|item| item.get("ti").and_then(Value::as_str) == Some(id))
}

fn elem(rt: &Runtime<CodeBlockState>, key: &str) -> rune::ElementInfo {
    rt.elements()
        .into_iter()
        .find(|el| el.key.as_deref() == Some(key))
        .unwrap_or_else(|| panic!("no live element keyed {key}"))
}

#[test]
fn props_parse_strictly() {
    let parsed = props();
    assert_eq!(parsed.language_text, "ts");
    assert_eq!(parsed.wrap_label, "Toggle line wrapping");
    assert_eq!(parsed.copy_label, "Copy code");
    assert_eq!(parsed.copied_text, "Copied");
    assert_eq!(parsed.code, CODE);
    assert_eq!(parsed.tokens.len(), 9);
    assert!(!parsed.wrapped && !parsed.copied);

    assert!(parse_props("not json").is_err(), "bad JSON");
    assert!(parse_props("[]").is_err(), "props must be an object");
    assert!(parse_props(&raw_props(&[]) ).is_err(), "empty object");

    for (field, bad) in [
        ("code", "7"),
        ("code", "null"),
        ("languageText", "7"),
        ("languageText", "\"\""),
        ("wrapLabel", "7"),
        ("wrapLabel", "\"\""),
        ("copyLabel", "7"),
        ("copyLabel", "\"\""),
        ("copiedText", "7"),
        ("copiedText", "\"\""),
        ("tokens", "7"),
        ("tokens", "\"{bad json\""),
        ("tokens", "\"[1]\""),
        ("tokens", "\"[]\""),
        ("wrapped", "\"true\""),
        ("wrapped", "1"),
        ("copied", "\"false\""),
    ] {
        assert!(parse_props(&with(field, bad)).is_err(), "{field} = {bad} must be rejected");
    }
    for field in [
        "code", "languageText", "wrapLabel", "copyLabel", "copiedText", "tokens", "wrapped",
        "copied",
    ] {
        assert!(parse_props(&without(field)).is_err(), "missing {field}");
    }
}

#[test]
fn props_reject_unknown_tones_bad_offsets_and_mismatched_text() {
    assert!(
        parse_props(&with_tokens(
            r#"[{"text":"let","tone":"hljs-keyword","start":0,"end":3},{"text":" x = 1","tone":"plain","start":3,"end":9}]"#
        )).is_err(),
        "unknown tone"
    );
    assert!(parse_props(&with_tokens(
        r#"[{"text":"let","tone":"plain","start":-1,"end":2},{"text":" x = 1","tone":"plain","start":2,"end":9}]"#
    )).is_err(), "negative offset");
    assert!(parse_props(&with_tokens(
        r#"[{"text":"let","tone":"plain","start":0.5,"end":3},{"text":" x = 1","tone":"plain","start":3,"end":9}]"#
    )).is_err(), "fractional offset");
    assert!(parse_props(&with_tokens(
        r#"[{"text":"let","tone":"plain","start":0,"end":4},{"text":" x = 1","tone":"plain","start":4,"end":9}]"#
    )).is_err(), "offset does not match text length");
    assert!(parse_props(&with_tokens(
        r#"[{"text":"let x","tone":"plain","start":0,"end":5}]"#
    )).is_err(), "concatenation differs from code");
    assert!(parse_props(&with_tokens(
        r#"[{"text":"let x = 1","tone":"plain","start":0,"end":9},{"text":"","tone":"plain","start":9,"end":9}]"#
    )).is_ok(), "an empty trailing token is harmless");
    assert!(parse_props(&with_tokens(
        r#"[{"text":"let","tone":"plain","start":0,"end":3,"extra":1},{"text":" x = 1","tone":"plain","start":3,"end":9}]"#
    )).is_err(), "unknown token field");
}

#[test]
fn a11y_tree_exposes_language_buttons_and_pressed_state_without_a_status_node() {
    let mut rt: Runtime<CodeBlockState> = app().headless_runtime(SIZE, Env::new(true, 1.0));
    rt.frame(0.0);
    let tree = rt.accessibility_json();
    assert_eq!(name(by_key(&tree, "code-block-language").unwrap()), "ts");
    assert_eq!(name(by_key(&tree, "code-block-code").unwrap()), CODE);
    assert_eq!(
        name(by_key(&tree, "code-block-wrap").unwrap()),
        "Toggle line wrapping"
    );
    assert_eq!(name(by_key(&tree, "code-block-copy").unwrap()), "Copy code");
    assert!(
        by_key(&tree, "code-block-wrap-icon").is_none(),
        "decorative wrap glyph is hidden"
    );
    assert!(
        by_key(&tree, "code-block-copy-icon").is_none(),
        "decorative copy glyph is hidden"
    );
    assert!(by_key(&tree, "code-block-status").is_none(), "no manual status node");

    let web = web_items(&rt);
    let wrap = web_by_test_id(&web, "code-block-wrap").expect("wrap button in web mirror");
    let copy = web_by_test_id(&web, "code-block-copy").expect("copy button in web mirror");
    let language = web_by_test_id(&web, "code-block-language").expect("language in web mirror");
    let body = web_by_test_id(&web, "code-block-code").expect("code in web mirror");
    assert_eq!(language.get("t").and_then(Value::as_str), Some("ts"));
    assert_eq!(body.get("t").and_then(Value::as_str), Some(CODE));
    assert_eq!(wrap.get("pr").and_then(Value::as_str), Some("false"));
    assert_eq!(wrap.get("k").and_then(Value::as_str), Some("button"));
    assert_eq!(copy.get("k").and_then(Value::as_str), Some("button"));
    assert!(copy.get("pr").is_none(), "copy is not a toggle");

    // Pressing wrap emits the strict intent and flips aria-pressed in the mirror.
    rt.click("code-block-wrap");
    rt.frame(DT);
    assert_eq!(rt.state.last, Some(action_detail("wrap")));
    let web = web_items(&rt);
    assert_eq!(
        web_by_test_id(&web, "code-block-wrap").unwrap().get("pr").and_then(Value::as_str),
        Some("true")
    );
    rt.click("code-block-copy");
    rt.frame(DT);
    assert_eq!(rt.state.last, Some(action_detail("copy")));
}

#[test]
fn token_spans_give_each_tone_a_distinct_aa_colour_in_both_themes() {
    let tones = [
        Tone::Plain,
        Tone::Keyword,
        Tone::String,
        Tone::Number,
        Tone::Comment,
        Tone::Title,
        Tone::Type,
        Tone::Attr,
        Tone::Literal,
        Tone::Punctuation,
        Tone::Meta,
        Tone::Variable,
    ];
    for dark in [false, true] {
        let t = Tokens::resolve(dark);
        let mut seen = Vec::new();
        for tone in tones {
            let color = tone.color(&t);
            assert!(
                t.contrast(color, t.code_bg()) >= 4.5,
                "tone {} on code-bg in dark={}: {:.2}",
                tone.id(),
                dark,
                t.contrast(color, t.code_bg())
            );
            assert!(!seen.contains(&color), "tone {} shares a colour", tone.id());
            seen.push(color);
        }
        assert!(
            t.contrast(t.text_secondary(), t.code_bg()) >= 4.5,
            "chrome language label on code-bg in dark={}: {:.2}",
            dark,
            t.contrast(t.text_secondary(), t.code_bg())
        );
        assert!(
            t.contrast(t.text_secondary(), t.code_bg()) >= 3.0,
            "icon-only glyph on code-bg (WCAG 1.4.11) in dark={}: {:.2}",
            dark,
            t.contrast(t.text_secondary(), t.code_bg())
        );
    }

    let p = props();
    let t = Tokens::resolve(true);
    let spans = code_spans(&p, &t);
    assert_eq!(spans.len(), p.tokens.len());
    for (span, token) in spans.iter().zip(&p.tokens) {
        assert_eq!((span.start, span.end), (token.start as u32, token.end as u32));
        assert_eq!(span.color, Some(token.tone.color(&t)));
    }
    // The web mirror carries the exact selectable code text.
    let mut rt: Runtime<CodeBlockState> = app().headless_runtime(SIZE, Env::new(true, 1.0));
    rt.frame(0.0);
    let web = web_items(&rt);
    let body = web_by_test_id(&web, "code-block-code").expect("code text in web mirror");
    assert_eq!(body.get("t").and_then(Value::as_str), Some(CODE));
    assert_eq!(body.get("f").and_then(Value::as_array).unwrap()[0].as_str(), Some("mono"));
}

#[test]
fn copied_announces_once_on_false_to_true_and_stays_silent_otherwise() {
    let mut rt: Runtime<CodeBlockState> = app().headless_runtime(SIZE, Env::new(true, 1.0));
    rt.frame(0.0);
    assert!(rt.take_announcements().is_empty(), "initial uncopied state is silent");

    let mut next = props();
    next.copied = true;
    rt.update(|s, tx| s.apply_and_announce(next.clone(), tx));
    rt.frame(DT);
    assert_eq!(
        rt.take_announcements(),
        vec![("Copied".to_owned(), LiveRegion::Polite)],
        "copied announces once"
    );

    // Repeated copied frames and prop updates stay silent.
    rt.frame(DT);
    assert!(rt.take_announcements().is_empty());
    rt.update(|s, tx| s.apply_and_announce(next.clone(), tx));
    assert!(rt.take_announcements().is_empty());

    // Clearing copied and copying again announces a second time.
    let mut reset = next.clone();
    reset.copied = false;
    rt.update(|s, tx| s.apply_and_announce(reset, tx));
    assert!(rt.take_announcements().is_empty(), "reset is silent");
    rt.update(|s, tx| s.apply_and_announce(next, tx));
    assert_eq!(rt.take_announcements(), vec![("Copied".to_owned(), LiveRegion::Polite)]);

    // An island mounting already copied announces once on mount.
    let mut initial = props();
    initial.copied = true;
    let mut mounted: Runtime<CodeBlockState> = rune::AppSpec::without_init("OpenChat", SIZE, view)
        .with_state(CodeBlockState::from_props(initial))
        .headless_runtime(SIZE, Env::new(true, 1.0));
    mounted.frame(0.0);
    assert_eq!(mounted.take_announcements(), vec![("Copied".to_owned(), LiveRegion::Polite)]);
    mounted.frame(DT);
    assert!(mounted.take_announcements().is_empty());
}

#[test]
fn tab_reaches_overflowing_code_and_keys_scroll_the_viewport() {
    use rune::{Key, KeyEvent, Mods};

    let code = (0..80)
        .map(|i| format!("line {i}: const answer: number = {i}"))
        .collect::<Vec<_>>()
        .join("\n");
    let seat = seat_height(&code, false);
    assert_eq!(seat, CHROME_H + CARD_BORDER + VIEWPORT_CAP + FOCUS_RING);
    let mut rt: Runtime<CodeBlockState> =
        app_with(&code, false).headless_runtime((SIZE.0, seat), Env::new(true, 1.0));
    rt.set_tab_visits_controls(true);
    rt.frame(0.0);

    assert_eq!(elem(&rt, "code-block-viewport").rect[3], VIEWPORT_CAP);
    let (max_x, max_y) = rt.scroll_max_f64("code-block-viewport").expect("viewport scrolls");
    assert!(max_y > 0.0, "80 lines overflow the 288 pt cap");
    assert_eq!(rt.scroll_offset_f64("code-block-viewport").unwrap().1, 0.0);

    // Tab cycles the wrap button, copy button, then the focusable scroll viewport.
    rt.key(KeyEvent { key: Key::Tab, mods: Mods::default() });
    rt.frame(DT);
    assert!(elem(&rt, "code-block-wrap").focused);
    rt.key(KeyEvent { key: Key::Tab, mods: Mods::default() });
    rt.frame(DT);
    assert!(elem(&rt, "code-block-copy").focused);
    rt.key(KeyEvent { key: Key::Tab, mods: Mods::default() });
    rt.frame(DT);
    let focused = elem(&rt, "code-block-viewport");
    assert!(focused.focused && focused.focus_visible, "Tab focuses the viewport with a visible ring");

    rt.key(KeyEvent { key: Key::Down, mods: Mods::default() });
    rt.frame(DT);
    let after_down = rt.scroll_offset_f64("code-block-viewport").unwrap().1;
    assert!(after_down > 0.0, "Down scrolls the focused viewport");
    rt.key(KeyEvent { key: Key::PageDown, mods: Mods::default() });
    rt.frame(DT);
    let after_page = rt.scroll_offset_f64("code-block-viewport").unwrap().1;
    assert!(after_page > after_down, "PageDown scrolls further");
    assert!(after_page <= max_y + 1.0);
    assert_eq!(max_x, 0.0, "no unexpected horizontal overflow");
}

#[test]
fn wrapped_long_token_has_no_horizontal_overflow() {
    let code = format!("const url = \"{}\"", "x".repeat(4_000));
    let seat = seat_height(&code, true);
    let mut rt: Runtime<CodeBlockState> =
        app_with(&code, true).headless_runtime((SIZE.0, seat), Env::new(true, 1.0));
    rt.frame(0.0);

    let (max_x, max_y) = rt.scroll_max_f64("code-block-viewport").expect("viewport scrolls");
    assert_eq!(max_x, 0.0, "wrap_anywhere removes horizontal overflow");
    assert!(max_y > 0.0, "the long token wraps into multiple lines");
    let body = elem(&rt, "code-block-code");
    assert!(body.rect[0] >= 0.0 && body.rect[0] + body.rect[2] <= f32::from(SIZE.0));
    let web = web_items(&rt);
    let wrap = web_by_test_id(&web, "code-block-wrap").unwrap();
    assert_eq!(wrap.get("pr").and_then(Value::as_str), Some("true"));
}

#[test]
fn seat_bounds_hold_chrome_viewport_and_focus_rings_in_both_states() {
    use rune::{Key, KeyEvent, Mods};

    for wrapped in [false, true] {
        let code = "const answer: number = 42";
        let seat = seat_height(code, wrapped);
        assert_eq!(seat, CHROME_H + CARD_BORDER + CODE_PAD_Y + LINE_H + FOCUS_RING);
        let mut rt: Runtime<CodeBlockState> = app_with(code, wrapped)
            .headless_runtime((SIZE.0, seat), Env::new(true, 1.0));
        rt.set_tab_visits_controls(true);
        rt.frame(0.0);

        let card = elem(&rt, "code-block-card");
        let chrome = elem(&rt, "code-block-chrome");
        let viewport = elem(&rt, "code-block-viewport");
        assert_eq!(card.rect[3] + FOCUS_RING, f32::from(seat), "card leaves room for focus rings");
        assert_eq!(chrome.rect[3], CHROME_H);
        assert_eq!(viewport.rect[3], CODE_PAD_Y + LINE_H);
        assert!(viewport.rect[1] + viewport.rect[3] <= card.rect[1] + card.rect[3]);
        assert!(viewport.rect[3] <= VIEWPORT_CAP);

        for key in ["code-block-wrap", "code-block-copy"] {
            let btn = elem(&rt, key);
            assert!(btn.focusable, "{key} is focusable");
            assert!(btn.rect[1] >= card.rect[1] && btn.rect[1] + btn.rect[3] <= chrome.rect[1] + chrome.rect[3]);
            rt.key(KeyEvent { key: Key::Tab, mods: Mods::default() });
            rt.frame(DT);
            assert!(elem(&rt, key).focus_visible, "{key} shows a visible focus ring");
        }
        rt.key(KeyEvent { key: Key::Tab, mods: Mods::default() });
        rt.frame(DT);
        assert!(elem(&rt, "code-block-viewport").focus_visible, "viewport shows a visible focus ring");
    }
}

#[test]
fn wrapped_seat_matches_host_ceiling_formula_and_has_no_dead_gap() {
    // The host's `codeBlockSeat` in apps/web/src/render/CodeBlock.tsx:
    // 33 + min(288, 24 + display_lines * 20) + 4.
    let host_seat = |lines: usize| {
        CHROME_H + CARD_BORDER + (CODE_PAD_Y + lines as f32 * LINE_H).min(VIEWPORT_CAP) + FOCUS_RING
    };
    let cases = [
        (vec!["a".repeat(65); 10], 20, 288.0, 325.0),
        (vec!["b".repeat(70); 3], 6, 144.0, 181.0),
        (vec!["c".repeat(4_000)], 63, 288.0, 325.0),
        (vec!["d".repeat(64); 10], 10, 224.0, 261.0),
    ];
    for (lines_of_code, expected_lines, expected_viewport, expected_seat) in cases {
        let code = lines_of_code.join("\n");
        assert_eq!(display_lines(&code, true), expected_lines);
        assert_eq!(viewport_height(&code, true), expected_viewport);
        assert_eq!(seat_height(&code, true), expected_seat);
        assert_eq!(seat_height(&code, true), host_seat(display_lines(&code, true)));
        assert_eq!(expected_seat, 33.0 + expected_viewport + 4.0);
    }

    // The non-multiple-of-64 seat fills chrome + viewport with no dead gap.
    let code = vec!["a".repeat(65); 10].join("\n");
    let seat = seat_height(&code, true);
    assert_eq!(seat, 325.0);
    let mut rt: Runtime<CodeBlockState> =
        app_with(&code, true).headless_runtime((SIZE.0, seat), Env::new(true, 1.0));
    rt.frame(0.0);

    let card = elem(&rt, "code-block-card");
    let chrome = elem(&rt, "code-block-chrome");
    let viewport = elem(&rt, "code-block-viewport");
    assert_eq!(card.rect[1] + card.rect[3] + FOCUS_RING, seat, "no dead gap below the card");
    assert_eq!(chrome.rect[3], CHROME_H);
    assert_eq!(viewport.rect[3], VIEWPORT_CAP, "capped viewport fills the wrapped seat");
    assert_eq!(chrome.rect[3] + viewport.rect[3] + CARD_BORDER, card.rect[3]);
}
