//! Headless props and layout regressions for the Google setup guide island.

use super::*;
use crate::i18n::{key, locale_index, text_in};
use rune::{Env, Runtime};
use tear_pbt::prelude::*;

const ORIGIN: &str = "https://openchat.example";
const BODY_EN: &str = "Gmail and Calendar belong to this instance, but the Google connection has not been configured by an administrator yet. Their tools stay unavailable until the setup below is finished on the host.";
const HEADING_EN: &str = "Set up Google (admin, on the host)";
const PROJECT_EN: &str =
    "Create a Google Cloud project and enable the Gmail API and the Google Calendar API.";
const CONSENT_EN: &str = "Create the OAuth consent screen (External), add exactly the scopes gmail.modify, calendar.events and calendar.calendarlist.readonly, add your own Google address as test user, and publish the app.";
const CLIENT_EN: &str = "Create a Web OAuth client with the redirect URI https://openchat.example/api/auth/google/callback.";
const ENV_EN: &str = "Set GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_ALLOWED_ORIGINS (this origin: https://openchat.example), GOOGLE_TOKEN_KEY, GOOGLE_INTERNAL_TOKEN, GMAIL_MCP_TOKEN and CALENDAR_MCP_TOKEN in the host .env, set GOOGLE_SERVICE_URL=http://google-service:8805 for the BFF, start the google profile, and restart the stack. Then check again here.";
const BODY_DE: &str = "Gmail und Kalender gehören zu dieser Instanz, aber die Google-Verbindung wurde von einem Administrator noch nicht eingerichtet. Ihre Tools bleiben unverfügbar, bis die Einrichtung unten auf dem Host abgeschlossen ist.";
const HEADING_DE: &str = "Google einrichten (Admin, auf dem Host)";
const PROJECT_DE: &str = "Erstellen Sie ein Google-Cloud-Projekt und aktivieren Sie die Gmail-API und die Google Kalender-API.";
const CONSENT_DE: &str = "Erstellen Sie den OAuth-Zustimmungsbildschirm (Extern), fügen Sie genau die Bereiche gmail.modify, calendar.events und calendar.calendarlist.readonly hinzu, tragen Sie Ihre eigene Google-Adresse als Testperson ein und veröffentlichen Sie die App.";
const CLIENT_DE: &str = "Erstellen Sie einen Web-OAuth-Client mit der Weiterleitungs-URI https://openchat.example/api/auth/google/callback.";
const ENV_DE: &str = "Setzen Sie GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_ALLOWED_ORIGINS (dieser Origin: https://openchat.example), GOOGLE_TOKEN_KEY, GOOGLE_INTERNAL_TOKEN, GMAIL_MCP_TOKEN und CALENDAR_MCP_TOKEN in der Host-.env, setzen Sie GOOGLE_SERVICE_URL=http://google-service:8805 für den BFF, starten Sie das google-Profil und starten Sie den Stack neu. Prüfen Sie danach hier erneut.";

fn props_json(seat_value: &str) -> String {
    format!(
        r#"{{"bodyText":"body","headingText":"heading","stepProjectText":"project","stepConsentText":"consent","stepClientText":"client","stepEnvText":"environment","seat":{seat_value}}}"#
    )
}

fn props(locale: &str, copy_width: f32) -> GoogleSetupGuideProps {
    let index = locale_index(locale);
    let lookup = |name| text_in(index, key(name)).to_owned();
    let mut value = GoogleSetupGuideProps {
        body_text: lookup("apps.google.notConfiguredBody"),
        heading_text: lookup("apps.google.setupHeading"),
        step_project_text: lookup("apps.google.setupStepProject"),
        step_consent_text: lookup("apps.google.setupStepConsent"),
        step_client_text: lookup("apps.google.setupStepClient").replace("{origin}", ORIGIN),
        step_env_text: lookup("apps.google.setupStepEnv").replace("{origin}", ORIGIN),
        seat: MIN_SEAT,
    };
    value.seat = host_seat(&value, copy_width).expect("fixture fits the guide cap");
    value
}

fn elem(rt: &Runtime<GoogleSetupGuideState>, key: &str) -> rune::ElementInfo {
    rt.elements()
        .into_iter()
        .find(|element| element.key.as_deref() == Some(key))
        .unwrap_or_else(|| panic!("no live element keyed {key}"))
}

