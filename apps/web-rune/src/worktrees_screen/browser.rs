//! Bridge flights and press handlers for the native `/worktrees`
//! screen: load/create/remove sequences, focus parking/settling and
//! the route-change reset (see the parent module for the contract).

use super::*;
use crate::app_router::Route;
use rune::Tx;

/// Route-change / identity-boundary reset: a fresh visit (generation
/// bump invalidates every in-flight completion) and, while on the
/// route, a fresh load.
pub(crate) fn reset(state: &mut AppState) {
    let old = &state.worktrees;
    state.worktrees = State {
        generation: old.generation.wrapping_add(1),
        request: old.request.wrapping_add(1),
        ..State::default()
    };
    spawn_load(state);
}

/// Initial mount (cold load at `/worktrees`): arms the first load when
/// the app starts on this route. Later arrivals load via `reset()` on
/// the route change plus `spawn_load` in the URL-change hook.
pub(crate) fn mount(state: &mut AppState) {
    spawn_load(state);
}

#[cfg(not(target_arch = "wasm32"))]
pub(crate) fn spawn_load(_state: &AppState) {}

#[cfg(target_arch = "wasm32")]
pub(crate) fn spawn_load(state: &AppState) {
    if !matches!(state.route, Route::Worktrees) {
        return;
    }
    let Some(handle) = state.handle.clone() else {
        return;
    };
    let Some(request) = state.worktrees.start_load() else {
        return;
    };
    let generation = state.worktrees.generation;
    wasm_bindgen_futures::spawn_local(async move {
        let result = fetch_list().await;
        handle.update_if(move |state, tx| {
            if !matches!(state.route, Route::Worktrees)
                || !state.worktrees.apply_load(generation, request, result)
            {
                return false;
            }
            if std::mem::take(&mut state.worktrees.retrying) {
                settle(
                    tx,
                    if state.worktrees.status == LoadStatus::Error {
                        RETRY
                    } else {
                        HEADING
                    },
                );
            }
            true
        });
    });
}

#[cfg(target_arch = "wasm32")]
async fn fetch_outcome(request: &FetchRequest) -> HttpOutcome {
    match crate::bridge::fetch(request).await {
        Ok(response) => HttpOutcome::Response(response.status, response.body),
        Err(_) => HttpOutcome::Transport,
    }
}
#[cfg(target_arch = "wasm32")]
async fn fetch_list() -> Option<WorktreeList> {
    list_from_outcome(&fetch_outcome(&list_request()).await)
}

pub(super) fn settle(tx: &mut Tx, key: &str) {
    if matches!(tx.focused(), None | Some(STATUS)) {
        tx.focus(key, false);
    }
}
fn settle_create_failed(tx: &mut Tx) {
    if matches!(tx.focused(), None | Some(STATUS | SUBMIT)) {
        tx.focus(SUBMIT, false);
    }
}
fn settle_remove_failed(tx: &mut Tx, button: &str) {
    if matches!(tx.focused(), None | Some(DIALOG_CONTENT)) {
        tx.focus(button, false);
    }
}

fn on_route(state: &AppState) -> bool {
    matches!(state.route, Route::Worktrees)
}

pub(crate) fn retry(state: &mut AppState, tx: &mut Tx) {
    if on_route(state) && state.worktrees.status == LoadStatus::Error {
        state.worktrees.status = LoadStatus::Loading;
        state.worktrees.request = state.worktrees.request.wrapping_add(1);
        state.worktrees.retrying = true;
        tx.focus(STATUS, false);
        spawn_load(state);
    }
}

