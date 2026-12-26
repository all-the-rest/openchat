//! Headless tests for the `openchat-pet-delete-confirm-copy` Rune island
//! (#165, #261).

use super::*;
use crate::i18n::{key, locale_index, text_in};
use rune::{Env, Key, KeyEvent, Mods, Runtime};

const DT: f64 = 1.0 / 60.0;
/// Narrowest overlay width: 320 px viewport − 32 pt `SettingsLayout` `px-4` −
/// 2 pt `PetRow` `border` − 16 pt `p-2` = 270 pt confirm box, inset 1 px on
/// both sides of its `border-error/40` = 268 pt. Its host `p-2` leaves the
/// 252 pt text column used by the host seat estimate.
const NARROW_WIDTH: f32 = 268.0;
const NARROW_TEXT_WIDTH: f32 = 252.0;
/// 390 px viewport with the same insets and padding.
const PHONE_WIDTH: f32 = 338.0;

const TITLE_EN: &str = "Delete this pet?";
const BODY_EN: &str = "The sprite sheet and its details are removed. This cannot be undone.";
const TITLE_DE: &str = "Dieses Haustier löschen?";
const BODY_DE: &str = "Das Sprite-Sheet und seine Angaben werden entfernt. Das lässt sich nicht rückgängig machen.";

/// Byte-exact mirror of `DEMO_PROPS` for replace-based parse fixtures.
fn props_json() -> String {
    r#"{
    "titleText": "Delete this pet?",
    "bodyText": "The sprite sheet and its details are removed. This cannot be undone.",
    "seat": 72
}"#
    .to_owned()
}

fn elem(rt: &Runtime<PetDeleteConfirmCopyState>, key: &str) -> rune::ElementInfo {
    rt.elements()
        .into_iter()
        .find(|el| el.key.as_deref() == Some(key))
        .unwrap_or_else(|| panic!("no live element keyed {key}"))
}

/// Overlay height is the copy `seat` plus the host `p-2` top padding.
fn overlay_height(props: &PetDeleteConfirmCopyProps) -> f32 {
    props.seat as f32 + COPY_PAD_TOP
}

fn runtime_at(
    props: PetDeleteConfirmCopyProps,
    dark: bool,
    width: f32,
) -> Runtime<PetDeleteConfirmCopyState> {
    let size = (width, overlay_height(&props));
    let mut rt = rune::AppSpec::without_init("OpenChat", size, view)
        .with_state(PetDeleteConfirmCopyState::from_props(props))
        .headless_runtime(size, Env::new(dark, 1.0));
    rt.frame(0.0);
    rt
}

fn runtime(props: PetDeleteConfirmCopyProps, dark: bool) -> Runtime<PetDeleteConfirmCopyState> {
    runtime_at(props, dark, PHONE_WIDTH)
}

/// Rune derives the canvas clear colour from the root fill; a translucent root
/// would clear an unpainted seat to opaque black.
fn assert_opaque_clear(
    rt: &Runtime<PetDeleteConfirmCopyState>,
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
    rt: &Runtime<PetDeleteConfirmCopyState>,
    width: f32,
    height: f32,
    context: &str,
) {
    for element in rt.elements() {
        let r = element.rect;
        assert!(
            r[0] >= -0.01
                && r[0] + r[2] <= width + 0.01
                && r[1] >= -0.01
                && r[1] + r[3] <= height + 0.01,
            "{} overflows {width}x{height}pt ({context}): {r:?}",
            element.key.unwrap_or_default()
        );
    }
}

#[test]
fn fixtures_match_the_shipped_en_de_catalog() {
    let en = locale_index("en");
    let de = locale_index("de");
    assert_eq!(text_in(en, key("pets.delete.confirmTitle")), TITLE_EN);
    assert_eq!(text_in(en, key("pets.delete.confirmBody")), BODY_EN);
    assert_eq!(text_in(de, key("pets.delete.confirmTitle")), TITLE_DE);
    assert_eq!(text_in(de, key("pets.delete.confirmBody")), BODY_DE);
}

