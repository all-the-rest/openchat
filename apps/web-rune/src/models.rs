//! The Models settings sub-view as a Rune island (#165). The host catalogue,
//! the host-wide default and the browser-local completion choice stay in React
//! (`useModelsSettings`); the island renders them and reports intents as
//! `openchat-models-change`.

use rune::rune_json::{self, Value};
use rune::tok::type_;
use rune::{Cx, El, col, el, row, text};
use rune_i18n::Key;

use crate::i18n::{self, Arg};
use crate::theme::Tokens;

/// One catalogue entry, flattened by the host.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Model {
    pub id: String,
    pub name: String,
    pub provider_id: String,
    pub provider_name: String,
    pub status: String,
    pub host_default: bool,
    pub context_limit: i64,
    pub tools: bool,
    pub reasoning: bool,
    pub image: bool,
}

/// Typed props from the React host.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct ModelsProps {
    /// `loading`, `ready` or `error`.
    pub status: String,
    pub models: Vec<Model>,
    /// The browser-local completion choice, empty when none.
    pub browser_default: String,
    /// `loading`, `error`, `unset` or `model` (then `host_default_name`).
    pub host_default: String,
    pub host_default_name: String,
    /// Whether the completion provider is available (buttons disabled if not).
    pub has_completion: bool,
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

fn model(item: &Value) -> Option<Model> {
    let id = item.get("id").and_then(Value::as_str)?.to_owned();
    let capabilities = item.get("capabilities");
    Some(Model {
        name: {
            let name = field(item, "name");
            if name.is_empty() { id.clone() } else { name }
        },
        provider_id: field(item, "providerID"),
        provider_name: field(item, "providerName"),
        status: field(item, "status"),
        host_default: flag(item, "default"),
        context_limit: item.get("contextLimit").and_then(Value::as_i64).unwrap_or(0),
        tools: capabilities.is_some_and(|c| flag(c, "tools")),
        reasoning: capabilities.is_some_and(|c| flag(c, "reasoning")),
        image: capabilities.is_some_and(|c| flag(c, "image")),
        id,
    })
}

/// Decodes the props; unknown fields are ignored, missing ones default.
pub fn parse_props(json: &str) -> Result<ModelsProps, String> {
    let value = rune_json::parse_owned(json).map_err(|err| format!("invalid props JSON: {err}"))?;
    if value.as_object().is_none() {
        return Err("models props must be a JSON object".into());
    }
    Ok(ModelsProps {
        status: match field(&value, "status").as_str() {
            "" => "loading".to_owned(),
            status => status.to_owned(),
        },
        models: value
            .get("models")
            .and_then(Value::as_array)
            .map(|items| items.iter().filter_map(model).collect())
            .unwrap_or_default(),
        browser_default: field(&value, "browserDefault"),
        host_default: match field(&value, "hostDefault").as_str() {
            "" => "loading".to_owned(),
            kind => kind.to_owned(),
        },
        host_default_name: field(&value, "hostDefaultName"),
        has_completion: flag(&value, "hasCompletion"),
        announcement: field(&value, "announcement"),
    })
}

/// Island state: the props plus the intent the user triggered.
pub struct ModelsState {
    pub props: ModelsProps,
    /// `(action, model id)` of the last press, for native tests.
    pub last: Option<(String, String)>,
    #[cfg(target_arch = "wasm32")]
    host: rune::web::IslandHost,
}

