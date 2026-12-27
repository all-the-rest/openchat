//! The Agents settings sub-view as a Rune island (#165). The catalogue load,
//! the browser-local default agent and the DOM focus lifecycle stay in React
//! (`useAgentsSettings`); the island renders them and reports intents as
//! `openchat-agents-change`. The personalization editors (memory,
//! instructions, rules) stay React-owned.

use rune::rune_json::{self, Value};
use rune::tok::type_;
use rune::{Cx, El, col, el, row, text};

use crate::i18n;
use crate::theme::Tokens;

/// One catalogue entry, flattened by the host.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Agent {
    pub id: String,
    pub name: String,
    pub description: String,
}

/// Typed props from the React host.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct AgentsProps {
    /// `loading`, `ready` or `error`.
    pub status: String,
    pub agents: Vec<Agent>,
    /// The browser-local default agent, empty when none.
    pub browser_default: String,
    pub has_completion: bool,
    /// Name of the default agent for the clear label, empty when none.
    pub current_name: String,
    /// Announcement for the status region, already translated by the host.
    pub announcement: String,
}

fn field(value: &Value, name: &str) -> String {
    value
        .get(name)
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_owned()
}

fn flag(value: &Value, name: &str) -> bool {
    value.get(name).and_then(Value::as_bool).unwrap_or(false)
}

fn agent(item: &Value) -> Option<Agent> {
    let id = item.get("id").and_then(Value::as_str)?.to_owned();
    Some(Agent {
        name: {
            let name = field(item, "name");
            if name.is_empty() { id.clone() } else { name }
        },
        description: field(item, "description"),
        id,
    })
}

/// Decodes the props; unknown fields are ignored, missing ones default.
pub fn parse_props(json: &str) -> Result<AgentsProps, String> {
    let value = rune_json::parse_owned(json).map_err(|err| format!("invalid props JSON: {err}"))?;
    if value.as_object().is_none() {
        return Err("agents props must be a JSON object".into());
    }
    Ok(AgentsProps {
        status: match field(&value, "status").as_str() {
            "" => "loading".to_owned(),
            status => status.to_owned(),
        },
        agents: value
            .get("agents")
            .and_then(Value::as_array)
            .map(|items| items.iter().filter_map(agent).collect())
            .unwrap_or_default(),
        browser_default: field(&value, "browserDefault"),
        has_completion: flag(&value, "hasCompletion"),
        current_name: field(&value, "currentName"),
        announcement: field(&value, "announcement"),
    })
}

/// Island state: the props plus the intent the user triggered.
pub struct AgentsState {
    pub props: AgentsProps,
    /// `(action, agent id)` of the last press, for native tests.
    pub last: Option<(String, String)>,
    #[cfg(target_arch = "wasm32")]
    host: rune::web::IslandHost,
}

