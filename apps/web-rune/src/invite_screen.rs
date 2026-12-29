//! Invite acceptance for the full-app Rune migration.
//!
//! The one-time token is read from the URL fragment and kept only in app
//! state; it is never included in labels, diagnostics, or storage. Passwords
//! remain in their secure edit on failures and are cleared only after success.
//! The LocaleSelect and ThemeToggle top bar are intentionally omitted because
//! full-app shell migration owns that chrome.
//! Route arrivals focus email when a token is present; cold deep links still
//! leave first-frame focus to the browser while the mode probe starts.

use rune::{Cx, El, TextEdit, TextStyle, Tx, col, text, tok::type_};
use rune_kit::ControlSize;

#[cfg(target_arch = "wasm32")]
use crate::app_router::Route;
#[cfg(target_arch = "wasm32")]
use rune::AppHandle;

use crate::{
    app::AppState,
    bridge::{self, FetchRequest, FetchResponse},
    components::button::{self, ButtonVariant},
    components::text_input,
    kit_adapter::kit_from_tokens,
    theme::Tokens,
};

const TITLE_FONT: TextStyle = TextStyle::new(25.0, 600.0).lh(33.0);
const HEADING_FONT: TextStyle = TextStyle::new(20.0, 600.0).lh(28.0);

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum InviteErrorKind {
    Missing,
    Invalid,
    Identity,
    RateLimited,
    Unavailable,
    Failed,
    PasswordTooShort,
}

