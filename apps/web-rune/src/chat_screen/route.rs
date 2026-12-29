//! Resolves which session the chat surface acts on for the current route
//! (M4-3 companion plumbing).
use crate::{app::AppState, app_router::Route};

/// The `/c/:sessionId` param, or, on `/agent/:id`, the resolved companion's
/// long-lived session from the history record list. `None` while a companion
/// is unresolved (history still pending, load failed, or unknown id), so no
/// chat surface can act before resolution. Cached records retained during
/// the pending read are NOT actionable: while `history.pending` the
/// arrival is unresolved, so no stream/load may start from them.
pub(crate) fn route_session(state: &AppState) -> Option<String> {
    match &state.route {
        Route::Chat { session_id, .. } if !session_id.is_empty() => {
            Some(session_id.clone())
        }
        Route::Companion(id) if !state.history.pending => {
            state.history.companion(id).map(|c| c.session_id.clone())
        }
        _ => None,
    }
}

pub(crate) fn route_matches_session(state: &AppState, session_id: &str) -> bool {
    !session_id.is_empty() && route_session(state).as_deref() == Some(session_id)
}
