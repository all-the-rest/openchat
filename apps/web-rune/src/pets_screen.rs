//! Full-app Pets settings (migration M1, #165/#261), mirroring React's
//! `PetsSettings`/`PetRow` and the `usePets` store: `GET /api/pets`, the
//! preset row plus the owner's pets as one radio choice, and the confirmed
//! delete. The active pet is the browser-local `openchat.activePet` scalar
//! through the account-scoped bridge storage (a plain key here; the bridge
//! scopes it), with `preset:cat` as the sentinel. A stored id the list no
//! longer knows is stale: it revalidates to the preset and persists that,
//! exactly like `usePets`. Selection writes storage only; a delete never
//! writes the list optimistically — after a successful DELETE the list is
//! re-read from the BFF and only that answer applies, and if the re-read
//! fails the screen lands on the load-error state (a deleted-active choice
//! was already reset, like React's `remove`).
//!
//! The metadata edit dialog is the `edit` submodule (P2): it PATCHes and
//! then re-reads the list like `usePets.update`, never writing the list
//! optimistically. Deferred entirely: upload, pet creation/import, the
//! sheet download and sprite rendering. Rows are text-only; no sheet URL
//! is built anywhere in this module.
//!
//! Wiring: state at `state.settings.pets`; `enter()`/`leave()` on Pets
//! section transitions, `spawn_load(state)` beside the Agents/Data spawns,
//! `view` in the frame's `section_view`.
use crate::{
    app::AppState,
    app_router::{Route, SettingsSection},
    bridge::FetchRequest,
    components::{
        button::{ButtonVariant, button},
        spinner::{SpinnerSize, spinner},
    },
    i18n,
    kit_adapter::kit_from_tokens,
    settings_screen::heading_key,
    theme::Tokens,
};
use rune::rune_json::{self, Value};
use rune::{Cx, El, TextStyle, Tx, col, el, row, text};
use rune_kit::ControlSize;
use std::cell::Cell;

mod edit;

const ROUTE: Route = Route::Settings(SettingsSection::Pets);
const STATUS: &str = "pets-status";
const RETRY: &str = "pets-retry";
const LIST_URL: &str = "/api/pets";
/// The one cleared preset: a reserved id, never a BFF record.
const PRESET_ID: &str = "preset:cat";
/// Browser-local active-pet scalar (`ACTIVE_PET_STORAGE_KEY` in React).
const ACTIVE_KEY: &str = "openchat.activePet";
const HEADING_FONT: TextStyle = TextStyle::new(20., 600.).lh(28.);
const SECTION_FONT: TextStyle = TextStyle::new(14., 600.).lh(20.);
const BODY: TextStyle = TextStyle::new(14., 400.).lh(20.);
const SMALL: TextStyle = TextStyle::new(12., 400.).lh(17.);
const STRONG_SMALL: TextStyle = TextStyle::new(12., 500.).lh(17.);

fn heading() -> &'static str {
    heading_key(SettingsSection::Pets)
}
fn t(name: &str) -> &'static str {
    i18n::text(i18n::key(name))
}
fn delete_key(id: &str) -> String {
    format!("pet-row-delete:{id}")
}
fn cancel_key(id: &str) -> String {
    format!("pet-delete-cancel:{id}")
}
fn confirm_key(id: &str) -> String {
    format!("pet-delete-confirm-button:{id}")
}

/// One `GET /api/pets` row. Sheet bytes are never built here (settings
/// rows stay text-only); the atlas version is retained because the
/// Companion pet dialog (`companion_screen`) parses through this same
/// reader and needs it to frame v1 sheets correctly.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct PetEntry {
    id: String,
    name: String,
    description: Option<String>,
    atlas_version: u8,
}

impl PetEntry {
    pub(crate) fn id(&self) -> &str {
        &self.id
    }
    pub(crate) fn name(&self) -> &str {
        &self.name
    }
    pub(crate) fn atlas_version(&self) -> u8 {
        self.atlas_version
    }
}

