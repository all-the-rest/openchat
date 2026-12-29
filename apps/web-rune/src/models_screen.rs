//! M1 Models settings. Catalogue and read-only host default settle independently.
//! Only the browser completion choice is writable.

use crate::{
    app::AppState,
    components::{
        button::{ButtonVariant, button},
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

const STATUS: &str = "models-status";
const HEADING: &str = "settings-section-models";
const BODY: TextStyle = TextStyle::new(14., 400.).lh(20.);
const SMALL: TextStyle = TextStyle::new(12., 400.).lh(17.);

#[derive(Debug, PartialEq)]
pub struct ModelEntry {
    pub(crate) id: String,
    pub(crate) name: String,
    provider_id: String,
    provider_name: String,
    context_limit: u64,
    status: String,
    pub(crate) default: bool,
    tools: bool,
    pub(crate) reasoning: bool,
    pub(crate) variants: Vec<String>,
    image: bool,
}

impl ModelEntry {
    fn context(&self) -> String {
        format!("{} {} ({})", self.provider_name, self.name, self.id)
    }
}

// Reject a malformed identity rather than offering an ambiguous action;
// unreported/invalid metadata behaves like an absent badge.
fn entry(v: &Value) -> Option<ModelEntry> {
    let cap = |key: &str| v["capabilities"][key].as_bool().unwrap_or(false);
    Some(ModelEntry {
        id: v.get("id")?.as_str()?.into(),
        name: v.get("name")?.as_str()?.into(),
        provider_id: v.get("providerID")?.as_str()?.into(),
        provider_name: v.get("providerName")?.as_str()?.into(),
        context_limit: v["contextLimit"].as_u64().unwrap_or_default(),
        status: v["status"].as_str().unwrap_or("active").into(),
        default: v["default"].as_bool().unwrap_or(false),
        tools: cap("tools"),
        reasoning: cap("reasoning"),
        variants: v["variants"].as_array().unwrap_or_default().iter()
            .filter_map(|v| v.as_str().map(str::to_owned)).collect(),
        image: cap("image"),
    })
}

fn response(status: u16, body: &str) -> Option<Value> {
    if !(200..300).contains(&status) {
        return None;
    }
    rune_json::parse_owned(body).ok()
}

pub fn models_from(status: u16, body: &str) -> Option<Vec<ModelEntry>> {
    let v = response(status, body)?;
    // client.unwrapList also returns [] for other valid JSON envelopes.
    v.as_array()
        .or_else(|| v.get("models")?.as_array())
        .unwrap_or_default()
        .iter()
        .map(entry)
        .collect()
}

pub fn host_default_from(status: u16, body: &str) -> Option<Option<ModelEntry>> {
    match response(status, body)?.get("model")? {
        Value::Null => Some(None),
        model => entry(model).map(Some),
    }
}

fn providers_groups(models: &[ModelEntry]) -> Vec<(&str, &str, Vec<usize>)> {
    let mut groups: Vec<(&str, &str, Vec<usize>)> = Vec::new();
    for (index, m) in models.iter().enumerate() {
        if let Some(group) = groups.iter_mut().find(|g| g.0 == m.provider_id) {
            group.2.push(index);
        } else {
            groups.push((&m.provider_id, &m.provider_name, vec![index]));
        }
    }
    groups
}

#[derive(Default, Debug, PartialEq)]
pub struct CompletionChoice {
    pub(crate) model: Option<String>,
    pub(crate) variant: Option<String>,
    pub(crate) agent: Option<String>,
}

impl CompletionChoice {
    fn select_model(&mut self, model: Option<String>, latest: Result<Option<String>, String>) {
        // Another tab may have changed or cleared the agent since catalogue load.
        // Only a refused read leaves the cached agent authoritative.
        if let Ok(raw) = latest {
            self.agent = completion_from(raw.as_deref()).agent;
        }
        self.set_model(model);
    }

    fn set_model(&mut self, model: Option<String>) {
        self.model = model;
        self.variant = None;
    }
}

/// Plain storage key only: the bridge host's storage is `scopedStorage`,
/// which already applies the account namespace (`bridge-host.ts` default),
/// so any Rust-side prefix would double-scope and miss React's choice.
pub const COMPLETION_KEY: &str = "openchat.completion";

pub fn completion_from(raw: Option<&str>) -> CompletionChoice {
    let v = raw.and_then(|s| rune_json::parse_owned(s).ok());
    let field = |k: &str| {
        let s = v.as_ref()?.get(k)?.as_str()?;
        (!s.is_empty()).then(|| s.to_owned())
    };
    CompletionChoice {
        model: field("model"),
        variant: field("variant"),
        agent: field("agent"),
    }
}

pub fn completion_to_json(c: &CompletionChoice) -> String {
    let field = |v: &Option<String>| v.clone().map(Value::String).unwrap_or(Value::Null);
    rune_json::to_string(&Value::Object(vec![
        ("model".into(), field(&c.model)),
        ("variant".into(), field(&c.variant)),
        ("agent".into(), field(&c.agent)),
    ]))
    .expect("only strings and nulls")
}

fn format_tokens(n: u64, locale: &str) -> String {
    let digits = n.to_string();
    let mut result = String::new();
    for (i, c) in digits.chars().enumerate() {
        if i > 0 && (digits.len() - i).is_multiple_of(3) {
            result.push(if locale == "de" { '.' } else { ',' });
        }
        result.push(c);
    }
    result
}

#[derive(Default, PartialEq, Debug)]
enum Load {
    #[default]
    Loading,
    Ready,
    Error,
}
#[derive(Default)]
enum HostDefault {
    #[default]
    Loading,
    Unset,
    Unavailable,
    Model(ModelEntry),
}

#[derive(Default)]
pub struct ModelsState {
    load: Load,
    models: Vec<ModelEntry>,
    host_default: HostDefault,
    choice: CompletionChoice,
    announcement: String,
    visit: u64,
    request: u64,
    /// True when the in-memory choice could not be persisted (storage
    /// refused): the tab choice stays authoritative for this visit.
    unsaved: bool,
}

impl ModelsState {
    pub(crate) fn enter(&mut self) {
        self.visit += 1;
        self.request += 1;
        self.models.clear();
        self.load = Load::Loading;
        self.host_default = HostDefault::Loading;
        self.announcement.clear();
    }

    /// Re-reads the persisted choice (bridge storage applies the account
    /// scope host-side) unless this visit holds an unpersisted choice.
    #[cfg(any(test, target_arch = "wasm32"))]
    fn refresh_choice(&mut self) {
        if self.unsaved {
            return;
        }
        let raw = crate::bridge::storage_get(COMPLETION_KEY).ok().flatten();
        self.choice = completion_from(raw.as_deref());
    }

    fn choose(&mut self, index: Option<usize>, tx: &mut Tx) {
        tx.focus(STATUS, false);
        let model = index.map(|i| &self.models[i]);
        self.choice.select_model(
            model.map(|m| m.id.clone()),
            crate::bridge::storage_get(COMPLETION_KEY),
        );
        self.announcement = match model {
            Some(m) => interpolate("settings.modelsDefaultSet", "model", &m.name),
            None => t("settings.modelsDefaultCleared").into(),
        };
        // React writeCompletion swallows storage refusal. The in-memory
        // setter cannot throw, so focus stays parked even on refusal.
        self.unsaved =
            crate::bridge::storage_set(COMPLETION_KEY, &completion_to_json(&self.choice)).is_err();
    }
}

fn retry(state: &mut AppState, tx: &mut Tx) {
    tx.focus(STATUS, false);
    state.models.load = Load::Loading;
    state.models.request += 1;
    #[cfg(target_arch = "wasm32")]
    spawn_catalogue(state, true);
}

#[cfg(any(test, target_arch = "wasm32"))]
fn settle_retry_focus(tx: &mut Tx, load: &Load) {
    if matches!(tx.focused(), None | Some(STATUS)) {
        let target = if *load == Load::Error {
            "models-retry"
        } else {
            HEADING
        };
        tx.focus(target, false);
    }
}

#[cfg(target_arch = "wasm32")]
fn on_models(state: &AppState) -> bool {
    use crate::app_router::{Route, SettingsSection};
    matches!(state.route, Route::Settings(SettingsSection::Models))
}

#[cfg(target_arch = "wasm32")]
async fn get<T>(url: &str, parse: fn(u16, &str) -> Option<T>) -> Option<T> {
    let r = crate::bridge::fetch(&crate::bridge::FetchRequest {
        method: "GET".into(),
        url: url.into(),
        body: None,
    })
    .await
    .ok()?;
    parse(r.status, &r.body)
}

#[cfg(target_arch = "wasm32")]
fn spawn_catalogue(state: &AppState, retrying: bool) {
    let Some(handle) = state.handle.clone() else {
        return;
    };
    let request = state.models.request;
    wasm_bindgen_futures::spawn_local(async move {
        let entries = get("/api/models", models_from).await;
        handle.update_if(move |state, tx| {
            if !on_models(state) || state.models.request != request {
                return false;
            }
            state.models.load = if let Some(entries) = entries {
                state.models.models = entries;
                Load::Ready
            } else {
                Load::Error
            };
            state.models.refresh_choice();
            if retrying {
                settle_retry_focus(tx, &state.models.load)
            }
            true
        });
    });
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn load_models(state: &AppState) {
    if !on_models(state) {
        return;
    }
    let Some(handle) = state.handle.clone() else {
        return;
    };
    let visit = state.models.visit;
    spawn_catalogue(state, false);
    // No /api/auth/me lookup: the bridge host's scopedStorage applies the
    // signed-in account's namespace (seeded from the last user by main.tsx),
    // so the plain COMPLETION_KEY resolves to React's persisted choice.
    wasm_bindgen_futures::spawn_local(async move {
        let model = get("/api/models/default", host_default_from).await;
        handle.update_if(move |state, _| {
            if !on_models(state) || state.models.visit != visit {
                return false;
            }
            state.models.host_default = match model {
                None => HostDefault::Unavailable,
                Some(None) => HostDefault::Unset,
                Some(Some(entry)) => HostDefault::Model(entry),
            };
            true
        });
    });
}

fn t(key: &str) -> &'static str {
    i18n::text(i18n::key(key))
}
fn interpolate(key: &str, arg: &str, value: &str) -> String {
    i18n::format(i18n::key(key), &[(arg, i18n::Arg::Text(value))])
}
fn heading(label: &str, tokens: &Tokens) -> El {
    text(label.to_owned())
        .role("heading")
        .level(3)
        .wrap_anywhere()
        .font(TextStyle::new(14., 600.).lh(20.))
        .color(tokens.text_secondary())
}
fn hint(label: &str, tokens: &Tokens) -> El {
    text(label.to_owned())
        .wrap_anywhere()
        .font(SMALL)
        .color(tokens.text_muted())
}

fn default_button(
    tokens: &Tokens,
    kit: &Kit,
    model: Option<(usize, &ModelEntry)>,
    context: String,
    disabled: bool,
) -> El {
    let (label, id) = match model {
        Some(_) => (t("settings.modelsUseDefault"), "model-set-default"),
        None => (t("settings.modelsClearDefault"), "model-clear-default"),
    };
    let key = model.map_or_else(|| id.to_owned(), |(_, m)| format!("{id}-{}", m.id));
    let index = model.map(|(i, _)| i);
    button(
        tokens,
        kit,
        ButtonVariant::Ghost,
        ControlSize::Small,
        label,
        key,
        disabled,
        false,
        move |state: &mut AppState, tx: &mut Tx| {
            state.models.choose(index, tx);
            state.history.defaults.model = Some(state.models.choice.model.clone());
        },
    )
    .label(format!("{label}: {context}"))
    .test_id(id)
}

fn model_row(state: &AppState, index: usize, tokens: &Tokens, kit: &Kit) -> El {
    let s = &state.models;
    let m = &s.models[index];
    let mut title = row()
        .w_full()
        .wrap()
        .gap(8.)
        .items_center()
        .child(
            text(m.name.clone())
                .wrap_anywhere()
                .font(TextStyle::new(14., 500.).lh(20.))
                .color(tokens.text_primary()),
        )
        .child(hint(&m.id, tokens).font(SMALL.mono()));
    let badge = |key: &str| {
        hint(t(key), tokens)
            .px(6.)
            .radius(tokens.radius_full())
            .border(1., tokens.border_subtle())
    };
    title = match m.status.as_str() {
        "deprecated" => title.child(badge("chat.deprecated")),
        "alpha" => {
            title.child(hint(t("settings.modelStatusAlpha"), tokens).test_id("model-status"))
        }
        "beta" => title.child(hint(t("settings.modelStatusBeta"), tokens).test_id("model-status")),
        _ => title,
    };
    if m.default {
        title = title.child(badge("settings.modelsHostDefault"))
    }
    let mut meta = row().w_full().wrap().gap(12.).mt(4.);
    if m.context_limit > 0 {
        let count = format_tokens(m.context_limit, state.locale());
        meta = meta.child(
            hint(&interpolate("chat.contextWindow", "tokens", &count), tokens)
                .test_id("model-context"),
        );
    }
    for (enabled, key) in [
        (m.tools, "chat.capabilityTools"),
        (m.reasoning, "chat.capabilityReasoning"),
        (m.image, "chat.capabilityImage"),
    ] {
        if enabled {
            meta = meta.child(hint(t(key), tokens))
        }
    }
    let action = if s.choice.model.as_deref() == Some(m.id.as_str()) {
        text(t("settings.modelsBrowserDefault"))
            .current(Current::True)
            .font(TextStyle::new(12., 500.))
            .color(tokens.text_primary())
    } else {
        default_button(tokens, kit, Some((index, m)), m.context(), false)
    };
    col()
        .key(format!("model-row-{index}"))
        .test_id("model-row")
        .w_full()
        .px(12.)
        .py(8.)
        .border(1., tokens.border_subtle())
        .radius(tokens.radius_md())
        .fill(tokens.bg_surface())
        .child(title)
        .child(meta)
        .child(action.mt(8.))
}

fn catalogue(mut root: El, state: &AppState, tokens: &Tokens, kit: &Kit) -> El {
    let s = &state.models;
    for (id, name, indices) in providers_groups(&s.models) {
        let mut group = col()
            .key(format!("models-provider-{id}"))
            .role("region")
            .label(name.to_owned())
            .w_full()
            .gap(8.)
            .child(heading(name, tokens));
        for i in indices {
            group = group.child(model_row(state, i, tokens, kit))
        }
        root = root.child(group);
    }
    if let Some(id) = &s.choice.model {
        let context = s
            .models
            .iter()
            .find(|m| m.id == *id)
            .map(ModelEntry::context)
            .unwrap_or_else(|| id.clone());
        root = root.child(default_button(tokens, kit, None, context, false));
    }
    root.child(hint(t("settings.modelsBrowserDefaultHint"), tokens).mt(4.))
}

pub fn view(state: &AppState, cx: &mut Cx<AppState>) -> El {
    let tokens = Tokens::resolve(state.dark(cx.system_dark()));
    let kit = kit_from_tokens(tokens);
    let s = &state.models;
    let muted = |key: &str| text(t(key)).font(BODY).color(tokens.text_muted());
    let header = col()
        .w_full()
        .gap(4.)
        .child(
            text(t("settings.navModels"))
                .key(HEADING)
                .test_id(HEADING)
                .role("heading")
                .level(2)
                .focusable(true)
                .tab_index(-1)
                .font(TextStyle::new(20., 600.).lh(30.))
                .color(tokens.text_primary()),
        )
        .child(muted("settings.modelsDescription"));
    let root = col()
        .key("settings-models")
        .test_id("settings-models")
        .w_full()
        .gap(24.)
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
    let loading = muted("settings.loading")
        .key("models-loading")
        .role("status");
    let root = match s.load {
        Load::Loading => root.child(
            row()
                .gap(8.)
                .items_center()
                .child(spinner(
                    tokens,
                    &kit,
                    SpinnerSize::Small,
                    "models-spinner",
                    false,
                ))
                .child(loading),
        ),
        Load::Error => root.child(
            col()
                .gap(8.)
                .child(
                    muted("settings.modelsLoadFailed")
                        .key("models-load-failed")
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
                        "models-retry",
                        false,
                        false,
                        retry,
                    )
                    .test_id("models-retry"),
                ),
        ),
        Load::Ready if s.models.is_empty() => root.child(muted("settings.modelsEmpty")),
        Load::Ready => catalogue(root, state, tokens, &kit),
    };
    let host = match &s.host_default {
        HostDefault::Loading => t("settings.loading"),
        HostDefault::Unset => t("settings.hostDefaultUnset"),
        HostDefault::Unavailable => t("settings.hostDefaultUnavailable"),
        HostDefault::Model(m) => m.name.as_str(),
    };
    let label = t("settings.hostDefault");
    root.child(
        col()
            .key("host-default")
            .test_id("host-default")
            .role("region")
            .label(label)
            .w_full()
            .child(heading(label, tokens))
            .child(
                text(host.to_owned())
                    .key("host-default-model")
                    .test_id("host-default-model")
                    .wrap_anywhere()
                    .mt(8.)
                    .font(BODY)
                    .color(tokens.text_primary()),
            )
            .child(hint(t("settings.hostDefaultHint"), tokens).mt(4.)),
    )
}

#[cfg(test)]
#[path = "models_screen_tests.rs"]
mod tests;
