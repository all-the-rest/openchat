//! Agents catalogue, browser-local completion default and personalization.
use crate::{
    app::AppState,
    components::{
        button::{ButtonVariant, button, link},
        spinner::{SpinnerSize, spinner},
    },
    i18n,
    kit_adapter::kit_from_tokens,
    theme::Tokens,
};
use rune::{
    Current, Cx, El, TextStyle, Tx, col, row,
    rune_json::{self, Value},
    text,
};
use rune_kit::{ControlSize, Kit};

const STATUS: &str = "agents-status";
const HEADING: &str = "settings-section-agents";
const RETRY: &str = "agents-retry";
const CLEAR: &str = "agent-clear-default";
const BODY: TextStyle = TextStyle::new(14., 400.).lh(20.);
const SMALL: TextStyle = TextStyle::new(12., 400.).lh(17.);

#[derive(Debug, PartialEq)]
pub struct AgentEntry {
    pub(crate) id: String,
    pub(crate) name: String,
    description: Option<String>,
}

pub fn agents_from(status: u16, body: &str) -> Option<Vec<AgentEntry>> {
    if !(200..300).contains(&status) {
        return None;
    }
    // unwrapList treats unrecognized payloads as empty. Like Models, fail
    // the entire list for malformed identities rather than offer partial actions.
    let v = rune_json::parse_owned(body).unwrap_or(Value::Null);
    v.as_array()
        .or_else(|| v.get("agents")?.as_array())
        .unwrap_or_default()
        .iter()
        .map(|a| {
            Some(AgentEntry {
                id: a.get("id")?.as_str()?.into(),
                name: a.get("name")?.as_str()?.into(),
                description: a
                    .get("description")
                    .and_then(Value::as_str)
                    .map(str::to_owned),
            })
        })
        .collect()
}

// The host bridge already scopes storage to the account.
const COMPLETION_KEY: &str = "openchat.completion";
#[derive(Default, Debug, PartialEq)]
struct CompletionChoice {
    model: Option<String>,
    variant: Option<String>,
    agent: Option<String>,
}
fn completion_from(raw: Option<&str>) -> CompletionChoice {
    let value = raw.and_then(|s| rune_json::parse_owned(s).ok());
    let field = |key: &str| {
        let s = value.as_ref()?.get(key)?.as_str()?;
        (!s.is_empty()).then(|| s.to_owned())
    };
    CompletionChoice {
        model: field("model"),
        variant: field("variant"),
        agent: field("agent"),
    }
}
fn completion_to_json(c: &CompletionChoice) -> String {
    let field = |s: &Option<String>| s.clone().map(Value::String).unwrap_or(Value::Null);
    rune_json::to_string(&Value::Object(vec![
        ("model".into(), field(&c.model)),
        ("variant".into(), field(&c.variant)),
        ("agent".into(), field(&c.agent)),
    ]))
    .expect("only strings and nulls")
}

#[derive(Default, Debug, PartialEq)]
pub enum AgentsStatus {
    #[default]
    Loading,
    Ready,
    Error,
}
#[derive(Default)]
pub struct AgentsState {
    pub(crate) rules: crate::rules_screen::RulesState,
    pub(crate) memory: crate::memory_settings_screen::MemoryState,
    pub(crate) instructions: crate::agent_instructions_screen::InstructionsState,
    pub(crate) status: AgentsStatus,
    pub(crate) agents: Vec<AgentEntry>,
    announcement: String,
    choice_agent: Option<String>,
    unsaved: bool,
    visit: u64,
    request: u64,
    #[cfg(target_arch = "wasm32")]
    started: std::cell::Cell<Option<u64>>,
}
impl AgentsState {
    pub(crate) fn enter(&mut self) {
        self.rules.enter();
        self.memory.enter();
        self.instructions.enter();
        self.visit += 1;
        self.request += 1;
        self.agents.clear();
        self.announcement.clear();
        self.status = AgentsStatus::Loading;
    }

