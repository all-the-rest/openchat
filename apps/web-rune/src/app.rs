//! Full-window Rune app harness and URL synchronization seam.

use rune::{AppSpec, Cx, El, col, text, tok::type_};

use crate::{
    app_router::{Route, redirect_target, route_for_path},
    theme::Tokens,
};

/// Minimal state for the full-app migration harness.
///
/// Shared-chat paths are redacted in `path`; the token itself remains only in
/// `route` so the skeleton cannot duplicate it into incidental string state.
pub struct AppState {
    pub route: Route,
    pub path: String,
}

impl Default for AppState {
    fn default() -> Self {
        Self {
            route: Route::Home,
            path: "/".to_owned(),
        }
    }
}

impl AppState {
    /// Parses a path or absolute browser URL into the current route.
    pub fn from_url(url: &str) -> Self {
        let mut state = Self::default();
        state.apply_url(url);
        state
    }

    /// Extracts the URL pathname, then updates route state without runtime APIs.
    ///
    /// The shared-chat path is reduced to `/shared/:token` after parsing: the
    /// opaque token remains in `Route::SharedChat` and is not copied into path
    /// labels, accessibility text, events, or logs.
    pub fn apply_url(&mut self, url: &str) {
        let _ = self.apply_url_with_redirect(url);
    }

    fn apply_url_with_redirect(&mut self, url: &str) -> Option<String> {
        let location_path = location_path_from_url(url);
        let path = pathname(&location_path);
        let route = route_for_path(&path);
        let redirect = redirect_target(&location_path);
        self.path = if matches!(&route, Route::SharedChat(_)) {
            "/shared/:token".to_owned()
        } else if let Some(target) = &redirect {
            pathname(target)
        } else {
            path
        };
        self.route = route;
        redirect
    }
}

fn location_path_from_url(url: &str) -> String {
    if let Some((scheme, remainder)) = url.split_once("://") {
        if !scheme.eq_ignore_ascii_case("http") && !scheme.eq_ignore_ascii_case("https") {
            return String::new();
        }
        let authority_end = remainder.find(['/', '?', '#']).unwrap_or(remainder.len());
        let suffix = &remainder[authority_end..];
        if suffix.is_empty() || suffix.starts_with(['?', '#']) {
            format!("/{suffix}")
        } else {
            suffix.to_owned()
        }
    } else {
        url.to_owned()
    }
}

fn pathname(location_path: &str) -> String {
    let path_end = location_path
        .find(['?', '#'])
        .unwrap_or(location_path.len());
    location_path[..path_end].to_owned()
}

/// Full-window skeleton. Real route screens replace these keyed placeholders.
pub fn view(state: &AppState, cx: &mut Cx<AppState>) -> El {
    let tokens = Tokens::resolve(cx.system_dark());
    let [top, right, bottom, left] = cx.safe_area();

    col()
        .key("app-root")
        .w_full()
        .h_full()
        .gap(12.0)
        .pt(16.0 + top)
        .pr(16.0 + right)
        .pb(16.0 + bottom)
        .pl(16.0 + left)
        .fill(tokens.bg_app())
        .child(
            text(crate::t!("app.tagline"))
                .key("app-title")
                .role("heading")
                .level(1)
                .wrap_anywhere()
                .font(type_::TITLE)
                .color(tokens.text_primary()),
        )
        .child(
            text(state.path.as_str())
                .key("app-route")
                .wrap_anywhere()
                .font(type_::BODY)
                .color(tokens.text_secondary()),
        )
}

fn initial_state() -> AppState {
    #[cfg(target_arch = "wasm32")]
    if let Some(url) = rune::web::current_url() {
        let mut state = AppState::default();
        if let Some(target) = state.apply_url_with_redirect(&url) {
            // Rune does not fire on_url_change for the initial deep link.
            let _ = rune::web::replace_url(&target);
        }
        return state;
    }

    AppState::default()
}

/// AppSpec for the full viewport (not Rune's embedded web-document mode).
pub fn spec() -> rune::AppSpec<AppState> {
    AppSpec::new("OpenChat", (1280.0, 900.0), initial_state, view)
}

#[cfg(target_arch = "wasm32")]
fn apply_url_change(state: &mut AppState, url: &str, tx: &mut rune::Tx) {
    // The pure decision and canonical state update are exercised through
    // AppState::apply_url; this small runtime hook only performs the Tx effect.
    if let Some(target) = state.apply_url_with_redirect(url) {
        // Same-origin canonicalization only; a rejected replacement leaves the
        // browser URL untouched and emits no secret-bearing diagnostics.
        let _ = tx.replace_url(&target);
    }
}

/// Mounts the full-window app. URL history changes update the tested pure seam.
#[cfg(target_arch = "wasm32")]
#[wasm_bindgen::prelude::wasm_bindgen(js_name = "mountOpenchatApp")]
pub fn mount_openchat_app() -> Result<(), wasm_bindgen::JsValue> {
    let locale = crate::i18n::active_locale();
    crate::bridge::set_document("OpenChat", locale)
        .map_err(|error| wasm_bindgen::JsValue::from_str(&error))?;
    rune::App::new(spec())
        .on_url_change(apply_url_change)
        .try_run()
        .map_err(|error| wasm_bindgen::JsValue::from_str(&error))
}

