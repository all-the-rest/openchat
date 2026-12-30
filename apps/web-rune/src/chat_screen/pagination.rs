use super::*;

/// Preserve only the contiguous prefix preceding the first overlap.
#[cfg(any(test, target_arch = "wasm32"))]
pub(super) fn older_prefix(
    before: &[ChatMessage],
    current: &[ChatMessage],
    latest: &[ChatMessage],
) -> Option<Vec<ChatMessage>> {
    let first = latest.first()?;
    let i = before.iter().position(|m| m.id == first.id)?;
    if i == 0 {
        return None;
    }
    let ids: HashSet<_> = before[..i].iter().map(|m| m.id.as_str()).collect();
    Some(
        current
            .iter()
            .filter(|m| ids.contains(m.id.as_str()))
            .cloned()
            .collect(),
    )
}

/// Content changed by SSE while a snapshot was loading may be overlaid only
/// within the contiguous window, or for genuinely new live records. Never
/// append a changed older row which has just fallen out of a bounded window.
#[cfg(any(test, target_arch = "wasm32"))]
pub(super) fn retain_current_window(
    current: &mut Vec<ChatMessage>,
    before: &[ChatMessage],
    loaded: &[ChatMessage],
) {
    let old: HashSet<_> = before.iter().map(|m| m.id.as_str()).collect();
    let window: HashSet<_> = loaded.iter().map(|m| m.id.as_str()).collect();
    current.retain(|m| window.contains(m.id.as_str()) || !old.contains(m.id.as_str()));
}

impl ChatState {
    #[cfg(any(test, target_arch = "wasm32"))]
    fn revoke_history(&mut self) {
        self.messages.clear();
        self.inbox.clear();
        self.usage = None;
        self.compactions.clear();
        self.document_heads.clear();
        self.next_before = None;
        self.older_cursors.clear();
        self.status = ChatLoadStatus::Error;
        self.history_error = Some(page_model::PageError::Access);
    }

    pub(crate) fn loading_older(&self) -> bool {
        #[cfg(any(test, target_arch = "wasm32"))]
        {
            self.older_loading.get()
        }
        #[cfg(not(any(test, target_arch = "wasm32")))]
        {
            false
        }
    }

    pub(super) fn can_load_older(&self) -> bool {
        #[cfg(any(test, target_arch = "wasm32"))]
        {
            self.status == ChatLoadStatus::Ready
                && self.next_before.is_some()
                && self.started.get().is_none()
                && !self.older_loading.get()
        }
        #[cfg(not(any(test, target_arch = "wasm32")))]
        {
            self.status == ChatLoadStatus::Ready && self.next_before.is_some()
        }
    }

    #[cfg(any(test, target_arch = "wasm32"))]
    pub(super) fn begin_older(&self) -> Option<String> {
        if self.status != ChatLoadStatus::Ready
            || self.started.get().is_some()
            || self.older_loading.get()
        {
            return None;
        }
        let cursor = self.next_before.clone()?;
        self.older_loading.set(true);
        Some(cursor)
    }

    #[cfg(any(test, target_arch = "wasm32"))]
    pub(super) fn apply_older(
        &mut self,
        cursor: &str,
        result: Result<page_model::MessagePage, page_model::PageError>,
    ) -> bool {
        if !self.older_loading.get() || self.next_before.as_deref() != Some(cursor) {
            return false;
        }
        self.older_loading.set(false);
        match result {
            Ok(page)
                if page
                    .next_before
                    .as_ref()
                    .is_none_or(|next| next != cursor && !self.older_cursors.contains(next)) =>
            {
                self.older_cursors.insert(cursor.into());
                self.next_before = page.next_before;
                self.older_error = None;
                let ids: HashSet<_> = self.messages.iter().map(|m| m.id.as_str()).collect();
                let mut older: Vec<_> = page
                    .messages
                    .into_iter()
                    .filter(|m| !ids.contains(m.id.as_str()))
                    .collect();
                older.append(&mut self.messages);
                self.messages = older;
            }
            Ok(_) => self.older_error = Some(page_model::PageError::Failed),
            Err(page_model::PageError::Access) => self.revoke_history(),
            Err(error) => self.older_error = Some(error),
        }
        true
    }
}

pub(super) fn load_older(state: &mut AppState) {
    #[cfg(target_arch = "wasm32")]
    {
        state.chat.older_error = None;
        request_older(state, false);
    }
    #[cfg(not(target_arch = "wasm32"))]
    let _ = state;
}

