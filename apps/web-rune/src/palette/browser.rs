use super::*;
use wasm_bindgen::prelude::*;
use wasm_bindgen_futures::spawn_local;

#[wasm_bindgen(
    inline_js = "export async function copyAnswer(text) { await navigator.clipboard.writeText(text) }"
)]
extern "C" {
    #[wasm_bindgen(catch,js_name=copyAnswer)]
    async fn write(value: &str) -> Result<JsValue, JsValue>;
}

#[wasm_bindgen]
extern "C" {
    #[wasm_bindgen(js_name=setTimeout)]
    fn timeout(callback: JsValue, ms: u32);
}

pub(super) fn debounce(s: &AppState) {
    let Some(handle) = s.handle.clone() else {
        return;
    };
    let ticket = (s.palette.visit, s.palette.seq);
    timeout(
        Closure::once_into_js(move || {
            handle.update_if(move |s, _| {
                if s.palette.pending(ticket)
                    && let Some(handle) = s.handle.clone()
                {
                    let request =
                        model::limited_request(&s.palette.query.text, &[Source::Chats], 8);
                    spawn_local(async move {
                        let result = crate::bridge::fetch(&request)
                            .await
                            .ok()
                            .filter(|r| (200..300).contains(&r.status));
                        handle.update_if(move |s, tx| {
                            let changed = s
                                .palette
                                .finish(ticket, result.as_ref().map(|r| r.body.as_str()));
                            if changed {
                                reveal(s, tx)
                            }
                            changed
                        });
                    });
                }
                false
            });
        }),
        200,
    );
}

// Unlike the React auth provider, Rune normally probes role only on Settings.
pub(super) fn role(s: &AppState) {
    let Some(handle) = s.handle.clone() else {
        return;
    };
    let visit = s.palette.visit;
    let ticket = s.settings.role_ticket();
    spawn_local(async move {
        let role = crate::settings_screen::fetch_role().await;
        handle.update_if(move |s, tx| {
            if visit != s.palette.visit || !s.settings.apply_role(ticket, role) {
                return false;
            }
            reveal(s, tx);
            true
        });
    });
}

pub(super) fn copy(s: &AppState, value: String) {
    let Some(handle) = s.handle.clone() else {
        return;
    };
    let visit = s.palette.visit;
    let session = s.chat.session_id.clone();
    spawn_local(async move {
        let ok = write(&value).await.is_ok();
        handle.update_if(move |s, tx| {
            if !settle_copy(s, tx, visit, &session, ok) {
                return false;
            }
            if let Some(handle) = s.handle.clone() {
                let visit = s.palette.visit;
                timeout(
                    Closure::once_into_js(move || {
                        handle.update_if(move |s, _| {
                            visit == s.palette.visit && s.palette.notice.take().is_some()
                        });
                    }),
                    3000,
                );
            }
            true
        });
    });
}
