//! Full-app Data settings. Downloads are typed intents; no transcript or
//! caller-selected URL crosses from the view into the download bridge.
mod deletion;
mod view;
pub(crate) use view::view;

use crate::{app::AppState, app_router::{Route, SettingsSection}, settings_screen::heading_key};
use rune::{TextEdit, Tx};

const ROUTE: Route = Route::Settings(SettingsSection::Data);
const STATUS: &str = "data-status";
const RETRY: &str = "data-retry";
const ALL: &str = "data-export-all";
const MEMORY_EXPORT_HREF: &str = "/api/memory/export";
const LIBRARY_HREF: &str = "/library";

struct Session {
    id: String,
    title: String,
}

/// Session ids are generated in the `ses_…` shape and the download bridge
/// (`call_openchat_export_data`, host `validID` in `rune/data-export.ts`)
/// rejects anything outside `^[A-Za-z0-9_-]+$`. An enabled button for such
/// an id could only fail deterministically, so the parser fails closed.
#[cfg(any(test, target_arch = "wasm32"))]
fn valid_id(id: &str) -> bool {
    !id.is_empty()
        && id.bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

#[cfg(any(test, target_arch = "wasm32"))]
fn sessions_from(status: u16, body: &str) -> Option<Vec<Session>> {
    use rune::rune_json::{self, Value};
    if !(200..300).contains(&status) { return None; }
    let value = rune_json::parse_owned(body).ok()?;
    let items = value.as_array().or_else(|| value.get("sessions")?.as_array())?;
    let mut ids = std::collections::HashSet::new();
    items.iter().map(|item| {
        let id = item.get("id")?.as_str()?;
        if !valid_id(id) || !ids.insert(id) { return None; }
        let title = item.get("title").map_or(Some(""), Value::as_str)?;
        Some(Session { id: id.into(), title: title.into() })
    }).collect()
}

#[derive(Default)]
enum List {
    #[default]
    Loading,
    Ready(Vec<Session>),
    Error,
}

struct Export {
    visit: u64,
    id: Option<String>,
}

fn export_key(id: Option<&str>) -> String {
    id.map_or_else(|| ALL.into(), |id| format!("data-export-session-{id}"))
}

#[derive(Default)]
pub(crate) struct DataState {
    visit: u64,
    list: List,
    retrying: bool,
    #[cfg(any(test, target_arch = "wasm32"))]
    started: std::cell::Cell<bool>,
    export: Option<Export>,
    exported: Option<bool>,
    deletion: deletion::Deletion,
    confirm: TextEdit,
}

impl DataState {
    pub(crate) fn leave(&mut self) {
        self.deletion.leave();
        // Never drop a dispatch lock while the browser is still working.
        *self = Self {
            visit: self.visit + 1,
            deletion: std::mem::take(&mut self.deletion),
            export: self.export.take(),
            ..Default::default()
        };
    }

    pub(crate) fn enter(&mut self) { self.leave(); }

    #[cfg(any(test, target_arch = "wasm32"))]
    fn start_load(&self) -> Option<u64> {
        (matches!(self.list, List::Loading) && !self.started.replace(true)).then_some(self.visit)
    }

    #[cfg(any(test, target_arch = "wasm32"))]
    fn finish_load(&mut self, visit: u64, sessions: Option<Vec<Session>>, tx: &mut Tx) -> bool {
        if visit != self.visit || !self.started.replace(false) { return false; }
        self.list = sessions.map_or(List::Error, List::Ready);
        if std::mem::take(&mut self.retrying) {
            settle(tx, if matches!(self.list, List::Error) { RETRY } else { heading_key(SettingsSection::Data) });
        }
        true
    }

    /// The export flight belonging to the current visit. A flight preserved
    /// across leave/enter keeps the lock but is stale: it must not announce
    /// "preparing" or settle focus on this visit.
    fn active_export(&self) -> Option<&Export> {
        self.export.as_ref().filter(|e| e.visit == self.visit)
    }

    fn begin_export(&mut self, id: Option<&str>) -> bool {
        let List::Ready(rows) = &self.list else { return false; };
        if self.export.is_some() || rows.is_empty() || id.is_some_and(|id| !rows.iter().any(|r| r.id == id)) { return false; }
        self.exported = None;
        self.export = Some(Export { visit: self.visit, id: id.map(str::to_owned) });
        true
    }

    #[cfg(any(test, target_arch = "wasm32"))]
    fn finish_export(&mut self, ok: bool, tx: &mut Tx) {
        // Each flight owns a single FnOnce completion, including after leave.
        if let Some(export) = self.export.take() && export.visit == self.visit {
            self.exported = Some(ok);
            settle(tx, &export_key(export.id.as_deref()));
        }
    }
}

#[cfg(any(test, target_arch = "wasm32"))]
fn settle(tx: &mut Tx, key: &str) {
    if matches!(tx.focused(), None | Some(STATUS)) { tx.focus(key, false); }
}

fn retry(state: &mut AppState, tx: &mut Tx) {
    let data = &mut state.settings.data;
    if state.route == ROUTE && matches!(data.list, List::Error) {
        data.list = List::Loading;
        data.retrying = true;
        tx.focus(STATUS, false);
        spawn_load(state);
    }
}

#[cfg(not(target_arch = "wasm32"))]
pub(crate) fn spawn_load(_: &AppState) {}

#[cfg(target_arch = "wasm32")]
pub(crate) fn spawn_load(state: &AppState) {
    use crate::bridge;
    if state.route != ROUTE { return; }
    let Some(handle) = state.handle.clone() else { return; };
    let Some(visit) = state.settings.data.start_load() else { return; };
    wasm_bindgen_futures::spawn_local(async move {
        let sessions = bridge::fetch(&bridge::FetchRequest {
            method: "GET".into(), url: "/api/sessions".into(), body: None,
        }).await.ok().and_then(|r| sessions_from(r.status, &r.body));
        handle.update_if(move |state, tx| {
            state.route == ROUTE && state.settings.data.finish_load(visit, sessions, tx)
        });
    });
}

fn export(state: &mut AppState, tx: &mut Tx, id: Option<&str>) {
    #[cfg(target_arch = "wasm32")]
    let Some(handle) = state.handle.clone() else { return; };
    if state.route != ROUTE || !state.settings.data.begin_export(id) { return; }
    tx.focus(STATUS, false);
    #[cfg(target_arch = "wasm32")]
    {
        let locale = state.locale().to_owned();
        let id = id.map(str::to_owned);
        wasm_bindgen_futures::spawn_local(async move {
            let ok = crate::bridge::export_data(id.as_deref(), &locale).await.is_ok();
            handle.update_if(move |state, tx| {
                state.settings.data.finish_export(ok, tx);
                true
            });
        });
    }
}

fn delete(state: &mut AppState, _: &mut Tx) {
    if state.route != ROUTE { return; }
    #[cfg(target_arch = "wasm32")]
    let Some(handle) = state.handle.clone() else { return; };
    let data = &mut state.settings.data;
    let typed = data.confirm.text.clone();
    let Some((ticket, request)) = data.deletion.begin(&typed) else { return; };
    #[cfg(not(target_arch = "wasm32"))]
    let _ = (ticket, request);
    #[cfg(target_arch = "wasm32")]
    wasm_bindgen_futures::spawn_local(async move {
        let result = crate::bridge::fetch(&request).await;
        handle.update_if(move |state, _tx| {
            // Even off-route, release the lock. Deletion suppresses detached results.
            state.settings.data.deletion.finish(ticket, result);
            true
        });
    });
}

fn reload(state: &mut AppState, _: &mut Tx) {
    if state.route == ROUTE && state.settings.data.deletion.can_reload() {
        #[cfg(target_arch = "wasm32")]
        let _ = crate::bridge::reload();
    }
}

#[cfg(test)]
mod tests;
