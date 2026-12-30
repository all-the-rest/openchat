use super::*;
use rune::{Env, Runtime};
const PIN: &str = "https://files.test";
fn id() -> String {
    "a".repeat(64)
}
fn raw(mime: &str, doc: &str, prefix: &str) -> String {
    let doc = if doc.is_empty() {
        String::new()
    } else {
        format!(r#","document":{{"version":2,"versionID":"v","documentID":"d","kind":"{doc}"}}"#)
    };
    format!(
        r#"{{"id":"{id}","title":"Sample","createdAt":"2026-01-02","expiresAt":"2029-01-01","bytes":42,"mime":"{mime}","url":"{PIN}{prefix}/a/{id}?sig={sig}&exp=123"{doc}}}"#,
        id = id(),
        sig = "s".repeat(43)
    )
}
fn meta(mime: &str, doc: &str) -> Meta {
    metadata(&raw(mime, doc, ""), &id(), PIN).unwrap()
}
fn ready(mime: &str, doc: &str) -> AppState {
    let mut s = AppState::from_url(&format!("/artifacts/{}", id()));
    let ticket = s.viewer.ticket();
    assert!(finish(
        &mut s,
        ticket,
        Read::Load,
        Ok(meta(mime, doc)),
        Some("<b>plain</b>".into())
    ));
    s
}
#[test]
fn metadata_waits_for_shared_gate_then_rejects_malformed_id() {
    let mut s = AppState::from_url("/artifacts/not-an-id");
    assert_eq!(s.viewer.phase, Phase::Gate);
    available(&mut s);
    assert_eq!(s.viewer.phase, Phase::Missing);
}
#[test]
fn endpoints_and_route_id_are_encoded_once() {
    assert_eq!(
        path("a+b /ü?", false),
        "/api/artifacts/a%2Bb%20%2F%C3%BC%3F"
    );
    let s = AppState::from_url("/artifacts/a+b%20%2F%C3%BC%3F");
    assert_eq!(s.viewer.id, "a+b /ü?");
    assert!(!valid(&s.viewer.id));
    for bad in ["", ".", "..", "documents", &"A".repeat(64)] {
        assert!(!valid(bad))
    }
    assert_eq!(
        path(&id(), true),
        format!("/api/artifacts/{}/download", id())
    );
}
#[test]
fn kind_dispatch() {
    for (mime, doc, kind) in [
        ("", "", Kind::App),
        ("text/html; charset=utf-8", "", Kind::App),
        ("image/jpeg", "", Kind::Image),
        ("image/gif", "", Kind::Image),
        ("image/png", "", Kind::Image),
        ("image/webp", "", Kind::Image),
        ("application/pdf", "", Kind::Pdf),
        ("image/svg+xml", "", Kind::File),
        ("application/octet-stream", "", Kind::File),
        ("text/html", "html-email", Kind::Email),
        ("text/markdown", "markdown", Kind::Source),
        ("text/plain", "text", Kind::Source),
    ] {
        assert_eq!(meta(mime, doc).kind, kind);
    }
}
#[test]
fn mismatched_metadata_and_malformed_lineage_are_rejected() {
    let good = raw("text/html", "html-email", "");
    for bad in [
        "{}".into(),
        good.replace("42", "-1"),
        good.replace("\"v\"", "null"),
        good.replace("html-email", "weird"),
        good.replace("text/html", "image/png"),
        good.replace(&id(), &"b".repeat(64)),
    ] {
        assert!(metadata(&bad, &id(), PIN).is_none());
    }
}
#[test]
fn wrong_origin_and_incomplete_signature_never_mount() {
    for mime in [
        "image/jpeg",
        "application/pdf",
        "text/html",
        "application/octet-stream",
    ] {
        let body = raw(mime, "", "");
        for pin in ["", "https://foreign.test"] {
            assert_eq!(metadata(&body, &id(), pin).unwrap().kind, Kind::Card);
        }
        assert_eq!(
            metadata(&body.replace("sig=", "other="), &id(), PIN)
                .unwrap()
                .kind,
            Kind::Card
        );
    }
}
#[test]
fn signed_suffix_survives_deployment_prefix() {
    let body = raw("text/html", "", "/media/a/earlier");
    assert_eq!(
        metadata(&body.replace("?sig", "/other?sig"), &id(), PIN)
            .unwrap()
            .kind,
        Kind::Card
    );
    assert_eq!(metadata(&body, &id(), PIN).unwrap().kind, Kind::App);
}
#[test]
fn return_seat_is_closed_and_identity_scoped() {
    let mut s = AppState::from_url("/artifacts/a?viewer_from=%2Fimages");
    assert!(return_to(&s) == Route::Library);
    s.library.viewer_from = Some(Route::Images);
    assert!(return_to(&s) == Route::Images);
    assert!(s.history.pending);
    crate::history::identity_boundary(&mut s);
    assert!(return_to(&s) == Route::Library);
    s.library.viewer_from = Some(Route::Images);
    s.apply_url("/artifacts/b");
    assert!(return_to(&s) == Route::Library);
}
#[test]
fn reset_navigation_and_identity_drop_late_responses() {
    let mut s = ready("text/html", "");
    for action in 0..3 {
        let old = s.viewer.ticket();
        match action {
            0 => reset(&mut s),
            1 => crate::history::identity_boundary(&mut s),
            _ => {
                s.apply_url("/");
                s.apply_url(&format!("/artifacts/{}", id()));
            }
        }
        assert!(!finish(
            &mut s,
            old,
            Read::Load,
            Ok(meta("image/jpeg", "")),
            None
        ));
    }
    assert!(s.viewer.meta.is_none());
}
#[test]
fn silent_remints_once_then_accepts_legacy_but_errors_are_terminal() {
    let mut s = ready("text/html", "");
    refused(&mut s, "silent");
    let ticket = s.viewer.ticket();
    assert!(s.viewer.recovered);
    assert!(finish(
        &mut s,
        ticket,
        Read::Recover,
        Ok(meta("text/html", "")),
        None
    ));
    refused(&mut s, "silent");
    assert!(s.viewer.verified);
    refused(&mut s, "error");
    assert_eq!(s.viewer.phase, Phase::Stale);
    read(&mut s, Read::Load);
    assert!(!s.viewer.recovered);
}
#[test]
fn final_metadata_must_still_be_valid_after_remint() {
    for expires in [99., 100., f64::NAN] {
        assert_eq!(check_expiry(expires, 100.), Err(Phase::Stale));
    }
    assert_eq!(check_expiry(101., 100.), Ok(()));
}
#[test]
fn refresh_failure_retains_the_working_frame() {
    let mut s = ready("text/html", "");
    let ticket = s.viewer.ticket();
    assert!(finish(
        &mut s,
        ticket,
        Read::Refresh,
        Err(Phase::Error),
        None
    ));
    assert_eq!(s.viewer.kind(), Some(Kind::App));
    assert!(s.viewer.refresh_failed);
    refused(&mut s, "expired");
    assert_eq!(s.viewer.phase, Phase::Stale);
}
#[test]
fn oversized_document_source_is_not_rendered() {
    let mut s = ready("text/plain", "text");
    let ticket = s.viewer.ticket();
    finish(
        &mut s,
        ticket,
        Read::Load,
        Ok(meta("text/plain", "text")),
        Some("😀".repeat(262145)),
    );
    assert!(s.viewer.source.is_none());
}
#[test]
fn edited_result_needs_explicit_replacement() {
    let mut v = State::default();
    let draft = |signature: &str| Draft {
        signature: signature.into(),
        title: TextEdit::new("Subject"),
        body: TextEdit::new("typed"),
        ..Default::default()
    };
    v.result(draft("1"));
    v.draft.edited = true;
    v.result(draft("1"));
    assert!(v.draft.pending.is_none());
    v.result(draft("2"));
    assert_eq!(v.draft.signature, "1");
    assert_eq!(v.draft.clipboard(), "Subject\n\ntyped");
    assert_eq!(v.draft.pending.unwrap().signature, "2");
}
fn check(s: AppState, ids: &[&str]) {
    let mut rt = Runtime::new(s, crate::app::view, (1280., 900.), Env::new(false, 1.));
    rt.frame(1. / 60.);
    for id in ids {
        assert!(
            rt.elements()
                .iter()
                .any(|e| e.test_id.as_deref() == Some(*id)),
            "{id}"
        )
    }
}
#[test]
fn chrome_and_media_semantics() {
    check(
        ready("text/html", ""),
        &[
            "artifact-announcer",
            "artifact-back",
            "artifact-viewer-meta",
            "artifact-reset",
            "artifact-present",
            "artifact-download",
            "artifact-handshake-cover",
            "artifact-frame-area",
            "artifact-media-seat",
        ],
    );
    check(
        ready("application/pdf", ""),
        &["artifact-pdf-preview", "artifact-media-seat"],
    );
    check(
        ready("image/jpeg", ""),
        &["artifact-image-card", "artifact-card-download"],
    );
    check(
        ready("text/markdown", "markdown"),
        &["document-part", "document-part-source"],
    );
}
#[test]
fn loading_stale_and_present_states() {
    let mut s = ready("text/html", "");
    refused(&mut s, "expired");
    check(s, &["artifact-stale-retry"]);
    let mut s = ready("text/html", "");
    s.viewer.present = true;
    check(
        s,
        &[
            "artifact-present-bar",
            "artifact-present-layer",
            "artifact-exit-present",
        ],
    );
    let mut s = ready("text/html", "");
    read(&mut s, Read::Load);
    check(s, &["artifact-viewer-loading"]);
}