#[cfg(test)]
mod tests {
    use rune::{Env, Runtime, rune_json::Value};

    use super::{AppState, spec};
    use crate::app_router::{Route, SettingsSection, redirect_target};

    const SIZE: (f32, f32) = (390.0, 760.0);

    fn by_key<'a>(node: &'a Value, key: &str) -> Option<&'a Value> {
        if node.get("key").and_then(Value::as_str) == Some(key) {
            return Some(node);
        }
        node.get("children")?
            .as_array()?
            .iter()
            .find_map(|child| by_key(child, key))
    }

    #[test]
    fn skeleton_renders_keyed_title_and_route_then_updates_from_url() {
        let mut runtime: Runtime<AppState> =
            rune::App::new(spec()).headless_runtime(SIZE, Env::new(true, 1.0));
        runtime.frame(0.0);

        let initial = runtime.accessibility_json();
        let title = by_key(&initial, "app-title").expect("localized title");
        assert_eq!(title.get("role").and_then(Value::as_str), Some("heading"));
        assert_eq!(title.get("level").and_then(Value::as_u64), Some(1));
        assert!(by_key(&initial, "app-route").is_some());

        runtime.update(|state, _tx| state.apply_url("/settings/models"));
        runtime.frame(1.0 / 60.0);
        let settings = runtime.accessibility_json();
        let route = by_key(&settings, "app-route").expect("route placeholder");
        assert_eq!(
            route.get("name").and_then(Value::as_str),
            Some("/settings/models")
        );
        assert!(matches!(
            &runtime.state.route,
            Route::Settings(SettingsSection::Models)
        ));
        assert_eq!(runtime.state.path, "/settings/models");
    }

    #[test]
    fn german_catalog_heading_and_mount_document_language_share_one_locale() {
        struct RestoreEnglish;
        impl Drop for RestoreEnglish {
            fn drop(&mut self) {
                let _ = crate::i18n::set_locale("en");
            }
        }

        let _restore_english = RestoreEnglish;
        crate::i18n::set_locale("en").unwrap();
        let locale = crate::i18n::set_locale("de-DE").unwrap();
        let heading = crate::i18n::text(crate::i18n::key("app.tagline"));
        let document_lang =
            crate::bridge::canonical_document_locale(crate::i18n::active_locale()).unwrap();

        assert_eq!(locale, "de");
        assert_eq!(heading, "Ein Arbeitsplatz für deinen Agenten.");
        assert_eq!(document_lang, locale);
        assert_ne!(document_lang, "en");
        drop(_restore_english);
        assert_eq!(crate::i18n::active_locale(), "en");
    }

    #[test]
    fn shared_chat_token_never_renders_in_accessibility_tree() {
        let mut runtime: Runtime<AppState> =
            rune::App::new(spec()).headless_runtime(SIZE, Env::new(true, 1.0));
        runtime.frame(0.0);
        runtime.update(|state, _tx| state.apply_url("/shared/SECRETTOKEN"));
        runtime.frame(1.0 / 60.0);

        let tree = runtime.accessibility_json();
        assert!(
            !tree.to_string().contains("SECRETTOKEN"),
            "shared-chat token must not render in the accessibility tree"
        );
        assert!(matches!(&runtime.state.route, Route::SharedChat(_)));
        assert_eq!(runtime.state.path, "/shared/:token");
        let route = by_key(&tree, "app-route").expect("route placeholder");
        assert_eq!(
            route.get("name").and_then(Value::as_str),
            Some("/shared/:token")
        );
    }

    #[test]
    fn absolute_url_initialization_extracts_only_the_path() {
        let state = AppState::from_url("https://chat.example.test/settings/data?from=login#top");
        assert_eq!(state.path, "/settings/data");
        assert!(matches!(
            &state.route,
            Route::Settings(SettingsSection::Data)
        ));

        let query_url = AppState::from_url("https://example.test/settings/models?x=1");
        assert_eq!(query_url.path, "/settings/models");
        assert!(matches!(
            &query_url.route,
            Route::Settings(SettingsSection::Models)
        ));
    }

    #[test]
    fn apply_url_updates_canonical_state_for_redirects() {
        let mut state = AppState::default();
        let target = redirect_target("/artifacts?kind=html");
        assert_eq!(target, Some("/library?kind=html".to_owned()));
        state.apply_url("https://chat.example.test/artifacts?kind=html");
        assert_eq!(state.path, "/library");
        assert!(matches!(&state.route, Route::Library));

        let settings_target = redirect_target("/settings/not-a-section");
        assert_eq!(settings_target, Some("/settings".to_owned()));
        state.apply_url("/settings/not-a-section");
        assert_eq!(state.path, "/settings");
    }

    #[test]
    fn skeleton_keys_render_at_320_pixels_and_route_text_wraps() {
        let mut runtime: Runtime<AppState> =
            rune::App::new(spec()).headless_runtime((320.0, 700.0), Env::new(true, 1.0));
        runtime.frame(0.0);
        runtime.update(|state, _tx| state.apply_url("/settings/notifications"));
        runtime.frame(1.0 / 60.0);
        let tree = runtime.accessibility_json();

        assert!(by_key(&tree, "app-title").is_some());
        let route = by_key(&tree, "app-route").expect("route placeholder");
        assert_eq!(
            route.get("name").and_then(Value::as_str),
            Some("/settings/notifications")
        );
    }
}
