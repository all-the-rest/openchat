//! Typed Rust seam for the minimal non-React browser bridge.
//!
//! Browser fetch, storage, document metadata, push, and dictation stay in JS.
//! Credentials may be supplied only in fetch request bodies; callers must not
//! put secrets in storage, events, logs, test IDs, or accessibility labels.

use rune::rune_json::Value;

/// A request forwarded to the same-origin JS fetch bridge.
///
/// `Debug` is intentionally not implemented because `body` can contain secrets.
#[derive(Clone, PartialEq, Eq)]
pub struct FetchRequest {
    pub method: String,
    pub url: String,
    pub body: Option<String>,
}

impl FetchRequest {
    /// A JSON object suitable for inspection or transport through Rune APIs.
    pub fn to_json_value(&self) -> Value {
        Value::Object(vec![
            ("method".into(), Value::String(self.method.clone())),
            ("url".into(), Value::String(self.url.clone())),
            (
                "body".into(),
                self.body
                    .as_ref()
                    .map_or(Value::Null, |body| Value::String(body.clone())),
            ),
        ])
    }
}

/// Returns true only when `url` has exactly the trusted HTTP(S) origin.
///
/// Both origins are parsed without URL-library normalization beyond lowercase
/// scheme/host and default-port equivalence. `allowed_origin` must contain only
/// `scheme://host[:port]` (no path, query, or fragment). IPv6 literals are
/// accepted in brackets. Userinfo, backslashes, whitespace, controls, and
/// non-ASCII host spellings fail closed. IPv4 hosts must be four canonical
/// decimal octets (0–255, no leading zeroes except `0`). Any other hostname
/// ending in a decimal, `0x` hexadecimal, or legacy leading-zero numeric label
/// is rejected because WHATWG URL parsing can reinterpret it as an IPv4 alias.
pub fn is_trusted_artifact_url(url: &str, allowed_origin: &str) -> bool {
    let Some(url_origin) = parse_origin(url, false) else {
        return false;
    };
    let Some(allowed) = parse_origin(allowed_origin, true) else {
        return false;
    };
    url_origin == allowed
}

#[derive(PartialEq, Eq)]
struct Origin {
    scheme: String,
    host: String,
    port: Option<u16>,
}

fn parse_origin(value: &str, origin_only: bool) -> Option<Origin> {
    if value.is_empty()
        || value.chars().any(|character| {
            character == '\\' || character.is_whitespace() || character.is_control()
        })
    {
        return None;
    }

    let (scheme, remainder) = value.split_once("://")?;
    let scheme = scheme.to_ascii_lowercase();
    if scheme != "http" && scheme != "https" {
        return None;
    }

    let authority_end = remainder.find(['/', '?', '#']).unwrap_or(remainder.len());
    let authority = &remainder[..authority_end];
    if authority.is_empty() || authority.contains('@') {
        return None;
    }
    if origin_only && authority_end != remainder.len() {
        return None;
    }

    let (host, explicit_port) = parse_host_port(authority)?;
    let port = match (scheme.as_str(), explicit_port) {
        ("http", Some(80)) | ("https", Some(443)) => None,
        (_, port) => port,
    };
    Some(Origin { scheme, host, port })
}

fn parse_host_port(authority: &str) -> Option<(String, Option<u16>)> {
    if let Some(bracketed) = authority.strip_prefix('[') {
        let closing = bracketed.find(']')?;
        let address = bracketed[..closing].parse::<std::net::Ipv6Addr>().ok()?;
        let port_suffix = &bracketed[closing + 1..];
        let port = if port_suffix.is_empty() {
            None
        } else {
            Some(parse_port(port_suffix.strip_prefix(':')?)?)
        };
        return Some((format!("[{address}]"), port));
    }

    if authority.matches(':').count() > 1 {
        return None;
    }
    let (host, port) = match authority.split_once(':') {
        Some((host, port)) => (host, Some(parse_port(port)?)),
        None => (authority, None),
    };
    if host.is_empty()
        || !host.is_ascii()
        || host.starts_with('.')
        || host.ends_with('.')
        || host.contains("..")
        || host
            .bytes()
            .any(|byte| !(byte.is_ascii_alphanumeric() || byte == b'.' || byte == b'-'))
        || host
            .split('.')
            .any(|label| label.is_empty() || label.starts_with('-') || label.ends_with('-'))
        || !valid_non_legacy_numeric_host(host)
    {
        return None;
    }
    Some((host.to_ascii_lowercase(), port))
}

