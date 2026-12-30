//! Per-agent custom instructions, using the parent Agents catalogue.
use crate::{
    agents_screen::{self, AgentsStatus},
    app::AppState,
    components::{
        button::{ButtonVariant, button},
        select::single_select,
        textarea::textarea,
    },
    i18n,
    kit_adapter::kit_from_tokens,
    theme::Tokens,
};
use rune::{
    Cx, El, TextEdit, TextStyle, Tx, col, row,
    rune_json::{self, Value},
    text,
};
use rune_kit::{ComboboxState, ControlSize};

const MAX: usize = 8000;
const STATUS: &str = "instructions-status";
const HEADING: &str = "instructions-heading";
const RETRY: &str = "instructions-retry";
const SAVE: &str = "instructions-save";
const CANCEL: &str = "instructions-cancel";
const TEXT: &str = "instructions-text";
const AGENT: &str = "instructions-agent";
const BODY: TextStyle = TextStyle::new(14., 400.).lh(20.);
const SMALL: TextStyle = TextStyle::new(12., 400.).lh(17.);

#[derive(Debug, PartialEq)]
pub enum InstructionsOutcome {
    Loaded(String),
    Unsupported,
    Error,
}
use InstructionsOutcome::*;
pub fn instructions_from(status: u16, body: &str) -> InstructionsOutcome {
    if status == 501 {
        return Unsupported;
    }
    let Ok(v) = rune_json::parse_owned(body) else {
        return Error;
    };
    if !(200..300).contains(&status) {
        return match v
            .get("error")
            .and_then(|e| e.get("code"))
            .and_then(Value::as_str)
        {
            Some("unsupported") => Unsupported,
            _ => Error,
        };
    }
    v.get("instructions")
        .and_then(Value::as_str)
        .map_or(Error, |v| Loaded(v.into()))
}

