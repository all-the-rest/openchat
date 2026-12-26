//! Headless tests for the `openchat-connection-notice` Rune island (#165, #261).

use super::*;
use rune::{Env, Key, KeyEvent, Mods, Runtime};

const DT: f64 = 1.0 / 60.0;
const WIDTH: f32 = 390.0;
const TEXT: &str = "Connection lost — reconnecting…";

/// Mirrors `connectionNoticeSeat(text, coarse, signInAction)` in
/// `ConnectionNotice.tsx`: 15 conservative columns beside the dismiss
/// action (10 beside the wider header-mode sign-in action, whose text
/// column is narrower), 20 pt per `text-sm` line + 18 pt
/// host vertical padding/border allowance, floored at 40 pt fine /
/// 48 pt coarse, capped at 300 pt.
fn host_seat(text: &str, coarse: bool, sign_in_action: bool) -> i32 {
    let columns = if sign_in_action { 10 } else { 15 };
    let lines = (text.chars().count() + columns - 1) / columns;
    (20 * (lines.max(1) as i32) + 18).max(if coarse { 48 } else { 40 }).min(MAX_SEAT)
}

fn props_json() -> String {
    r#"{"text":"Connection lost — reconnecting…","tone":"warning","seat":58}"#.to_owned()
}

fn elem(rt: &Runtime<ConnectionNoticeState>, key: &str) -> rune::ElementInfo {
    rt.elements().into_iter().find(|el| el.key.as_deref() == Some(key))
        .unwrap_or_else(|| panic!("no live element keyed {key}"))
}

fn runtime(props: ConnectionNoticeProps, dark: bool) -> Runtime<ConnectionNoticeState> {
    runtime_at(props, dark, WIDTH)
}

fn runtime_at(
    props: ConnectionNoticeProps,
    dark: bool,
    width: f32,
) -> Runtime<ConnectionNoticeState> {
    let size = (width, props.seat as f32);
    let mut rt = rune::AppSpec::without_init("OpenChat", size, view)
        .with_state(ConnectionNoticeState::from_props(props))
        .headless_runtime(size, Env::new(dark, 1.0));
    rt.frame(0.0);
    rt
}

/// Rune derives the canvas clear colour from the root fill; a translucent root
/// would clear an unpainted seat to opaque black.
fn assert_opaque_clear(rt: &Runtime<ConnectionNoticeState>, expected: Color, context: &str) {
    assert_eq!(expected.a, 1.0, "expected fill must be opaque ({context})");
    let clear = rt.clear_color();
    assert!((clear[3] - 1.0).abs() < 1e-6, "canvas clear is opaque ({context})");
    // `Color` is linear sRGB; `clear_color()` reports sRGB-encoded channels.
    let hex = expected.hex();
    let srgb = [1, 3, 5].map(|i| u8::from_str_radix(&hex[i..i + 2], 16).unwrap() as f32 / 255.0);
    for (i, got) in clear[..3].iter().enumerate() {
        assert!((got - srgb[i]).abs() < 1e-5,
            "clear color ({context}): clear={clear:?} expected=#{} ({expected:?})", &hex[..7]);
    }
}

fn assert_inside_seat(rt: &Runtime<ConnectionNoticeState>, seat: i32, context: &str) {
    for element in rt.elements() {
        let key = element.key.unwrap_or_default();
        assert!(element.rect[0] >= 0.0 && element.rect[0] + element.rect[2] <= WIDTH,
            "{key} has no horizontal overflow inside 390pt ({context})");
        assert!(element.rect[1] >= 0.0 && element.rect[1] + element.rect[3] <= seat as f32,
            "{key} fits the {seat}pt seat ({context})");
    }
}

