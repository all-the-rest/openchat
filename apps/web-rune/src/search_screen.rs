//! Native Search screen (`Route::Search`), porting `apps/web/src/search/`:
//! `SearchPage.tsx`, `SearchResults.tsx`, `useSearch.ts` and `sources.ts`.
//!
//! The query is owned by app state and synced with the URL (`?q=…&scope=all`)
//! the same way the router syncs pathname: typing writes the URL with
//! `replace_url` without committing, while a query that arrives in the URL is
//! committed (so `web` is included). A 250 ms debounce precedes every request
//! and a monotonic generation rejects stale timers and responses. The source
//! choice is never widened: a source the host lacks is dropped from the BFF
//! request but kept selected, and availability learned from a response never
//! retriggers a query loop.

use crate::{app::AppState, bridge::FetchRequest};
use rune::{InputBudget, TextEdit, Tx};
use std::collections::HashSet;

pub(crate) mod model;
pub(crate) use model::{GroupState, Hit, Response, SOURCES, Source};
mod parts;
mod view;
pub(crate) use view::{status, view};
#[cfg(target_arch = "wasm32")]
mod browser;
#[cfg(target_arch = "wasm32")]
pub(crate) use browser::{mount, spawn};
#[cfg(test)]
mod tests;
#[cfg(test)]
mod view_tests;

fn edit_for(value: &str) -> TextEdit {
    TextEdit::new(value).with_input_budget(InputBudget::utf16_user(model::MAX_QUERY_LENGTH))
}

