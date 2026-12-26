//! Headless tests for the `openchat-pending-share-chip` Rune island
//! (#165, #261).

use super::*;
use rune::{Env, Key, KeyEvent, Mods, Runtime};

const DT: f64 = 1.0 / 60.0;
const WIDTH: f32 = 280.0;
const NARROW_WIDTH: f32 = 220.0;

const LONG_NAME: &str =
    "a-very-long-shared-photo-from-the-phone-2026-12-26-with-a-long-name.png";
const LONG_DE_STATUS: &str = "Hochladen fehlgeschlagen.";
const LONG_EN_STATUS: &str = "Upload failed.";
const PENDING_EN: &str = "Waits for send";
const PENDING_DE: &str = "Wartet auf Senden";

fn props_json() -> String {
    r#"{"nameText":"photo.png","sizeText":"1.2 MB","statusText":"Waits for send","failed":false,"seat":24}"#
        .to_owned()
}

fn elem(rt: &Runtime<PendingShareChipState>, key: &str) -> rune::ElementInfo {
    rt.elements()
        .into_iter()
        .find(|el| el.key.as_deref() == Some(key))
        .unwrap_or_else(|| panic!("no live element keyed {key}"))
}

fn runtime(
    props: PendingShareChipProps,
    dark: bool,
    width: f32,
) -> Runtime<PendingShareChipState> {
    let seat = (width, INTERIOR_SEAT);
    let mut rt = rune::AppSpec::without_init("OpenChat", seat, view)
        .with_state(PendingShareChipState::from_props(props))
        .headless_runtime(seat, Env::new(dark, 1.0));
    rt.frame(0.0);
    rt
}

