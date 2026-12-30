//! Owner policy rules. Reads are visit-scoped; an outstanding write is a
//! barrier even across visits, so the next GET always sees its outcome.
#[cfg_attr(not(any(test, target_arch = "wasm32")), allow(dead_code))]
mod draft;
mod form;
mod list;
#[cfg(test)]
mod tests;
use crate::{
    app::AppState,
    bridge::FetchRequest,
    components::button::{ButtonVariant, button, link},
    i18n,
    kit_adapter::kit_from_tokens,
    theme::Tokens,
};
#[cfg(any(test, target_arch = "wasm32"))]
use draft::RulesOutcome;
use draft::{Draft, Field, FieldError, Mode, Rule};
use rune::{Cx, El, TextStyle, Tx, col, row, text};
use rune_kit::{ControlSize, Kit};
const HEADING: &str = "rules-heading";
const STATUS: &str = "rules-status";
const RETRY: &str = "rules-retry";
const TOOL: &str = "rule-tool";
const SERVER: &str = "rule-server";
const URL: &str = "/api/rules";
const SMALL: TextStyle = TextStyle::new(12., 400.).lh(17.);

#[derive(Debug, PartialEq)]
enum Write {
    Save(Option<String>),
    Delete(String, usize),
}
#[derive(Default)]
pub(crate) struct RulesState {
    generation: u64,
    pending: Option<u64>,
    #[cfg(target_arch = "wasm32")]
    started: std::cell::Cell<Option<u64>>,
    rows: Option<Vec<Rule>>,
    unsupported: bool,
    load_failed: bool,
    retrying: bool,
    editor: form::Editor,
    editing: Option<String>,
    confirming: Option<String>,
    error: Option<FieldError>,
    save_failed: bool,
    delete_failed: bool,
    retry_after: Option<u64>,
    saved_stale: bool,
    refreshing: Option<Write>,
}
fn endpoint(id: &str) -> String {
    use std::fmt::Write;
    let mut url = format!("{URL}/");
    for b in id.bytes() {
        if b.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&b) {
            url.push(char::from(b));
        } else {
            write!(url, "%{b:02X}").unwrap();
        }
    }
    url
}
impl RulesState {
    pub(crate) fn enter(&mut self) {
        *self = Self {
            generation: self.generation + 1,
            pending: self.pending,
            ..Self::default()
        };
    }
    fn busy(&self) -> bool {
        self.pending.is_some() || self.refreshing.is_some()
    }
    fn reset(&mut self) {
        self.editor = form::Editor::default();
        self.editing = None;
        self.error = None;
        self.save_failed = false;
        self.retry_after = None;
    }
    fn edit(&mut self, id: &str) {
        if self.busy() {
            return;
        }
        let Some(rule) = self.rows.iter().flatten().find(|r| r.id == id) else {
            return;
        };
        let editor = form::Editor::from(&rule.draft);
        self.reset();
        self.editor = editor;
        self.editing = Some(id.into());
        self.confirming = None;
    }
    fn begin(&mut self, delete: Option<&str>) -> Option<(Write, FetchRequest)> {
        if self.busy() || self.unsupported {
            return None;
        }
        let rows = self.rows.as_ref()?;
        let (action, method, url, body) = if let Some(id) = delete {
            if self.confirming.as_deref() != Some(id) {
                return None;
            }
            let index = rows.iter().position(|r| r.id == id)?;
            self.delete_failed = false;
            (
                Write::Delete(id.into(), index),
                "DELETE",
                endpoint(id),
                "{}".into(),
            )
        } else {
            let draft: Draft = self.editor.draft();
            self.error = draft.validate();
            let body = draft.write_body(self.editing.is_some())?;
            self.save_failed = false;
            let (method, url) = self
                .editing
                .as_deref()
                .map_or_else(|| ("POST", URL.into()), |id| ("PATCH", endpoint(id)));
            (Write::Save(self.editing.clone()), method, url, body)
        };
        self.saved_stale = false;
        self.retry_after = None;
        self.generation += 1;
        self.pending = Some(self.generation);
        Some((
            action,
            FetchRequest {
                method: method.into(),
                url,
                body: Some(body),
            },
        ))
    }
}
#[cfg(any(test, target_arch = "wasm32"))]
impl RulesState {
    fn needs_read(&self) -> bool {
        self.pending.is_none()
            && !self.unsupported
            && (!self.load_failed || self.retrying)
            && (self.rows.is_none() || self.refreshing.is_some())
    }
    fn finish_write(
        &mut self,
        generation: u64,
        active: bool,
        action: Write,
        status: u16,
        retry: Option<u64>,
    ) -> Option<String> {
        if self.pending != Some(generation) {
            return None;
        }
        self.pending = None;
        if !active || self.generation != generation {
            return None;
        }
        if !(200..300).contains(&status) {
            self.retry_after = (status == 429).then_some(retry.unwrap_or(60));
            match action {
                Write::Delete(id, _) => {
                    self.delete_failed = true;
                    return Some(format!("rule-delete-cancel:{id}"));
                }
                Write::Save(_) => self.save_failed = true,
            }
            return None;
        }
        match &action {
            Write::Save(_) => self.reset(),
            Write::Delete(id, _) => {
                self.confirming = None;
                if self.editing.as_ref() == Some(id) {
                    self.reset();
                }
            }
        }
        self.refreshing = Some(action);
        None
    }
    fn finish_read(&mut self, generation: u64, outcome: RulesOutcome) -> Option<String> {
        if generation != self.generation || !self.needs_read() {
            return None;
        }
        let action = self.refreshing.take();
        match outcome {
            RulesOutcome::Loaded(rows) => {
                self.rows = Some(rows);
                self.load_failed = false;
            }
            RulesOutcome::Unsupported => {
                self.unsupported = true;
                self.load_failed = false;
            }
            RulesOutcome::Error if action.is_some() => self.saved_stale = true,
            RulesOutcome::Error => self.load_failed = true,
        }
        if std::mem::take(&mut self.retrying) {
            return Some(if self.load_failed { RETRY } else { HEADING }.into());
        }
        let action = action?;
        if self.unsupported {
            return Some(HEADING.into());
        }
        let rows = self.rows.as_deref().unwrap_or_default();
        Some(match action {
            Write::Save(None) => TOOL.into(),
            Write::Save(Some(id)) if rows.iter().any(|r| r.id == id) => format!("rule-edit:{id}"),
            Write::Delete(_, index) if !rows.is_empty() => {
                format!("rule-delete:{}", rows[index.min(rows.len() - 1)].id)
            }
            _ => HEADING.into(),
        })
    }
}
fn retry(state: &mut AppState, tx: &mut Tx) {
    let s = &mut state.settings.agents.rules;
    if !s.load_failed {
        return;
    }
    s.retrying = true;
    s.generation += 1;
    tx.focus(STATUS, false);
    #[cfg(target_arch = "wasm32")]
    spawn_load(state);
}
fn submit(state: &mut AppState, tx: &mut Tx, delete: Option<&str>) {
    let s = &mut state.settings.agents.rules;
    let Some(write) = s.begin(delete) else {
        if let Some(error) = s.error {
            tx.focus(
                match error.field {
                    Field::Tool => TOOL,
                    Field::Server => SERVER,
                },
                true,
            );
        }
        return;
    };
    tx.focus(STATUS, false);
    #[cfg(target_arch = "wasm32")]
    spawn(state, Some(write));
    #[cfg(not(target_arch = "wasm32"))]
    let _ = write;
}
#[cfg(any(test, target_arch = "wasm32"))]
fn settle(tx: &mut Tx, target: Option<String>) {
    if matches!(tx.focused(), None | Some(STATUS))
        && let Some(key) = target
    {
        let input = key == TOOL;
        tx.focus(key, input);
    }
}
#[cfg(target_arch = "wasm32")]
pub(crate) fn spawn_load(state: &AppState) {
    spawn(state, None);
}
#[cfg(target_arch = "wasm32")]
fn spawn(state: &AppState, write: Option<(Write, FetchRequest)>) {
    use crate::app_router::{Route, SettingsSection};
    let route = Route::Settings(SettingsSection::Agents);
    let Some(handle) = state.handle.clone() else {
        return;
    };
    if state.route != route {
        return;
    }
    let s = &state.settings.agents.rules;
    let generation = s.generation;
    let (action, req) = if let Some((action, req)) = write {
        (Some(action), req)
    } else {
        if !s.needs_read() || s.started.replace(Some(generation)) == Some(generation) {
            return;
        }
        (
            None,
            FetchRequest {
                method: "GET".into(),
                url: URL.into(),
                body: None,
            },
        )
    };
    wasm_bindgen_futures::spawn_local(async move {
        let (status, body, retry) = crate::bridge::fetch(&req)
            .await
            .map(|r| (r.status, r.body, r.retry_after))
            .unwrap_or_default();
        handle.update_if(move |state, tx| {
            let active = state.route == route;
            let s = &mut state.settings.agents.rules;
            if let Some(action) = action {
                // Release the barrier off-route too, but never apply old feedback.
                let target = s.finish_write(generation, active, action, status, retry);
                if active {
                    settle(tx, target);
                    spawn_load(state);
                }
            } else {
                if !active || generation != s.generation {
                    return false;
                }
                settle(
                    tx,
                    s.finish_read(generation, draft::rules_from(status, &body)),
                );
            }
            true
        });
    });
}
fn t(key: &str) -> &'static str {
    i18n::text(i18n::key(key))
}
fn hint(tokens: &Tokens, label: impl Into<String>) -> El {
    text(label.into())
        .wrap_anywhere()
        .font(SMALL)
        .color(tokens.text_muted())
}
fn failure(tokens: &Tokens, s: &RulesState, key: &str) -> El {
    let label = s.retry_after.map_or_else(
        || t(key).to_owned(),
        |seconds| {
            i18n::format(
                i18n::key("api.tooManySeconds"),
                &[("seconds", i18n::Arg::Int(seconds as i64))],
            )
        },
    );
    hint(tokens, label).role("alert").color(tokens.danger())
}
pub fn view(state: &AppState, cx: &mut Cx<AppState>) -> El {
    let tokens = &Tokens::resolve(state.dark(cx.system_dark()));
    let kit = &kit_from_tokens(*tokens);
    let s = &state.settings.agents.rules;
    let root = col()
        .key("rules-editor")
        .test_id("rules-editor")
        .mt(16.)
        .w_full()
        .gap(4.)
        .child(
            text(t("settings.rules"))
                .key(HEADING)
                .test_id(HEADING)
                .role("heading")
                .level(4)
                .focusable(true)
                .tab_index(-1)
                .wrap_anywhere()
                .font(TextStyle::new(14., 500.).lh(20.))
                .color(tokens.text_primary()),
        )
        .child(hint(tokens, t("settings.rulesHint")))
        .child(link(
            tokens,
            kit,
            ButtonVariant::Ghost,
            ControlSize::Small,
            t("settings.appsLink"),
            "/apps",
            "rules-apps",
            false,
            None::<fn(&mut AppState, &mut Tx)>,
        ))
        .child(
            text("")
                .key(STATUS)
                .test_id(STATUS)
                .role("status")
                .focusable(true)
                .tab_index(-1)
                .min_h(20.),
        );
    if s.unsupported {
        return root.child(
            hint(tokens, t("settings.rulesUnsupported"))
                .key("rules-unsupported")
                .test_id("rules-unsupported"),
        );
    }
    if s.load_failed {
        return root
            .child(
                hint(tokens, t("settings.rulesLoadFailed"))
                    .role("alert")
                    .color(tokens.danger()),
            )
            .child(
                button(
                    tokens,
                    kit,
                    ButtonVariant::Outline,
                    ControlSize::Small,
                    t("approvals.retry"),
                    RETRY,
                    false,
                    false,
                    retry,
                )
                .test_id(RETRY),
            );
    }
    let Some(rows) = &s.rows else {
        return root.child(hint(tokens, t("settings.loading")));
    };
    root.child(list::view(s, rows, tokens, kit))
        .child(form::view(s, tokens, kit))
}