/// Chase at most eight bounded pages automatically for a historical link;
/// further history stays explicitly available on demand.
#[cfg(target_arch = "wasm32")]
pub(super) fn maybe_seek_history(state: &mut AppState) {
    if state
        .chat
        .target_message_id
        .as_ref()
        .is_some_and(|id| !state.chat.messages.iter().any(|m| &m.id == id))
        && state.chat.deep_pages < 8
        && state.chat.older_error.is_none()
        && state.chat.next_before.is_some()
        && !state.chat.loading_older()
        && state.chat.started.get().is_none()
    {
        state.chat.deep_pages += 1;
        request_older(state, true);
    }
}

#[cfg(target_arch = "wasm32")]
fn request_older(state: &AppState, seeking: bool) {
    let Some(session_id) = route_session(state) else {
        return;
    };
    let Some(handle) = state.handle.clone() else {
        return;
    };
    let Some(cursor) = state.chat.begin_older() else {
        return;
    };
    let generation = state.chat.generation;
    let epoch = state.chat.stream_epoch.get();
    let anchor = state.chat.messages.first().map(|m| message_key(&m.id));
    wasm_bindgen_futures::spawn_local(async move {
        let result = transcript::fetch_page(&session_id, Some(&cursor)).await;
        handle.update_if(move |s, tx| {
            if !stream::current(s, &session_id, generation, epoch)
                || !s.chat.apply_older(&cursor, result)
            {
                return false;
            }
            tx.invalidate_memos_by_prefix("");
            if s.chat.status == ChatLoadStatus::Ready
                && s.chat.older_error.is_none()
                && !s.chat.settle_highlight(tx)
                && !seeking
                && let Some(anchor) = anchor
            {
                tx.scroll_key_to(&anchor, 0.);
            }
            if s.chat.status == ChatLoadStatus::Ready && s.chat.pending_resync.take() {
                load(s, true);
            } else {
                maybe_seek_history(s);
            }
            true
        });
    });
}
#[cfg(target_arch = "wasm32")]
pub(super) fn load(state: &AppState, silent: bool) {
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
        let result = transcript::fetch_transcript(&session_id).await;
        handle.update_if(move |state, tx| {
            // Same session under a changed message id still applies: the
            // generation guard inside `finish_load` has the final say, and
            // the new target is exactly what the highlight should land on.
            if !stream::current(state, &session_id, generation, epoch) {
                return false;
            }
            let result = match result {
                Ok(data) => Some(data),
                Err(error) => {
                    if error == page_model::PageError::Access {
                        state.chat.revoke_history();
                        state.chat.flight_silent.set(false);
                    }
                    if !silent
                        || error == page_model::PageError::Access
                        || state.chat.status == ChatLoadStatus::Error
                    {
                        state.chat.history_error = Some(error);
                    }
                    None
                }
            };
            let changed = state.chat.finish_load(generation, &session_id, result, tx);
            if changed {
                // Refresh the cached loading view without waiting for an unrelated update.
                tx.invalidate_memos_by_prefix("");
            }
            draft_store::send_initial(state);
            if generation == state.chat.generation && state.chat.pending_resync.take() {
                load(state, true);
            } else if changed {
                maybe_seek_history(state);
            }
            changed
        });
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use page_model::{MessagePage, PageError};

    fn msg(id: &str) -> ChatMessage {
        ChatMessage {
            id: id.into(),
            session_id: "s".into(),
            role: Role::Assistant,
            parts: vec![],
            created: None,
            usage: None,
            status: MessageStatus::Complete,
        }
    }

    fn ids(messages: &[ChatMessage]) -> Vec<&str> {
        messages.iter().map(|m| m.id.as_str()).collect()
    }

    #[test]
    fn cursor_is_opaque_and_empty_page_is_not_end() {
        let empty =
            page_model::message_page_from(200, r#"{"messages":[],"nextBefore":"A+/?="}"#, "s")
                .unwrap();
        assert_eq!(empty.next_before.as_deref(), Some("A+/?="));
        assert_eq!(
            model::page_url("s", 20, empty.next_before.as_deref()),
            "/api/sessions/s/messages/page?limit=20&before=A%2B%2F%3F%3D"
        );
        assert_eq!(
            page_model::message_page_from(413, "", "s"),
            Err(PageError::Oversize)
        );
        assert_eq!(
            page_model::message_page_from(501, "", "s"),
            Err(PageError::Unsupported)
        );
        for body in [
            r#"[]"#,
            r#"{"messages":[]}"#,
            r#"{"messages":[],"nextBefore":""}"#,
            r#"{"messages":[{"id":"m","sessionID":"foreign","role":"assistant","parts":[]}],"nextBefore":null}"#,
            r#"{"messages":[{}],"nextBefore":"next"}"#,
            r#"{"messages":[{"id":"m","sessionID":"s","role":"assistant"}],"nextBefore":"next"}"#,
            r#"{"messages":[{"id":"m","sessionID":"s","role":"assistant","parts":[{"type":"text","text":"missing-id"}]}],"nextBefore":"next"}"#,
            r#"{"messages":[{"id":"m","sessionID":"s","role":"assistant","parts":[{"id":"p","type":"text"}]}],"nextBefore":"next"}"#,
            r#"{"messages":[{"id":"m","sessionID":"s","role":"invalid","parts":[]}],"nextBefore":"next"}"#,
            r#"{"messages":[{"id":"m","sessionID":"s","role":"assistant","parts":[]},{"id":"m","sessionID":"s","role":"assistant","parts":[]}],"nextBefore":"next"}"#,
        ] {
            assert_eq!(
                page_model::message_page_from(200, body, "s"),
                Err(PageError::Failed)
            );
        }
    }

    #[test]
    fn paged_unknown_future_part_is_preserved() {
        let page = page_model::message_page_from(200,
            r#"{"messages":[{"id":"m","sessionID":"s","role":"assistant","parts":[{"id":"p","type":"future-kind"}]}],"nextBefore":"next"}"#,
            "s").unwrap();
        assert_eq!(page.messages[0].parts[0].id(), "p");
    }

    #[test]
    fn older_prepend_preserves_current_live_content_and_cursor() {
        let mut s = ChatState {
            status: ChatLoadStatus::Ready,
            messages: vec![msg("c"), msg("d")],
            next_before: Some("before-c".into()),
            ..Default::default()
        };
        assert_eq!(s.begin_older().as_deref(), Some("before-c"));
        assert_eq!(s.begin_older(), None);
        s.messages.push(msg("live"));
        assert!(s.apply_older(
            "before-c",
            Ok(MessagePage {
                messages: vec![msg("a"), msg("b"), msg("c")],
                next_before: Some("before-a".into()),
            })
        ));
        assert_eq!(ids(&s.messages), ["a", "b", "c", "d", "live"]);
        assert_eq!(s.begin_older().as_deref(), Some("before-a"));
        assert!(s.apply_older(
            "before-a",
            Ok(MessagePage {
                messages: vec![],
                next_before: Some("before-c".into())
            })
        ));
        assert_eq!(s.older_error, Some(PageError::Failed));
        assert_eq!(s.next_before.as_deref(), Some("before-a"));
        assert_eq!(s.begin_older().as_deref(), Some("before-a"));
        assert!(s.apply_older("before-a", Err(PageError::Oversize)));
        assert_eq!(s.older_error, Some(PageError::Oversize));
        assert_eq!(ids(&s.messages), ["a", "b", "c", "d", "live"]);
        assert_eq!(s.begin_older().as_deref(), Some("before-a"));
        assert!(s.apply_older("before-a", Err(PageError::Access)));
        assert_eq!(s.status, ChatLoadStatus::Error);
        assert!(s.messages.is_empty());
    }

    #[test]
    fn latest_resync_preserves_overlapping_prefix_but_not_disjoint_snapshot() {
        let mut s = ChatState {
            session_id: "s".into(),
            status: ChatLoadStatus::Ready,
            messages: ["a", "b", "c", "d"].map(msg).into(),
            next_before: Some("old".into()),
            ..Default::default()
        };
        let g = s.start_load_inner(true).unwrap();
        assert!(s.apply_load(
            g,
            "s",
            Some(TranscriptData {
                messages: ["c", "d", "e"].map(msg).into(),
                next_before: Some("new".into()),
                ..Default::default()
            })
        ));
        assert_eq!(ids(&s.messages), ["a", "b", "c", "d", "e"]);
        assert_eq!(s.next_before.as_deref(), Some("old"));
        let g = s.start_load_inner(true).unwrap();
        // A historical SSE correction must not be appended after h.
        s.messages[0].status = MessageStatus::Error;
        s.messages.push(msg("live-new"));
        assert!(s.apply_load(
            g,
            "s",
            Some(TranscriptData {
                messages: ["g", "h"].map(msg).into(),
                next_before: Some("before-g".into()),
                ..Default::default()
            })
        ));
        assert_eq!(ids(&s.messages), ["g", "h", "live-new"]);
        assert_eq!(s.next_before.as_deref(), Some("before-g"));
    }

    #[test]
    fn session_switch_discards_old_cursor_and_flight() {
        let mut s = ChatState {
            session_id: "s".into(),
            status: ChatLoadStatus::Ready,
            messages: vec![msg("c")],
            next_before: Some("before-c".into()),
            ..Default::default()
        };
        assert!(s.begin_older().is_some());
        assert!(s.enter("new", None));
        assert!(!s.apply_older(
            "before-c",
            Ok(MessagePage {
                messages: vec![msg("foreign")],
                next_before: None
            })
        ));
        assert!(s.messages.is_empty());
        assert!(s.next_before.is_none());
    }
}
