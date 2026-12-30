//! Full-window Rune app harness and URL synchronization seam.
use rune::{AppSpec, Cx, El, Tx, col, text, tok::type_};
use crate::{
    app_router::{Route, SettingsSection, redirect_target, route_for_path},
    login_screen::LoginState,
    theme::Tokens,
    ui_prefs::UiPrefs,
};
/// Rune's targeted host updates do not dirty cached views at the pinned
/// revision. Treat a true return as a view change, just as `update_if`
/// specifies; stale tickets and no-op callbacks must not invalidate anything.
#[cfg(target_arch = "wasm32")]
#[derive(Clone)]
pub(crate) struct ViewHandle(rune::AppHandle<AppState>);

#[cfg(target_arch = "wasm32")]
impl ViewHandle {
    pub(crate) fn update_if(&self, apply: impl FnOnce(&mut AppState, &mut Tx) -> bool + Send + 'static) {
        self.0.update_if(move |state, tx| {
            let changed = apply(state, tx);
            if changed {
                tx.invalidate_memos_by_prefix("");
            }
            changed
        });
    }
}

/// Shared-chat tokens stay in `route`; `path` is redacted.
pub struct AppState {
    pub(crate) auth: crate::auth_boot::Boot,
    pub route: Route,
    pub path: String,
    pub login: LoginState,
    pub login_return_to: Option<String>,
    pub login_entry_url: String,
    prefs: UiPrefs,
    pub invite: crate::invite_screen::InviteState,
    pub invite_entry_url: String,
    hash_kind: HashKind,
    rules_pending: bool,
    pub settings: crate::settings_screen::SettingsFrameState,
    pub models: crate::models_screen::ModelsState,
    pub notifications: crate::notifications_screen::NotificationsState,
    pub settings_index: crate::settings_index_screen::IndexState,
    pub(crate) memory: crate::memory_screen::State,
    pub(crate) apps: crate::apps_screen::State,
    pub(crate) library: crate::library_screen::State,
    pub(crate) viewer: crate::viewer::State,
    pub(crate) editor: crate::document_editor::State,
    pub(crate) approvals: crate::approvals_screen::Store,
    pub(crate) tasks: crate::tasks_screen::Store,
    pub(crate) history: crate::history::History,
    pub(crate) palette: crate::palette::State,
    pub(crate) worktrees: crate::worktrees_screen::State,
    pub(crate) search: crate::search_screen::State,
    pub(crate) companion: crate::companion_screen::State,
    pub(crate) first_run: crate::first_run_screen::State,
    pub(crate) shared: crate::shared_screen::State,
    pub(crate) share: crate::share_target::State,
    pub chat: crate::chat_screen::ChatState,
    /// Last stream-active value pushed to the non-React PWA guard.
    stream_signal: std::cell::Cell<bool>,
    #[cfg(target_arch = "wasm32")]
    pub(crate) handle: Option<ViewHandle>,
}
impl Default for AppState {
    fn default() -> Self {
        Self {
            auth: Default::default(),
            route: Route::Home,
            path: "/".to_owned(),
            login: LoginState::default(),
            login_return_to: None,
            login_entry_url: "/login".to_owned(),
            prefs: UiPrefs::default(),
            invite: crate::invite_screen::InviteState::default(),
            invite_entry_url: "/accept-invite".to_owned(),
            hash_kind: HashKind::Empty,
            rules_pending: false,
            settings: crate::settings_screen::SettingsFrameState::default(),
            models: crate::models_screen::ModelsState::default(),
            notifications: Default::default(),
            settings_index: Default::default(),
            memory: Default::default(),
            apps: Default::default(),
            library: Default::default(),
            viewer: Default::default(),
            editor: Default::default(),
            approvals: Default::default(),
            tasks: Default::default(),
            history: crate::history::History::home(),
            palette: Default::default(),
            worktrees: Default::default(),
            search: Default::default(),
            companion: Default::default(),
            first_run: Default::default(),
            shared: Default::default(),
            share: Default::default(),
            chat: Default::default(),
            stream_signal: std::cell::Cell::new(false),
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
    pub fn from_url(url: &str) -> Self {
        let mut state = Self::default();
        state.apply_url(url);
        state
    }
    pub fn apply_url(&mut self, url: &str) {
        let _ = self.apply_url_with_redirect(url);
    }
    pub fn route_title(&self) -> &'static str {
        route_title_in(&self.route, crate::i18n::locale_index(&self.prefs.locale))
    }
    pub(crate) fn entry_title(&self) -> String {
        // A changed destination has already cleared the previous payload.
        if matches!(self.route, Route::SharedChat(_))
            && let Some(title) = self.shared.document_title(crate::i18n::locale_index(self.locale()))
        {
            return title;
        }
        self.route_title().to_owned()
    }
    pub(crate) fn locale(&self) -> &str {
        &self.prefs.locale
    }

    pub(crate) fn dark(&self, system_dark: bool) -> bool {
        self.prefs.initial_dark(system_dark)
    }
    /// Returns true only on a false↔true transition, so the bridge fires once
    /// per change and never once per frame.
    pub(crate) fn stream_signal_changed(cache: &std::cell::Cell<bool>, active: bool) -> bool {
        cache.replace(active) != active
    }
    pub(crate) fn sync_stream_signal(&self) {
        let active = self.chat.is_running();
        if Self::stream_signal_changed(&self.stream_signal, active) {
            crate::bridge::set_stream_active(active);
        }
    }
    pub(crate) fn prefs(&self) -> &UiPrefs {
        &self.prefs
    }
    pub(crate) fn prefs_mut(&mut self) -> &mut UiPrefs {
        &mut self.prefs
    }

    pub(crate) fn apply_url_with_redirect(&mut self, url: &str) -> Option<String> {
        let location_path = location_path_from_url(url);
        // Park the share seed before scrubbing the URL. Only a verified
        // /me owner may materialize it in the landing editor and storage.
        let share = crate::share_target::parse(&location_path);
        let mut share_seed = None;
        let mut redirect = redirect_target(&location_path);
        if let Some(input) = share {
            if let Some(token) = &input.token {
                if let Some(path) = self.share.redispatch(token) { return Some(path.into()); }
            } else {
                redirect = Some("/".into());
            }
            share_seed = self.share.destination(input);
        } else if pathname(&location_path) != "/" || self.share.claiming() {
            self.share = Default::default();
        }
        let canonical_location = redirect.as_deref().unwrap_or(&location_path);
        let fragment = canonical_location.split_once('#').map_or("", |(_, hash)| hash);
        let path = pathname(canonical_location);
        let route = route_for_path(&path);
        if matches!(&route, Route::Login) && !matches!(&self.route, Route::Login) {
            self.login.reset();
        }
        if matches!(&route, Route::Login) {
            self.login_entry_url = canonical_location.to_owned();
        }
        if matches!(route, Route::Login | Route::AcceptInvite)
            && let Some(target) = crate::login_screen::return_to_from_url(canonical_location)
        {
            self.login_return_to = Some(target);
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
        let hash_kind = match fragment { "" => HashKind::Empty, "custom-rules" => HashKind::Custom, _ => HashKind::Other };
        let rules = hash_kind == HashKind::Custom && current_settings == Some(SettingsSection::Agents);
        if rules && (previous_settings != Some(SettingsSection::Agents) || self.hash_kind != HashKind::Custom) {
            self.rules_pending = true;
        } else if !rules {
            self.rules_pending = false;
        }
        self.hash_kind = hash_kind;
        if let Route::Chat { session_id, message_id } = &route {
            self.chat.enter(session_id, message_id.as_deref());
        }
        let retarget = matches!((&self.route, &route),
            (Route::Chat {session_id:a,..},Route::Chat {session_id:b,..}) if a==b);
        let changed = self.route != route;
        if changed {
            self.chat.leave_dictation();
        }
        self.route = route;
        if self.route == Route::Home && !changed && share_seed.is_none() {
            self.chat.restore_landing_draft();
        }
        let scrub = share_seed.as_deref().is_none_or(|seed| self.chat.ingest_landing_seed(seed));
        if changed {
            self.palette.reset();
            if !retarget { crate::first_run_screen::destination(self); }
            crate::viewer::destination(self);
            self.editor.destination(&self.route);
            crate::memory_screen::destination(self);
            crate::apps_screen::destination(self);
            crate::approvals_screen::destination(self);
            crate::tasks_screen::reset(self);
            crate::worktrees_screen::reset(self);
            crate::search_screen::destination(self);
            self.history.destination(&self.route);
            crate::companion_screen::destination(self);
            crate::library_screen::destination(self);
            crate::shared_screen::destination(self);
            #[cfg(target_arch = "wasm32")]
            crate::history::spawn(self);
            #[cfg(target_arch = "wasm32")]
            crate::shared_screen::spawn(self);
        }
        if matches!(&self.route, Route::AcceptInvite) {
            let token = crate::app_router::token_from_url(url).unwrap_or_default();
            if !was_accept_invite {
                self.invite.reset();
                self.invite.set_token(token);
            } else if token != self.invite.token {
                self.invite.set_token(token);
            }
            self.invite_entry_url = url.to_owned();
        } else if was_accept_invite {
            // Off-route: drop the secret-bearing URL copy.
            self.invite_entry_url.clear();
        }
        self.search
            .on_url(canonical_location, self.route == Route::Search, changed);
        self.apps
            .on_url(canonical_location, self.route == Route::Apps);
        self.settings
            .frame_on_route_change(previous_settings, current_settings);
        if previous_settings != current_settings
            && current_settings == Some(SettingsSection::Models)
        {
            self.models.enter();
        }
        if previous_settings != current_settings
            && current_settings == Some(SettingsSection::Notifications)
        {
            crate::notifications_screen::enter(self);
        }
        // If storage was denied, retain the original URL as the reload
        // fallback rather than acknowledging an in-memory-only handoff.
        if scrub { redirect } else { None }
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

pub(crate) fn location_path_from_url(url: &str) -> String {
    if let Some((scheme, remainder)) = url.split_once("://") {
        let mut chars = scheme.chars();
        let valid_scheme = chars.next().is_some_and(|f| f.is_ascii_alphabetic())
            && chars.all(|c| c.is_ascii_alphanumeric() || matches!(c, '+' | '.' | '-'));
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

pub fn view(state: &AppState, cx: &mut Cx<AppState>) -> El {
    state.sync_stream_signal();
    if state.auth.blocked() { return crate::auth_boot::view(state, cx); }
    if state.route == Route::Share { return col(); }
    let page = page(state, cx);
    crate::palette::shell(state, cx, page)
}

fn page(state: &AppState, cx: &mut Cx<AppState>) -> El {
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
    if matches!(&state.route, Route::SharedChat(_)) {
        return crate::shared_screen::view(state, cx);
    }
    if matches!(
        &state.route,
        Route::Chat { .. } | Route::Companion(_) | Route::Home | Route::Approvals | Route::Search | Route::Tasks | Route::Memory | Route::Apps
            | Route::Library | Route::Images | Route::Artifact(_)
    ) {
        return crate::history::shell(state, cx);
    }

    if matches!(state.route, Route::Worktrees) {
        return crate::worktrees_screen::view(state, cx);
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
        .child(text(state.route_title()).key("app-title").role("heading").level(1).wrap_anywhere()
            .font(type_::TITLE).color(tokens.text_primary()))
        .child(text(state.path.as_str()).key("app-route").wrap_anywhere()
            .font(type_::BODY).color(tokens.text_secondary()))
}

fn initial_state() -> AppState {
    AppState::with_prefs(initial_prefs())
}

pub(crate) fn initial_prefs() -> UiPrefs {
    #[cfg(target_arch = "wasm32")]
    {
        use crate::ui_prefs as up;
        let get = |key: &str| crate::bridge::storage_get(key).ok().flatten();
        let mut prefs = UiPrefs::from_storage_values(get(up::STORAGE_KEY_LOCALE).as_deref(), get(up::STORAGE_KEY_THEME).as_deref());
        prefs.motion = up::motion_from_storage_value(get(up::STORAGE_KEY_MOTION).as_deref());
        prefs
    }
    #[cfg(not(target_arch = "wasm32"))]
    {
        UiPrefs::default()
    }
}

pub fn spec() -> rune::AppSpec<AppState> {
    let mut spec = AppSpec::new("OpenChat", (1280.0, 900.0), initial_state, view);
    spec.poll = Some(crate::first_run_screen::poll);
    spec
}

#[derive(Clone, Copy, PartialEq, Eq)] enum HashKind { Empty, Custom, Other }
const RULES_HEADING: &str = "rules-heading";

/// Consumes a pending Agents `#custom-rules` arrival once: block-start scroll (heading top 16pt below viewport top via `scroll_key_to(.., 16.0)`, React `scroll-mt-4`; cf. `mt(16.)` in rules_screen) + focus, synchronously (no async refocus). Limitation: the settings frame declares no Rune scroll viewport yet, so the anchored request targets the nearest enclosing viewport if the host/frame provides one; focus still lands.
pub(crate) fn rules_arrival_focus(state: &mut AppState, tx: &mut Tx) -> bool {
    if !state.rules_pending || !matches!(&state.route, Route::Settings(SettingsSection::Agents)) {
        return false;
    }
    state.rules_pending = false;
    tx.scroll_key_to(RULES_HEADING, 16.0);
    tx.focus(RULES_HEADING, false);
    true
}

/// Route-arrival focus (React focuses on mount): not-found/settings use their tab_index(-1) headings; invite focuses email with a token.
pub(crate) fn arrival_focus(state: &mut AppState, tx: &mut rune::Tx, previous_route: &Route) {
    if rules_arrival_focus(state, tx) {
        return;
    }
    if &state.route == previous_route {
        return;
    }
    if matches!(&state.route, Route::NotFound) {
        tx.focus("not-found-title", false);
    } else if matches!(&state.route, Route::AcceptInvite) && !state.invite.token.is_empty() {
        tx.focus("accept-invite-email", false);
    } else if state.route == Route::Memory {
        tx.focus("memory-heading", false);
    } else if matches!(&state.route, Route::Search) {
        tx.focus("search-query", false);
    } else if matches!(&state.route, Route::Tasks) {
        tx.focus("tasks-heading", false);
    } else if matches!(&state.route, Route::Companion(_)) {
        // The heading mounts only after history settles; replay on settle.
        crate::companion_screen::arm_arrival_focus(state);
        tx.focus("chat-heading", false);
    } else if let Route::Settings(section) = &state.route {
        // React gate (useHeadingFocus(hash === "")): any Agents hash suppresses section-heading arrival.
        if *section != SettingsSection::Agents || state.hash_kind == HashKind::Empty {
            tx.focus(crate::settings_screen::heading_key(*section), false);
        }
    }
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn apply_url_change(state: &mut AppState, url: &str, tx: &mut rune::Tx) {
    crate::auth_boot::route(state, &location_path_from_url(url), tx, false);
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn enter(state: &mut AppState, url: &str, tx: &mut Tx, boot: bool) {
    if let Some(token) = crate::share_target::parse(url).and_then(|v| v.token) {
        if let Some(scrub) = state.apply_url_with_redirect(url) {
            let _ = tx.replace_url(&scrub);
            return;
        }
        crate::share_target::claim(state, token, tx);
        return;
    }
    let previous_route = state.route.clone();
    let was_invite = matches!(&state.route, Route::AcceptInvite);

    let was_login = matches!(&state.route, Route::Login);
    if let Some(target) = state.apply_url_with_redirect(url) {
        let _ = tx.replace_url(&target);
    }
    let _ = crate::bridge::set_document(&state.entry_title(), state.locale());
    state.login.set_header_mode(state.auth.header());
    state.invite.header_mode = state.auth.header();
    if !boot && matches!(&state.route, Route::Login) && !was_login {
        if let Some(handle) = state.handle.clone() {
            crate::login_screen::spawn_mode_probe(handle);
        }
    }
    arrival_focus(state, tx, &previous_route); if matches!(&state.route, Route::Chat { .. }) { crate::chat_screen::settle_highlight(state, tx); }
    if let Some(strip) = state.apps.take_strip() {
        let _ = tx.replace_url(&strip);
    }
    crate::agents_screen::spawn_load(state);
    crate::data_screen::spawn_load(state);
    crate::connectors_screen::spawn_load(state);
    crate::accounts_screen::spawn_load(state);
    crate::pets_screen::spawn_load(state);
    crate::worktrees_screen::spawn_load(state);
    crate::companion_screen::spawn_load(state);
    crate::chat_screen::spawn_load(state);
    crate::search_screen::spawn(state);
    if previous_route != state.route {
        crate::models_screen::load_models(state);
        crate::settings_index_screen::spawn_index_loads(state);
    }
    if !boot && !was_invite
        && matches!(&state.route, Route::AcceptInvite)
        && let Some(handle) = state.handle.clone()
    {
        crate::invite_screen::spawn_invite_mode_probe(handle);
    }
    if !boot && !matches!(previous_route, Route::Settings(_))
        && matches!(&state.route, Route::Settings(_))
    {
        crate::settings_screen::spawn_settings_probe(state);
    }
}

#[cfg(target_arch = "wasm32")]
#[wasm_bindgen::prelude::wasm_bindgen(js_name = "mountOpenchatApp")]
pub fn mount_openchat_app() -> Result<(), wasm_bindgen::JsValue> {
    crate::auth_boot::hint();
    let mut state = initial_state();
    crate::ui_prefs::apply_locale(state.locale());
    // Rune sets the window title during canvas setup, before the auth
    // result. Never use a protected destination's title at this point.
    let mut spec = spec();
    spec.title = crate::auth_boot::boot_title(&state).into();
    let app = rune::App::new(spec);
    let handle = app.handle();
    app.init(move || {
        state.handle = Some(ViewHandle(handle));
        crate::auth_boot::mount(&mut state);
        state
    })
    .on_url_change(apply_url_change)
    .on_key_capture(|s, e, tx| !s.auth.blocked() && crate::palette::capture(s, e, tx))
    .try_run()
    .map_err(|error| wasm_bindgen::JsValue::from_str(&error))
}

#[cfg(test)]
#[path = "app_tests.rs"]
mod tests;
