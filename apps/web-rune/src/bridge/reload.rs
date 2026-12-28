//! Page reload for the Data deletion success path. The bridge host may own
//! the reload; otherwise the browser location reloads.
#[cfg(target_arch = "wasm32")]
#[wasm_bindgen::prelude::wasm_bindgen(inline_js = r#"
export function call_openchat_reload() {
  const host = globalThis[Symbol.for("openchat.rune.bridge.host")];
  if (typeof host?.reload === "function") {
    host.reload();
    return true;
  }
  if (typeof globalThis.location?.reload !== "function") return false;
  globalThis.location.reload();
  return true;
}
"#)]
extern "C" {
    #[wasm_bindgen::prelude::wasm_bindgen(catch)]
    fn call_openchat_reload() -> Result<wasm_bindgen::JsValue, wasm_bindgen::JsValue>;
}

#[cfg(target_arch = "wasm32")]
fn platform_reload() -> Result<(), String> {
    match call_openchat_reload() {
        Ok(result) if result.as_bool() == Some(true) => Ok(()),
        _ => Err("bridge call failed".to_owned()),
    }
}

#[cfg(not(target_arch = "wasm32"))]
fn platform_reload() -> Result<(), String> {
    Ok(())
}

/// Reloads the current page. Native builds are a no-op.
pub fn reload() -> Result<(), String> {
    platform_reload()
}