impl ModelsState {
    #[cfg(target_arch = "wasm32")]
    pub(crate) fn from_host(host: rune::web::IslandHost, props: ModelsProps) -> Self {
        Self { props, last: None, host }
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn from_props(props: ModelsProps) -> Self {
        Self { props, last: None }
    }

    fn emit(&mut self, action: &str, model: &str) {
        self.last = Some((action.to_owned(), model.to_owned()));
        #[cfg(target_arch = "wasm32")]
        {
            let mut detail = vec![("action".into(), Value::String(action.to_owned()))];
            if !model.is_empty() {
                detail.push(("model".into(), Value::String(model.to_owned())));
            }
            self.host
                .emit_value("openchat-models-change", &Value::Object(detail))
                .ok();
        }
    }

    pub fn set_default(&mut self, model: &str) {
        if self.props.has_completion {
            self.emit("set-default", model);
        }
    }

    pub fn clear_default(&mut self) {
        if self.props.has_completion {
            self.emit("clear-default", "");
        }
    }

    pub fn retry(&mut self) {
        self.emit("retry", "");
    }
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn apply_props(state: &mut ModelsState, props: ModelsProps, tx: &mut rune::Tx) {
    state.props = props;
    tx.invalidate_memos_by_prefix("");
    tx.request_urgent_frame();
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
        .fill(t.bg_surface())
        .border(1.0, t.border_subtle());
    if enabled {
        control = control.focusable(true).press_on_return();
    }
    control.child(
        text(i18n::text(label))
            .font(type_::LABEL)
            .color(if enabled { t.text_primary() } else { t.text_muted() }),
    )
}

fn model_row(model: &Model, t: &Tokens, browser_default: &str, has_completion: bool) -> El {
    let is_browser_default = model.id == browser_default;
    let mut details = row()
        .key(format!("model-details-{}", model.id))
        .w_full()
        .gap(8.0)
        .center_y()
        .child(text(model.name.clone()).font(type_::LABEL).color(t.text_primary()))
        .child(text(model.id.clone()).font(type_::BODY).color(t.text_muted()));
    if model.status == "deprecated" {
        details = details.child(
            text(i18n::text(i18n::key("chat.deprecated")))
                .font(type_::BODY)
                .color(t.text_secondary()),
        );
    } else if model.status == "alpha" || model.status == "beta" {
        details = details.child(
            el()
                .key("model-status")
                .test_id("model-status")
                .child(
                    text(i18n::text(i18n::key(if model.status == "alpha" {
                        "settings.modelStatusAlpha"
                    } else {
                        "settings.modelStatusBeta"
                    })))
                    .font(type_::BODY)
                    .color(t.text_muted()),
                ),
        );
    }
    if model.host_default {
        details = details.child(
            text(i18n::text(i18n::key("settings.modelsHostDefault")))
                .font(type_::BODY)
                .color(t.text_secondary()),
        );
    }

    let mut meta = row()
        .key(format!("model-meta-{}", model.id))
        .w_full()
        .gap(12.0)
        .center_y();
    if model.context_limit > 0 {
        meta = meta.child(
            el()
                .key("model-context")
                .test_id("model-context")
                .child(
                    text(i18n::format(
                        i18n::key("chat.contextWindow"),
                        &[("tokens", Arg::Int(model.context_limit))],
                    ))
                    .font(type_::BODY)
                    .color(t.text_muted()),
                ),
        );
    }
    for (on, key) in [
        (model.tools, "chat.capabilityTools"),
        (model.reasoning, "chat.capabilityReasoning"),
        (model.image, "chat.capabilityImage"),
    ] {
        if on {
            meta = meta.child(
                text(i18n::text(i18n::key(key)))
                    .font(type_::BODY)
                    .color(t.text_muted()),
            );
        }
    }

    let action = if is_browser_default {
        text(i18n::text(i18n::key("settings.modelsBrowserDefault")))
            .key("model-browser-default")
            .test_id("model-browser-default")
            .font(type_::LABEL)
            .color(t.accent())
    } else {
        let id = model.id.clone();
        button(
            t,
            "model-set-default",
            i18n::key("settings.modelsUseDefault"),
            has_completion,
        )
        .on_press(move |s: &mut ModelsState, _tx: &mut rune::Tx| s.set_default(&id))
    };

    col()
        .key(format!("model-{}", model.id))
        .test_id("model-row")
        .w_full()
        .gap(4.0)
        .px(12.0)
        .py(8.0)
        .radius(12.0)
        .fill(t.bg_surface())
        .border(1.0, t.border_subtle())
        .child(details)
        .child(meta)
        .child(action)
}

fn provider_sections(state: &ModelsState, t: &Tokens) -> Vec<El> {
    let mut groups: Vec<(&str, &str, Vec<&Model>)> = Vec::new();
    for model in &state.props.models {
        match groups.iter_mut().find(|group| group.0 == model.provider_id) {
            Some(group) => group.2.push(model),
            None => groups.push((&model.provider_id, &model.provider_name, vec![model])),
        }
    }
    groups
        .into_iter()
        .map(|(provider_id, provider_name, entries)| {
            let mut section = col()
                .key(format!("provider-{provider_id}"))
                .w_full()
                .gap(8.0)
                .child(
                    text(provider_name.to_owned())
                        .key(format!("provider-heading-{provider_id}"))
                        .role("heading")
                        .font(type_::TITLE)
                        .color(t.text_secondary()),
                );
            for model in entries {
                section = section.child(model_row(
                    model,
                    t,
                    &state.props.browser_default,
                    state.props.has_completion,
                ));
            }
            section
        })
        .collect()
}

pub fn view(state: &ModelsState, cx: &mut Cx<ModelsState>) -> El {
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
        .test_id("settings-models")
        .child(
            col()
                .key("models-header")
                .gap(4.0)
                .child(
                    text(i18n::text(i18n::key("settings.navModels")))
                        .key("models-title")
                        .role("heading")
                        .font(type_::TITLE)
                        .color(t.text_primary()),
                )
                .child(
                    text(i18n::text(i18n::key("settings.modelsDescription")))
                        .font(type_::BODY)
                        .color(t.text_muted()),
                ),
        )
        .child(
            el()
                .key("models-status")
                .test_id("models-status")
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
                    .key("models-loading")
                    .font(type_::BODY)
                    .color(t.text_muted()),
            );
        }
        "error" => {
            root = root
                .child(
                    text(i18n::text(i18n::key("settings.modelsLoadFailed")))
                        .key("models-load-failed")
                        .font(type_::BODY)
                        .color(t.danger()),
                )
                .child(
                    button(&t, "models-retry", i18n::key("approvals.retry"), true)
                        .on_press(|s: &mut ModelsState, _tx: &mut rune::Tx| s.retry()),
                );
        }
        _ if p.models.is_empty() => {
            root = root.child(
                text(i18n::text(i18n::key("settings.modelsEmpty")))
                    .key("models-empty")
                    .font(type_::BODY)
                    .color(t.text_muted()),
            );
        }
        _ => {
            for section in provider_sections(state, &t) {
                root = root.child(section);
            }
            if !p.browser_default.is_empty() {
                root = root.child(
                    button(&t, "model-clear-default", i18n::key("settings.modelsClearDefault"), p.has_completion)
                        .on_press(|s: &mut ModelsState, _tx: &mut rune::Tx| s.clear_default()),
                );
            }
            root = root.child(
                text(i18n::text(i18n::key("settings.modelsBrowserDefaultHint")))
                    .key("models-browser-hint")
                    .font(type_::BODY)
                    .color(t.text_muted()),
            );
        }
    }