fn valid_non_legacy_numeric_host(host: &str) -> bool {
    if is_canonical_ipv4(host) {
        return true;
    }
    let final_label = host.rsplit('.').next().unwrap_or("");
    !is_numeric_ipv4_component(final_label)
}

fn is_canonical_ipv4(host: &str) -> bool {
    let octets: Vec<&str> = host.split('.').collect();
    octets.len() == 4
        && octets.iter().all(|octet| {
            !octet.is_empty()
                && !(octet.len() > 1 && octet.starts_with('0'))
                && octet.bytes().all(|byte| byte.is_ascii_digit())
                && octet.parse::<u8>().is_ok()
        })
}

fn is_numeric_ipv4_component(label: &str) -> bool {
    if label.bytes().all(|byte| byte.is_ascii_digit()) {
        return true;
    }

    label
        .get(..2)
        .is_some_and(|prefix| prefix.eq_ignore_ascii_case("0x"))
        && label[2..].bytes().all(|byte| byte.is_ascii_hexdigit())
}

fn parse_port(value: &str) -> Option<u16> {
    if value.is_empty() || !value.bytes().all(|byte| byte.is_ascii_digit()) {
        return None;
    }
    value.parse().ok()
}

/// Opaque JS return value. Fetch returns a Promise as this value on wasm32.
#[cfg(target_arch = "wasm32")]
pub type BridgeValue = wasm_bindgen::JsValue;

/// Native builds have no browser value; every native bridge call fails closed.
#[cfg(not(target_arch = "wasm32"))]
pub type BridgeValue = ();

#[cfg(target_arch = "wasm32")]
#[wasm_bindgen::prelude::wasm_bindgen(inline_js = r#"
import {
  openchatDictationStart,
  openchatDictationStop,
  openchatFetch,
  openchatPushSubscribe,
  openchatSetDocument,
  openchatStorageGet,
  openchatStorageRemove,
  openchatStorageSet,
} from "../../bridge.js";

function callBridge(bridge, args) {
  if (typeof bridge !== "function") throw "bridge unavailable";
  return bridge(...args);
}
export function call_openchat_fetch(method, url, body) {
  return callBridge(openchatFetch, [{ method, url, body }]);
}
export function call_openchat_storage_get(key) {
  return callBridge(openchatStorageGet, [key]);
}
export function call_openchat_storage_set(key, json) {
  return callBridge(openchatStorageSet, [key, JSON.parse(json)]);
}
export function call_openchat_storage_remove(key) {
  return callBridge(openchatStorageRemove, [key]);
}
export function call_openchat_set_document(title, lang) {
  return callBridge(openchatSetDocument, [{ title, lang }]);
}
export function call_openchat_push_subscribe() {
  return callBridge(openchatPushSubscribe, []);
}
export function call_openchat_dictation_start() {
  return callBridge(openchatDictationStart, []);
}
export function call_openchat_dictation_stop() {
  return callBridge(openchatDictationStop, []);
}
"#)]
extern "C" {
    #[wasm_bindgen::prelude::wasm_bindgen(catch, js_name = call_openchat_fetch)]
    fn js_fetch(
        method: &str,
        url: &str,
        body: Option<&str>,
    ) -> Result<wasm_bindgen::JsValue, wasm_bindgen::JsValue>;
    #[wasm_bindgen::prelude::wasm_bindgen(catch, js_name = call_openchat_storage_get)]
    fn js_storage_get(key: &str) -> Result<wasm_bindgen::JsValue, wasm_bindgen::JsValue>;
    #[wasm_bindgen::prelude::wasm_bindgen(catch, js_name = call_openchat_storage_set)]
    fn js_storage_set(
        key: &str,
        json: &str,
    ) -> Result<wasm_bindgen::JsValue, wasm_bindgen::JsValue>;
    #[wasm_bindgen::prelude::wasm_bindgen(catch, js_name = call_openchat_storage_remove)]
    fn js_storage_remove(key: &str) -> Result<wasm_bindgen::JsValue, wasm_bindgen::JsValue>;
    #[wasm_bindgen::prelude::wasm_bindgen(catch, js_name = call_openchat_set_document)]
    fn js_set_document(
        title: &str,
        lang: &str,
    ) -> Result<wasm_bindgen::JsValue, wasm_bindgen::JsValue>;
    #[wasm_bindgen::prelude::wasm_bindgen(catch, js_name = call_openchat_push_subscribe)]
    fn js_push_subscribe() -> Result<wasm_bindgen::JsValue, wasm_bindgen::JsValue>;
    #[wasm_bindgen::prelude::wasm_bindgen(catch, js_name = call_openchat_dictation_start)]
    fn js_dictation_start() -> Result<wasm_bindgen::JsValue, wasm_bindgen::JsValue>;
    #[wasm_bindgen::prelude::wasm_bindgen(catch, js_name = call_openchat_dictation_stop)]
    fn js_dictation_stop() -> Result<wasm_bindgen::JsValue, wasm_bindgen::JsValue>;
}