pub(crate) fn submit_create(state: &mut AppState, tx: &mut Tx) {
    if !on_route(state) {
        return;
    }
    let Some(ticket) = state.worktrees.begin_create() else {
        return;
    };
    #[cfg(target_arch = "wasm32")]
    if let Some(handle) = state.handle.clone() {
        tx.focus(STATUS, false);
        let generation = ticket.generation;
        let seq = ticket.seq;
        let reload_seq = ticket.reload_seq;
        wasm_bindgen_futures::spawn_local(async move {
            let result = create_result_from(&fetch_outcome(&ticket.request).await);
            let created = matches!(result, CreateResult::Created(_));
            handle.update_if(move |state, tx| {
                if !on_route(state) {
                    return false;
                }
                match state.worktrees.apply_create(generation, seq, result) {
                    CreateApply::Ignored => false,
                    CreateApply::Failed => {
                        settle_create_failed(tx);
                        true
                    }
                    CreateApply::Reload => true,
                }
            });
            if created {
                let list = fetch_list().await;
                handle.update_if(move |state, tx| {
                    if !on_route(state) {
                        return false;
                    }
                    match state.worktrees.apply_reload(generation, reload_seq, list) {
                        Some(ReloadApply {
                            from_create: true,
                            loaded: false,
                        }) => {
                            settle(tx, RETRY);
                            true
                        }
                        Some(ReloadApply {
                            from_create: true,
                            loaded: true,
                        }) => {
                            // React leaves focus with the form's submit control
                            // after the post-create read, never on a status
                            // announcer.
                            settle(tx, SUBMIT);
                            true
                        }
                        Some(_) => true,
                        None => false,
                    }
                });
            }
        });
        return;
    }
    #[cfg(not(target_arch = "wasm32"))]
    let _ = &ticket.request;
    // Native/headless (and wasm without a handle) has no bridge: the
    // synthetic transport failure applies synchronously, like pets.
    let _ = state.worktrees.apply_create(
        ticket.generation,
        ticket.seq,
        CreateResult::Problem(CreateProblem::Failed),
    );
    tx.focus(SUBMIT, false);
}

pub(crate) fn open_remove(state: &mut AppState, tx: &mut Tx, directory: &str) {
    if on_route(state) && state.worktrees.open_remove(directory) {
        tx.focus(REMOVE_CANCEL, false);
    }
}

pub(crate) fn cancel_remove(state: &mut AppState, tx: &mut Tx) {
    if !on_route(state) {
        return;
    }
    if let Some(focus) = state.worktrees.cancel_remove() {
        tx.focus(&focus, false);
    }
}

pub(crate) fn submit_remove(state: &mut AppState, tx: &mut Tx, force: bool) {
    if !on_route(state) {
        return;
    }
    let Some(ticket) = state.worktrees.begin_remove(force) else {
        return;
    };
    #[cfg(target_arch = "wasm32")]
    if let Some(handle) = state.handle.clone() {
        tx.focus(DIALOG_CONTENT, false);
        let generation = ticket.generation;
        let seq = ticket.seq;
        let reload_seq = ticket.reload_seq;
        wasm_bindgen_futures::spawn_local(async move {
            let result = remove_result_from(&fetch_outcome(&ticket.request).await);
            let removed = result == RemoveResult::Removed;
            handle.update_if(move |state, tx| {
                if !on_route(state) {
                    return false;
                }
                match state.worktrees.apply_remove(generation, seq, result) {
                    RemoveApply::Ignored => false,
                    RemoveApply::Removed => {
                        tx.focus(HEADING, false);
                        true
                    }
                    RemoveApply::Problem(button) => {
                        settle_remove_failed(tx, button);
                        true
                    }
                }
            });
            if removed {
                let list = fetch_list().await;
                handle.update_if(move |state, _tx| {
                    on_route(state)
                        && state
                            .worktrees
                            .apply_reload(generation, reload_seq, list)
                            .is_some()
                });
            }
        });
        return;
    }
    #[cfg(not(target_arch = "wasm32"))]
    let _ = &ticket.request;
    let _ = state.worktrees.apply_remove(
        ticket.generation,
        ticket.seq,
        RemoveResult::Problem(RemoveProblem::Failed),
    );
    tx.focus(
        if ticket.force {
            REMOVE_FORCE
        } else {
            REMOVE_CONFIRM
        },
        false,
    );
}
