//! The completion preference is sticky across prompts and shared with Settings.
use super::*;
use crate::{
    agents_screen::AgentEntry,
    bridge,
    components::{
        button::{ButtonVariant, button},
        select::single_select,
    },
    i18n,
    models_screen::{self, COMPLETION_KEY, CompletionChoice, ModelEntry},
    theme::Tokens,
};
use rune::{El, col};
use rune_kit::{ComboboxState, ControlSize, Kit};

#[derive(Default)]
pub(super) struct Options {
    pub models: Vec<ModelEntry>,
    pub agents: Vec<AgentEntry>,
    pub open: bool,
    pub choice: CompletionChoice,
    controls: [ComboboxState; 3],
}
fn t(k: &str) -> &'static str {
    i18n::text(i18n::key(k))
}
impl Options {
    #[cfg(target_arch = "wasm32")]
    pub fn refresh(&mut self) {
        if let Ok(raw) = bridge::storage_get(COMPLETION_KEY) {
            self.choice = models_screen::completion_from(raw.as_deref());
        }
    }
    fn active(&self) -> Option<&ModelEntry> {
        self.models.iter().find(|m| match &self.choice.model {
            Some(id) => &m.id == id,
            None => m.default || self.models.len() == 1,
        })
    }
    pub fn prompt_choice(&self) -> PromptChoice {
        let mut choice = PromptChoice {
            model: self.choice.model.clone(),
            variant: self.choice.variant.clone(),
            agent: self.choice.agent.clone(),
        };
        if !self.models.is_empty() {
            if let Some(model) = self.active().filter(|_| choice.model.is_some()) {
                choice.variant = choice.variant.filter(|v| model.variants.contains(v));
            } else {
                choice.model = None;
                choice.variant = None;
            }
        }
        choice
    }
    pub fn select(&mut self, index: usize, id: &str) {
        let selected = (!id.is_empty()).then(|| id.to_owned());
        match index {
            0 => {
                self.choice.model = selected;
                self.choice.variant = None;
            }
            1 => self.choice.agent = selected,
            _ => {
                self.choice.model = self.active().map(|m| m.id.clone());
                self.choice.variant = selected;
            }
        }
        let _ = bridge::storage_set(
            COMPLETION_KEY,
            &models_screen::completion_to_json(&self.choice),
        );
    }
}

pub(super) fn render(chat: &ChatState, tokens: &Tokens, kit: &Kit) -> Option<El> {
    let opts = &chat.options;
    if opts.models.is_empty() && opts.agents.len() < 2 {
        return None;
    }
    let active = opts.active();
    let default = t("chat.defaultChoice");
    let mut summary = active.map_or(default, |m| m.name.as_str()).to_string();
    if let Some(v) = opts.prompt_choice().variant {
        summary.push_str(&format!(": {v}"));
    }
    if opts.agents.len() > 1 {
        let agent = opts
            .agents
            .iter()
            .find(|a| Some(&a.id) == opts.choice.agent.as_ref());
        summary.push_str(&format!(" · {}", agent.map_or(default, |a| &a.name)));
    }
    let generation = chat.generation;
    let trigger = button(
        tokens,
        kit,
        ButtonVariant::Ghost,
        ControlSize::Small,
        summary,
        "composer-options-trigger",
        false,
        false,
        move |s: &mut AppState, tx: &mut Tx| {
            if s.chat.generation != generation {
                return;
            }
            let opts = &mut s.chat.options;
            opts.open = !opts.open;
            if opts.open {
                tx.focus("composer-options-menu", false);
            } else {
                opts.controls = Default::default();
            }
        },
    )
    .test_id("composer-options-trigger")
    .expanded(opts.open)
    .min_w(0.);
    if !opts.open {
        return Some(trigger);
    }
    let mut panel = col()
        .key("composer-options-menu")
        .test_id("composer-options-menu")
        .role("group")
        .label(t("composer.optionsLabel"))
        .focusable(true)
        .tab_index(-1)
        .w_full()
        .max_h(190.)
        .scroll(rune::ScrollSpec::default())
        .on_key_preview(|s: &mut AppState, ev: &rune::KeyEvent, tx: &mut Tx| {
            if ev.key != rune::Key::Escape {
                return false;
            }
            s.chat.options.open = false;
            s.chat.options.controls = Default::default();
            tx.focus("composer-options-trigger", false);
            true
        });
    let select = |index: usize,
                  key: &'static str,
                  label: &str,
                  mut rows: Vec<(String, String)>,
                  selected: Option<&str>| {
        rows.insert(0, (String::new(), default.into()));
        single_select(
            tokens,
            kit,
            &opts.controls[index],
            &rows,
            selected,
            key,
            t(label),
            default,
            t(label),
            t(label),
            default,
            None,
            None,
            false,
            move |s: &mut AppState| &mut s.chat.options.controls[index],
            move |s: &mut AppState, id, _| {
                if s.chat.generation == generation {
                    s.chat.options.select(index, id);
                    let choice = &s.chat.options.choice;
                    if index == 1 {
                        s.history.defaults.agent = Some(choice.agent.clone());
                    } else {
                        s.history.defaults.model = Some(choice.model.clone());
                    }
                }
            },
        )
        .test_id(key)
    };
    if !opts.models.is_empty() {
        panel = panel.child(select(
            0,
            "model-select",
            "chat.modelLabel",
            opts.models
                .iter()
                .map(|m| (m.id.clone(), m.name.clone()))
                .collect(),
            opts.choice.model.as_deref(),
        ));
    }
    if opts.agents.len() > 1 {
        panel = panel.child(select(
            1,
            "agent-select",
            "chat.agentLabel",
            opts.agents
                .iter()
                .map(|a| (a.id.clone(), a.name.clone()))
                .collect(),
            opts.choice.agent.as_deref(),
        ));
    }
    if let Some(model) = active.filter(|m| m.reasoning && !m.variants.is_empty()) {
        panel = panel.child(select(
            2,
            "effort-select",
            "chat.effortLabel",
            model
                .variants
                .iter()
                .map(|v| (v.clone(), v.clone()))
                .collect(),
            opts.choice.variant.as_deref(),
        ));
    }
    Some(col().w_full().child(panel).child(trigger))
}
