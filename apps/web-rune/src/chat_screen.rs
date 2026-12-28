//! Chat transcript read core (M2-1): session/generation state, the messages
//! load with best-effort document-version merge and session title, loading /
//! failed-retry / empty states, and the messageId deep-link highlight that
//! focuses at most once after the load lands.
//!
//! Slice 1 boundaries: no SSE, composer, streaming or Markdown claims —
//! parts render as plain paragraphs (see `view`). Wiring (not done here):
//! `AppState.chat: ChatState`, `chat.enter(..)` on Chat route changes plus
//! `spawn_load` from `apply_url_change`/init, and a `Route::Chat` dispatch
//! to `view` in `app::view`.

mod model;
mod view;

pub use model::{
    ChatMessage, ChatPart, DocumentSummary, DocumentVersion, MessageStatus, Role, TranscriptData,
    document_versions_from, merge_document_parts, messages_from, session_title_from,
};
pub use view::view;

use crate::{app::AppState, app_router::Route};
use rune::Tx;

const STATUS: &str = "chat-status";
const HEADING: &str = "chat-heading";
const RETRY: &str = "chat-retry";

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum ChatLoadStatus {
    #[default]
    Loading,
    Ready,
    Error,
}

fn message_key(id: &str) -> String {
    format!("message-{id}")
}

#[derive(Default)]
pub struct ChatState {
    pub(crate) session_id: String,
    pub(crate) title: Option<String>,
    /// Deep-link target from `Route::Chat.message_id`, when present.
    pub(crate) target_message_id: Option<String>,
    /// Set once the target has taken its focus/scroll settle for this target.
    highlight_applied: bool,
    pub(crate) status: ChatLoadStatus,
    pub(crate) messages: Vec<ChatMessage>,
    /// Bumped on every session switch; only the newest generation may apply.
    generation: u64,
    retrying: bool,
    #[cfg(any(test, target_arch = "wasm32"))]
    started: std::cell::Cell<Option<u64>>,
}

impl ChatState {
    /// Adopts a Chat route. Returns `true` when a (new) session now needs
    /// its transcript load. Re-entering the same session only retargets the
    /// deep-link highlight — no refetch, generation unchanged.
    pub(crate) fn enter(&mut self, session_id: &str, message_id: Option<&str>) -> bool {
        let target = message_id
            .filter(|id| !id.is_empty())
            .map(str::to_owned);
        if !session_id.is_empty() && self.session_id == session_id {
            if self.target_message_id != target {
                self.target_message_id = target;
                self.highlight_applied = false;
            }
            return false;
        }
        self.generation += 1;
        self.session_id = session_id.to_owned();
        self.target_message_id = target;
        self.title = None;
        self.messages.clear();
        self.status = ChatLoadStatus::Loading;
        self.retrying = false;
        self.highlight_applied = false;
        #[cfg(any(test, target_arch = "wasm32"))]
        self.started.set(None);
        true
    }

    #[cfg(any(test, target_arch = "wasm32"))]
    fn start_load(&self) -> Option<u64> {
        (self.status == ChatLoadStatus::Loading
            && !self.session_id.is_empty()
            && self.started.replace(Some(self.generation)) != Some(self.generation))
        .then_some(self.generation)
    }

    /// Applies a settled load iff it still belongs to the current session
    /// and generation. A stale result touches nothing — in particular it
    /// must not clear the newer flight's `started` arming.
    #[cfg(any(test, target_arch = "wasm32"))]
    pub(crate) fn apply_load(
        &mut self,
        generation: u64,
        session_id: &str,
        result: Option<TranscriptData>,
    ) -> bool {
        if generation != self.generation || session_id != self.session_id {
            return false;
        }
        self.started.set(None);
        self.status = match result {
            Some(transcript) => {
                self.messages = transcript.messages;
                self.title = transcript.title;
                ChatLoadStatus::Ready
            }
            None => ChatLoadStatus::Error,
        };
        true
    }