#[cfg(target_arch = "wasm32")]
fn bridge_error(error: wasm_bindgen::JsValue) -> String {
    if error.as_string().as_deref() == Some("bridge unavailable") {
        "bridge unavailable".to_owned()
    } else {
        "bridge call failed".to_owned()
    }
}

/// Calls the JS fetch bridge. The returned wasm value is its Promise.
#[cfg(target_arch = "wasm32")]
pub fn fetch(request: &FetchRequest) -> Result<BridgeValue, String> {
    js_fetch(&request.method, &request.url, request.body.as_deref()).map_err(bridge_error)
}

/// Reads JSON storage, returning JS `null` for an absent key.
#[cfg(target_arch = "wasm32")]
pub fn storage_get(key: &str) -> Result<BridgeValue, String> {
    js_storage_get(key).map_err(bridge_error)
}

/// Writes a JSON-encoded, non-secret preference value to browser storage.
#[cfg(target_arch = "wasm32")]
pub fn storage_set(key: &str, json_value: &str) -> Result<BridgeValue, String> {
    js_storage_set(key, json_value).map_err(bridge_error)
}

#[cfg(target_arch = "wasm32")]
pub fn storage_remove(key: &str) -> Result<BridgeValue, String> {
    js_storage_remove(key).map_err(bridge_error)
}

/// Canonicalizes a supported document locale to the embedded `en` or `de`.
pub fn canonical_document_locale(locale: &str) -> Result<&'static str, String> {
    crate::i18n::canonical_locale(locale).map_err(|_| "unsupported document locale".to_owned())
}

#[cfg(target_arch = "wasm32")]
pub fn set_document(title: &str, lang: &str) -> Result<(), String> {
    let locale = canonical_document_locale(lang)?;
    let updated = js_set_document(title, locale).map_err(bridge_error)?;
    if updated.as_bool() == Some(true) {
        Ok(())
    } else {
        Err("document setup failed".to_owned())
    }
}

/// Push subscribe intentionally takes no secret-bearing arguments.
#[cfg(target_arch = "wasm32")]
pub fn push_subscribe() -> Result<BridgeValue, String> {
    js_push_subscribe().map_err(bridge_error)
}

/// Dictation wrappers intentionally take no secret-bearing arguments.
#[cfg(target_arch = "wasm32")]
pub fn dictation_start() -> Result<BridgeValue, String> {
    js_dictation_start().map_err(bridge_error)
}

#[cfg(target_arch = "wasm32")]
pub fn dictation_stop() -> Result<BridgeValue, String> {
    js_dictation_stop().map_err(bridge_error)
}

#[cfg(not(target_arch = "wasm32"))]
fn unavailable<T>() -> Result<T, String> {
    Err("bridge unavailable".to_owned())
}

#[cfg(not(target_arch = "wasm32"))]
pub fn fetch(_request: &FetchRequest) -> Result<BridgeValue, String> {
    unavailable()
}

#[cfg(not(target_arch = "wasm32"))]
pub fn storage_get(_key: &str) -> Result<BridgeValue, String> {
    unavailable()
}

