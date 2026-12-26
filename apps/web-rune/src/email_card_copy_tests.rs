//! Headless tests for the `openchat-email-card-copy` Rune island (#165, #261).

use super::*;
use rune::{Env, Key, KeyEvent, Mods, Runtime};

const DT: f64 = 1.0 / 60.0;
/// Narrowest copy column: 320 px viewport − 32 pt `AppsPage` `px-4` −
/// 32 pt section `p-4` − 2 pt section border.
const NARROW_WIDTH: f32 = 254.0;
/// 390 px viewport with the same insets, padding and border.
const PHONE_WIDTH: f32 = 324.0;

const TITLE_EN: &str = "Email";
const TITLE_DE: &str = "E-Mail";
const DESCRIPTION_EN: &str =
    "Mailboxes the agent may read and send from, and who it may send to.";
const DESCRIPTION_DE: &str =
    "Postfächer, aus denen der Agent lesen und senden darf, und an wen er senden darf.";
const STATUS_EN_SHARED: &str =
    "One email sidecar serves this deployment: the agent's email tools use your mailboxes, and every super-admin can invoke them in chat.";
const STATUS_EN_INACTIVE: &str =
    "Only the deployment owner's mailboxes feed the running email sidecar. These settings are saved for you alone but are not active yet.";
const STATUS_DE_SHARED: &str =
    "Eine E-Mail-Sidecar bedient dieses Deployment: Die E-Mail-Tools des Agenten laufen über deine Postfächer, und alle Super-Admins können sie im Chat aufrufen.";
const STATUS_DE_INACTIVE: &str =
    "Nur die Postfächer des Deployment-Eigentümers speisen die laufende E-Mail-Sidecar. Diese Einstellungen werden nur für dich gespeichert, sind aber noch nicht aktiv. Bis jede*r Nutzer*in eine eigene Sidecar hat, können alle Super-Admins über den Agenten auf die Postfächer des Eigentümers zugreifen.";

fn props_json() -> String {
    r#"{
        "titleText": "Email",
        "descriptionText": "Mailboxes the agent may read and send from, and who it may send to.",
        "statusText": "One email sidecar serves this deployment: the agent's email tools use your mailboxes, and every super-admin can invoke them in chat.",
        "seat": 234
    }"#
    .to_owned()
}

fn elem(rt: &Runtime<EmailCardCopyState>, key: &str) -> rune::ElementInfo {
    rt.elements()
        .into_iter()
        .find(|el| el.key.as_deref() == Some(key))
        .unwrap_or_else(|| panic!("no live element keyed {key}"))
}

fn runtime_at(
    props: EmailCardCopyProps,
    dark: bool,
    width: f32,
) -> Runtime<EmailCardCopyState> {
    let size = (width, props.seat as f32);
    let mut rt = rune::AppSpec::without_init("OpenChat", size, view)
        .with_state(EmailCardCopyState::from_props(props))
        .headless_runtime(size, Env::new(dark, 1.0));
    rt.frame(0.0);
    rt
}

fn runtime(props: EmailCardCopyProps, dark: bool) -> Runtime<EmailCardCopyState> {
    runtime_at(props, dark, PHONE_WIDTH)
}