#[test]
fn parse_props_requires_exact_text_tone_and_seat() {
    let base = props_json();
    let parsed = parse_props(&base).unwrap();
    assert_eq!(parsed, ConnectionNoticeProps {
        text: TEXT.to_owned(), tone: Tone::Warning, seat: 58,
    });
    let replace = |from: &str, to: &str| base.replace(from, to);
    let quoted = format!("\"{TEXT}\"");
    for tone in ["warning", "success"] {
        assert_eq!(
            parse_props(&replace("\"warning\"", &format!("\"{tone}\""))).unwrap().tone,
            Tone::parse(tone).unwrap()
        );
    }
    for seat in [MIN_SEAT, 40, 48, 58, 78, 164, 300, MAX_SEAT] {
        assert_eq!(parse_props(&replace("\"seat\":58", &format!("\"seat\":{seat}"))).unwrap().seat, seat);
    }
    assert_eq!(parse_props(&replace(&quoted, "\"Wieder verbunden\"")).unwrap().text, "Wieder verbunden");
    let long = "X".repeat(4_000);
    assert_eq!(parse_props(&replace(&quoted, &format!("\"{long}\""))).unwrap().text, long);

    for (json, expected) in [
        ("{".to_owned(), "invalid props JSON"),
        ("[]".to_owned(), "must be an object"),
        ("{}".to_owned(), "string `text`"),
        (replace(&quoted, "\"\""), "non-empty `text`"),
        (replace(&quoted, "\"   \""), "non-empty `text`"),
        (replace(&quoted, "7"), "string `text`"),
        (replace(&format!("\"text\":{quoted},"), ""), "string `text`"),
        (replace("\"warning\"", "\"error\""), "`tone`"),
        (replace("\"warning\"", "\"WARNING\""), "`tone`"),
        (replace("\"tone\":\"warning\"", "\"tone\":1"), "string `tone`"),
        (replace("\"tone\":\"warning\",", ""), "`tone`"),
        (replace("\"seat\":58", "\"seat\":39"), "40..=300"),
        (replace("\"seat\":58", "\"seat\":301"), "40..=300"),
        (replace("\"seat\":58", "\"seat\":0"), "40..=300"),
        (replace("\"seat\":58", "\"seat\":-58"), "40..=300"),
        (replace("\"seat\":58", "\"seat\":58.5"), "40..=300"),
        (replace("\"seat\":58", "\"seat\":\"58\""), "40..=300"),
        (replace("\"seat\":58", "\"seat\":null"), "40..=300"),
        (replace("\"seat\":58", "\"seat\":true"), "40..=300"),
        (replace("\"seat\":58", "\"seat\":58,\"icon\":\"check\""), "exactly text, tone and seat"),
        (replace("\"seat\":58", "\"seat\":58,\"sessionID\":\"ses_1\""), "exactly text, tone and seat"),
        (replace("\"seat\":58", "\"seat\":58,\"credential\":\"secret\""), "exactly text, tone and seat"),
        (base.replace(",\"seat\":58", ""), "40..=300"),
    ] {
        let err = parse_props(&json).expect_err(&format!("should reject: {json}"));
        assert!(err.contains(expected), "error `{err}` should mention `{expected}` for `{json}`");
    }
}

#[test]
fn a11y_mirror_is_pruned_and_adds_no_tab_stops() {
    for tone in [Tone::Warning, Tone::Success] {
        for (seat, dark) in [(40, false), (48, true)] {
            let props = ConnectionNoticeProps { text: TEXT.to_owned(), tone, seat };
            let mut rt = runtime(props, dark);
            rt.set_tab_visits_controls(true);

            let raw = rt.a11y_json();
            let entries: Vec<Value> = rune_json::parse_owned(&raw)
                .expect("a11y_json is valid").into_array().expect("array");
            assert!(entries.is_empty(), "a11y-hidden island leaks into mirror: {raw}");
            assert!(!raw.contains(TEXT), "the host live region owns the notice text");
            let tree = rt.accessibility_json();
            assert!(!tree.to_string().contains("connection-notice"),
                "a11y tree must not contain the island: {tree}");
            assert_eq!(elem(&rt, "connection-notice").label, None);
            assert_eq!(elem(&rt, "connection-notice").test_id.as_deref(), Some("connection-notice"));
            assert_eq!(elem(&rt, "connection-notice-text").text.as_deref(), Some(TEXT));

            for _ in 0..3 {
                rt.key(KeyEvent { key: Key::Tab, mods: Mods::default() });
                rt.frame(DT);
            }
            assert!(rt.elements().iter().all(|el| !el.focusable && !el.focused),
                "focus stays with the host action (tone={tone:?}, seat={seat}, dark={dark})");
        }
    }
}

