//! Full-app login screen and the pure local login state machine.
//!
//! The password edit is Rune-secure and is cleared after every completed
//! request. `LoginRequest` is the only transient action that owns a password;
//! it intentionally has no `Debug` implementation and is never placed in a
//! view, event payload, test ID, accessibility label, or log.

use rune::{Cx, El, LiveRegion, TextEdit, Tx, col, text, tok::type_};
use rune_kit::ControlSize;

use crate::{
    app::AppState,
    components::{button, text_input},
    i18n,
    kit_adapter::kit_from_tokens,
    theme::Tokens,
};

/// Why a sign-in attempt failed. Server messages are never displayed or
/// retained; only these localized, non-sensitive categories cross the bridge.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum LoginErrorKind {
    InvalidCredentials,
    Failed,
}

impl LoginErrorKind {
    /// Localized, generic copy matching the React login screen.
    pub const fn message_key(self) -> &'static str {
        match self {
            Self::InvalidCredentials => "auth.invalidCredentials",
            Self::Failed => "auth.loginFailed",
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum LoginPhase {
    Idle,
    Pending,
    Failed(LoginErrorKind),
    Succeeded,
}

/// The email and masked password are caller-owned Rune edits.
pub struct LoginState {
    email: TextEdit,
    password: TextEdit,
    phase: LoginPhase,
    /// Monotonic attempt counter; a completion is applied only while its
    /// attempt is still the pending one, so a slow earlier request cannot
    /// overwrite a newer attempt after leaving/re-entering the route.
    attempt: u64,
    pending_attempt: Option<u64>,
    /// True once `/api/auth/me` reports header (IdP-gated) mode, where the
    /// password form must not render (the BFF answers login with 404).
    header_mode: bool,
}

impl Default for LoginState {
    fn default() -> Self {
        Self {
            email: TextEdit::new(""),
            password: TextEdit::new("").secure(),
            phase: LoginPhase::Idle,
            attempt: 0,
            pending_attempt: None,
            header_mode: false,
        }
    }
}

/// Ephemeral login action. `password` exists only while the submit request is
/// being handed to the runtime; callers must not inspect, format, or log it.
pub struct LoginRequest {
    email: String,
    password: String,
    attempt: u64,
}

const LOGIN_ENDPOINT: &str = "/api/auth/login";

pub(crate) use crate::auth_gate::header_mode_from_me;

/// The one return target that must not go through the SPA router: the Google
/// OAuth callback is a BFF endpoint, so it needs a full document navigation
/// (mirrors React's `GOOGLE_CALLBACK_PATH` guard in LoginPage.tsx).
pub const GOOGLE_CALLBACK_PATH: &str = "/api/auth/google/callback";

impl LoginRequest {
    pub(crate) fn attempt(&self) -> u64 {
        self.attempt
    }
}

/// React `isSafeSameOriginPath`: only absolute single-slash paths, and no
/// space/control characters or backslashes (URL parsers could otherwise
/// collapse the value cross-origin).
pub fn safe_return_path(value: &str) -> Option<String> {
    if !value.starts_with('/') || value.starts_with("//") {
        return None;
    }
    if value.chars().any(|c| c <= ' ' || c == '\\') {
        return None;
    }
    Some(value.to_owned())
}

use crate::app_router::percent_decode;

/// Extracts and validates the `from` query parameter (the server bounce
/// form `/login?from=…`), mirroring React's `safeLoginReturnPath` query
/// branch. Router-state `from` has no equivalent in the Rune app state.
pub fn return_to_from_url(url: &str) -> Option<String> {
    let query = url.split('?').nth(1)?.split('#').next()?;
    for pair in query.split('&') {
        if let Some((key, value)) = pair.split_once('=') {
            if key == "from" {
                return safe_return_path(&percent_decode(value));
            }
        }
    }
    None
}

/// Exact-pathname check on an already-validated target.
pub fn is_google_callback_return(target: &str) -> bool {
    let pathname = target.split(['?', '#']).next().unwrap_or(target);
    pathname == GOOGLE_CALLBACK_PATH
}

/// Post-login navigation decision.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum LoginNavigation {
    /// SPA history push to the validated target.
    Push(String),
    /// Full document navigation (the Google OAuth callback target).
    FullNavigate(String),
}

/// The Google callback target full-navigates; every other validated target
/// keeps the SPA history push.
pub fn login_navigation(target: &str) -> LoginNavigation {
    if is_google_callback_return(target) {
        LoginNavigation::FullNavigate(target.to_owned())
    } else {
        LoginNavigation::Push(target.to_owned())
    }
}

/// Post-login navigation: same-tab open for the Google callback (the app
/// installs no same-tab router, so on web this is a document
/// `location.assign` to the BFF handler); SPA history push otherwise.
pub fn navigate_after_login(tx: &mut Tx, target: &str) {
    match login_navigation(target) {
        LoginNavigation::FullNavigate(url) => {
            let _ = tx.open_url_same_tab(&url);
        }
        LoginNavigation::Push(url) => {
            let _ = tx.push_url(&url);
        }
    }
}

impl LoginState {
    pub fn phase(&self) -> LoginPhase {
        self.phase
    }

