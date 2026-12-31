use super::*;
use crate::{bridge, i18n};
use rune::rune_json::Value;

impl ChatState {
    fn touch_inbox(&mut self, id: &str) {
        #[cfg(any(test, target_arch = "wasm32"))]
        if self.started.get().is_some() {
            self.changes.get_mut().inbox.insert(id.into());
        }
        #[cfg(not(any(test, target_arch = "wasm32")))]
        let _ = id;
    }
    fn local_message(&mut self, role: Role, text: String) -> String {
        self.local_counter += 1;
        let id = format!("local-msg-{}", self.local_counter);
        self.messages.push(ChatMessage {
            id: id.clone(),
            role,
            session_id: self.session_id.clone(),
            parts: vec![ChatPart::Text {
                id: format!("local-part-{}", self.local_counter),
                text,
            }],
            created: None,
            status: MessageStatus::Complete,
            usage: None,
        });
        id
    }
    pub fn apply_stream_event(&mut self, env: &Value, locale: &str) -> bool {
        let (Some(kind), Some(data)) = (model::text(env, "type"), env.get("data")) else {
            return false;
        };
        if self.session_id.is_empty()
            || model::text(data, "sessionID") != Some(self.session_id.as_str())
        {
            return false;
        }
        #[cfg(any(test, target_arch = "wasm32"))]
        if self.started.get().is_some()
            && let Some(terminal) = fold::PendingTerminal::unresolved(&self.messages, kind, data)
        {
            self.changes.get_mut().terminals.push(terminal);
        }
        fold::apply_message_event(&mut self.messages, env, locale);
        if let Some(id) = model::non_empty(data, "messageID") {
            match kind {
                "session.inbox.delivered"
                | "session.inbox.cancelled"
                | "session.inbox.enqueued" => {
                    self.touch_inbox(id);
                    self.cancelling.remove(id);
                }
                "session.inbox.delivery.changed" => {
                    if let Some(delivery) = model::delivery_from(data) {
                        if let Some((_, entry)) = self.cancelling.get_mut(id) {
                            entry.delivery = delivery;
                        }
                        #[cfg(any(test, target_arch = "wasm32"))]
                        if self.started.get().is_some() {
                            self.changes
                                .get_mut()
                                .deliveries
                                .insert(id.into(), delivery);
                        }
                    }
                }
                _ => {}
            }
        }
        fold::apply_inbox_event(&mut self.inbox, env);
        fold::apply_compaction_event(&mut self.compactions, env);
        match kind {
            "session.usage.updated" => {
                if let Some(usage) = data.get("tokens").and_then(token_usage_from) {
                    self.changes.get_mut().usage = true;
                    self.usage = Some(usage)
                }
            }
            "session.execution.started" => {
                self.changes.get_mut().run = true;
                self.changes.get_mut().queue = true;
                self.stopped = false;
                self.queued_opt = false;
            }
            "session.inbox.delivered" | "session.inbox.cancelled" => {
                self.changes.get_mut().queue = true;
                self.queued_opt = false;
            }
            "session.interrupted" => self.stopped = true,
            "permission.asked" => {
                self.composer.permission_event(data, true);
                if let (Some(id), Some(tool)) =
                    (model::non_empty(data, "id"), model::non_empty(data, "tool"))
                {
                    self.asked_tools.insert(id.into(), tool.into());
                }
            }
            "permission.replied" => {
                self.composer.permission_event(data, false);
                if let Some((_, line)) = fold::permission_denial_notice(
                    data,
                    &mut self.asked_tools,
                    &mut self.noted_requests,
                    locale,
                ) {
                    self.local_message(Role::System, line);
                }
            }
            _ => {}
        }
        if matches!(
            kind,
            "session.message.completed"
                | "session.interrupted"
                | "session.error"
                | "session.execution.failed"
                | "session.execution.succeeded"
        ) {
            self.changes.get_mut().run = true;
            self.submitting = false;
        }
        true
    }
    pub fn begin_send(&mut self, text: &str, choice: PromptChoice) -> Option<SendFlight> {
        let text = text.trim();
        if text.is_empty() || self.session_id.is_empty() {
            return None;
        }
        let queue = self.is_running() || self.is_queued();
        let local_id = self.local_message(Role::User, text.into());
        self.changes.get_mut().queue = true;
        if queue {
            self.pending_queue.insert(local_id.clone());
        } else {
            self.submission_id = Some(local_id.clone());
            self.changes.get_mut().run = true;
            self.prior_assistant = self
                .messages
                .iter()
                .rev()
                .find(|m| m.role == Role::Assistant)
                .map(|m| m.id.clone());
            self.submitting = true;
        }
        self.stopped = false;
        self.clear_error();
        Some(SendFlight {
            generation: self.generation,
            local_id,
            text: text.into(),
            queue,
            choice,
        })
    }
    pub(super) fn finish_send(
        &mut self,
        flight: SendFlight,
        result: Result<bridge::PromptOutcome, bridge::PromptFailure>,
        locale: &str,
    ) -> bool {
        if self.generation != flight.generation {
            return false;
        }
        self.changes.get_mut().queue = true;
        self.pending_queue.remove(&flight.local_id);
        if self.composer.settle(&flight.local_id, result.is_ok()) {
            self.park_draft();
        }
        match result {
            Ok(outcome) => {
                self.queued_opt |= outcome.queued;
                for notice in outcome.notices {
                    let key = match notice {
                        PromptNotice::ContextCompacted => "chat.contextCompactedNotice",
                        PromptNotice::ContextCompactionFailed => {
                            "chat.contextCompactionFailedNotice"
                        }
                        PromptNotice::FallbackUsed => "chat.fallback.notice.plain",
                    };
                    self.local_message(
                        Role::System,
                        i18n::text_in(i18n::locale_index(locale), i18n::key(key)).into(),
                    );
                }
            }
            Err(failure) => {
                self.messages.retain(|m| m.id != flight.local_id);
                if self.submission_id.as_ref() == Some(&flight.local_id) {
                    self.submitting = false;
                    self.submission_id = None;
                }
                self.action_error = Some(
                    if self.known_paused
                        && failure.status == 409
                        && (failure.code.as_deref() == Some("conflict") || failure.paused_like)
                    {
                        ChatErrorKind::SendPaused
                    } else {
                        ChatErrorKind::Send
                    },
                );
            }
        }
        true
    }
    pub(super) fn finish_cancel_queued(&mut self, flight: CancelFlight, ok: bool) {
        if flight.generation != self.generation {
            return;
        }
        if !ok {
            self.action_error = Some(ChatErrorKind::Cancel);
        }
        // A delivery, cancellation or replacement has already settled this id.
        if self.cancelling.get(&flight.id).map(|(rev, _)| *rev) != Some(flight.revision) {
            return;
        }
        let Some((_, entry)) = self.cancelling.remove(&flight.id) else {
            return;
        };
        self.touch_inbox(&flight.id);
        if !ok {
            self.inbox.insert(flight.index.min(self.inbox.len()), entry);
        } else if self.inbox.is_empty() && self.local_counter == flight.counter {
            self.changes.get_mut().queue = true;
            self.queued_opt = false;
        }
    }
    pub fn begin_cancel_queued(&mut self, id: &str) -> Option<CancelFlight> {
        let index = self.inbox.iter().position(|e| e.id == id)?;
        self.touch_inbox(id);
        self.cancel_revision += 1;
        self.cancelling
            .insert(id.into(), (self.cancel_revision, self.inbox.remove(index)));
        self.clear_error();
        Some(CancelFlight {
            generation: self.generation,
            id: id.into(),
            index,
            revision: self.cancel_revision,
            counter: self.local_counter,
        })
    }
}

