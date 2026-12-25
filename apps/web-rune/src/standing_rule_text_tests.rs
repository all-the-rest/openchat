//! Headless tests for the `openchat-standing-rule-text` Rune island (#165, #261).

use super::*;
use rune::{Env, Key, KeyEvent, Mods, Runtime};

const DT: f64 = 1.0 / 60.0;
/// Narrowest approval / permission card column at a 320 px viewport:
/// 320 - 2*12 (page) - 2*12 (card p-3) - 2 (border) = 270 pt.
const WIDTH: f32 = 270.0;
const TEXT: &str = "Always allow: bash on notes.md";

/// The longest real string from `approvals.standingRuleNote` (en), used with
/// `fallback` in `StandingRuleText`.
const NOTE_EN: &str = "On hosts that create standing rules from requests, Allow always also creates one: the host derives the pattern from this exact request (tool, server and resource), so matching actions may run without asking again. Where derivation is impossible there (code tools, empty or over-long resources, host failure), Allow always acts as allow once. When no resources are shown for this request, whether a rule was created is not visible here — review the created rules afterwards in Settings under Custom rules.";
/// The longest real string from `approvals.standingRuleNote` (de).
const NOTE_DE: &str = "Auf Hosts, die dauerhafte Regeln aus Anfragen erstellen, erstellt „Immer erlauben“ ebenfalls eine: Der Host leitet das Muster aus genau dieser Anfrage ab (Tool, Server und Ressource), sodass übereinstimmende Aktionen möglicherweise ohne erneute Nachfrage ausgeführt werden. Wo die Ableitung dort unmöglich ist (Code-Tools, leere oder zu lange Ressourcen, Host-Fehler), wirkt „Immer erlauben“ als „Einmal erlauben“. Werden für diese Anfrage keine Ressourcen gezeigt, ist hier nicht sichtbar, ob eine Regel erstellt wurde — prüfe die erstellten Regeln danach in den Einstellungen unter „Eigene Regeln“.";
/// `approvals.standingRuleResource` (de), the longest caveat line.
const RESOURCE_DE: &str = "„Immer erlauben“ wirkt für diese Anfrage wie „Einmal erlauben“ — die Ressource, aus der diese Regel abgeleitet würde, ist leer oder zu lang.";
/// `approvals.standingRuleCode` (de).
const CODE_DE: &str = "„Immer erlauben“ wirkt für diese Anfrage wie „Einmal erlauben“ — für Code-Tools wird keine dauerhafte Regel erstellt.";

/// Mirrors `standingRuleSeat` in `StandingRuleText.tsx`: 32 conservative
/// columns (~8 pt per glyph at 12 pt in the narrowest card column), 16 pt per
/// `text-xs-line` + 4 pt slack, 20..=320 pt.
fn host_seat(text: &str) -> i32 {
    let lines = (text.chars().count() as i32 + 31) / 32;
    (16 * lines + 4).clamp(MIN_SEAT, MAX_SEAT)
}

fn props_json() -> String {
    r#"{
        "text": "Always allow: bash on notes.md",
        "seat": 36
    }"#
    .to_owned()
}

fn elem(rt: &Runtime<StandingRuleTextState>, key: &str) -> rune::ElementInfo {
    rt.elements()
        .into_iter()
        .find(|el| el.key.as_deref() == Some(key))
        .unwrap_or_else(|| panic!("no live element keyed {key}"))
}

fn runtime(props: StandingRuleTextProps, dark: bool) -> Runtime<StandingRuleTextState> {
    let size = (WIDTH, props.seat as f32);
    let mut rt = rune::AppSpec::without_init("OpenChat", size, view)
        .with_state(StandingRuleTextState::from_props(props))
        .headless_runtime(size, Env::new(dark, 1.0));
    rt.frame(0.0);
    rt
}

/// Rune derives the canvas clear colour from the root fill; a translucent root
/// would clear an unpainted seat to opaque black.
fn assert_opaque_clear(rt: &Runtime<StandingRuleTextState>, expected: Color, context: &str) {
    assert_eq!(expected.a, 1.0, "expected fill must be opaque ({context})");
    let clear = rt.clear_color();
    assert!((clear[3] - 1.0).abs() < 1e-6, "canvas clear is opaque ({context})");
    // `Color` is linear sRGB; `clear_color()` reports sRGB-encoded channels.
    let hex = expected.hex();
    let srgb = [1, 3, 5].map(|i| u8::from_str_radix(&hex[i..i + 2], 16).unwrap() as f32 / 255.0);
    for (i, got) in clear[..3].iter().enumerate() {
        assert!(
            (got - srgb[i]).abs() < 1e-5,
            "clear color ({context}): clear={clear:?} expected=#{} ({expected:?})",
            &hex[..7]
        );
    }
}

