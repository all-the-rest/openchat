//! Notification settings (#165/#261). Only public configuration and boolean
//! preferences enter Rune. The switch facade exposes disabled, not aria-busy.

use crate::{
    app::AppState,
    components::{
        button::{self, ButtonVariant},
        choice,
    },
    i18n,
    kit_adapter::kit_from_tokens,
    theme::Tokens,
};
#[cfg(target_arch = "wasm32")]
use crate::{
    app_router::{Route, SettingsSection},
    bridge,
};
use rune::{Cx, El, TextStyle, Tx, col, row, text, tok::type_};

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
enum PushMode {
    #[default]
    Loading,
    Off,
    On,
    Denied,
    Error,
    Unsupported,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum PushErrorKind {
    Load,
    Update,
}
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
enum UnsupportedReason {
    #[default]
    Unsupported,
    NotConfigured,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum FailedAction {
    Master,
    Turns,
    Automations,
    Permissions,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct PushPreferences {
    enabled: bool,
    turns: bool,
    automations: bool,
    permissions: bool,
}

impl Default for PushPreferences {
    fn default() -> Self {
        Self {
            enabled: false,
            turns: true,
            automations: true,
            permissions: true,
        }
    }
}

#[derive(Default)]
pub struct NotificationsState {
    mode: PushMode,
    error_kind: Option<PushErrorKind>,
    unsupported_reason: UnsupportedReason,
    preferences: PushPreferences,
    public_key: String,
    failed_action: Option<FailedAction>,
    generation: u64,
}

impl NotificationsState {
    fn reset(&mut self) {
        *self = Self {
            generation: self.generation.wrapping_add(1),
            ..Self::default()
        };
    }

    fn busy(&self) -> bool {
        self.mode == PushMode::Loading
    }
    fn on(&self) -> bool {
        self.mode == PushMode::On
    }
    fn controls_disabled(&self) -> bool {
        self.busy() || matches!(self.mode, PushMode::Denied | PushMode::Unsupported)
    }

    fn apply_load(
        &mut self,
        generation: u64,
        supported: bool,
        permission: &str,
        key: String,
        prefs: Option<PushPreferences>,
    ) -> bool {
        if self.generation != generation || !self.busy() {
            return false;
        }
        self.public_key = key;
        self.preferences = prefs.unwrap_or_default();
        self.mode = if !supported || self.public_key.is_empty() {
            self.unsupported_reason = if supported {
                UnsupportedReason::NotConfigured
            } else {
                UnsupportedReason::Unsupported
            };
            PushMode::Unsupported
        } else if prefs.is_none() {
            self.error_kind = Some(PushErrorKind::Load);
            PushMode::Error
        } else if permission == "denied" {
            PushMode::Denied
        } else if self.preferences.enabled {
            PushMode::On
        } else {
            PushMode::Off
        };
        true
    }

    fn begin(&mut self, action: FailedAction) -> Option<(u64, PushMode)> {
        if !(self.on() || (action == FailedAction::Master && self.mode == PushMode::Off)) {
            return None;
        }
        let previous = self.mode;
        self.mode = PushMode::Loading;
        self.generation = self.generation.wrapping_add(1);
        self.error_kind = None;
        self.failed_action = None;
        Some((self.generation, previous))
    }

    fn apply_failure(&mut self, previous: PushMode, action: FailedAction) {
        self.mode = previous;
        self.error_kind = Some(PushErrorKind::Update);
        self.failed_action = Some(action);
    }

    fn retry_action(&self) -> Option<FailedAction> {
        self.failed_action
            .filter(|_| self.error_kind == Some(PushErrorKind::Update))
    }
}

#[cfg(any(test, target_arch = "wasm32"))]
fn vapid_key_from(body: &str) -> String {
    rune::rune_json::parse_owned(body)
        .ok()
        .and_then(|v| Some(v.get("publicKey")?.as_str()?.to_owned()))
        .unwrap_or_default()
}

#[cfg(any(test, target_arch = "wasm32"))]
fn preferences_from(status: u16, body: &str) -> Option<PushPreferences> {
    if !(200..300).contains(&status) {
        return None;
    }
    let value = rune::rune_json::parse_owned(body).ok()?;
    let flag = |name: &str| match value.get(name)? {
        rune::rune_json::Value::Bool(b) => Some(*b),
        _ => None,
    };
    Some(PushPreferences {
        enabled: flag("enabled")?,
        turns: flag("turns")?,
        automations: flag("automations")?,
        permissions: flag("permissions")?,
    })
}

#[cfg(target_arch = "wasm32")]
async fn fetch_key() -> String {
    let req = bridge::FetchRequest {
        method: "GET".into(),
        url: "/api/push/vapid-public-key".into(),
        body: None,
    };
    match bridge::fetch(&req).await {
        Ok(r) if (200..300).contains(&r.status) => vapid_key_from(&r.body),
        _ => String::new(),
    }
}

#[cfg(target_arch = "wasm32")]
async fn preferences(next: Option<PushPreferences>) -> Option<PushPreferences> {
    let req = bridge::FetchRequest {
        method: if next.is_some() { "PUT" } else { "GET" }.into(),
        url: "/api/push/preferences".into(),
        body: next.map(|p| {
            format!(
                r#"{{"enabled":{},"turns":{},"automations":{},"permissions":{}}}"#,
                p.enabled, p.turns, p.automations, p.permissions
            )
        }),
    };
    let r = bridge::fetch(&req).await.ok()?;
    preferences_from(r.status, &r.body)
}

/// Shared by URL changes, drawer links and load retries.
pub(crate) fn enter(state: &mut AppState) {
    state.notifications.reset();
    #[cfg(target_arch = "wasm32")]
    spawn_load(state);
    #[cfg(not(target_arch = "wasm32"))]
    {
        let n = &mut state.notifications;
        n.apply_load(n.generation, false, "denied", String::new(), None);
    }
}

#[cfg(target_arch = "wasm32")]
fn active(state: &AppState) -> bool {
    matches!(state.route, Route::Settings(SettingsSection::Notifications))
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn spawn_load(state: &AppState) {
    if !active(state) {
        return;
    }
    let Some(handle) = state.handle.clone() else {
        return;
    };
    let generation = state.notifications.generation;
    wasm_bindgen_futures::spawn_local(async move {
        let key = fetch_key().await;
        let prefs = preferences(None).await;
        let env = bridge::push_state().await;
        handle.update_if(move |s, _| {
            active(s)
                && s.notifications.apply_load(
                    generation,
                    env.supported,
                    &env.permission,
                    key,
                    prefs,
                )
        });
    });
}

#[cfg(target_arch = "wasm32")]
async fn update(
    action: FailedAction,
    previous: PushMode,
    mut key: String,
    mut next: PushPreferences,
) -> Option<(PushMode, Option<PushPreferences>)> {
    use FailedAction::*;
    match action {
        Master if previous == PushMode::On => {
            if !bridge::push_unsubscribe_current().await.accepted {
                return None;
            }
            next.enabled = false;
        }
        Master => {
            match bridge::push_request_permission().await.as_deref() {
                // A failed request (not a denial) is an update failure:
                // the caller restores Off and offers Retry, like React.
                Err(_) => return None,
                Ok("denied") => return Some((PushMode::Denied, None)),
                Ok("granted") => {}
                Ok(_) => return Some((PushMode::Off, None)),
            }
            if key.is_empty() {
                key = fetch_key().await;
            }
            if key.is_empty() {
                return Some((PushMode::Unsupported, None));
            }
            if !bridge::push_subscribe_key(&key).await.accepted {
                return None;
            }
            next.enabled = true;
        }
        Turns => next.turns = !next.turns,
        Automations => next.automations = !next.automations,
        Permissions => next.permissions = !next.permissions,
    }
    let mode = if action == Master && previous == PushMode::On {
        PushMode::Off
    } else {
        PushMode::On
    };
    Some((mode, Some(preferences(Some(next)).await?)))
}

fn toggle(state: &mut AppState, action: FailedAction) {
    let n = &mut state.notifications;
    let Some((_generation, previous)) = n.begin(action) else {
        return;
    };
    #[cfg(target_arch = "wasm32")]
    if let Some(handle) = state.handle.clone() {
        let key = n.public_key.clone();
        let prefs = n.preferences;
        wasm_bindgen_futures::spawn_local(async move {
            let result = update(action, previous, key, prefs).await;
            handle.update_if(move |s, _| {
                if !active(s) || s.notifications.generation != _generation {
                    return false;
                }
                let n = &mut s.notifications;
                if let Some((mode, prefs)) = result {
                    n.mode = mode;
                    if let Some(p) = prefs {
                        n.preferences = p;
                    }
                    if mode == PushMode::Unsupported {
                        n.public_key.clear();
                        n.unsupported_reason = UnsupportedReason::NotConfigured;
                    }
                } else {
                    n.apply_failure(previous, action);
                }
                true
            });
        });
        return;
    }
    // Native/headless has no browser; synthetic mutations fail synchronously.
    n.apply_failure(previous, action);
}

fn retry(state: &mut AppState, _: &mut Tx) {
    match state.notifications.retry_action() {
        Some(action) => toggle(state, action),
        None => enter(state),
    }
}

fn copy(key: &str) -> &'static str {
    i18n::text(i18n::key(key))
}

pub fn view(state: &AppState, cx: &mut Cx<AppState>) -> El {
    let t = Tokens::resolve(state.dark(cx.system_dark()));
    let kit = kit_from_tokens(t);
    let n = &state.notifications;
    let p = n.preferences;
    let mut root = col()
        .key("notifications-settings")
        .test_id("notifications-settings")
        .w_full()
        .child(
            text(copy("notifications.title"))
                .key("settings-section-notifications")
                .test_id("settings-section-notifications")
                .role("heading")
                .level(2)
                .focusable(true)
                .tab_index(-1)
                .font(TextStyle::new(14., 600.).lh(20.))
                .color(t.text_secondary()),
        )
        .child(
            text(copy("notifications.description"))
                .key("notifications-description")
                .mt(4.)
                .font(type_::BODY)
                .color(t.text_muted()),
        );
    if n.mode == PushMode::Unsupported {
        let key = if n.unsupported_reason == UnsupportedReason::NotConfigured {
            "notifications.notConfigured"
        } else {
            "notifications.unsupported"
        };
        return root.child(
            text(copy(key))
                .key("notifications-unsupported")
                .test_id("notifications-unsupported")
                .mt(16.)
                .font(type_::BODY)
                .color(t.text_muted()),
        );
    }
    use FailedAction::*;
    for (action, key, label, description, checked) in [
        (
            Master,
            "notifications-master",
            "notifications.master",
            "notifications.masterDescription",
            n.on(),
        ),
        (
            Turns,
            "notifications-category-turns",
            "notifications.turns",
            "notifications.turnsDescription",
            p.turns,
        ),
        (
            Automations,
            "notifications-category-automations",
            "notifications.automations",
            "notifications.automationsDescription",
            p.automations,
        ),
        (
            Permissions,
            "notifications-category-permissions",
            "notifications.permissions",
            "notifications.permissionsDescription",
            p.permissions,
        ),
    ] {
        let master = action == Master;
        let disabled = n.controls_disabled() || (!master && !n.on());
        let control = choice::switch(
            t,
            &kit,
            key,
            copy(label),
            None,
            checked,
            disabled,
            move |state: &mut AppState, _, _| toggle(state, action),
        )
        .test_id(key);
        root = root
            .child(
                row()
                    .key(format!("{key}-row"))
                    .w_full()
                    .justify_between()
                    .items_center()
                    .gap(16.)
                    .py(12.)
                    .pl(if master { 0. } else { 16. })
                    .mt(if master { 16. } else { 0. })
                    .child(
                        col()
                            .grow(1.)
                            .min_w(0.)
                            .gap(4.)
                            .child(
                                text(copy(label))
                                    .font(TextStyle::new(14., 500.).lh(20.))
                                    .color(t.text_primary()),
                            )
                            .child(
                                text(copy(description))
                                    .font(type_::BODY)
                                    .color(t.text_secondary()),
                            ),
                    )
                    .child(control.shrink_by(0.)),
            )
            .child(row().w_full().h(1.).fill(t.border_subtle()));
    }
    if n.mode == PushMode::Denied {
        root = root.child(
            text(copy("notifications.denied"))
                .key("notifications-denied")
                .test_id("notifications-denied")
                .mt(16.)
                .font(type_::BODY)
                .color(t.danger()),
        );
    }
    if let Some(kind) = n.error_kind {
        let message = if kind == PushErrorKind::Load {
            "notifications.loadFailed"
        } else {
            "notifications.error"
        };
        root = root.child(
            row()
                .key("notifications-error")
                .test_id("notifications-error")
                .mt(16.)
                .items_center()
                .gap(12.)
                .child(
                    text(copy(message))
                        .key("notifications-error-message")
                        .grow(1.)
                        .min_w(0.)
                        .font(type_::BODY)
                        .color(t.danger()),
                )
                .child(
                    button::button(
                        t,
                        &kit,
                        ButtonVariant::Ghost,
                        rune_kit::ControlSize::Regular,
                        copy("notifications.retry"),
                        "notifications-retry",
                        false,
                        false,
                        retry,
                    )
                    .test_id("notifications-retry"),
                ),
        );
    }
    root.child(
        text(copy("notifications.backgroundHint"))
            .key("notifications-background-hint")
            .mt(16.)
            .font(type_::BODY)
            .color(t.text_secondary()),
    )
}

#[cfg(test)]
#[path = "notifications_screen_tests.rs"]
mod tests;
