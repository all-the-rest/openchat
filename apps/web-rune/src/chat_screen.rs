//! Chat transcript, live updates and optimistic actions.
pub(crate) mod attachments;
mod composer;
mod composer_host;
#[cfg(test)]
mod composer_tests;
pub(crate) mod composer_view;
pub(crate) mod dictation;
#[cfg(test)]
mod dock_tests;
pub(crate) mod draft_store;
mod fold;
mod options;
#[cfg(not(target_arch = "wasm32"))]
pub mod review;
mod stream;
#[cfg(test)]
mod stream_tests;
pub use crate::bridge::{PromptChoice, PromptNotice};
#[cfg(any(test, target_arch = "wasm32"))]
use std::cell::{Cell, RefCell};
use std::collections::{HashMap, HashSet};
mod route;
pub use stream::*;
pub(crate) use route::{route_matches_session, route_session};
#[derive(Clone, Debug, Default, PartialEq)]
pub struct TranscriptData {
    pub messages: Vec<ChatMessage>,
    pub title: Option<String>,
    pub usage: Option<TokenUsage>,
    pub inbox: Vec<InboxEntry>,
}
mod model;
mod view;
pub(crate) use model::encode;
pub use model::{
    ChatMessage, ChatPart, CompactionNotice, DocumentSummary, DocumentVersion, InboxEntry,
    MessageStatus, Role, TokenUsage, document_versions_from, inbox_from, last_message_usage,
    merge_document_parts, message_text, messages_from, session_title_from, token_usage_from,
};
pub use view::view;
use crate::app::AppState;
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
struct LoadChanges {
    usage: bool,
    queue: bool,
    run: bool,
    inbox: HashSet<String>,
    #[cfg(any(test, target_arch = "wasm32"))]
    deliveries: HashMap<String, model::InboxDelivery>,
    #[cfg(any(test, target_arch = "wasm32"))]
    terminals: Vec<fold::PendingTerminal>,
}

#[derive(Default)]
pub struct ChatState {
    // Per-session preview pointers only; never retain source or a signed URL.
    pub(crate) document_heads: HashMap<(String, String), (String, u64)>,
    composer: composer::Composer,
    drafts: draft_store::Drafts,
    options: options::Options,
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
    away: std::cell::Cell<bool>,
    retrying: bool,
    pub(crate) inbox: Vec<InboxEntry>,
    pub(crate) compactions: Vec<CompactionNotice>,
    pub(crate) usage: Option<TokenUsage>,
    pub(crate) submitting: bool,
    pub(crate) stopped: bool,
    queued_opt: bool,
    pending_queue: HashSet<String>,
    submission_id: Option<String>,
    prior_assistant: Option<String>,
    cancelling: HashMap<String, (u64, InboxEntry)>,
    cancel_revision: u64,
    changes: std::cell::RefCell<LoadChanges>,
    #[cfg(any(test, target_arch = "wasm32"))]
    pending_resync: Cell<bool>,
    pub(crate) action_error: Option<ChatErrorKind>,
    asked_tools: HashMap<String, String>,
    noted_requests: HashSet<String>,
    known_paused: bool,
    local_counter: u64,
    #[cfg(any(test, target_arch = "wasm32"))]
    merge_base: RefCell<Vec<ChatMessage>>,
    #[cfg(any(test, target_arch = "wasm32"))]
    flight_silent: Cell<bool>,
    #[cfg(any(test, target_arch = "wasm32"))]
    stream_generation: Cell<Option<u64>>,
    #[cfg(any(test, target_arch = "wasm32"))]
    stream_connected: Cell<bool>,
    #[cfg(any(test, target_arch = "wasm32"))]
    stream_epoch: Cell<u64>,
    #[cfg(any(test, target_arch = "wasm32"))]
    started: std::cell::Cell<Option<u64>>,
}

