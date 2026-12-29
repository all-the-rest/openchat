//! Both role probes belong to an account, not to a particular settings
//! section. Capture the identity synchronously, before scheduling any work.
use super::*;

#[derive(Clone, Copy)]
pub(crate) struct RoleTicket(u64);

impl SettingsFrameState {
    pub(crate) fn reset_identity(&mut self) {
        self.role_epoch += 1;
        self.role = None;
    }

    pub(crate) fn role_ticket(&self) -> RoleTicket {
        RoleTicket(self.role_epoch)
    }

    pub(crate) fn apply_role(&mut self, ticket: RoleTicket, role: Option<String>) -> bool {
        if ticket.0 != self.role_epoch || role.is_none() || self.role == role {
            return false;
        }
        self.role = role;
        true
    }
}

#[cfg(target_arch = "wasm32")]
pub(crate) async fn fetch_role() -> Option<String> {
    let request = crate::bridge::FetchRequest {
        method: "GET".to_owned(),
        url: "/api/auth/me".to_owned(),
        body: None,
    };
    let response = crate::bridge::fetch(&request).await.ok()?;
    role_from_me(response.status, &response.body)
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn spawn_settings_probe(state: &AppState) {
    let Some(handle) = state.handle.clone() else {
        return;
    };
    let ticket = state.settings.role_ticket();
    wasm_bindgen_futures::spawn_local(async move {
        let role = fetch_role().await;
        handle.update_if(move |state, _tx| {
            matches!(state.route, Route::Settings(_)) && state.settings.apply_role(ticket, role)
        });
    });
}