#[cfg(not(target_arch = "wasm32"))]
pub fn storage_set(_key: &str, _json_value: &str) -> Result<BridgeValue, String> {
    unavailable()
}

#[cfg(not(target_arch = "wasm32"))]
pub fn storage_remove(_key: &str) -> Result<BridgeValue, String> {
    unavailable()
}

#[cfg(not(target_arch = "wasm32"))]
pub fn set_document(_title: &str, lang: &str) -> Result<(), String> {
    let _locale = canonical_document_locale(lang)?;
    unavailable()
}

#[cfg(not(target_arch = "wasm32"))]
pub fn push_subscribe() -> Result<BridgeValue, String> {
    unavailable()
}

#[cfg(not(target_arch = "wasm32"))]
pub fn dictation_start() -> Result<BridgeValue, String> {
    unavailable()
}

#[cfg(not(target_arch = "wasm32"))]
pub fn dictation_stop() -> Result<BridgeValue, String> {
    unavailable()
}

#[cfg(test)]
mod tests {
    use super::{FetchRequest, canonical_document_locale, fetch, is_trusted_artifact_url};
    use rune::rune_json::Value;
    use tear_pbt::prelude::*;

    #[test]
    fn fetch_request_json_contains_only_the_typed_fields() {
        let request = FetchRequest {
            method: "POST".into(),
            url: "/api/example".into(),
            body: Some(r#"{"credential":"in-body"}"#.into()),
        };
        let value = request.to_json_value();
        assert!(matches!(value.get("method"), Some(Value::String(method)) if method == "POST"));
        assert!(matches!(value.get("url"), Some(Value::String(url)) if url == "/api/example"));
        assert!(
            matches!(value.get("body"), Some(Value::String(body)) if body.contains("credential"))
        );
        assert!(fetch(&request).is_err(), "native bridge calls fail closed");
    }

    #[test]
    fn trusted_artifact_urls_require_exact_http_origin() {
        assert!(is_trusted_artifact_url(
            "https://artifacts.example.test/item/1?download=1",
            "https://artifacts.example.test"
        ));
        assert!(is_trusted_artifact_url(
            "HTTPS://ARTIFACTS.EXAMPLE.TEST:443/item",
            "https://artifacts.example.test"
        ));
        assert!(is_trusted_artifact_url(
            "http://localhost:80/item",
            "HTTP://LOCALHOST"
        ));
        assert!(is_trusted_artifact_url(
            "https://[::1]:443/item",
            "https://[0:0:0:0:0:0:0:1]"
        ));
        assert!(is_trusted_artifact_url(
            "https://192.168.0.1/item",
            "https://192.168.0.1"
        ));
    }

    #[test]
    fn trusted_artifact_urls_fail_closed_for_ambiguous_origins() {
        for url in [
            "https://other.example.test/item",
            "https://evil-artifacts.example.test/item",
            "https://artifacts.example.test.evil/item",
            "https://artifacts.example.test@evil.test/item",
            "https://artifacts.example.test\\@evil.test/item",
            "https://artifacts.example.test /item",
            "https://artifacts.example.test\t/item",
            "javascript://artifacts.example.test/item",
            "https:///item",
            "https://artifacts.example.test:99999/item",
            "https://999.999.999.999/item",
            "https://12345/item",
            "https://192.168.00.1/item",
            "/relative/item",
        ] {
            assert!(
                !is_trusted_artifact_url(url, "https://artifacts.example.test"),
                "untrusted URL was accepted"
            );
        }
        assert!(!is_trusted_artifact_url(
            "https://artifacts.example.test/item",
            "https://artifacts.example.test/path"
        ));
        assert!(!is_trusted_artifact_url(
            "http://artifacts.example.test/item",
            "https://artifacts.example.test"
        ));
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
            let url = format!("{origin}/item");
            assert!(
                !is_trusted_artifact_url(&url, origin),
                "legacy numeric hostname was accepted"
            );
        }
    }

    #[tear_pbt::test]
    fn trusted_artifact_urls_reject_generated_whatwg_hex_numeric_aliases() {
        property(gens::u8_range(0..=255), |_cx, value| {
            let origin = format!("https://0x{value:x}");
            let url = format!("{origin}/item");
            prop_assert!(
                !is_trusted_artifact_url(&url, &origin),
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
}