/// Parses `GET /api/pets` (`{pets:[...]}` envelope or a bare array, like
/// the React unwrap). Like Agents/Data this fails closed on the whole
/// list: a malformed identity, description type or duplicate id must never
/// render a partial list with actions the mirror cannot judge. An empty
/// name falls back to the id (the `pets.rs` island precedent).
pub(crate) fn pets_from(status: u16, body: &str) -> Option<Vec<PetEntry>> {
    if !(200..300).contains(&status) {
        return None;
    }
    let value = rune_json::parse_owned(body).ok()?;
    let items = value.as_array().or_else(|| value.get("pets")?.as_array())?;
    let mut ids = std::collections::HashSet::new();
    items
        .iter()
        .map(|item| {
            let id = item.get("id")?.as_str()?;
            let name = item.get("name")?.as_str()?;
            if id.is_empty() || !ids.insert(id) {
                return None;
            }
            let description = match item.get("description") {
                None | Some(Value::Null) => None,
                Some(Value::String(text)) => Some(text.clone()),
                Some(_) => return None,
            };
            // Absent atlas reads as v2 (the preset parity); a present
            // version other than the two measured atlases fails closed.
            let atlas_version = match item.get("atlas").and_then(|a| a.get("version")) {
                None => 2,
                Some(v) if v.as_f64() == Some(1.0) => 1,
                Some(v) if v.as_f64() == Some(2.0) => 2,
                Some(_) => return None,
            };
            Some(PetEntry { id: id.into(), name: if name.is_empty() { id.into() } else { name.into() }, description, atlas_version })
        })
        .collect()
}

/// The stored active id, or the preset when storage is absent/empty
/// (`readActivePet` in React: a storage failure falls back the same way).
fn active_from(raw: Option<&str>) -> String {
    match raw {
        Some(id) if !id.is_empty() => id.to_owned(),
        _ => PRESET_ID.to_owned(),
    }
}

// Match encodeURIComponent's unescaped set; encode UTF-8 bytes, not scalars.
fn encode_segment(id: &str) -> String {
    use std::fmt::Write;
    let mut segment = String::new();
    for byte in id.bytes() {
        if byte.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&byte) {
            segment.push(char::from(byte));
        } else {
            write!(segment, "%{byte:02X}").unwrap();
        }
    }
    segment
}

/// `DELETE /api/pets/{id}` with the `{}` body the BFF requires on
/// state-changing requests (`petEndpoints.deletePet` in React).
fn delete_request(id: &str) -> FetchRequest {
    FetchRequest { method: "DELETE".into(), url: format!("{LIST_URL}/{}", encode_segment(id)), body: Some("{}".into()) }
}

#[derive(Default, PartialEq)]
enum List {
    #[default]
    Loading,
    Ready(Vec<PetEntry>),
    Error,
}

/// A begun delete flight. `visit` + `seq` must both still match for its
/// completion to apply, so a flight from a previous visit can neither
/// clear the new visit's busy state nor announce into it.
#[derive(Clone)]
struct DeleteTicket {
    visit: u64,
    seq: u64,
    id: String,
    request: FetchRequest,
}

/// Pets state, mirroring `usePets` plus the inline-confirm row state:
/// one list, the active choice, a single delete flight and a single
/// failed-delete note.
pub struct PetsState {
    visit: u64,
    request: u64,
    started: Cell<Option<u64>>,
    list: List,
    active_id: String,
    retrying: bool,
    confirm_id: Option<String>,
    deleting_id: Option<String>,
    delete_failed_id: Option<String>,
    flight: Option<DeleteTicket>,
    delete_seq: u64,
    edit: edit::EditState,
    edit_seq: u64,
}

impl Default for PetsState {
    fn default() -> Self {
        Self {
            visit: 0,
            request: 0,
            started: Cell::default(),
            list: List::default(),
            active_id: PRESET_ID.to_owned(),
            retrying: false,
            confirm_id: None,
            deleting_id: None,
            delete_failed_id: None,
            flight: None,
            delete_seq: 0,
            edit: edit::EditState::default(),
            edit_seq: 0,
        }
    }
}

