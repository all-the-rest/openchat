#[cfg(target_arch = "wasm32")]
#[wasm_bindgen::prelude::wasm_bindgen(inline_js = r#"
export { call_openchat_export_data } from "../../bridge.js";
"#)]
extern "C" {
    #[wasm_bindgen::prelude::wasm_bindgen(catch)]
    async fn call_openchat_export_data(
        session_id: Option<String>,
        locale: &str,
    ) -> Result<wasm_bindgen::JsValue, wasm_bindgen::JsValue>;
}

/// None requests all sessions. The host owns the transcript and download.
pub async fn export_data(session_id: Option<&str>, locale: &str) -> Result<(), String> {
    #[cfg(target_arch = "wasm32")]
    if let Ok(result) = call_openchat_export_data(session_id.map(str::to_owned), locale).await {
        if result.as_string().as_deref() == Some("done") {
            return Ok(());
        }
    }
    #[cfg(not(target_arch = "wasm32"))]
    let _ = (session_id, locale);
    Err("export failed".to_owned())
}
