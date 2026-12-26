//! Headless tests for the `openchat-settings-nav-group-label-copy` Rune island
//! (#165, #261).

use super::*;
use crate::i18n::{key, locale_index, text_in};
use rune::{Env, Key, KeyEvent, Mods, Runtime};

const DT: f64 = 1.0 / 60.0;
/// Narrowest 320 px viewport overlay: drawer 272 − 1 `border-e` − 24 `p-3`.
const NARROW_WIDTH: f32 = 247.0;
/// Mobile drawer at a 390 px viewport: 340 − 1 − 24.
const PHONE_WIDTH: f32 = 315.0;
/// Desktop sidebar mount: `lg:w-64`.
const DESKTOP_WIDTH: f32 = 256.0;

/// Byte-exact mirrors of the shipped uppercased en/de `SETTINGS_GROUPS` labels.
const LABELS_EN: [&str; 6] = [
    "IDENTITY",
    "APP BEHAVIOUR",
    "DATA & PRIVACY",
    "INTEGRATIONS",
    "COMPANION",
    "ADMINISTRATION",
];
const LABELS_DE: [&str; 6] = [
    "IDENTITÄT",
    "APP-VERHALTEN",
    "DATEN & DATENSCHUTZ",
    "INTEGRATIONEN",
    "COMPANION",
    "VERWALTUNG",
];
const KEYS: [&str; 6] = [
    "settings.group.identity",
    "settings.group.appBehaviour",
    "settings.group.dataPrivacy",
    "settings.group.integrations",
    "settings.group.companion",
    "settings.group.administration",
];

/// Byte-exact mirror of `DEMO_PROPS` for replace-based parse fixtures.
fn props_json() -> String {
    r#"{
    "labelText": "DATA & PRIVACY",
    "seat": 21
}"#
    .to_owned()
}

fn elem(
    rt: &Runtime<SettingsNavGroupLabelCopyState>,
    key: &str,
) -> rune::ElementInfo {
    rt.elements()
        .into_iter()
        .find(|el| el.key.as_deref() == Some(key))
        .unwrap_or_else(|| panic!("no live element keyed {key}"))
}

fn runtime_at(
    props: SettingsNavGroupLabelCopyProps,
    dark: bool,
    width: f32,
) -> Runtime<SettingsNavGroupLabelCopyState> {
    let size = (width, props.seat as f32);
    let mut rt = rune::AppSpec::without_init("OpenChat", size, view)
        .with_state(SettingsNavGroupLabelCopyState::from_props(props))
        .headless_runtime(size, Env::new(dark, 1.0));
    rt.frame(0.0);
    rt
}

fn runtime(
    props: SettingsNavGroupLabelCopyProps,
    dark: bool,
) -> Runtime<SettingsNavGroupLabelCopyState> {
    runtime_at(props, dark, NARROW_WIDTH)
}

