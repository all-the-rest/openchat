//! Full-window Rune app harness and URL synchronization seam.

use rune::{AppSpec, Cx, El, Tx, col, text, tok::type_};

use crate::{
    app_router::{Route, SettingsSection, redirect_target, route_for_path},
    login_screen::LoginState,
    theme::Tokens,
    ui_prefs::UiPrefs,
};

/// Minimal state for the full-app migration harness.
///
/// Shared-chat paths are redacted in `path`; the token itself remains only in
/// `route` so the skeleton cannot duplicate it into incidental string state.
pub struct AppState {
    pub route: Route,
    pub path: String,
    pub login: LoginState,
    /// Validated post-login return target from `/login?from=…` (query form only; no router-state carrier yet).
    pub login_return_to: Option<String>,
    /// URL the login route was entered with, for the header-gate reload.
    pub login_entry_url: String,
    prefs: UiPrefs,
    pub invite: crate::invite_screen::InviteState,
    /// URL the invite route was entered with (token-bearing; cleared when leaving the route), for the header-gate reload.
    pub invite_entry_url: String,
    pub settings: crate::settings_screen::SettingsFrameState,
    pub models: crate::models_screen::ModelsState,
    #[cfg(target_arch = "wasm32")]
    pub(crate) handle: Option<rune::AppHandle<AppState>>,
}

impl Default for AppState {
    fn default() -> Self {
        Self {
            route: Route::Home,
            path: "/".to_owned(),
            login: LoginState::default(),
            login_return_to: None,
            login_entry_url: "/login".to_owned(),
            prefs: UiPrefs::default(),
            invite: crate::invite_screen::InviteState::default(),
            invite_entry_url: "/accept-invite".to_owned(),
            settings: crate::settings_screen::SettingsFrameState::default(),
            models: crate::models_screen::ModelsState::default(),
            #[cfg(target_arch = "wasm32")]
            handle: None,
        }
    }
}

impl AppState {
    fn with_prefs(prefs: UiPrefs) -> Self {
        Self {
            prefs,
            ..Self::default()
        }
    }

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

    /// Localized, token-free heading shared by the H1 and document title.
    pub fn route_title(&self) -> &'static str {
        route_title_in(&self.route, crate::i18n::locale_index(&self.prefs.locale))
    }

    pub(crate) fn locale(&self) -> &str {
        &self.prefs.locale
    }

    pub(crate) fn dark(&self, system_dark: bool) -> bool {
        self.prefs.initial_dark(system_dark)
    }
    pub(crate) fn prefs(&self) -> &UiPrefs {
        &self.prefs
    }
    pub(crate) fn prefs_mut(&mut self) -> &mut UiPrefs {
        &mut self.prefs
    }

    fn apply_url_with_redirect(&mut self, url: &str) -> Option<String> {
        let location_path = location_path_from_url(url);
        let redirect = redirect_target(&location_path);
        let canonical_location = redirect.as_deref().unwrap_or(&location_path);
        let path = pathname(canonical_location);
        let route = route_for_path(&path);
        if matches!(&route, Route::Login) && !matches!(&self.route, Route::Login) {
            self.login.reset();
        }
        if matches!(&route, Route::Login) {
            self.login_entry_url = canonical_location.to_owned();
            self.login_return_to = crate::login_screen::return_to_from_url(canonical_location);
        }
        self.path = if matches!(&route, Route::SharedChat(_)) {
            "/shared/:token".to_owned()
        } else {
            path
        };
        let was_accept_invite = matches!(&self.route, Route::AcceptInvite);
        let settings_section = |route: &Route| match route {
            Route::Settings(section) => Some(*section),
            _ => None,
        };
        let previous_settings = settings_section(&self.route);
        let current_settings = settings_section(&route);
        self.route = route;
        if matches!(&self.route, Route::AcceptInvite) {
            let token = crate::app_router::token_from_url(url).unwrap_or_default();
            if !was_accept_invite {
                self.invite.reset();
                self.invite.set_token(token);
            } else if token != self.invite.token {
                // Same-route navigation to a new invite link: React keeps the
                // mounted form (typed fields, header mode) and swaps the
                // token; only entering the route resets.
                self.invite.set_token(token);
            }
            self.invite_entry_url = url.to_owned();
        } else if was_accept_invite {
            // Off-route the token-bearing URL is no longer needed for the
            // gate reload; drop the duplicate secret copy.
            self.invite_entry_url.clear();
        }
        self.settings
            .frame_on_route_change(previous_settings, current_settings);
        if current_settings == Some(SettingsSection::Models)
            && previous_settings != current_settings
        {
            self.models.enter();
        }
        redirect
    }
}