#[test]
fn clear_color_is_opaque_and_ink_and_icon_reach_aa_in_both_themes_and_tones() {
    for dark in [false, true] {
        let t = Tokens::resolve(dark);
        for tone in [Tone::Warning, Tone::Success] {
            let accent = tone.color(&t);
            let fill = tone_fill(&t, tone);
            let edge = tone_border(&t, tone);
            let ink = text_ink(&t, tone);
            assert_eq!(fill.a, 1.0, "composited tint is opaque (dark={dark}, tone={tone:?})");
            assert_eq!(edge.a, 1.0, "composited border is opaque (dark={dark}, tone={tone:?})");
            assert_eq!(ink.a, 1.0, "ink is opaque (dark={dark}, tone={tone:?})");
            assert!(t.contrast(ink, fill) >= MIN_TEXT_CONTRAST,
                "message AA in dark={dark}, tone={tone:?}: {:.2}", t.contrast(ink, fill));
            assert!(t.contrast(ink, fill) >= MIN_TEXT_CONTRAST,
                "icon AA in dark={dark}, tone={tone:?}: {:.2}", t.contrast(ink, fill));
            if !dark {
                // The pinned light `warning` (#d29922, 2.26:1) and `success`
                // (#3fb950, 2.27:1) are below AA on their own tints, so both
                // text and icon use the derived opaque ink.
                assert!(t.contrast(accent, fill) < MIN_TEXT_CONTRAST);
                assert!(t.contrast(ink, fill) > t.contrast(accent, fill));
            } else {
                assert_eq!(ink, accent, "full semantic token is AA in dark, tone={tone:?}");
            }
            for seat in [40, 48, 58] {
                let props = ConnectionNoticeProps { text: TEXT.to_owned(), tone, seat };
                let rt = runtime(props, dark);
                let root = elem(&rt, "connection-notice");
                assert_eq!(root.fill, fill, "root fill in dark={dark}, tone={tone:?}, seat={seat}");
                assert_eq!(root.effective_fill, Some(fill));
                assert_eq!(elem(&rt, "connection-notice-text").text_color, Some(ink));
                assert_eq!(root.radius, t.radius_md(), "rounded-card matches 16 pt");
                assert_opaque_clear(&rt, fill, &format!("dark={dark}, tone={tone:?}, seat={seat}"));
            }
        }
    }
}

#[test]
fn vector_glyph_matches_alert_and_check_icons_without_font_dependency() {
    let mut svgs = Vec::new();
    for tone in [Tone::Warning, Tone::Success] {
        for dark in [false, true] {
            let ink = text_ink(&Tokens::resolve(dark), tone);
            let hex = ink.hex();
            let shape = glyph_shape(tone, ink);
            assert!(!shape.is_empty(), "{tone:?} shape drew no path");
            assert_eq!(shape.view_box, Some([24.0, 24.0]));
            let props = ConnectionNoticeProps { text: TEXT.to_owned(), tone, seat: 58 };
            let mut rt = runtime(props, dark);
            rt.page_mode();
            rt.frame(0.0);
            let svg = rt.export_nodes().into_iter()
                .find(|node| node.path.ends_with("connection-notice-icon"))
                .expect("glyph node in the web mirror").inner;
            assert!(svg.starts_with("<svg "), "glyph svg: {svg}");
            assert!(svg.contains("aria-hidden=\"true\""), "glyph svg: {svg}");
            assert!(svg.contains("focusable=\"false\""), "glyph svg: {svg}");
            assert!(svg.contains("<polygon") || svg.contains("<polyline") || svg.contains("<path"),
                "glyph svg: {svg}");
            assert!(svg.contains(&hex[..7].to_ascii_lowercase()),
                "glyph must paint the AA ink (#{}) in svg: {svg}", &hex[..7]);
            svgs.push(svg);
        }
    }
    assert_ne!(svgs[0], svgs[2], "warning and success draw distinct icons");
}

