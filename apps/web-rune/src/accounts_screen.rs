//! Full-app Accounts settings (#165/#261), mirroring React's
//! `useAccountsSettings`/`AccountsSettings` and the BFF routes in
//! `account-admin-routes.ts`: list accounts, assign roles and
//! disable/enable them. The BFF enforces every rule; this screen only
//! mirrors it so it never offers an action the server would refuse — an
//! admin only administers regular users, a super-admin everyone else,
//! nobody their own account, and the last-super-admin protections stay
//! server-side (a refused PATCH surfaces as `accounts.actionFailed`).
//!
//! Viewer identity is fetched independently from `GET /api/auth/me`
//! (`user` email + `role`); like React, "self" is email equality against
//! that viewer, never an id from the list. The list comes from
//! `GET /api/accounts`, which only admins may read: a genuine non-admin
//! viewer sees the forbidden message and no list is rendered, while a
//! failed viewer probe is a distinct load error whose Retry re-probes
//! both endpoints. Mutations are
//! `PATCH /api/accounts/:id/role` and `PATCH …/:id/disabled` with an
//! encoded id segment, one flight at a time, and the list is reloaded
//! from the server after every successful mutation (React's `run`).
//!
//! The one-time invite reveal (`POST /api/accounts/invites`) is JS-owned:
//! this screen sends only closed bridge intents (create with a monotonic
//! generation + locale, dismiss on hide/leave) and keeps a
//! credential-free `InvitePhase`; the revealed link and its clipboard
//! copy live solely in the bridge host overlay, never in Rust state.
//! Leaving or re-entering dismisses the current generation before any
//! state is cleared, because the bridge host outlives routes. Account
//! deletion is likewise out of scope (React's settings page has no
//! delete UI). Role choice deviates from React's `<select>`: pressable
//! role chips carry the same value/disabled semantics, as in the
//! `accounts.rs` island.

mod state;
mod view;

pub use state::AccountsState;
pub use view::view;

pub(crate) use state::{AccountRow, InvitePhase, List};
#[cfg(any(test, target_arch = "wasm32"))]
pub(crate) use state::{Viewer, accounts_from, viewer_from};
#[cfg(test)]
pub(crate) use state::{may_administer, may_assign_role};

use rune::Tx;

use crate::i18n::{self, key};
use crate::{
    app::AppState,
    app_router::{Route, SettingsSection},
    bridge::FetchRequest,
};
use state::Mutation;

const ROUTE: Route = Route::Settings(SettingsSection::Accounts);
const STATUS: &str = "accounts-status";
const RETRY: &str = "accounts-retry";
const INVITE_CREATE: &str = "invite-create";
const INVITE_ERROR: &str = "invite-error";
const INVITE_HIDE: &str = "invite-hide";
const ROLES: [&str; 3] = ["user", "admin", "super-admin"];

fn t(name: &str) -> &'static str {
    i18n::text(key(name))
}

#[cfg(target_arch = "wasm32")]
async fn fetch_viewer() -> Option<Viewer> {
    let response = crate::bridge::fetch(&FetchRequest {
        method: "GET".into(),
        url: "/api/auth/me".into(),
        body: None,
    })
    .await
    .ok()?;
    viewer_from(response.status, &response.body)
}
#[cfg(target_arch = "wasm32")]
async fn fetch_accounts() -> Option<Vec<AccountRow>> {
    let response = crate::bridge::fetch(&FetchRequest {
        method: "GET".into(),
        url: "/api/accounts".into(),
        body: None,
    })
    .await
    .ok()?;
    accounts_from(response.status, &response.body)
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
    let Some(request) = state.settings.accounts.start_load() else {
        return;
    };
    let boot_viewer = state.auth.initial_viewer();
    wasm_bindgen_futures::spawn_local(async move {
        // Independently: the viewer probe and the list fetch do not gate
        // each other; finish_load combines them (a non-admin viewer
        // discards any list, mirroring React's admin-only effect).
        let viewer = match boot_viewer { Some(v) => Some(v), None => fetch_viewer().await };
        let accounts = fetch_accounts().await;
        handle.update_if(move |state, tx| {
            let changed = state.route == ROUTE
                && state
                    .settings
                    .accounts
                    .finish_load(request, viewer, accounts, tx);
            if changed {
                tx.invalidate_memos_by_prefix("");
            }
            changed
        });
    });
}
#[cfg(not(target_arch = "wasm32"))]
fn spawn_reload(_: &AppState) {}
#[cfg(target_arch = "wasm32")]
fn spawn_reload(state: &AppState) {
    if state.route != ROUTE {
        return;
    }
    let Some(handle) = state.handle.clone() else {
        return;
    };
    let Some(request) = state.settings.accounts.start_load() else {
        return;
    };
    wasm_bindgen_futures::spawn_local(async move {
        let accounts = fetch_accounts().await;
        handle.update_if(move |state, tx| {
            state.route == ROUTE && state.settings.accounts.finish_reload(request, accounts, tx)
        });
    });
}

