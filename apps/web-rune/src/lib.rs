//! OpenChat on Rune (issue #165).
//!
//! This crate migrates `apps/web` to Rune: a thin registration root
//! (`lib.rs`), the island registry for the still-live React shell
//! (`islands`), and the C1 foundation modules for the component-first
//! full-app migration (`app`, `app_router`, `bridge`, `events`,
//! `kit_adapter`, `layout_seat`, `surface_tokens`, `ui_prefs`) alongside
//! the shared `theme` tokens and `i18n` catalog runtime.

#![forbid(unsafe_code)]

pub mod accounts_screen;
pub mod agent_instructions_screen;
pub mod agents_screen;
pub mod app;
mod apps_screen;
mod viewer;
mod document_editor;
mod approvals_screen;
mod companion_screen;
mod tasks_screen;
mod memory_screen;
mod library_screen;
pub mod app_router;
pub mod appearance_screen;
mod auth_boot;
mod share_target;
pub mod auth_gate;
pub mod bridge;
pub mod chat_screen;
mod first_run_screen;
mod history;
mod palette;
mod worktrees_screen;
pub mod components;
pub mod connectors_screen;
pub mod data_screen;
pub mod events;
pub mod i18n;
pub mod islands;
pub mod invite_screen;
pub mod kit_adapter;
pub mod layout_seat;
pub mod login_screen;
pub mod memory_settings_screen;
pub mod models_screen;
pub mod not_found_screen;
pub mod notifications_screen;
pub mod pets_screen;
pub mod rules_screen;
pub mod search_screen;
pub mod settings_index_screen;
pub mod settings_screen;
mod shared_screen;
pub mod settings_sections;
pub mod surface;
pub mod surface_tokens;
pub mod theme;
pub mod ui_prefs;

#[cfg(not(target_arch = "wasm32"))]
pub use surface::run_app;

/// Sets the island locale from the app locale before an island mounts.
/// The React host calls it on every mount with the app's locale.
#[cfg(target_arch = "wasm32")]
#[wasm_bindgen::prelude::wasm_bindgen]
pub fn set_locale(locale: &str) -> Result<(), wasm_bindgen::JsValue> {
    i18n::set_locale(locale)
        .map(|_| ())
        .map_err(|error| wasm_bindgen::JsValue::from_str(&error))
}

/// Registers the islands when the WebAssembly module loads.
#[cfg(target_arch = "wasm32")]
#[wasm_bindgen::prelude::wasm_bindgen(start)]
pub fn start() -> Result<(), wasm_bindgen::JsValue> {
    islands::register_all().map_err(|error| wasm_bindgen::JsValue::from_str(&error))
}