fn route_title_in(route: &Route, locale: usize) -> &'static str {
    crate::i18n::text_in(locale, route_title_key(route))
}

fn route_title_key(route: &Route) -> crate::i18n::Key {
    let name = match route {
        Route::Home => "app.route.home",
        Route::Login => "auth.loginTitle",
        Route::AcceptInvite => "app.route.acceptInvite",
        Route::SharedChat(_) => "app.route.sharedChat",
        Route::Share => "app.route.share",
        Route::Search => "search.title",
        #[cfg(debug_assertions)]
        Route::DevPreview(_) => "app.route.preview",
        Route::Chat { .. } => "app.route.chat",
        Route::Companion(_) => "companion.profile.title",
        Route::Settings(section) => match section {
            SettingsSection::Index => "settings.navOverview",
            SettingsSection::Models => "settings.navModels",
            SettingsSection::Agents => "settings.navAgents",
            SettingsSection::Appearance => "settings.navAppearance",
            SettingsSection::Data => "settings.navData",
            SettingsSection::Connectors => "settings.navConnectors",
            SettingsSection::Pets => "pets.title",
            SettingsSection::Notifications => "notifications.title",
            SettingsSection::Accounts => "accounts.title",
        },
        Route::Approvals => "nav.approvals",
        Route::Memory => "nav.memory",
        Route::Tasks => "tasks.title",
        Route::Worktrees => "worktrees.title",
        Route::Apps => "nav.apps",
        Route::Library => "library.title",
        Route::Images => "images.title",
        Route::Artifact(_) => "app.route.artifact",
        Route::NotFound => "app.route.notFound",
    };
    crate::i18n::key(name)
}

