//! Typed Rust seam for the minimal non-React browser bridge.
//! Browser APIs stay in JS; credentials only in fetch bodies, never storage, events, logs, or labels.

use rune::rune_json::Value;

mod data_export;
mod invite;
mod reload;
mod stream;
pub use stream::*;
mod signed_artifact;
pub use data_export::export_data;
pub use invite::{InviteCopyOutcome, InviteCreateOutcome, copy_invite, create_invite, dismiss_invite};
pub use reload::reload;

/// Mirrors `ARTIFACT_BODY_MAX_BYTES` (`apps/server/src/limits.ts`): 2 MiB + 4 KiB envelope.
pub const MAX_FETCH_REQUEST_BYTES: usize = 2 * 1024 * 1024 + 4 * 1024;
pub const MAX_FETCH_RESPONSE_BYTES: usize = 4 * 1024 * 1024;

/// Bounded same-origin fetch response. HTTP status remains data (including
/// non-2xx statuses); bridge failures are generic `Err` values.
#[derive(Clone, PartialEq, Eq)]
pub struct FetchResponse {
    pub status: u16,
    pub retry_after: Option<u64>,
    pub body: String,
}

impl std::fmt::Debug for FetchResponse {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter
            .debug_struct("FetchResponse")
            .field("status", &self.status)
            .field("retry_after", &self.retry_after)
            .field("body", &"[REDACTED]")
            .finish()
    }
}

/// Secret-free result for an optional browser capability action.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct BridgeActionResult {
    pub supported: bool,
    pub accepted: bool,
}

/// A request forwarded to the same-origin JS fetch bridge.
///
/// `Debug` is intentionally not implemented because `body` can contain secrets.
#[derive(Clone, PartialEq, Eq)]
pub struct FetchRequest {
    pub method: String,
    pub url: String,
    /// Optional serialized JSON; `None` sends neither a body nor Content-Type.
    /// Use `"{}"` when an endpoint needs an empty JSON object body.
    pub body: Option<String>,
}

impl FetchRequest {
    /// A JSON object suitable for inspection or transport through Rune APIs.
    pub fn to_json_value(&self) -> Result<Value, String> {
        validate_fetch_request(self)?;
        Ok(Value::Object(vec![
            ("method".into(), Value::String(self.method.clone())),
            ("url".into(), Value::String(self.url.clone())),
            (
                "body".into(),
                self.body
                    .as_ref()
                    .map_or(Value::Null, |body| Value::String(body.clone())),
            ),
        ]))
    }
}

fn validate_fetch_request(request: &FetchRequest) -> Result<(), String> {
    if request
        .body
        .as_ref()
        .is_some_and(|body| body.len() > MAX_FETCH_REQUEST_BYTES)
    {
        return Err("bridge request too large".to_owned());
    }
    Ok(())
}