impl InviteErrorKind {
    pub const fn message_key(self) -> &'static str {
        match self {
            Self::Missing => "invites.missingToken",
            Self::Invalid => "invites.invalid",
            Self::Identity => "invites.identityRequired",
            Self::RateLimited => "invites.rateLimited",
            Self::Unavailable => "invites.unavailable",
            Self::Failed => "invites.failed",
            Self::PasswordTooShort => "invites.passwordTooShort",
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum InvitePhase {
    Idle,
    Pending,
    Failed(InviteErrorKind),
    Succeeded,
}

/// Invite state deliberately has no `Debug`: `token` is credential material.
pub struct InviteState {
    pub(crate) token: String,
    pub(crate) email: TextEdit,
    pub(crate) password: TextEdit,
    pub(crate) phase: InvitePhase,
    pub(crate) header_mode: bool,
    pub(crate) attempt_generation: u64,
    pub(crate) pending_attempt: Option<u64>,
}

impl Default for InviteState {
    fn default() -> Self {
        Self {
            token: String::new(),
            email: TextEdit::new(""),
            password: TextEdit::new("").secure(),
            phase: InvitePhase::Failed(InviteErrorKind::Missing),
            header_mode: false,
            attempt_generation: 0,
            pending_attempt: None,
        }
    }
}

impl InviteState {
    /// Clears route-local data and invalidates outstanding callbacks, retaining
    /// the generation counter so a previous request can never become current.
    pub fn reset(&mut self) {
        let attempt_generation = self.attempt_generation;
        self.token.clear();
        self.email = TextEdit::new("");
        self.password = TextEdit::new("").secure();
        self.phase = InvitePhase::Failed(InviteErrorKind::Missing);
        self.header_mode = false;
        self.pending_attempt = None;
        self.attempt_generation = attempt_generation;
    }

    pub(crate) fn set_token(&mut self, token: String) {
        // Adopting a token invalidates any in-flight attempt for the old
        // one: its completion must never apply to the new invite.
        self.pending_attempt = None;
        self.token = token;
        self.phase = if self.token.is_empty() {
            InvitePhase::Failed(InviteErrorKind::Missing)
        } else {
            InvitePhase::Idle
        };
    }

    /// Enforces the same length gates as the React form. Email is only trimmed
    /// for the request, while emptiness uses its untrimmed value.
    pub(crate) fn on_submit(&mut self) -> SubmitOutcome {
        if self.token.is_empty()
            || self.email.text.is_empty()
            || self.pending_attempt.is_some()
            || self.phase == InvitePhase::Pending
        {
            return SubmitOutcome::Ignored;
        }

        if !self.header_mode && self.password.text.encode_utf16().count() < 8 {
            self.phase = InvitePhase::Failed(InviteErrorKind::PasswordTooShort);
            return SubmitOutcome::PasswordTooShort;
        }

        self.attempt_generation = self.attempt_generation.wrapping_add(1);
        let attempt = self.attempt_generation;
        self.pending_attempt = Some(attempt);
        self.phase = InvitePhase::Pending;
        SubmitOutcome::Request {
            attempt,
            request: InviteRequest {
                token: self.token.clone(),
                email: self.email.text.trim().to_owned(),
                password: (!self.header_mode).then(|| self.password.text.clone()),
            },
        }
    }

    /// Applies a response only if it belongs to the current pending request.
    pub(crate) fn apply_result(
        &mut self,
        result: Result<FetchResponse, String>,
        attempt: u64,
    ) -> bool {
        if self.pending_attempt != Some(attempt) {
            return false;
        }

        self.pending_attempt = None;
        match result {
            Ok(response) if (200..300).contains(&response.status) => {
                self.token.clear();
                self.password.replace_text("");
                self.phase = InvitePhase::Succeeded;
            }
            Ok(response) => {
                self.phase = InvitePhase::Failed(error_kind_for(response.status, &response.body));
            }
            Err(_) => self.phase = InvitePhase::Failed(InviteErrorKind::Failed),
        }
        true
    }
}

/// Secret-bearing request data intentionally has no `Debug` implementation.
pub(crate) struct InviteRequest {
    token: String,
    email: String,
    password: Option<String>,
}

impl InviteRequest {
    fn to_fetch_request(&self) -> Result<FetchRequest, String> {
        let mut fields = vec![
            (
                "token".into(),
                rune::rune_json::Value::String(self.token.clone()),
            ),
            (
                "email".into(),
                rune::rune_json::Value::String(self.email.clone()),
            ),
        ];
        if let Some(password) = &self.password {
            fields.push((
                "password".into(),
                rune::rune_json::Value::String(password.clone()),
            ));
        }
        let body = rune::rune_json::to_string(&rune::rune_json::Value::Object(fields))
            .map_err(|_| "invite request serialization failed".to_owned())?;
        Ok(FetchRequest {
            method: "POST".to_owned(),
            url: "/api/auth/invite/accept".to_owned(),
            body: Some(body),
        })
    }
}

pub(crate) enum SubmitOutcome {
    Ignored,
    PasswordTooShort,
    Request {
        attempt: u64,
        request: InviteRequest,
    },
}

fn error_code(body: &str) -> Option<String> {
    let document = rune::rune_json::parse(body).ok()?;
    document
        .root()
        .get("error")?
        .get("code")?
        .as_str()
        .map(str::to_owned)
}

/// Maps BFF failures to stable catalog keys; upstream text is never rendered.
pub fn error_kind_for(status: u16, body: &str) -> InviteErrorKind {
    let code = error_code(body);
    if status == 401 || code.as_deref() == Some("identity_required") {
        return InviteErrorKind::Identity;
    }
    if status == 429 {
        return InviteErrorKind::RateLimited;
    }
    if status == 503 || code.as_deref() == Some("provisioning_unavailable") {
        return InviteErrorKind::Unavailable;
    }
    if code.as_deref() == Some("invalid_request") {
        return InviteErrorKind::Failed;
    }
    if code.as_deref() == Some("invite_invalid") || status == 400 {
        return InviteErrorKind::Invalid;
    }
    InviteErrorKind::Failed
}

pub(crate) use crate::auth_gate::header_mode_from_me;

pub(crate) fn begin_invite(state: &mut AppState, tx: &mut Tx) {
    match state.invite.on_submit() {
        SubmitOutcome::Ignored => {}
        SubmitOutcome::PasswordTooShort => tx.focus("accept-invite-password", true),
        SubmitOutcome::Request { attempt, request } => {
            #[cfg(target_arch = "wasm32")]
            if let Some(handle) = state.handle.clone() {
                let request = request.to_fetch_request();
                wasm_bindgen_futures::spawn_local(async move {
                    let result = match request {
                        Ok(request) => bridge::fetch(&request).await,
                        Err(error) => Err(error),
                    };
                    handle.update_if(move |state, tx| {
                        if !accept_completion(state, result, attempt) {
                            crate::auth_boot::after_submit(state, tx, false);
                            return true;
                        }
                        if state.invite.phase == InvitePhase::Succeeded {
                            crate::auth_boot::after_submit(state, tx, true);
                        } else {
                            finish_invite_result(state, tx);
                            if state.auth.blocked() { crate::auth_boot::after_submit(state, tx, false); }
                        }
                        true
                    });
                });
                return;
            }

            #[cfg(target_arch = "wasm32")]
            let _ = request;

            #[cfg(not(target_arch = "wasm32"))]
            let _ = request;

            // Native/headless runs have no browser bridge. Match the login
            // slice by finishing as a failed request rather than leaving the
            // form permanently pending.
            if state
                .invite
                .apply_result(Err("bridge unavailable".to_owned()), attempt)
            {
                finish_invite_result(state, tx);
            }
        }
    }
}

fn finish_invite_result(state: &mut AppState, tx: &mut Tx) {
    match state.invite.phase {
        InvitePhase::Succeeded => {
            let _ = tx.replace_url("/");
            state.apply_url("/");
            let _ = bridge::set_document(state.route_title(), state.locale());
        }
        InvitePhase::Failed(InviteErrorKind::PasswordTooShort) => {
            tx.focus("accept-invite-password", true);
        }
        InvitePhase::Failed(_) => tx.focus("accept-invite-error", true),
        InvitePhase::Idle | InvitePhase::Pending => {}
    }
}

/// Starts the `/api/auth/me` mode probe and applies it only while the invite
/// route remains active.
#[cfg(target_arch = "wasm32")]
pub(crate) fn spawn_invite_mode_probe(handle: AppHandle<AppState>) {
    wasm_bindgen_futures::spawn_local(async move {
        let header_mode = fetch_header_mode().await;
        handle.update_if(move |state, _tx| {
            if !matches!(&state.route, Route::AcceptInvite) {
                return false;
            }
            let changed = state.invite.header_mode != header_mode;
            state.invite.header_mode = header_mode;
            changed
        });
    });
}

#[cfg(target_arch = "wasm32")]
use crate::auth_gate::fetch_header_mode;

pub(crate) fn reload_for_invite_gate(state: &mut AppState, tx: &mut Tx) {
    let target = if state.invite_entry_url.is_empty() {
        "/accept-invite".to_owned()
    } else {
        state.invite_entry_url.clone()
    };
    let _ = tx.open_url_same_tab(&target);
}

/// Renders the invite screen from caller-owned state and the app's resolved
/// appearance.
pub fn view(app: &AppState, cx: &mut Cx<AppState>) -> El {
    let tokens = Tokens::resolve(app.dark(cx.system_dark()));
    let state = &app.invite;
    let kit = kit_from_tokens(tokens);
    let missing = state.token.is_empty();
    let pending = state.phase == InvitePhase::Pending;
    let error = match state.phase {
        InvitePhase::Failed(kind) => Some(kind),
        _ if missing => Some(InviteErrorKind::Missing),
        _ => None,
    };
    let description = crate::i18n::text(crate::i18n::key(if state.header_mode {
        "invites.headerAcceptDescription"
    } else {
        "invites.acceptDescription"
    }));

    let email = text_input::text_input(
        tokens,
        &kit,
        &state.email,
        "accept-invite-email",
        crate::i18n::text(crate::i18n::key("invites.emailLabel")),
        "",
        None,
        None,
        missing,
        |app: &mut AppState| &mut app.invite.email,
        |_: &mut AppState, _: &mut Tx| {},
        Some(begin_invite),
    );

    let mut card = col()
        .key("accept-invite-card")
        .w_full()
        .max_w(384.0)
        .gap(12.0)
        .padding(24.0)
        .fill(tokens.bg_surface())
        .border(1.0, tokens.border_subtle())
        .radius(tokens.radius_md())
        .child(
            text(crate::i18n::text(crate::i18n::key("invites.acceptTitle")))
                .key("accept-invite-title")
                .role("heading")
                .level(1)
                .font(HEADING_FONT)
                .color(tokens.text_primary()),
        )
        .child(
            text(description)
                .key("accept-invite-description")
                .font(type_::BODY)
                .color(tokens.text_secondary()),
        )
        .child(email);

    if state.header_mode {
        card = card.child(
            text(crate::i18n::text(crate::i18n::key(
                "invites.headerIdentityHint",
            )))
            .key("accept-invite-identity-hint")
            .font(type_::LABEL)
            .color(tokens.text_muted()),
        );
    } else {
        card = card.child(text_input::text_input(
            tokens,
            &kit,
            &state.password,
            "accept-invite-password",
            crate::i18n::text(crate::i18n::key("invites.passwordLabel")),
            "",
            Some(crate::i18n::text(crate::i18n::key("invites.passwordHint"))),
            None,
            missing,
            |app: &mut AppState| &mut app.invite.password,
            |_: &mut AppState, _: &mut Tx| {},
            Some(begin_invite),
        ));
    }

    if let Some(kind) = error {
        card = card.child(
            text(crate::i18n::text(crate::i18n::key(kind.message_key())))
                .key("accept-invite-error")
                .role(if kind == InviteErrorKind::Missing {
                    "status"
                } else {
                    "alert"
                })
                .focusable(true)
                .tab_index(-1)
                .font(type_::BODY)
                .color(tokens.danger()),
        );
    }

    let submit_key = if pending {
        if state.header_mode {
            "invites.headerAccepting"
        } else {
            "invites.accepting"
        }
    } else if state.header_mode {
        "invites.headerAccept"
    } else {
        "invites.accept"
    };
    let submit_disabled = missing
        || state.email.text.is_empty()
        || (!state.header_mode && state.password.text.is_empty());
    card = card.child(
        button::button(
            tokens,
            &kit,
            ButtonVariant::Primary,
            ControlSize::Regular,
            crate::i18n::text(crate::i18n::key(submit_key)),
            "accept-invite-submit",
            submit_disabled,
            pending,
            begin_invite,
        )
        .w_full(),
    );

    if state.header_mode {
        card = card.child(
            button::button(
                tokens,
                &kit,
                ButtonVariant::Ghost,
                ControlSize::Regular,
                crate::i18n::text(crate::i18n::key("auth.headerSignIn")),
                "accept-invite-back",
                false,
                false,
                reload_for_invite_gate,
            )
            .w_full(),
        );
    } else {
        card = card.child(
            button::link(
                tokens,
                &kit,
                ButtonVariant::Ghost,
                ControlSize::Regular,
                crate::i18n::text(crate::i18n::key("invites.backToLogin")),
                "/login",
                "accept-invite-back",
                false,
                None::<fn(&mut AppState, &mut Tx)>,
            )
            .w_full(),
        );
    }

    col()
        .key("accept-invite-screen")
        .test_id("accept-invite")
        .w_full()
        .h_full()
        .px(16.0)
        .center()
        .fill(tokens.bg_app())
        .child(
            col()
                .w_full()
                .max_w(384.0)
                .center()
                .gap(24.0)
                .child(
                    text(crate::i18n::text(crate::i18n::key("app.name")))
                        .key("accept-invite-wordmark")
                        .align(rune::Align::Center)
                        .font(TITLE_FONT)
                        .color(tokens.text_primary()),
                )
                .child(card),
        )
}

#[cfg(any(test, target_arch = "wasm32"))]
pub(crate) fn accept_completion(
    state: &mut AppState,
    result: Result<FetchResponse, String>,
    attempt: u64,
) -> bool {
    crate::history::identity_boundary(state);
    matches!(state.route, crate::app_router::Route::AcceptInvite)
        && state.invite.apply_result(result, attempt)
}

#[cfg(test)]
#[path = "invite_screen_tests.rs"]
mod tests;