fn assert_inside_seat(rt: &Runtime<StandingRuleTextState>, seat: i32, context: &str) {
    for element in rt.elements() {
        let key = element.key.unwrap_or_default();
        assert!(
            element.rect[0] >= 0.0 && element.rect[0] + element.rect[2] <= WIDTH,
            "{key} has no horizontal overflow inside {WIDTH}pt ({context})"
        );
        assert!(
            element.rect[1] >= 0.0 && element.rect[1] + element.rect[3] <= seat as f32,
            "{key} fits the {seat}pt seat ({context}): {:?}",
            element.rect
        );
    }
}

#[test]
fn parse_props_requires_exact_text_and_seat() {
    let base = props_json();
    let parsed = parse_props(&base).unwrap();
    assert_eq!(parsed.text, TEXT);
    assert_eq!(parsed.seat, 36);

    let replace = |from: &str, to: &str| base.replace(from, to);
    for seat in [MIN_SEAT, 20, 36, 164, 308, MAX_SEAT] {
        let json = replace("\"seat\": 36", &format!("\"seat\": {seat}"));
        assert_eq!(parse_props(&json).unwrap().seat, seat);
    }
    assert_eq!(
        parse_props(&replace(
            "\"text\": \"Always allow: bash on notes.md\"",
            "\"text\": \"Immer erlauben: bash für notes.md\""
        ))
        .unwrap()
        .text,
        "Immer erlauben: bash für notes.md"
    );
    let long = "X".repeat(4_000);
    assert_eq!(
        parse_props(&replace(
            "\"text\": \"Always allow: bash on notes.md\"",
            &format!("\"text\": \"{long}\"")
        ))
        .unwrap()
        .text,
        long
    );

    for (json, expected) in [
        ("{".to_owned(), "invalid props JSON"),
        ("[]".to_owned(), "must be an object"),
        ("{}".to_owned(), "string `text`"),
        (replace("\"text\": \"Always allow: bash on notes.md\"", "\"text\": \"\""), "non-empty `text`"),
        (replace("\"text\": \"Always allow: bash on notes.md\"", "\"text\": \"   \""), "non-empty `text`"),
        (replace("\"text\": \"Always allow: bash on notes.md\"", "\"text\": 7"), "string `text`"),
        (replace("\"text\": \"Always allow: bash on notes.md\",", ""), "string `text`"),
        (replace("\"seat\": 36", "\"seat\": 19"), "20..=320"),
        (replace("\"seat\": 36", "\"seat\": 321"), "20..=320"),
        (replace("\"seat\": 36", "\"seat\": 0"), "20..=320"),
        (replace("\"seat\": 36", "\"seat\": -20"), "20..=320"),
        (replace("\"seat\": 36", "\"seat\": 36.5"), "20..=320"),
        (replace("\"seat\": 36", "\"seat\": \"36\""), "20..=320"),
        (replace("\"seat\": 36", "\"seat\": null"), "20..=320"),
        (replace("\"seat\": 36", "\"seat\": true"), "20..=320"),
        (replace("\"seat\": 36", "\"seat\": 36, \"id\": \"note-1\""), "exactly text and seat"),
        (replace("\"seat\": 36", "\"seat\": 36, \"credential\": \"secret\""), "exactly text and seat"),
        (replace("\"seat\": 36", "\"seat\": 36, \"testId\": \"approval-standing-rule\""), "exactly text and seat"),
        (base.replace(",\n        \"seat\": 36", ""), "20..=320"),
    ] {
        let err = parse_props(&json).expect_err(&format!("should reject: {json}"));
        assert!(
            err.contains(expected),
            "error `{err}` should mention `{expected}` for `{json}`"
        );
    }
}

#[test]
fn a11y_mirror_is_pruned_and_adds_no_tab_stops() {
    for seat in [MIN_SEAT, 36, MAX_SEAT] {
        for dark in [false, true] {
            let mut props = parse_props(&props_json()).unwrap();
            props.seat = seat;
            let mut rt = runtime(props, dark);
            rt.set_tab_visits_controls(true);

            let raw = rt.a11y_json();
            let entries: Vec<Value> =
                rune_json::parse_owned(&raw).expect("a11y_json is valid").into_array().expect("array");
            assert!(entries.is_empty(), "a11y-hidden island leaks into mirror: {raw}");
            assert!(!raw.contains(TEXT), "the host span owns the standing-rule text");
            let tree = rt.accessibility_json();
            assert!(
                !tree.to_string().contains("standing-rule-text"),
                "a11y tree must not contain the island: {tree}"
            );
            assert_eq!(elem(&rt, "standing-rule-text").label, None);
            assert_eq!(
                elem(&rt, "standing-rule-text").test_id.as_deref(),
                Some("standing-rule-text")
            );
            assert_eq!(elem(&rt, "standing-rule-text-message").text.as_deref(), Some(TEXT));

            for _ in 0..3 {
                rt.key(KeyEvent { key: Key::Tab, mods: Mods::default() });
                rt.frame(DT);
            }
            assert!(
                rt.elements().iter().all(|el| !el.focusable && !el.focused),
                "focus stays on the host (seat={seat}, dark={dark})"
            );
        }
    }
}