impl AgentsState {
    #[cfg(target_arch = "wasm32")]
    pub(crate) fn from_host(host: rune::web::IslandHost, props: AgentsProps) -> Self {
        Self { props, last: None, host }
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn from_props(props: AgentsProps) -> Self {
        Self { props, last: None }
    }

    fn emit(&mut self, action: &str, agent: &str) {
        self.last = Some((action.to_owned(), agent.to_owned()));
        #[cfg(target_arch = "wasm32")]
        {
            let mut fields = Vec::new();
            if !agent.is_empty() {
                fields.push(("agent".into(), Value::String(agent.to_owned())));
            }
            crate::events::emit_action_event(
                &self.host,
                "openchat-agents-change",
                action,
                Value::Object(fields),
            )
            .ok();
        }
    }

    pub fn set_default(&mut self, agent: &str) {
        if self.props.has_completion {
            self.emit("set-default", agent);
        }
    }

    pub fn clear_default(&mut self) {
        if !self.props.browser_default.is_empty() {
            self.emit("clear-default", "");
        }
    }

    pub fn retry(&mut self) {
        self.emit("retry", "");
    }
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn apply_props(state: &mut AgentsState, props: AgentsProps, tx: &mut rune::Tx) {
    state.props = props;
    tx.invalidate_memos_by_prefix("");
    tx.request_urgent_frame();
}

fn action_button(t: &Tokens, test_id: &str, label: String, enabled: bool) -> El {
    let mut control = el()
        .key(test_id)
        .test_id(test_id)
        .role("button")
        .label(label.clone())
        .px(12.0)
        .py(6.0)
        .radius(8.0)
        .fill(t.bg_surface())
        .border(1.0, t.border_subtle());
    if enabled {
        control = control.focusable(true).press_on_return();
    }
    control.child(
        text(label)
            .font(type_::LABEL)
            .color(if enabled { t.text_primary() } else { t.text_muted() }),
    )
}

fn agent_row(agent: &Agent, t: &Tokens, browser_default: &str, has_completion: bool) -> El {
    let is_default = agent.id == browser_default;
    let mut row_el = row()
        .key(format!("agent-row-{}", agent.id))
        .test_id("agent-row")
        .w_full()
        .gap(8.0)
        .center_y()
        .px(12.0)
        .py(8.0)
        .radius(12.0)
        .fill(t.bg_surface())
        .border(1.0, t.border_subtle())
        .child(
            text(agent.name.clone())
                .font(type_::LABEL)
                .color(t.text_primary()),
        )
        .child(
            text(agent.id.clone())
                .font(type_::BODY)
                .color(t.text_muted()),
        );
    if !agent.description.is_empty() {
        row_el = row_el.child(
            text(agent.description.clone())
                .font(type_::BODY)
                .color(t.text_muted()),
        );
    }
    let action = if is_default {
        text(i18n::text(i18n::key("settings.agentsBrowserDefault")))
            .key("agent-browser-default")
            .test_id("agent-browser-default")
            .font(type_::LABEL)
            .color(t.accent())
    } else {
        let id = agent.id.clone();
        action_button(
            t,
            "agent-set-default",
            format!(
                "{} {}",
                i18n::text(i18n::key("settings.agentsUseDefault")),
                agent.name
            ),
            has_completion,
        )
        .on_press(move |s: &mut AgentsState, _tx: &mut rune::Tx| s.set_default(&id))
    };
    row_el.child(action)
}

pub fn view(state: &AgentsState, cx: &mut Cx<AgentsState>) -> El {
    let t = Tokens::resolve(cx.system_dark());
    let p = &state.props;
    let [top, right, bottom, left] = cx.safe_area();
    let mut root = col()
        .w_full()
        .h_full()
        .gap(12.0)
        .pt(16.0 + top)
        .pr(16.0 + right)
        .pb(16.0 + bottom)
        .pl(16.0 + left)
        .fill(t.bg_app())
        .test_id("settings-agents")
        .child(
            col()
                .key("agents-header")
                .gap(4.0)
                .child(
                    text(i18n::text(i18n::key("settings.navAgents")))
                        .key("agents-title")
                        .role("heading")
                        .font(type_::TITLE)
                        .color(t.text_primary()),
                )
                .child(
                    text(i18n::text(i18n::key("settings.agentsDescription")))
                        .font(type_::BODY)
                        .color(t.text_muted()),
                ),
        )
        .child(
            el()
                .key("agents-status")
                .test_id("agents-status")
                .role("status")
                .w_full()
                .child(
                    text(p.announcement.clone())
                        .font(type_::BODY)
                        .color(t.text_muted()),
                ),
        );

    match p.status.as_str() {
        "loading" => {
            root = root.child(
                text(i18n::text(i18n::key("settings.loading")))
                    .key("agents-loading")
                    .font(type_::BODY)
                    .color(t.text_muted()),
            );
        }
        "error" => {
            root = root
                .child(
                    text(i18n::text(i18n::key("settings.agentsLoadFailed")))
                        .key("agents-load-failed")
                        .role("alert")
                        .font(type_::BODY)
                        .color(t.danger()),
                )
                .child(
                    action_button(&t, "agents-retry", i18n::text(i18n::key("approvals.retry")).to_owned(), true)
                        .on_press(|s: &mut AgentsState, _tx: &mut rune::Tx| s.retry()),
                );
        }
        _ if p.agents.is_empty() => {
            root = root.child(
                text(i18n::text(i18n::key("settings.agentsEmpty")))
                    .key("agents-empty")
                    .font(type_::BODY)
                    .color(t.text_muted()),
            );
        }
        _ => {
            for agent in &p.agents {
                root = root.child(agent_row(agent, &t, &p.browser_default, p.has_completion));
            }
        }
    }

    if !p.browser_default.is_empty() {
        let label = if p.current_name.is_empty() {
            i18n::text(i18n::key("settings.agentsClearDefault")).to_owned()
        } else {
            format!(
                "{}: {}",
                i18n::text(i18n::key("settings.agentsClearDefault")),
                p.current_name
            )
        };
        root = root.child(
            action_button(&t, "agent-clear-default", label, true)
                .on_press(|s: &mut AgentsState, _tx: &mut rune::Tx| s.clear_default()),
        );
    }

    root.child(
        text(i18n::text(i18n::key("settings.agentsBrowserDefaultHint")))
            .key("agents-browser-hint")
            .font(type_::BODY)
            .color(t.text_muted()),
    )
    .child(
        text(i18n::text(i18n::key("settings.agentsApprovalsLink")))
            .key("agents-approvals-link")
            .test_id("agents-approvals-link")
            .role("link")
            .focusable(true)
            .press_on_return()
            .font(type_::BODY)
            .color(t.accent())
            .on_press(|s: &mut AgentsState, _tx: &mut rune::Tx| s.emit("open-approvals", "")),
    )
}

/// Native runner for local iteration on the Agents view.
#[cfg(not(target_arch = "wasm32"))]
fn demo_state() -> AgentsState {
    AgentsState::from_props(AgentsProps {
        status: "ready".into(),
        agents: vec![
            Agent { id: "build".into(), name: "Build".into(), description: "Writes code".into() },
            Agent { id: "plan".into(), name: "Plan".into(), description: String::new() },
        ],
        browser_default: "plan".into(),
        has_completion: true,
        current_name: "Plan".into(),
        ..AgentsProps::default()
    })
}

#[cfg(not(target_arch = "wasm32"))]
pub fn run_agents() {
    rune::run(rune::AppSpec::new(
        "OpenChat Agents",
        (390.0, 760.0),
        demo_state,
        view,
    ));
}

#[cfg(test)]
mod tests {
    use super::*;
    use rune::{Env, Runtime};

    const SIZE: (f32, f32) = (390.0, 760.0);
    const DT: f64 = 1.0 / 60.0;

    fn ready_state() -> AgentsState {
        AgentsState::from_props(AgentsProps {
            status: "ready".into(),
            agents: vec![
                Agent { id: "a".into(), name: "Agent A".into(), description: String::new() },
                Agent { id: "b".into(), name: "Agent B".into(), description: String::new() },
            ],
            browser_default: "b".into(),
            has_completion: true,
            current_name: "Agent B".into(),
            ..AgentsProps::default()
        })
    }

    fn app() -> rune::App<AgentsState> {
        rune::App::new(rune::AppSpec::new("OpenChat", SIZE, ready_state, view))
    }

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
    fn props_parse_with_defaults() {
        let parsed = parse_props(
            r#"{"status":"ready","agents":[{"id":"a","name":"A"}],"browserDefault":"a","hasCompletion":true,"currentName":"A"}"#,
        )
        .unwrap();
        assert_eq!(parsed.status, "ready");
        assert_eq!(parsed.agents.len(), 1);
        assert_eq!(parsed.agents[0].name, "A");
        assert_eq!(parsed.browser_default, "a");
        assert!(parsed.has_completion);
        assert_eq!(parsed.current_name, "A");
        assert_eq!(parse_props("{}").unwrap().status, "loading");
        assert!(parse_props("[]").is_err());
    }

    #[test]
    fn view_renders_the_agent_contract() {
        let mut rt: Runtime<AgentsState> = app().headless_runtime(SIZE, Env::new(true, 1.0));
        rt.frame(0.0);
        let tree = rt.accessibility_json();
        for key in [
            "agent-row-a",
            "agent-row-b",
            "agent-set-default",
            "agent-browser-default",
            "agent-clear-default",
            "agents-approvals-link",
        ] {
            assert!(by_key(&tree, key).is_some(), "{key} is in the tree");
        }
    }

    #[test]
    fn presses_report_the_intent() {
        let mut rt: Runtime<AgentsState> = app().headless_runtime(SIZE, Env::new(true, 1.0));
        rt.frame(0.0);
        rt.click("agent-set-default");
        rt.frame(DT);
        assert_eq!(rt.state.last, Some(("set-default".into(), "a".into())));
        rt.click("agent-clear-default");
        rt.frame(DT);
        assert_eq!(rt.state.last, Some(("clear-default".into(), String::new())));
    }
}