impl ChatState {
    #[cfg(test)]
    pub(crate) fn revision_text(&self) -> &str { &self.composer.edit.text }
    pub(crate) fn insert_revision(&mut self, token: &str, block: &str) -> bool {
        let current = &self.composer.edit.text;
        if current.match_indices(token).any(|(i, _)| {
            let rest = &current[i + token.len()..];
            !rest.starts_with(|c: char| c.is_ascii_digit())
                && !rest.strip_prefix('.').is_some_and(|s| s.starts_with(|c: char| c.is_ascii_digit()))
        }) {
            return false;
        }
        let next = if current.is_empty() { block.into() } else { format!("{current}\n\n{block}") };
        self.composer.edit = rune::TextEdit::new(next);
        self.park_draft();
        true
    }
    fn stop_stream(&self) {
        #[cfg(target_arch = "wasm32")]
        if let Some(generation) = self.stream_generation.take() {
            let _ = crate::bridge::stream_stop(&format!("g{generation}"));
        }
    }

    #[cfg(any(test, target_arch = "wasm32"))]
    pub(crate) fn invalidate(&mut self) {
        self.stop_stream();
        *self = Self {
            drafts: self.drafts.reset(),
            generation: self.generation + 1,
            stream_epoch: Cell::new(self.stream_epoch.get() + 1),
            ..Self::default()
        };
    }

    /// Adopts a Chat route. Returns `true` when a (new) session now needs
    /// its transcript load. Re-entering the same session only retargets the
    /// deep-link highlight — no refetch, generation unchanged.
    pub(crate) fn enter(&mut self, session_id: &str, message_id: Option<&str>) -> bool {
        let target = message_id.filter(|id| !id.is_empty()).map(str::to_owned);
        if !session_id.is_empty() && self.session_id == session_id {
            // Off-route completions and terminal events are discarded. A remount
            // cannot inherit the prior submission, unlike a warm retarget.
            if self.away.take() {
                self.composer.detach();
                self.submitting = false;
                self.cancelling.clear();
                self.pending_queue.clear();
            }
            if self.target_message_id != target {
                self.target_message_id = target;
                self.highlight_applied = false;
            }
            return false;
        }
        self.stop_stream();
        if !self.composer.edit.text.is_empty() {
            self.park_draft();
        }
        let drafts = std::mem::take(&mut self.drafts);
        let mut options = std::mem::take(&mut self.options);
        options.open = false;
        *self = Self {
            drafts,
            options,
            generation: self.generation + 1,
            #[cfg(any(test, target_arch = "wasm32"))]
            stream_epoch: Cell::new(self.stream_epoch.get()),
            session_id: session_id.into(),
            target_message_id: target,
            ..Self::default()
        };
        self.restore_draft();
        true
    }