    #[cfg(any(test, target_arch = "wasm32"))]
    pub(crate) fn finish(&mut self, request: u64, result: Option<Vec<AgentEntry>>) -> bool {
        if request != self.request {
            return false;
        }
        self.status = match result {
            Some(entries) => {
                self.agents = entries;
                AgentsStatus::Ready
            }
            None => AgentsStatus::Error,
        };
        self.instructions
            .catalogue_finished(self.agents.first().map(|a| a.id.as_str()));
        self.refresh_choice(|| crate::bridge::storage_get(COMPLETION_KEY));
        true
    }
    #[cfg(any(test, target_arch = "wasm32"))]
    fn refresh_choice(&mut self, read: impl FnOnce() -> Result<Option<String>, String>) {
        if !self.unsaved
            && let Ok(raw) = read()
        {
            self.choice_agent = completion_from(raw.as_deref()).agent;
        }
    }
    fn choose(&mut self, id: Option<&str>, tx: &mut Tx) {
        let announcement = match id {
            Some(id) => {
                let Some(agent) = self.agents.iter().find(|a| a.id == id) else {
                    return;
                };
                i18n::format(
                    i18n::key("settings.agentsDefaultSet"),
                    &[("agent", i18n::Arg::Text(&agent.name))],
                )
            }
            None if self.choice_agent.is_some() => t("settings.agentsDefaultCleared").into(),
            None => return,
        };
        tx.focus(STATUS, false);
        self.announcement = announcement;
        self.choice_agent = id.map(str::to_owned);
        // Merge against the latest model/variant, even when clearing during a
        // load. Never overwrite unrelated choices if storage cannot be read.
        self.unsaved = crate::bridge::storage_get(COMPLETION_KEY)
            .and_then(|raw| {
                let mut choice = completion_from(raw.as_deref());
                choice.agent = self.choice_agent.clone();
                crate::bridge::storage_set(COMPLETION_KEY, &completion_to_json(&choice))
            })
            .is_err();
    }
}
fn retry(state: &mut AppState, tx: &mut Tx) {
    tx.focus(STATUS, false);
    reload(state);
}
pub(crate) fn reload(state: &mut AppState) {
    let s = &mut state.settings.agents;
    s.status = AgentsStatus::Loading;
    s.request += 1;
    #[cfg(target_arch = "wasm32")]
    spawn_catalogue(state, true);
}
#[cfg(any(test, target_arch = "wasm32"))]
fn settle(tx: &mut Tx, status: &AgentsStatus) {
    if matches!(tx.focused(), None | Some(STATUS)) {
        tx.focus(
            if *status == AgentsStatus::Error {
                RETRY
            } else {
                HEADING
            },
            false,
        );
    }
}
#[cfg(not(target_arch = "wasm32"))]
pub(crate) fn spawn_load(_: &AppState) {}
#[cfg(target_arch = "wasm32")]
pub(crate) fn spawn_load(state: &AppState) {
    spawn_catalogue(state, false);
    crate::memory_settings_screen::spawn_load(state);
    crate::rules_screen::spawn_load(state);
}
#[cfg(target_arch = "wasm32")]
fn spawn_catalogue(state: &AppState, retrying: bool) {
    use crate::app_router::{Route, SettingsSection};
    let route = Route::Settings(SettingsSection::Agents);
    let Some(handle) = state.handle.clone() else {
        return;
    };
    let s = &state.settings.agents;
    let request = s.request;
    // A hash/query-only URL change must not issue a second fetch.
    if state.route != route
        || s.status != AgentsStatus::Loading
        || s.started.replace(Some(request)) == Some(request)
    {
        return;
    }
    wasm_bindgen_futures::spawn_local(async move {
        let result = crate::bridge::fetch(&crate::bridge::FetchRequest {
            method: "GET".into(),
            url: "/api/agents".into(),
            body: None,
        })
        .await
        .ok()
        .and_then(|r| agents_from(r.status, &r.body));
        handle.update_if(move |state, tx| {
            let s = &mut state.settings.agents;
            let editor_retry = s.instructions.retry_in_flight;
            if state.route != route || !s.finish(request, result) {
                return false;
            }
            if editor_retry {
                crate::agent_instructions_screen::settle_retry(tx, s.status == AgentsStatus::Error);
            } else if retrying {
                settle(tx, &s.status);
            }
            crate::agent_instructions_screen::spawn_load(state);
            tx.invalidate_memos_by_prefix("");
            true
        });
    });
}
fn t(key: &str) -> &'static str {
    i18n::text(i18n::key(key))
}
fn hint(label: &str, tokens: &Tokens) -> El {
    text(label.to_owned())
        .wrap_anywhere()
        .font(SMALL)
        .color(tokens.text_muted())
}
fn agent_row(agent: &AgentEntry, selected: bool, tokens: &Tokens, kit: &Kit) -> El {
    let title = row()
        .w_full()
        .wrap()
        .items_center()
        .gap(8.)
        .child(
            text(agent.name.clone())
                .wrap_anywhere()
                .font(TextStyle::new(14., 500.).lh(20.))
                .color(tokens.text_primary()),
        )
        .child(hint(&agent.id, tokens).font(SMALL.mono()));
    let mut card = col()
        .key(format!("agent-row-{}", agent.id))
        .test_id("agent-row")
        .w_full()
        .px(12.)
        .py(8.)
        .border(1., tokens.border_subtle())
        .radius(tokens.radius_md())
        .fill(tokens.bg_surface())
        .child(title);
    if let Some(desc) = agent.description.as_deref().filter(|s| !s.is_empty()) {
        card = card.child(hint(desc, tokens).mt(4.));
    }
    let action = if selected {
        text(t("settings.agentsBrowserDefault"))
            .current(Current::True)
            .font(TextStyle::new(12., 500.))
            .color(tokens.text_primary())
    } else {
        let id = agent.id.clone();
        let label = t("settings.agentsUseDefault");
        button(
            tokens,
            kit,
            ButtonVariant::Ghost,
            ControlSize::Small,
            label,
            format!("agent-set-default-{id}"),
            false,
            false,
            move |state: &mut AppState, tx: &mut Tx| {
                state.settings.agents.choose(Some(&id), tx);
                state.history.defaults.agent = Some(state.settings.agents.choice_agent.clone());
            },
        )
        .label(format!("{label} {}", agent.name))
        .test_id("agent-set-default")
    };
    card.child(action.mt(8.))
}

