//! Chat-local browser signals and small catalogue reads. Snapshot completions
//! require both the owning route generation and the latest refresh ticket.
use super::*;
use rune::rune_json::Value;

#[cfg(any(test, target_arch = "wasm32"))]
pub(super) fn permissions(draft: &mut composer::Composer, snapshot: &Value) {
    draft.permission_load = composer::PermissionLoad::Failed;
    let Some(rows) = snapshot
        .as_array()
        .or_else(|| snapshot.get("requests")?.as_array())
    else {
        return;
    };
    let Some(mut ids) = rows
        .iter()
        .map(|row| model::non_empty(row, "id").map(str::to_owned))
        .collect::<Option<HashSet<String>>>()
    else {
        return;
    };
    for (id, asked) in draft.permission_changes.drain() {
        if asked {
            ids.insert(id);
        } else {
            ids.remove(&id);
        }
    }
    draft.permissions = ids;
    draft.permission_load = composer::PermissionLoad::Loaded;
}

#[cfg(any(test, target_arch = "wasm32"))]
pub(super) fn finish_permissions(chat: &mut ChatState, ticket: u64, snapshot: &Value) -> bool {
    // A manual or online refresh during a stream gap cannot authorize sends.
    if !chat.stream_connected.get() || chat.composer.refresh_id.get() != ticket {
        return false;
    }
    permissions(&mut chat.composer, snapshot);
    true
}

#[cfg(not(target_arch = "wasm32"))]
pub(super) fn refresh(_: &mut AppState) {}
#[cfg(target_arch = "wasm32")]
pub(super) use web::{probe_host, refresh, start};
#[cfg(target_arch = "wasm32")]
mod web {
    use super::*;
    use crate::{agents_screen, bridge, models_screen};
    use wasm_bindgen::{JsValue, closure::Closure, prelude::wasm_bindgen};
    use wasm_bindgen_futures::spawn_local;
    #[wasm_bindgen(inline_js = r#"
    export { openchatWatchNetwork } from "../../bridge.js";
    "#)]
    extern "C" {
        #[wasm_bindgen(js_name=openchatWatchNetwork)]
        fn watch(cb: JsValue);
    }
    async fn get(url: &str) -> Option<String> {
        let response = bridge::fetch(&bridge::FetchRequest {
            method: "GET".into(),
            url: url.into(),
            body: None,
        })
        .await
        .ok()?;
        (200..300)
            .contains(&response.status)
            .then_some(response.body)
    }
    fn current(s: &AppState, g: u64, epoch: u64) -> bool {
        s.chat.generation == g
            && s.chat.stream_epoch.get() == epoch
            // M4-3: companion routes match through their resolved session.
            && crate::chat_screen::route_matches_session(s, &s.chat.session_id)
    }
    pub(crate) fn start(state: &AppState) {
        watch(JsValue::UNDEFINED);
        let g = state.chat.generation;
        let epoch = state.chat.stream_epoch.get();
        if !current(state, g, epoch) {
            return;
        }
        let Some(handle) = state.handle.clone() else {
            return;
        };
        let network = handle.clone();
        let listener = Closure::<dyn FnMut(bool)>::new(move |offline: bool| {
            network.update_if(move |s, _| {
                if !current(s, g, epoch) {
                    return false;
                }
                s.chat.composer.offline = offline;
                if !offline {
                    refresh(s);
                }
                true
            });
        });
        watch(listener.into_js_value());
        let owner = handle.clone();
        let verified = state.auth.take_initial_owner();
        spawn_local(async move {
            let user = if let Some(user) = verified {
                user
            } else {
                let Some(raw) = get("/api/auth/me").await else { return; };
                let Ok(v) = rune::rune_json::parse_owned(&raw) else { return; };
                let Some(user) = model::non_empty(&v, "user") else { return; };
                user.to_owned()
            };
            owner.update_if(move |s, tx| {
                if !current(s, g, epoch) {
                    return false;
                }
                if s.auth.user() != Some(user.as_str()) {
                    crate::history::identity_boundary(s);
                    crate::auth_boot::after_submit(s, tx, false);
                    return true;
                }
                if !draft_store::bind_owner(s, user.clone()) {
                    return true;
                }
                dictation::browser::start(s, &user);
                s.chat.focus_fill(tx);
                s.chat.options.refresh();
                s.chat.composer.verified = true;
                draft_store::send_initial(s);
                true
            });
        });
        let read = state.first_run.begin_catalogue();
        spawn_local(async move {
            let models = get("/api/models")
                .await
                .and_then(|b| models_screen::models_from(200, &b));
            let agents = get("/api/agents")
                .await
                .and_then(|b| agents_screen::agents_from(200, &b));
            handle.update_if(move |s, _| {
                if !current(s, g, epoch) {
                    return false;
                }
                if !s.first_run.accept_catalogue(read) {
                    return false;
                }
                let opts = &mut s.chat.options;
                opts.models = models.unwrap_or_default();
                opts.agents = agents.unwrap_or_default();
                crate::first_run_screen::catalogue(s, s.chat.options.models.is_empty());
                true
            });
        });
    }
    // A stream gap invalidates the permission snapshot, not the independent
    // reachability probe. Only the newest info read for this visit may settle.
    pub(crate) fn probe_host(state: &AppState) {
        let Some(host) = state.handle.clone() else { return };
        let g = state.chat.generation;
        let epoch = state.chat.stream_epoch.get();
        let host_read = state.first_run.begin_info();
        spawn_local(async move {
            let info = get("/api/info")
                .await
                .and_then(|b| rune::rune_json::parse_owned(&b).ok());
            host.update_if(move |s, _| {
                if !current(s, g, epoch) {
                    return false;
                }
                if !s.first_run.accept_info(host_read) {
                    return false;
                }
                crate::first_run_screen::info(s, info.as_ref());
                draft_store::send_initial(s);
                true
            });
        });
    }
    pub(crate) fn refresh(state: &mut AppState) {
        let Some(handle) = state.handle.clone() else {
            return;
        };
        let g = state.chat.generation;
        let epoch = state.chat.stream_epoch.get();
        // Only events racing this particular snapshot may override it. A
        // reconnect must recover approvals resolved while disconnected.
        state.chat.composer.permission_load = composer::PermissionLoad::Unresolved;
        state.chat.composer.permission_changes.clear();
        let ticket = state.chat.composer.refresh_id.get() + 1;
        state.chat.composer.refresh_id.set(ticket);
        let url = format!(
            "/api/sessions/{}/permissions",
            encode(&state.chat.session_id)
        );
        probe_host(state);
        spawn_local(async move {
            // Retry via the dock or the next network/stream refresh. No
            // individual event can certify the absence of other requests.
            let snapshot = get(&url)
                .await
                .and_then(|raw| rune::rune_json::parse_owned(&raw).ok())
                .unwrap_or(Value::Null);
            handle.update_if(move |s, tx| {
                if !current(s, g, epoch) || s.chat.composer.refresh_id.get() != ticket {
                    return false;
                }
                if !finish_permissions(&mut s.chat, ticket, &snapshot) {
                    return false;
                }
                s.chat.focus_fill(tx);
                draft_store::send_initial(s);
                true
            });
        });
    }
}

impl ChatState {
    pub(crate) fn provider_models(&mut self, models: Vec<crate::models_screen::ModelEntry>) {
        self.options.models = models;
    }
    pub(crate) fn provider_host(&mut self, reachable: bool) {
        self.composer.host_checked = true;
        self.composer.unreachable = !reachable;
    }
}
