//! Browser timers and same-origin fetches for the native Search screen.

use super::{model, *};
use crate::{app::AppState, app_router::Route, bridge};
use wasm_bindgen::prelude::*;
use wasm_bindgen_futures::spawn_local;

#[wasm_bindgen]
extern "C" {
    #[wasm_bindgen(js_name=setTimeout)]
    fn timeout(callback: JsValue, ms: u32);
}

/// Starts a pending debounced query on mount (deep-link arrival).
pub(crate) fn mount(s: &mut AppState) {
    spawn(s);
}

/// Schedules one 250 ms timer for the current debounce generation. An older
/// timer's callback is rejected by `State::fire_with_change`, so rapid edits
/// cannot send out-of-order requests or let a stale answer overwrite a newer
/// one. Reporting `changed` repaints even when no source is requestable.
pub(crate) fn spawn(s: &mut AppState) {
    if !matches!(s.route, Route::Search) || s.search.timer_scheduled {
        return;
    }
    let Some(generation) = s.search.pending_timer else {
        return;
    };
    let Some(handle) = s.handle.clone() else {
        return;
    };
    s.search.timer_scheduled = true;
    timeout(
        Closure::once_into_js(move || {
            handle.update_if(move |s, _| {
                let (changed, request) = s.search.fire_with_change(generation);
                if let Some(request) = request
                    && s.route == Route::Search
                {
                    load(s, request);
                }
                changed
            });
        }),
        model::DEBOUNCE_MS,
    );
}

fn load(s: &mut AppState, request: FetchRequest) {
    let Some(handle) = s.handle.clone() else {
        return;
    };
    let generation = s.search.in_flight.unwrap_or(s.search.generation);
    spawn_local(async move {
        let result = bridge::fetch(&request)
            .await
            .ok()
            .filter(|r| (200..300).contains(&r.status))
            .and_then(|r| model::normalize(&r.body));
        handle.update_if(move |s, tx| {
            let changed = s.search.finish(generation, result);
            if changed {
                tx.invalidate_memos_by_prefix("");
            }
            changed
        });
    });
}

/// Unarchives a chat hit (`SearchPage.unarchive`), propagating the returned
/// `SessionInfo` into the shared history so sidebar sections update as React's
/// `setFlags` does. A delayed completion after leaving/reopening Search is
/// ignored via the visit guard; on success focus parks on the
/// hit's title link.
pub(crate) fn unarchive(s: &mut AppState, session_id: String, focus_key: String) {
    let Some(handle) = s.handle.clone() else {
        return;
    };
    let search_generation = s.search.generation;
    let visit = s.search.visit;
    let request = model::unarchive_request(&session_id);
    spawn_local(async move {
        let response = bridge::fetch(&request).await;
        handle.update_if(move |s, tx| {
            let updated = response
                .ok()
                .filter(|r| (200..300).contains(&r.status))
                .and_then(|r| {
                    let value = rune::rune_json::parse_owned(&r.body).ok()?;
                    crate::history::Session::from_value(&value, "id")
                });
            settle_unarchive(
                s,
                tx,
                visit,
                search_generation,
                &session_id,
                focus_key,
                updated,
            )
        });
    });
}