fn runtime_at(
    props: GoogleSetupGuideProps,
    dark: bool,
    width: f32,
) -> Runtime<GoogleSetupGuideState> {
    let size = (width, props.seat as f32);
    let mut runtime = rune::AppSpec::without_init("OpenChat", size, view)
        .with_state(GoogleSetupGuideState::from_props(props))
        .headless_runtime(size, Env::new(dark, 1.0));
    runtime.frame(0.0);
    runtime
}

fn assert_no_text_cut(
    runtime: &Runtime<GoogleSetupGuideState>,
    width: f32,
    seat: i32,
    context: &str,
) {
    for element in runtime.elements() {
        let rect = element.rect;
        assert!(
            rect[0] >= -0.01 && rect[0] + rect[2] <= width + 0.01,
            "horizontal overflow for {} ({context}): {rect:?}",
            element.key.as_deref().unwrap_or_default()
        );
        assert!(
            rect[1] >= -0.01 && rect[1] + rect[3] <= seat as f32 + 0.01,
            "vertical overflow for {} ({context}): {rect:?}",
            element.key.as_deref().unwrap_or_default()
        );
        if element.text.is_some() {
            assert!(
                !element.truncate && !element.text_cut,
                "text clipped in {} ({context}): {:?}",
                element.key.as_deref().unwrap_or_default(),
                element.text
            );
            let size = element.text_size.expect("laid-out text size");
            assert!(
                size[1] <= rect[3] + 1.0,
                "wrapped text exceeds its box in {} ({context}): {size:?} vs {rect:?}",
                element.key.as_deref().unwrap_or_default()
            );
        }
    }
}

#[test]
fn fixtures_match_catalogs_and_host_origin_interpolation() {
    for (locale, body, heading, project, consent, client, env) in [
        (
            "en", BODY_EN, HEADING_EN, PROJECT_EN, CONSENT_EN, CLIENT_EN, ENV_EN,
        ),
        (
            "de", BODY_DE, HEADING_DE, PROJECT_DE, CONSENT_DE, CLIENT_DE, ENV_DE,
        ),
    ] {
        let fixture = props(locale, 332.0);
        assert_eq!(fixture.body_text, body);
        assert_eq!(fixture.heading_text, heading);
        assert_eq!(fixture.step_project_text, project);
        assert_eq!(fixture.step_consent_text, consent);
        assert_eq!(fixture.step_client_text, client);
        assert_eq!(fixture.step_env_text, env);
        assert!(fixture.step_client_text.contains(ORIGIN));
        assert!(fixture.step_env_text.contains(ORIGIN));
    }
}

#[test]
fn props_boundary_is_strict_and_keeps_only_host_copy_and_seat() {
    for candidate in [MIN_SEAT, 332, 654, 750, MAX_SEAT] {
        let parsed = parse_props(&props_json(&candidate.to_string())).unwrap();
        assert_eq!(parsed.seat, candidate);
    }
    for invalid in [
        "[]",
        "{}",
        r#"{"bodyText":"body","headingText":"heading","stepProjectText":"project","stepConsentText":"consent","stepClientText":"client","stepEnvText":"environment","seat":63}"#,
        r#"{"bodyText":"body","headingText":"heading","stepProjectText":"project","stepConsentText":"consent","stepClientText":"client","stepEnvText":"environment","seat":761}"#,
        r#"{"bodyText":"body","headingText":"heading","stepProjectText":"project","stepConsentText":"consent","stepClientText":"client","stepEnvText":"environment","seat":64.5}"#,
        r#"{"bodyText":"body","headingText":"heading","stepProjectText":"project","stepConsentText":"consent","stepClientText":"client","stepEnvText":"environment","seat":64,"account":"owner@example.test"}"#,
        r#"{"bodyText":"body","headingText":"heading","stepProjectText":"project","stepConsentText":"consent","stepClientText":"client","stepEnvText":"environment","seat":64,"token":"not-a-guide-prop"}"#,
    ] {
        assert!(
            parse_props(invalid).is_err(),
            "unexpectedly accepted {invalid}"
        );
    }
    assert!(parse_props(&props_json("64")).is_ok());
    assert!(parse_props(&props_json("760")).is_ok());
}

