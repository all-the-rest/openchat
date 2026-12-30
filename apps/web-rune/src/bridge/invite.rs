//! One-time invite intents for the JS-owned reveal service. Rust sends only
//! a generation (plus the locale on create) and receives a closed outcome;
//! the revealed credential never crosses into Rust state or the canvas.

#[cfg(target_arch = "wasm32")]
#[wasm_bindgen::prelude::wasm_bindgen(inline_js = r#"
export { call_openchat_invite_create, call_openchat_invite_copy, call_openchat_invite_dismiss } from "../../bridge.js";
"#)]
extern "C" {
    #[wasm_bindgen::prelude::wasm_bindgen(catch)]
    async fn call_openchat_invite_create(
        generation: u32,
        locale: &str,
    ) -> Result<wasm_bindgen::JsValue, wasm_bindgen::JsValue>;
    #[wasm_bindgen::prelude::wasm_bindgen(catch)]
    async fn call_openchat_invite_copy(
        generation: u32,
    ) -> Result<wasm_bindgen::JsValue, wasm_bindgen::JsValue>;
    #[wasm_bindgen::prelude::wasm_bindgen(catch)]
    async fn call_openchat_invite_dismiss(
        generation: u32,
    ) -> Result<wasm_bindgen::JsValue, wasm_bindgen::JsValue>;
}

/// Closed result of a create intent; anything but `Created` is a failure.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum InviteCreateOutcome {
    Created,
    Failed,
}

/// Closed result of a copy intent.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum InviteCopyOutcome {
    Copied,
    Failed,
    NoInvite,
}

pub async fn create_invite(generation: u32, locale: &str) -> InviteCreateOutcome {
    #[cfg(target_arch = "wasm32")]
    if let Ok(result) = call_openchat_invite_create(generation, locale).await {
        if result.as_string().as_deref() == Some("created") {
            return InviteCreateOutcome::Created;
        }
    }
    #[cfg(not(target_arch = "wasm32"))]
    let _ = (generation, locale);
    InviteCreateOutcome::Failed
}

pub async fn copy_invite(generation: u32) -> InviteCopyOutcome {
    #[cfg(target_arch = "wasm32")]
    if let Ok(result) = call_openchat_invite_copy(generation).await {
        return match result.as_string().as_deref() {
            Some("copied") => InviteCopyOutcome::Copied,
            Some("no-invite") => InviteCopyOutcome::NoInvite,
            _ => InviteCopyOutcome::Failed,
        };
    }
    #[cfg(not(target_arch = "wasm32"))]
    let _ = generation;
    InviteCopyOutcome::Failed
}

/// Fire-and-forget: the host service outlives routes, so a dismiss only
/// needs to reach it eventually and must never be awaited on a route change.
pub fn dismiss_invite(generation: u32) {
    #[cfg(target_arch = "wasm32")]
    wasm_bindgen_futures::spawn_local(async move {
        let _ = call_openchat_invite_dismiss(generation).await;
    });
    #[cfg(not(target_arch = "wasm32"))]
    let _ = generation;
}