#[test]
fn exact_host_seats_fit_icon_and_message_without_overflow() {
    for tone in [Tone::Warning, Tone::Success] {
        for seat in [40, 48, 58, 78] {
            for dark in [false, true] {
                let props = ConnectionNoticeProps { text: TEXT.to_owned(), tone, seat };
                let rt = runtime(props, dark);
                assert_eq!(elem(&rt, "connection-notice").rect, [0.0, 0.0, WIDTH, seat as f32]);
                let icon = elem(&rt, "connection-notice-icon");
                let message = elem(&rt, "connection-notice-text");
                assert_eq!((icon.rect[2], icon.rect[3]), (GLYPH_SIZE, GLYPH_SIZE));
                assert!(icon.rect[0] >= PAD_X - 0.5, "icon sits after the left padding");
                assert!(icon.rect[0] + icon.rect[2] <= message.rect[0], "icon precedes the text");
                assert!(message.rect[3] > 0.0, "message has a size");
                let style = message.text_style.clone().expect("text style");
                assert_eq!((style.size, style.weight, style.line_height), (14.0, 400.0, 20.0));
                assert_inside_seat(&rt, seat, &format!("tone={tone:?}, seat={seat}, dark={dark}"));
                assert_eq!(rt.scroll_max_f64("connection-notice-text"), None, "no scroll viewport");
                assert_eq!(rt.scroll_max_f64("connection-notice"), None, "the root does not scroll");
            }
        }
    }
}

#[test]
fn longest_real_en_and_de_strings_fit_their_formula_seats() {
    // Exact `connectionNoticeSeat` results for the longest host-localized
    // strings of `chat.connectionLost`, `chat.connectionExpiredSignIn` and
    // `chat.reconnected` in both locales.
    // (text, tone, sign-in action, fine seat, coarse seat): expired-sign-in
    // copy rides beside the wider header-mode action, hence 10 columns.
    let cases: &[(&str, Tone, bool, i32, i32)] = &[
        ("Connection lost — reconnecting…", Tone::Warning, false, 78, 78),
        ("Your sign-in expired. Sign in again to resume live updates.", Tone::Warning, true, 138, 138),
        ("Reconnected", Tone::Success, false, 40, 48),
        ("Verbindung unterbrochen – neuer Versuch läuft…", Tone::Warning, false, 98, 98),
        ("Deine Anmeldung ist abgelaufen. Melde dich erneut an, um Live-Updates fortzusetzen.",
            Tone::Warning, true, 198, 198),
        ("Wieder verbunden", Tone::Success, false, 58, 58),
    ];
    for (text, tone, sign_in, fine, coarse) in cases {
        assert_eq!(host_seat(text, false, *sign_in), *fine, "fine seat for {text:?}");
        assert_eq!(host_seat(text, true, *sign_in), *coarse, "coarse seat for {text:?}");
        for (seat, dark) in [(*fine, false), (*coarse, true)] {
            let props = ConnectionNoticeProps { text: (*text).to_owned(), tone: *tone, seat };
            let rt = runtime(props, dark);
            let line = elem(&rt, "connection-notice-text");
            assert!(!line.truncate && !line.text_cut, "no ellipsis for {text:?}");
            assert_eq!(line.text.as_deref(), Some(*text), "full text kept for {text:?}");
            assert_eq!(elem(&rt, "connection-notice").rect, [0.0, 0.0, WIDTH, seat as f32]);
            assert_inside_seat(&rt, seat, &format!("text={text:?}, seat={seat}, dark={dark}"));
            assert_eq!(rt.scroll_max_f64("connection-notice-text"), None, "no scroll viewport");
            assert_eq!(rt.scroll_max_f64("connection-notice"), None, "the root does not scroll");
        }
    }
}