/// `initialSelection(scope)` from `SearchPage.tsx`: bare `/search` is chat-only,
/// `scope=all` is the multi-source surface.
fn initial_selection(scope: Option<&str>) -> [bool; 4] {
    if scope == Some("all") {
        [true; 4]
    } else {
        [true, false, false, false]
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(crate) enum Status {
    #[default]
    Idle,
    Loading,
    Ready,
    Error,
}

#[derive(Debug)]
pub(crate) struct State {
    pub(crate) query: TextEdit,
    /// Trimmed committed query; `web` leaves the BFF only when this equals the
    /// trimmed typed query.
    pub(crate) committed: String,
    pub(crate) scope: Option<String>,
    /// User's source choice, canonical order (`SOURCES`); never narrowed by
    /// host availability.
    pub(crate) selected: [bool; 4],
    /// Availability learned from the last response; starts as all four.
    pub(crate) available: [bool; 4],
    pub(crate) status: Status,
    pub(crate) response: Option<Response>,
    /// Incremented by Enter and Retry (mirrors `useSearch` `attempt`).
    pub(crate) attempt: u64,
    /// Invalidated by every action that cancels a debounce or in-flight fetch.
    pub(crate) generation: u64,
    /// Stable across query changes and sidebar retries, invalidated on exit.
    visit: u64,
    pub(crate) pending_timer: Option<u64>,
    pub(crate) timer_scheduled: bool,
    pub(crate) in_flight: Option<u64>,
    pub(crate) unarchived: HashSet<String>,
    pub(crate) unarchiving: bool,
    pub(crate) unarchive_failed: bool,
}

impl Default for State {
    fn default() -> Self {
        Self {
            query: edit_for(""),
            committed: String::new(),
            scope: None,
            selected: initial_selection(None),
            available: [true; 4],
            status: Status::Idle,
            response: None,
            attempt: 0,
            generation: 0,
            visit: 0,
            pending_timer: None,
            timer_scheduled: false,
            in_flight: None,
            unarchived: HashSet::new(),
            unarchiving: false,
            unarchive_failed: false,
        }
    }
}

impl State {
    pub(crate) fn query_text(&self) -> String {
        self.query.text.to_owned()
    }

    pub(crate) fn trimmed(&self) -> String {
        self.query.text.trim().to_owned()
    }

    /// `useSearch.uncommitted`: true only while a non-blank typed query differs
    /// from the committed one.
    pub(crate) fn uncommitted(&self) -> bool {
        let trimmed = self.trimmed();
        !trimmed.is_empty() && self.committed != trimmed
    }

    #[cfg(test)]
    pub(crate) fn selected_sources(&self) -> Vec<Source> {
        SOURCES
            .into_iter()
            .filter(|s| self.selected[s.index()])
            .collect()
    }

    /// `SearchPage.requestable`: selected sources the host can query.
    pub(crate) fn requestable(&self) -> Vec<Source> {
        SOURCES
            .into_iter()
            .filter(|s| self.selected[s.index()] && self.available[s.index()])
            .collect()
    }

    /// `useSearch` request sources: availability narrows the request, and
    /// `web` is included only for a committed query.
    pub(crate) fn request_sources(&self) -> Vec<Source> {
        let trimmed = self.trimmed();
        self.requestable()
            .into_iter()
            .filter(|s| *s != Source::Web || self.committed == trimmed)
            .collect()
    }

    /// `SearchPage.canToggleOff`: the last requestable selected source cannot
    /// be switched off, so the fieldset never goes empty.
    pub(crate) fn can_toggle_off(&self, source: Source) -> bool {
        if self.requestable().contains(&source) {
            self.requestable().len() > 1
        } else {
            true
        }
    }

    pub(crate) fn web_hint(&self) -> bool {
        self.uncommitted()
            && self.selected[Source::Web.index()]
            && self.available[Source::Web.index()]
    }

    /// `SearchPage`: `query.trim().length > 0 && requestable.length === 0`.
    pub(crate) fn no_sources(&self) -> bool {
        !self.trimmed().is_empty() && self.requestable().is_empty()
    }

    /// `SearchResults`: idle prompt when idle or blank query.
    pub(crate) fn idle_prompt(&self) -> bool {
        matches!(self.status, Status::Idle) || self.trimmed().is_empty()
    }

    fn invalidate(&mut self) {
        self.generation += 1;
        self.pending_timer = None;
        self.timer_scheduled = false;
        self.in_flight = None;
    }

    /// Full per-mount reset while keeping the generation monotonic, so stale
    /// debounce timers, fetches and unarchive completions from a previous
    /// visit can never apply to a new screen instance.
    fn reset_keep_generation(&mut self) {
        let generation = self.generation + 1;
        *self = Self {
            generation,
            visit: generation,
            ..Self::default()
        };
    }

    /// Empty trimmed query resets to idle with a cleared response; otherwise
    /// arm the debounce at the current generation (as `useSearch` does).
    fn schedule(&mut self) {
        if self.trimmed().is_empty() {
            self.status = Status::Idle;
            self.response = None;
            self.pending_timer = None;
            return;
        }
        self.pending_timer = Some(self.generation);
    }

    /// Applies a URL arrival (initial deep link, popstate, same-route query or
    /// scope change). A `q` that differs from the typed query is committed, as
    /// in React where `q` lives in the URL.
    pub(crate) fn on_url(&mut self, url: &str, on_route: bool, route_changed: bool) -> bool {
        if !on_route {
            self.reset_keep_generation();
            return false;
        }
        let (q, scope) = model::parse_query(url);
        let mut changed = false;
        if scope != self.scope {
            self.scope = scope;
            self.selected = initial_selection(self.scope.as_deref());
            changed = true;
        }
        let q = q.unwrap_or_default();
        if q != self.query_text() {
            self.query = edit_for(&q);
            self.committed = q.trim().to_owned();
            changed = true;
        } else if route_changed && !q.trim().is_empty() {
            self.committed = q.trim().to_owned();
            changed = true;
        }
        if changed {
            self.invalidate();
            self.schedule();
        }
        changed
    }

    /// Called after the bound `TextEdit` changes. Writes the canonical URL
    /// (without committing the query) and restarts the debounce.
    pub(crate) fn on_edit(&mut self) -> String {
        self.invalidate();
        self.schedule();
        model::url_for(self.scope.as_deref(), &self.query_text())
    }

    /// Enter submit: commits the trimmed query and increments `attempt`.
    pub(crate) fn submit(&mut self) {
        self.committed = self.trimmed();
        self.attempt += 1;
        self.invalidate();
        self.schedule();
    }

    /// Retry re-runs the current query (attempt counter, debounce).
    pub(crate) fn retry(&mut self) {
        self.attempt += 1;
        self.invalidate();
        self.schedule();
    }

    /// Source checkbox toggle; selection order stays canonical.
    pub(crate) fn toggle(&mut self, source: Source) {
        let index = source.index();
        if self.selected[index] && !self.can_toggle_off(source) {
            return;
        }
        self.selected[index] = !self.selected[index];
        self.invalidate();
        self.schedule();
    }

    /// Fires the debounced request only if its timer generation is still live;
    /// bumps into the in-flight generation so older answers cannot land.
    /// Returns `(changed, request)`: an armed timer that finds no requestable
    /// source still changes visible state (no-sources / idle), so callers must
    /// repaint even when `request` is `None`.
    pub(crate) fn fire_with_change(&mut self, generation: u64) -> (bool, Option<FetchRequest>) {
        let armed = self.generation == generation && self.pending_timer == Some(generation);
        if !armed {
            return (false, None);
        }
        self.pending_timer = None;
        self.timer_scheduled = false;
        let sources = self.request_sources();
        if sources.is_empty() {
            self.status = Status::Idle;
            self.response = None;
            return (true, None);
        }
        self.status = Status::Loading;
        self.in_flight = Some(generation);
        (
            true,
            Some(model::search_request(&self.query_text(), &sources)),
        )
    }

    #[cfg(test)]
    pub(crate) fn fire(&mut self, generation: u64) -> Option<FetchRequest> {
        self.fire_with_change(generation).1
    }

    /// Applies a response only for the generation that issued it.
    pub(crate) fn finish(&mut self, generation: u64, result: Option<Response>) -> bool {
        if self.generation != generation || self.in_flight != Some(generation) {
            return false;
        }
        self.in_flight = None;
        match result {
            Some(response) => {
                self.available = SOURCES.map(|s| response.available.contains(&s));
                self.response = Some(response);
                self.status = Status::Ready;
            }
            None => self.status = Status::Error,
        }
        true
    }

    pub(crate) fn begin_unarchive(&mut self, session_id: &str) -> bool {
        if self.unarchiving || session_id.is_empty() {
            return false;
        }
        self.unarchiving = true;
        self.unarchive_failed = false;
        true
    }

    /// Applies an unarchive completion only for the generation that started it;
    /// a delayed PATCH after leaving and reopening Search is dropped.
    pub(crate) fn finish_unarchive(&mut self, visit: u64, session_id: &str, ok: bool) -> bool {
        if self.visit != visit || !self.unarchiving {
            return false;
        }
        self.unarchiving = false;
        if ok {
            self.unarchived.insert(session_id.to_owned());
            self.unarchive_failed = false;
        } else {
            self.unarchive_failed = true;
        }
        true
    }

    /// Flat `[data-search-result]` focus order, group order preserved.
    pub(crate) fn hit_focus_keys(&self) -> Vec<String> {
        self.response
            .as_ref()
            .map(|r| {
                r.groups
                    .iter()
                    .flat_map(|g| g.hits.iter().map(Hit::focus_key))
                    .collect()
            })
            .unwrap_or_default()
    }
}

/// The visit spans sidebar retries, while query generation changes on
/// every edit. Settle the write across edits but never refocus an older query.
#[cfg(any(test, target_arch = "wasm32"))]
fn settle_unarchive(
    s: &mut AppState,
    tx: &mut Tx,
    visit: u64,
    query: u64,
    id: &str,
    focus_key: String,
    row: Option<crate::history::Session>,
) -> bool {
    let row = row.filter(|r| r.id == id && !r.archived);
    if !s.search.finish_unarchive(visit, id, row.is_some()) {
        return false;
    }
    if let Some(row) = row {
        s.history.unarchived(row);
        if s.search.generation == query {
            tx.focus(focus_key, false);
        }
    }
    true
}

/// Route-change / identity-boundary hook: full per-mount reset so no selection,
/// availability, query or committed value leaks into a new arrival. The URL
/// sync afterwards re-derives everything from the arrival URL.
pub(crate) fn destination(s: &mut AppState) {
    s.search.reset_keep_generation();
}

/// Bound `TextEdit::on_change` handler: writes the URL and restarts debounce.
pub(crate) fn on_edit(s: &mut AppState, tx: &mut Tx) {
    let url = s.search.on_edit();
    let _ = tx.replace_url(&url);
    #[cfg(target_arch = "wasm32")]
    browser::spawn(s);
}

pub(crate) fn submit(s: &mut AppState) {
    s.search.submit();
    #[cfg(target_arch = "wasm32")]
    browser::spawn(s);
}

pub(crate) fn retry(s: &mut AppState) {
    s.search.retry();
    #[cfg(target_arch = "wasm32")]
    browser::spawn(s);
}

pub(crate) fn toggle(s: &mut AppState, source: Source) {
    s.search.toggle(source);
    #[cfg(target_arch = "wasm32")]
    browser::spawn(s);
}

/// ArrowDown/ArrowUp focus walk over `[data-search-result]`.
///
/// The starting index is derived from actual focus each keypress (`Tx::focused`),
/// never from a cached index: the query input starts at the first hit, a hit
/// moves ±1 clamped to the current response's length, and a stale focus key
/// from a shorter prior response falls back to the first hit (no OOB panic).
pub(crate) fn arrow(s: &mut AppState, tx: &mut Tx, down: bool) -> bool {
    let keys = s.search.hit_focus_keys();
    if keys.is_empty() {
        return false;
    }
    let current = tx
        .focused()
        .and_then(|focused| keys.iter().position(|key| key == focused));
    let next = match current {
        Some(index) if down => (index + 1).min(keys.len() - 1),
        Some(index) => index.saturating_sub(1),
        None => 0,
    };
    let Some(key) = keys.get(next) else {
        return false;
    };
    tx.focus(key.clone(), false);
    true
}