    root = root.child(
        col()
            .key("host-default")
            .test_id("host-default")
            .w_full()
            .gap(4.0)
            .child(
                text(i18n::text(i18n::key("settings.hostDefault")))
                    .key("host-default-title")
                    .role("heading")
                    .font(type_::TITLE)
                    .color(t.text_secondary()),
            )
            .child(
                el()
                    .key("host-default-model")
                    .test_id("host-default-model")
                    .child(
                        text(match p.host_default.as_str() {
                            "model" => p.host_default_name.clone(),
                            "error" => i18n::text(i18n::key("settings.hostDefaultUnavailable")).to_owned(),
                            "unset" => i18n::text(i18n::key("settings.hostDefaultUnset")).to_owned(),
                            _ => i18n::text(i18n::key("settings.loading")).to_owned(),
                        })
                        .font(type_::BODY)
                        .color(t.text_primary()),
                    ),
            )
            .child(
                text(i18n::text(i18n::key("settings.hostDefaultHint")))
                    .font(type_::BODY)
                    .color(t.text_muted()),
            ),
    );

    root
}

/// Native runner for local iteration on the Models view.
#[cfg(not(target_arch = "wasm32"))]
fn demo_state() -> ModelsState {
    ModelsState::from_props(ModelsProps {
        status: "ready".into(),
        models: vec![
            Model {
                id: "claude-sonnet".into(),
                name: "Claude Sonnet".into(),
                provider_id: "anthropic".into(),
                provider_name: "Anthropic".into(),
                status: "beta".into(),
                host_default: true,
                context_limit: 200_000,
                tools: true,
                reasoning: true,
                image: false,
            },
            Model {
                id: "gpt-mini".into(),
                name: "GPT Mini".into(),
                provider_id: "openai".into(),
                provider_name: "OpenAI".into(),
                status: "deprecated".into(),
                host_default: false,
                context_limit: 0,
                tools: true,
                reasoning: false,
                image: true,
            },
        ],
        browser_default: "gpt-mini".into(),
        host_default: "model".into(),
        host_default_name: "Claude Sonnet".into(),
        has_completion: true,
        announcement: String::new(),
    })
}

