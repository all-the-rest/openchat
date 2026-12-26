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
/// non-ASCII host spellings fail closed.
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
    {
        return None;
    }
    Some((host.to_ascii_lowercase(), port))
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
function callBridge(name, args) {
  const bridge = globalThis[name];
  if (typeof bridge !== "function") throw "bridge unavailable";
  return bridge(...args);
}
export function call_openchat_fetch(method, url, body) {
  return callBridge("__openchatFetch", [{ method, url, body }]);
}
export function call_openchat_storage_get(key) {
  return callBridge("__openchatStorageGet", [key]);
}
export function call_openchat_storage_set(key, json) {
  return callBridge("__openchatStorageSet", [key, JSON.parse(json)]);
}
export function call_openchat_storage_remove(key) {
  return callBridge("__openchatStorageRemove", [key]);
}
export function call_openchat_set_document(title, lang) {
  return callBridge("__openchatSetDocument", [{ title, lang }]);
}
export function call_openchat_push_subscribe() {
  return callBridge("__openchatPushSubscribe", []);
}
export function call_openchat_dictation_start() {
  return callBridge("__openchatDictationStart", []);
}
export function call_openchat_dictation_stop() {
  return callBridge("__openchatDictationStop", []);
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

#[cfg(target_arch = "wasm32")]
pub fn set_document(title: &str, lang: &str) -> Result<(), String> {
    js_set_document(title, lang)
        .map(|_| ())
        .map_err(bridge_error)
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
pub fn set_document(_title: &str, _lang: &str) -> Result<(), String> {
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
    use super::{FetchRequest, fetch, is_trusted_artifact_url};
    use rune::rune_json::Value;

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
}