#[derive(Default)]
pub(crate) struct InstructionsState {
    agent_id: String,
    loaded: Option<String>,
    draft: String,
    edit: TextEdit,
    combo: ComboboxState,
    busy: bool,
    save_failed: bool,
    retry_after: Option<u64>,
    saved: bool,
    saved_stale: bool,
    unsupported: bool,
    load_failed: bool,
    pending_text_focus: bool,
    pub(crate) retry_in_flight: bool,
    request: u64,
    #[cfg(target_arch = "wasm32")]
    started: std::cell::Cell<Option<u64>>,
}
impl InstructionsState {
    pub(crate) fn enter(&mut self) {
        *self = Self {
            request: self.request + 1,
            ..Self::default()
        };
    }
    #[cfg(any(test, target_arch = "wasm32"))]
    pub(crate) fn catalogue_finished(&mut self, first: Option<&str>) {
        self.retry_in_flight = false;
        if self.agent_id.is_empty()
            && let Some(id) = first
        {
            self.agent_id = id.into();
        }
    }
    fn select_agent(&mut self, id: &str) -> bool {
        if self.busy || self.agent_id == id {
            return false;
        }
        self.enter();
        self.agent_id = id.into();
        true
    }
    fn begin_load(&mut self) {
        let id = std::mem::take(&mut self.agent_id);
        self.enter();
        self.agent_id = id;
        self.retry_in_flight = true;
    }
    #[cfg(any(test, target_arch = "wasm32"))]
    fn finish_load(&mut self, request: u64, outcome: InstructionsOutcome) -> bool {
        if self.request != request {
            return false;
        }
        self.retry_in_flight = false;
        match outcome {
            Loaded(t) => self.apply(t),
            Unsupported => self.unsupported = true,
            Error => self.load_failed = true,
        }
        true
    }
    #[cfg(any(test, target_arch = "wasm32"))]
    fn apply(&mut self, t: String) {
        self.edit = TextEdit::new(&t);
        self.draft = t.clone();
        self.loaded = Some(t);
    }
    fn dirty(&self) -> bool {
        self.loaded.as_ref().is_some_and(|v| v != &self.draft)
    }
    fn over_limit(&self) -> bool {
        self.draft.chars().count() > MAX
    }
    fn set_draft(&mut self, t: String) {
        if self.edit.text != t {
            self.edit.replace_text(t.clone());
        }
        self.draft = t;
        self.saved = false;
        self.saved_stale = false;
    }
    fn save(&mut self) -> bool {
        if self.busy || !self.dirty() || self.over_limit() || self.agent_id.is_empty() {
            return false;
        }
        self.request += 1;
        self.busy = true;
        self.save_failed = false;
        self.retry_after = None;
        self.saved = false;
        self.saved_stale = false;
        self.pending_text_focus = false;
        true
    }
    #[cfg(any(test, target_arch = "wasm32"))]
    fn finish_put(
        &mut self,
        request: u64,
        ok: bool,
        status: u16,
        retry_after: Option<u64>,
    ) -> bool {
        if self.request != request || !self.busy {
            return false;
        }
        if !ok {
            self.save_failed = true;
            self.retry_after = (status == 429).then_some(retry_after.unwrap_or(60));
            self.busy = false;
            self.pending_text_focus = false;
        }
        true
    }
    #[cfg(any(test, target_arch = "wasm32"))]
    fn finish_reread(&mut self, request: u64, outcome: InstructionsOutcome) -> bool {
        if self.request != request || !self.busy {
            return false;
        }
        if let Loaded(t) = outcome {
            self.apply(t);
            self.saved = true;
        } else {
            self.saved_stale = true;
        }
        self.busy = false;
        self.pending_text_focus = true;
        true
    }
    fn cancel(&mut self) {
        let Some(t) = &self.loaded else {
            return;
        };
        self.draft.clone_from(t);
        self.edit = TextEdit::new(t);
        self.save_failed = false;
        self.retry_after = None;
        self.pending_text_focus = true;
    }
    fn settle_text(&mut self, tx: &mut Tx) {
        if !self.busy
            && std::mem::take(&mut self.pending_text_focus)
            && matches!(tx.focused(), None | Some(SAVE | CANCEL))
        {
            tx.focus("instructions-text-control", false);
        }
    }
}
#[cfg(any(test, target_arch = "wasm32"))]
pub(crate) fn settle_retry(tx: &mut Tx, failed: bool) {
    if matches!(tx.focused(), None | Some(STATUS)) {
        tx.focus(if failed { RETRY } else { HEADING }, false);
    }
}
fn retry(state: &mut AppState, tx: &mut Tx) {
    tx.focus(STATUS, false);
    let parent = &mut state.settings.agents;
    if parent.status == AgentsStatus::Error {
        parent.instructions.retry_in_flight = true;
        agents_screen::reload(state);
    } else {
        parent.instructions.begin_load();
        spawn_load(state);
    }
}

