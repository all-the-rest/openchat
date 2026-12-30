//! Application gate. No destination is entered (including its background
//! loads) until the cookie probe has settled. The browser's last-user hint
//! only selects preferences; it never constructs an authenticated state.
use crate::{
    app::AppState,
    app_router::{Route, route_for_path},
    i18n, login_screen,
};
use rune::{Cx, El, LiveRegion, Tx, col, text};

#[derive(Default)]
enum Phase {
    // Headless screen specs and isolated widgets have no application host.
    #[default]
    Detached,
    Unknown,
    Loading,
    Failed,
    FailedPublic,
    Shared,
    Anonymous(bool),
    Verified {
        user: String,
        role: Option<String>,
        header: bool,
    },
    Departing,
}

#[derive(Default)]
pub(crate) struct Boot {
    phase: Phase,
    pending: String,
    entering: bool,
    // The initial Companion session may resolve after history loads.
    initial_owner: std::cell::Cell<bool>,
}

// No Debug: URLs can contain a bearer or an OAuth exchange pair.
enum Handoff {
    Wait,
    Enter,
    Login(Option<String>),
    Header,
    Return(String),
    SharedChat,
    ShareTarget,
}

impl Boot {
    pub(crate) fn blocked(&self) -> bool {
        matches!(
            self.phase,
            Phase::Unknown | Phase::Loading | Phase::Failed | Phase::Departing
        )
    }
    fn begin(&mut self) -> bool {
        if !matches!(self.phase, Phase::Unknown | Phase::Failed) {
            return false;
        }
        self.phase = Phase::Loading;
        true
    }
    fn settle(&mut self, current: bool, result: Phase) -> bool {
        if !current || !matches!(self.phase, Phase::Loading) {
            return false;
        }
        self.phase = result;
        true
    }
    pub(crate) fn header(&self) -> bool {
        matches!(
            self.phase,
            Phase::Anonymous(true) | Phase::Verified { header: true, .. }
        )
    }
    pub(crate) fn user(&self) -> Option<&str> {
        match &self.phase {
            Phase::Verified { user, .. } => Some(user),
            _ => None,
        }
    }
    #[cfg(target_arch = "wasm32")]
    pub(crate) fn initial_viewer(&self) -> Option<crate::accounts_screen::Viewer> {
        if self.entering
            && let Phase::Verified { user, role, .. } = &self.phase
        {
            return Some(crate::accounts_screen::Viewer {
                email: Some(user.clone()),
                role: role.clone(),
            });
        }
        None
    }
    pub(crate) fn take_initial_owner(&self) -> Option<String> {
        if self.initial_owner.replace(false) {
            self.user().map(str::to_owned)
        } else {
            None
        }
    }
    fn decide(&self, url: &str, from: Option<&str>) -> Handoff {
        if self.blocked() {
            return Handoff::Wait;
        }
        match route_for_path(url) {
            Route::SharedChat(_) => Handoff::SharedChat,
            Route::Share if self.user().is_some() => Handoff::ShareTarget,
            Route::AcceptInvite => Handoff::Enter,
            Route::Login if self.user().is_some() => {
                let target = login_screen::return_to_from_url(url)
                    .or_else(|| from.and_then(login_screen::safe_return_path))
                    .filter(|target| route_for_path(target) != Route::Login)
                    .unwrap_or_else(|| "/".into());
                Handoff::Return(target)
            }
            Route::Login => Handoff::Enter,
            _ if self.user().is_some() => Handoff::Enter,
            _ if self.header() => Handoff::Header,
            _ => Handoff::Login(login_screen::safe_return_path(url)),
        }
    }
}

#[cfg(any(test, target_arch = "wasm32"))]
pub(crate) fn identity_boundary(s: &mut AppState) {
    if matches!(s.auth.phase, Phase::Detached) {
        return;
    }
    s.auth.initial_owner.set(false);
    if s.auth.user().is_some() {
        // history::identity_boundary restarts active destinations. Disarm
        // protected ones first; re-enter only after the new cookie settles.
        if crate::palette::protected(&s.route) {
            s.apply_url("/login");
        }
        s.auth.phase = Phase::Unknown;
    }
}