#[cfg(not(target_arch = "wasm32"))]
pub fn run_models() {
    rune::run(rune::AppSpec::new(
        "OpenChat Models",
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

    fn ready_state() -> ModelsState {
        ModelsState::from_props(ModelsProps {
            status: "ready".into(),
            models: vec![
                Model {
                    id: "a".into(),
                    name: "Model A".into(),
                    provider_id: "p1".into(),
                    provider_name: "Provider One".into(),
                    status: "beta".into(),
                    context_limit: 100_000,
                    tools: true,
                    ..Model::default()
                },
                Model {
                    id: "b".into(),
                    name: "Model B".into(),
                    provider_id: "p1".into(),
                    provider_name: "Provider One".into(),
                    status: "deprecated".into(),
                    ..Model::default()
                },
            ],
            browser_default: "b".into(),
            host_default: "unset".into(),
            has_completion: true,
            ..ModelsProps::default()
        })
    }

    fn app() -> rune::App<ModelsState> {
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
            r#"{"status":"ready","models":[{"id":"m","providerID":"p","contextLimit":1000,"capabilities":{"tools":true}}],"browserDefault":"m"}"#,
        )
        .unwrap();
        assert_eq!(parsed.status, "ready");
        assert_eq!(parsed.models.len(), 1);
        assert_eq!(parsed.models[0].name, "m");
        assert!(parsed.models[0].tools);
        assert!(!parsed.models[0].reasoning);
        assert_eq!(parsed.browser_default, "m");
        assert_eq!(parsed.host_default, "loading");
        assert_eq!(parse_props("{}").unwrap().status, "loading");
        assert!(parse_props("[]").is_err());
    }

    #[test]
    fn groups_by_provider_and_renders_rows() {
        let mut rt: Runtime<ModelsState> = app().headless_runtime(SIZE, Env::new(true, 1.0));
        rt.frame(0.0);
        let tree = rt.accessibility_json();
        assert!(by_key(&tree, "provider-p1").is_some());
        assert!(by_key(&tree, "model-a").is_some());
        assert!(by_key(&tree, "model-b").is_some());
        let a = by_key(&tree, "model-a").unwrap();
        assert!(a.to_string().contains("Model A"));
        assert!(a.to_string().contains("Context window"));
        assert!(by_key(&tree, "model-context").is_some());
        assert!(by_key(&tree, "model-status").is_some());
        // The browser default row shows the marker, not a set button.
        assert!(by_key(&tree, "model-browser-default").is_some());
        assert!(by_key(&tree, "model-set-default").is_some());
    }

    #[test]
    fn presses_report_the_intent() {
        let mut rt: Runtime<ModelsState> = app().headless_runtime(SIZE, Env::new(true, 1.0));
        rt.frame(0.0);
        rt.click("model-set-default");
        rt.frame(DT);
        assert_eq!(rt.state.last, Some(("set-default".into(), "a".into())));
        rt.click("model-clear-default");
        rt.frame(DT);
        assert_eq!(rt.state.last, Some(("clear-default".into(), String::new())));
    }
}
