use super::google::{GooglePhase, ServerGoogle};
use super::*;
use crate::bridge::FetchResponse;
use rune::{Env, Runtime};

const APPS: &str = r#"{"available":true,"servers":[
{"name":"mine","title":"Mine","status":"connected","managedBy":"api"},
{"name":"broken","status":"failed","error":"boom","managedBy":"api"},
{"name":"gmail-mcp","status":"needs_auth","managedBy":"host"},
{"name":"hostbox","status":"disabled","managedBy":"host"},
{"name":"off","status":"disabled","managedBy":"api"}]}"#;
const GOOGLE_OK: &str = r#"{"state":"disconnected","account":null,"scopes":[]}"#;

pub(super) fn resp(status: u16, body: &str) -> Result<FetchResponse, String> {
    Ok(FetchResponse {
        status,
        retry_after: None,
        body: body.into(),
    })
}
pub(super) fn server(name: &str, status: &str, managed: Option<&str>) -> Server {
    Server {
        name: name.into(),
        label: name.into(),
        status: status.into(),
        error: None,
        managed_by: managed.map(str::to_owned),
    }
}
pub(super) fn ready_state() -> State {
    let mut st = State::default();
    st.status = LoadStatus::Ready;
    st.data = Some(apps_from(200, APPS).unwrap());
    st
}
pub(super) fn runtime(app: AppState) -> Runtime<AppState> {
    let mut rt = Runtime::new(app, crate::app::view, (1280., 900.), Env::new(false, 1.));
    rt.frame(0.016);
    rt
}
pub(super) fn ready_app() -> AppState {
    let mut s = AppState::from_url("/apps");
    s.apps = ready_state();
    let card = &mut s.apps.google;
    card.settled = true;
    card.phase = GooglePhase::Ready;
    card.status = Some(google_from(200, GOOGLE_OK).unwrap());
    card.server_state = ServerGoogle::Known(GoogleState::Disconnected);
    s
}
pub(super) fn has(rt: &Runtime<AppState>, id: &str) -> bool {
    rt.elements()
        .iter()
        .any(|e| e.test_id.as_deref() == Some(id))
}
pub(super) fn focused_key(rt: &Runtime<AppState>) -> Option<String> {
    rt.elements()
        .iter()
        .find(|e| e.focused)
        .and_then(|e| e.key.clone())
}

#[path = "email.rs"]
mod email_tests;
mod pure;
mod runtime_tests;
mod state;
#[path = "tools_runtime.rs"]
mod tools_runtime_tests;
#[path = "tools.rs"]
mod tools_tests;