pub struct SendFlight {
    generation: u64,
    pub(super) local_id: String,
    pub(super) text: String,
    queue: bool,
    pub(super) choice: PromptChoice,
}
pub struct CancelFlight {
    generation: u64,
    id: String,
    index: usize,
    revision: u64,
    counter: u64,
}
enum Action {
    Send(SendFlight),
    Stop,
    Cancel(CancelFlight),
    Compact(Option<String>),
}
impl Action {
    async fn execute(self, id: &str) -> Completion {
        match self {
            Self::Send(f) => {
                let result = bridge::chat_prompt(id, &f.text, f.queue, &f.choice).await;
                Completion::Send(f, result)
            }
            Self::Stop => Completion::Stop(bridge::chat_interrupt(id).await.ok),
            Self::Cancel(f) => {
                let ok = bridge::chat_cancel_queued(id, &f.id).await.ok;
                Completion::Cancel(f, ok)
            }
            Self::Compact(retry) => Completion::Compact(retry, bridge::chat_compact(id).await.ok),
        }
    }
}
enum Completion {
    Send(
        SendFlight,
        Result<bridge::PromptOutcome, bridge::PromptFailure>,
    ),
    Stop(bool),
    Cancel(CancelFlight, bool),
    Compact(Option<String>, bool),
}
impl Completion {
    fn apply(self, s: &mut ChatState, locale: &str) -> bool {
        match self {
            Self::Send(f, r) => return s.finish_send(f, r, locale),
            Self::Stop(true) => {
                s.changes.get_mut().run = true;
                s.submitting = false;
                s.stopped = true;
                for m in &mut s.messages {
                    if m.status == MessageStatus::Streaming {
                        m.status = MessageStatus::Stopped;
                    }
                }
            }
            Self::Stop(false) => s.action_error = Some(ChatErrorKind::Stop),
            Self::Cancel(f, ok) => s.finish_cancel_queued(f, ok),
            Self::Compact(_, false) => s.action_error = Some(ChatErrorKind::Compact),
            Self::Compact(Some(id), true) => s.compactions.retain(|n| n.id != id),
            _ => {}
        }
        true
    }
}
fn active(state: &AppState, id: &str, generation: u64) -> bool {
    // M4-3: a companion route acts on its resolved session (see
    // `chat_screen::route_matches_session`).
    crate::chat_screen::route_matches_session(state, id)
        && state.chat.session_id == id
        && state.chat.generation == generation
}
fn spawn_action(state: &mut AppState, action: Action) {
    let id = state.chat.session_id.clone();
    let generation = state.chat.generation;
    if !active(state, &id, generation) {
        return;
    }
    state.chat.clear_error();
    #[cfg(target_arch = "wasm32")]
    if let Some(handle) = state.handle.clone() {
        let epoch = state.chat.stream_epoch.get();
        wasm_bindgen_futures::spawn_local(async move {
            let completion = action.execute(&id).await;
            handle.update_if(move |state, tx| {
                if !current(state, &id, generation, epoch) {
                    return false;
                }
                let locale = state.locale().to_owned();
                if let Completion::Send(f, result) = &completion {
                    state
                        .chat
                        .composer
                        .focus_after_post(&f.local_id, result.is_ok(), tx);
                }
                let changed = completion.apply(&mut state.chat, &locale);
                if let Some(next) = state.chat.take_queued_enter() {
                    spawn_send(state, next);
                }
                changed
            });
        });
        return;
    }
    #[cfg(not(target_arch = "wasm32"))]
    {
        use std::{
            future::Future,
            pin::pin,
            task::{Context, Poll, Waker},
        };
        // Native bridge stubs are immediately ready and always fail closed.
        let mut future = pin!(action.execute(&id));
        if let Poll::Ready(completion) = future
            .as_mut()
            .poll(&mut Context::from_waker(Waker::noop()))
        {
            let locale = state.locale().to_owned();
            completion.apply(&mut state.chat, &locale);
        }
    }
    #[cfg(target_arch = "wasm32")]
    {
        let failed = match action {
            Action::Send(f) => Completion::Send(f, Err(Default::default())),
            Action::Stop => Completion::Stop(false),
            Action::Cancel(f) => Completion::Cancel(f, false),
            Action::Compact(id) => Completion::Compact(id, false),
        };
        let locale = state.locale().to_owned();
        failed.apply(&mut state.chat, &locale);
    }
}
pub fn spawn_send(state: &mut AppState, flight: SendFlight) {
    if flight.generation == state.chat.generation {
        spawn_action(state, Action::Send(flight));
    }
}
pub fn spawn_stop(state: &mut AppState) {
    spawn_action(state, Action::Stop);
}
pub fn spawn_cancel_queued(state: &mut AppState, flight: CancelFlight) {
    if flight.generation == state.chat.generation {
        spawn_action(state, Action::Cancel(flight));
    }
}
pub fn spawn_compact(state: &mut AppState, retry_id: Option<String>) {
    spawn_action(state, Action::Compact(retry_id));
}
pub fn continue_run(state: &mut AppState, choice: PromptChoice) {
    if let Some(f) = state.chat.begin_send("continue", choice) {
        spawn_send(state, f);
    }
}
pub fn retry_last(state: &mut AppState, choice: PromptChoice) {
    if let Some(text) = state
        .chat
        .messages
        .iter()
        .rev()
        .find(|m| m.role == Role::User)
        .map(message_text)
        && let Some(f) = state.chat.begin_send(&text, choice)
    {
        spawn_send(state, f);
    }
}

