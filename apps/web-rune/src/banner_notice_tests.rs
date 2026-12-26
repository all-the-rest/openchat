//! Headless tests for the `openchat-banner-notice` Rune island (#165, #261).

use super::*;
use rune::{Env, Key, KeyEvent, Mods, Runtime};

const DT: f64 = 1.0 / 60.0;
const WIDTH: f32 = 390.0;

fn props_json() -> String {
    r#"{
        "titleText": "You are offline",
        "hintText": "Reconnect to continue",
        "tone": "danger",
        "seat": 56
    }"#
    .to_owned()
}

fn elem(rt: &Runtime<BannerNoticeState>, key: &str) -> rune::ElementInfo {
    rt.elements()
        .into_iter()
        .find(|el| el.key.as_deref() == Some(key))
        .unwrap_or_else(|| panic!("no live element keyed {key}"))
}

fn runtime(props: BannerNoticeProps, dark: bool) -> Runtime<BannerNoticeState> {
    let seat = (WIDTH, props.seat as f32);
    let mut rt = rune::AppSpec::without_init("OpenChat", seat, view)
        .with_state(BannerNoticeState::from_props(props))
        .headless_runtime(seat, Env::new(dark, 1.0));
    rt.frame(0.0);
    rt
}

#[test]
fn parse_props_accepts_plain_contract_and_rejects_bad_values() {
    let base = props_json();
    let parsed = parse_props(&base).unwrap();
    assert_eq!(parsed.title_text, "You are offline");
    assert_eq!(parsed.hint_text, "Reconnect to continue");
    assert_eq!(parsed.tone, Tone::Danger);
    assert_eq!(parsed.seat, 56);

    let replace = |from: &str, to: &str| base.replace(from, to);
    for tone in ["danger", "warning"] {
        let json = replace("\"danger\"", &format!("\"{tone}\""));
        assert_eq!(parse_props(&json).unwrap().tone, Tone::parse(tone).unwrap());
    }
    for seat in [MIN_SEAT, 56, 64, MAX_SEAT] {
        let json = replace("\"seat\": 56", &format!("\"seat\": {seat}"));
        assert_eq!(parse_props(&json).unwrap().seat, seat);
    }
    assert_eq!(
        parse_props(&replace("\"You are offline\"", "\"Es ist keine Verbindung\""))
            .unwrap()
            .title_text,
        "Es ist keine Verbindung"
    );

    for (json, expected) in [
        ("{".to_owned(), "invalid props JSON"),
        ("[]".to_owned(), "must be an object"),
        ("{}".to_owned(), "`titleText`"),
        (replace("\"titleText\": \"You are offline\"", "\"titleText\": \"\""), "non-empty `titleText`"),
        (replace("\"titleText\": \"You are offline\"", "\"titleText\": 7"), "string `titleText`"),
        (replace("\"titleText\": \"You are offline\",", ""), "`titleText`"),
        (replace("\"hintText\": \"Reconnect to continue\"", "\"hintText\": \"\""), "non-empty `hintText`"),
        (replace("\"hintText\": \"Reconnect to continue\"", "\"hintText\": false"), "string `hintText`"),
        (replace("\"hintText\": \"Reconnect to continue\",", ""), "`hintText`"),
        (replace("\"danger\"", "\"error\""), "`tone`"),
        (replace("\"danger\"", "\"DANGER\""), "`tone`"),
        (replace("\"tone\": \"danger\"", "\"tone\": 1"), "string `tone`"),
        (replace("\"tone\": \"danger\",", ""), "`tone`"),
        (replace("\"seat\": 56", "\"seat\": 39"), "40..=144"),
        (replace("\"seat\": 56", "\"seat\": 145"), "40..=144"),
        (replace("\"seat\": 56", "\"seat\": 0"), "40..=144"),
        (replace("\"seat\": 56", "\"seat\": -56"), "40..=144"),
        (replace("\"seat\": 56", "\"seat\": 56.5"), "40..=144"),
        (replace("\"seat\": 56", "\"seat\": \"56\""), "40..=144"),
        (replace("\"seat\": 56", "\"seat\": null"), "40..=144"),
        (replace("\"seat\": 56", "\"seat\": true"), "40..=144"),
        (replace("\"tone\": \"danger\",\n        \"seat\": 56", "\"tone\": \"danger\""), "40..=144"),
        (props_json().trim_end_matches('}').to_owned() + ", \"sessionId\": \"ses_1\"}", "exactly"),
        (props_json().trim_end_matches('}').to_owned() + ", \"token\": \"secret\"}", "exactly"),
    ] {
        let err = parse_props(&json).expect_err(&format!("should reject: {json}"));
        assert!(
            err.contains(expected),
            "error `{err}` should mention `{expected}` for `{json}`"
        );
    }
}

