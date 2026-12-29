//! Draft values follow the account lifetime, not the transcript generation.
use super::*;
use crate::bridge;
use rune::TextEdit;

type Read = Result<Option<String>, String>;

#[derive(Default)]
pub(super) struct Drafts {
    values: HashMap<String, String>,
    // While auth is unresolved, never read an unscoped key. A dirty session
    // (including an explicitly emptied one) wins over a late storage read.
    dirty: HashSet<String>,
    owner: Option<String>,
    pending: HashMap<String, Vec<(bool, String)>>,
    focus: Option<String>,
    #[cfg(test)]
    pub reader: Option<fn(&str) -> Read>,
}

impl Drafts {
    fn key(&self, id: &str) -> Option<String> {
        // The bridge is scoped by the browser host. Rune login can rotate
        // cookies before that scope changes, so also bind to the verified me.
        Some(format!(
            "openchat.rune.draft.{}:{}",
            encode(self.owner.as_ref()?),
            encode(id)
        ))
    }
    fn write(&mut self, id: &str, value: &str) {
        if id.is_empty() {
            return;
        }
        if value.is_empty() {
            self.values.remove(id);
        } else {
            self.values.insert(id.into(), value.into());
        }
        let Some(key) = self.key(id) else {
            self.dirty.insert(id.into());
            return;
        };
        if value.is_empty() {
            let _ = bridge::storage_remove(&key);
        } else if bridge::storage_set(&key, value).is_err() {
            let _ = bridge::storage_remove(&key);
        }
    }
    fn read(&mut self, id: &str) -> Result<String, String> {
        #[cfg(test)]
        if let Some(reader) = self.reader {
            return self.read_with(id, &reader);
        }
        self.read_with(id, &bridge::storage_get)
    }
    fn read_with(&mut self, id: &str, load: &impl Fn(&str) -> Read) -> Result<String, String> {
        // Navigation can precede /me. Never consume a fill against a
        // placeholder: both replacements and appends wait for scoped storage.
        let Some(key) = self.key(id) else {
            return Ok(self.values.get(id).cloned().unwrap_or_default());
        };
        let mut value = match self.values.get(id) {
            Some(value) => value.clone(),
            None if self.dirty.contains(id) => String::new(),
            // Return BEFORE taking any requests or writing the merged value.
            None => load(&key)?.unwrap_or_default(),
        };
        if let Some(requests) = self.pending.remove(id) {
            for (append, text) in requests {
                if !append {
                    value.clear();
                }
                if !value.is_empty() {
                    value.push_str("\n\n");
                }
                value.push_str(&text);
            }
            self.write(id, &value);
        }
        Ok(value)
    }
}

impl ChatState {
    pub(super) fn park_draft(&mut self) {
        self.drafts
            .write(&self.session_id, &self.composer.edit.text);
    }
    pub(super) fn restore_draft(&mut self) {
        if let Ok(value) = self.drafts.read(&self.session_id) {
            self.composer.edit = TextEdit::new(value);
        }
    }
    /// A replacement supersedes earlier fills; Companion seeds append. Each
    /// request is consumed once. The last addressed session owns focus.
    pub fn fill_composer(&mut self, session_id: &str, text: &str, append: bool, tx: &mut Tx) {
        if session_id.is_empty() {
            return;
        }
        let current = session_id == self.session_id;
        if current && !append {
            self.composer.dictation.reset();
        }
        if current && !self.composer.edit.text.is_empty() {
            self.park_draft();
        }
        let requests = self.drafts.pending.entry(session_id.into()).or_default();
        if !append {
            requests.clear();
        }
        requests.push((append, text.into()));
        self.drafts.focus = Some(session_id.into());
        if self.drafts.owner.is_none() {
            return;
        }
        if current {
            self.restore_draft();
            self.composer.blocked = false;
            self.composer.intent = None;
            if self.status == ChatLoadStatus::Ready && !self.away.get() {
                self.focus_fill(tx);
            }
        } else {
            let _ = self.drafts.read(session_id);
        }
    }
    pub(super) fn focus_fill(&mut self, tx: &mut Tx) {
        if self.drafts.owner.is_some()
            && !self.drafts.pending.contains_key(&self.session_id)
            && self.status == ChatLoadStatus::Ready
            && !self.composer.disabled()
            && !self.away.get()
            && self.drafts.focus.as_ref() == Some(&self.session_id)
        {
            self.drafts.focus = None;
            tx.focus("composer", false);
        }
    }
}

/// A different /me is an identity transition, never a local draft reset.
/// The same boundary as login/invite drops every in-flight operation and
/// starts fresh authoritative loads, including /me for the new generation.
#[cfg(any(test, target_arch = "wasm32"))]
pub(super) fn bind_owner(state: &mut AppState, owner: String) -> bool {
    bind_with(state, owner, &bridge::storage_get)
}
#[cfg(any(test, target_arch = "wasm32"))]
pub(super) fn bind_with(state: &mut AppState, owner: String, load: &impl Fn(&str) -> Read) -> bool {
    if owner.is_empty() {
        return false;
    }
    if let Some(previous) = &state.chat.drafts.owner {
        if previous == &owner {
            retry_pending(&mut state.chat, load);
            return true;
        }
        crate::history::identity_boundary(state);
        return false;
    }
    let chat = &mut state.chat;
    let drafts = &mut chat.drafts;
    drafts.owner = Some(owner);
    // Only explicit edits (never queued fills) may shadow a stored value.
    for id in std::mem::take(&mut drafts.dirty) {
        let value = drafts.values.get(&id).cloned().unwrap_or_default();
        drafts.write(&id, &value);
    }
    if !drafts.pending.contains_key(&chat.session_id)
        && !chat.composer.edit.is_composing()
        && let Ok(value) = drafts.read_with(&chat.session_id, load)
    {
        chat.composer.edit = TextEdit::new(value);
    }
    retry_pending(chat, load);
    true
}

/// The next same-owner bind or stream open retries failed fills. A session
/// without a pending fill must not have its live editor reset on reconnect.
#[cfg(any(test, target_arch = "wasm32"))]
pub(super) fn retry_pending(chat: &mut ChatState, load: &impl Fn(&str) -> Read) {
    if chat.drafts.owner.is_none() {
        return;
    }
    let pending: Vec<_> = chat.drafts.pending.keys().cloned().collect();
    for id in pending {
        if id == chat.session_id && chat.composer.edit.is_composing() {
            continue;
        }
        if let Ok(value) = chat.drafts.read_with(&id, load)
            && id == chat.session_id
        {
            chat.composer.blocked = false;
            chat.composer.intent = None;
            chat.composer.edit = TextEdit::new(value);
        }
    }
}