#[test]
fn clear_color_is_opaque_and_ink_reaches_aa_in_both_themes() {
    for dark in [false, true] {
        let t = Tokens::resolve(dark);
        let background = fill(&t);
        let ink = text_ink(&t);
        assert_eq!(background.a, 1.0, "card fill is opaque in dark={dark}");
        assert_eq!(ink.a, 1.0, "ink is opaque in dark={dark}");
        assert!(
            t.contrast(ink, background) >= MIN_TEXT_CONTRAST,
            "12 px standing-rule ink on the real clear colour (dark={dark}): {:.2}",
            t.contrast(ink, background)
        );
        // Why the island darkens `text_muted` instead of using it directly.
        assert!(t.contrast(t.text_muted(), background) < MIN_TEXT_CONTRAST);

        for seat in [MIN_SEAT, 36, 164, MAX_SEAT] {
            let mut props = parse_props(&props_json()).unwrap();
            props.seat = seat;
            let rt = runtime(props, dark);
            let root = elem(&rt, "standing-rule-text");
            assert_eq!(root.fill, background, "root fill in dark={dark}, seat={seat}");
            assert_eq!(root.effective_fill, Some(background));
            assert_eq!(elem(&rt, "standing-rule-text-message").text_color, Some(ink));
            assert_opaque_clear(&rt, background, &format!("dark={dark}, seat={seat}"));
        }
    }
}

#[test]
fn short_line_uses_text_xs_and_fits_its_seat() {
    for dark in [false, true] {
        let props = parse_props(&props_json()).unwrap();
        assert_eq!(host_seat(&props.text), MIN_SEAT);
        let rt = runtime(props.clone(), dark);
        assert_eq!(elem(&rt, "standing-rule-text").rect, [0.0, 0.0, WIDTH, 36.0]);
        let label = elem(&rt, "standing-rule-text-message");
        let font = label.text_style.clone().expect("text style");
        assert_eq!((font.size, font.weight, font.line_height), (12.0, 400.0, 16.0));
        assert_eq!(label.text.as_deref(), Some(TEXT));
        assert_inside_seat(&rt, 36, &format!("short line, dark={dark}"));
        assert_eq!(rt.scroll_max_f64("standing-rule-text-message"), None);
        assert_eq!(rt.scroll_max_f64("standing-rule-text"), None);
    }
}

#[test]
fn longest_real_en_de_strings_fit_their_host_seats_without_scrolling() {
    let exact = format!(
        "Always allow: {} on {}",
        "mcp__filesystem__write_file",
        "x".repeat(256)
    );
    let cases = [
        ("en note", NOTE_EN),
        ("de note", NOTE_DE),
        ("de resource caveat", RESOURCE_DE),
        ("de code caveat", CODE_DE),
        ("exact with 256-char resource", &exact),
    ];
    for (name, text) in cases {
        let seat = host_seat(text);
        assert!((MIN_SEAT..=MAX_SEAT).contains(&seat), "{name} seat {seat} in bounds");
        for dark in [false, true] {
            let props = StandingRuleTextProps { text: text.to_owned(), seat };
            let rt = runtime(props, dark);
            assert_eq!(
                elem(&rt, "standing-rule-text").rect,
                [0.0, 0.0, WIDTH, seat as f32],
                "{name}, dark={dark}"
            );
            assert_eq!(
                elem(&rt, "standing-rule-text-message").text.as_deref(),
                Some(text),
                "{name}, dark={dark}"
            );
            assert_inside_seat(&rt, seat, &format!("{name}, dark={dark}"));
            assert_eq!(
                rt.scroll_max_f64("standing-rule-text-message"),
                None,
                "no pointer-only scroll viewport inside aria-hidden ({name}, dark={dark})"
            );
            assert_eq!(rt.scroll_max_f64("standing-rule-text"), None);
            assert_opaque_clear(&rt, fill(&Tokens::resolve(dark)), &format!("{name}, dark={dark}"));
        }
    }
}

#[test]
fn seat_bounds_hold_every_seat_in_both_themes() {
    for dark in [false, true] {
        for seat in [MIN_SEAT, 20, 36, 164, 308, MAX_SEAT] {
            let mut props = parse_props(&props_json()).unwrap();
            props.seat = seat;
            let rt = runtime(props, dark);
            assert_eq!(elem(&rt, "standing-rule-text").rect, [0.0, 0.0, WIDTH, seat as f32]);
            assert_opaque_clear(
                &rt,
                fill(&Tokens::resolve(dark)),
                &format!("seat={seat}, dark={dark}"),
            );
            assert_inside_seat(&rt, seat, &format!("seat={seat}, dark={dark}"));
        }
    }
}
