//! The POST window is distinct from the run: a streaming turn permits another
//! send, but a second Enter before acknowledgment records just one intent.
use super::*;
use rune::TextEdit;

#[derive(Default, Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum PermissionLoad {
    #[default]
    Unresolved,
    Loaded,
    Failed,
}

#[derive(Default)]
pub(super) struct Composer {
    pub dictation: dictation::Dictation,
    pub edit: TextEdit,
    pub initial: Option<String>,
    pub verified: bool,
    pub host_checked: bool,
    pub blocked: bool,
    pending: Option<(String, String)>,
    pub intent: Option<String>,
    pub offline: bool,
    pub unreachable: bool,
    pub permission_load: PermissionLoad,
    pub permissions: HashSet<String>,
    pub permission_changes: HashMap<String, bool>,
    pub uploads: attachments::Uploads,
    #[cfg(any(test, target_arch = "wasm32"))]
    pub refresh_id: std::cell::Cell<u64>,
    pub restore_focus: bool,
}

impl Composer {
    pub fn disabled(&self) -> bool {
        self.offline
            || self.permission_load != PermissionLoad::Loaded
            || !self.permissions.is_empty()
    }
    pub fn gated(&self) -> bool {
        self.disabled() || self.unreachable || self.uploads.uploading()
    }
    pub fn permission_event(&mut self, data: &rune::rune_json::Value, asked: bool) {
        if let Some(id) = model::non_empty(data, if asked { "id" } else { "requestID" }) {
            self.permission_changes.insert(id.into(), asked);
            if asked {
                self.permissions.insert(id.into());
            } else {
                self.permissions.remove(id);
            }
        }
    }
    pub fn sending(&self) -> bool {
        self.pending.is_some()
    }

    pub fn has_text(&self) -> bool {
        !self.edit.text.trim().is_empty()
    }

    pub fn detach(&mut self) {
        self.initial = None;
        self.verified = false;
        self.host_checked = false;
        self.permission_load = PermissionLoad::Unresolved;
        self.uploads.discard_pending();
        self.pending = None;
        self.restore_focus = false;
        self.intent = None;
    }

    #[cfg(target_arch = "wasm32")]
    pub fn focus_after_post(&mut self, local_id: &str, success: bool, tx: &mut Tx) {
        if self.pending.as_ref().is_some_and(|(id, _)| id == local_id)
            && self.restore_focus
            && matches!(tx.focused(), None | Some("send"))
        {
            tx.focus(if success { "composer" } else { "send" }, false);
        }
    }

    pub fn settle(&mut self, local_id: &str, success: bool) -> bool {
        let Some((id, submitted)) = &self.pending else {
            return false;
        };
        if id != local_id {
            return false;
        }
        let clear = success && self.edit.text == *submitted && !self.edit.is_composing();
        if success {
            self.uploads.consume();
        }
        if clear {
            self.dictation.reset();
            self.edit = TextEdit::default();
        }
        self.pending = None;
        self.restore_focus = false;
        if !success {
            self.intent = None;
        }
        clear
    }
}

impl ChatState {
    #[cfg(any(test, target_arch = "wasm32"))]
    pub(super) fn take_initial(&mut self) -> Option<SendFlight> {
        let c = &mut self.composer;
        if !c.verified || !c.host_checked || c.gated() || self.status != ChatLoadStatus::Ready {
            return None;
        }
        if c.initial.take()? != c.edit.text || c.edit.is_composing() {
            return None;
        }
        self.submit_draft(false)
    }
    pub(super) fn submit_draft(&mut self, enter: bool) -> Option<SendFlight> {
        let draft = &mut self.composer;
        if draft.gated()
            || self.status != ChatLoadStatus::Ready
            || !draft.has_text()
            || draft.edit.is_composing()
        {
            return None;
        }
        draft.initial = None;
        let value = draft.edit.text.to_string();
        if draft.sending() {
            if enter {
                draft.intent = Some(value);
            }
            return None;
        }
        draft.blocked = value
            .split_whitespace()
            .next()
            .is_some_and(|s| s.eq_ignore_ascii_case("/goal"));
        if draft.blocked {
            return None;
        }
        let prompt = draft.uploads.prompt(&self.session_id, value.trim());
        let flight = self.begin_send(&prompt, self.options.prompt_choice())?;
        self.composer.pending = Some((flight.local_id.clone(), value));
        Some(flight)
    }

    #[cfg(any(test, target_arch = "wasm32"))]
    pub(super) fn take_queued_enter(&mut self) -> Option<SendFlight> {
        if self.composer.sending() || self.composer.intent.take()? != self.composer.edit.text {
            return None;
        }
        self.submit_draft(true)
    }
}

#[cfg(test)]
impl ChatState {
    pub(crate) fn test_initial(&mut self) -> Option<String> {
        self.status = ChatLoadStatus::Ready;
        assert!(self.take_initial().is_none());
        self.composer.permission_load = PermissionLoad::Loaded;
        self.composer.verified = true;
        self.provider_host(true);
        self.take_initial().map(|f| f.text)
    }
}
