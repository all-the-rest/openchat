//! The Agents instructions editor as a Rune island (#165). The catalogue, the
//! load, the save round-trip and the focus lifecycle stay in React
//! (`useAgentInstructions`); the island renders the state and reports intents
//! as `openchat-instructions-change`. `/settings/agents` stays React-owned.

use rune::rune_json::{self, Value};
use rune::tok::type_;
use rune::{Cx, El, TextEdit, TextStyle, col, el, row, text, text_input};
use rune_i18n::Key;

use crate::i18n::{self, Arg};
use crate::theme::Tokens;

/// One agent from the host catalogue.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Agent {
    pub id: String,
    pub name: String,
}

/// Typed props from the React host.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct InstructionsProps {
    pub agents: Vec<Agent>,
    /// The catalogue request settled (React's `agents !== null`).
    pub agents_loaded: bool,
    pub agent_id: String,
    /// The stored instructions; `None` while loading.
    pub loaded: Option<String>,
    pub unsupported: bool,
    pub agents_failed: bool,
    pub load_failed: bool,
    pub save_failed: bool,
    /// Seconds to wait after a 429, `0` when none.
    pub retry_after: i64,
    pub saved: bool,
    pub saved_stale: bool,
    pub busy: bool,
    /// Bumped by the host whenever the stored text is (re)applied.
    pub revision: i64,
    pub max_chars: i64,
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

fn number(value: &Value, name: &str) -> i64 {
    value.get(name).and_then(Value::as_i64).unwrap_or(0)
}

fn agent(item: &Value) -> Option<Agent> {
    let id = item.get("id").and_then(Value::as_str)?.to_owned();
    Some(Agent {
        name: item
            .get("name")
            .and_then(Value::as_str)
            .map(str::to_owned)
            .unwrap_or_else(|| id.clone()),
        id,
    })
}

pub fn parse_props(raw: &str) -> Result<InstructionsProps, String> {
    let value: Value = rune_json::parse_owned(raw).map_err(|err| err.to_string())?;
    if !matches!(value, Value::Object(_)) {
        return Err("instructions props must be an object".into());
    }
    let agents = value
        .get("agents")
        .and_then(Value::as_array)
        .map(|items| items.iter().filter_map(agent).collect())
        .unwrap_or_default();
    Ok(InstructionsProps {
        agents_loaded: flag(&value, "agentsLoaded"),
        agents,
        agent_id: field(&value, "agentId"),
        loaded: value
            .get("loaded")
            .and_then(Value::as_str)
            .map(str::to_owned),
        unsupported: flag(&value, "unsupported"),
        agents_failed: flag(&value, "agentsFailed"),
        load_failed: flag(&value, "loadFailed"),
        save_failed: flag(&value, "saveFailed"),
        retry_after: number(&value, "retryAfter"),
        saved: flag(&value, "saved"),
        saved_stale: flag(&value, "savedStale"),
        busy: flag(&value, "busy"),
        revision: number(&value, "revision"),
        max_chars: number(&value, "maxChars"),
    })
}

pub struct InstructionsState {
    pub props: InstructionsProps,
    /// The draft; the runtime owns it while the field has focus, so no
    /// per-keystroke round-trip to React is needed.
    pub edit: TextEdit,
    /// The host revision the draft was seeded from (read in `apply_props`).
    #[cfg_attr(not(target_arch = "wasm32"), allow(dead_code))]
    seeded: i64,
    /// `(action, payload)` of the last press, for native tests.
    pub last: Option<(String, String)>,
    #[cfg(target_arch = "wasm32")]
    host: rune::web::IslandHost,
}

impl InstructionsState {
    /// The draft seeded from the stored text.
    fn seeded_edit(loaded: &Option<String>) -> TextEdit {
        let mut edit = TextEdit::new("");
        if let Some(text) = loaded {
            edit.replace_text(text.clone());
        }
        edit
    }