#[tear_pbt::test]
fn google_setup_guide_seat_parser_matches_cap_and_round_trips() {
    property(gens::u16_range(759..=761), |_cx, value| {
        let parsed = parse_props(&props_json(&value.to_string()));
        if (MIN_SEAT as u16..=MAX_SEAT as u16).contains(&value) {
            prop_assert!(parsed.is_ok(), "inclusive seat boundary should parse");
            prop_assert_eq!(parsed.unwrap().seat, i32::from(value));
        } else {
            prop_assert!(parsed.is_err(), "out-of-cap seat should be rejected");
        }
    })
    .id("google_setup_guide_seat_parser_matches_cap_and_round_trips")
    .check();
}

#[test]
fn conservative_seats_fit_en_and_de_at_phone_and_desktop_widths() {
    for (locale, expected_narrow) in [("en", 663), ("de", 760)] {
        let narrow = props(locale, 332.0);
        let desktop = props(locale, 710.0);
        assert_eq!(narrow.seat, expected_narrow, "{locale} 390px seat");
        assert!(
            desktop.seat <= narrow.seat,
            "{locale} desktop does not exceed narrow"
        );
        for (width, fixture, label) in [(332.0, narrow, "390px"), (710.0, desktop, "768px")] {
            for dark in [false, true] {
                let runtime = runtime_at(fixture.clone(), dark, width);
                assert_no_text_cut(
                    &runtime,
                    width,
                    fixture.seat,
                    &format!("{locale}, {label}, dark={dark}, seat={}", fixture.seat),
                );
                assert_eq!(
                    elem(&runtime, "google-setup-guide-body").text.as_deref(),
                    Some(fixture.body_text.as_str())
                );
                assert_eq!(
                    elem(&runtime, "google-setup-guide-heading").text.as_deref(),
                    Some(fixture.heading_text.as_str())
                );
                assert_eq!(
                    elem(&runtime, "google-setup-guide-heading").rect[3],
                    HEADING_LINE as f32
                );
                for (index, step) in fixture.steps().iter().enumerate() {
                    let key = format!("google-setup-guide-step-text-{}", index + 1);
                    assert_eq!(elem(&runtime, &key).text.as_deref(), Some(*step));
                }
                assert_eq!(
                    elem(&runtime, "google-setup-guide").rect,
                    [0.0, 0.0, width, fixture.seat as f32]
                );
                assert_eq!(
                    elem(&runtime, "google-setup-guide-body").rect[1],
                    COPY_TOP_INSET as f32
                );
                assert!(
                    runtime.elements().iter().all(|element| {
                        element.rect[0] + element.rect[2] <= width - COPY_RIGHT_INSET + 0.01
                            || element.rect[2] == width
                    }),
                    "guide content leaves its right inset ({locale}, {label}, dark={dark})"
                );
                assert!(runtime.scroll_max_f64("google-setup-guide").is_none());
            }
        }
    }
}

#[test]
fn the_island_is_aria_hidden_and_has_no_focusable_controls() {
    let fixture = props("en", 332.0);
    let mut runtime = runtime_at(fixture, false, 332.0);
    runtime.set_tab_visits_controls(true);
    let a11y: Vec<Value> = rune_json::parse_owned(&runtime.a11y_json())
        .unwrap()
        .into_array()
        .unwrap();
    assert!(a11y.is_empty());
    assert!(runtime.elements().iter().all(|element| !element.focusable));

    runtime.page_mode();
    runtime.frame(0.0);
    let nodes = runtime.export_nodes();
    assert!(!nodes.is_empty());
    assert!(
        nodes
            .iter()
            .all(|node| node.attrs.contains("aria-hidden=\"true\""))
    );
    assert!(
        nodes
            .iter()
            .any(|node| node.path.ends_with("google-setup-guide-step-text-4"))
    );
}

#[test]
fn narrow_german_over_cap_returns_dom_fallback() {
    let german = props("de", 332.0);
    assert!(host_seat(&german, 262.0).is_none());
    assert!(host_seat(&german, 332.0).is_some_and(|seat| seat <= MAX_SEAT));
}
