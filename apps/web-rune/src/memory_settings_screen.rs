//! Shared-memory preference in Agents → Personalization.
use crate::{
    app::AppState,
    components::{
        button::{ButtonVariant, button, link},
        choice,
    },
    i18n,
    kit_adapter::kit_from_tokens,
    theme::Tokens,
};
use rune::{
    Cx, El, TextStyle, Tx, col, row,
    rune_json::{self, Value},
    text,
};
use rune_kit::ControlSize;

const STATUS: &str = "memory-settings-status";
const RETRY: &str = "memory-settings-retry";
const SHARED: &str = "memory-settings-shared";
const ARCHIVE: &str = "memory-settings-archive";
const UNSUPPORTED: &str = "memory-settings-unsupported";
const BODY: TextStyle = TextStyle::new(14., 400.).lh(20.);
const SMALL: TextStyle = TextStyle::new(12., 400.).lh(17.);

#[derive(Debug, PartialEq)]
pub enum MemoryOutcome {
    Ready(bool),
    Unsupported,
    Error,
}

pub fn memory_from(status: u16, body: &str) -> MemoryOutcome {
    if status == 501 {
        return MemoryOutcome::Unsupported;
    }
    let Ok(value) = rune_json::parse_owned(body) else {
        return MemoryOutcome::Error;
    };
    if !(200..300).contains(&status) {
        return match value
            .get("error")
            .and_then(|e| e.get("code"))
            .and_then(Value::as_str)
        {
            Some("unsupported") => MemoryOutcome::Unsupported,
            _ => MemoryOutcome::Error,
        };
    }
    // Like Agents, fail the whole response rather than expose a control
    // backed by a guessed value when the payload is malformed.
    match value.get("sharedMemory") {
        Some(Value::Bool(shared)) => MemoryOutcome::Ready(*shared),
        _ => MemoryOutcome::Error,
    }
}

#[derive(Default, Debug, PartialEq)]
pub enum MemoryStatus {
    #[default]
    Loading,
    Ready,
    Unsupported,
    Error,
}

pub(crate) struct MemoryState {
    status: MemoryStatus,
    shared: bool,
    pending_save: Option<u64>,
    save_failed: bool,
    announcement: String,
    request: u64,
    #[cfg(any(test, target_arch = "wasm32"))]
    started: std::cell::Cell<Option<u64>>,
}

impl Default for MemoryState {
    fn default() -> Self {
        Self {
            status: MemoryStatus::Loading,
            shared: true,
            pending_save: None,
            save_failed: false,
            announcement: String::new(),
            request: 0,
            #[cfg(any(test, target_arch = "wasm32"))]
            started: Default::default(),
        }
    }
}

impl MemoryState {
    pub(crate) fn enter(&mut self) {
        *self = Self {
            request: self.request + 1,
            // A PUT can still commit after any number of route changes.
            pending_save: self.pending_save,
            ..Self::default()
        };
    }

    #[cfg(any(test, target_arch = "wasm32"))]
    fn finish_load(&mut self, request: u64, outcome: MemoryOutcome) -> bool {
        if self.request != request {
            return false;
        }
        self.status = match outcome {
            MemoryOutcome::Ready(shared) => {
                self.shared = shared;
                MemoryStatus::Ready
            }
            MemoryOutcome::Unsupported => MemoryStatus::Unsupported,
            MemoryOutcome::Error => MemoryStatus::Error,
        };
        true
    }

    fn toggle(&mut self, next: bool) -> Option<bool> {
        if self.status != MemoryStatus::Ready || self.pending_save.is_some() {
            return None;
        }
        self.request += 1;
        self.pending_save = Some(self.request);
        self.save_failed = false;
        self.announcement.clear();
        Some(next)
    }

    #[cfg(any(test, target_arch = "wasm32"))]
    fn finish_save(&mut self, request: u64, result: Option<bool>) -> bool {
        if self.pending_save != Some(request) {
            return false;
        }
        self.pending_save = None;
        if self.request != request {
            // Release the latest visit's GET without publishing stale feedback.
            return true;
        }
        if let Some(shared) = result {
            self.shared = shared;
            self.announcement = t("settings.memorySaved").into();
        } else {
            self.save_failed = true;
        }
        true
    }
}