pub fn view(state: &AppState, cx: &mut Cx<AppState>) -> El {
    let tokens = Tokens::resolve(state.dark(cx.system_dark()));
    let kit = kit_from_tokens(tokens);
    let s = &state.settings.agents;
    let muted = |key: &str| {
        text(t(key))
            .wrap_anywhere()
            .font(BODY)
            .color(tokens.text_muted())
    };
    let header = col()
        .w_full()
        .gap(4.)
        .child(
            text(t("settings.navAgents"))
                .key(HEADING)
                .test_id(HEADING)
                .role("heading")
                .level(2)
                .focusable(true)
                .tab_index(-1)
                .font(TextStyle::new(20., 600.).lh(30.))
                .color(tokens.text_primary()),
        )
        .child(muted("settings.agentsDescription"));
    let mut root = col()
        .key("settings-agents")
        .test_id("settings-agents")
        .gap(24.)
        .w_full()
        .child(header)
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
    root = root.child(match s.status {
        AgentsStatus::Loading => row()
            .items_center()
            .gap(8.)
            .child(spinner(
                tokens,
                &kit,
                SpinnerSize::Small,
                "agents-spinner",
                false,
            ))
            .child(
                muted("settings.loading")
                    .key("agents-loading")
                    .role("status"),
            ),
        AgentsStatus::Error => col()
            .gap(8.)
            .child(
                muted("settings.agentsLoadFailed")
                    .key("agents-load-failed")
                    .role("alert")
                    .color(tokens.danger()),
            )
            .child(
                button(
                    &tokens,
                    &kit,
                    ButtonVariant::Outline,
                    ControlSize::Small,
                    t("approvals.retry"),
                    RETRY,
                    false,
                    false,
                    retry,
                )
                .test_id(RETRY),
            ),
        AgentsStatus::Ready if s.agents.is_empty() => muted("settings.agentsEmpty"),
        AgentsStatus::Ready => s.agents.iter().fold(col().w_full().gap(8.), |list, a| {
            list.child(agent_row(
                a,
                s.choice_agent.as_ref() == Some(&a.id),
                &tokens,
                &kit,
            ))
        }),
    });
    if let Some(id) = &s.choice_agent {
        let name = s
            .agents
            .iter()
            .find(|a| a.id == *id)
            .map_or(id, |a| &a.name);
        let label = t("settings.agentsClearDefault");
        root = root.child(
            button(
                &tokens,
                &kit,
                ButtonVariant::Ghost,
                ControlSize::Small,
                label,
                CLEAR,
                false,
                false,
                |state: &mut AppState, tx: &mut Tx| {
                    state.settings.agents.choose(None, tx);
                    state.history.defaults.agent = Some(None);
                },
            )
            .label(format!("{label}: {name}"))
            .test_id(CLEAR),
        );
    }
    // Let Kit activate the href like the sidebar (the host may reload).
    root.child(hint(t("settings.agentsBrowserDefaultHint"), &tokens))
        .child(link(
            &tokens,
            &kit,
            ButtonVariant::Ghost,
            ControlSize::Small,
            t("settings.agentsApprovalsLink"),
            "/approvals",
            "agents-approvals",
            false,
            None::<fn(&mut AppState, &mut Tx)>,
        ))
        .child(
            text(t("settings.personalization"))
                .role("heading")
                .level(3)
                .font(TextStyle::new(14., 600.).lh(20.))
                .color(tokens.text_secondary()),
        )
        .child(
            col()
                .w_full()
                .child(crate::memory_settings_screen::view(state, cx))
                .child(crate::agent_instructions_screen::view(state, cx))
                .child(crate::rules_screen::view(state, cx)),
        )
        // Cold/programmatic Agents entry mounts here (no on_url_change);
        // warm/hash-only arrivals are consumed by app::arrival_focus first.
        .on_mount(|state: &mut AppState, tx: &mut Tx| {
            crate::app::rules_arrival_focus(state, tx);
        })
}
#[cfg(test)]
#[path = "agents_screen_tests.rs"]
mod tests;