/// A pending companion inventory hides the chat just like navigation away.
/// Retire the entire visit before any callback can be discarded. `enter`
/// detaches POST/cancel/upload state on return; the new epoch forces a
/// silent snapshot for a warm transcript and a fresh Open for permissions.
#[cfg(any(test, target_arch = "wasm32"))]
pub(super) fn suspend(chat: &ChatState) {
    chat.composer.dictation.leave();
    chat.stream_epoch.set(chat.stream_epoch.get() + 1);
    if chat.stop_generation(chat.generation) {
        #[cfg(target_arch = "wasm32")]
        let _ = bridge::stream_stop(&format!("g{}", chat.generation));
    }
    chat.started.take();
    chat.older_loading.set(false);
    chat.flight_silent.set(false);
    chat.pending_resync.set(false);
    chat.merge_base.take();
}

#[cfg(any(test, target_arch = "wasm32"))]
pub(super) fn current(state: &AppState, id: &str, generation: u64, epoch: u64) -> bool {
    state.chat.stream_epoch.get() == epoch && active(state, id, generation)
}

#[cfg(target_arch = "wasm32")]
pub(super) fn ensure_stream(state: &AppState) {
    let chat = &state.chat;
    let generation = chat.generation;
    let sub = format!("g{generation}");
    if !active(state, &chat.session_id, generation) {
        return;
    }
    if chat.stream_generation.get() == Some(generation) || state.handle.is_none() {
        return;
    }
    let epoch = chat.stream_epoch.get();
    if epoch > 0 {
        load(state, true);
    }
    if bridge::stream_start(&sub).is_ok() {
        chat.stream_generation.set(Some(generation));
        read_next(state, chat.session_id.clone(), generation, epoch, sub);
    }
}