// Match encodeURIComponent's unescaped set; encode UTF-8 bytes, not scalars.
#[cfg(any(test, target_arch = "wasm32"))]
fn endpoint(id: &str) -> String {
    use std::fmt::Write;
    let mut url = String::from("/api/agents/");
    for b in id.bytes() {
        if b.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&b) {
            url.push(char::from(b));
        } else {
            write!(url, "%{b:02X}").unwrap();
        }
    }
    url.push_str("/instructions");
    url
}
#[cfg(any(test, target_arch = "wasm32"))]
fn payload(draft: &str) -> String {
    rune_json::to_string(&Value::Object(vec![(
        "instructions".into(),
        Value::String(draft.into()),
    )]))
    .expect("string payload")
}
#[cfg(not(target_arch = "wasm32"))]
fn spawn_load(_: &AppState) {}
#[cfg(not(target_arch = "wasm32"))]
fn spawn_put(_: &AppState) {}
#[cfg(target_arch = "wasm32")]
pub(crate) fn spawn_load(state: &AppState) {
    let s = &state.settings.agents.instructions;
    if !s.agent_id.is_empty()
        && s.loaded.is_none()
        && !s.unsupported
        && !s.load_failed
        && s.started.replace(Some(s.request)) != Some(s.request)
    {
        spawn_request(state, Action::Load);
    }
}
#[cfg(target_arch = "wasm32")]
fn spawn_put(state: &AppState) {
    spawn_request(state, Action::Put);
}
#[cfg(target_arch = "wasm32")]
#[derive(Clone, Copy, PartialEq)]
enum Action {
    Load,
    Put,
    Reread,
}
#[cfg(target_arch = "wasm32")]
fn spawn_request(state: &AppState, action: Action) {
    use crate::{
        app_router::{Route, SettingsSection},
        bridge,
    };
    let route = Route::Settings(SettingsSection::Agents);
    let Some(handle) = state.handle.clone() else {
        return;
    };
    if state.route != route {
        return;
    }
    let s = &state.settings.agents.instructions;
    let request = s.request;
    let req = bridge::FetchRequest {
        method: if action == Action::Put { "PUT" } else { "GET" }.into(),
        url: endpoint(&s.agent_id),
        body: (action == Action::Put).then(|| payload(&s.draft)),
    };
    wasm_bindgen_futures::spawn_local(async move {
        let (status, body, retry_after) = bridge::fetch(&req)
            .await
            .map(|r| (r.status, r.body, r.retry_after))
            .unwrap_or_default();
        handle.update_if(move |state, tx| {
            if state.route != route {
                return false;
            }
            let s = &mut state.settings.agents.instructions;
            match action {
                Action::Put => {
                    let ok = (200..300).contains(&status);
                    if !s.finish_put(request, ok, status, retry_after) {
                        return false;
                    }
                    if ok {
                        spawn_request(state, Action::Reread);
                    }
                }
                Action::Reread => {
                    if !s.finish_reread(request, instructions_from(status, &body)) {
                        return false;
                    }
                    s.settle_text(tx);
                }
                Action::Load => {
                    let retrying = s.retry_in_flight;
                    if !s.finish_load(request, instructions_from(status, &body)) {
                        return false;
                    }
                    if retrying {
                        settle_retry(tx, s.load_failed);
                    }
                }
            }
            tx.invalidate_memos_by_prefix("");
            true
        });
    });
}
fn t(key: &str) -> &'static str {
    i18n::text(i18n::key(key))
}
fn heading(id: &str) -> String {
    i18n::format(
        i18n::key("settings.instructionsLabel"),
        &[(
            "agent",
            i18n::Arg::Text(if id.is_empty() { "…" } else { id }),
        )],
    )
}

