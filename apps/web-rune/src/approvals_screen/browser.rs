use super::*;
use crate::bridge;
use rune::AppHandle;
use wasm_bindgen::prelude::*;
use wasm_bindgen_futures::spawn_local;

#[wasm_bindgen]
extern "C" {
    #[wasm_bindgen(js_name=setTimeout)]
    fn timeout(callback: JsValue, ms: u32);
    #[wasm_bindgen(js_name=requestAnimationFrame)]
    fn frame(callback: JsValue);
}

pub(crate) fn mount(s: &mut AppState) {
    if matches!(s.route, Route::Home | Route::Chat { .. } | Route::Approvals | Route::Tasks) {
        start(s);
    }
}
pub(super) fn start(s: &mut AppState) {
    let Some(handle) = s.handle.clone() else {
        return;
    };
    s.approvals.active = true;
    reload(s);
    tick(handle, s.approvals.epoch, js_sys::Date::now() + 30_000.);
}
// One clock for both surfaces. Only timestamped page rows need local repaints.
fn tick(handle: AppHandle<AppState>, epoch: u64, due: f64) {
    timeout(
        Closure::once_into_js(move || {
            handle.update_if(move |s, _| {
                if s.approvals.epoch != epoch {
                    return false;
                }
                let now = js_sys::Date::now();
                let next = if now >= due {
                    reload(s);
                    now + 30_000.
                } else {
                    due
                };
                if let Some(h) = s.handle.clone() {
                    tick(h, epoch, next);
                }
                if s.route == Route::Approvals
                    && s.approvals.data.as_ref().is_some_and(|q| {
                        q.requests
                            .iter()
                            .any(|r| r.created.is_some() || r.expires.is_some())
                    })
                {
                    s.approvals.now = now;
                    true
                } else {
                    false
                }
            });
        }),
        1000,
    );
}
pub(super) fn reload(s: &mut AppState) {
    let Some(handle) = s.handle.clone() else {
        return;
    };
    let Some(epoch) = s.approvals.reload() else {
        return;
    };
    spawn_local(async move {
        let result = bridge::fetch(&FetchRequest {
            method: "GET".into(),
            url: "/api/permissions".into(),
            body: None,
        })
        .await
        .ok()
        .filter(|r| (200..300).contains(&r.status))
        .and_then(|r| normalize(&r.body));
        handle.update_if(move |s, tx| {
            let store = &mut s.approvals;
            if store.epoch != epoch {
                return false;
            }
            store.now = js_sys::Date::now();
            let again = store.queued;
            if let Some(key) = store.finish(epoch, result)
                && s.route == Route::Approvals
                && !s.history.narrow_open
            {
                tx.focus(key, false);
            }
            if s.route == Route::Approvals
                && !store.frame_pending
                && !store.announcements.is_empty()
            {
                store.frame_pending = true;
                after_paint(s.handle.clone().unwrap(), epoch, store.page);
            }
            if again {
                reload(s);
            }
            tx.invalidate_memos_by_prefix("");
            true
        });
    });
}
// Rune can schedule its paint after this update callback. Cross a paint
// boundary before changing the status again, even for back-to-back reads.
fn after_paint(handle: AppHandle<AppState>, epoch: u64, page: u64) {
    frame(Closure::once_into_js(move || {
        frame(Closure::once_into_js(move || {
            handle.update_if(move |s, _| {
                let store = &mut s.approvals;
                if store.epoch != epoch || store.page != page {
                    return false;
                }
                store.frame_pending = store.advance();
                if store.frame_pending {
                    after_paint(s.handle.clone().unwrap(), epoch, page);
                }
                store.frame_pending
            });
        }));
    }));
}
pub(super) fn decide(s: &mut AppState, p: Pending) {
    let Some(handle) = s.handle.clone() else {
        return;
    };
    let epoch = s.approvals.epoch;
    spawn_local(async move {
        let result = bridge::fetch(&p.id.request(p.choice)).await;
        handle.update_if(move |s, _| {
            if s.approvals.epoch != epoch {
                return false;
            }
            let error = match result {
                Ok(r) if (200..300).contains(&r.status) => None,
                Ok(r) if r.status == 429 => Some(fmt(
                    "api.tooManySeconds",
                    &[("seconds", Arg::Int(r.retry_after.unwrap_or(60) as i64))],
                )),
                _ => Some(
                    t(if p.id.handoff {
                        "approvals.handoffFailed"
                    } else {
                        "approvals.decisionFailed"
                    })
                    .into(),
                ),
            };
            s.approvals.answered(p, error);
            reload(s);
            true
        });
    });
}
pub(super) fn relative(diff: f64) -> String {
    use js_sys::{Array, Intl::RelativeTimeFormat, Object, Reflect};
    let options = Object::new();
    let _ = Reflect::set(&options, &"numeric".into(), &"auto".into());
    let locales = Array::of1(&i18n::active_locale().into());
    let (n, unit) = relative_unit(diff);
    RelativeTimeFormat::new(&locales, &options)
        .format(n, unit)
        .into()
}
