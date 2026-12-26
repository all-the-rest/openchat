//! Headless tests for the `openchat-request-age` Rune island (#165, #261).

use super::*;
use rune::{Env, Key, KeyEvent, Mods, Runtime};

const DT: f64 = 1.0 / 60.0;
/// Narrowest approval queue card text column at a 320 px viewport:
/// 320 - 2*16 (page px-4) - 2*12 (card p-3) - 2 (border) = 262 pt.
const WIDTH: f32 = 262.0;
const TEXT: &str = "Requested 5 minutes ago";

/// Longest real strings from `apps/web/src/locales/{en,de}/messages.po`
/// `approvals.requestAge`, `approvals.requestExpires` and
/// `approvals.requestExpired` with worst-case `Intl.RelativeTimeFormat`
/// (`numeric: "auto"`) values: "59 minutes ago" / "in 59 minutes" (en),
/// "vor 59 Sekunden" / "in 59 Sekunden" (de). Joined with " · ".
const EN_AGE: &str = "Requested 59 minutes ago";
const EN_EXPIRES: &str = "Expires in 59 minutes";
const EN_EXPIRED: &str = "Expired";
const DE_AGE: &str = "Angefragt vor 59 Sekunden";
const DE_EXPIRES: &str = "Läuft ab in 59 Sekunden";
const DE_EXPIRED: &str = "Abgelaufen";

/// Mirrors `requestAgeSeat` in `RequestAge.tsx`: 30 conservative columns
/// (~8.7 pt per glyph at 12 pt in the 262 pt queue-card column), 16 pt per
/// `text-xs-line` + 4 pt slack, 20..=320 pt.
fn host_seat(text: &str) -> i32 {
    let lines = (text.chars().count() as i32 + 29) / 30;
    (16 * lines + 4).clamp(MIN_SEAT, MAX_SEAT)
}