    #[cfg(target_arch = "wasm32")]
    pub(crate) fn from_host(host: rune::web::IslandHost, props: InstructionsProps) -> Self {
        Self {
            edit: Self::seeded_edit(&props.loaded),
            seeded: props.revision,
            props,
            last: None,
            host,
        }
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn from_props(props: InstructionsProps) -> Self {
        Self {
            edit: Self::seeded_edit(&props.loaded),
            seeded: props.revision,
            props,
            last: None,
        }
    }

    fn emit(&mut self, action: &str, payload: &str) {
        self.last = Some((action.to_owned(), payload.to_owned()));
        #[cfg(target_arch = "wasm32")]
        {
            // The value is always carried: a cleared draft saves as "".
            let detail = vec![
                ("action".into(), Value::String(action.to_owned())),
                ("value".into(), Value::String(payload.to_owned())),
            ];
            self.host
                .emit_value("openchat-instructions-change", &Value::Object(detail))
                .ok();
        }
    }

    pub fn select_agent(&mut self, id: &str) {
        if self.props.agent_id != id && !self.props.busy {
            self.emit("select-agent", id);
        }
    }

    pub fn dirty(&self) -> bool {
        match &self.props.loaded {
            Some(loaded) => self.edit.text != *loaded,
            None => false,
        }
    }

    pub fn over_limit(&self) -> bool {
        // A non-positive max means the host sent none: unbounded.
        if self.props.max_chars <= 0 {
            return false;
        }
        let max = usize::try_from(self.props.max_chars).unwrap_or(usize::MAX);
        self.edit.text.chars().count() > max
    }

    pub fn can_save(&self) -> bool {
        !self.props.busy
            && self.dirty()
            && !self.over_limit()
            && !self.props.agent_id.is_empty()
    }

    pub fn save(&mut self) {
        if !self.can_save() {
            return;
        }
        let draft = self.edit.text.clone();
        self.emit("save", &draft);
    }

    pub fn cancel(&mut self) {
        if self.props.busy || !self.dirty() {
            return;
        }
        self.emit("cancel", "");
    }

    pub fn retry(&mut self) {
        self.emit("retry", "");
    }
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn apply_props(state: &mut InstructionsState, props: InstructionsProps, tx: &mut rune::Tx) {
    // A new stored text arrives after a load, a save or a cancel: reseed the
    // draft so the island keeps showing what the host actually stored.
    if props.revision != state.seeded {
        state.seeded = props.revision;
        state.edit.replace_text(props.loaded.clone().unwrap_or_default());
    }
    state.props = props;
    tx.invalidate_memos_by_prefix("");
    tx.request_urgent_frame();
}

fn chip(t: &Tokens, agent: &Agent, checked: bool) -> El {
    let id = agent.id.clone();
    let test_id = format!("instructions-agent-{}", agent.id);
    el()
        .key(test_id.clone())
        .test_id(&test_id)
        .role("radio")
        .label(agent.name.clone())
        .checked(checked)
        .px(10.0)
        .py(6.0)
        .radius(999.0)
        .fill(if checked { t.accent() } else { t.bg_app() })
        .border(1.0, if checked { t.accent() } else { t.border_subtle() })
        .focusable(true)
        .press_on_return()
        .on_press(move |s: &mut InstructionsState, _tx: &mut rune::Tx| s.select_agent(&id))
        .child(
            text(agent.name.clone())
                .font(type_::BODY)
                .color(if checked {
                    t.text_inverse()
                } else {
                    t.text_primary()
                }),
        )
}

fn button(t: &Tokens, test_id: &str, label: Key, enabled: bool) -> El {
    let mut control = el()
        .key(test_id)
        .test_id(test_id)
        .role("button")
        .label(i18n::text(label))
        .px(12.0)
        .py(6.0)
        .radius(8.0)
        .fill(if enabled { t.accent() } else { t.bg_hover() })
        .border(1.0, t.border_subtle());
    if enabled {
        control = control.focusable(true).press_on_return();
    } else {
        control = control.disabled(true);
    }
    control.child(
        text(i18n::text(label))
            .font(type_::LABEL)
            .color(if enabled {
                t.text_inverse()
            } else {
                t.text_muted()
            }),
    )
}

pub fn view(state: &InstructionsState, cx: &mut Cx<InstructionsState>) -> El {
    let t = Tokens::resolve(cx.system_dark());
    let p = &state.props;
    let [top, right, bottom, left] = cx.safe_area();
    let mut root = col()
        .w_full()
        .h_full()
        .gap(8.0)
        .pt(16.0 + top)
        .pr(16.0 + right)
        .pb(16.0 + bottom)
        .pl(16.0 + left)
        .fill(t.bg_app())
        .test_id("instructions-editor")
        .child(
            text(i18n::format(
                i18n::key("settings.instructionsLabel"),
                &[(
                    "agent",
                    Arg::Text(if p.agent_id.is_empty() { "…" } else { &p.agent_id }),
                )],
            ))
            .key("instructions-heading")
            .role("heading")
            .font(type_::TITLE)
            .color(t.text_primary()),
        )
        .child(
            text(i18n::text(i18n::key("settings.instructionsHint")))
                .font(type_::BODY)
                .color(t.text_muted()),
        )
        .child(
            text("")
                .key("instructions-status")
                .test_id("instructions-status")
                .role("status")
                .font(type_::BODY)
                .color(t.text_muted()),
        );

    if !p.agents.is_empty() {
        let mut chips = row().key("instructions-agents").gap(8.0).flex_wrap();
        for item in &p.agents {
            chips = chips.child(chip(&t, item, item.id == p.agent_id));
        }
        root = root.child(chips);
    }

    if p.unsupported {
        root = root.child(
            text(i18n::text(i18n::key("settings.instructionsUnsupported")))
                .key("instructions-unsupported")
                .test_id("instructions-unsupported")
                .font(type_::BODY)
                .color(t.text_muted()),
        );
    } else if p.agents_failed || p.load_failed {
        root = root.child(
            text(i18n::text(i18n::key("settings.instructionsLoadFailed")))
                .key("instructions-load-failed")
                .test_id("instructions-load-failed")
                .role("alert")
                .font(type_::BODY)
                .color(t.danger()),
        )
        .child(
            button(&t, "instructions-retry", i18n::key("approvals.retry"), true)
                .on_press(|s: &mut InstructionsState, _tx: &mut rune::Tx| s.retry()),
        );
    } else if p.agents_loaded && p.agents.is_empty() {
        root = root.child(
            text(i18n::text(i18n::key("settings.instructionsNoAgents")))
                .key("instructions-no-agents")
                .test_id("instructions-no-agents")
                .font(type_::BODY)
                .color(t.text_muted()),
        );
    } else if p.loaded.is_none() {
        root = root.child(
            text(i18n::text(i18n::key("settings.loading")))
                .key("instructions-loading")
                .font(type_::BODY)
                .color(t.text_muted()),
        );
    } else {
        let mut editor = text_input(&state.edit, TextStyle::new(14.0, 400.0))
            .key("instructions-text")
            .test_id("instructions-text")
            .label(i18n::format(
                i18n::key("settings.instructionsLabel"),
                &[("agent", Arg::Text(&p.agent_id))],
            ))
            .on_edit(|s: &mut InstructionsState| &mut s.edit)
            .w_full()
            .min_h(120.0)
            .px(8.0)
            .py(6.0)
            .radius(8.0)
            .fill(t.bg_surface())
            .border(1.0, t.border_subtle());
        if p.busy {
            editor = editor.disabled(true);
        }
        let count = state.edit.text.chars().count();
        root = root
            .child(editor)
            .child(
                text(format!("{count} / {}", p.max_chars))
                    .key("instructions-count")
                    .test_id("instructions-count")
                    .font(type_::BODY)
                    .color(t.text_muted()),
            );
        if state.over_limit() {
            root = root.child(
                text(i18n::text(i18n::key("settings.instructionsTooLong")))
                    .key("instructions-too-long")
                    .test_id("instructions-too-long")
                    .role("alert")
                    .font(type_::BODY)
                    .color(t.danger()),
            );
        }
        if p.save_failed {
            let message = if p.retry_after > 0 {
                i18n::format(
                    i18n::key("api.tooManySeconds"),
                    &[("seconds", Arg::Int(p.retry_after))],
                )
            } else {
                i18n::text(i18n::key("settings.instructionsFailed")).to_owned()
            };
            root = root.child(
                text(message)
                    .key("instructions-save-failed")
                    .test_id("instructions-save-failed")
                    .role("alert")
                    .font(type_::BODY)
                    .color(t.danger()),
            );
        }
        if p.saved_stale && !state.dirty() {
            root = root.child(
                text(i18n::text(i18n::key("settings.instructionsSavedStale")))
                    .key("instructions-saved-stale")
                    .test_id("instructions-saved-stale")
                    .role("status")
                    .font(type_::BODY)
                    .color(t.text_muted()),
            );
        }
        if p.saved && !state.dirty() {
            root = root.child(
                text(i18n::text(i18n::key("settings.instructionsSaved")))
                    .key("instructions-saved")
                    .test_id("instructions-saved")
                    .role("status")
                    .font(type_::BODY)
                    .color(t.success()),
            );
        }
        let save = button(&t, "instructions-save", i18n::key("settings.instructionsSave"), state.can_save());
        let save = if state.can_save() {
            save.on_press(|s: &mut InstructionsState, _tx: &mut rune::Tx| s.save())
        } else {
            save
        };
        let cancel_enabled = !p.busy && state.dirty();
        let cancel = button(&t, "instructions-cancel", i18n::key("settings.instructionsCancel"), cancel_enabled);
        let cancel = if cancel_enabled {
            cancel.on_press(|s: &mut InstructionsState, _tx: &mut rune::Tx| s.cancel())
        } else {
            cancel
        };
        root = root.child(row().key("instructions-actions").gap(8.0).child(save).child(cancel));
    }
    root
}

#[cfg(not(target_arch = "wasm32"))]
fn demo_state() -> InstructionsState {
    InstructionsState::from_props(InstructionsProps {
        agents: vec![
            Agent {
                id: "build".into(),
                name: "Build".into(),
            },
            Agent {
                id: "plan".into(),
                name: "Plan".into(),
            },
        ],
        agents_loaded: true,
        agent_id: "build".into(),
        loaded: Some("Prefer small, verified changes.".into()),
        max_chars: 8000,
        ..InstructionsProps::default()
    })
}

#[cfg(not(target_arch = "wasm32"))]
pub fn run_instructions() {
    rune::run(rune::AppSpec::new(
        "OpenChat Instructions",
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

    fn ready_state() -> InstructionsState {
        InstructionsState::from_props(InstructionsProps {
            agents: vec![Agent {
                id: "build".into(),
                name: "Build".into(),
            }],
            agent_id: "build".into(),
            loaded: Some("hello".into()),
            max_chars: 8000,
            ..InstructionsProps::default()
        })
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
            r#"{"agents":[{"id":"a","name":"A"}],"agentId":"a","loaded":"text","saveFailed":true,"retryAfter":30,"maxChars":8000}"#,
        )
        .unwrap();
        assert_eq!(parsed.agents.len(), 1);
        assert_eq!(parsed.agents[0].name, "A");
        assert_eq!(parsed.agent_id, "a");
        assert_eq!(parsed.loaded.as_deref(), Some("text"));
        assert!(parsed.save_failed);
        assert_eq!(parsed.retry_after, 30);
        assert_eq!(parsed.max_chars, 8000);
        // A missing name falls back to the id.
        let fallback = parse_props(r#"{"agents":[{"id":"x"}]}"#).unwrap();
        assert_eq!(fallback.agents[0].name, "x");
        assert_eq!(parse_props("{}").unwrap(), InstructionsProps::default());
        assert!(parse_props("[]").is_err());
    }

    #[test]
    fn view_renders_the_editor_contract() {
        let mut rt: Runtime<InstructionsState> = rune::App::new(rune::AppSpec::new(
            "OpenChat",
            SIZE,
            ready_state,
            view,
        ))
        .headless_runtime(SIZE, Env::new(true, 1.0));
        rt.frame(0.0);
        let tree = rt.accessibility_json();
        for key in [
            "instructions-heading",
            "instructions-status",
            "instructions-agent-build",
            "instructions-text",
            "instructions-count",
            "instructions-save",
            "instructions-cancel",
        ] {
            assert!(by_key(&tree, key).is_some(), "{key} is in the tree");
        }
    }

    #[test]
    fn save_needs_a_dirty_draft_and_cancel_reverts() {
        let state = || InstructionsState::from_props(InstructionsProps {
            agents: vec![Agent {
                id: "build".into(),
                name: "Build".into(),
            }],
            agent_id: "build".into(),
            loaded: Some("hello".into()),
            max_chars: 8000,
            ..InstructionsProps::default()
        });
        let mut rt: Runtime<InstructionsState> =
            rune::App::new(rune::AppSpec::new("OpenChat", SIZE, state, view))
                .headless_runtime(SIZE, Env::new(true, 1.0));
        rt.frame(0.0);
        // Nothing dirty yet: the save button is hard-disabled.
        rt.click("instructions-save");
        rt.frame(DT);
        assert_eq!(rt.state.last, None);
        rt.state.edit.replace_text("hello world");
        rt.frame(DT);
        rt.click("instructions-save");
        rt.frame(DT);
        assert_eq!(rt.state.last, Some(("save".into(), "hello world".into())));
        rt.click("instructions-cancel");
        rt.frame(DT);
        assert_eq!(rt.state.last, Some(("cancel".into(), String::new())));
    }

    #[test]
    fn over_limit_blocks_the_save() {
        let mut rt: Runtime<InstructionsState> = rune::App::new(rune::AppSpec::new(
            "OpenChat",
            SIZE,
            || InstructionsState::from_props(InstructionsProps {
                agents: vec![Agent {
                    id: "build".into(),
                    name: "Build".into(),
                }],
                agent_id: "build".into(),
                loaded: Some("ok".into()),
                max_chars: 4,
                ..InstructionsProps::default()
            }),
            view,
        ))
        .headless_runtime(SIZE, Env::new(true, 1.0));
        rt.frame(0.0);
        rt.state.edit.replace_text("too long");
        rt.frame(DT);
        rt.click("instructions-save");
        rt.frame(DT);
        assert_eq!(rt.state.last, None, "an over-limit draft never saves");
    }

    #[test]
    fn failed_load_offers_retry() {
        let mut rt: Runtime<InstructionsState> = rune::App::new(rune::AppSpec::new(
            "OpenChat",
            SIZE,
            || InstructionsState::from_props(InstructionsProps {
                agents: vec![Agent {
                    id: "build".into(),
                    name: "Build".into(),
                }],
                agent_id: "build".into(),
                load_failed: true,
                max_chars: 8000,
                ..InstructionsProps::default()
            }),
            view,
        ))
        .headless_runtime(SIZE, Env::new(true, 1.0));
        rt.frame(0.0);
        rt.click("instructions-retry");
        rt.frame(DT);
        assert_eq!(rt.state.last, Some(("retry".into(), String::new())));
    }
}
