//! Upload immediately, retain only the server-normalized name for the wire
//! reference, and consume precisely the successful POST's chip snapshot.
use super::*;
use crate::{
    i18n,
    islands::attachment_chips::{self, ChipItem, Status},
    theme::Tokens,
};
use rune::{El, row};
#[derive(Default)]
pub(super) struct Uploads {
    pub open: bool,
    next: i64,
    items: Vec<(ChipItem, Option<String>)>,
    sent: Vec<i64>,
}
fn t(k: &str) -> &'static str {
    i18n::text(i18n::key(k))
}
#[cfg(any(test, target_arch = "wasm32"))]
impl ChatState {
    pub(super) fn finish_upload(
        &mut self,
        generation: u64,
        epoch: u64,
        id: i64,
        raw: &str,
    ) -> bool {
        self.generation == generation
            && self.stream_epoch.get() == epoch
            && self.composer.uploads.finish(id, raw)
    }
}
impl Uploads {
    // A remount discards the old epoch's completions, so don't leave a
    // permanently uploading chip behind when the owner returns.
    pub fn discard_pending(&mut self) {
        self.items
            .retain(|(item, _)| item.status != Status::Uploading);
    }
    pub fn uploading(&self) -> bool {
        self.items
            .iter()
            .any(|(c, _)| c.status == Status::Uploading)
    }
    #[cfg(any(test, target_arch = "wasm32"))]
    pub fn add(&mut self, name: String, size_text: String) -> i64 {
        self.next += 1;
        let id = self.next;
        let remove_label = i18n::format(
            i18n::key("composer.attachmentRemove"),
            &[("name", i18n::Arg::Text(&name))],
        );
        self.items.push((
            ChipItem {
                id,
                name,
                size_text,
                status: Status::Uploading,
                remove_label,
                uploading_text: t("composer.attachmentUploading").into(),
                error_text: String::new(),
            },
            None,
        ));
        id
    }
    #[cfg(any(test, target_arch = "wasm32"))]
    pub fn finish(&mut self, id: i64, raw: &str) -> bool {
        let Some((chip, stored)) = self.items.iter_mut().find(|(c, _)| c.id == id) else {
            return false;
        };
        let value = rune::rune_json::parse_owned(raw).unwrap_or_default();
        if let Some(name) = stored_name(&value) {
            chip.status = Status::Ready;
            *stored = Some(name.into());
        } else {
            chip.status = Status::Error;
            chip.error_text = t(match model::text(&value, "code") {
                Some("unsupported_media_type") => "composer.attachmentTypeError",
                Some("payload_too_large") => "composer.attachmentTooLarge",
                Some("quota_exceeded") => "composer.attachmentQuotaError",
                _ => "composer.attachmentFailed",
            })
            .into();
        }
        true
    }
    pub fn remove(&mut self, id: i64) {
        self.items.retain(|(c, _)| c.id != id);
    }
    pub fn prompt(&mut self, session: &str, text: &str) -> String {
        self.sent.clear();
        let mut prompt = text.to_owned();
        for (chip, stored) in &self.items {
            if let Some(name) = stored {
                reference(&mut prompt, session, name, self.sent.is_empty());
                self.sent.push(chip.id);
            }
        }
        prompt
    }
    pub fn consume(&mut self) {
        self.items.retain(|(c, _)| !self.sent.contains(&c.id));
        self.sent.clear();
    }
    pub fn render(&self, generation: u64, tokens: &Tokens) -> Option<El> {
        if self.items.is_empty() {
            return None;
        }
        let mut list = row()
            .key("attachment-chips")
            .test_id("attachment-chips")
            .w_full()
            .h(54.)
            .gap(6.)
            .scroll_x()
            .scroll_x_wheel(true)
            .role("list")
            .label(t("composer.attachmentsLabel"));
        for (item, _) in &self.items {
            list = list.child(attachment_chips::chip(
                item,
                tokens,
                true,
                move |s: &mut AppState, id| {
                    if s.chat.generation == generation {
                        s.chat.composer.uploads.remove(id);
                    }
                },
            ));
        }
        Some(list)
    }
}
#[cfg(not(target_arch = "wasm32"))]
pub(super) fn pick(_: &AppState) {}
#[cfg(target_arch = "wasm32")]
pub(super) use web::pick;
#[cfg(target_arch = "wasm32")]
pub(crate) mod web {
    use super::*;
    use wasm_bindgen::{JsValue, prelude::wasm_bindgen};
    use wasm_bindgen_futures::{JsFuture, spawn_local};
    #[wasm_bindgen(inline_js = r#"
    export { openchatPickFiles, openchatUploadFile } from "../../bridge.js";
    export function openchatChipSize(bytes, locale) {
      const p = bytes >= 1073741824 ? 3 : bytes >= 1048576 ? 2 : bytes >= 1024 ? 1 : 0;
      return new Intl.NumberFormat(locale,{style:'unit',unit:['byte','kilobyte','megabyte','gigabyte'][p],unitDisplay:'narrow',maximumFractionDigits:1}).format(bytes/1024**p);
    }
    "#)]
    extern "C" {
        #[wasm_bindgen(catch,js_name=openchatPickFiles)]
        fn picker() -> Result<js_sys::Promise, JsValue>;
        #[wasm_bindgen(catch,js_name=openchatUploadFile)]
        pub(crate) async fn upload(session: &str, file: JsValue) -> Result<JsValue, JsValue>;
        #[wasm_bindgen(js_name=openchatChipSize)]
        pub(crate) fn size(bytes: f64, locale: &str) -> String;
    }
    pub(crate) fn pick(state: &AppState) {
        let Some(handle) = state.handle.clone() else {
            return;
        };
        let generation = state.chat.generation;
        let epoch = state.chat.stream_epoch.get();
        let current = move |s: &AppState| {
            s.chat.generation == generation
                && s.chat.stream_epoch.get() == epoch
                // M4-3: companion routes match through their resolved session.
                && crate::chat_screen::route_matches_session(s, &s.chat.session_id)
        };
        // Invoke synchronously inside the owner gesture, before any await.
        let Ok(promise) = picker() else {
            return;
        };
        spawn_local(async move {
            let Ok(files) = JsFuture::from(promise).await else {
                return;
            };
            handle.update_if(move |s, _| {
                if !current(s) || s.chat.composer.disabled() {
                    return false;
                }
                for file in js_sys::Array::from(&files).iter() {
                    let Some(handle) = s.handle.clone() else {
                        break;
                    };
                    let Some(name) = js_sys::Reflect::get(&file, &"name".into())
                        .ok()
                        .and_then(|v| v.as_string())
                    else {
                        continue;
                    };
                    let bytes = js_sys::Reflect::get(&file, &"size".into())
                        .ok()
                        .and_then(|v| v.as_f64())
                        .unwrap_or_default();
                    let label = size(bytes, s.locale());
                    // A newly selected attachment changes the prompt. Never
                    // auto-send files absent from the landing submission.
                    s.chat.composer.initial = None;
                    let id = s.chat.composer.uploads.add(name, label);
                    let session = s.chat.session_id.clone();
                    spawn_local(async move {
                        let raw = upload(&session, file)
                            .await
                            .ok()
                            .and_then(|v| v.as_string())
                            .unwrap_or_default();
                        handle.update_if(move |s, _| {
                            s.chat.finish_upload(generation, epoch, id, &raw)
                        });
                    });
                }
                true
            });
        });
    }
}

pub(super) fn reference(prompt: &mut String, session: &str, name: &str, first: bool) {
    if first {
        if !prompt.is_empty() {
            prompt.push_str("\n\n");
        }
        prompt.push_str("Attached files:");
    }
    prompt.push_str(&format!(
        "\n- {name} (/workspace/chats/{session}/files/{name})"
    ));
}

#[cfg(any(test, target_arch = "wasm32"))]
pub(crate) fn stored_name(value: &rune::rune_json::Value) -> Option<&str> {
    model::non_empty(value, "name").filter(|n| !n.contains(['\n', '\r', '/']))
}