    #[cfg(any(test, target_arch = "wasm32"))]
    fn start_load(&self) -> Option<u64> {
        self.start_load_inner(false)
    }
    #[cfg(any(test, target_arch = "wasm32"))]
    fn start_load_inner(&self, silent: bool) -> Option<u64> {
        let allowed = match self.status {
            ChatLoadStatus::Ready | ChatLoadStatus::Error => silent,
            ChatLoadStatus::Loading => !silent,
        };
        if self.started.get().is_some() {
            if silent {
                self.pending_resync.set(true);
            }
            return None;
        }
        if !allowed || self.session_id.is_empty() {
            return None;
        }
        self.pending_resync.set(false);
        self.changes.take();
        self.started.set(Some(self.generation));
        self.flight_silent.set(silent);
        self.merge_base.replace(self.messages.clone());
        Some(self.generation)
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
        let base = self.merge_base.take();
        let silent = self.flight_silent.replace(false);
        self.status = match result {
            Some(mut transcript) => {
                let changes = self.changes.take();
                for terminal in changes.terminals {
                    terminal.resolve(&mut transcript.messages);
                }
                // A historical terminal answer is not evidence that a new prompt finished.
                if !changes.run
                    && let Some(last) = transcript
                        .messages
                        .iter()
                        .rev()
                        .find(|m| m.role != Role::System)
                    && last.role == Role::Assistant
                    && self.prior_assistant.as_ref() != Some(&last.id)
                    && matches!(
                        last.status,
                        MessageStatus::Complete | MessageStatus::Stopped | MessageStatus::Error
                    )
                {
                    self.submitting = false;
                    self.stopped = last.status == MessageStatus::Stopped;
                }
                if !changes.usage {
                    self.usage = transcript.usage;
                }
                if !changes.queue {
                    self.queued_opt = false;
                }
                // Overlay per-id live changes, including tombstones for removals.
                for entry in &mut transcript.inbox {
                    if let Some(delivery) = changes.deliveries.get(&entry.id) {
                        entry.delivery = *delivery;
                    }
                }
                transcript.inbox.retain(|e| {
                    !changes.inbox.contains(&e.id) && !self.cancelling.contains_key(&e.id)
                });
                transcript.inbox.extend(
                    self.inbox
                        .drain(..)
                        .filter(|e| changes.inbox.contains(&e.id)),
                );

                self.messages = merge_while_loading(&base, &self.messages, transcript.messages);
                self.inbox = transcript.inbox;
                self.title = transcript.title;
                ChatLoadStatus::Ready
            }
            None if silent => return false,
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
        let recovering = self.status == ChatLoadStatus::Error && tx.focused() == Some(RETRY);
        if !self.apply_load(generation, session_id, result) {
            return false;
        }
        let retrying = std::mem::take(&mut self.retrying);
        if self.settle_highlight(tx) {
            return true;
        }
        if recovering {
            tx.focus(HEADING, false);
        } else if retrying {
            settle(
                tx,
                if self.status == ChatLoadStatus::Error {
                    RETRY
                } else {
                    HEADING
                },
            );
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
    if !route_matches_session(state, &state.chat.session_id) {
        return;
    }
    let chat = &mut state.chat;
    if chat.status == ChatLoadStatus::Error {
        chat.status = ChatLoadStatus::Loading;
        chat.retrying = true;
        // A manual retry can adopt an in-flight silent recovery from Error.
        #[cfg(any(test, target_arch = "wasm32"))]
        chat.flight_silent.set(false);
        tx.focus(STATUS, false);
        spawn_load(state);
    }
}

/// Tears down the bound chat session without losing drafts (parks the
/// draft inside `enter`, stops any stream). For failed companion resolution.
pub(crate) fn clear_session(state: &mut AppState) {
    state.chat.enter("", None);
}

pub(crate) fn spawn_load(state: &AppState) {
    if !route_matches_session(state, &state.chat.session_id) {
        state.chat.away.set(true);
        #[cfg(any(test, target_arch = "wasm32"))]
        stream::suspend(&state.chat);
    }
    #[cfg(target_arch = "wasm32")]
    {
        stream::ensure_stream(state);
        composer_host::start(state);
        load(state, false);
    }
}
#[cfg(target_arch = "wasm32")]
fn load(state: &AppState, silent: bool) {
    let Some(session_id) = route_session(state) else {
        return;
    };
    let Some(handle) = state.handle.clone() else {
        return;
    };
    let Some(generation) = (if silent {
        state.chat.start_load_inner(true)
    } else {
        state.chat.start_load()
    }) else {
        return;
    };
    let epoch = state.chat.stream_epoch.get();
    wasm_bindgen_futures::spawn_local(async move {
        let result = fetch_transcript(&session_id).await;
        handle.update_if(move |state, tx| {
            // Same session under a changed message id still applies: the
            // generation guard inside `finish_load` has the final say, and
            // the new target is exactly what the highlight should land on.
            if !stream::current(state, &session_id, generation, epoch) {
                return false;
            }
            let changed = state.chat.finish_load(generation, &session_id, result, tx);
            if changed {
                // Refresh the cached loading view without waiting for an unrelated update.
                tx.invalidate_memos_by_prefix("");
            }
            draft_store::send_initial(state);
            if generation == state.chat.generation && state.chat.pending_resync.take() {
                load(state, true);
            }
            changed
        });
    });
}

/// Messages are authoritative; the shared history supplies the title.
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
        .map_or_else(Vec::new, |r| {
            model::document_versions_from(r.status, &r.body)
        });
    let inbox_url = format!(
        "{}/inbox",
        model::messages_url(session_id).strip_suffix("/messages")?
    );
    let inbox = bridge::fetch(&get(inbox_url))
        .await
        .ok()
        .map_or_else(Vec::new, |r| inbox_from(r.status, &r.body));
    Some(TranscriptData {
        usage: last_message_usage(&messages),
        inbox,
        messages: model::merge_document_parts(messages, &versions),
        title: None,
    })
}

#[cfg(test)]
#[path = "chat_screen_tests.rs"]
mod tests;

#[cfg(any(test, target_arch = "wasm32"))]
fn merge_while_loading(
    before: &[ChatMessage],
    current: &[ChatMessage],
    loaded: Vec<ChatMessage>,
) -> Vec<ChatMessage> {
    let base: HashMap<_, _> = before.iter().map(|m| (&m.id, m)).collect();
    let now: HashMap<_, _> = current.iter().map(|m| (&m.id, m)).collect();
    let mut copies = HashMap::<String, usize>::new();
    let mut seen = HashSet::new();
    let mut merged = Vec::new();
    for snapshot in loaded {
        let old = base.get(&snapshot.id);
        if old.is_none() && snapshot.role == Role::User {
            *copies.entry(message_text(&snapshot)).or_default() += 1;
        }
        seen.insert(snapshot.id.clone());
        match now.get(&snapshot.id) {
            None if old.is_some() => continue,
            Some(local)
                if old != Some(local)
                    && !(local.status == MessageStatus::Streaming
                        && matches!(
                            snapshot.status,
                            MessageStatus::Complete | MessageStatus::Error | MessageStatus::Stopped
                        )) =>
            {
                merged.push((*local).clone())
            }
            _ => merged.push(snapshot),
        }
    }
    for local in current {
        if seen.contains(&local.id) || base.get(&local.id) == Some(&local) {
            continue;
        }
        if local.role == Role::User
            && !base.contains_key(&local.id)
            && let Some(n) = copies.get_mut(&message_text(local))
            && *n > 0
        {
            *n -= 1;
            continue;
        }
        merged.push(local.clone());
    }
    merged
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ChatErrorKind {
    Send,
    SendPaused,
    Stop,
    Cancel,
    Compact,
}
impl ChatErrorKind {
    fn key(self) -> &'static str {
        match self {
            Self::Send => "chat.sendFailed",
            Self::SendPaused => "chat.pauseSendRefused",
            Self::Stop => "chat.stopFailed",
            Self::Cancel => "chat.cancelFailed",
            Self::Compact => "chat.compactFailed",
        }
    }
}
impl ChatState {
    pub fn is_running(&self) -> bool {
        self.submitting || self.is_streaming()
    }
    pub fn is_streaming(&self) -> bool {
        self.messages
            .iter()
            .any(|m| m.status == MessageStatus::Streaming)
    }
    pub fn is_queued(&self) -> bool {
        self.queued_opt || !self.pending_queue.is_empty() || !self.inbox.is_empty()
    }
    pub fn last_assistant_status(&self) -> Option<MessageStatus> {
        self.messages
            .iter()
            .rev()
            .find(|m| m.role == Role::Assistant)
            .map(|m| m.status)
    }
    pub fn can_retry(&self) -> bool {
        self.messages.iter().any(|m| m.role == Role::User)
    }
    pub fn status_key(&self) -> &'static str {
        if self.status == ChatLoadStatus::Loading {
            "chat.loading"
        } else if self.status == ChatLoadStatus::Error {
            "chat.loadFailed"
        } else if self.is_queued() {
            "chat.statusQueued"
        } else if self.submitting {
            "chat.statusSubmitting"
        } else if self.is_streaming() {
            "chat.statusStreaming"
        } else if self.stopped || self.last_assistant_status() == Some(MessageStatus::Stopped) {
            "chat.statusStopped"
        } else if self.last_assistant_status() == Some(MessageStatus::Error) {
            "chat.statusError"
        } else {
            "chat.statusReady"
        }
    }
    pub fn clear_error(&mut self) {
        self.action_error = None;
    }
    pub fn set_known_paused(&mut self, paused: bool) {
        self.known_paused = paused;
    }
    /// M4-3 COMPANION PLUMBING: read-back for companion-mode tests/drafts.
    #[cfg(test)]
    pub(crate) fn composer_text(&self) -> &str {
        &self.composer.edit.text
    }
    #[cfg(test)]
    pub(crate) fn set_composer_text(&mut self, text: &str) {
        self.composer.edit = rune::TextEdit::new(text);
    }
}