    pub(crate) fn is_pending(&self) -> bool {
        self.phase == LoginPhase::Pending
    }

    /// Matches React's empty-field check, trimming the submitted email while
    /// allowing a password containing intentional spaces.
    pub fn submit_enabled(&self) -> bool {
        self.phase != LoginPhase::Pending
            && !self.email.text.trim().is_empty()
            && !self.password.text.is_empty()
    }

    /// Transitions to pending once and returns the transient request action.
    pub fn on_submit(&mut self) -> Option<LoginRequest> {
        if !self.submit_enabled() {
            return None;
        }
        self.attempt += 1;
        let attempt = self.attempt;
        self.pending_attempt = Some(attempt);
        self.phase = LoginPhase::Pending;
        Some(LoginRequest {
            email: self.email.text.trim().to_owned(),
            password: self.password.text.clone(),
            attempt,
        })
    }

    /// Applies a completed request. Returns false (and changes nothing) when
    /// the completion is stale: its attempt is no longer the pending one.
    /// The secure edit is wiped on success and failure; React keeps it after
    /// failure, but this Rune screen clears it to shorten the secret's
    /// in-memory lifetime.
    pub fn apply_result(&mut self, result: Result<(), LoginErrorKind>, attempt: u64) -> bool {
        if self.phase != LoginPhase::Pending || self.pending_attempt != Some(attempt) {
            return false;
        }
        self.pending_attempt = None;
        self.password.replace_text("");
        self.phase = match result {
            Ok(()) => LoginPhase::Succeeded,
            Err(kind) => LoginPhase::Failed(kind),
        };
        true
    }

    /// Route re-entry reset. The attempt counter deliberately survives so a
    /// completion from before the reset can never match a later attempt.
    pub fn reset(&mut self) {
        let attempt = self.attempt;
        *self = Self {
            attempt,
            ..Self::default()
        };
    }

    pub fn is_header_mode(&self) -> bool {
        self.header_mode
    }

    pub fn set_header_mode(&mut self, header_mode: bool) {
        self.header_mode = header_mode;
    }

    fn error_key(&self) -> Option<&'static str> {
        match self.phase {
            LoginPhase::Failed(kind) => Some(kind.message_key()),
            LoginPhase::Idle | LoginPhase::Pending | LoginPhase::Succeeded => None,
        }
    }
}

