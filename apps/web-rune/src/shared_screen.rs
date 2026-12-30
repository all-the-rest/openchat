//! Anonymous shared-chat destination (`/shared/:token`), porting
//! `apps/web/src/pages/SharedChatPage.tsx` and its `shareApi.sharedChat`
//! call. The route is public by construction (the M5-0b1 auth bootstrap
//! renders it without a probe, including on a failed boot): this screen is
//! independent of the auth context, works identically signed-in or out,
//! and never redirects to login.
//!
//! Lifecycle mirrors the React effect: a decoded-empty token is `unknown`
//! without a fetch; otherwise the anonymous
//! `GET /api/share/<encodeURIComponent(token)>` runs behind a
//! `(visit, seq)` ticket. Switching tokens or leaving the route bumps the
//! visit so a stale in-flight answer drops; re-applying the same URL does
//! not refetch. `404` (expired, revoked, unknown and deleted-chat links
//! are indistinguishable at the BFF) maps to `unknown`; every other
//! failure — other 4xx, 5xx, transport, malformed payload — maps to
//! `failed` with the ticket-fenced retry button. The token itself lives
//! only in `Route::SharedChat` state, never in this state, labels, test
//! ids or logs.

use crate::{
    app::AppState,
    app_router::Route,
    bridge::FetchResponse,
    i18n,
};
use rune::Tx;

pub(crate) mod model;
mod browser;
mod view;

pub(crate) use browser::spawn;
pub(crate) use view::view;

use model::SharedChat;

pub(crate) type Ticket = (u64, u64);

#[derive(Clone, Debug, PartialEq)]
pub(crate) enum Phase {
    Loading,
    Ready(SharedChat),
    Unknown,
    Failed,
}

impl Default for Phase {
    fn default() -> Self {
        Self::Loading
    }
}

#[derive(Default)]
pub(crate) struct State {
    pub(crate) phase: Phase,
    /// Bumped on every destination entry/exit; stale tickets never apply.
    visit: u64,
    /// Bumped per fetch attempt (React's `attempt` retry counter).
    seq: u64,
    in_flight: Option<Ticket>,
}

impl State {
    pub(crate) fn ticket(&self) -> Option<Ticket> {
        self.in_flight
    }

    /// Applies a fetch completion only for the ticket that issued it.
    /// `404` is `unknown`; 2xx parses the payload (malformed is `failed`);
    /// every other status and transport errors are `failed`, matching
    /// React's `error instanceof ApiError && error.status === 404` split.
    pub(crate) fn apply_result(
        &mut self,
        ticket: Ticket,
        result: Result<FetchResponse, String>,
    ) -> bool {
        if self.in_flight != Some(ticket) {
            return false;
        }
        self.in_flight = None;
        self.phase = match result {
            Ok(response) if response.status == 404 => Phase::Unknown,
            Ok(response) if (200..300).contains(&response.status) => {
                model::parse_chat(&response.body).map_or(Phase::Failed, Phase::Ready)
            }
            _ => Phase::Failed,
        };
        true
    }

    /// Retry from the failed branch only (React increments `attempt`):
    /// back to loading behind a fresh seq ticket.
    pub(crate) fn begin_retry(&mut self) -> Option<Ticket> {
        if !matches!(self.phase, Phase::Failed) {
            return None;
        }
        self.seq = self.seq.wrapping_add(1);
        self.phase = Phase::Loading;
        let ticket = (self.visit, self.seq);
        self.in_flight = Some(ticket);
        Some(ticket)
    }

    /// Document title per React's title effect: the chat title when ready,
    /// the unknown-link title when unknown, and no change while loading or
    /// failed (`None` leaves the generic route title `enter` installed).
    pub(crate) fn document_title(&self, locale: usize) -> Option<String> {
        match &self.phase {
            Phase::Ready(chat) => Some(chat.title.clone()),
            Phase::Unknown => Some(
                i18n::text_in(locale, i18n::key("share.unknownTitle")).to_owned(),
            ),
            Phase::Loading | Phase::Failed => None,
        }
    }
}

/// Route-change hook: entering the shared route arms a fresh fetch ticket
/// (empty decoded token goes straight to `unknown`, as React's
/// `if (!token)` guard); leaving it invalidates any in-flight answer.
pub(crate) fn destination(state: &mut AppState) {
    let shared = &mut state.shared;
    shared.visit = shared.visit.wrapping_add(1);
    shared.in_flight = None;
    shared.phase = Phase::Loading;
    if let Route::SharedChat(raw) = &state.route {
        let token = model::decode_token_segment(raw);
        shared.seq = shared.seq.wrapping_add(1);
        if token.is_empty() {
            shared.phase = Phase::Unknown;
        } else {
            shared.in_flight = Some((shared.visit, shared.seq));
        }
    }
}

/// Retry button press: re-run the anonymous fetch behind a fresh ticket.
pub(crate) fn retry(state: &mut AppState, _tx: &mut Tx) {
    if state.shared.begin_retry().is_some() {
        spawn(state);
    }
}

#[cfg(test)]
mod tests;