fn response(status: u16, body: &str) -> Phase {
    let header = crate::auth_gate::header_mode_from_me(status, body);
    if status == 401 {
        return Phase::Anonymous(header);
    }
    if (200..300).contains(&status)
        && let Ok(v) = rune::rune_json::parse_owned(body)
        && let Some(user) = v
            .get("user")
            .and_then(|u| u.as_str())
            .filter(|u| !u.trim().is_empty())
    {
        return Phase::Verified {
            user: user.into(),
            role: crate::settings_screen::role_from_me(status, body),
            header,
        };
    }
    Phase::Failed
}

pub(crate) fn view(s: &AppState, cx: &mut Cx<AppState>) -> El {
    use crate::{components::button, kit_adapter::kit_from_tokens, theme::Tokens};
    let tokens = Tokens::resolve(s.dark(cx.system_dark()));
    let t = |key| i18n::text(i18n::key(key));
    let main = col()
        .key("auth-boot")
        .role("main")
        .w_full()
        .h_full()
        .center()
        .gap(16.)
        .fill(tokens.bg_app());
    if matches!(s.auth.phase, Phase::Failed) {
        #[cfg(target_arch = "wasm32")]
        if browser::offline()
            && matches!(
                route_for_path(&s.auth.pending),
                Route::Home | Route::Chat { .. }
            )
        {
            // The cached shell is public. Keep the cookie gate closed: no
            // destination hooks, stored drafts or previous identity here.
            let kit = kit_from_tokens(tokens);
            let retry = button::button(
                tokens,
                &kit,
                button::ButtonVariant::Primary,
                rune_kit::ControlSize::Regular,
                t("auth.retry"),
                "boot-retry",
                false,
                false,
                retry,
            );
            return col()
                .w_full()
                .h_full()
                .fill(tokens.bg_app())
                .child(
                    rune::row()
                        .role("banner")
                        .test_id("app-bar")
                        .w_full()
                        .child(retry),
                )
                .child(
                    main.grow(1.)
                        .min_h(0.)
                        .px(16.)
                        .child(
                            rune_kit::TextArea::new(&rune::TextEdit::default())
                                .label(t("composer.label"))
                                .placeholder(t("composer.placeholder"))
                                .width(None)
                                .rows(1)
                                .state(rune_kit::State::Disabled)
                                .build(&kit)
                                .key("composer")
                                .test_id("composer")
                                .w_full(),
                        )
                        .child(
                            text(t("offline.composerHint"))
                                .role("status")
                                .wrap_anywhere()
                                .color(tokens.danger()),
                        ),
                );
        }
        main.child(
            text(t("auth.bootFailed"))
                .key("boot-error")
                .role("alert")
                .live_region(LiveRegion::Assertive)
                .color(tokens.text_primary()),
        )
        .child(button::button(
            tokens,
            &kit_from_tokens(tokens),
            button::ButtonVariant::Primary,
            rune_kit::ControlSize::Regular,
            t("auth.retry"),
            "boot-retry",
            false,
            false,
            retry,
        ))
    } else {
        use crate::components::spinner::{SpinnerSize, spinner};
        main.child(
            spinner(
                &tokens,
                &kit_from_tokens(tokens),
                SpinnerSize::Medium,
                "boot-spinner",
                false,
            )
            .a11y_hidden(),
        )
        .child(
            text(t("app.loading"))
                .key("boot-status")
                .role("status")
                .live_region(LiveRegion::Polite)
                .color(tokens.text_secondary()),
        )
    }
}

pub(crate) fn boot_title(s: &AppState) -> &'static str {
    let key = if matches!(s.auth.phase, Phase::Failed) {
        "auth.bootFailed"
    } else {
        "app.loading"
    };
    i18n::text_in(i18n::locale_index(s.locale()), i18n::key(key))
}