pub fn view(state: &AppState, cx: &mut Cx<AppState>) -> El {
    let tokens = Tokens::resolve(state.dark(cx.system_dark()));
    let kit = kit_from_tokens(tokens);
    let parent = &state.settings.agents;
    let s = &parent.instructions;
    let muted = |key: &str| {
        text(t(key))
            .wrap_anywhere()
            .font(BODY)
            .color(tokens.text_muted())
    };
    let mut root = col()
        .key("instructions-editor")
        .test_id("instructions-editor")
        .w_full()
        .mt(16.)
        .child(
            text(heading(&s.agent_id))
                .key(HEADING)
                .role("heading")
                .level(4)
                .focusable(true)
                .tab_index(-1)
                .wrap_anywhere()
                .font(TextStyle::new(14., 500.).lh(20.))
                .color(tokens.text_primary()),
        )
        .child(muted("settings.instructionsHint").font(SMALL).mt(4.))
        .child(
            text("")
                .key(STATUS)
                .test_id(STATUS)
                .role("status")
                .focusable(true)
                .tab_index(-1)
                .min_h(20.)
                .font(BODY),
        );
    let ready = parent.status == AgentsStatus::Ready;
    if ready && !parent.agents.is_empty() {
        let options: Vec<_> = parent
            .agents
            .iter()
            .map(|a| (a.id.clone(), a.name.clone()))
            .collect();
        let label = t("settings.instructionsAgent");
        let search = t("search.title");
        root = root.child(
            single_select(
                tokens,
                &kit,
                &s.combo,
                &options,
                Some(&s.agent_id),
                AGENT,
                label,
                label,
                search,
                search,
                t("settings.instructionsNoAgents"),
                None,
                None,
                s.busy,
                |state: &mut AppState| &mut state.settings.agents.instructions.combo,
                |state: &mut AppState, id, _| {
                    if state.settings.agents.instructions.select_agent(id) {
                        spawn_load(state);
                    }
                },
            )
            .key(AGENT)
            .test_id(AGENT)
            .mt(8.),
        );
    }
    if s.unsupported {
        return root.child(
            muted("settings.instructionsUnsupported")
                .key("instructions-unsupported")
                .test_id("instructions-unsupported")
                .mt(8.),
        );
    }
    if ready && parent.agents.is_empty() {
        return root.child(
            muted("settings.instructionsNoAgents")
                .key("instructions-no-agents")
                .test_id("instructions-no-agents")
                .mt(8.),
        );
    }
    if parent.status == AgentsStatus::Error || s.load_failed {
        return root
            .child(
                muted("settings.instructionsLoadFailed")
                    .role("alert")
                    .color(tokens.danger())
                    .mt(8.),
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
    if s.loaded.is_none() {
        return root.child(muted("settings.loading").mt(8.));
    }
    let over = s.over_limit();
    // Kit supplies the visible label and assertive error (including invalid
    // state and editor description). It has a prefix, not a placeholder slot.
    root = root
        .child(
            textarea(
                tokens,
                &kit,
                &s.edit,
                heading(&s.agent_id),
                s.draft
                    .is_empty()
                    .then(|| t("settings.instructionsPlaceholder").into()),
                over.then(|| t("settings.instructionsTooLong").into()),
                5,
                TEXT,
                s.busy,
                |state: &mut AppState| &mut state.settings.agents.instructions.edit,
                |state: &mut AppState, _| {
                    let s = &mut state.settings.agents.instructions;
                    s.set_draft(s.edit.text.clone());
                },
            )
            .test_id(TEXT)
            .mt(8.),
        )
        .child(
            text(format!("{} / {MAX}", s.draft.chars().count()))
                .key("instructions-count")
                .font(SMALL)
                .color(tokens.text_muted())
                .mt(4.),
        );
    if s.save_failed {
        let message = match s.retry_after {
            Some(seconds) => i18n::format(
                i18n::key("api.tooManySeconds"),
                &[("seconds", i18n::Arg::Int(seconds as i64))],
            ),
            None => t("settings.instructionsFailed").into(),
        };
        root = root.child(
            text(message)
                .wrap_anywhere()
                .role("alert")
                .font(SMALL)
                .color(tokens.danger())
                .mt(4.),
        );
    }
    if s.saved_stale {
        root = root.child(
            muted("settings.instructionsSavedStale")
                .role("status")
                .font(SMALL)
                .mt(4.),
        );
    }
    if s.saved {
        root = root.child(
            muted("settings.instructionsSaved")
                .role("status")
                .font(SMALL)
                .color(tokens.success())
                .mt(4.),
        );
    }
    let disabled = s.busy || !s.dirty();
    root.child(
        row()
            .wrap()
            .mt(8.)
            .gap(8.)
            .child(
                button(
                    tokens,
                    &kit,
                    ButtonVariant::Primary,
                    ControlSize::Small,
                    t("settings.instructionsSave"),
                    SAVE,
                    disabled || over,
                    false,
                    |state: &mut AppState, _: &mut Tx| {
                        if state.settings.agents.instructions.save() {
                            spawn_put(state);
                        }
                    },
                )
                .test_id(SAVE),
            )
            .child(
                button(
                    tokens,
                    &kit,
                    ButtonVariant::Ghost,
                    ControlSize::Small,
                    t("settings.instructionsCancel"),
                    CANCEL,
                    disabled,
                    false,
                    |state: &mut AppState, tx: &mut Tx| {
                        let s = &mut state.settings.agents.instructions;
                        s.cancel();
                        s.settle_text(tx);
                    },
                )
                .test_id(CANCEL),
            ),
    )
}
#[cfg(test)]
#[path = "agent_instructions_screen_tests.rs"]
mod tests;
