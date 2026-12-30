use super::*;
use wasm_bindgen::prelude::*;
use wasm_bindgen_futures::spawn_local;

#[wasm_bindgen(module = "/src/viewer.js")]
extern "C" {
    #[wasm_bindgen(catch)]
    fn media(
        kind: &str,
        url: &str,
        id: &str,
        pin: &str,
        title: &str,
        locale: &str,
        expiry: &str,
        dark: Option<bool>,
        notify: &js_sys::Function,
    ) -> Result<js_sys::Function, JsValue>;
    #[wasm_bindgen(js_name=pinOrigin)]
    fn origin(raw: &str) -> String;
    #[wasm_bindgen(js_name=metaLine)]
    pub(super) fn line(bytes: f64, created: &str, locale: &str) -> String;
    #[wasm_bindgen(catch)]
    async fn blob(path: &str) -> Result<JsValue, JsValue>;
    #[wasm_bindgen(catch)]
    fn save(blob: &JsValue, title: &str, extension: &str) -> Result<(), JsValue>;
    #[wasm_bindgen(catch)]
    async fn copy(value: &str) -> Result<JsValue, JsValue>;
    async fn delay() -> JsValue;
}

pub(super) struct Media {
    dispose: js_sys::Function,
    _callback: Closure<dyn Fn(String, String, String)>,
}
impl Drop for Media {
    fn drop(&mut self) {
        let _ = self.dispose.call0(&JsValue::NULL);
    }
}

