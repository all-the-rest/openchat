use super::{
    FetchRequest, FetchResponse, MAX_FETCH_REQUEST_BYTES, canonical_document_locale,
    is_trusted_artifact_url,
};
use rune::rune_json::Value;
use tear_pbt::prelude::*;

const ARTIFACT_ID: &str =
    "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const OTHER_ARTIFACT_ID: &str =
    "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
const SIGNATURE: &str = "sssssssssssssssssssssssssssssssssssssssssss";

fn signed_url(origin: &str) -> String {
    format!("{origin}/a/{ARTIFACT_ID}?exp=1763488800&sig={SIGNATURE}")
}

#[test]
fn fetch_request_json_contains_only_the_typed_fields() {
    let request = FetchRequest {
        method: "POST".into(),
        url: "/api/example".into(),
        body: Some(r#"{"credential":"in-body"}"#.into()),
    };
    let value = request.to_json_value().unwrap();
    assert!(matches!(value.get("method"), Some(Value::String(method)) if method == "POST"));
    assert!(matches!(value.get("url"), Some(Value::String(url)) if url == "/api/example"));
    assert!(matches!(value.get("body"), Some(Value::String(body)) if body.contains("credential")));
}

#[test]
fn fetch_response_debug_redacts_signed_body_values() {
    let secret = "https://artifacts.example.test/item?signature=planted-secret";
    let response = FetchResponse {
        retry_after: None,
        status: 200,
        body: secret.to_owned(),
    };

    let debug = format!("{response:?}");
    assert!(debug.contains("status: 200"));
    assert!(debug.contains("[REDACTED]"));
    assert!(!debug.contains(secret));
}

#[test]
fn fetch_request_json_enforces_the_artifact_envelope_and_utf8_size() {
    assert_eq!(MAX_FETCH_REQUEST_BYTES, 2 * 1024 * 1024 + 4 * 1024);
    let boundary = FetchRequest {
        method: "POST".into(),
        url: "/api/boundary".into(),
        body: Some("é".repeat(MAX_FETCH_REQUEST_BYTES / 2)),
    };
    assert!(boundary.to_json_value().is_ok());

    let ascii_boundary = FetchRequest {
        method: "POST".into(),
        url: "/api/ascii-boundary".into(),
        body: Some("x".repeat(MAX_FETCH_REQUEST_BYTES)),
    };
    assert!(ascii_boundary.to_json_value().is_ok());

    let oversized = FetchRequest {
        method: "POST".into(),
        url: "/api/one-byte-over".into(),
        body: Some(format!("{}x", "x".repeat(MAX_FETCH_REQUEST_BYTES))),
    };
    assert_eq!(
        oversized.to_json_value().unwrap_err(),
        "bridge request too large"
    );
}

#[test]
fn trusted_artifact_urls_require_exact_http_origin() {
    assert!(is_trusted_artifact_url(
        &signed_url("https://artifacts.example.test"),
        ARTIFACT_ID,
        "https://artifacts.example.test"
    ));
    assert!(is_trusted_artifact_url(
        &signed_url("HTTPS://ARTIFACTS.EXAMPLE.TEST:443"),
        ARTIFACT_ID,
        "https://artifacts.example.test"
    ));
    assert!(is_trusted_artifact_url(
        &signed_url("http://localhost:80"),
        ARTIFACT_ID,
        "HTTP://LOCALHOST"
    ));
    assert!(is_trusted_artifact_url(
        &signed_url("https://[::1]:443"),
        ARTIFACT_ID,
        "https://[0:0:0:0:0:0:0:1]"
    ));
    assert!(is_trusted_artifact_url(
        &signed_url("https://192.168.0.1"),
        ARTIFACT_ID,
        "https://192.168.0.1"
    ));
    assert!(is_trusted_artifact_url(
        &format!(
            "https://artifacts.example.test/a/o/0123456789abcdef0123456789abcdef/{ARTIFACT_ID}?exp=1&sig={SIGNATURE}"
        ),
        ARTIFACT_ID,
        "https://artifacts.example.test"
    ));
}

#[test]
fn trusted_artifact_urls_fail_closed_for_ambiguous_origins() {
    for url in [
        "https://other.example.test",
        "https://evil-artifacts.example.test",
        "https://artifacts.example.test.evil",
        "https://artifacts.example.test@evil.test",
        "https://artifacts.example.test\\@evil.test",
        "https://artifacts.example.test ",
        "https://artifacts.example.test\t",
        "javascript://artifacts.example.test",
        "https://",
        "https://artifacts.example.test:99999",
        "https://999.999.999.999",
        "https://12345",
        "https://192.168.00.1",
        "/relative/item",
    ] {
        assert!(
            !is_trusted_artifact_url(
                &signed_url(url),
                ARTIFACT_ID,
                "https://artifacts.example.test"
            ),
            "untrusted URL was accepted"
        );
    }
    assert!(!is_trusted_artifact_url(
        &signed_url("https://artifacts.example.test"),
        ARTIFACT_ID,
        "https://artifacts.example.test/path"
    ));
    assert!(!is_trusted_artifact_url(
        &signed_url("http://artifacts.example.test"),
        ARTIFACT_ID,
        "https://artifacts.example.test"
    ));
}

#[test]
fn trusted_artifact_urls_require_the_expected_id_and_signed_path_fields() {
    let valid = signed_url("https://artifacts.example.test");
    assert!(!is_trusted_artifact_url(
        &valid,
        "",
        "https://artifacts.example.test"
    ));
    assert!(!is_trusted_artifact_url(
        &valid,
        "Aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        "https://artifacts.example.test"
    ));
    assert!(!is_trusted_artifact_url(
        &valid,
        OTHER_ARTIFACT_ID,
        "https://artifacts.example.test"
    ));

    for url in [
        format!("https://artifacts.example.test/item?exp=1763488800&sig={SIGNATURE}"),
        format!(
            "https://artifacts.example.test/a/{OTHER_ARTIFACT_ID}?exp=1763488800&sig={SIGNATURE}"
        ),
        format!("https://artifacts.example.test/a/{ARTIFACT_ID}?sig={SIGNATURE}"),
        format!("https://artifacts.example.test/a/{ARTIFACT_ID}?exp=1763488800"),
        format!(
            "https://artifacts.example.test/a/{ARTIFACT_ID}?exp=1234567890123456&sig={SIGNATURE}"
        ),
        format!("https://artifacts.example.test/a/{ARTIFACT_ID}?exp=1&sig=short"),
        format!(
            "https://artifacts.example.test/a/{ARTIFACT_ID}?exp=1&exp=2&sig={SIGNATURE}"
        ),
        format!(
            "https://artifacts.example.test/a/o/AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA/{ARTIFACT_ID}?exp=1&sig={SIGNATURE}"
        ),
    ] {
        assert!(
            !is_trusted_artifact_url(
                &url,
                ARTIFACT_ID,
                "https://artifacts.example.test"
            ),
            "invalid signed artifact URL was accepted"
        );
    }
}

#[test]
fn trusted_artifact_urls_reject_whatwg_ipv4_aliases_even_when_pinned_verbatim() {
    // The TS mirror asserts these spellings normalize through `new URL`
    // before checking that the Rust origin pin rejects them.
    for origin in [
        "https://0x7f000001",
        "https://127.1",
        "https://0177.0.0.1",
        "https://192.168.001.001",
        "https://evil.0x7f000001",
    ] {
        let url = signed_url(origin);
        assert!(
            !is_trusted_artifact_url(&url, ARTIFACT_ID, origin),
            "legacy numeric hostname was accepted"
        );
    }
}

#[tear_pbt::test]
fn trusted_artifact_urls_reject_generated_whatwg_hex_numeric_aliases() {
    property(gens::u8_range(0..=255), |_cx, value| {
        let origin = format!("https://0x{value:x}");
        let url = signed_url(&origin);
        prop_assert!(
            !is_trusted_artifact_url(&url, ARTIFACT_ID, &origin),
            "legacy hexadecimal numeric host alias was accepted"
        );
    })
    .example(0)
    .example(1)
    .example(127)
    .example(255)
    .id("trusted_artifact_urls_reject_generated_whatwg_hex_numeric_aliases")
    .check();
}

#[test]
fn document_locale_is_restricted_and_canonicalized() {
    assert_eq!(canonical_document_locale("en"), Ok("en"));
    assert_eq!(canonical_document_locale("de-DE"), Ok("de"));
    assert_eq!(canonical_document_locale("DE_de"), Ok("de"));
    assert_eq!(
        canonical_document_locale("fr"),
        Err("unsupported document locale".to_owned())
    );
}