fn retry(s: &mut AppState, _: &mut Tx) {
    if s.auth.begin() {
        #[cfg(target_arch = "wasm32")]
        probe(s);
    }
}

#[cfg(target_arch = "wasm32")]
pub(crate) use browser::{after_submit, hint, mount};
#[cfg(target_arch = "wasm32")]
mod browser {
    use super::*;
    use crate::app;
    use wasm_bindgen::prelude::*;

    #[wasm_bindgen(inline_js = r#"
        const host = () => globalThis[Symbol.for('openchat.rune.bridge.host')];
        export function bootHint() { host().authHint(); }
        export function bootOffline() { return navigator.onLine === false; }
        export function bootScope(user, admin, reload) { host().authScope(user, admin, reload); }
    "#)]
    extern "C" {
        #[wasm_bindgen(js_name=bootOffline)]
        pub(super) fn offline() -> bool;
        #[wasm_bindgen(js_name=bootHint)]
        pub(crate) fn hint();
        #[wasm_bindgen(js_name=bootScope)]
        fn scope(user: Option<String>, admin: bool, reload: bool);
    }

    pub(crate) fn mount(s: &mut AppState) {
        let url =
            app::location_path_from_url(&rune::web::current_url().unwrap_or_else(|| "/".into()));
        if cold_entry(s, &url) {
            let _ = crate::bridge::set_document(s.route_title(), s.locale());
        } else {
            start(s, url);
        }
    }

    // Login and invite responses can install a different cookie, even on
    // stale completions. Reconcile before any destination reads storage.
    pub(crate) fn after_submit(s: &mut AppState, tx: &mut Tx, current: bool) {
        let url = if current {
            submit_entry(s, tx)
        } else {
            app::location_path_from_url(&rune::web::current_url().unwrap_or_default())
        };
        start(s, url);
    }

    pub(super) fn probe(s: &AppState) {
        let _ = crate::bridge::set_document(boot_title(s), s.locale());
        let ticket = s.settings.role_ticket();
        let Some(handle) = s.handle.clone() else {
            return;
        };
        wasm_bindgen_futures::spawn_local(async move {
            let result = crate::auth_gate::fetch_me()
                .await
                .map_or(Phase::Failed, |r| response(r.status, &r.body));
            handle.update_if(move |s, tx| {
                if !s.auth.settle(ticket == s.settings.role_ticket(), result) {
                    return false;
                }
                // Rune can retain the boot view across a queued state update.
                // Invalidate it in the same transaction as the accepted response.
                tx.invalidate_memos_by_prefix("");
                let url = &s.auth.pending;
                match &s.auth.phase {
                    Phase::Verified { user, role, .. } => {
                        scope(
                            Some(user.clone()),
                            role.as_deref() == Some("super-admin"),
                            false,
                        );
                        s.settings.apply_role(ticket, role.clone());
                    }
                    Phase::Anonymous(header) => scope(
                        None,
                        false,
                        *header
                            && !matches!(
                                route_for_path(url),
                                Route::AcceptInvite | Route::SharedChat(_)
                            ),
                    ),
                    Phase::Failed => {
                        let url = std::mem::take(&mut s.auth.pending);
                        route(s, &url, tx, true);
                        return true;
                    }
                    _ => return true,
                }
                *s.prefs_mut() = app::initial_prefs();
                crate::ui_prefs::apply_locale(s.locale());
                let url = std::mem::take(&mut s.auth.pending);
                route(s, &url, tx, true);
                true
            });
        });
    }
}

#[cfg(any(test, target_arch = "wasm32"))]
fn start(s: &mut AppState, url: String) {
    s.auth.pending = url;
    s.auth.phase = Phase::Unknown;
    if s.auth.begin() {
        #[cfg(target_arch = "wasm32")]
        probe(s);
    }
}