fn props_json() -> String {
    format!(r#"{{"text": "{TEXT}", "seat": 20}}"#)
}

fn elem(rt: &Runtime<RequestAgeState>, key: &str) -> rune::ElementInfo {
    rt.elements()
        .into_iter()
        .find(|el| el.key.as_deref() == Some(key))
        .unwrap_or_else(|| panic!("no live element keyed {key}"))
}

fn runtime(props: RequestAgeProps, dark: bool) -> Runtime<RequestAgeState> {
    let size = (WIDTH, props.seat as f32);
    let mut rt = rune::AppSpec::without_init("OpenChat", size, view)
        .with_state(RequestAgeState::from_props(props))
        .headless_runtime(size, Env::new(dark, 1.0));
    rt.frame(0.0);
    rt
}

/// Rune derives the canvas clear colour from the root fill; a translucent root
/// would clear an unpainted seat to opaque black.
fn assert_opaque_clear(rt: &Runtime<RequestAgeState>, expected: Color, context: &str) {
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

fn assert_inside_seat(rt: &Runtime<RequestAgeState>, seat: i32, context: &str) {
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
    assert_eq!(parsed.seat, 20);

    let replace = |from: &str, to: &str| base.replace(from, to);
    let text_json = format!("\"{TEXT}\"");
    for seat in [MIN_SEAT, 20, 36, 164, 308, MAX_SEAT] {
        let json = replace("\"seat\": 20", &format!("\"seat\": {seat}"));
        assert_eq!(parse_props(&json).unwrap().seat, seat);
    }
    assert_eq!(
        parse_props(&replace(TEXT, "Angefragt vor 59 Sekunden · Läuft ab in 59 Sekunden"))
            .unwrap()
            .text,
        "Angefragt vor 59 Sekunden · Läuft ab in 59 Sekunden"
    );
    let long = "X".repeat(4_000);
    assert_eq!(
        parse_props(&replace(TEXT, &long)).unwrap().text,
        long
    );

    for (json, expected) in [
        ("{".to_owned(), "invalid props JSON"),
        ("[]".to_owned(), "must be an object"),
        ("{}".to_owned(), "string `text`"),
        (replace(&text_json, "\"\""), "non-empty `text`"),
        (replace(&text_json, "\"   \""), "non-empty `text`"),
        (replace(&text_json, "7"), "string `text`"),
        (replace(&format!("\"text\": \"{TEXT}\","), ""), "string `text`"),
        (replace("\"seat\": 20", "\"seat\": 19"), "20..=320"),
        (replace("\"seat\": 20", "\"seat\": 321"), "20..=320"),
        (replace("\"seat\": 20", "\"seat\": 0"), "20..=320"),
        (replace("\"seat\": 20", "\"seat\": -20"), "20..=320"),
        (replace("\"seat\": 20", "\"seat\": 20.5"), "20..=320"),
        (replace("\"seat\": 20", "\"seat\": \"20\""), "20..=320"),
        (replace("\"seat\": 20", "\"seat\": null"), "20..=320"),
        (replace("\"seat\": 20", "\"seat\": true"), "20..=320"),
        (replace("\"seat\": 20", "\"seat\": 20, \"id\": \"per_1\""), "exactly text and seat"),
        (replace("\"seat\": 20", "\"seat\": 20, \"credential\": \"secret\""), "exactly text and seat"),
        (replace("\"seat\": 20", "\"seat\": 20, \"testId\": \"approval-request-age\""), "exactly text and seat"),
        (base.replace(", \"seat\": 20", ""), "20..=320"),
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
            assert!(!raw.contains(TEXT), "the host <p> owns the age/expiry text");
            let tree = rt.accessibility_json();
            assert!(
                !tree.to_string().contains("request-age"),
                "a11y tree must not contain the island: {tree}"
            );
            assert_eq!(elem(&rt, "request-age").label, None);
            assert_eq!(
                elem(&rt, "request-age").test_id.as_deref(),
                Some("request-age")
            );
            assert_eq!(elem(&rt, "request-age-text").text.as_deref(), Some(TEXT));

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
            "12 px request age ink on the real clear colour (dark={dark}): {:.2}",
            t.contrast(ink, background)
        );
        // Why the island darkens `text_muted` instead of using it directly.
        assert!(t.contrast(t.text_muted(), background) < MIN_TEXT_CONTRAST);

        for seat in [MIN_SEAT, 20, 36, 164, 308, MAX_SEAT] {
            let mut props = parse_props(&props_json()).unwrap();
            props.seat = seat;
            let rt = runtime(props, dark);
            let root = elem(&rt, "request-age");
            assert_eq!(root.fill, background, "root fill in dark={dark}, seat={seat}");
            assert_eq!(root.effective_fill, Some(background));
            assert_eq!(elem(&rt, "request-age-text").text_color, Some(ink));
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
        assert_eq!(elem(&rt, "request-age").rect, [0.0, 0.0, WIDTH, 20.0]);
        let label = elem(&rt, "request-age-text");
        let font = label.text_style.clone().expect("text style");
        assert_eq!((font.size, font.weight, font.line_height), (12.0, 400.0, 16.0));
        assert_eq!(label.text.as_deref(), Some(TEXT));
        assert_inside_seat(&rt, 20, &format!("short line, dark={dark}"));
        assert_eq!(rt.scroll_max_f64("request-age-text"), None);
        assert_eq!(rt.scroll_max_f64("request-age"), None);
    }
}

#[test]
fn longest_real_en_de_strings_fit_their_host_seats_without_scrolling() {
    let cases = [
        ("en age", EN_AGE),
        ("en expires", EN_EXPIRES),
        ("en expired", EN_EXPIRED),
        ("en age + expires", &format!("{EN_AGE} · {EN_EXPIRES}")),
        ("en age + expired", &format!("{EN_AGE} · {EN_EXPIRED}")),
        ("de age", DE_AGE),
        ("de expires", DE_EXPIRES),
        ("de expired", DE_EXPIRED),
        ("de age + expires", &format!("{DE_AGE} · {DE_EXPIRES}")),
        ("de age + expired", &format!("{DE_AGE} · {DE_EXPIRED}")),
    ];
    for (name, text) in cases {
        let seat = host_seat(text);
        assert!((MIN_SEAT..=MAX_SEAT).contains(&seat), "{name} seat {seat} in bounds");
        for dark in [false, true] {
            let props = RequestAgeProps { text: text.to_owned(), seat };
            let rt = runtime(props, dark);
            assert_eq!(
                elem(&rt, "request-age").rect,
                [0.0, 0.0, WIDTH, seat as f32],
                "{name}, dark={dark}"
            );
            assert_eq!(
                elem(&rt, "request-age-text").text.as_deref(),
                Some(text),
                "{name}, dark={dark}"
            );
            assert_inside_seat(&rt, seat, &format!("{name}, dark={dark}"));
            assert_eq!(
                rt.scroll_max_f64("request-age-text"),
                None,
                "no pointer-only scroll viewport inside aria-hidden ({name}, dark={dark})"
            );
            assert_eq!(rt.scroll_max_f64("request-age"), None);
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
            assert_eq!(elem(&rt, "request-age").rect, [0.0, 0.0, WIDTH, seat as f32]);
            assert_opaque_clear(
                &rt,
                fill(&Tokens::resolve(dark)),
                &format!("seat={seat}, dark={dark}"),
            );
            assert_inside_seat(&rt, seat, &format!("seat={seat}, dark={dark}"));
        }
    }
}