/// Rune derives the canvas clear colour from the root fill; a translucent root
/// would clear an unpainted seat to opaque black.
fn assert_opaque_clear(
    rt: &Runtime<EmailCardCopyState>,
    expected: Color,
    context: &str,
) {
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

fn assert_inside_seat(
    rt: &Runtime<EmailCardCopyState>,
    width: f32,
    seat: i32,
    context: &str,
) {
    for element in rt.elements() {
        let r = element.rect;
        assert!(
            r[0] >= -0.01
                && r[0] + r[2] <= width + 0.01
                && r[1] >= -0.01
                && r[1] + r[3] <= seat as f32 + 0.01,
            "{} overflows {width}x{seat}pt ({context}): {r:?}",
            element.key.unwrap_or_default()
        );
    }
}

#[test]
fn parse_props_enforces_strict_four_field_contract() {
    let base = props_json();
    let parsed = parse_props(&base).unwrap();
    assert_eq!(parsed, EmailCardCopyProps {
        title_text: TITLE_EN.to_owned(),
        description_text: DESCRIPTION_EN.to_owned(),
        status_text: STATUS_EN_SHARED.to_owned(),
        seat: 234,
    });
    assert_eq!((MIN_SEAT, MAX_SEAT), (89, 360));

    let replace = |from: &str, to: &str| base.replace(from, to);
    let title_quoted = format!("\"{TITLE_EN}\"");
    let description_quoted = format!("\"{DESCRIPTION_EN}\"");
    let status_quoted = format!("\"{STATUS_EN_SHARED}\"");
    let title_field = format!("\"titleText\": {title_quoted},");
    let description_field = format!("\"descriptionText\": {description_quoted},");
    let status_field = format!("\"statusText\": {status_quoted},");

    // Host-resolved German strings cross the boundary unchanged.
    let de = replace(title_quoted.as_str(), &format!("\"{TITLE_DE}\""))
        .replace(description_quoted.as_str(), &format!("\"{DESCRIPTION_DE}\""))
        .replace(status_quoted.as_str(), &format!("\"{STATUS_DE_SHARED}\""));
    let de = parse_props(&de).unwrap();
    assert_eq!(de.title_text, TITLE_DE);
    assert_eq!(de.description_text, DESCRIPTION_DE);
    assert_eq!(de.status_text, STATUS_DE_SHARED);
    assert_eq!(parse_props(&replace(&status_quoted, &format!("\"{STATUS_DE_INACTIVE}\"")))
        .unwrap()
        .status_text, STATUS_DE_INACTIVE);

    for seat in [MIN_SEAT, 116, 234, 271, MAX_SEAT] {
        assert_eq!(
            parse_props(&replace("\"seat\": 234", &format!("\"seat\": {seat}")))
                .unwrap()
                .seat,
            seat
        );
    }

    for (json, expected) in [
        ("{".to_owned(), "invalid props JSON"),
        ("[]".to_owned(), "must be an object"),
        ("{}".to_owned(), "string `titleText`"),
        (replace(&title_quoted, "\"\""), "non-empty `titleText`"),
        (replace(&title_quoted, "\"   \""), "non-empty `titleText`"),
        (replace(&title_quoted, "7"), "string `titleText`"),
        (replace(&title_field, ""), "string `titleText`"),
        (replace(&description_quoted, "\"\""), "non-empty `descriptionText`"),
        (replace(&description_quoted, "\"  \""), "non-empty `descriptionText`"),
        (replace(&description_quoted, "null"), "string `descriptionText`"),
        (replace(&description_field, ""), "string `descriptionText`"),
        (replace(&status_quoted, "\"\""), "non-empty `statusText`"),
        (replace(&status_quoted, "\" \""), "non-empty `statusText`"),
        (replace(&status_quoted, "true"), "string `statusText`"),
        (replace(&status_field, ""), "string `statusText`"),
        (replace("\"seat\": 234", "\"seat\": 88"), "89..=360"),
        (replace("\"seat\": 234", "\"seat\": 361"), "89..=360"),
        (replace("\"seat\": 234", "\"seat\": 0"), "89..=360"),
        (replace("\"seat\": 234", "\"seat\": -234"), "89..=360"),
        (replace("\"seat\": 234", "\"seat\": 234.5"), "89..=360"),
        (replace("\"seat\": 234", "\"seat\": \"234\""), "89..=360"),
        (replace("\"seat\": 234", "\"seat\": null"), "89..=360"),
        (replace("\"seat\": 234", "\"seat\": true"), "89..=360"),
        (replace(",\n        \"seat\": 234", ""), "89..=360"),
        (
            replace("\"seat\": 234", "\"seat\": 234, \"id\": \"apps-email-heading\""),
            "exactly titleText, descriptionText, statusText and seat",
        ),
        (
            replace("\"seat\": 234", "\"seat\": 234, \"token\": \"secret\""),
            "exactly titleText, descriptionText, statusText and seat",
        ),
        (
            replace("\"seat\": 234", "\"seat\": 234, \"active\": true"),
            "exactly titleText, descriptionText, statusText and seat",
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
fn a11y_mirror_is_pruned_and_adds_no_tab_stops() {
    for dark in [false, true] {
        let mut rt = runtime(parse_props(&props_json()).unwrap(), dark);
        rt.set_tab_visits_controls(true);

        let raw = rt.a11y_json();
        let entries: Vec<Value> =
            rune_json::parse_owned(&raw).expect("a11y_json is valid").into_array().expect("array");
        assert!(entries.is_empty(), "a11y-hidden island leaks into mirror: {raw}");
        assert!(!raw.contains(TITLE_EN) && !raw.contains(DESCRIPTION_EN),
            "the host h2, p and note own the accessible text");
        assert!(
            !rt.accessibility_json().to_string().contains("email-card-copy"),
            "a11y tree must not contain the island"
        );
        assert_eq!(elem(&rt, "email-card-copy").label, None);
        assert_eq!(elem(&rt, "email-card-copy").test_id.as_deref(), Some("email-card-copy"));
        assert_eq!(elem(&rt, "email-card-copy-title").text.as_deref(), Some(TITLE_EN));
        assert_eq!(
            elem(&rt, "email-card-copy-description").text.as_deref(),
            Some(DESCRIPTION_EN)
        );
        assert_eq!(elem(&rt, "email-card-copy-status").text.as_deref(), Some(STATUS_EN_SHARED));
        for host_testid in [
            "apps-email-card",
            "apps-email-heading",
            "apps-email-add",
            "apps-email-policy",
        ] {
            assert!(
                rt.elements().iter().all(|el| el.test_id.as_deref() != Some(host_testid)),
                "island must not claim the host testid {host_testid}"
            );
        }

        for _ in 0..3 {
            rt.key(KeyEvent { key: Key::Tab, mods: Mods::default() });
            rt.frame(DT);
        }
        assert!(
            rt.elements().iter().all(|el| !el.focusable && !el.focused),
            "account buttons and forms stay host-focused (dark={dark})"
        );
    }
}

#[test]
fn clear_color_is_opaque_and_every_ink_reaches_aa_in_both_themes() {
    for dark in [false, true] {
        let t = Tokens::resolve(dark);
        let bg = fill(&t);
        let note = note_fill(&t);
        let title = title_ink(&t);
        let description = description_ink(&t);
        let status = status_ink(&t);
        assert_eq!(bg, t.bg_app());
        if dark {
            assert_eq!(note, Color::srgb_u8(0x1b, 0x1b, 0x1b), "dark note fill is the host's exact --color-base-200");
        } else {
            assert_eq!(note, t.bg_surface());
        }
        assert_eq!(title, t.text_primary());
        assert_eq!([bg.a, note.a, title.a, description.a, status.a], [1.0; 5]);

        assert!(t.contrast(title, bg) >= MIN_TEXT_CONTRAST, "title AA (dark={dark})");
        assert!(
            t.contrast(description, bg) >= MIN_TEXT_CONTRAST,
            "description AA on bg_app in dark={dark}: {:.2}",
            t.contrast(description, bg)
        );
        assert!(
            t.contrast(status, note) >= MIN_TEXT_CONTRAST,
            "status AA on note in dark={dark}: {:.2}",
            t.contrast(status, note)
        );
        if t.contrast(t.text_muted(), bg) < MIN_TEXT_CONTRAST {
            assert_ne!(description, t.text_muted(), "description ink darkened in dark={dark}");
        }
        if t.contrast(t.text_muted(), note) < MIN_TEXT_CONTRAST {
            assert_ne!(status, t.text_muted(), "status ink darkened in dark={dark}");
        }

        let rt = runtime(parse_props(&props_json()).unwrap(), dark);
        assert_eq!(elem(&rt, "email-card-copy").fill, bg);
        assert_eq!(elem(&rt, "email-card-copy").effective_fill, Some(bg));
        assert_eq!(elem(&rt, "email-card-copy-note").fill, note);
        assert_eq!(elem(&rt, "email-card-copy-note").effective_fill, Some(note));
        assert_eq!(elem(&rt, "email-card-copy-note").radius, t.radius_md());
        assert_eq!(elem(&rt, "email-card-copy-title").text_color, Some(title));
        assert_eq!(elem(&rt, "email-card-copy-description").text_color, Some(description));
        assert_eq!(elem(&rt, "email-card-copy-status").text_color, Some(status));
        assert_opaque_clear(&rt, bg, &format!("dark={dark}"));
    }
}

#[test]
fn demo_props_match_the_host_seat_formula() {
    #[cfg(not(target_arch = "wasm32"))]
    {
        let demo = demo_state().props;
        assert_eq!(demo.title_text, TITLE_EN);
        assert_eq!(demo.description_text, DESCRIPTION_EN);
        assert_eq!(demo.status_text, STATUS_EN_SHARED);
        assert_eq!(host_seat(&demo.title_text, &demo.description_text, &demo.status_text), Some(demo.seat));
        assert_eq!(demo.seat, 234);
    }
}

#[test]
fn host_seat_formula_matches_real_en_and_de_copy() {
    let cases = [
        (TITLE_EN, DESCRIPTION_EN, STATUS_EN_SHARED, Some(234)),
        (TITLE_EN, DESCRIPTION_EN, STATUS_EN_INACTIVE, Some(234)),
        (TITLE_DE, DESCRIPTION_DE, STATUS_DE_SHARED, Some(271)),
        // The full 297-code-point German inactive status needs 373 pt > 360,
        // so the host keeps the break-words DOM copy and does not mount Rune.
        (TITLE_DE, DESCRIPTION_DE, STATUS_DE_INACTIVE, None),
        ("x", "y", "z", Some(MIN_SEAT)),
    ];
    for (title, description, status, expected) in cases {
        assert_eq!(
            host_seat(title, description, status),
            expected,
            "seat for {title:?} / {} chars / {} chars",
            description.chars().count(),
            status.chars().count()
        );
        if let Some(seat) = expected {
            assert!((MIN_SEAT..=MAX_SEAT).contains(&seat));
        }
    }
    // Hand-checked conservative line counts: 20*t + 4 + 20*d + 12 + 16 + 17*s.
    assert_eq!(TITLE_EN.chars().count().div_ceil(TITLE_COLUMNS).max(1), 1);
    assert_eq!(TITLE_DE.chars().count().div_ceil(TITLE_COLUMNS).max(1), 1);
    assert_eq!(DESCRIPTION_EN.chars().count().div_ceil(DESCRIPTION_COLUMNS).max(1), 4);
    assert_eq!(DESCRIPTION_DE.chars().count().div_ceil(DESCRIPTION_COLUMNS).max(1), 5);
    assert_eq!(STATUS_EN_SHARED.chars().count().div_ceil(STATUS_COLUMNS).max(1), 6);
    assert_eq!(STATUS_EN_INACTIVE.chars().count().div_ceil(STATUS_COLUMNS).max(1), 6);
    assert_eq!(STATUS_DE_SHARED.chars().count().div_ceil(STATUS_COLUMNS).max(1), 7);
    assert_eq!(STATUS_DE_INACTIVE.chars().count().div_ceil(STATUS_COLUMNS).max(1), 13);

    // Cap boundary with a minimal title + description (72 pt + 17 pt per note line).
    assert_eq!(host_seat("x", "y", &"z".repeat(STATUS_COLUMNS * 16)), Some(344));
    assert_eq!(host_seat("x", "y", &"z".repeat(STATUS_COLUMNS * 17)), None);
    assert_eq!(host_seat(TITLE_EN, DESCRIPTION_EN, &"x".repeat(1_000)), None);
    for glyph in ["A", "界", "🙂"] {
        assert_eq!(host_seat(&glyph.repeat(400), "y", "z"), None);
        assert_eq!(host_seat("x", &glyph.repeat(400), "z"), None);
        assert_eq!(host_seat("x", "y", &glyph.repeat(400)), None);
    }
}

#[test]
fn narrow_seat_fits_real_en_and_de_copy_left_and_top_aligned() {
    let cases = [
        (TITLE_EN, DESCRIPTION_EN, STATUS_EN_SHARED, 234),
        (TITLE_EN, DESCRIPTION_EN, STATUS_EN_INACTIVE, 234),
        (TITLE_DE, DESCRIPTION_DE, STATUS_DE_SHARED, 271),
    ];
    for (title, description, status, seat) in cases {
        let props = EmailCardCopyProps {
            title_text: title.to_owned(),
            description_text: description.to_owned(),
            status_text: status.to_owned(),
            seat,
        };
        for dark in [false, true] {
            let t = Tokens::resolve(dark);
            let rt = runtime_at(props.clone(), dark, NARROW_WIDTH);
            assert_eq!(elem(&rt, "email-card-copy").rect, [0.0, 0.0, NARROW_WIDTH, seat as f32]);
            let header = elem(&rt, "email-card-copy-header");
            let title_el = elem(&rt, "email-card-copy-title");
            let desc_el = elem(&rt, "email-card-copy-description");
            let note_el = elem(&rt, "email-card-copy-note");
            let status_el = elem(&rt, "email-card-copy-status");

            assert_eq!(header.rect[0], 0.0);
            assert_eq!(header.rect[1], 0.0);
            assert_eq!(header.rect[2], NARROW_WIDTH);
            assert!(header.rect[3] >= desc_el.rect[1] + desc_el.rect[3] - 0.01,
                "header box contains both text blocks: {:?}", header.rect);
            assert_eq!(title_el.text.as_deref(), Some(title));
            assert_eq!(desc_el.text.as_deref(), Some(description));
            assert_eq!(status_el.text.as_deref(), Some(status));
            assert_eq!(
                title_el.text_style.as_ref().map(|s| (s.size, s.weight, s.line_height)),
                Some((TITLE_FONT.size, TITLE_FONT.weight, TITLE_FONT.line_height))
            );
            assert_eq!(
                desc_el.text_style.as_ref().map(|s| (s.size, s.weight, s.line_height)),
                Some((DESCRIPTION_FONT.size, DESCRIPTION_FONT.weight, DESCRIPTION_FONT.line_height))
            );
            assert_eq!(
                status_el.text_style.as_ref().map(|s| (s.size, s.weight, s.line_height)),
                Some((STATUS_FONT.size, STATUS_FONT.weight, STATUS_FONT.line_height))
            );
            assert_eq!(title_el.text_color, Some(title_ink(&t)));
            assert_eq!(desc_el.text_color, Some(description_ink(&t)));
            assert_eq!(status_el.text_color, Some(status_ink(&t)));

            // Top-aligned: the title starts at y=0 and the description follows
            // by the host `gap-1` (4 pt).
            assert_eq!(title_el.rect[1], 0.0, "title top-aligned (dark={dark}, {title})");
            assert_eq!(desc_el.rect[1], title_el.rect[3] + HEADER_GAP,
                "description follows the title by gap-1 (dark={dark}, {title})");
            assert_eq!(note_el.rect[0], 0.0);
            assert_eq!(note_el.rect[2], NARROW_WIDTH);
            assert_eq!(note_el.rect[1], header.rect[3] + NOTE_GAP,
                "note follows the header by gap-3 (dark={dark}, {title})");
            assert_eq!(note_el.fill, note_fill(&t));
            assert_eq!(note_el.radius, t.radius_md());
            assert_eq!(status_el.rect[0], NOTE_PAD, "note px-2 (dark={dark})");
            assert_eq!(status_el.rect[1], note_el.rect[1] + NOTE_PAD, "note py-2 (dark={dark})");

            for text_el in [&title_el, &desc_el, &status_el] {
                assert!(!text_el.truncate && !text_el.text_cut,
                    "no clipped lines at {NARROW_WIDTH}pt (dark={dark}): {:?}",
                    text_el.text);
                let size = text_el.text_size.expect("laid-out text size");
                assert!(size[1] <= text_el.rect[3] + 1.0,
                    "every wrapped line fits its box (dark={dark}): {:?} vs {:?}",
                    size, text_el.rect);
            }
            assert_inside_seat(&rt, NARROW_WIDTH, seat,
                &format!("narrow copy {title} / {} chars, dark={dark}", status.chars().count()));
            assert_eq!(rt.scroll_max_f64("email-card-copy"), None, "no scroll viewport");
            assert_opaque_clear(&rt, fill(&t),
                &format!("narrow copy {title}, dark={dark}"));

            // The same seat also fits the 390 px viewport (324 pt column).
            let wide = runtime_at(props.clone(), dark, PHONE_WIDTH);
            for key in ["email-card-copy-title", "email-card-copy-description", "email-card-copy-status"] {
                let text_el = elem(&wide, key);
                assert!(!text_el.truncate && !text_el.text_cut, "no clipped lines at 390 px");
            }
            assert_inside_seat(&wide, PHONE_WIDTH, seat,
                &format!("390px copy {title}, dark={dark}"));
            assert_eq!(wide.scroll_max_f64("email-card-copy"), None);
        }
    }
}

#[test]
fn web_mirror_marks_every_island_node_a11y_hidden() {
    for (description, status, seat) in [
        (DESCRIPTION_EN, STATUS_EN_SHARED, 234),
        (DESCRIPTION_EN, STATUS_EN_INACTIVE, 234),
        (DESCRIPTION_DE, STATUS_DE_SHARED, 271),
    ] {
        let props = EmailCardCopyProps {
            title_text: TITLE_EN.to_owned(),
            description_text: description.to_owned(),
            status_text: status.to_owned(),
            seat,
        };
        for dark in [false, true] {
            let mut rt = runtime(props.clone(), dark);
            rt.page_mode();
            rt.frame(0.0);
            let nodes = rt.export_nodes();
            assert!(!nodes.is_empty());
            for node in &nodes {
                assert!(
                    node.attrs.contains("aria-hidden=\"true\""),
                    "mirror node {} must be aria-hidden: {}",
                    node.path,
                    node.attrs
                );
            }
            let title_node = nodes.iter()
                .find(|node| node.path.ends_with("email-card-copy-title"))
                .expect("title node in the web mirror");
            let desc_node = nodes.iter()
                .find(|node| node.path.ends_with("email-card-copy-description"))
                .expect("description node in the web mirror");
            let status_node = nodes.iter()
                .find(|node| node.path.ends_with("email-card-copy-status"))
                .expect("status node in the web mirror");
            // The web mirror HTML-escapes text (`'` → `&#39;`, `&` → `&amp;`).
            let escaped = |s: &str| s.replace('&', "&amp;").replace('\'', "&#39;");
            assert!(title_node.inner.contains(TITLE_EN), "mirror title: {}", title_node.inner);
            assert!(desc_node.inner.contains(escaped(description).as_str()), "mirror description: {}", desc_node.inner);
            assert!(status_node.inner.contains(escaped(status).as_str()), "mirror status: {}", status_node.inner);
            assert!(title_node.attrs.contains("aria-hidden=\"true\""));
            assert!(desc_node.attrs.contains("aria-hidden=\"true\""));
            assert!(status_node.attrs.contains("aria-hidden=\"true\""));
        }
    }
}

#[test]
fn seat_bounds_hold_every_seat_in_both_themes() {
    // Minimal copy (one title line + one description line + one note line =
    // the 89 pt minimum seat) so EVERY seat in the sweep fits its content.
    for dark in [false, true] {
        for seat in [MIN_SEAT, 116, 234, MAX_SEAT] {
            let props = EmailCardCopyProps {
                title_text: "x".to_owned(),
                description_text: "y".to_owned(),
                status_text: "z".to_owned(),
                seat,
            };
            let rt = runtime(props, dark);
            assert_eq!(elem(&rt, "email-card-copy").rect, [0.0, 0.0, PHONE_WIDTH, seat as f32]);
            assert_opaque_clear(&rt, fill(&Tokens::resolve(dark)),
                &format!("seat={seat}, dark={dark}"));
            assert_inside_seat(&rt, PHONE_WIDTH, seat, &format!("seat={seat}, dark={dark}"));
        }
    }
}
