//! Account- and visit-local memory archive. Only the reminder timestamp persists.
use crate::{
    app::AppState,
    app_router::Route,
    bridge::{self, FetchRequest},
    i18n::{self, Arg},
    theme::Tokens,
};
use rune::{
    El, LiveRegion, TextEdit, Tx, col, row,
    rune_json::{self, Value},
    text,
    tok::type_,
};
use std::collections::HashMap;
mod model;
use model::*;
mod browser;
mod prune;
mod rows;
mod view;
pub(crate) use view::{status, view};
#[cfg(test)]
mod tests;
fn t(key: &str) -> &'static str {
    i18n::text(i18n::key(key))
}
fn fmt(key: &str, args: &[(&str, Arg)]) -> String {
    i18n::format(i18n::key(key), args)
}
fn line(k: &Tokens, value: impl Into<String>) -> El {
    text(value.into())
        .wrap_anywhere()
        .font(type_::BODY)
        .color(k.text_primary())
}
fn button(
    k: &Tokens,
    id: &str,
    label: &str,
    handler: impl Fn(&mut AppState, &mut Tx) + 'static,
) -> El {
    row()
        .key(id)
        .test_id(id)
        .role("button")
        .label(label.to_owned())
        .focusable(true)
        .press_on_return()
        .on_press(handler)
        .center_y()
        .min_h(44.)
        .px(10.)
        .radius(k.radius_sm())
        .border(1., k.border_subtle())
        .hover_fill(k.bg_hover())
        .child(line(k, label))
}
#[derive(Default)]
pub(crate) struct State {
    visit: u64,
    load: u64,
    query: u64,
    count_ticket: u64,
    ready: bool,
    failed: bool,
    facts: Vec<Fact>,
    audit: Vec<Audit>,
    filters: Filters,
    full: bool,
    searching: bool,
    search_failed: bool,
    result: Option<Results>,
    settled: Option<usize>,
    pending_count: Option<usize>,
    jump_message: String,
    jump: Option<String>,
    links: HashMap<String, Vec<String>>,
    actors: HashMap<String, String>,
    excerpts: HashMap<String, String>,
    drafts: HashMap<String, Draft>,
    prune: prune::Prune,
}
#[derive(Default)]
struct Draft {
    editing: bool,
    deleting: bool,
    busy: bool,
    error: Option<&'static str>,
    body: TextEdit,
    topic: TextEdit,
    edit_reason: TextEdit,
    reason: TextEdit,
}
#[derive(Clone, Copy, PartialEq, Eq)]
enum Action {
    Edit,
    CancelEdit,
    Save,
    DeleteToggle,
    Delete,
    CancelDelete,
    Jump,
}
const SEARCH: &str = "memory-filter-search";
const JUMP: &str = "memory-jump-announcement";
fn focus(tx: &mut Tx, key: &str) {
    tx.scroll_into_view(key);
    if key == SEARCH || key.starts_with("memory-delete-reason-") {
        tx.focus_in(key, "input", false)
    } else {
        tx.focus(key, false)
    }
}
fn settle(s: &AppState, tx: &mut Tx, park: &str, target: &str) {
    if !s.history.narrow_open && tx.focused().is_none_or(|key| key == park) {
        focus(tx, target)
    }
}
pub(crate) fn destination(s: &mut AppState) {
    s.memory = State {
        visit: s.memory.visit + 1,
        ..Default::default()
    };
    if s.route == Route::Memory {
        s.memory.prune.due = prune::due(
            bridge::storage_get(prune::KEY).ok().flatten().as_deref(),
            browser::now(),
        );
        reload(s);
    }
}
fn reload(s: &mut AppState) {
    s.memory.load += 1;
    browser::send(s, Job::Load(s.memory.load))
}
fn retry(s: &mut AppState, _: &mut Tx) {
    if s.memory.failed {
        s.memory.failed = false;
        reload(s)
    }
}
fn refresh(s: &mut AppState) {
    reload(s);
    if s.memory.full {
        query(s)
    }
}
fn query(s: &mut AppState) {
    let m = &mut s.memory;
    m.query += 1;
    m.full = true;
    m.searching = true;
    m.search_failed = false;
    m.result = None;
    m.index();
    let job = Job::Search(m.query, m.filters.url());
    browser::send(s, job)
}
fn search(s: &mut AppState, _: &mut Tx) {
    if !s.memory.searching {
        query(s)
    }
}
fn exit(s: &mut AppState, tx: &mut Tx) {
    let m = &mut s.memory;
    m.query += 1;
    m.full = false;
    m.searching = false;
    m.search_failed = false;
    m.result = None;
    m.jump = None;
    m.index();
    focus(tx, "memory-search-full")
}
fn changed(s: &mut AppState, _: &mut Tx) {
    s.memory.jump = None;
    count_later(s);
    if s.memory.full {
        query(s)
    }
}
fn clear(s: &mut AppState, tx: &mut Tx) {
    s.memory.filters = Filters::default();
    changed(s, tx);
    focus(tx, SEARCH)
}
fn count_later(s: &mut AppState) {
    let m = &mut s.memory;
    let n = m.filters.visible(&m.facts, browser::now()).count();
    if m.pending_count != Some(n) {
        m.pending_count = Some(n);
        m.count_ticket += 1;
        browser::later(s)
    }
}
impl State {
    fn edit_target(&self, id: &str) -> String {
        if self.drafts.get(id).is_some_and(|d| d.editing) {
            format!("memory-row-{id}")
        } else {
            format!("memory-edit-{id}")
        }
    }
    fn jump_target(&mut self) -> Option<String> {
        if self.searching {
            return None;
        }
        let id = self.jump.take()?;
        if self.shown().iter().any(|f| f.id == id) {
            self.jump_message = fmt(
                "memory.jump.found",
                &[
                    ("id", Arg::Text(&id)),
                    ("excerpt", Arg::Text(&self.excerpt(&id))),
                ],
            );
            Some(self.edit_target(&id))
        } else {
            self.jump_message = t("memory.jump.notFound").into();
            Some(SEARCH.into())
        }
    }
    fn neighbor(&self, id: &str) -> String {
        let shown = self.shown();
        if let Some(i) = shown.iter().position(|f| f.id == id)
            && let Some(f) = shown
                .get(i + 1)
                .or_else(|| i.checked_sub(1).and_then(|j| shown.get(j)))
        {
            return self.edit_target(&f.id);
        }
        "memory-archive-heading".into()
    }
}
fn act(s: &mut AppState, tx: &mut Tx, id: &str, action: Action) {
    let m = &mut s.memory;
    if !m.ready {
        return;
    }
    if action == Action::Jump {
        m.filters = Filters {
            search: TextEdit::new(id),
            ..Default::default()
        };
        changed(s, tx);
        let m = &mut s.memory;
        m.jump = Some(id.into());
        if let Some(target) = m.jump_target() {
            focus(tx, &target)
        } else {
            m.jump_message.clear();
            tx.focus(JUMP, false)
        }
        return;
    }
    let Some(f) = m.shown().into_iter().find(|f| f.id == id) else {
        return;
    };
    let initial = (f.text.clone(), f.topic.clone());
    let d = m.drafts.entry(id.into()).or_default();
    if d.busy {
        return;
    }
    match action {
        Action::Edit if !d.editing => {
            d.editing = true;
            d.body = TextEdit::new(initial.0);
            d.topic = TextEdit::new(initial.1);
            d.edit_reason = Default::default();
            d.error = None;
            tx.focus_in(format!("memory-edit-text-{id}"), "input", false)
        }
        Action::CancelEdit => {
            d.editing = false;
            d.error = None;
            focus(tx, &format!("memory-edit-{id}"))
        }
        Action::DeleteToggle => {
            d.deleting = true;
            focus(tx, &format!("memory-delete-reason-{id}"))
        }
        Action::CancelDelete => {
            d.deleting = false;
            d.error = None;
            focus(tx, &format!("memory-delete-toggle-{id}"))
        }
        Action::Save | Action::Delete => {
            if let Some(write) = d.begin(id, action == Action::Delete) {
                tx.focus(format!("memory-row-{id}"), false);
                browser::send(s, Job::Write(write))
            }
        }
        _ => {}
    }
}
// Keep the raw (not trimmed) input until completion. Only the exact submitted
// version can close its own panel; the other panel is independent.
#[derive(PartialEq)]
struct Write {
    id: String,
    reason: String,
    edit: Option<(String, String)>,
}
impl Write {
    fn delete(&self) -> bool {
        self.edit.is_none()
    }
}
impl Draft {
    fn snapshot(&self, id: &str, delete: bool) -> Write {
        Write {
            id: id.into(),
            reason: if delete {
                &self.reason
            } else {
                &self.edit_reason
            }
            .text
            .clone(),
            edit: (!delete).then(|| (self.body.text.clone(), self.topic.text.clone())),
        }
    }
    /// React caps the field with `maxLength={500}` (UTF-16 code units);
    /// Rune's TextInput has no maxLength, so the view disables Save instead.
    fn edit_reason_over_limit(&self) -> bool {
        self.edit_reason.text.encode_utf16().count() > 500
    }
    fn begin(&mut self, id: &str, delete: bool) -> Option<Write> {
        if !valid(id)
            || self.busy
            || if delete {
                !self.deleting || self.reason.text.trim().is_empty()
            } else {
                !self.editing || self.edit_reason_over_limit()
            }
        {
            return None;
        }
        self.busy = true;
        self.error = None;
        Some(self.snapshot(id, delete))
    }
    fn finish(&mut self, w: &Write, ok: bool) -> bool {
        self.busy = false;
        if !ok {
            self.error = Some(if w.delete() {
                "memory.deleteFailed"
            } else {
                "memory.saveFailed"
            });
            return false;
        }
        if self.snapshot(&w.id, w.delete()) != *w {
            return false;
        }
        if w.delete() {
            self.deleting = false;
            self.reason = Default::default()
        } else {
            self.editing = false;
            self.edit_reason = Default::default()
        }
        true
    }
}
enum Job {
    Load(u64),
    Search(u64, String),
    Write(Write),
    Preview(u64),
    Apply(u64),
}
impl Job {
    fn request(&self) -> FetchRequest {
        let (method, url, body) = match self {
            Self::Load(_) => ("GET", "/api/memory".into(), None),
            Self::Search(_, url) => ("GET", url.clone(), None),
            Self::Preview(_) => (
                "POST",
                "/api/memory/prune-preview".into(),
                Some(r#"{"superseded":true}"#.into()),
            ),
            Self::Apply(_) => (
                "POST",
                "/api/memory/prune".into(),
                Some(r#"{"confirm":true,"superseded":true}"#.into()),
            ),
            Self::Write(w) => {
                let mut fields = vec![];
                if let Some((text, topic)) = &w.edit {
                    fields.push(("text".into(), Value::String(text.clone())));
                    fields.push(("topic".into(), Value::String(topic.clone())))
                }
                let reason = w.reason.trim();
                if !reason.is_empty() {
                    fields.push(("reason".into(), Value::String(reason.into())))
                }
                (
                    if w.delete() { "DELETE" } else { "PATCH" },
                    format!("/api/memory/{}", crate::chat_screen::encode(&w.id)),
                    Some(rune_json::to_string(&Value::Object(fields)).expect("string fields")),
                )
            }
        };
        FetchRequest {
            method: method.into(),
            url,
            body,
        }
    }
}