/// Renders the password form, or the header-mode sign-in gate when
/// `/api/auth/me` reported header mode (React's `HeaderSignInPage`: the IdP
/// gate owns login and the password endpoint answers 404 there).
pub fn view(state: &AppState, cx: &mut Cx<AppState>) -> El {
    let tokens = Tokens::resolve(state.dark(cx.system_dark()));
    let kit = kit_from_tokens(tokens);
    let [top, right, bottom, left] = cx.safe_area();
    if state.login.is_header_mode() {
        return col()
            .key("login-header-screen")
            .w_full()
            .h_full()
            .pt(top)
            .pr(right)
            .pb(bottom)
            .pl(left)
            .center()
            .fill(tokens.bg_app())
            .child(
                col()
                    .key("login-header-card")
                    .w_full()
                    .max_w(384.0)
                    .px(24.0)
                    .py(24.0)
                    .gap(12.0)
                    .fill(tokens.bg_surface())
                    .border(1.0, tokens.border_subtle())
                    .radius(tokens.radius_md())
                    .child(
                        text(i18n::text(i18n::key("app.name")).to_owned())
                            .key("login-header-wordmark")
                            .w_full()
                            .align(rune::Align::Center)
                            .font(type_::TITLE)
                            .color(tokens.text_primary()),
                    )
                    .child(
                        text(i18n::text(i18n::key("auth.headerTitle")).to_owned())
                            .key("login-header-title")
                            .role("heading")
                            .level(1)
                            .font(type_::BODY)
                            .color(tokens.text_primary()),
                    )
                    .child(
                        text(i18n::text(i18n::key("auth.headerDescription")).to_owned())
                            .key("login-header-description")
                            .font(type_::BODY)
                            .color(tokens.text_secondary()),
                    )
                    .child(
                        button::button(
                            tokens,
                            &kit,
                            button::ButtonVariant::Primary,
                            ControlSize::Regular,
                            i18n::text(i18n::key("auth.headerSignIn")),
                            "login-header-sign-in",
                            false,
                            false,
                            reload_for_gate,
                        )
                        .w_full()
                        .test_id("login-header-sign-in"),
                    ),
            );
    }
    let title = i18n::text(i18n::key("auth.loginTitle"));
    let description = i18n::text(i18n::key("auth.loginDescription"));
    let email_label = i18n::text(i18n::key("auth.emailLabel"));
    let password_label = i18n::text(i18n::key("auth.passwordLabel"));
    let password_placeholder = i18n::text(i18n::key("auth.passwordPlaceholder"));
    let (submit_label, pending) = if state.login.phase == LoginPhase::Pending {
        (i18n::text(i18n::key("auth.signingIn")), true)
    } else {
        (i18n::text(i18n::key("auth.signIn")), false)
    };
    let error = state
        .login
        .error_key()
        .map(|key| i18n::text(i18n::key(key)));
    let disabled = !state.login.submit_enabled();

    col()
        .key("login-screen")
        .test_id("login-page")
        .w_full()
        .h_full()
        .pt(top)
        .pr(right)
        .pb(bottom)
        .pl(left)
        .center()
        .fill(tokens.bg_app())
        .child(
            col()
                .w_full()
                .max_w(384.0)
                .px(16.0)
                .gap(16.0)
                .child(
                    text(i18n::text(i18n::key("app.name")).to_owned())
                        .key("login-wordmark")
                        .test_id("login-wordmark")
                        .w_full()
                        .align(rune::Align::Center)
                        .font(type_::TITLE)
                        .color(tokens.text_primary()),
                )
                .child(
                    col()
                        .key("login-card")
                        .w_full()
                        .gap(12.0)
                        .px(24.0)
                        .py(24.0)
                        .fill(tokens.bg_surface())
                        .border(1.0, tokens.border_subtle())
                        .radius(tokens.radius_md())
                        .child(
                            text(title.to_owned())
                                .key("login-title")
                                .role("heading")
                                .level(1)
                                .font(type_::TITLE)
                                .color(tokens.text_primary()),
                        )
                        .child(
                            text(description.to_owned())
                                .key("login-description")
                                .font(type_::BODY)
                                .color(tokens.text_secondary()),
                        )
                        .child(text_input::text_input(
                            tokens,
                            &kit,
                            &state.login.email,
                            "login-email",
                            email_label,
                            "",
                            None,
                            None,
                            false,
                            |state: &mut AppState| &mut state.login.email,
                            |_: &mut AppState, _: &mut Tx| {},
                            Some(begin_login),
                        ))
                        .child(text_input::text_input(
                            tokens,
                            &kit,
                            &state.login.password,
                            "login-password",
                            password_label,
                            password_placeholder,
                            None,
                            None,
                            false,
                            |state: &mut AppState| &mut state.login.password,
                            |_: &mut AppState, _: &mut Tx| {},
                            Some(begin_login),
                        ))
                        .child(error.map_or_else(
                            || text("").key("login-error-empty"),
                            |message| {
                                text(message.to_owned())
                                    .key("login-error")
                                    .test_id("login-error")
                                    .role("alert")
                                    .live_region(LiveRegion::Assertive)
                                    .font(type_::BODY)
                                    .color(tokens.danger())
                            },
                        ))
                        .child(
                            button::button(
                                tokens,
                                &kit,
                                button::ButtonVariant::Primary,
                                ControlSize::Regular,
                                submit_label,
                                "login-submit",
                                disabled,
                                pending,
                                begin_login,
                            )
                            .w_full(),
                        ),
                ),
        )
}

/// Maps the BFF response without retaining or exposing its message body.
fn response_error_kind(status: u16, body: &str) -> LoginErrorKind {
    let code = rune::rune_json::parse_owned(body)
        .ok()
        .and_then(|value| value.get("error")?.get("code")?.as_str().map(str::to_owned));
    if status == 401
        || matches!(
            code.as_deref(),
            Some("invalid_credentials" | "invalid_password")
        )
    {
        LoginErrorKind::InvalidCredentials
    } else {
        LoginErrorKind::Failed
    }
}

fn request_body(request: LoginRequest) -> Result<String, LoginErrorKind> {
    use rune::rune_json::Value;

    rune::rune_json::to_string(&Value::Object(vec![
        ("user".to_owned(), Value::String(request.email)),
        ("password".to_owned(), Value::String(request.password)),
    ]))
    .map_err(|_| LoginErrorKind::Failed)
}

