use super::*;

#[cfg(target_arch = "wasm32")]
pub(crate) fn spawn(state: &AppState) {
    use crate::bridge;
    if !state.history.pending {
        return;
    }
    let Some(handle) = state.handle.clone() else {
        return;
    };
    let generation = state.history.generation;
    attention::spawn(state);
    async fn get(url: &str, companions: bool) -> Option<Vec<Session>> {
        let r = bridge::fetch(&bridge::FetchRequest {
            method: "GET".into(),
            url: url.into(),
            body: None,
        })
        .await
        .ok()?;
        if !(200..300).contains(&r.status) {
            return None;
        }
        parse(&r.body, companions)
    }
    wasm_bindgen_futures::spawn_local(async move {
        let sessions = get("/api/sessions", false).await;
        let raw = bridge::fetch(&bridge::FetchRequest {
            method: "GET".into(),
            url: "/api/companions".into(),
            body: None,
        })
        .await
        .ok()
        .filter(|r| (200..300).contains(&r.status))
        .map(|r| r.body);
        // One determination for the whole read: only a successful full
        // parse yields actionable records AND the lightweight exclusion
        // set; any failure/malformed payload fails closed together.
        let records = raw.as_deref().and_then(parse_companions);
        handle.update_if(move |s, tx| {
            let applied = s
                .history
                .finish_companions(generation, &s.route, sessions, records);
            if applied {
                crate::companion_screen::on_history_settled(s, tx);
            }
            applied
        });
    });
}