impl PetsState {
    /// Per-visit reset (React remounts the sub-view): the stored choice is
    /// re-read, the list restarts, and any in-flight answer for the
    /// previous visit is stale. Storage reads are best effort.
    pub(crate) fn enter(&mut self) {
        let stored = crate::bridge::storage_get(ACTIVE_KEY).ok().flatten();
        self.reset(stored.as_deref());
    }
    pub(crate) fn leave(&mut self) {
        self.reset(None);
    }
    fn reset(&mut self, stored: Option<&str>) {
        let (visit, request) = (self.visit.wrapping_add(1), self.request.wrapping_add(1));
        *self = Self { visit, request, active_id: active_from(stored), ..Self::default() };
    }
    fn row(&self, id: &str) -> Option<&PetEntry> {
        match &self.list {
            List::Ready(rows) => rows.iter().find(|row| row.id == id),
            _ => None,
        }
    }
    /// Selects the preset or a known pet, persisting best effort (the
    /// in-memory choice still applies when storage refuses, like React).
    /// Unknown ids, rows from a non-ready list and re-selecting the
    /// current choice are no-ops.
    fn set_active(&mut self, id: &str, persist: impl FnOnce(&str) -> Result<(), String>) -> bool {
        let known = id == PRESET_ID || self.row(id).is_some();
        if !known || self.active_id == id {
            return false;
        }
        self.active_id = id.to_owned();
        let _ = persist(id);
        true
    }
    /// Stale-choice revalidation after a successful load: a non-preset
    /// active id the server no longer lists falls back to the preset and
    /// that fallback is persisted.
    fn revalidate(&mut self, persist: impl FnOnce(&str) -> Result<(), String>) {
        let stale = self.active_id != PRESET_ID && matches!(&self.list, List::Ready(rows) if !rows.iter().any(|r| r.id == self.active_id));
        if stale {
            self.active_id = PRESET_ID.to_owned();
            let _ = persist(PRESET_ID);
        }
    }
    #[cfg(any(test, target_arch = "wasm32"))]
    fn start_load(&self) -> Option<u64> {
        let request = self.request;
        // Short-circuit first: arming the flag when not loading would
        // poison the next genuine load (the Agents precedent).
        (matches!(self.list, List::Loading) && self.started.replace(Some(request)) != Some(request)).then_some(request)
    }
    /// Compare-then-clear the armed flight token: a stale completion
    /// must never consume a newer flight's arming (accounts precedent).
    #[cfg(any(test, target_arch = "wasm32"))]
    fn take_started(&self, request: u64) -> bool {
        if self.started.get() == Some(request) {
            self.started.set(None);
            true
        } else {
            false
        }
    }
    #[cfg(any(test, target_arch = "wasm32"))]
    fn finish_load(&mut self, request: u64, result: Option<Vec<PetEntry>>, tx: &mut Tx, persist: impl FnOnce(&str) -> Result<(), String>) -> bool {
        if !self.take_started(request) {
            return false;
        }
        match result {
            Some(rows) => {
                self.list = List::Ready(rows);
                self.revalidate(persist);
            }
            None => self.list = List::Error,
        }
        if std::mem::take(&mut self.retrying) {
            settle(tx, if matches!(self.list, List::Error) { RETRY } else { heading() });
        }
        true
    }
    /// Opens the inline confirmation for one row (React `startConfirm`):
    /// a failed-delete note from a previous ask does not carry over.
    fn ask_delete(&mut self, id: &str) -> bool {
        let allowed = self.flight.is_none() && self.row(id).is_some();
        if allowed {
            self.confirm_id = Some(id.into());
            self.delete_failed_id = None;
        }
        allowed
    }
    /// Closes the inline confirmation; never during its own flight
    /// (React disables Cancel while deleting).
    fn cancel_delete(&mut self) -> bool {
        if self.flight.is_some() || self.confirm_id.is_none() {
            return false;
        }
        self.confirm_id = None;
        self.delete_failed_id = None;
        true
    }
    /// Begins the single delete flight; the caller's `DELETE` runs from
    /// the returned ticket. The list is untouched here — no optimistic
    /// write: only the post-delete re-read (or its failure) applies.
    fn begin_delete(&mut self, id: &str) -> Option<DeleteTicket> {
        if self.flight.is_some() || self.confirm_id.as_deref() != Some(id) || self.row(id).is_none() {
            return None;
        }
        self.delete_seq = self.delete_seq.wrapping_add(1);
        let ticket = DeleteTicket { visit: self.visit, seq: self.delete_seq, id: id.into(), request: delete_request(id) };
        self.deleting_id = Some(id.into());
        self.delete_failed_id = None;
        self.flight = Some(ticket.clone());
        Some(ticket)
    }
    /// Delete completion. Failure keeps the row, the confirmation and
    /// the list, and records the failed id for the inline note (React
    /// `runDelete` catch). Success closes the confirmation, resets a
    /// deleted-active choice to the preset (persisted once, after the
    /// re-read revalidation would also have caught it) and applies the
    /// re-read list; a failed re-read lands on the load-error state.
    fn finish_delete(
        &mut self,
        visit: u64,
        seq: u64,
        id: &str,
        ok: bool,
        reload: Option<Vec<PetEntry>>,
        tx: &mut Tx,
        persist: impl FnOnce(&str) -> Result<(), String>,
    ) -> bool {
        // Compare-then-clear, like `take_started`: a stale completion (or
        // its re-read payload) must never consume a rearmed flight.
        let current = self.flight.as_ref().is_some_and(|flight| flight.visit == visit && flight.seq == seq && flight.id == id);
        if !current {
            return false;
        }
        self.flight = None;
        self.deleting_id = None;
        if !ok {
            self.delete_failed_id = Some(id.into());
            settle(tx, &cancel_key(id));
            return true;
        }
        self.delete_failed_id = None;
        self.confirm_id = None;
        let mut changed = self.active_id == id;
        if changed {
            self.active_id = PRESET_ID.to_owned();
        }
        match reload {
            Some(rows) => {
                let stale = self.active_id != PRESET_ID && !rows.iter().any(|row| row.id == self.active_id);
                self.list = List::Ready(rows);
                if stale {
                    self.active_id = PRESET_ID.to_owned();
                    changed = true;
                }
            }
            None => self.list = List::Error,
        }
        if changed {
            let _ = persist(PRESET_ID);
        }
        settle(tx, if matches!(self.list, List::Error) { RETRY } else { heading() });
        true
    }
}