/// Rune derives the canvas clear colour from the root fill; a translucent root
/// would clear an unpainted seat to opaque black.
fn assert_opaque_clear(
    rt: &Runtime<PendingShareChipState>,
    expected: Color,
    context: &str,
) {
    assert_eq!(expected.a, 1.0, "expected fill must be opaque ({context})");
    let clear = rt.clear_color();
    assert!(
        (clear[3] - 1.0).abs() < 1e-6,
        "canvas clear is opaque ({context})"
    );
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
fn parse_props_requires_exact_strict_five_fields_and_bool_failed() {
    let base = props_json();
    let parsed = parse_props(&base).unwrap();
    assert_eq!(parsed.name_text, "photo.png");
    assert_eq!(parsed.size_text, "1.2 MB");
    assert_eq!(parsed.status_text, PENDING_EN);
    assert!(!parsed.failed);
    assert_eq!(parsed.seat, SEAT);
    assert_eq!(SEAT, 24, "mirrors daisyUI `.badge` height (0.25rem * 6)");

    let failed = base.replace("\"failed\":false", "\"failed\":true");
    let failed = parse_props(&failed).unwrap();
    assert!(failed.failed);
    assert_eq!(failed.status_text, PENDING_EN);

    let de = base
        .replace("Waits for send", PENDING_DE)
        .replace("1.2 MB", "1,2 MB");
    assert_eq!(parse_props(&de).unwrap().status_text, PENDING_DE);
    assert_eq!(parse_props(&de).unwrap().size_text, "1,2 MB");

    let replace = |from: &str, to: &str| base.replace(from, to);
    for (json, expected) in [
        ("{".to_owned(), "invalid props JSON"),
        ("[]".to_owned(), "must be an object"),
        ("{}".to_owned(), "string `nameText`"),
        (replace("\"photo.png\"", "\"\""), "non-empty `nameText`"),
        (replace("\"photo.png\"", "\"  \\n \""), "non-empty `nameText`"),
        (replace("\"photo.png\"", "42"), "string `nameText`"),
        (replace("\"nameText\":\"photo.png\",", ""), "string `nameText`"),
        (replace("\"1.2 MB\"", "\"\""), "non-empty `sizeText`"),
        (replace("\"1.2 MB\"", "0"), "string `sizeText`"),
        (replace("\"sizeText\":\"1.2 MB\",", ""), "string `sizeText`"),
        (replace("\"Waits for send\"", "\"  \""), "non-empty `statusText`"),
        (replace("\"Waits for send\"", "true"), "string `statusText`"),
        (replace("\"statusText\":\"Waits for send\",", ""), "string `statusText`"),
        (replace(",\"failed\":false", ""), "boolean `failed`"),
        (replace("\"failed\":false", "\"failed\":1"), "boolean `failed`"),
        (replace("\"failed\":false", "\"failed\":\"false\""), "boolean `failed`"),
        (replace("\"failed\":false", "\"failed\":null"), "boolean `failed`"),
        (replace("\"seat\":24", "\"seat\":23"), "`seat` must be the integer 24"),
        (replace("\"seat\":24", "\"seat\":25"), "`seat` must be the integer 24"),
        (replace("\"seat\":24", "\"seat\":0"), "`seat` must be the integer 24"),
        (replace("\"seat\":24", "\"seat\":24.5"), "`seat` must be the integer 24"),
        (replace("\"seat\":24", "\"seat\":\"24\""), "`seat` must be the integer 24"),
        (replace("\"seat\":24", "\"seat\":null"), "`seat` must be the integer 24"),
        (replace("\"seat\":24", "\"seat\":true"), "`seat` must be the integer 24"),
        (replace(",\"seat\":24", ""), "`seat` must be the integer 24"),
        (
            replace("\"seat\":24", "\"seat\":24,\"id\":7"),
            "exactly nameText, sizeText, statusText, failed and seat",
        ),
        (
            replace("\"seat\":24", "\"seat\":24,\"credential\":\"secret\""),
            "exactly nameText, sizeText, statusText, failed and seat",
        ),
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
    for dark in [false, true] {
        for failed in [false, true] {
            let mut props = parse_props(&props_json()).unwrap();
            props.failed = failed;
            let mut rt = runtime(props, dark, WIDTH);
            rt.set_tab_visits_controls(true);

            let raw = rt.a11y_json();
            let entries: Vec<Value> = rune_json::parse_owned(&raw)
                .expect("a11y_json is valid")
                .into_array()
                .expect("array");
            assert!(entries.is_empty(), "a11y-hidden island leaks into the mirror: {raw}");
            assert!(!raw.contains("photo.png"), "host name span is the sole accessible label");

            let root = elem(&rt, "pending-share-chip");
            let name = elem(&rt, "pending-share-chip-name");
            let size = elem(&rt, "pending-share-chip-size");
            let status = elem(&rt, "pending-share-chip-status");
            assert_eq!(root.test_id.as_deref(), Some("pending-share-chip"));
            assert_eq!(name.test_id.as_deref(), Some("pending-share-chip-name"));
            assert_eq!(size.test_id.as_deref(), Some("pending-share-chip-size"));
            assert_eq!(status.test_id.as_deref(), Some("pending-share-chip-status"));
            assert_eq!(name.text.as_deref(), Some("photo.png"));
            assert_eq!(size.text.as_deref(), Some("1.2 MB"));
            assert_eq!(status.text.as_deref(), Some(PENDING_EN));
            assert_eq!(root.label, None);
            assert!(name.truncate, "name ellipsizes on one line");
            assert_eq!(
                rt.scroll_max_f64("pending-share-chip"),
                None,
                "no scroll viewport inside aria-hidden"
            );

            for _ in 0..3 {
                rt.key(KeyEvent { key: Key::Tab, mods: Mods::default() });
                rt.frame(DT);
            }
            assert!(
                rt.elements().iter().all(|el| !el.focusable && !el.focused),
                "no interactive nodes or tab stops in dark={dark}, failed={failed}"
            );
        }
    }
}

#[test]
fn opaque_fill_matches_daisyui_and_both_inks_reach_aa_in_both_themes_and_states() {
    for dark in [false, true] {
        let t = Tokens::resolve(dark);
        for failed in [false, true] {
            let expected_fill = if failed {
                t.danger()
            } else if dark {
                Color::srgb_u8(0x1b, 0x1b, 0x1b)
            } else {
                t.bg_surface()
            };
            assert_eq!(fill(&t, failed), expected_fill);
            assert_eq!(expected_fill.a, 1.0, "opaque badge fill in dark={dark}, failed={failed}");
            if !failed {
                assert_eq!(
                    &expected_fill.hex()[..7],
                    if dark { "#1b1b1b" } else { "#ffffff" },
                    "badge-ghost fill matches host in dark={dark}"
                );
            }

            let name = name_ink(&t, failed);
            let size = size_ink(&t, failed);
            assert_eq!(name.a, 1.0);
            assert_eq!(size.a, 1.0);
            assert!(
                t.contrast(name, expected_fill) >= MIN_TEXT_CONTRAST,
                "name ink AA in dark={dark}, failed={failed}: {:.2}",
                t.contrast(name, expected_fill)
            );
            assert!(
                t.contrast(size, expected_fill) >= MIN_TEXT_CONTRAST,
                "size ink AA in dark={dark}, failed={failed}: {:.2}",
                t.contrast(size, expected_fill)
            );
            if failed {
                // Failed host size and status inherit the full error-content
                // ink, unlike pending size which alone uses opacity-70.
                let raw = opaque_over(t.text_inverse().alpha(0.70), t.danger());
                assert!(t.contrast(raw, t.danger()) < MIN_TEXT_CONTRAST);
                assert_eq!(size, name, "failed size matches the host error-content ink");
            } else {
                assert_ne!(size, name, "pending size retains its host opacity-70 treatment");
            }

            let mut props = parse_props(&props_json()).unwrap();
            props.failed = failed;
            let rt = runtime(props, dark, WIDTH);
            assert_eq!(
                elem(&rt, "pending-share-chip").rect,
                [0.0, 0.0, WIDTH, INTERIOR_SEAT],
                "canvas occupies only the {BORDER_INSET}px-inset interior"
            );
            assert_eq!(elem(&rt, "pending-share-chip").fill, expected_fill);
            assert_eq!(elem(&rt, "pending-share-chip-name").text_color, Some(name));
            assert_eq!(elem(&rt, "pending-share-chip-size").text_color, Some(size));
            assert_eq!(elem(&rt, "pending-share-chip-status").text_color, Some(name));
            assert_opaque_clear(&rt, expected_fill, &format!("dark={dark}, failed={failed}"));
        }
    }
}

#[test]
fn longest_en_de_names_sizes_and_statuses_fit_the_24pt_seat_on_one_line() {
    let cases = [
        (LONG_NAME, "1,2 MB", LONG_DE_STATUS, PENDING_DE, NARROW_WIDTH),
        (LONG_NAME, "999 MB", LONG_EN_STATUS, PENDING_EN, WIDTH),
        ("shared-photo.png", "1000 B", LONG_DE_STATUS, PENDING_DE, WIDTH),
        ("datei-mit-überlangem-namen-und-umlauten.pdf", "1,2 MB", LONG_DE_STATUS, PENDING_DE, NARROW_WIDTH),
    ];
    for (name_text, size_text, failed_status, pending_status, width) in cases {
        for dark in [false, true] {
            for failed in [false, true] {
                let status_text = if failed { failed_status } else { pending_status };
                let json = format!(
                    r#"{{"nameText":"{name_text}","sizeText":"{size_text}","statusText":"{status_text}","failed":{failed},"seat":24}}"#
                );
                let props = parse_props(&json).unwrap();
                let rt = runtime(props, dark, width);

                let root = elem(&rt, "pending-share-chip");
                assert_eq!(root.rect, [0.0, 0.0, width, INTERIOR_SEAT]);
                for element in rt.elements() {
                    assert!(
                        element.rect[0] >= 0.0
                            // Sub-point: Rune's min-content for the ellipsized name can
                            // exceed the fixed test canvas by a fraction of a point;
                            // the host badge grants its content that much width.
                            && element.rect[0] + element.rect[2] <= width + 1.0,
                        "{} has no horizontal overflow (dark={dark}, failed={failed}, width={width}, name={name_text:?}): {:?}",
                        element.key.unwrap_or_default(),
                        element.rect
                    );
                    assert!(
                        element.rect[1] >= 0.0
                            && element.rect[1] + element.rect[3] <= INTERIOR_SEAT + 0.5,
                        "{} fits the {INTERIOR_SEAT}pt canvas interior (dark={dark}, failed={failed}, width={width}): {:?}",
                        element.key.unwrap_or_default(),
                        element.rect
                    );
                    let text_size = element.text_size.unwrap_or([0.0, 0.0]);
                    assert!(
                        text_size[1] <= INTERIOR_SEAT + 0.5,
                        "{} is single-line in the inset canvas (dark={dark}, failed={failed}, width={width}): text_size={text_size:?}",
                        element.key.unwrap_or_default()
                    );
                }
                let name = elem(&rt, "pending-share-chip-name");
                assert_eq!(name.text.as_deref(), Some(name_text));
                assert_eq!(elem(&rt, "pending-share-chip-size").text.as_deref(), Some(size_text));
                assert_eq!(elem(&rt, "pending-share-chip-status").text.as_deref(), Some(status_text));
                assert!(
                    name.truncate,
                    "long name ellipsizes instead of wrapping (dark={dark}, failed={failed})"
                );
                assert!(
                    name.rect[2] <= NAME_MAX_W + 0.5,
                    "name stays within the host's max-w-48: {:?}",
                    name.rect
                );
                assert_opaque_clear(
                    &rt,
                    fill(&Tokens::resolve(dark), failed),
                    &format!("dark={dark}, failed={failed}, width={width}"),
                );
            }
        }
    }
}

#[test]
fn very_long_name_ellipsizes_without_second_line_or_overflow() {
    let long = "L".repeat(400);
    for dark in [false, true] {
        for failed in [false, true] {
            let mut props = parse_props(&props_json()).unwrap();
            props.name_text = long.clone();
            let rt = runtime(props, dark, NARROW_WIDTH);
            let name = elem(&rt, "pending-share-chip-name");
            assert!(name.truncate && name.text_cut, "very long name ellipsizes");
            assert_eq!(name.text.as_deref(), Some(long.as_str()));
            assert!(name.rect[2] <= NAME_MAX_W + 0.5);
            let text_size = name.text_size.expect("laid-out text size");
            assert!(text_size[1] <= INTERIOR_SEAT + 0.5, "single line only: {text_size:?}");
            assert_eq!(rt.scroll_max_f64("pending-share-chip"), None);
        }
    }
}
