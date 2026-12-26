//! Headless tests for the `openchat-worktrees-note-copy` Rune island (#165, #261).

use super::*;
use rune::{Env, Key, KeyEvent, Mods, Runtime};

const DT: f64 = 1.0 / 60.0;
/// Narrowest overlay width: 320 px viewport − 32 pt parent `px-4` − 2 pt host
/// `border-subtle` (the `inset-x-[1px]` overlay sits inside the 1 px borders).
/// Its `px-3` leaves the 262 pt text column used by the host seat estimate.
const NARROW_WIDTH: f32 = 286.0;
const NARROW_TEXT_WIDTH: f32 = 262.0;
/// 390 px viewport with the same `px-4` and inset borders.
const PHONE_WIDTH: f32 = 356.0;

const NOTE_EN: &str = "Parallel tasks should each run in their own worktree. Removal is refused while uncommitted changes exist; forcing it discards them.";
const NOTE_DE: &str = "Parallele Aufgaben sollten jeweils in einem eigenen Worktree laufen. Solange unbestätigte Änderungen existieren, wird das Entfernen abgelehnt; Erzwingen verwirft sie.";

/// Byte-exact mirror of `DEMO_PROPS` for replace-based parse fixtures.
fn props_json() -> String {
    r#"{
    "noteText": "Parallel tasks should each run in their own worktree. Removal is refused while uncommitted changes exist; forcing it discards them.",
    "seat": 176
}"#
    .to_owned()
}

fn elem(rt: &Runtime<WorktreesNoteCopyState>, key: &str) -> rune::ElementInfo {
    rt.elements()
        .into_iter()
        .find(|el| el.key.as_deref() == Some(key))
        .unwrap_or_else(|| panic!("no live element keyed {key}"))
}

fn runtime_at(
    props: WorktreesNoteCopyProps,
    dark: bool,
    width: f32,
) -> Runtime<WorktreesNoteCopyState> {
    let size = (width, props.seat as f32);
    let mut rt = rune::AppSpec::without_init("OpenChat", size, view)
        .with_state(WorktreesNoteCopyState::from_props(props))
        .headless_runtime(size, Env::new(dark, 1.0));
    rt.frame(0.0);
    rt
}

fn runtime(props: WorktreesNoteCopyProps, dark: bool) -> Runtime<WorktreesNoteCopyState> {
    runtime_at(props, dark, PHONE_WIDTH)
}

