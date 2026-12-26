//! Headless tests for the `openchat-accounts-invite-copy` Rune island
//! (#165, #261).

use super::*;
use crate::i18n::{key, locale_index, text_in};
use rune::{Env, Key, KeyEvent, Mods, Runtime};

const DT: f64 = 1.0 / 60.0;
/// Narrowest invite-card copy column at a 320 px viewport: 320 − 2×16 (`px-4`
/// on `RuneAccountsPage`) − 2×16 (card `p-4`) − 2×1 (card `border`) = 254 pt.
const NARROW_WIDTH: f32 = 254.0;
/// 390 px phone viewport minus the same container and card insets.
const PHONE_WIDTH: f32 = 324.0;

/// Real `invites.createTitle` / `invites.createDescription` strings from
/// `apps/web/src/i18n/messages/invites.ts` (en) and
/// `apps/web/src/locales/de/messages.po` (de), with hand-computed
/// `accountsInviteCopySeat` results: 20×ceil(title/18) + 4 + 17×ceil(desc/24).
const TITLE_EN: &str = "Invite a user";
const DESCRIPTION_EN: &str =
    "Create a one-time link that lets someone join this deployment as a user.";
const TITLE_DE: &str = "Benutzer einladen";
const DESCRIPTION_DE: &str =
    "Erstelle einen einmaligen Link, mit dem jemand als Benutzer dieser Installation beitreten kann.";
const CASES: [(&str, &str, &str, i32); 2] = [
    ("en", TITLE_EN, DESCRIPTION_EN, 75),
    ("de", TITLE_DE, DESCRIPTION_DE, 92),
];

fn props_json() -> String {
    r#"{"titleText":"Invite a user","descriptionText":"Create a one-time link that lets someone join this deployment as a user.","seat":75}"#.to_owned()
}

fn elem(rt: &Runtime<AccountsInviteCopyState>, key: &str) -> rune::ElementInfo {
    rt.elements()
        .into_iter()
        .find(|el| el.key.as_deref() == Some(key))
        .unwrap_or_else(|| panic!("no live element keyed {key}"))
}

fn runtime_at(props: AccountsInviteCopyProps, dark: bool, width: f32) -> Runtime<AccountsInviteCopyState> {
    let size = (width, props.seat as f32);
    let mut rt = rune::AppSpec::without_init("OpenChat", size, view)
        .with_state(AccountsInviteCopyState::from_props(props))
        .headless_runtime(size, Env::new(dark, 1.0));
    rt.frame(0.0);
    rt
}

fn runtime(props: AccountsInviteCopyProps, dark: bool) -> Runtime<AccountsInviteCopyState> {
    runtime_at(props, dark, NARROW_WIDTH)
}