    #[cfg(any(test, target_arch = "wasm32"))]
    fn finish_load(
        &mut self,
        generation: u64,
        session_id: &str,
        result: Option<TranscriptData>,
        tx: &mut Tx,
    ) -> bool {
        if !self.apply_load(generation, session_id, result) {
            return false;
        }
        let retrying = std::mem::take(&mut self.retrying);
        if self.settle_highlight(tx) {
            return true;
        }
        if retrying {
            settle(tx, if self.status == ChatLoadStatus::Error { RETRY } else { HEADING });
        }
        true
    }

    /// Focuses/scrolls the deep-link target once it exists (and a previous
    /// settle has not already consumed this target). Returns whether it was
    /// applied now. Focus is only taken from a displaced parking spot
    /// (nothing / status / retry), never from the reader's own place; the
    /// target is still consumed so a later settle cannot steal it back.
    pub(crate) fn settle_highlight(&mut self, tx: &mut Tx) -> bool {
        if self.status != ChatLoadStatus::Ready || self.highlight_applied {
            return false;
        }
        let Some(target) = self.target_message_id.clone() else {
            return false;
        };
        if !self.messages.iter().any(|m| m.id == target) {
            return false;
        }
        self.highlight_applied = true;
        if matches!(tx.focused(), None | Some(STATUS | RETRY)) {
            let key = message_key(&target);
            tx.scroll_key_to(&key, 0.0);
            tx.focus(&key, false);
        }
        true
    }
}

#[cfg(any(test, target_arch = "wasm32"))]
fn settle(tx: &mut Tx, key: &str) {
    if matches!(tx.focused(), None | Some(STATUS)) {
        tx.focus(key, false);
    }
}

/// Warm deep-link settle for the wiring layer (`app::apply_url_change`):
/// after `enter` retargets within a ready session, focus the new target.
pub(crate) fn settle_highlight(state: &mut AppState, tx: &mut Tx) {
    state.chat.settle_highlight(tx);
}

fn retry(state: &mut AppState, tx: &mut Tx) {
    if !matches!(state.route, Route::Chat { .. }) {
        return;
    }
    let chat = &mut state.chat;
    if chat.status == ChatLoadStatus::Error {
        chat.status = ChatLoadStatus::Loading;
        chat.retrying = true;
        tx.focus(STATUS, false);
        spawn_load(state);
    }
}

#[cfg(not(target_arch = "wasm32"))]
pub(crate) fn spawn_load(_: &AppState) {}

#[cfg(target_arch = "wasm32")]
pub(crate) fn spawn_load(state: &AppState) {
    use crate::bridge;
    let Route::Chat { session_id, .. } = &state.route else {
        return;
    };
    let session_id = session_id.clone();
    let Some(handle) = state.handle.clone() else {
        return;
    };
    let Some(generation) = state.chat.start_load() else {
        return;
    };
    wasm_bindgen_futures::spawn_local(async move {
        let result = fetch_transcript(&session_id).await;
        handle.update_if(move |state, tx| {
            // Same session under a changed message id still applies: the
            // generation guard inside `finish_load` has the final say, and
            // the new target is exactly what the highlight should land on.
            let Route::Chat { session_id: current, .. } = &state.route else {
                return false;
            };
            if current != &session_id {
                return false;
            }
            state.chat.finish_load(generation, &session_id, result, tx)
        });
    });
}

/// Messages are authoritative; document versions and the session title are
/// best-effort reads whose failure only omits the extra parts / title.
#[cfg(target_arch = "wasm32")]
async fn fetch_transcript(session_id: &str) -> Option<TranscriptData> {
    use crate::bridge;
    let get = |url: String| bridge::FetchRequest {
        method: "GET".into(),
        url,
        body: None,
    };
    let messages = bridge::fetch(&get(model::messages_url(session_id)))
        .await
        .ok()
        .and_then(|r| model::messages_from(r.status, &r.body))?;
    let versions = bridge::fetch(&get(model::documents_url(session_id)))
        .await
        .ok()
        .map_or_else(Vec::new, |r| model::document_versions_from(r.status, &r.body));
    let title = bridge::fetch(&get(model::SESSIONS_URL.into()))
        .await
        .ok()
        .and_then(|r| model::session_title_from(r.status, &r.body, session_id));
    Some(TranscriptData {
        messages: model::merge_document_parts(messages, &versions),
        title,
    })
}

#[cfg(test)]
#[path = "chat_screen_tests.rs"]
mod tests;