/// Returns true only when `url` is the signed URL for `artifact_id` on the
/// trusted HTTP(S) origin.
///
/// Both origins are parsed without URL-library normalization beyond lowercase
/// scheme/host and default-port equivalence. `allowed_origin` must contain only
/// `scheme://host[:port]` (no path, query, or fragment). IPv6 literals are
/// accepted in brackets. Userinfo, backslashes, whitespace, controls, and
/// non-ASCII host spellings fail closed. IPv4 hosts must be four canonical
/// decimal octets (0–255, no leading zeroes except `0`). Any other hostname
/// ending in a decimal, `0x` hexadecimal, or legacy leading-zero numeric label
/// is rejected because WHATWG URL parsing can reinterpret it as an IPv4 alias.
pub fn is_trusted_artifact_url(url: &str, artifact_id: &str, allowed_origin: &str) -> bool {
    if !signed_artifact::is_artifact_id(artifact_id) {
        return false;
    }
    let Some(url_origin) = parse_origin(url, false) else {
        return false;
    };
    let Some(allowed) = parse_origin(allowed_origin, true) else {
        return false;
    };
    if url_origin != allowed {
        return false;
    }

    let Some((path, query)) = signed_artifact::signed_artifact_parts(url) else {
        return false;
    };
    signed_artifact::is_signed_artifact_path(path, artifact_id)
        && signed_artifact::has_valid_signed_query(query)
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

#[cfg(target_arch = "wasm32")]
#[wasm_bindgen::prelude::wasm_bindgen(inline_js = r#"
import {
  openchatDictationStart,
  openchatDictationStop,
  openchatFetch,
  openchatMountIframe,
  openchatPushSubscribe,
  openchatSetDocument, openchatSetStreamActive,
  openchatStorageGet,
  openchatStorageRemove,
  openchatStorageSet,
} from "../../bridge.js";
export {
  call_openchat_push_state, call_openchat_push_request_permission,
  call_openchat_push_subscribe_key, call_openchat_push_unsubscribe_current,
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
export function call_openchat_storage_set(key, value) {
  return callBridge(openchatStorageSet, [key, value]);
}
export function call_openchat_storage_remove(key) {
  return callBridge(openchatStorageRemove, [key]);
}
export function call_openchat_set_document(title, lang) { return callBridge(openchatSetDocument, [{ title, lang }]); }
export function call_openchat_set_stream_active(active) { return callBridge(openchatSetStreamActive, [active]); }
export function call_openchat_push_subscribe() {
  return Promise.resolve(callBridge(openchatPushSubscribe, []));
}
export function call_openchat_dictation_start() {
  return Promise.resolve(callBridge(openchatDictationStart, []));
}
export function call_openchat_dictation_stop() {
  return Promise.resolve(callBridge(openchatDictationStop, []));
}
export function call_openchat_mount_iframe(url, artifactId, allowedOrigin, slotId, title) {
  return callBridge(openchatMountIframe, [{ url, artifactId, allowedOrigin, slotId, title }]);
}
"#)]
extern "C" {
    #[wasm_bindgen::prelude::wasm_bindgen(catch)]
    async fn call_openchat_push_state() -> Result<wasm_bindgen::JsValue, wasm_bindgen::JsValue>;
    #[wasm_bindgen::prelude::wasm_bindgen(catch)]
    async fn call_openchat_push_request_permission()
    -> Result<wasm_bindgen::JsValue, wasm_bindgen::JsValue>;
    #[wasm_bindgen::prelude::wasm_bindgen(catch)]
    async fn call_openchat_push_subscribe_key(
        key: &str,
    ) -> Result<wasm_bindgen::JsValue, wasm_bindgen::JsValue>;
    #[wasm_bindgen::prelude::wasm_bindgen(catch)]
    async fn call_openchat_push_unsubscribe_current()
    -> Result<wasm_bindgen::JsValue, wasm_bindgen::JsValue>;
    #[wasm_bindgen::prelude::wasm_bindgen(catch, js_name = call_openchat_fetch)]
    fn js_fetch(
        method: &str,
        url: &str,
        body: Option<&str>,
    ) -> Result<js_sys::Promise, wasm_bindgen::JsValue>;
    #[wasm_bindgen::prelude::wasm_bindgen(catch, js_name = call_openchat_storage_get)]
    fn js_storage_get(key: &str) -> Result<wasm_bindgen::JsValue, wasm_bindgen::JsValue>;
    #[wasm_bindgen::prelude::wasm_bindgen(catch, js_name = call_openchat_storage_set)]
    fn js_storage_set(
        key: &str,
        value: &str,
    ) -> Result<wasm_bindgen::JsValue, wasm_bindgen::JsValue>;
    #[wasm_bindgen::prelude::wasm_bindgen(catch, js_name = call_openchat_storage_remove)]
    fn js_storage_remove(key: &str) -> Result<wasm_bindgen::JsValue, wasm_bindgen::JsValue>;
    #[wasm_bindgen::prelude::wasm_bindgen(catch, js_name = call_openchat_set_document)]
    fn js_set_document(title: &str, lang: &str) -> Result<wasm_bindgen::JsValue, wasm_bindgen::JsValue>;
    #[wasm_bindgen::prelude::wasm_bindgen(catch, js_name = call_openchat_set_stream_active)]
    fn js_set_stream_active(active: bool) -> Result<wasm_bindgen::JsValue, wasm_bindgen::JsValue>;
    #[wasm_bindgen::prelude::wasm_bindgen(catch, js_name = call_openchat_push_subscribe)]
    fn js_push_subscribe() -> Result<js_sys::Promise, wasm_bindgen::JsValue>;
    #[wasm_bindgen::prelude::wasm_bindgen(catch, js_name = call_openchat_dictation_start)]
    fn js_dictation_start() -> Result<js_sys::Promise, wasm_bindgen::JsValue>;
    #[wasm_bindgen::prelude::wasm_bindgen(catch, js_name = call_openchat_dictation_stop)]
    fn js_dictation_stop() -> Result<js_sys::Promise, wasm_bindgen::JsValue>;
    #[wasm_bindgen::prelude::wasm_bindgen(catch, js_name = call_openchat_mount_iframe)]
    fn js_mount_iframe(
        url: &str,
        artifact_id: &str,
        allowed_origin: &str,
        slot_id: &str,
        title: &str,
    ) -> Result<wasm_bindgen::JsValue, wasm_bindgen::JsValue>;
}

#[cfg(target_arch = "wasm32")]
fn bridge_error(error: wasm_bindgen::JsValue) -> String {
    if error.as_string().as_deref() == Some("bridge unavailable") {
        "bridge unavailable".to_owned()
    } else {
        "bridge call failed".to_owned()
    }
}

/// Awaits the JS fetch bridge and returns its bounded status/body response.
#[cfg(target_arch = "wasm32")]
pub async fn fetch(request: &FetchRequest) -> Result<FetchResponse, String> {
    validate_fetch_request(request)?;
    let promise =
        js_fetch(&request.method, &request.url, request.body.as_deref()).map_err(bridge_error)?;
    let value = wasm_bindgen_futures::JsFuture::from(promise)
        .await
        .map_err(bridge_error)?;
    let get = |key: &str| js_sys::Reflect::get(&value, &key.into()).ok();
    let invalid = || "bridge response invalid".to_owned();
    let number = |key| get(key).and_then(|v| v.as_f64());
    let status = number("status")
        .filter(|n| n.fract() == 0.0 && (0.0..=u16::MAX as f64).contains(n))
        .ok_or_else(invalid)? as u16;
    let raw = get("body").ok_or_else(invalid)?;
    let body = raw.as_string().ok_or_else(invalid)?;
    if body.len() > MAX_FETCH_RESPONSE_BYTES {
        return Err("bridge response too large".to_owned());
    }
    let retry_after = number("retryAfter")
        .filter(|n| n.fract() == 0.0 && (0.0..=9_007_199_254_740_991.0).contains(n))
        .map(|seconds| seconds as u64);
    Ok(FetchResponse {
        status,
        body,
        retry_after,
    })
}

/// Reads the raw scoped browser value, returning `None` for an absent key.
#[cfg(target_arch = "wasm32")]
pub fn storage_get(key: &str) -> Result<Option<String>, String> {
    let value = js_storage_get(key).map_err(bridge_error)?;
    if value.is_null() || value.is_undefined() {
        Ok(None)
    } else {
        value
            .as_string()
            .map(Some)
            .ok_or_else(|| "storage value invalid".to_owned())
    }
}

/// Writes a raw non-secret preference string through the account-scoped host.
#[cfg(target_arch = "wasm32")]
pub fn storage_set(key: &str, value: &str) -> Result<(), String> {
    let result = js_storage_set(key, value).map_err(bridge_error)?;
    if result.as_bool() == Some(true) {
        Ok(())
    } else {
        Err("storage write failed".to_owned())
    }
}

#[cfg(target_arch = "wasm32")]
pub fn storage_remove(key: &str) -> Result<(), String> {
    let result = js_storage_remove(key).map_err(bridge_error)?;
    if result.as_bool() == Some(true) {
        Ok(())
    } else {
        Err("storage remove failed".to_owned())
    }
}

/// Canonicalizes a supported document locale to the embedded `en` or `de`.
pub fn canonical_document_locale(locale: &str) -> Result<&'static str, String> {
    crate::i18n::canonical_locale(locale).map_err(|_| "unsupported document locale".to_owned())
}

#[cfg(target_arch = "wasm32")]
pub fn set_document(title: &str, lang: &str) -> Result<(), String> {
    let locale = canonical_document_locale(lang)?;
    let updated = js_set_document(title, locale).map_err(bridge_error)?;
    if updated.as_bool() == Some(true) { Ok(()) } else { Err("document setup failed".to_owned()) }
}

/// Reports an answer-in-progress transition to the non-React PWA guard.
#[cfg(target_arch = "wasm32")] pub fn set_stream_active(active: bool) { let _ = js_set_stream_active(active); }
#[cfg(not(target_arch = "wasm32"))] pub fn set_stream_active(_active: bool) {}

/// Rust gate before assigning the URL; the TS sink repeats the checks at `iframe.src`.
#[cfg(target_arch = "wasm32")]
pub fn mount_iframe(
    url: &str,
    artifact_id: &str,
    allowed_origin: &str,
    slot_id: &str,
    title: &str,
) -> Result<(), String> {
    if !is_trusted_artifact_url(url, artifact_id, allowed_origin)
        || slot_id.is_empty()
        || title.trim().is_empty()
    {
        return Err("iframe request rejected".to_owned());
    }
    let result =
        js_mount_iframe(url, artifact_id, allowed_origin, slot_id, title).map_err(bridge_error)?;
    if result.as_bool() == Some(true) {
        Ok(())
    } else {
        Err("iframe mount failed".to_owned())
    }
}

/// Awaits push and returns only a secret-free capability/action result.
#[cfg(target_arch = "wasm32")]
pub async fn push_subscribe() -> Result<BridgeActionResult, String> {
    read_action_result(
        wasm_bindgen_futures::JsFuture::from(js_push_subscribe().map_err(bridge_error)?)
            .await
            .map_err(bridge_error)?,
    )
}

/// Awaits dictation start and returns only a secret-free capability/action result.
#[cfg(target_arch = "wasm32")]
pub async fn dictation_start() -> Result<BridgeActionResult, String> {
    read_action_result(
        wasm_bindgen_futures::JsFuture::from(js_dictation_start().map_err(bridge_error)?)
            .await
            .map_err(bridge_error)?,
    )
}

#[cfg(target_arch = "wasm32")]
pub async fn dictation_stop() -> Result<BridgeActionResult, String> {
    read_action_result(
        wasm_bindgen_futures::JsFuture::from(js_dictation_stop().map_err(bridge_error)?)
            .await
            .map_err(bridge_error)?,
    )
}

#[cfg(target_arch = "wasm32")]
fn read_action_result(value: wasm_bindgen::JsValue) -> Result<BridgeActionResult, String> {
    let supported = js_sys::Reflect::get(&value, &"supported".into())
        .map_err(|_| "bridge response invalid".to_owned())?
        .as_bool()
        .ok_or_else(|| "bridge response invalid".to_owned())?;
    let accepted = js_sys::Reflect::get(&value, &"accepted".into())
        .map_err(|_| "bridge response invalid".to_owned())?
        .as_bool()
        .ok_or_else(|| "bridge response invalid".to_owned())?;
    Ok(BridgeActionResult {
        supported,
        accepted,
    })
}

#[cfg(not(target_arch = "wasm32"))]
fn unavailable<T>() -> Result<T, String> {
    Err("bridge unavailable".to_owned())
}

#[cfg(not(target_arch = "wasm32"))]
pub async fn fetch(_request: &FetchRequest) -> Result<FetchResponse, String> {
    unavailable()
}

#[cfg(not(target_arch = "wasm32"))]
pub fn storage_get(_key: &str) -> Result<Option<String>, String> {
    unavailable()
}

#[cfg(not(target_arch = "wasm32"))]
pub fn storage_set(_key: &str, _value: &str) -> Result<(), String> {
    unavailable()
}

#[cfg(not(target_arch = "wasm32"))]
pub fn storage_remove(_key: &str) -> Result<(), String> {
    unavailable()
}

#[cfg(not(target_arch = "wasm32"))]
pub fn set_document(_title: &str, lang: &str) -> Result<(), String> {
    let _locale = canonical_document_locale(lang)?;
    unavailable()
}

#[cfg(not(target_arch = "wasm32"))]
pub async fn push_subscribe() -> Result<BridgeActionResult, String> {
    unavailable()
}

#[cfg(not(target_arch = "wasm32"))]
pub async fn dictation_start() -> Result<BridgeActionResult, String> {
    unavailable()
}

#[cfg(not(target_arch = "wasm32"))]
pub async fn dictation_stop() -> Result<BridgeActionResult, String> {
    unavailable()
}

#[cfg(not(target_arch = "wasm32"))]
pub fn mount_iframe(
    _url: &str,
    _artifact_id: &str,
    _allowed_origin: &str,
    _slot_id: &str,
    _title: &str,
) -> Result<(), String> {
    unavailable()
}

pub struct PushEnvState {
    pub supported: bool,
    pub permission: String,
}

pub async fn push_state() -> PushEnvState {
    #[cfg(target_arch = "wasm32")]
    if let Ok(value) = call_openchat_push_state().await {
        let field = |key: &str| js_sys::Reflect::get(&value, &key.into()).ok();
        if let (Some(supported), Some(permission)) = (
            field("supported").and_then(|v| v.as_bool()),
            field("permission").and_then(|v| v.as_string()),
        ) {
            return PushEnvState { supported, permission };
        }
    }
    PushEnvState { supported: false, permission: "denied".into() }
}

/// Requests the browser permission; `Err` (failed request) is not a denial.
pub async fn push_request_permission() -> Result<String, String> {
    #[cfg(target_arch = "wasm32")]
    {
        let value = call_openchat_push_request_permission()
            .await
            .map_err(bridge_error)?;
        return value
            .as_string()
            .ok_or_else(|| "push permission unavailable".to_owned());
    }
    #[cfg(not(target_arch = "wasm32"))]
    Err("push permission unavailable".to_owned())
}

pub async fn push_subscribe_key(_key: &str) -> BridgeActionResult {
    #[cfg(target_arch = "wasm32")]
    if let Ok(value) = call_openchat_push_subscribe_key(_key).await {
        return read_action_result(value).unwrap_or_default();
    }
    BridgeActionResult::default()
}

pub async fn push_unsubscribe_current() -> BridgeActionResult {
    #[cfg(target_arch = "wasm32")]
    if let Ok(value) = call_openchat_push_unsubscribe_current().await {
        return read_action_result(value).unwrap_or_default();
    }
    BridgeActionResult::default()
}

#[cfg(test)]
#[path = "bridge_tests.rs"]
mod tests;