#[cfg(any(test, target_arch = "wasm32"))]
fn claim_load(state: &AppState) -> bool {
    use crate::app_router::{Route, SettingsSection};
    let s = &state.settings.agents.memory;
    state.route == Route::Settings(SettingsSection::Agents)
        && s.status == MemoryStatus::Loading
        && s.pending_save.is_none()
        && s.started.replace(Some(s.request)) != Some(s.request)
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn spawn_load(state: &AppState) {
    spawn_request(state, None);
}

#[cfg(target_arch = "wasm32")]
fn spawn_put(state: &AppState, next: bool) {
    spawn_request(state, Some(next));
}
#[cfg(not(target_arch = "wasm32"))]
fn spawn_put(_: &AppState, _: bool) {}

#[cfg(target_arch = "wasm32")]
fn spawn_request(state: &AppState, next: Option<bool>) {
    use crate::{
        app_router::{Route, SettingsSection},
        bridge,
    };
    let route = Route::Settings(SettingsSection::Agents);
    let Some(handle) = state.handle.clone() else {
        return;
    };
    let s = &state.settings.agents.memory;
    let request = s.request;
    if state.route != route || (next.is_none() && !claim_load(state)) {
        return;
    }
    wasm_bindgen_futures::spawn_local(async move {
        let outcome = match bridge::fetch(&bridge::FetchRequest {
            method: if next.is_some() { "PUT" } else { "GET" }.into(),
            url: "/api/memory/settings".into(),
            body: next.map(|v| format!(r#"{{"sharedMemory":{v}}}"#)),
        })
        .await
        {
            Ok(r) => memory_from(r.status, &r.body),
            Err(_) => MemoryOutcome::Error,
        };
        handle.update_if(move |state, _| {
            let s = &mut state.settings.agents.memory;
            if next.is_none() {
                state.route == route && s.finish_load(request, outcome)
            } else {
                let completed = s.finish_save(
                    request,
                    match outcome {
                        MemoryOutcome::Ready(value) => Some(value),
                        _ => None,
                    },
                );
                if completed && state.route == route {
                    spawn_load(state);
                    return true;
                }
                false
            }
        });
    });
}

fn retry(state: &mut AppState, tx: &mut Tx) {
    tx.focus(STATUS, false);
    state.settings.agents.memory.enter();
    #[cfg(target_arch = "wasm32")]
    spawn_load(state);
}

fn t(key: &str) -> &'static str {
    i18n::text(i18n::key(key))
}

pub fn view(state: &AppState, cx: &mut Cx<AppState>) -> El {
    let tokens = Tokens::resolve(state.dark(cx.system_dark()));
    let kit = kit_from_tokens(tokens);
    let s = &state.settings.agents.memory;
    let muted = |key: &str| {
        text(t(key))
            .wrap_anywhere()
            .font(BODY)
            .color(tokens.text_muted())
    };
    // The parent Agents column supplies the 24 pt top gap.
    let mut root = col()
        .key("memory-settings")
        .test_id("memory-settings")
        .w_full()
        .child(
            text(t("settings.memoryHeading"))
                .role("heading")
                .level(4)
                .wrap_anywhere()
                .font(TextStyle::new(14., 500.).lh(20.))
                .color(tokens.text_primary()),
        )
        .child(muted("settings.memoryDescription").font(SMALL).mt(4.))
        .child(
            text(s.announcement.clone())
                .key(STATUS)
                .test_id(STATUS)
                .role("status")
                .focusable(true)
                .tab_index(-1)
                .min_h(20.)
                .font(BODY)
                .color(tokens.text_muted()),
        );
    match s.status {
        MemoryStatus::Loading => root = root.child(muted("settings.loading").key("memory-loading")),
        MemoryStatus::Unsupported => {
            root = root.child(
                muted("settings.memoryUnsupported")
                    .key(UNSUPPORTED)
                    .test_id(UNSUPPORTED),
            )
        }
        MemoryStatus::Error => {
            root = root
                .child(
                    muted("settings.memoryLoadFailed")
                        .key("memory-load-failed")
                        .role("alert")
                        .color(tokens.danger()),
                )
                .child(
                    button(
                        tokens,
                        &kit,
                        ButtonVariant::Outline,
                        ControlSize::Small,
                        t("approvals.retry"),
                        RETRY,
                        false,
                        false,
                        retry,
                    )
                    .test_id(RETRY)
                    .mt(8.),
                );
        }
        MemoryStatus::Ready => {
            let label = t("settings.memorySharedLabel");
            let control = choice::switch(
                tokens,
                &kit,
                SHARED,
                label,
                None,
                s.shared,
                s.pending_save.is_some(),
                |state: &mut AppState, next, _| {
                    if let Some(value) = state.settings.agents.memory.toggle(next) {
                        spawn_put(state, value);
                    }
                },
            )
            .test_id(SHARED);
            root = root.child(
                row()
                    .w_full()
                    .mt(8.)
                    .gap(12.)
                    .items_center()
                    .child(control.shrink_by(0.))
                    .child(
                        text(label)
                            .wrap_anywhere()
                            .font(BODY)
                            .color(tokens.text_primary())
                            .min_w(0.)
                            .grow(1.),
                    ),
            );
            if s.save_failed {
                root = root.child(
                    muted("settings.memorySaveFailed")
                        .key("memory-save-failed")
                        .role("alert")
                        .font(SMALL)
                        .color(tokens.danger())
                        .mt(4.),
                );
            }
            root = root.child(muted("settings.memorySharedHint").font(SMALL).mt(8.));
        }
    }
    root.child(
        link(
            tokens,
            &kit,
            ButtonVariant::Ghost,
            ControlSize::Small,
            t("settings.memoryArchiveLink"),
            "/memory",
            ARCHIVE,
            false,
            None::<fn(&mut AppState, &mut Tx)>,
        )
        .test_id(ARCHIVE)
        .mt(8.),
    )
}

#[cfg(test)]
#[path = "memory_settings_screen_tests.rs"]
mod tests;