#[test]
fn long_wrapped_message_fits_its_host_sized_seat_without_scrolling() {
    // Mirrors `connectionNoticeSeat`: 20 pt per line at 15 columns + 18 pt,
    // capped at MAX_SEAT (266 chars -> 18 estimated lines -> cap 300).
    let text = format!("Reconnected: {} ", "X".repeat(252));
    let seat = host_seat(&text, false, false);
    assert_eq!(seat, MAX_SEAT);
    let props = ConnectionNoticeProps { text, tone: Tone::Success, seat };
    for dark in [false, true] {
        let rt = runtime(props.clone(), dark);
        assert_inside_seat(&rt, seat, &format!("long message, dark={dark}"));
        assert_eq!(rt.scroll_max_f64("connection-notice-text"), None, "no scroll viewport");
        assert_eq!(rt.scroll_max_f64("connection-notice"), None, "the root does not scroll");
    }
}

#[test]
fn seat_bounds_hold_every_seat_in_both_themes_and_tones() {
    for dark in [false, true] {
        for tone in [Tone::Warning, Tone::Success] {
            for seat in [MIN_SEAT, 40, 48, 58, 78, 164, 300, MAX_SEAT] {
                let props = ConnectionNoticeProps { text: TEXT.to_owned(), tone, seat };
                let rt = runtime(props, dark);
                assert_eq!(elem(&rt, "connection-notice").rect, [0.0, 0.0, WIDTH, seat as f32]);
                assert!(elem(&rt, "connection-notice-text").rect[3] <= seat as f32);
                assert_opaque_clear(&rt, tone_fill(&Tokens::resolve(dark), tone),
                    &format!("seat={seat}, tone={tone:?}, dark={dark}"));
                assert_inside_seat(&rt, seat, &format!("seat={seat}, tone={tone:?}, dark={dark}"));
            }
        }
    }
}

#[test]
fn longest_real_strings_fit_at_the_narrowest_text_column() {
    // 320 pt viewport: the notice is 288 pt wide; with daisyUI `btn-xs`
    // action widths the `<p>` column is ~131 pt beside the dismiss action
    // (~98 pt beside the wider sign-in action). The island spans only the
    // icon+text area, so its width is the text column + 52 pt (icon 16 +
    // gaps 24 + island px 12).
    let cases: &[(&str, Tone, bool, i32, f32)] = &[
        ("Connection lost — reconnecting…", Tone::Warning, false, 78, 183.0),
        ("Verbindung unterbrochen – neuer Versuch läuft…", Tone::Warning, false, 98, 183.0),
        ("Your sign-in expired. Sign in again to resume live updates.", Tone::Warning, true, 138, 150.0),
        ("Deine Anmeldung ist abgelaufen. Melde dich erneut an, um Live-Updates fortzusetzen.",
            Tone::Warning, true, 198, 150.0),
        ("Reconnected", Tone::Success, false, 40, 183.0),
        ("Wieder verbunden", Tone::Success, false, 58, 183.0),
    ];
    for (text, tone, sign_in, seat, width) in cases {
        assert_eq!(host_seat(text, false, *sign_in), *seat, "fine seat for {text:?}");
        for dark in [false, true] {
            let props = ConnectionNoticeProps { text: (*text).to_owned(), tone: *tone, seat: *seat };
            let rt = runtime_at(props, dark, *width);
            let line = elem(&rt, "connection-notice-text");
            assert!(!line.truncate && !line.text_cut,
                "no clipped lines at {width}pt (dark={dark}): {text:?}");
            for element in rt.elements() {
                let key = element.key.unwrap_or_default();
                assert!(element.rect[0] >= 0.0 && element.rect[0] + element.rect[2] <= *width,
                    "{key} has no horizontal overflow inside {width}pt ({text:?}, dark={dark})");
                assert!(element.rect[1] >= 0.0 && element.rect[1] + element.rect[3] <= *seat as f32,
                    "{key} fits the {seat}pt seat at {width}pt (dark={dark}): {text:?}");
            }
            assert_eq!(rt.scroll_max_f64("connection-notice-text"), None,
                "no scroll viewport (dark={dark}): {text:?}");
            assert_eq!(rt.scroll_max_f64("connection-notice"), None,
                "the root does not scroll (dark={dark}): {text:?}");
        }
    }
}