#[cfg(target_arch = "wasm32")]
pub(crate) async fn submit_request(request: LoginRequest) -> Result<(), LoginErrorKind> {
    let body = request_body(request)?;
    let fetch_request = crate::bridge::FetchRequest {
        method: "POST".to_owned(),
        url: LOGIN_ENDPOINT.to_owned(),
        body: Some(body),
    };
    let response = crate::bridge::fetch(&fetch_request)
        .await
        .map_err(|_| LoginErrorKind::Failed)?;
    if (200..300).contains(&response.status) {
        Ok(())
    } else {
        Err(response_error_kind(response.status, &response.body))
    }
}

#[cfg(target_arch = "wasm32")]
use crate::auth_gate::fetch_header_mode;

/// Starts the local login request from a Rune button press or field submit.
pub(crate) fn begin_login(state: &mut AppState, _tx: &mut Tx) {
    let Some(request) = state.login.on_submit() else {
        return;
    };
    let attempt = request.attempt();

    #[cfg(target_arch = "wasm32")]
    {
        let Some(handle) = state.handle.clone() else {
            state
                .login
                .apply_result(Err(LoginErrorKind::Failed), attempt);
            return;
        };
        wasm_bindgen_futures::spawn_local(async move {
            let result = submit_request(request).await;
            handle.update_if(move |state, tx| {
                if !accept_completion(state, result, attempt) {
                    return true; // redraw cleared account data even on a stale completion
                }
                if matches!(state.login.phase(), LoginPhase::Succeeded) {
                    let target = state
                        .login_return_to
                        .clone()
                        .unwrap_or_else(|| "/".to_owned());
                    navigate_after_login(tx, &target);
                    if !is_google_callback_return(&target) {
                        let previous_route = state.route.clone();
                        state.apply_url(&target);
                        // push_url does not fire on_url_change, so kick the
                        // loads the URL-change path would have kicked. Each
                        // spawn is route-guarded internally (Agents/Data/Connectors/
                        // Accounts/Pets/Chat also dedupe in-flight loads; Notifications
                        // is entered inside apply_url itself, so it needs no kick).
                        crate::models_screen::load_models(state);
                        crate::agents_screen::spawn_load(state);
                        crate::data_screen::spawn_load(state);
                        crate::connectors_screen::spawn_load(state);
                        crate::accounts_screen::spawn_load(state);
                        crate::pets_screen::spawn_load(state);
                        crate::chat_screen::spawn_load(state);
                        crate::settings_index_screen::spawn_index_loads(state);
                        crate::app::arrival_focus(state, tx, &previous_route);
                        if matches!(&state.route, crate::app_router::Route::Chat { .. }) {
                            crate::chat_screen::settle_highlight(state, tx);
                        }
                        if matches!(&state.route, crate::app_router::Route::Settings(_))
                            && let Some(handle) = state.handle.clone()
                        {
                            crate::settings_screen::spawn_settings_probe(handle);
                        }
                        let _ = crate::bridge::set_document(state.route_title(), state.locale());
                    }
                }
                true
            });
        });
    }

    #[cfg(not(target_arch = "wasm32"))]
    {
        let _ = request;
        state
            .login
            .apply_result(Err(LoginErrorKind::Failed), attempt);
    }
}

/// Header-gate sign-in press: manual reload of the entry URL (React's
/// `reloadForGate("manual")` reloads the current URL, never `/`).
pub(crate) fn reload_for_gate(state: &mut AppState, tx: &mut Tx) {
    let target = if state.login_entry_url.is_empty() {
        "/login".to_owned()
    } else {
        state.login_entry_url.clone()
    };
    let _ = tx.open_url_same_tab(&target);
}

/// Best-effort `/api/auth/me` probe that flips the login screen into its
/// header-mode gate. Applies only while still on the login route.
#[cfg(target_arch = "wasm32")]
pub(crate) fn spawn_mode_probe(handle: rune::AppHandle<AppState>) {
    wasm_bindgen_futures::spawn_local(async move {
        let header_mode = fetch_header_mode().await;
        handle.update_if(move |state, _tx| {
            if !matches!(&state.route, crate::app_router::Route::Login) {
                return false;
            }
            state.login.set_header_mode(header_mode);
            true
        });
    });
}

#[cfg(any(test, target_arch = "wasm32"))]
pub(crate) fn accept_completion(
    state: &mut AppState,
    result: Result<(), LoginErrorKind>,
    attempt: u64,
) -> bool {
    crate::history::identity_boundary(state);
    matches!(state.route, crate::app_router::Route::Login)
        && state.login.apply_result(result, attempt)
}

#[cfg(test)]
#[path = "login_screen_tests.rs"]
mod tests;