#[test]
fn a11y_mirror_is_empty_and_adds_no_tab_stops() {
    for tone in [Tone::Danger, Tone::Warning] {
        let mut props = parse_props(&props_json()).unwrap();
        props.tone = tone;
        let mut rt = runtime(props, true);
        rt.set_tab_visits_controls(true);

        let raw = rt.a11y_json();
        let entries: Vec<Value> =
            rune_json::parse_owned(&raw).expect("a11y_json is valid").into_array().expect("array");
        assert!(entries.is_empty(), "a11y-hidden island leaks into mirror: {raw}");
        assert_eq!(elem(&rt, "banner-notice").label, None);
        assert_eq!(elem(&rt, "banner-notice-title").text.as_deref(), Some("You are offline"));
        assert_eq!(elem(&rt, "banner-notice-hint").text.as_deref(), Some("Reconnect to continue"));
        assert_eq!(elem(&rt, "banner-notice").test_id.as_deref(), Some("banner-notice"));

        for _ in 0..3 {
            rt.key(KeyEvent { key: Key::Tab, mods: Mods::default() });
            rt.frame(DT);
        }
        assert!(
            rt.elements().iter().all(|el| !el.focusable && !el.focused),
            "focus stays with the host Retry button (tone={tone:?})"
        );
    }
}

#[test]
fn exact_host_seats_fit_icon_and_two_localized_lines_without_overflow() {
    // 56 pt: OfflineBanner and fine-pointer HostStatusBanner (20 pt title +
    // 16 pt hint + 16 pt py + 4 pt slack). 64 pt: coarse HostStatusBanner
    // (44 pt Retry button + 16 pt py + 4 pt slack). The island has no focusable
    // nodes, so no 3 pt Rune focus-ring slack is reserved inside the canvas.
    for (tone, seat) in [(Tone::Danger, 56), (Tone::Warning, 56), (Tone::Warning, 64)] {
        let mut props = parse_props(&props_json()).unwrap();
        props.tone = tone;
        props.seat = seat;
        let rt = runtime(props.clone(), true);

        assert_eq!(elem(&rt, "banner-notice").rect, [0.0, 0.0, WIDTH, seat as f32]);
        let icon = elem(&rt, "banner-notice-icon");
        let title = elem(&rt, "banner-notice-title");
        let hint = elem(&rt, "banner-notice-hint");
        assert!(icon.rect[2] > 0.0 && icon.rect[3] > 0.0, "icon has a size");
        assert!(title.rect[3] > 0.0 && hint.rect[3] > 0.0, "both lines have a size");
        assert!(
            title.rect[1] + title.rect[3] <= hint.rect[1] + 0.5,
            "title sits above the hint"
        );
        for element in rt.elements() {
            assert!(element.rect[0] >= 0.0, "{} starts inside", element.key.unwrap_or_default());
            assert!(
                element.rect[0] + element.rect[2] <= WIDTH,
                "{} fits 390pt width (seat={seat})",
                element.key.unwrap_or_default()
            );
            assert!(
                element.rect[1] + element.rect[3] <= seat as f32,
                "{} fits the {seat}pt seat",
                element.key.unwrap_or_default()
            );
        }
        assert_eq!(rt.scroll_max_f64("banner-notice"), None);
    }
}

