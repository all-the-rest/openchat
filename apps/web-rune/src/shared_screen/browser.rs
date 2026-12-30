//! Browser fetch and localized dates for the shared-chat destination.
//!
//! The fetch goes through the shared same-origin bridge (`bridge::fetch`),
//! the same transport the React `request()` helper uses: no auth header is
//! ever set by Rust, and the public endpoint needs none — the token in the
//! path is the capability. The expiry date uses the platform
//! `Intl.DateTimeFormat` with the exact React options (`dateStyle: medium`,
//! `timeStyle: short`) in the active catalog locale.

use super::model;
use crate::{app::AppState, app_router::Route, bridge};

#[cfg(target_arch = "wasm32")]
use wasm_bindgen::prelude::*;

#[cfg(target_arch = "wasm32")]
#[wasm_bindgen(inline_js = r#"
export function sharedChatDate(epoch, locale) {
  const date = new Date(epoch);
  return Number.isNaN(date.getTime()) ? String(epoch)
    : new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(date);
}
"#)]
extern "C" {
    #[wasm_bindgen(js_name = sharedChatDate)]
    fn shared_chat_date(epoch: f64, locale: &str) -> String;
}

/// `Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" })`
/// over an epoch-ms value, as React's `date()` helper in
/// `SharedChatPage.tsx`. Headless/native previews have no Intl and fall back
/// to the raw epoch string, matching the `tasks_screen`/`library_screen`
/// date fallbacks.
pub(super) fn date(epoch: f64, locale: &str) -> String {
    #[cfg(target_arch = "wasm32")]
    {
        shared_chat_date(epoch, locale)
    }
    #[cfg(not(target_arch = "wasm32"))]
    {
        let _ = locale;
        epoch.to_string()
    }
}

/// Starts the anonymous fetch for the ticket `destination`/retry recorded,
/// when the shared route is still current. Completions apply through the
/// ticket fence (a token switch mid-flight drops the stale answer) and set
/// the document title from the payload exactly like React's title effect:
/// chat title when ready, the unknown-link title when unknown, untouched
/// (the generic route title from `enter`) while loading or failed.
#[cfg(target_arch = "wasm32")]
pub(crate) fn spawn(state: &AppState) {
    let Some(ticket) = state.shared.ticket() else {
        return;
    };
    let Route::SharedChat(raw) = &state.route else {
        return;
    };
    let token = model::decode_token_segment(raw);
    if token.is_empty() {
        return;
    }
    let Some(handle) = state.handle.clone() else {
        return;
    };
    let request = model::request_for(&token);
    wasm_bindgen_futures::spawn_local(async move {
        let result = bridge::fetch(&request).await;
        handle.update_if(move |state, _tx| {
            if !state.shared.apply_result(ticket, result) {
                return false;
            }
            if let Some(title) =
                state.shared.document_title(crate::i18n::locale_index(state.locale()))
            {
                let _ = bridge::set_document(&title, state.locale());
            }
            true
        });
    });
}

#[cfg(not(target_arch = "wasm32"))]
pub(crate) fn spawn(_state: &AppState) {}