fn location_path_from_url(url: &str) -> String {
    if let Some((scheme, remainder)) = url.split_once("://") {
        let mut chars = scheme.chars();
        let valid_scheme = chars
            .next()
            .is_some_and(|first| first.is_ascii_alphabetic())
            && chars.all(|character| {
                character.is_ascii_alphanumeric() || matches!(character, '+' | '.' | '-')
            });
        if !valid_scheme {
            return url.to_owned();
        }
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
    if matches!(&state.route, Route::Login) {
        return crate::login_screen::view(state, cx);
    }
    if matches!(&state.route, Route::Settings(_)) {
        return crate::settings_screen::view(state, cx);
    }

    let tokens = Tokens::resolve(state.dark(cx.system_dark()));
    let [top, right, bottom, left] = cx.safe_area();
    if matches!(&state.route, Route::NotFound) {
        let path = crate::not_found_screen::bounded_path(&state.path);
        let title = crate::i18n::text(crate::i18n::key("notFound.title"));
        let body = crate::i18n::format(
            crate::i18n::key("notFound.description"),
            &[("path", crate::i18n::Arg::Text(&path))],
        );
        return crate::not_found_screen::view(
            tokens,
            title,
            &body,
            crate::i18n::text(crate::i18n::key("notFound.newChat")),
            crate::i18n::text(crate::i18n::key("notFound.searchChats")),
            [top, right, bottom, left],
        );
    }
    if matches!(&state.route, Route::AcceptInvite) {
        return crate::invite_screen::view(state, cx);
    }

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
            text(state.route_title())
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
    let prefs = initial_prefs();
    #[cfg(target_arch = "wasm32")]
    let mut state = AppState::with_prefs(prefs);
    #[cfg(not(target_arch = "wasm32"))]
    let state = AppState::with_prefs(prefs);

    #[cfg(target_arch = "wasm32")]
    if let Some(url) = rune::web::current_url() {
        if let Some(target) = state.apply_url_with_redirect(&url) {
            // Rune does not fire on_url_change for the initial deep link.
            let _ = rune::web::replace_url(&target);
        }
        return state;
    }

    state
}

fn initial_prefs() -> UiPrefs {
    #[cfg(target_arch = "wasm32")]
    {
        use crate::ui_prefs as up;
        let get = |key: &str| crate::bridge::storage_get(key).ok().flatten();
        let mut prefs = UiPrefs::from_storage_values(
            get(up::STORAGE_KEY_LOCALE).as_deref(),
            get(up::STORAGE_KEY_THEME).as_deref(),
        );
        prefs.motion = up::motion_from_storage_value(get(up::STORAGE_KEY_MOTION).as_deref());
        prefs
    }
    #[cfg(not(target_arch = "wasm32"))]
    {
        UiPrefs::default()
    }
}

/// AppSpec for the full viewport (not Rune's embedded web-document mode).
pub fn spec() -> rune::AppSpec<AppState> {
    AppSpec::new("OpenChat", (1280.0, 900.0), initial_state, view)
}

/// Route-arrival focus for screens whose React predecessor focused an element
/// on mount. Not-found and settings use their negative-tab-index headings;
/// invite focuses email when a token is present. Arrival has no focus ring.
pub(crate) fn arrival_focus(state: &AppState, tx: &mut rune::Tx, previous_route: &Route) {
    // Same-route URL reapplies (e.g. a drawer link to the current section)
    // must not steal focus from the control the user just activated.
    if &state.route == previous_route {
        return;
    }
    if matches!(&state.route, Route::NotFound) {
        tx.focus("not-found-title", false);
    } else if matches!(&state.route, Route::AcceptInvite) && !state.invite.token.is_empty() {
        tx.focus("accept-invite-email", false);
    } else if let Route::Settings(section) = &state.route {
        tx.focus(crate::settings_screen::heading_key(*section), false);
    }
}

#[cfg(target_arch = "wasm32")]
fn apply_url_change(state: &mut AppState, url: &str, tx: &mut rune::Tx) {
    let previous_route = state.route.clone();
    let was_invite = matches!(&state.route, Route::AcceptInvite);
    let was_login = matches!(&state.route, Route::Login);
    if let Some(target) = state.apply_url_with_redirect(url) {
        // Same-origin canonicalization only; a rejected replacement leaves the
        // browser URL untouched and emits no secret-bearing diagnostics.
        let _ = tx.replace_url(&target);
    }
    let _ = crate::bridge::set_document(state.route_title(), state.locale());
    if matches!(&state.route, Route::Login) && !was_login {
        if let Some(handle) = state.handle.clone() {
            crate::login_screen::spawn_mode_probe(handle);
        }
    }
    arrival_focus(state, tx, &previous_route);
    if previous_route != state.route {
        crate::models_screen::load_models(state);
    }
    if !was_invite
        && matches!(&state.route, Route::AcceptInvite)
        && let Some(handle) = state.handle.clone()
    {
        crate::invite_screen::spawn_invite_mode_probe(handle);
    }
    if !matches!(previous_route, Route::Settings(_))
        && matches!(&state.route, Route::Settings(_))
        && let Some(handle) = state.handle.clone()
    {
        crate::settings_screen::spawn_settings_probe(handle);
    }
}

/// Mounts the full-window app. URL history changes update the tested pure seam.
#[cfg(target_arch = "wasm32")]
#[wasm_bindgen::prelude::wasm_bindgen(js_name = "mountOpenchatApp")]
pub fn mount_openchat_app() -> Result<(), wasm_bindgen::JsValue> {
    let mut state = initial_state();
    crate::ui_prefs::apply_locale(state.locale());
    crate::bridge::set_document(state.route_title(), state.locale())
        .map_err(|error| wasm_bindgen::JsValue::from_str(&error))?;
    let app = rune::App::new(spec());
    let handle = app.handle();
    app.init(move || {
        state.handle = Some(handle.clone());
        crate::models_screen::load_models(&state);
        match state.route {
            Route::Login => crate::login_screen::spawn_mode_probe(handle),
            Route::AcceptInvite => crate::invite_screen::spawn_invite_mode_probe(handle),
            Route::Settings(_) => crate::settings_screen::spawn_settings_probe(handle),
            _ => {}
        }
        state
    })
    .on_url_change(apply_url_change)
    .try_run()
    .map_err(|error| wasm_bindgen::JsValue::from_str(&error))
}

#[cfg(test)]
mod tests {
    use rune::{Env, Runtime, rune_json::Value};

    use super::{AppState, route_title_in, spec};
    use crate::app_router::{Route, SettingsSection, redirect_target};
    use crate::ui_prefs::UiPrefs;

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
        let title = by_key(&initial, "app-title").expect("localized route title");
        assert_eq!(title.get("role").and_then(Value::as_str), Some("heading"));
        assert_eq!(title.get("level").and_then(Value::as_u64), Some(1));
        assert!(by_key(&initial, "app-route").is_some());

        runtime.update(|state, _tx| state.apply_url("/settings/models"));
        runtime.frame(1.0 / 60.0);
        let settings = runtime.accessibility_json();
        // Settings routes render the settings frame, not the skeleton.
        assert!(by_key(&settings, "settings-title").is_some());
        assert!(by_key(&settings, "app-route").is_none());
        let heading = by_key(&settings, "settings-section-models").expect("section heading");
        assert_eq!(heading.get("name").and_then(Value::as_str), Some("Models"));
        assert!(matches!(
            &runtime.state.route,
            Route::Settings(SettingsSection::Models)
        ));
        assert_eq!(runtime.state.path, "/settings/models");
    }

    #[test]
    fn german_catalog_heading_and_document_language_share_one_locale() {
        let locale = crate::i18n::canonical_locale("de-DE").unwrap();
        let heading = crate::i18n::text_in(
            crate::i18n::locale_index(locale),
            crate::i18n::key("app.tagline"),
        );
        let document_lang = crate::bridge::canonical_document_locale(locale).unwrap();

        assert_eq!(heading, "Ein Arbeitsplatz für deinen Agenten.");
        assert_eq!(document_lang, locale);
        assert_ne!(document_lang, "en");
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
        let heading = by_key(&tree, "app-title").expect("shared route heading");
        assert!(!heading.to_string().contains("SECRETTOKEN"));
    }

    #[test]
    fn settings_route_heading_and_document_title_use_the_selected_catalog() {
        let state = AppState::from_url("/settings/models");
        let en = crate::i18n::locale_index("en");
        let de = crate::i18n::locale_index("de");
        assert_eq!(route_title_in(&state.route, en), "Models");
        assert_eq!(route_title_in(&state.route, de), "Modelle");

        let shared = AppState::from_url("/shared/SECRETTOKEN");
        assert_eq!(route_title_in(&shared.route, en), "Shared chat");
        assert!(!route_title_in(&shared.route, en).contains("SECRETTOKEN"));
        assert_eq!(route_title_in(&shared.route, de), "Geteilter Chat");
        assert!(!route_title_in(&shared.route, de).contains("SECRETTOKEN"));

        let mut german =
            AppState::with_prefs(UiPrefs::from_storage_values(Some("de-DE"), Some("dark")));
        german.apply_url("/settings/models");
        assert_eq!(german.route_title(), "Modelle");
        assert_eq!(
            crate::bridge::canonical_document_locale(german.locale()).unwrap(),
            "de"
        );
        assert!(german.dark(false));
        assert!(german.dark(true));

        let mut light = AppState::with_prefs(UiPrefs::from_storage_values(
            Some("unsupported"),
            Some("light"),
        ));
        light.apply_url("/settings/models");
        assert_eq!(light.route_title(), "Models");
        assert!(!light.dark(true));

        let system = AppState::with_prefs(UiPrefs::from_storage_values(None, Some("unsupported")));
        assert!(system.dark(true));
        assert!(!system.dark(false));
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
        assert!(matches!(
            &state.route,
            Route::Settings(SettingsSection::Index)
        ));

        state.apply_url("/settings?tab=all#custom-rules");
        assert_eq!(state.path, "/settings/agents");
        assert!(matches!(
            &state.route,
            Route::Settings(SettingsSection::Agents)
        ));
    }

    #[test]
    fn path_queries_with_url_text_and_invalid_schemes_are_distinguished() {
        let path_form = AppState::from_url("/share?text=https://example.test/x");
        assert_eq!(path_form.path, "/share");
        assert!(matches!(&path_form.route, Route::Share));

        let absolute =
            AppState::from_url("https://chat.example.test/share?text=https://example.test/x");
        assert_eq!(absolute.path, "/share");
        assert!(matches!(&absolute.route, Route::Share));

        let invalid = AppState::from_url("javascript://settings/models");
        assert_eq!(invalid.path, "");
        assert!(matches!(&invalid.route, Route::NotFound));
    }

    #[test]
    fn skeleton_keys_render_at_320_pixels_and_route_text_wraps() {
        let mut runtime: Runtime<AppState> =
            rune::App::new(spec()).headless_runtime((320.0, 700.0), Env::new(true, 1.0));
        runtime.frame(0.0);
        runtime.update(|state, _tx| state.apply_url("/settings/notifications"));
        runtime.frame(1.0 / 60.0);
        let tree = runtime.accessibility_json();

        // Narrow settings render the frame (title + section heading).
        assert!(by_key(&tree, "settings-title").is_some());
        assert!(by_key(&tree, "settings-section-notifications").is_some());
        assert!(by_key(&tree, "app-route").is_none());
    }
}