/// Rune derives the canvas clear colour from the root fill; a translucent root
/// would clear an unpainted seat to opaque black.
fn assert_opaque_clear(rt: &Runtime<AccountsInviteCopyState>, expected: Color, context: &str) {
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

fn assert_inside_seat(rt: &Runtime<AccountsInviteCopyState>, width: f32, seat: i32, context: &str) {
    for element in rt.elements() {
        let r = element.rect;
        assert!(
            r[0] >= -0.1 && r[0] + r[2] <= width + 0.5 && r[1] >= -0.1 && r[1] + r[3] <= seat as f32 + 0.5,
            "{} stays inside {width}x{seat}pt ({context}): {r:?}",
            element.key.unwrap_or_default()
        );
    }
}

#[test]
fn fixtures_match_the_shipped_en_de_catalog() {
    let en = locale_index("en");
    let de = locale_index("de");
    assert_eq!(text_in(en, key("invites.createTitle")), TITLE_EN);
    assert_eq!(text_in(en, key("invites.createDescription")), DESCRIPTION_EN);
    assert_eq!(text_in(de, key("invites.createTitle")), TITLE_DE);
    assert_eq!(text_in(de, key("invites.createDescription")), DESCRIPTION_DE);
}

#[test]
fn parse_props_enforces_exact_three_field_contract() {
    let base = props_json();
    assert_eq!(
        parse_props(&base).unwrap(),
        AccountsInviteCopyProps {
            title_text: TITLE_EN.to_owned(),
            description_text: DESCRIPTION_EN.to_owned(),
            seat: 75,
        }
    );
    assert_eq!((MIN_SEAT, MAX_SEAT), (41, 160));
    assert_eq!((TITLE_COLUMNS, DESCRIPTION_COLUMNS), (18, 24));

    // Host-resolved German strings cross the boundary unchanged.
    let de = base
        .replace("\"Invite a user\"", "\"Benutzer einladen\"")
        .replace(
            "\"Create a one-time link that lets someone join this deployment as a user.\"",
            "\"Erstelle einen einmaligen Link, mit dem jemand als Benutzer dieser Installation beitreten kann.\"",
        )
        .replace("\"seat\": 75", "\"seat\": 92");
    assert_eq!(
        parse_props(&de).unwrap(),
        AccountsInviteCopyProps {
            title_text: TITLE_DE.to_owned(),
            description_text: DESCRIPTION_DE.to_owned(),
            seat: 92,
        }
    );

    let replace = |from: &str, to: &str| base.replace(from, to);
    let desc_quoted = "\"Create a one-time link that lets someone join this deployment as a user.\"";
    for seat in [MIN_SEAT, 75, 92, 120, MAX_SEAT] {
        assert_eq!(
            parse_props(&replace("\"seat\": 75", &format!("\"seat\": {seat}"))).unwrap().seat,
            seat
        );
    }
    for (json, expected) in [
        ("{".to_owned(), "invalid props JSON"),
        ("[]".to_owned(), "must be an object"),
        ("{}".to_owned(), "string `titleText`"),
        (replace("\"Invite a user\"", "\"\""), "non-empty `titleText`"),
        (replace("\"Invite a user\"", "7"), "string `titleText`"),
        (replace("\"titleText\": \"Invite a user\",", ""), "string `titleText`"),
        (replace(desc_quoted, "\"\""), "non-empty `descriptionText`"),
        (replace(desc_quoted, "3"), "string `descriptionText`"),
        (replace("\"seat\": 75", "\"seat\": 40"), "41..=160"),
        (replace("\"seat\": 75", "\"seat\": 161"), "41..=160"),
        (replace("\"seat\": 75", "\"seat\": 75.5"), "41..=160"),
        (replace("\"seat\": 75", "\"seat\": \"75\""), "41..=160"),
        (base.replace(",\"seat\":75", ""), "41..=160"),
        (
            replace("\"seat\": 75", "\"seat\": 75, \"inviteUrl\": \"https://x/#token=secret\""),
            "exactly titleText, descriptionText and seat",
        ),
        (
            replace("\"seat\": 75", "\"seat\": 75, \"inviteCopied\": true"),
            "exactly titleText, descriptionText and seat",
        ),
        (
            replace("\"seat\": 75", "\"seat\": 75, \"inviteError\": \"copyFailed\""),
            "exactly titleText, descriptionText and seat",
        ),
    ] {
        let err = parse_props(&json).expect_err(&format!("should reject: {json}"));
        assert!(err.contains(expected), "error `{err}` should mention `{expected}`");
    }
}

#[test]
fn host_seat_matches_hand_computed_en_de_fixtures_and_bounds() {
    for (locale, title, description, expected) in CASES {
        assert_eq!(host_seat(title, description), Some(expected), "{locale}");
        assert!((MIN_SEAT..=MAX_SEAT).contains(&expected), "{locale}");
    }
    assert_eq!(host_seat("x", "y"), Some(41));
    assert_eq!(host_seat("", ""), Some(41));
    assert_eq!(host_seat(&"x".repeat(18), &"y".repeat(24)), Some(41));
    assert_eq!(host_seat(&"x".repeat(19), &"y".repeat(24)), Some(61));
    assert_eq!(host_seat(&"x".repeat(18), &"y".repeat(25)), Some(58));
    assert_eq!(host_seat("x", &"y".repeat(192)), Some(160));
    assert_eq!(host_seat("x", &"y".repeat(193)), None);
    assert_eq!(host_seat(&"x".repeat(4_000), &"y".repeat(4_000)), None);
}

#[test]
fn a11y_mirror_prunes_the_island_and_adds_no_tab_stops() {
    for dark in [false, true] {
        let mut rt = runtime(parse_props(&props_json()).unwrap(), dark);
        rt.set_tab_visits_controls(true);

        let raw = rt.a11y_json();
        let entries: Vec<Value> = rune_json::parse_owned(&raw)
            .expect("a11y_json is valid")
            .into_array()
            .expect("array");
        assert!(entries.is_empty(), "a11y-hidden island leaks into mirror: {raw}");
        assert!(!raw.contains(TITLE_EN) && !raw.contains(DESCRIPTION_EN));
        assert!(!rt.accessibility_json().to_string().contains("accounts-invite-copy"));
        assert_eq!(elem(&rt, "accounts-invite-copy").label, None);
        assert_eq!(
            elem(&rt, "accounts-invite-copy").test_id.as_deref(),
            Some("accounts-invite-copy")
        );
        for host_testid in [
            "accounts-invite", "invite-live", "invite-create", "invite-reveal",
            "invite-url", "invite-copy", "invite-error",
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
            "focus stays on the host (dark={dark})"
        );
    }
}

#[test]
fn clear_color_is_opaque_and_inks_reach_aa_in_both_themes() {
    for dark in [false, true] {
        let t = Tokens::resolve(dark);
        let background = fill(&t);
        let title_ink = t.text_primary();
        let description = description_ink(&t);
        assert_eq!(background, t.bg_surface());
        assert_eq!([background.a, title_ink.a, description.a], [1.0; 3]);
        // Raw `text_muted` falls below AA on `bg_surface`; the ink is darkened.
        assert!(t.contrast(t.text_muted(), background) < MIN_TEXT_CONTRAST);
        for (ink, name) in [(title_ink, "title"), (description, "description")] {
            let ratio = t.contrast(ink, background);
            assert!(ratio >= MIN_TEXT_CONTRAST, "{name} ink dark={dark}: {ratio:.3}:1");
        }
        let rt = runtime(parse_props(&props_json()).unwrap(), dark);
        let root = elem(&rt, "accounts-invite-copy");
        assert_eq!(root.fill, background);
        assert_eq!(root.effective_fill, Some(background));
        assert_eq!(elem(&rt, "accounts-invite-copy-title").text_color, Some(title_ink));
        assert_eq!(elem(&rt, "accounts-invite-copy-description").text_color, Some(description));
        assert_opaque_clear(&rt, background, &format!("dark={dark}"));
    }
}

#[test]
fn real_en_de_copy_fits_its_host_seat_without_scrolling() {
    for (locale, title, description, seat) in CASES {
        let title_lines = title.chars().count().div_ceil(TITLE_COLUMNS).max(1) as f32;
        let desc_lines = description.chars().count().div_ceil(DESCRIPTION_COLUMNS).max(1) as f32;
        for (width_label, width) in [("320 px", NARROW_WIDTH), ("390 px", PHONE_WIDTH)] {
            for dark in [false, true] {
                let props = AccountsInviteCopyProps {
                    title_text: title.to_owned(),
                    description_text: description.to_owned(),
                    seat,
                };
                let rt = runtime_at(props, dark, width);
                let context = format!("{locale}, {width_label}, dark={dark}");
                assert_eq!(elem(&rt, "accounts-invite-copy").rect, [0.0, 0.0, width, seat as f32]);
                let title_el = elem(&rt, "accounts-invite-copy-title");
                let desc_el = elem(&rt, "accounts-invite-copy-description");
                assert_eq!(title_el.text.as_deref(), Some(title), "{context}");
                assert_eq!(desc_el.text.as_deref(), Some(description), "{context}");
                assert_eq!(
                    title_el.text_style.as_ref().map(|s| (s.size, s.weight, s.line_height)),
                    Some((14.0, 600.0, 20.0)),
                    "{context}"
                );
                assert_eq!(
                    desc_el.text_style.as_ref().map(|s| (s.size, s.weight, s.line_height)),
                    Some((13.0, 400.0, 17.0)),
                    "{context}"
                );
                assert!(title_el.rect[1] >= -0.1 && title_el.rect[1] <= 1.0, "{context}");
                assert!(desc_el.rect[1] >= TITLE_LINE as f32 - 0.1, "{context}");
                assert!(
                    desc_el.rect[1] + desc_el.rect[3] <= seat as f32 + 0.5,
                    "description stays before the mt-3 create button ({context})"
                );
                assert!(
                    title_el.text_size.expect("title text size")[1] <= title_lines * TITLE_LINE as f32 + 0.5,
                    "title exceeds conservative wrapped height ({context})"
                );
                assert!(
                    desc_el.text_size.expect("description text size")[1] <= desc_lines * DESCRIPTION_LINE as f32 + 0.5,
                    "description exceeds conservative wrapped height ({context})"
                );
                assert!(!title_el.text_cut && !desc_el.text_cut, "{context}");
                assert_inside_seat(&rt, width, seat, &context);
                assert_eq!(rt.scroll_max_f64("accounts-invite-copy"), None, "{context}");
                assert_eq!(rt.scroll_max_f64("accounts-invite-copy-title"), None, "{context}");
                assert_eq!(rt.scroll_max_f64("accounts-invite-copy-description"), None, "{context}");
                assert_opaque_clear(&rt, fill(&Tokens::resolve(dark)), &context);
            }
        }
    }
}

#[test]
fn web_mirror_paints_both_lines_a11y_hidden_and_escapes_text() {
    let title = "Owner's & guest";
    let description = "Copy's & share link";
    let seat = host_seat(title, description).expect("short copy fits");
    let props = AccountsInviteCopyProps {
        title_text: title.to_owned(),
        description_text: description.to_owned(),
        seat,
    };
    // The web mirror HTML-escapes `'` → `&#39;`, `&` → `&amp;`.
    let escaped_title = title.replace('&', "&amp;").replace('\'', "&#39;");
    let escaped_description = description.replace('&', "&amp;").replace('\'', "&#39;");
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
        let title_node = nodes.iter().find(|n| n.path.ends_with("accounts-invite-copy-title"))
            .expect("title node in the web mirror");
        let desc_node = nodes.iter().find(|n| n.path.ends_with("accounts-invite-copy-description"))
            .expect("description node in the web mirror");
        assert!(title_node.inner.contains(escaped_title.as_str()), "{}", title_node.inner);
        assert!(desc_node.inner.contains(escaped_description.as_str()), "{}", desc_node.inner);
    }
}

#[test]
fn seat_bounds_hold_every_seat_in_both_themes() {
    // Short copy (1 + 1 lines = the 41 pt floor) so the fit assertion is
    // meaningful at the lower bound too.
    let base = r#"{"titleText":"Invite a user","descriptionText":"Short copy.","seat":41}"#;
    for dark in [false, true] {
        for seat in [MIN_SEAT, 75, 92, 120, MAX_SEAT] {
            let mut props = parse_props(base).unwrap();
            props.seat = seat;
            let rt = runtime(props, dark);
            assert_eq!(elem(&rt, "accounts-invite-copy").rect, [0.0, 0.0, NARROW_WIDTH, seat as f32]);
            assert_opaque_clear(&rt, fill(&Tokens::resolve(dark)), &format!("seat={seat}, dark={dark}"));
            assert_inside_seat(&rt, NARROW_WIDTH, seat, &format!("seat={seat}, dark={dark}"));
        }
    }
}
