//! Full-window Rune app harness and URL synchronization seam.

use rune::{AppSpec, Cx, El, col, text, tok::type_};

use crate::{
    app_router::{Route, route_for_path},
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
        let path = path_from_url(url);
        let route = route_for_path(&path);
        self.path = if matches!(&route, Route::SharedChat(_)) {
            "/shared/:token".to_owned()
        } else {
            path
        };
        self.route = route;
    }
}

fn path_from_url(url: &str) -> String {
    let raw_path = if let Some((scheme, remainder)) = url.split_once("://") {
        if !scheme.eq_ignore_ascii_case("http") && !scheme.eq_ignore_ascii_case("https") {
            return String::new();
        }
        let authority_end = remainder.find(['/', '?', '#']).unwrap_or(remainder.len());
        let suffix = &remainder[authority_end..];
        if suffix.is_empty() || suffix.starts_with(['?', '#']) {
            "/"
        } else {
            suffix
        }
    } else {
        url
    };
    let path_end = raw_path.find(['?', '#']).unwrap_or(raw_path.len());
    raw_path[..path_end].to_owned()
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
                .font(type_::TITLE)
                .color(tokens.text_primary()),
        )
        .child(
            text(state.route.kind_label())
                .key("app-route")
                .font(type_::BODY)
                .color(tokens.text_secondary()),
        )
}

fn initial_state() -> AppState {
    #[cfg(target_arch = "wasm32")]
    if let Some(url) = rune::web::current_url() {
        return AppState::from_url(&url);
    }

    AppState::default()
}

/// AppSpec for the full viewport (not Rune's embedded web-document mode).
pub fn spec() -> rune::AppSpec<AppState> {
    AppSpec::new("OpenChat", (1280.0, 900.0), initial_state, view)
}

fn apply_url_change(state: &mut AppState, url: &str, _tx: &mut rune::Tx) {
    state.apply_url(url);
}

/// Mounts the full-window app. URL history changes update the tested pure seam.
#[cfg(target_arch = "wasm32")]
#[wasm_bindgen::prelude::wasm_bindgen(js_name = "mountOpenchatApp")]
pub fn mount_openchat_app() -> Result<(), wasm_bindgen::JsValue> {
    rune::App::new(spec())
        .on_url_change(apply_url_change)
        .try_run()
        .map_err(|error| wasm_bindgen::JsValue::from_str(&error))
}

#[cfg(test)]
mod tests {
    use rune::{Env, Runtime, rune_json::Value};

    use super::{AppState, spec};
    use crate::app_router::{Route, SettingsSection};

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
        assert!(by_key(&initial, "app-title").is_some());
        assert!(by_key(&initial, "app-route").is_some());

        runtime.state.apply_url("/settings/models");
        runtime.frame(1.0 / 60.0);
        let settings = runtime.accessibility_json();
        let route = by_key(&settings, "app-route").expect("route placeholder");
        assert_eq!(
            route.get("name").and_then(Value::as_str),
            Some("settings/models")
        );
        assert!(matches!(
            &runtime.state.route,
            Route::Settings(SettingsSection::Models)
        ));
    }

    #[test]
    fn shared_chat_token_never_renders_in_accessibility_tree() {
        let mut runtime: Runtime<AppState> =
            rune::App::new(spec()).headless_runtime(SIZE, Env::new(true, 1.0));
        runtime.state.apply_url("/shared/SECRETTOKEN");
        runtime.frame(0.0);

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
            Some("shared-chat")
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
    }
}