// Shared links never probe the gated endpoint. All other cold destinations
// start behind the gate, including forms whose mode is not yet known.
fn cold_entry(s: &mut AppState, url: &str) -> bool {
    // Neutral, non-shell origin so even a home arrival runs destination().
    s.route = Route::Login;
    if matches!(route_for_path(url), Route::SharedChat(_)) {
        s.auth.phase = Phase::Shared;
        s.apply_url(url);
        return true;
    }
    s.auth.phase = Phase::Unknown;
    false
}

// React AcceptInvitePage refreshes auth and replaces with home. Use the same
// fallback, but retain an outstanding deep link and drop the spent fragment.
fn submit_entry(s: &AppState, tx: &mut Tx) -> String {
    if s.route == Route::AcceptInvite {
        let _ = tx.replace_url("/login");
        "/login".into()
    } else {
        s.login_entry_url.clone()
    }
}

#[cfg(target_arch = "wasm32")]
use crate::app::enter;
#[cfg(test)]
#[cfg(not(target_arch = "wasm32"))]
fn enter(s: &mut AppState, url: &str, _: &mut Tx, _: bool) {
    s.apply_url(url);
}

#[cfg(any(test, target_arch = "wasm32"))]
fn leave_without_entry(s: &mut AppState, url: &str) {
    // Normal entry runs destination hooks in AppState. A blocked or external
    // handoff has no entry, so restore cold_entry's neutral origin ourselves.
    if matches!(s.route, Route::SharedChat(_)) && s.route != route_for_path(url) {
        s.route = Route::Login;
        crate::shared_screen::destination(s);
    }
}

#[cfg(any(test, target_arch = "wasm32"))]
pub(crate) fn route(s: &mut AppState, url: &str, tx: &mut Tx, boot: bool) {
    // A probe completion (including retry) must not expose a password form
    // while header mode is unknown. Only subsequent history navigation may
    // leave the retry surface for a public form. Shared links need no mode.
    if matches!(s.auth.phase, Phase::Failed | Phase::FailedPublic) {
        s.auth.phase = match route_for_path(url) {
            Route::SharedChat(_) => Phase::FailedPublic,
            Route::AcceptInvite | Route::Login if !boot => Phase::FailedPublic,
            _ => Phase::Failed,
        };
        s.auth.pending.clear();
    }
    if matches!(s.auth.phase, Phase::Shared) && !matches!(route_for_path(url), Route::SharedChat(_))
    {
        leave_without_entry(s, url);
        start(s, url.into());
        return;
    }
    let from = s.login_return_to.as_deref();
    s.auth.entering = boot;
    s.auth.initial_owner.set(boot);
    match s.auth.decide(url, from) {
        Handoff::Wait => {
            leave_without_entry(s, url);
            let _ = crate::bridge::set_document(boot_title(s), s.locale());
            s.auth.pending = url.into();
        }
        Handoff::Login(from) => {
            let _ = tx.replace_url("/login");
            enter(s, "/login", tx, boot);
            s.login_return_to = from;
        }
        Handoff::Header => {
            enter(s, "/login", tx, true);
            s.login_entry_url = login_screen::safe_return_path(url).unwrap_or_else(|| "/".into());
        }
        Handoff::Return(target) => {
            s.login_return_to = None;
            s.login_entry_url.clear();
            if login_screen::is_google_callback_return(&target) {
                leave_without_entry(s, &target);
                s.auth.phase = Phase::Departing;
                let _ = tx.open_url_same_tab(&target);
            } else {
                let _ = tx.replace_url(&target);
                enter(s, &target, tx, boot);
            }
        }
        Handoff::Enter | Handoff::SharedChat | Handoff::ShareTarget => enter(s, url, tx, boot),
    }
    if !matches!(s.route, Route::Chat { .. } | Route::Companion(_)) {
        s.auth.initial_owner.set(false);
    }
    s.auth.entering = false;
}
#[cfg(target_arch = "wasm32")]
use browser::probe;

#[cfg(test)]
#[path = "auth_boot_tests.rs"]
mod tests;

#[cfg(test)]
pub(crate) fn verified_for_test(s: &mut AppState, body: &str) {
    s.auth.phase = response(200, body);
}
