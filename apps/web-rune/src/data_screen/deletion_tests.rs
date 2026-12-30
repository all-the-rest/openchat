use super::*;
use tear_pbt::prelude::*;

const FULL: &str = r#"{"ok":true,"partial":false,"deleted":{"sessions":1,"schedules":0,"companions":0,"pets":0,"chatFiles":0,"artifacts":0,"memory":true,"push":0},"failed":[],"skipped":[]}"#;

fn reply(status: u16, body: &str) -> FetchResponse {
    FetchResponse {
        status,
        body: body.into(),
        retry_after: None,
    }
}

fn settled(status: u16, body: &str) -> Deletion {
    let mut state = Deletion::default();
    let (ticket, _) = state.begin(TOKEN).unwrap();
    state.finish(ticket, Ok(reply(status, body)));
    state
}

#[tear_pbt::test]
fn only_exact_confirmation_dispatches() {
    property(gens::usize_range(0..=127), |_cx, n| {
        let token: String = "DELETE"
            .chars()
            .enumerate()
            .map(|(i, c)| {
                if n & (1 << i) == 0 {
                    c
                } else {
                    c.to_ascii_lowercase()
                }
            })
            .collect();
        let pad = if n < 64 { "" } else { " " };
        for typed in [
            format!("{pad}{token}"),
            format!("{token}{pad}"),
            format!("{token}\n"),
            format!("\u{feff}{token}"),
        ] {
            let mut state = Deletion::default();
            prop_assert!(state.begin(&typed).is_some() == (typed == "DELETE"));
            prop_assert!(state.pending() == (typed == "DELETE"));
        }
    })
    .example(0)
    .example(64)
    .id("only_exact_confirmation_dispatches")
    .check();
}

#[test]
fn one_post_survives_navigation_but_results_do_not() {
    let mut state = Deletion::default();
    let (ticket, request) = state.begin(TOKEN).unwrap();
    assert_eq!(request.method, "POST");
    assert_eq!(request.url, "/api/data/delete");
    assert_eq!(request.body.as_deref(), Some(r#"{"confirm":"DELETE"}"#));
    assert!(state.begin(TOKEN).is_none());
    state.leave();
    assert!(state.begin(TOKEN).is_none());
    state.finish(ticket, Ok(reply(200, FULL)));
    assert_eq!(state.phase(), &Phase::Idle);
    assert!(state.message().is_empty());
    let (ticket, _) = state.begin(TOKEN).unwrap();
    state.finish(ticket, Ok(reply(200, FULL)));
    assert!(state.can_reload());
    state.leave();
    assert!(!state.can_reload());
}

#[test]
fn skipped_only_and_mixed_failed_use_react_copy_semantics() {
    let _locale = crate::i18n::locale_lock();
    // Skipped-only: concatenation-free skipped copy naming only skipped areas.
    let skipped = FULL
        .replace("\"ok\":true", "\"ok\":false")
        .replace("\"memory\":true", "\"memory\":false")
        .replace("\"skipped\":[]", r#""skipped":["artifacts","memory"]"#);
    let state = settled(200, &skipped);
    assert_eq!(
        state.phase(),
        &Phase::Partial {
            failed: vec![],
            skipped: vec![area_key("artifacts"), area_key("memory")]
        }
    );
    assert!(!state.can_reload());
    let message = state.message();
    assert!(message.contains("left for the administrator"), "{message}");
    assert!(message.contains(i18n::text(key("settings.dataDeleteArea.artifacts"))));
    assert!(message.contains(i18n::text(key("settings.dataDeleteArea.memory"))));
    assert!(!message.contains("The rest was deleted"), "{message}");

    // Mixed: partial copy names only failed areas (React parity). `pets` has
    // no React label entry, so it uses the unknown-area fallback.
    let mixed = skipped
        .replace("\"partial\":false", "\"partial\":true")
        .replace(
            "\"failed\":[]",
            r#""failed":["sessions","pets","untrusted"]"#,
        );
    let state = settled(207, &mixed);
    assert_eq!(
        state.phase(),
        &Phase::Partial {
            failed: vec![
                "settings.dataDeleteArea.sessions",
                "settings.dataDeleteUnknownArea",
                "settings.dataDeleteUnknownArea"
            ],
            skipped: vec![area_key("artifacts"), area_key("memory")]
        }
    );
    assert_eq!(area_key("pets"), "settings.dataDeleteUnknownArea");
    let message = state.message();
    assert!(message.contains("The rest was deleted"), "{message}");
    assert!(message.contains(i18n::text(key("settings.dataDeleteArea.sessions"))));
    assert!(
        !message.contains(i18n::text(key("settings.dataDeleteArea.artifacts"))),
        "{message}"
    );
    assert!(
        !message.contains(i18n::text(key("settings.dataDeleteArea.memory"))),
        "{message}"
    );
    assert!(
        !message.contains(i18n::text(key("pets.title"))),
        "{message}"
    );
    assert!(!message.contains("untrusted"), "{message}");
    assert!(!state.can_reload());
    assert_eq!(decode(&reply(200, &mixed)), None);
    assert_eq!(decode(&reply(207, &skipped)), None);
}

#[test]
fn malformed_or_inconsistent_never_unlocks_reload() {
    for body in [
        "{}".into(),
        "invalid".into(),
        FULL.replace("\"ok\":true", "\"ok\":false"),
        FULL.replace("\"memory\":true", "\"memory\":false"),
        FULL.replace("\"sessions\":1", "\"sessions\":-1"),
        FULL.replace("\"pets\":0,", ""),
        FULL.replace("\"failed\":[]", "\"failed\":[null]"),
        FULL.replace("\"skipped\":[]", "\"skipped\":[\"push\"]"),
        FULL.replace(",\"skipped\":[]", ""),
    ] {
        let state = settled(200, &body);
        assert_eq!(state.phase(), &Phase::Error { retry_after: None });
        assert!(!state.can_reload());
    }
    for status in [201, 207, 401, 500] {
        assert!(!settled(status, FULL).can_reload());
    }
}

#[test]
fn throttling_and_transport_errors_require_explicit_resubmission() {
    let mut state = Deletion::default();
    let (ticket, _) = state.begin(TOKEN).unwrap();
    state.finish(
        ticket,
        Ok(FetchResponse {
            retry_after: Some(19),
            ..reply(429, "untrusted")
        }),
    );
    assert_eq!(
        state.phase(),
        &Phase::Error {
            retry_after: Some(19)
        }
    );
    assert!(state.message().contains("19"));
    assert!(!state.pending());
    let (ticket, _) = state.begin(TOKEN).unwrap();
    state.finish(ticket, Err("untrusted".into()));
    assert_eq!(state.phase(), &Phase::Error { retry_after: None });
    assert!(!state.message().contains("untrusted"));
}