/// Rune derives the canvas clear colour from the root fill; a translucent root
/// would clear an unpainted seat to opaque black.
fn assert_opaque_clear(
    rt: &Runtime<SettingsNavGroupLabelCopyState>,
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
    rt: &Runtime<SettingsNavGroupLabelCopyState>,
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
fn fixtures_match_the_shipped_en_de_group_catalogs() {
    let en = locale_index("en");
    let de = locale_index("de");
    for (i, name) in KEYS.iter().enumerate() {
        assert_eq!(text_in(en, key(name)).to_uppercase(), LABELS_EN[i]);
        assert_eq!(text_in(de, key(name)).to_uppercase(), LABELS_DE[i]);
    }
    assert_eq!(CANVAS_WIDTH, 247.0);
    assert_eq!(TEXT_WIDTH, 223.0);
    assert_eq!(GROUP_COLUMNS, 16);
    assert!(
        TEXT_WIDTH / GROUP_COLUMNS as f32 >= LABEL_FONT.size + LABEL_FONT.tracking,
        "full-width glyph plus tracking must fit one column"
    );
    assert!(
        TEXT_WIDTH / ((GROUP_COLUMNS + 1) as f32) < LABEL_FONT.size + LABEL_FONT.tracking,
        "17 columns would be unsafe"
    );
    assert_eq!((LABEL_FONT.size, LABEL_FONT.weight, LABEL_FONT.line_height, LABEL_FONT.tracking), (13.0, 500.0, 17.0, 0.325));
    assert_eq!((PAD_X, BOTTOM_PAD), (12.0, 4.0));
    assert_eq!((MIN_SEAT, MAX_SEAT), (21, 120));
}

#[test]
fn parse_props_enforces_strict_two_field_contract() {
    let base = props_json();
    let parsed = parse_props(&base).unwrap();
    assert_eq!(parsed, SettingsNavGroupLabelCopyProps {
        label_text: "DATA & PRIVACY".to_owned(),
        seat: 21,
    });

    let replace = |from: &str, to: &str| base.replace(from, to);
    let label_quoted = "\"DATA & PRIVACY\"";
    let label_field = "\"labelText\": \"DATA & PRIVACY\",";

    // Host-resolved German string crosses unchanged, with its own 38 pt seat.
    let de = replace(label_quoted, "\"DATEN & DATENSCHUTZ\"")
        .replace("\"seat\": 21", "\"seat\": 38");
    let de = parse_props(&de).unwrap();
    assert_eq!((de.label_text.as_str(), de.seat), ("DATEN & DATENSCHUTZ", 38));
    assert_eq!(host_seat(&de.label_text), Some(38));

    for seat in [MIN_SEAT, 38, 55, 72, 89, 106, MAX_SEAT] {
        assert_eq!(
            parse_props(&replace("\"seat\": 21", &format!("\"seat\": {seat}")))
                .unwrap()
                .seat,
            seat
        );
    }

    // Ampersands, apostrophes and quotes in future translations still decode.
    let markup = "DATA & PRIVACY'S \"NOTES\"";
    let json = replace(label_quoted, "\"DATA & PRIVACY'S \\\"NOTES\\\"\"");
    assert_eq!(parse_props(&json).unwrap().label_text, markup);

    for (json, expected) in [
        ("{".to_owned(), "invalid props JSON"),
        ("[]".to_owned(), "must be an object"),
        ("{}".to_owned(), "string `labelText`"),
        (replace(label_quoted, "\"\""), "non-empty `labelText`"),
        (replace(label_quoted, "\"   \""), "non-empty `labelText`"),
        (replace(label_quoted, "7"), "string `labelText`"),
        (replace(label_quoted, "null"), "string `labelText`"),
        (replace(&label_field, ""), "string `labelText`"),
        (replace("\"seat\": 21", "\"seat\": 20"), "21..=120"),
        (replace("\"seat\": 21", "\"seat\": 121"), "21..=120"),
        (replace("\"seat\": 21", "\"seat\": 0"), "21..=120"),
        (replace("\"seat\": 21", "\"seat\": -21"), "21..=120"),
        (replace("\"seat\": 21", "\"seat\": 21.5"), "21..=120"),
        (replace("\"seat\": 21", "\"seat\": \"21\""), "21..=120"),
        (replace("\"seat\": 21", "\"seat\": true"), "21..=120"),
        (base.replace(",\n    \"seat\": 21", ""), "21..=120"),
        (
            replace("\"seat\": 21", "\"seat\": 21, \"query\": \"dat\""),
            "exactly labelText and seat",
        ),
        (
            replace("\"seat\": 21", "\"seat\": 21, \"groupId\": \"dataPrivacy\""),
            "exactly labelText and seat",
        ),
        (
            replace("\"seat\": 21", "\"seat\": 21, \"route\": \"/settings/data\""),
            "exactly labelText and seat",
        ),
        (
            replace("\"seat\": 21", "\"seat\": 21, \"onNavigate\": null"),
            "exactly labelText and seat",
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
    for (label, seat) in [("DATA & PRIVACY", 21), ("DATEN & DATENSCHUTZ", 38)] {
        let props = SettingsNavGroupLabelCopyProps {
            label_text: label.to_owned(),
            seat,
        };
        for dark in [false, true] {
            let mut rt = runtime(props.clone(), dark);
            rt.set_tab_visits_controls(true);

            let raw = rt.a11y_json();
            let entries: Vec<Value> =
                rune_json::parse_owned(&raw).expect("a11y_json is valid").into_array().expect("array");
            assert!(entries.is_empty(), "a11y-hidden island leaks into mirror: {raw}");
            assert!(
                !raw.contains(label),
                "the host h2 owns the accessible heading and aria-labelledby target"
            );
            assert!(
                !rt.accessibility_json().to_string().contains("settings-nav-group-label-copy"),
                "a11y tree must not contain the island"
            );
            assert_eq!(elem(&rt, "settings-nav-group-label-copy").label, None);
            assert_eq!(
                elem(&rt, "settings-nav-group-label-copy").test_id.as_deref(),
                Some("settings-nav-group-label-copy")
            );
            assert_eq!(
                elem(&rt, "settings-nav-group-label-copy-label").text.as_deref(),
                Some(label)
            );
            for host_testid in [
                "settings-nav",
                "settings-search",
                "settings-search-empty",
                "settings-nav-list",
                "settings-group-identity",
                "settings-group-dataPrivacy",
                "settings-nav-link",
                "settings-index-trigger",
                "settings-drawer",
                "settings-drawer-panel",
                "settings-drawer-close",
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
                "no tab stops in the island (dark={dark})"
            );
        }
    }
}

#[test]
fn clear_color_is_opaque_and_label_ink_reaches_aa_on_bg_app() {
    for dark in [false, true] {
        let t = Tokens::resolve(dark);
        let background = fill(&t);
        let label = label_ink(&t);
        assert_eq!(background, t.bg_app());
        assert_eq!([background.a, label.a], [1.0; 2]);
        assert!(
            t.contrast(label, background) >= MIN_TEXT_CONTRAST,
            "label AA on bg_app in dark={dark}: {:.3}:1",
            t.contrast(label, background)
        );
        // Host CSS makes --oc-bg-app == --oc-bg-sidebar in both themes; Rune's
        // own dark theme.json tokens differ by 4/255 (see island doc comment).
        if !dark {
            assert_eq!(background, t.bg_sidebar(), "light host tokens are identical");
        } else {
            assert_ne!(background, t.bg_sidebar(), "documented Rune dark-token delta");
        }

        let rt = runtime(parse_props(&props_json()).unwrap(), dark);
        let root = elem(&rt, "settings-nav-group-label-copy");
        assert_eq!(root.fill, background);
        assert_eq!(root.effective_fill, Some(background));
        assert_eq!(elem(&rt, "settings-nav-group-label-copy-label").text_color, Some(label));
        assert_opaque_clear(&rt, background, &format!("dark={dark}"));
    }
}

#[test]
fn demo_props_match_the_host_seat_formula() {
    #[cfg(not(target_arch = "wasm32"))]
    {
        assert_eq!(parse_props(DEMO_PROPS).unwrap(), parse_props(&props_json()).unwrap());
        let demo = demo_state().props;
        assert_eq!(demo.label_text.as_str(), "DATA & PRIVACY");
        assert_eq!(host_seat(&demo.label_text), Some(demo.seat));
        assert_eq!(demo.seat, 21);
    }
}

#[test]
fn host_seat_formula_matches_hand_computed_real_en_and_de_copy() {
    // Hand-computed from the shipped en/de SETTINGS_GROUPS catalogs at 16
    // conservative code-point columns (223/16 = 13.9375 pt/col ≥ 13 + 0.325)
    // and 17 pt/line + 4 pt pb-1:
    // en max 14 chars ("ADMINISTRATION", "DATA & PRIVACY") -> 1 line = 21 pt
    // de max 19 chars ("DATEN & DATENSCHUTZ") -> 2 lines = 38 pt
    for label in LABELS_EN {
        assert_eq!(label.chars().count().div_ceil(GROUP_COLUMNS).max(1), 1);
        assert_eq!(host_seat(label), Some(21));
    }
    for label in LABELS_DE {
        let lines = label.chars().count().div_ceil(GROUP_COLUMNS).max(1);
        assert_eq!(host_seat(label), Some((17 * lines + 4) as i32));
    }
    assert_eq!(host_seat("DATA & PRIVACY"), Some(21));
    assert_eq!(host_seat("DATEN & DATENSCHUTZ"), Some(38));
    assert_eq!(LABEL_LINE + BOTTOM_PAD as i32, MIN_SEAT);

    // Floor = formula minimum (one line + pb-1), defensive for empty input too.
    assert_eq!(host_seat("x"), Some(MIN_SEAT));
    assert_eq!(host_seat(""), Some(MIN_SEAT));

    // Cap boundary: 6 lines = 106 pt mounts; 7 lines = 123 pt does not.
    assert_eq!(host_seat(&"x".repeat(GROUP_COLUMNS * 6)), Some(106));
    assert_eq!(host_seat(&"x".repeat(GROUP_COLUMNS * 6 + 1)), None);
    assert_eq!(host_seat(&"x".repeat(GROUP_COLUMNS * 7)), None);
    assert_eq!(host_seat(&"x".repeat(1_000)), None);
    for glyph in ["A", "界", "🙂"] {
        assert_eq!(host_seat(&glyph.repeat(400)), None);
    }
}

#[test]
fn narrow_seat_fits_real_en_and_de_copy_left_and_top_aligned() {
    let cases = [
        ("DATA & PRIVACY", 21),
        ("DATEN & DATENSCHUTZ", 38),
        ("ADMINISTRATION", 21),
        ("APP-VERHALTEN", 21),
    ];
    for (label, seat) in cases {
        let props = SettingsNavGroupLabelCopyProps {
            label_text: label.to_owned(),
            seat,
        };
        assert_eq!(host_seat(label), Some(seat));
        for dark in [false, true] {
            let t = Tokens::resolve(dark);
            let rt = runtime_at(props.clone(), dark, NARROW_WIDTH);
            let root = elem(&rt, "settings-nav-group-label-copy");
            let label_el = elem(&rt, "settings-nav-group-label-copy-label");

            assert_eq!(root.rect, [0.0, 0.0, NARROW_WIDTH, seat as f32]);
            assert_eq!(root.fill, fill(&t));
            assert_eq!(label_el.text.as_deref(), Some(label));
            assert_eq!(
                label_el.text_style.as_ref().map(|s| (s.size, s.weight, s.line_height, s.tracking)),
                Some((LABEL_FONT.size, LABEL_FONT.weight, LABEL_FONT.line_height, LABEL_FONT.tracking))
            );
            assert_eq!(label_el.text_color, Some(label_ink(&t)));

            // Host `px-3` mirrored on the root; label starts at y=0 (no `pt`),
            // and the bottom 4 pt `pb-1` stays blank inside the root fill.
            assert_eq!(label_el.rect[0], PAD_X, "host px-3 left inset (dark={dark})");
            assert_eq!(label_el.rect[1], 0.0, "no pt drift (dark={dark}, {label})");
            assert!(
                label_el.rect[2] > 0.0 && label_el.rect[2] <= TEXT_WIDTH + 0.01,
                "label stays inside the 223 pt conservative column: {:?}",
                label_el.rect
            );
            assert!(
                label_el.rect[1] + label_el.rect[3] <= seat as f32 - BOTTOM_PAD + 0.01,
                "copy stops before pb-1 bottom padding (dark={dark}): {:?} seat={seat}",
                label_el.rect
            );
            assert!(
                !label_el.truncate && !label_el.text_cut,
                "no clipped lines at {NARROW_WIDTH}pt (dark={dark}): {label}"
            );
            let size = label_el.text_size.expect("laid-out text size");
            assert!(
                size[1] <= label_el.rect[3] + 1.0,
                "the line fits its box (dark={dark}): {size:?} vs {:?}",
                label_el.rect
            );
            assert_inside_seat(&rt, NARROW_WIDTH, seat, &format!("{label}, dark={dark}"));
            assert_eq!(rt.scroll_max_f64("settings-nav-group-label-copy"), None, "no scroll viewport");
            assert_opaque_clear(&rt, fill(&t), &format!("{label}, dark={dark}"));

            // The same seat also fits the desktop sidebar (256 pt) and a
            // 390 px mobile drawer (315 pt).
            for width in [DESKTOP_WIDTH, PHONE_WIDTH] {
                let wide = runtime_at(props.clone(), dark, width);
                assert_eq!(elem(&wide, "settings-nav-group-label-copy").rect[0], 0.0);
                assert_eq!(elem(&wide, "settings-nav-group-label-copy-label").rect[0], PAD_X);
                let wide_label = elem(&wide, "settings-nav-group-label-copy-label");
                assert!(!wide_label.truncate && !wide_label.text_cut, "no clipping at {width}pt");
                assert_inside_seat(&wide, width, seat, &format!("{width}pt {label}, dark={dark}"));
                assert_eq!(wide.scroll_max_f64("settings-nav-group-label-copy"), None);
            }
        }
    }
}

#[test]
fn seat_sweep_from_formula_min_stays_within_canvas() {
    let mut seats: Vec<i32> = (MIN_SEAT..=MAX_SEAT).step_by(11).collect();
    seats.extend([MIN_SEAT, 106, MAX_SEAT]);
    for seat in seats {
        let props = SettingsNavGroupLabelCopyProps {
            label_text: "x".to_owned(),
            seat,
        };
        for dark in [false, true] {
            let t = Tokens::resolve(dark);
            let rt = runtime_at(props.clone(), dark, NARROW_WIDTH);
            assert_eq!(
                elem(&rt, "settings-nav-group-label-copy").rect,
                [0.0, 0.0, NARROW_WIDTH, seat as f32],
                "seat sweep {seat}, dark={dark}"
            );
            assert_eq!(elem(&rt, "settings-nav-group-label-copy-label").rect[0], PAD_X);
            assert_eq!(elem(&rt, "settings-nav-group-label-copy-label").rect[1], 0.0);
            assert!(
                !elem(&rt, "settings-nav-group-label-copy-label").truncate,
                "short copy fits {seat}pt"
            );
            assert_inside_seat(&rt, NARROW_WIDTH, seat, &format!("seat sweep {seat}, dark={dark}"));
            assert_eq!(rt.scroll_max_f64("settings-nav-group-label-copy"), None);
            assert_opaque_clear(&rt, fill(&t), &format!("seat sweep {seat}, dark={dark}"));
        }
    }
}

#[test]
fn web_mirror_marks_every_island_node_a11y_hidden_and_escapes_text() {
    for label in ["DATA & PRIVACY", "DATEN & DATENSCHUTZ", "DATA & PRIVACY'S"] {
        let props = SettingsNavGroupLabelCopyProps {
            label_text: label.to_owned(),
            seat: host_seat(label).unwrap(),
        };
        let escaped = label.replace('&', "&amp;").replace('\'', "&#39;");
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
            for (suffix, expected) in [
                ("settings-nav-group-label-copy", ""),
                ("settings-nav-group-label-copy-label", escaped.as_str()),
            ] {
                let node = nodes.iter()
                    .find(|node| node.path.ends_with(suffix))
                    .unwrap_or_else(|| panic!("mirror node {suffix}"));
                if !expected.is_empty() {
                    assert!(node.inner.contains(expected), "mirror {suffix}: {}", node.inner);
                }
                assert!(node.attrs.contains("aria-hidden=\"true\""));
            }
        }
    }
}