#[test]
fn parse_props_enforces_strict_three_field_contract() {
    let base = props_json();
    let parsed = parse_props(&base).unwrap();
    assert_eq!(parsed, PetDeleteConfirmCopyProps {
        title_text: TITLE_EN.to_owned(),
        body_text: BODY_EN.to_owned(),
        seat: 72,
    });
    assert_eq!((MIN_SEAT, MAX_SEAT), (38, 220));
    assert_eq!((TITLE_COLUMNS, BODY_COLUMNS), (18, 24));
    assert_eq!((TITLE_LINE, BODY_LINE, BODY_MARGIN), (17, 17, 4.0));
    assert_eq!((COPY_PAD_X, COPY_PAD_TOP), (8.0, 8.0));

    let replace = |from: &str, to: &str| base.replace(from, to);
    let title_quoted = format!("\"{TITLE_EN}\"");
    let body_quoted = format!("\"{BODY_EN}\"");
    let title_field = format!("\"titleText\": {title_quoted},");
    let body_field = format!("\"bodyText\": {body_quoted},");

    // Host-resolved German strings and their exact seat cross the boundary unchanged.
    let de = replace(&title_quoted, &format!("\"{TITLE_DE}\""))
        .replace(&body_quoted, &format!("\"{BODY_DE}\""))
        .replace("\"seat\": 72", "\"seat\": 106");
    let de = parse_props(&de).unwrap();
    assert_eq!(de.title_text, TITLE_DE);
    assert_eq!(de.body_text, BODY_DE);
    assert_eq!(de.seat, 106);

    for seat in [MIN_SEAT, 72, 106, 208, MAX_SEAT] {
        assert_eq!(
            parse_props(&replace("\"seat\": 72", &format!("\"seat\": {seat}")))
                .unwrap()
                .seat,
            seat
        );
    }

    // Quotes, apostrophes and ampersands in future translations still decode.
    let markup = "A & B's \"pet\" <tag>";
    let json = replace(&body_quoted, "\"A & B's \\\"pet\\\" <tag>\"");
    assert_eq!(parse_props(&json).unwrap().body_text, markup);

    for (json, expected) in [
        ("{".to_owned(), "invalid props JSON"),
        ("[]".to_owned(), "must be an object"),
        ("{}".to_owned(), "string `titleText`"),
        (replace(&title_quoted, "\"\""), "non-empty `titleText`"),
        (replace(&title_quoted, "\"   \""), "non-empty `titleText`"),
        (replace(&title_quoted, "7"), "string `titleText`"),
        (replace(&title_field, ""), "string `titleText`"),
        (replace(&body_quoted, "\"\""), "non-empty `bodyText`"),
        (replace(&body_quoted, "\" \""), "non-empty `bodyText`"),
        (replace(&body_quoted, "null"), "string `bodyText`"),
        (replace(&body_field, ""), "string `bodyText`"),
        (replace("\"seat\": 72", "\"seat\": 37"), "38..=220"),
        (replace("\"seat\": 72", "\"seat\": 221"), "38..=220"),
        (replace("\"seat\": 72", "\"seat\": 0"), "38..=220"),
        (replace("\"seat\": 72", "\"seat\": -72"), "38..=220"),
        (replace("\"seat\": 72", "\"seat\": 72.5"), "38..=220"),
        (replace("\"seat\": 72", "\"seat\": \"72\""), "38..=220"),
        (replace("\"seat\": 72", "\"seat\": null"), "38..=220"),
        (replace("\"seat\": 72", "\"seat\": true"), "38..=220"),
        (replace(",\n    \"seat\": 72", ""), "38..=220"),
        (
            replace("\"seat\": 72", "\"seat\": 72, \"petId\": \"pet_1\""),
            "exactly titleText, bodyText and seat",
        ),
        (
            replace("\"seat\": 72", "\"seat\": 72, \"name\": \"Mia\""),
            "exactly titleText, bodyText and seat",
        ),
        (
            replace("\"seat\": 72", "\"seat\": 72, \"sheetUrl\": \"/api/pets/pet_1/sheet\""),
            "exactly titleText, bodyText and seat",
        ),
        (
            replace("\"seat\": 72", "\"seat\": 72, \"onDelete\": null"),
            "exactly titleText, bodyText and seat",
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
        assert!(
            !raw.contains(TITLE_EN) && !raw.contains(BODY_EN),
            "the host p elements own the accessible delete confirmation"
        );
        assert!(
            !rt.accessibility_json().to_string().contains("pet-delete-confirm-copy"),
            "a11y tree must not contain the island"
        );
        assert_eq!(elem(&rt, "pet-delete-confirm-copy").label, None);
        assert_eq!(
            elem(&rt, "pet-delete-confirm-copy").test_id.as_deref(),
            Some("pet-delete-confirm-copy")
        );
        assert_eq!(
            elem(&rt, "pet-delete-confirm-copy-title").text.as_deref(),
            Some(TITLE_EN)
        );
        assert_eq!(
            elem(&rt, "pet-delete-confirm-copy-body").text.as_deref(),
            Some(BODY_EN)
        );
        for host_testid in [
            "pet-row",
            "pet-radio",
            "pet-actions",
            "pet-menu",
            "pet-menu-delete",
            "pet-delete-confirm",
            "pet-delete-error",
            "pet-delete-cancel",
            "pet-delete-confirm-button",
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
            "host cancel and confirm buttons stay host-focused (dark={dark})"
        );
    }
}

#[test]
fn clear_color_is_opaque_and_inks_reach_aa_and_radius_is_inset() {
    for dark in [false, true] {
        let t = Tokens::resolve(dark);
        let bg = fill(&t);
        let title = title_ink(&t);
        let body = body_ink(&t);
        assert_eq!(bg, t.bg_surface(), "no danger() fill in the island");
        assert_ne!(bg, t.danger(), "host border-error/40 stays sole red accent");
        assert_eq!(title, t.text_primary());
        assert_eq!([bg.a, title.a, body.a], [1.0; 3]);
        assert_eq!(t.radius_sm(), 8.0, "rounded-row token");
        assert_eq!(inner_radius(&t), 7.0, "8 pt host radius inset 1 px");
        assert_ne!(body, t.text_muted(), "body ink darkened in dark={dark}");

        assert!(
            t.contrast(title, bg) >= MIN_TEXT_CONTRAST,
            "title AA on bg_surface in dark={dark}: {:.2}",
            t.contrast(title, bg)
        );
        assert!(
            t.contrast(body, bg) >= MIN_TEXT_CONTRAST,
            "body AA on bg_surface in dark={dark}: {:.2}",
            t.contrast(body, bg)
        );

        let rt = runtime(parse_props(&props_json()).unwrap(), dark);
        let root = elem(&rt, "pet-delete-confirm-copy");
        assert_eq!(root.fill, bg);
        assert_eq!(root.effective_fill, Some(bg));
        assert_eq!(root.radius, inner_radius(&t));
        assert_eq!(elem(&rt, "pet-delete-confirm-copy-title").text_color, Some(title));
        assert_eq!(elem(&rt, "pet-delete-confirm-copy-body").text_color, Some(body));
        assert_opaque_clear(&rt, bg, &format!("dark={dark}"));
    }
}

#[test]
fn demo_props_match_the_host_seat_formula() {
    #[cfg(not(target_arch = "wasm32"))]
    {
        assert_eq!(parse_props(DEMO_PROPS).unwrap(), parse_props(&props_json()).unwrap());
        let demo = demo_state().props;
        assert_eq!(demo.title_text, TITLE_EN);
        assert_eq!(demo.body_text, BODY_EN);
        assert_eq!(host_seat(&demo.title_text, &demo.body_text), Some(demo.seat));
        assert_eq!(demo.seat, 72);
    }
}

#[test]
fn host_seat_formula_matches_real_en_and_de_copy() {
    // Hand-computed from the en/de catalogs:
    // en: title 16 -> 1, body 68 -> 3 => 17*1 + 4 + 17*3 = 72
    // de: title 24 -> 2, body 91 -> 4 => 17*2 + 4 + 17*4 = 106
    assert_eq!((TITLE_EN.chars().count(), BODY_EN.chars().count()), (16, 68));
    assert_eq!((TITLE_DE.chars().count(), BODY_DE.chars().count()), (24, 91));
    assert_eq!(TITLE_EN.chars().count().div_ceil(TITLE_COLUMNS).max(1), 1);
    assert_eq!(BODY_EN.chars().count().div_ceil(BODY_COLUMNS).max(1), 3);
    assert_eq!(TITLE_DE.chars().count().div_ceil(TITLE_COLUMNS).max(1), 2);
    assert_eq!(BODY_DE.chars().count().div_ceil(BODY_COLUMNS).max(1), 4);
    assert_eq!(host_seat(TITLE_EN, BODY_EN), Some(72));
    assert_eq!(host_seat(TITLE_DE, BODY_DE), Some(106));
    // Minimal copy: 17 + 4 + 17 = 38 pt (exactly the formula floor).
    assert_eq!(host_seat("x", "y"), Some(MIN_SEAT));
    // Cap boundary: 17 + 4 + 17*11 = 208 mounts; 12 body lines = 225 does not.
    assert_eq!(host_seat("x", &"z".repeat(BODY_COLUMNS * 11)), Some(208));
    assert_eq!(host_seat("x", &"z".repeat(BODY_COLUMNS * 12)), None);
    assert_eq!(host_seat(TITLE_EN, &"x".repeat(1_000)), None);
    for glyph in ["A", "界", "🙂"] {
        assert_eq!(host_seat(&glyph.repeat(400), "y"), None);
        assert_eq!(host_seat("x", &glyph.repeat(600)), None);
    }
}

#[test]
fn narrow_seat_fits_real_en_and_de_copy_left_and_top_aligned() {
    let cases = [(TITLE_EN, BODY_EN, 72), (TITLE_DE, BODY_DE, 106)];
    for (title, body, seat) in cases {
        let props = PetDeleteConfirmCopyProps {
            title_text: title.to_owned(),
            body_text: body.to_owned(),
            seat,
        };
        let height = overlay_height(&props);
        for dark in [false, true] {
            let t = Tokens::resolve(dark);
            let rt = runtime_at(props.clone(), dark, NARROW_WIDTH);
            let root = elem(&rt, "pet-delete-confirm-copy");
            let title_el = elem(&rt, "pet-delete-confirm-copy-title");
            let body_el = elem(&rt, "pet-delete-confirm-copy-body");

            assert_eq!(root.rect, [0.0, 0.0, NARROW_WIDTH, height]);
            assert_eq!(root.radius, inner_radius(&t));
            assert_eq!(root.fill, fill(&t));
            assert_eq!(title_el.text.as_deref(), Some(title));
            assert_eq!(body_el.text.as_deref(), Some(body));
            assert_eq!(
                title_el.text_style.as_ref().map(|s| (s.size, s.weight, s.line_height)),
                Some((TITLE_FONT.size, TITLE_FONT.weight, TITLE_FONT.line_height))
            );
            assert_eq!(
                body_el.text_style.as_ref().map(|s| (s.size, s.weight, s.line_height)),
                Some((BODY_FONT.size, BODY_FONT.weight, BODY_FONT.line_height))
            );
            assert_eq!(title_el.text_color, Some(title_ink(&t)));
            assert_eq!(body_el.text_color, Some(body_ink(&t)));

            // Host `p-2` top padding (8 pt) inside the 1 px inset border,
            // followed by the title and the `mt-1` body.
            assert_eq!(title_el.rect[0], COPY_PAD_X, "host p-2 inset (dark={dark})");
            assert_eq!(title_el.rect[1], COPY_PAD_TOP, "host p-2 top inset (dark={dark})");
            assert!(
                title_el.rect[2] > 0.0 && title_el.rect[2] <= NARROW_TEXT_WIDTH + 0.01,
                "title stays inside the 252 pt conservative column: {:?}",
                title_el.rect
            );
            assert_eq!(body_el.rect[0], COPY_PAD_X);
            assert!(
                (body_el.rect[1] - (title_el.rect[1] + title_el.rect[3] + BODY_MARGIN)).abs()
                    < 0.1,
                "body follows title by mt-1 (dark={dark}, {title}): title={:?} body={:?}",
                title_el.rect,
                body_el.rect
            );
            assert!(
                body_el.rect[2] > 0.0 && body_el.rect[2] <= NARROW_TEXT_WIDTH + 0.01,
                "body stays inside the 252 pt conservative column: {:?}",
                body_el.rect
            );
            assert_eq!(root.rect[3], (seat as f32) + COPY_PAD_TOP);
            assert!(
                body_el.rect[1] + body_el.rect[3] <= root.rect[3] + 0.01,
                "copy plus top padding fits the overlay (dark={dark}): {:?} vs {:?}",
                body_el.rect,
                root.rect
            );

            for text_el in [&title_el, &body_el] {
                assert!(
                    !text_el.truncate && !text_el.text_cut,
                    "no clipped lines at {NARROW_WIDTH}pt (dark={dark}): {:?}",
                    text_el.text
                );
                let size = text_el.text_size.expect("laid-out text size");
                assert!(
                    size[1] <= text_el.rect[3] + 1.0,
                    "every wrapped line fits its box (dark={dark}): {:?} vs {:?}",
                    size,
                    text_el.rect
                );
            }
            assert_inside_seat(
                &rt,
                NARROW_WIDTH,
                height,
                &format!("narrow copy {title} / {} chars, dark={dark}", body.chars().count()),
            );
            assert_eq!(rt.scroll_max_f64("pet-delete-confirm-copy"), None, "no scroll viewport");
            assert_opaque_clear(&rt, fill(&t), &format!("narrow copy {title}, dark={dark}"));

            // The same seat also fits the 390 px viewport (338 pt overlay).
            let wide = runtime_at(props.clone(), dark, PHONE_WIDTH);
            for key in ["pet-delete-confirm-copy-title", "pet-delete-confirm-copy-body"] {
                let text_el = elem(&wide, key);
                assert!(!text_el.truncate && !text_el.text_cut, "no clipped lines at 390 px");
            }
            assert_inside_seat(
                &wide,
                PHONE_WIDTH,
                height,
                &format!("390px copy {title}, dark={dark}"),
            );
            assert_eq!(wide.scroll_max_f64("pet-delete-confirm-copy"), None);
        }
    }
}

#[test]
fn seat_sweep_from_formula_min_stays_within_canvas() {
    let mut seats: Vec<i32> = (MIN_SEAT..=MAX_SEAT).step_by(15).collect();
    seats.extend([MIN_SEAT, 208, MAX_SEAT]);
    for seat in seats {
        let props = PetDeleteConfirmCopyProps {
            title_text: "x".to_owned(),
            body_text: "y".to_owned(),
            seat,
        };
        let height = overlay_height(&props);
        for dark in [false, true] {
            let t = Tokens::resolve(dark);
            let rt = runtime_at(props.clone(), dark, NARROW_WIDTH);
            let root = elem(&rt, "pet-delete-confirm-copy");
            let title_el = elem(&rt, "pet-delete-confirm-copy-title");
            let body_el = elem(&rt, "pet-delete-confirm-copy-body");
            assert_eq!(
                root.rect,
                [0.0, 0.0, NARROW_WIDTH, height],
                "seat sweep {seat}, dark={dark}"
            );
            assert_eq!(root.radius, inner_radius(&t), "radius on every seat sweep {seat}");
            assert_eq!(title_el.rect[1], COPY_PAD_TOP);
            assert_eq!(body_el.rect[0], COPY_PAD_X);
            assert!(!title_el.truncate && !body_el.truncate && !body_el.text_cut,
                "short copy fits {seat}pt");
            assert_inside_seat(
                &rt,
                NARROW_WIDTH,
                height,
                &format!("seat sweep {seat}, dark={dark}"),
            );
            assert_eq!(rt.scroll_max_f64("pet-delete-confirm-copy"), None);
            assert_opaque_clear(&rt, fill(&t), &format!("seat sweep {seat}, dark={dark}"));
        }
    }
}

#[test]
fn web_mirror_marks_every_island_node_a11y_hidden() {
    for (title, body, seat) in [
        (TITLE_EN, BODY_EN, 72),
        (TITLE_DE, BODY_DE, 106),
        ("Delete A & B's pet?", "Remove it's sheet & its details.", 72),
    ] {
        let props = PetDeleteConfirmCopyProps {
            title_text: title.to_owned(),
            body_text: body.to_owned(),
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
            // The web mirror HTML-escapes text (`'` → `&#39;`, `&` → `&amp;`).
            let escaped = |s: &str| s.replace('&', "&amp;").replace('\'', "&#39;");
            for (key, text) in [
                ("pet-delete-confirm-copy-title", title),
                ("pet-delete-confirm-copy-body", body),
            ] {
                let node = nodes
                    .iter()
                    .find(|node| node.path.ends_with(key))
                    .unwrap_or_else(|| panic!("mirror node {key}"));
                assert!(
                    node.inner.contains(escaped(text).as_str()),
                    "mirror {key}: {}",
                    node.inner
                );
                assert!(node.attrs.contains("aria-hidden=\"true\""));
            }
        }
    }
}