fn settle(tx: &mut Tx, key: &str) {
    if matches!(tx.focused(), None | Some(STATUS)) {
        tx.focus(key, false);
    }
}

#[cfg(target_arch = "wasm32")]
async fn fetch_pets() -> Option<Vec<PetEntry>> {
    let response = crate::bridge::fetch(&FetchRequest { method: "GET".into(), url: LIST_URL.into(), body: None }).await.ok()?;
    pets_from(response.status, &response.body)
}

#[cfg(not(target_arch = "wasm32"))]
pub(crate) fn spawn_load(_: &AppState) {}
#[cfg(target_arch = "wasm32")]
pub(crate) fn spawn_load(state: &AppState) {
    if state.route != ROUTE {
        return;
    }
    let Some(handle) = state.handle.clone() else {
        return;
    };
    let Some(request) = state.settings.pets.start_load() else {
        return;
    };
    wasm_bindgen_futures::spawn_local(async move {
        let result = fetch_pets().await;
        handle.update_if(move |state, tx| {
            state.route == ROUTE && state.settings.pets.finish_load(request, result, tx, |value| crate::bridge::storage_set(ACTIVE_KEY, value))
        });
    });
}

fn retry(state: &mut AppState, tx: &mut Tx) {
    let pets = &mut state.settings.pets;
    if state.route == ROUTE && matches!(pets.list, List::Error) {
        pets.list = List::Loading;
        pets.request = pets.request.wrapping_add(1);
        pets.retrying = true;
        tx.focus(STATUS, false);
        spawn_load(state);
    }
}

fn select(state: &mut AppState, id: &str) {
    if state.route == ROUTE {
        state.settings.pets.set_active(id, |value| crate::bridge::storage_set(ACTIVE_KEY, value));
    }
}

/// Opens the inline confirmation and focuses its Cancel button, the
/// Rune equivalent of React's `autoFocus` on the cancel button.
fn ask_delete(state: &mut AppState, tx: &mut Tx, id: &str) {
    if state.route == ROUTE && state.settings.pets.ask_delete(id) {
        tx.focus(cancel_key(id), false);
    }
}

/// Cancels the inline confirmation and restores focus to the row's
/// Delete trigger, like React's `cancelRef` return focus.
fn cancel_delete(state: &mut AppState, tx: &mut Tx, id: &str) {
    if state.route == ROUTE && state.settings.pets.cancel_delete() {
        tx.focus(delete_key(id), false);
    }
}

fn confirm_delete(state: &mut AppState, tx: &mut Tx, id: &str) {
    if state.route != ROUTE {
        return;
    }
    let Some(ticket) = state.settings.pets.begin_delete(id) else {
        return;
    };
    let DeleteTicket { visit, seq, id, request } = ticket;
    #[cfg(target_arch = "wasm32")]
    if let Some(handle) = state.handle.clone() {
        tx.focus(STATUS, false);
        wasm_bindgen_futures::spawn_local(async move {
            let ok = crate::bridge::fetch(&request).await.map_or(false, |response| (200..300).contains(&response.status));
            // Re-read after a successful delete: the list the server
            // holds is authoritative, never a locally edited one. A
            // failed re-read applies as the load-error state.
            let reload = if ok { fetch_pets().await } else { None };
            handle.update_if(move |state, tx| {
                state.route == ROUTE
                    && state.settings.pets.finish_delete(visit, seq, &id, ok, reload, tx, |value| crate::bridge::storage_set(ACTIVE_KEY, value))
            });
        });
        return;
    }
    // Native/headless has no browser; synthetic deletes fail
    // synchronously. No intervening frame applies a park or allows
    // user movement, so return directly to the safe action.
    #[cfg(not(target_arch = "wasm32"))]
    let _ = &request;
    tx.focus(cancel_key(&id), false);
    state.settings.pets.finish_delete(visit, seq, &id, false, None, tx, |value| crate::bridge::storage_set(ACTIVE_KEY, value));
}

mod render;
pub use render::view;

#[cfg(test)]
#[path = "pets_screen_tests.rs"]
mod tests;
