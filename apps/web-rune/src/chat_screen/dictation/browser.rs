use super::*;
use wasm_bindgen::{JsValue, closure::Closure, prelude::wasm_bindgen};

#[wasm_bindgen(inline_js = r#"
export { mount as dictationMount, dispose as dictationDispose, command as dictationCommand } from "../../dictation.js";
"#)]
extern "C" {
    #[wasm_bindgen(js_name=dictationMount)]
    fn mount(visit: u32, owner: &str, callback: JsValue);
    #[wasm_bindgen(js_name=dictationDispose)]
    pub(super) fn dispose(visit: u32);
    #[wasm_bindgen(js_name=dictationCommand)]
    pub(super) fn command(visit: u32, seq: u32, op: &str, seconds: f64, bytes: f64, language: &str);
}

thread_local! { static VISIT: Cell<u32> = const { Cell::new(0) }; }

pub(in crate::chat_screen) fn start(s: &mut AppState, owner: &str) {
    let Some(handle) = s.handle.clone() else {
        return;
    };
    if s.chat.mic().visit.get() != 0 {
        return;
    }
    let visit = VISIT.with(|v| {
        let next = v.get().wrapping_add(1).max(1);
        v.set(next);
        next
    });
    s.chat.composer.dictation = Dictation::default();
    s.chat.mic().visit.set(visit);
    let listener = Closure::<dyn FnMut(String)>::new(move |raw: String| {
        let Ok(event) = rune::rune_json::parse_owned(&raw) else {
            return;
        };
        handle.update_if(move |s, tx| {
            if !route_matches_session(s, &s.chat.session_id) {
                return false;
            }
            let before = s.chat.mic().phase;
            if !s.chat.receive(visit, &event) {
                return false;
            }
            if before != s.chat.mic().phase
                && matches!(tx.focused(), Some("dictation-stop" | "dictation-cancel"))
            {
                tx.focus("dictation", false);
            }
            true
        });
    });
    mount(visit, owner, listener.into_js_value());
}