#[test]
fn real_localized_hints_wrap_without_truncation_inside_the_host_seat() {
    // Exact host seats from `bannerNoticeSeat(title, hint, coarse)` for the
    // real English/German strings: the recovery instruction must stay readable
    // rather than being ellipsized at 390 pt.
    let cases = [
        (
            "You are offline",
            "OpenChat needs a connection to load chats and send messages. Reconnect to continue.",
            60,
        ),
        (
            "OpenCode host not reachable",
            "The app is running, but the OpenCode host did not answer. Retry once the tunnel is back.",
            60,
        ),
        (
            "Du bist offline",
            "OpenChat braucht eine Verbindung, um Chats zu laden und Nachrichten zu senden. Verbinde dich erneut, um fortzufahren.",
            76,
        ),
    ];
    for (title_text, hint_text, seat) in cases {
        let mut props = parse_props(&props_json()).unwrap();
        props.title_text = title_text.to_owned();
        props.hint_text = hint_text.to_owned();
        props.seat = seat;
        let rt = runtime(props, false);

        for (key, expected) in [
            ("banner-notice-title", title_text),
            ("banner-notice-hint", hint_text),
        ] {
            let line = elem(&rt, key);
            assert!(!line.truncate && !line.text_cut, "{key} does not ellipsize");
            assert_eq!(line.text.as_deref(), Some(expected), "{key} keeps the full text");
            assert!(line.rect[0] >= 0.0 && line.rect[0] + line.rect[2] <= WIDTH);
            assert!(
                line.rect[1] + line.rect[3] <= seat as f32,
                "{key} fits the {seat}pt seat"
            );
        }
        assert_eq!(rt.scroll_max_f64("banner-notice"), None);
    }
}

/// Rune derives the canvas clear colour from the root fill; a translucent root
/// would clear an unpainted seat to opaque black.
fn assert_opaque_clear(rt: &Runtime<BannerNoticeState>, expected: Color, context: &str) {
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

#[test]
fn clear_color_is_opaque_and_text_reaches_aa_in_both_themes_and_tones() {
    for dark in [false, true] {
        let t = Tokens::resolve(dark);
        for tone in [Tone::Danger, Tone::Warning] {
            let accent = tone.color(&t);
            let fill = tone_fill(&t, tone);
            let border = tone_border(&t, tone);
            let ink = text_ink(&t, tone);
            assert_eq!(fill.a, 1.0, "composited tint is opaque (dark={dark}, tone={tone:?})");
            assert_eq!(border.a, 1.0, "composited border is opaque (dark={dark}, tone={tone:?})");
            assert_eq!(ink.a, 1.0, "text ink is opaque (dark={dark}, tone={tone:?})");
            assert!(
                t.contrast(ink, fill) >= MIN_TEXT_CONTRAST,
                "AA text on tint in dark={dark}, tone={tone:?}: {}",
                t.contrast(ink, fill)
            );
            assert_eq!(accent.a, 1.0, "icon tone is a full opaque token");
            if !dark && tone == Tone::Warning {
                // The pinned light `warning` (#d29922) is only 2.26:1 on its
                // own tint, so the ink is derived from it with text_primary.
                assert!(t.contrast(accent, fill) < MIN_TEXT_CONTRAST);
                assert!(t.contrast(ink, fill) > t.contrast(accent, fill));
            } else {
                assert_eq!(ink, accent, "full semantic token is AA in dark={dark}, tone={tone:?}");
            }

            let mut props = parse_props(&props_json()).unwrap();
            props.tone = tone;
            for seat in [56, 64] {
                props.seat = seat;
                let rt = runtime(props.clone(), dark);
                let root = elem(&rt, "banner-notice");
                assert_eq!(root.fill, fill, "root fill in dark={dark}, tone={tone:?}, seat={seat}");
                assert_eq!(root.text_color, None);
                assert_eq!(elem(&rt, "banner-notice-icon").text_color, Some(ink));
                assert_eq!(elem(&rt, "banner-notice-title").text_color, Some(ink));
                assert_eq!(elem(&rt, "banner-notice-hint").text_color, Some(ink));
                assert_opaque_clear(&rt, fill, &format!("dark={dark}, tone={tone:?}, seat={seat}"));
            }
        }
    }
}

#[test]
fn typography_matches_the_react_banner_lines() {
    let mut rt = runtime(parse_props(&props_json()).unwrap(), true);
    let style = |key: &str| elem(&rt, key).text_style.clone().expect("text style");
    let title = style("banner-notice-title");
    assert_eq!((title.size, title.weight), (14.0, 500.0));
    let hint = style("banner-notice-hint");
    assert_eq!((hint.size, hint.weight), (12.0, 400.0));
}