fn run_mutation(state: &mut AppState, tx: &mut Tx, mutation: Mutation) {
    if state.route != ROUTE {
        return;
    }
    tx.focus(STATUS, false);
    let Mutation {
        visit,
        seq,
        id,
        request,
    } = mutation;
    #[cfg(not(target_arch = "wasm32"))]
    let _ = &request;
    #[cfg(target_arch = "wasm32")]
    if let Some(handle) = state.handle.clone() {
        let flight_id = id.clone();
        wasm_bindgen_futures::spawn_local(async move {
            let ok = crate::bridge::fetch(&request)
                .await
                .map_or(false, |response| (200..300).contains(&response.status));
            // React reloads after a successful mutation so the page shows
            // the server's truth; a failed reload lands on the load-error
            // state via finish_mutation's apply_list.
            let reload = if ok { fetch_accounts().await } else { None };
            handle.update_if(move |state, tx| {
                state.route == ROUTE
                    && state
                        .settings
                        .accounts
                        .finish_mutation(visit, seq, &flight_id, ok, reload, tx)
            });
        });
        return;
    }
    // Native/headless has no browser; synthetic mutations fail
    // synchronously (the notifications precedent), parked on STATUS.
    state
        .settings
        .accounts
        .finish_mutation(visit, seq, &id, false, None, tx);
}

/// Invite create flight, mirroring `run_mutation`'s guard shape: the
/// route is checked on entry and again in the completion closure, and
/// `finish_create` re-checks `(visit, generation)`. No focus is parked
/// or stolen here — success leaves focus where the user put it (the
/// host overlay focuses its own input), failure focuses the canvas
/// invite-error alert inside `finish_create`.
fn run_create(state: &mut AppState, tx: &mut Tx, visit: u64, generation: u32) {
    #[cfg(target_arch = "wasm32")]
    if let Some(handle) = state.handle.clone() {
        let locale = state.locale().to_owned();
        wasm_bindgen_futures::spawn_local(async move {
            let outcome = crate::bridge::create_invite(generation, &locale).await;
            handle.update_if(move |state, tx| {
                let changed = state.route == ROUTE
                    && state
                        .settings
                        .accounts
                        .finish_create(visit, generation, outcome, tx);
                if changed {
                    tx.invalidate_memos_by_prefix("");
                }
                changed
            });
        });
        return;
    }
    // Native/headless has no browser bridge; the stub outcome is Failed,
    // applied synchronously like a synthetic mutation failure.
    let outcome = crate::bridge::InviteCreateOutcome::Failed;
    state
        .settings
        .accounts
        .finish_create(visit, generation, outcome, tx);
}

fn create_invite(state: &mut AppState, tx: &mut Tx) {
    if state.route != ROUTE {
        return;
    }
    if let Some((visit, generation)) = state.settings.accounts.begin_create() {
        run_create(state, tx, visit, generation);
    }
}

fn hide_invite(state: &mut AppState, tx: &mut Tx) {
    if state.route == ROUTE && state.settings.accounts.hide_invite() {
        // The Hide button unmounts with the reveal; park focus on the
        // Create button that remains in the card.
        tx.focus(INVITE_CREATE, false);
    }
}

fn set_role(state: &mut AppState, tx: &mut Tx, id: &str, role: &str) {
    if state.route != ROUTE {
        return;
    }
    if let Some(mutation) = state.settings.accounts.begin_role(id, role) {
        run_mutation(state, tx, mutation);
    }
}
fn ask_disable(state: &mut AppState, tx: &mut Tx, id: &str) {
    if state.route == ROUTE && state.settings.accounts.ask_disable(id) {
        // The toggle the user pressed is replaced by the confirmation;
        // park focus on the always-present status line.
        tx.focus(STATUS, false);
    }
}
fn confirm_disable(state: &mut AppState, tx: &mut Tx, id: &str) {
    if state.route != ROUTE {
        return;
    }
    if let Some(mutation) = state.settings.accounts.begin_set_disabled(id, true) {
        run_mutation(state, tx, mutation);
    }
}
fn enable_account(state: &mut AppState, tx: &mut Tx, id: &str) {
    if state.route != ROUTE {
        return;
    }
    if let Some(mutation) = state.settings.accounts.begin_set_disabled(id, false) {
        run_mutation(state, tx, mutation);
    }
}
fn cancel_disable(state: &mut AppState, tx: &mut Tx) {
    if state.route == ROUTE {
        tx.focus(STATUS, false);
        state.settings.accounts.cancel_disable();
    }
}
fn retry(state: &mut AppState, tx: &mut Tx) {
    let accounts = &mut state.settings.accounts;
    if state.route == ROUTE && matches!(accounts.list, List::Error) {
        // A failed viewer probe retries both fetches; an accounts-only
        // failure keeps the known viewer and reloads just the list.
        let retry_viewer = accounts.viewer_unknown;
        accounts.list = List::Loading;
        accounts.retrying = true;
        tx.focus(STATUS, false);
        if retry_viewer {
            spawn_load(state);
        } else {
            spawn_reload(state);
        }
    }
}

#[cfg(test)]
#[path = "accounts_screen_tests.rs"]
mod tests;

#[cfg(test)]
#[path = "accounts_screen_invite_tests.rs"]
mod invite_tests;