/// Rune derives the canvas clear colour from the root fill; a translucent root
/// would clear an unpainted seat to opaque black.
fn assert_opaque_clear(
    rt: &Runtime<WorktreesNoteCopyState>,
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
    rt: &Runtime<WorktreesNoteCopyState>,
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
fn parse_props_enforces_strict_two_field_contract() {
    let base = props_json();
    let parsed = parse_props(&base).unwrap();
    assert_eq!(parsed, WorktreesNoteCopyProps {
        note_text: NOTE_EN.to_owned(),
        seat: 176,
    });
    assert_eq!((MIN_SEAT, MAX_SEAT), (36, 320));
    assert_eq!(NOTE_COLUMNS, 18);
    assert_eq!((NOTE_LINE, NOTE_PAD_Y_TOTAL), (20, 16));

    let replace = |from: &str, to: &str| base.replace(from, to);
    let note_quoted = format!("\"{NOTE_EN}\"");
    let note_field = format!("\"noteText\": {note_quoted},");

    // Host-resolved German string crosses the boundary unchanged.
    let de = replace(note_quoted.as_str(), &format!("\"{NOTE_DE}\""));
    let de = parse_props(&de).unwrap();
    assert_eq!(de.note_text, NOTE_DE);
    assert_eq!(de.seat, 176);

    for seat in [MIN_SEAT, 176, 216, 316, MAX_SEAT] {
        assert_eq!(
            parse_props(&replace("\"seat\": 176", &format!("\"seat\": {seat}")))
                .unwrap()
                .seat,
            seat
        );
    }

    // Quotes, apostrophes and ampersands in future translations still decode.
    let markup = "A & B's \"note\" <tag>";
    let json = replace(
        note_quoted.as_str(),
        "\"A & B's \\\"note\\\" <tag>\"",
    );
    assert_eq!(parse_props(&json).unwrap().note_text, markup);

    for (json, expected) in [
        ("{".to_owned(), "invalid props JSON"),
        ("[]".to_owned(), "must be an object"),
        ("{}".to_owned(), "string `noteText`"),
        (replace(note_quoted.as_str(), "\"\""), "non-empty `noteText`"),
        (replace(note_quoted.as_str(), "\"   \""), "non-empty `noteText`"),
        (replace(note_quoted.as_str(), "7"), "string `noteText`"),
        (replace(&note_field, ""), "string `noteText`"),
        (replace("\"seat\": 176", "\"seat\": 35"), "36..=320"),
        (replace("\"seat\": 176", "\"seat\": 321"), "36..=320"),
        (replace("\"seat\": 176", "\"seat\": 0"), "36..=320"),
        (replace("\"seat\": 176", "\"seat\": -176"), "36..=320"),
        (replace("\"seat\": 176", "\"seat\": 176.5"), "36..=320"),
        (replace("\"seat\": 176", "\"seat\": \"176\""), "36..=320"),
        (replace("\"seat\": 176", "\"seat\": null"), "36..=320"),
        (replace("\"seat\": 176", "\"seat\": true"), "36..=320"),
        (replace(",\n    \"seat\": 176", ""), "36..=320"),
        (
            replace("\"seat\": 176", "\"seat\": 176, \"directory\": \"/workspace\""),
            "exactly noteText and seat",
        ),
        (
            replace("\"seat\": 176", "\"seat\": 176, \"branch\": \"main\""),
            "exactly noteText and seat",
        ),
        (
            replace("\"seat\": 176", "\"seat\": 176, \"projectID\": \"proj_1\""),
            "exactly noteText and seat",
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
        assert!(!raw.contains(NOTE_EN), "the host role=note owns the accessible text");
        assert!(
            !rt.accessibility_json().to_string().contains("worktrees-note-copy"),
            "a11y tree must not contain the island"
        );
        assert_eq!(elem(&rt, "worktrees-note-copy").label, None);
        assert_eq!(
            elem(&rt, "worktrees-note-copy").test_id.as_deref(),
            Some("worktrees-note-copy")
        );
        assert_eq!(
            elem(&rt, "worktrees-note-copy-text").text.as_deref(),
            Some(NOTE_EN)
        );
        for host_testid in [
            "worktrees-note",
            "worktrees-project",
            "worktrees-loading",
            "worktrees-empty",
            "worktree-row",
            "worktree-create-submit",
            "worktree-remove-dialog",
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
            "host controls stay host-focused (dark={dark})"
        );
    }
}

#[test]
fn clear_color_is_opaque_secondary_ink_reaches_aa_and_radius_is_inset() {
    for dark in [false, true] {
        let t = Tokens::resolve(dark);
        let bg = fill(&t);
        let ink = note_ink(&t);
        assert_eq!(bg, t.bg_surface());
        assert_eq!(ink, t.text_secondary());
        assert_eq!(bg.a, 1.0);
        assert_eq!(ink.a, 1.0);
        assert_eq!(t.radius_sm(), 8.0, "rounded-row token");
        assert_eq!(inner_radius(&t), 7.0, "8 pt host radius inset 1 px");
        assert!(
            t.contrast(ink, bg) >= MIN_TEXT_CONTRAST,
            "text_secondary AA on bg_surface in dark={dark}: {:.2}",
            t.contrast(ink, bg)
        );

        let rt = runtime(parse_props(&props_json()).unwrap(), dark);
        let root = elem(&rt, "worktrees-note-copy");
        let copy = elem(&rt, "worktrees-note-copy-text");
        assert_eq!(root.fill, bg);
        assert_eq!(root.effective_fill, Some(bg));
        assert_eq!(root.radius, inner_radius(&t));
        assert_eq!(copy.text_color, Some(ink));
        assert_opaque_clear(&rt, bg, &format!("dark={dark}"));
    }
}

#[test]
fn demo_props_match_the_host_seat_formula() {
    #[cfg(not(target_arch = "wasm32"))]
    {
        let demo = demo_state().props;
        assert_eq!(demo.note_text, NOTE_EN);
        assert_eq!(host_seat(&demo.note_text), Some(demo.seat));
        assert_eq!(demo.seat, 176);
    }
}

#[test]
fn host_seat_formula_matches_real_en_and_de_copy() {
    let cases = [
        (NOTE_EN, Some(176)),
        (NOTE_DE, Some(216)),
        ("x", Some(MIN_SEAT)),
        ("", Some(MIN_SEAT)),
    ];
    for (note, expected) in cases {
        assert_eq!(
            host_seat(note),
            expected,
            "seat for {} chars",
            note.chars().count()
        );
        if let Some(seat) = expected {
            assert!((MIN_SEAT..=MAX_SEAT).contains(&seat));
        }
    }
    // Hand-checked conservative line counts: 20*lines + 16 over 18 columns.
    assert_eq!(NOTE_EN.chars().count(), 131);
    assert_eq!(NOTE_DE.chars().count(), 166);
    assert_eq!(NOTE_EN.chars().count().div_ceil(NOTE_COLUMNS), 8);
    assert_eq!(NOTE_DE.chars().count().div_ceil(NOTE_COLUMNS), 10);
    // Exact cap boundary (15 lines = 316 pt) and the first line above it.
    assert_eq!(host_seat(&"z".repeat(NOTE_COLUMNS * 15)), Some(316));
    assert_eq!(host_seat(&"z".repeat(NOTE_COLUMNS * 16)), None);
    assert_eq!(host_seat(&"x".repeat(1_000)), None);
    for glyph in ["A", "界", "🙂"] {
        assert_eq!(host_seat(&glyph.repeat(400)), None);
    }
}

#[test]
fn narrow_seat_fits_real_en_and_de_copy_left_and_top_aligned() {
    let cases = [(NOTE_EN, 176), (NOTE_DE, 216)];
    for (note, seat) in cases {
        let props = WorktreesNoteCopyProps {
            note_text: note.to_owned(),
            seat,
        };
        for dark in [false, true] {
            let t = Tokens::resolve(dark);
            let rt = runtime_at(props.clone(), dark, NARROW_WIDTH);
            let root = elem(&rt, "worktrees-note-copy");
            let copy = elem(&rt, "worktrees-note-copy-text");

            assert_eq!(root.rect, [0.0, 0.0, NARROW_WIDTH, seat as f32]);
            assert_eq!(root.radius, inner_radius(&t));
            assert_eq!(root.fill, fill(&t));
            assert_eq!(copy.text.as_deref(), Some(note));
            assert_eq!(
                copy.text_style.as_ref().map(|s| (s.size, s.weight, s.line_height)),
                Some((NOTE_FONT.size, NOTE_FONT.weight, NOTE_FONT.line_height))
            );
            assert_eq!(copy.text_color, Some(note_ink(&t)));

            // The overlay is inset 1 px from the host border and covers `py-2`
            // (8 + 8) plus the 20 pt lines, not the 1 px bottom border: host
            // `<p>` height is seat + 2 (border + seat + border).
            assert_eq!(copy.rect[0], NOTE_PAD_X, "host px-3 inside the 1 px inset");
            assert_eq!(copy.rect[1], NOTE_PAD_Y, "host py-2 inside the 1 px inset");
            assert!(
                copy.rect[2] > 0.0 && copy.rect[2] <= NARROW_TEXT_WIDTH + 0.01,
                "text stays inside the 262 pt conservative column: {:?}",
                copy.rect
            );
            assert_eq!(root.rect[3], (NOTE_LINE * note.chars().count().div_ceil(NOTE_COLUMNS) as i32 + NOTE_PAD_Y_TOTAL) as f32);
            assert!(copy.rect[1] + copy.rect[3] <= root.rect[3] - NOTE_PAD_Y,
                "text lines plus py-2 fit inside the seat: {:?} vs {:?}",
                copy.rect, root.rect);

            assert!(!copy.truncate && !copy.text_cut,
                "no clipped lines at {NARROW_WIDTH}pt (dark={dark}): {:?}", copy.text);
            let size = copy.text_size.expect("laid-out text size");
            assert!(size[1] <= copy.rect[3] + 1.0,
                "every wrapped line fits its box (dark={dark}): {:?} vs {:?}",
                size, copy.rect);
            assert_inside_seat(&rt, NARROW_WIDTH, seat,
                &format!("narrow note {} chars, dark={dark}", note.chars().count()));
            assert_eq!(rt.scroll_max_f64("worktrees-note-copy"), None, "no scroll viewport");
            assert_opaque_clear(&rt, fill(&t),
                &format!("narrow note {} chars, dark={dark}", note.chars().count()));

            // The same seat also fits the 390 px viewport (356 pt overlay).
            let wide = runtime_at(props.clone(), dark, PHONE_WIDTH);
            let wide_copy = elem(&wide, "worktrees-note-copy-text");
            assert!(!wide_copy.truncate && !wide_copy.text_cut, "no clipped lines at 390 px");
            assert_inside_seat(&wide, PHONE_WIDTH, seat,
                &format!("390px note {} chars, dark={dark}", note.chars().count()));
            assert_eq!(wide.scroll_max_f64("worktrees-note-copy"), None);
        }
    }
}

#[test]
fn seat_sweep_from_formula_min_stays_within_canvas() {
    let mut seats: Vec<i32> = (MIN_SEAT..=MAX_SEAT).step_by(20).collect();
    seats.extend([MIN_SEAT, 316, MAX_SEAT]);
    for seat in seats {
        let props = WorktreesNoteCopyProps {
            note_text: "x".to_owned(),
            seat,
        };
        for dark in [false, true] {
            let t = Tokens::resolve(dark);
            let rt = runtime_at(props.clone(), dark, NARROW_WIDTH);
            let root = elem(&rt, "worktrees-note-copy");
            let copy = elem(&rt, "worktrees-note-copy-text");
            assert_eq!(root.rect, [0.0, 0.0, NARROW_WIDTH, seat as f32],
                "seat sweep {seat}, dark={dark}");
            assert_eq!(root.radius, inner_radius(&t), "radius on every seat sweep {seat}");
            assert_eq!(copy.rect[0], NOTE_PAD_X);
            assert_eq!(copy.rect[1], NOTE_PAD_Y);
            assert!(!copy.truncate && !copy.text_cut, "short copy fits {seat}pt");
            assert_inside_seat(&rt, NARROW_WIDTH, seat, &format!("seat sweep {seat}, dark={dark}"));
            assert_eq!(rt.scroll_max_f64("worktrees-note-copy"), None);
            assert_opaque_clear(&rt, fill(&t), &format!("seat sweep {seat}, dark={dark}"));
        }
    }
}

#[test]
fn web_mirror_marks_every_island_node_a11y_hidden() {
    for (note, seat) in [(NOTE_EN, 176), (NOTE_DE, 216)] {
        let props = WorktreesNoteCopyProps {
            note_text: note.to_owned(),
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
            let copy_node = nodes.iter()
                .find(|node| node.path.ends_with("worktrees-note-copy-text"))
                .expect("copy text in the web mirror");
            // The web mirror HTML-escapes text (`'` → `&#39;`, `&` → `&amp;`).
            let escaped = |s: &str| s.replace('&', "&amp;").replace('\'', "&#39;");
            assert!(copy_node.inner.contains(escaped(note).as_str()),
                "mirror note: {}", copy_node.inner);
            assert!(copy_node.attrs.contains("aria-hidden=\"true\""));
        }
    }
}