// EventSource reconnects report Reconnected, but replacing the source after
// an overflow/bridge failure starts with Open. Both must start a fresh read.
#[cfg(any(test, target_arch = "wasm32"))]
impl ChatState {
    /// Stops the read loop owned by `generation` after an inactivity
    /// verdict: clears the owned stream generation (and the connection
    /// flag) so a later same-session settlement's `ensure_stream`
    /// restarts instead of seeing a stale `Some(generation)` for a dead
    /// loop. Returns true when this generation owned the stream.
    pub(super) fn stop_generation(&self, generation: u64) -> bool {
        if self.stream_generation.get() == Some(generation) {
            self.stream_generation.take();
            self.stream_connected.set(false);
            true
        } else {
            false
        }
    }

    pub(super) fn permission_frame(&mut self, frame: &Result<bridge::StreamFrame, String>) -> bool {
        use bridge::StreamFrame::*;
        let opened = match frame {
            Ok(Event(_)) => return false,
            Ok(Open | Reconnected) => true,
            Ok(Error | Closed) | Err(_) => false,
        };
        self.stream_connected.set(opened);
        self.composer.permission_load = composer::PermissionLoad::Unresolved;
        // Reject reads started before the gap, even if they settle after Open.
        self.composer
            .refresh_id
            .set(self.composer.refresh_id.get() + 1);
        opened
    }
}

// Called only after read_next validates the visit, generation and epoch.
// A reply can release the last send guard without another snapshot arriving.
#[cfg(any(test, target_arch = "wasm32"))]
fn receive_event(state: &mut AppState, raw: &str) -> bool {
    let Ok(env) = rune::rune_json::parse_owned(raw) else { return false };
    #[cfg(target_arch = "wasm32")]
    if model::text(&env, "type") == Some("session.attention.changed") {
        crate::history::attention::spawn(state);
    }
    let locale = state.locale().to_owned();
    if !state.chat.apply_stream_event(&env, &locale) { return false; }
    if model::text(&env, "type") == Some("permission.replied") {
        draft_store::send_initial(state);
    }
    true
}

// Rune queues update_if closures. Arm the next await only inside the guarded
// callback, so even a backlogged host cannot pull past a session switch.
#[cfg(target_arch = "wasm32")]
fn read_next(state: &AppState, id: String, generation: u64, epoch: u64, sub: String) {
    use bridge::StreamFrame::*;
    let Some(handle) = state.handle.clone() else {
        return;
    };
    wasm_bindgen_futures::spawn_local(async move {
        let frame = bridge::stream_next(&sub).await;
        handle.update_if(move |state, _| {
            // A stopped subscription may finish after the same generation
            // has restarted. Never stop its replacement by generation alone.
            if state.chat.stream_epoch.get() != epoch {
                return false;
            }
            if !active(state, &id, generation) {
                if state.chat.stop_generation(generation) {
                    let _ = bridge::stream_stop(&sub);
                }
                return false;
            }
            if state.chat.permission_frame(&frame) {
                draft_store::retry_pending(&mut state.chat, &bridge::storage_get);
                composer_host::refresh(state);
                crate::history::attention::spawn(state);
            } else if matches!(frame, Ok(Error | Closed) | Err(_)) {
                composer_host::probe_host(state);
            }
            let changed = match frame {
                Ok(Event(raw)) => receive_event(state, &raw),
                Ok(Open | Error) => true,
                Ok(Reconnected) => {
                    load(state, true);
                    true
                }
                Ok(Closed) | Err(_) => {
                    load(state, true);
                    let _ = bridge::stream_stop(&sub);
                    if bridge::stream_start(&sub).is_err() {
                        state.chat.stream_generation.set(None);
                        return true;
                    }
                    true
                }
            };
            read_next(state, id, generation, epoch, sub);
            changed
        });
    });
}

#[cfg(test)]
#[path = "stream_pending_tests.rs"]
mod pending_tests;
