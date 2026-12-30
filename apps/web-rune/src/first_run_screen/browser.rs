use super::*;
#[cfg(not(target_arch = "wasm32"))]
pub(crate) fn home(_: &AppState) {}
#[cfg(not(target_arch = "wasm32"))]
pub(crate) fn verify_owner(_: &AppState) {}
#[cfg(not(target_arch = "wasm32"))]
pub(super) fn send(_: &AppState, _: Action, _: FetchRequest) {}
#[cfg(not(target_arch = "wasm32"))]
pub(super) fn later(_: &AppState) {}
#[cfg(target_arch = "wasm32")]
pub(crate) use web::*;
#[cfg(target_arch = "wasm32")]
mod web {
    use super::*;
    use wasm_bindgen::prelude::*;
    use wasm_bindgen_futures::spawn_local;
    #[wasm_bindgen]
    extern "C" {
        #[wasm_bindgen(js_name=setTimeout)]
        fn timeout(callback: JsValue, ms: u32);
    }
    async fn get(url: &str) -> Option<String> {
        let r = crate::bridge::fetch(&FetchRequest {
            method: "GET".into(),
            url: url.into(),
            body: None,
        })
        .await
        .ok()?;
        (200..300).contains(&r.status).then_some(r.body)
    }
    pub(crate) fn verify_owner(s: &AppState) {
        let Some(handle) = s.handle.clone() else {
            return;
        };
        let visit = s.first_run.visit;
        spawn_local(async move {
            let raw = get("/api/auth/me").await;
            handle.update_if(move |s, tx| {
                let settled = settle_owner(s, visit, raw.as_deref());
                if settled && s.auth.blocked() {
                    crate::auth_boot::after_submit(s, tx, false);
                }
                settled
            });
        });
    }
    // There is no session on Home, hence no composer_host bootstrap to join.
    pub(crate) fn home(s: &AppState) {
        if s.route != Route::Home {
            return;
        }
        let Some(handle) = s.handle.clone() else {
            return;
        };
        let read = s.first_run.begin_catalogue();
        let host = s.first_run.begin_info();
        verify_owner(s);
        let h = handle.clone();
        spawn_local(async move {
            let answer = get("/api/info")
                .await
                .and_then(|b| rune_json::parse_owned(&b).ok());
            h.update_if(move |s, _| {
                if !s.first_run.accept_info(host) {
                    return false;
                }
                info(s, answer.as_ref());
                true
            });
        });
        spawn_local(async move {
            let models = get("/api/models")
                .await
                .and_then(|b| crate::models_screen::models_from(200, &b));
            let _ = get("/api/agents").await;
            handle.update_if(move |s, _| {
                if !s.first_run.accept_catalogue(read) {
                    return false;
                }
                catalogue(s, models.unwrap_or_default().is_empty());
                true
            });
        });
    }
    pub(crate) fn send(s: &AppState, action: Action, request: FetchRequest) {
        let Some(handle) = s.handle.clone() else {
            return;
        };
        let id = s.first_run.seq;
        spawn_local(async move {
            let response = crate::bridge::fetch(&request).await.ok();
            handle.update_if(move |s, tx| settle(s, tx, id, action, response));
        });
    }
    // No interval or overlapping status reads. The one-shot owns no credential or
    // attempt; after a destination/selection change it cannot even issue a GET.
    pub(crate) fn later(s: &AppState) {
        let Some(handle) = s.handle.clone() else {
            return;
        };
        let id = s.first_run.seq;
        timeout(
            Closure::once_into_js(move || {
                handle.update_if(move |s, _| {
                    if !s.first_run.current(id) {
                        return false;
                    }
                    if let Some(request) = s
                        .first_run
                        .card
                        .as_mut()
                        .and_then(|c| c.request(Action::Poll))
                    {
                        send(s, Action::Poll, request);
                    }
                    false
                });
            }),
            1500,
        );
    }
}