async fn get(url: String) -> Result<String, Phase> {
    let response = bridge::fetch(&bridge::FetchRequest {
        method: "GET".into(),
        url,
        body: None,
    })
    .await
    .map_err(|_| Phase::Error)?;
    match response.status {
        200..=299 => Ok(response.body),
        404 => Err(Phase::Missing),
        _ => Err(Phase::Error),
    }
}
async fn load(id: &str, pin: &str) -> Result<Meta, Phase> {
    let raw = get(path(id, false)).await?;
    metadata(&raw, id, pin).ok_or(Phase::Error)
}
pub(super) fn request(s: &AppState, ticket: Ticket, mode: Read) {
    let Some(handle) = s.handle.clone() else {
        return;
    };
    let id = s.viewer.id.clone();
    // Keep the shared pin verbatim. Additionally reject an app-origin frame
    // even if the deployment advertises its own origin as the artifact host.
    let pin = s.library.origin();
    let pin = if origin(pin).is_empty() {
        String::new()
    } else {
        pin.to_owned()
    };
    spawn_local(async move {
        let mut result = load(&id, &pin).await;
        if mode == Read::Load
            && result.as_ref().is_ok_and(|m| {
                let expires = js_sys::Date::parse(&m.expires);
                !expires.is_finite() || expires - js_sys::Date::now() <= 60000.
            })
        {
            result = load(&id, &pin).await;
        }
        // Check the final response before mounting: frame events cannot
        // reliably report a cross-origin refusal, and images have no handshake.
        let result = result.and_then(|m| {
            check_expiry(js_sys::Date::parse(&m.expires), js_sys::Date::now())?;
            Ok(m)
        });
        let source = if result.as_ref().is_ok_and(|m| m.kind == Kind::Source) {
            get(path(&id, true)).await.ok()
        } else {
            None
        };
        handle.update_if(move |s, tx| {
            if !finish(s, ticket, mode, result, source) {
                return false;
            }
            tx.invalidate_memos_by_prefix("");
            true
        });
    });
}
fn event(s: &mut AppState, tx: &mut rune::Tx, name: &str, value: String, data: String) {
    let v = &mut s.viewer;
    match name {
        "exit" if v.present => present(s, tx, false),
        "ready" => v.verified = true,
        "refresh" => read(s, Read::Refresh),
        "silent" | "error" | "expired" => refused(s, name),
        "result" => {
            let Ok(result) = rune_json::parse_owned(&value) else {
                return;
            };
            v.result(Draft {
                title: TextEdit::new(
                    string(&result, "title")
                        .filter(|s| !s.is_empty())
                        .unwrap_or_else(|| t("artifacts.draftTitleFallback")),
                ),
                body: TextEdit::new(string(&result, "text").unwrap_or_default()),
                data,
                signature: value,
                ..Default::default()
            });
        }
        _ => {}
    }
}
pub(super) fn install(s: &mut AppState) {
    let Some(handle) = s.handle.clone() else {
        return;
    };
    let locale = s.locale().to_owned();
    let dark = s.prefs().dark;
    let v = &mut s.viewer;
    v.media = None;
    let Some(m) = &v.meta else { return };
    let kind = match m.kind {
        Kind::Card => return,
        Kind::Source => "source",
        Kind::App => "app",
        Kind::Pdf => "pdf",
        Kind::Email => "email",
        Kind::Image => "image",
        Kind::File => "file",
    };
    let epoch = v.ticket();
    let callback = Closure::<dyn Fn(String, String, String)>::new(
        move |name: String, value: String, data: String| {
            handle.update_if(move |s, tx| {
                if s.viewer.frame != epoch || s.viewer.media.is_none() {
                    return false;
                }
                event(s, tx, &name, value, data);
                // Frame events change the viewer independently of metadata.
                // In particular, ready must retire the mirrored handshake cover.
                tx.invalidate_memos_by_prefix("");
                true
            });
        },
    );
    v.frame = epoch;
    let Ok(dispose) = media(
        kind,
        &m.url,
        &v.id,
        s.library.origin(),
        v.title(),
        &locale,
        &m.expires,
        dark,
        callback.as_ref().unchecked_ref(),
    ) else {
        v.phase = Phase::Stale;
        return;
    };
    v.media = Some(Media {
        dispose,
        _callback: callback,
    });
    if !matches!(m.kind, Kind::Image | Kind::Source)
        && bridge::mount_iframe(
            &m.url,
            &v.id,
            s.library.origin(),
            "artifact-viewer",
            v.title(),
        )
        .is_err()
    {
        v.media = None;
        v.phase = Phase::Stale;
    }
}
pub(super) fn download(s: &AppState) {
    let Some(handle) = s.handle.clone() else {
        return;
    };
    let v = &s.viewer;
    let visit = v.visit;
    let url = path(&v.id, true);
    let title = v.title().to_owned();
    let extension = match v.meta.as_ref().map(|m| m.mime.as_str()) {
        Some("image/jpeg") => ".jpg",
        Some("image/png") => ".png",
        Some("image/gif") => ".gif",
        Some("image/webp") => ".webp",
        Some("application/pdf") => ".pdf",
        Some("" | "text/html" | "text/html; charset=utf-8") => ".html",
        _ => ".bin",
    };
    spawn_local(async move {
        let result = blob(&url).await;
        handle.update_if(move |s, _| {
            if s.viewer.visit != visit {
                return false;
            }
            s.viewer.downloading = false;
            s.viewer.download_failed = result.and_then(|b| save(&b, &title, extension)).is_err();
            true
        });
    });
}
pub(super) fn clipboard(s: &mut AppState) {
    let Some(handle) = s.handle.clone() else {
        return;
    };
    let v = &mut s.viewer;
    v.feedback += 1;
    let stamp = (v.visit, v.feedback);
    let payload = v.draft.clipboard();
    spawn_local(async move {
        let ok = copy(&payload).await.is_ok();
        let settle = move |s: &mut AppState, copied| {
            if (s.viewer.visit, s.viewer.feedback) != stamp {
                return false;
            }
            s.viewer.draft.copied = copied;
            true
        };
        handle.update_if(move |s, _| settle(s, ok));
        if ok {
            delay().await;
            handle.update_if(move |s, _| settle(s, false));
        }
    });
}
