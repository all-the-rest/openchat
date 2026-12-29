use super::*;
use crate::bridge::FetchRequest;
#[cfg(target_arch = "wasm32")]
use wasm_bindgen::{JsValue, prelude::*};

pub(super) fn request(target: &Target, job: &Job) -> FetchRequest {
    let download = |v: &Version| viewer::path(&v.content, true);
    let url = match job {
        Job::List(..) => versions_url(&target.doc),
        Job::Load(rows, ..) => download(&rows[0]),
        Job::Compare(v) | Job::Restore(v, _) => download(v),
        Job::Fallback => viewer::path(&target.content, true),
        Job::Save(snapshot) => {
            return FetchRequest {
                method: "POST".into(),
                url: DOCUMENTS.into(),
                body: Some(payload(target, snapshot)),
            };
        }
    };
    FetchRequest {
        method: "GET".into(),
        url,
        body: None,
    }
}
#[cfg(target_arch = "wasm32")]
pub(super) fn send(s: &AppState, ticket: Ticket, job: Job) {
    let Some(handle) = s.handle.clone() else {
        return;
    };
    let Some(target) = s.editor.target.as_ref() else {
        return;
    };
    let request = request(target, &job);
    wasm_bindgen_futures::spawn_local(async move {
        let (status, body) = crate::bridge::fetch(&request)
            .await
            .map(|r| (r.status, r.body))
            .unwrap_or_default();
        handle.update_if(move |s, tx| settle(s, tx, ticket, job, status, body));
    });
}
#[cfg(not(target_arch = "wasm32"))]
pub(super) fn send(_: &AppState, _: Ticket, _: Job) {}

#[cfg(target_arch = "wasm32")]
#[wasm_bindgen(inline_js = r#"
export function writeEmail(text) { return navigator.clipboard.writeText(text) }
export function openMail(url) {
  if (url.startsWith("mailto:")) window.location.assign(url)
}
export function documentSize(bytes, locale) {
  return new Intl.NumberFormat(locale, { style:"unit", unit:bytes < 1024 ? "byte":"kilobyte",
    unitDisplay:"narrow", maximumFractionDigits: bytes < 1024 ? 0 : 1 }).format(bytes < 1024 ? bytes : bytes / 1024)
}
export function documentDate(value, locale) {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : new Intl.DateTimeFormat(locale, { dateStyle:"medium", timeStyle:"short" }).format(date)
}
"#)]
extern "C" {
    #[wasm_bindgen(catch,js_name=writeEmail)]
    async fn write_email(value: &str) -> Result<JsValue, JsValue>;
    #[wasm_bindgen(catch,js_name=openMail)]
    pub(super) fn open_mail(url: &str) -> Result<(), JsValue>;
    #[wasm_bindgen(js_name=documentSize)]
    pub(super) fn size(bytes: usize, locale: &str) -> String;
    #[wasm_bindgen(js_name=documentDate)]
    pub(super) fn date(value: &str, locale: &str) -> String;
}
#[cfg(not(target_arch = "wasm32"))]
pub(super) fn size(bytes: usize, _: &str) -> String {
    bytes.to_string()
}
#[cfg(not(target_arch = "wasm32"))]
pub(super) fn date(value: &str, _: &str) -> String {
    value.into()
}
#[cfg(target_arch = "wasm32")]
pub(super) fn copy(s: &mut AppState) {
    let Some(handle) = s.handle.clone() else {
        return;
    };
    let e = &mut s.editor;
    e.feedback += 1;
    let stamp = (e.epoch, e.feedback);
    let text = e.email.copy(&e.draft.text);
    wasm_bindgen_futures::spawn_local(async move {
        let ok = write_email(&text).await.is_ok();
        handle.update_if(move |s, _| {
            if stamp != (s.editor.epoch, s.editor.feedback) {
                return false;
            }
            s.editor.email.copied = Some(ok);
            true
        });
    });
}
