//! Draft values follow the account lifetime, not the transcript generation.
//! Reserve the empty ID in the verified owner's namespace for Home. The
//! browser's last-user hint may still point at a previous login.
use super::*;
use crate::bridge;
use rune::TextEdit;

type Read = Result<Option<String>, String>;
type Write = Result<(), String>;

// Never an owner key. scopedStorage may still carry a stale last-user
// namespace. Record the device hint too, solely as a veto during migration.
pub(crate) const PENDING_SHARE: &str = "openchat.rune.pending-share";
#[cfg(target_arch = "wasm32")]
#[wasm_bindgen::prelude::wasm_bindgen(inline_js = r#"
export function lastUserHint() {
    try { return window.localStorage.getItem("openchat.lastUser"); }
    catch { return null; }
}
"#)]
extern "C" {
    #[wasm_bindgen::prelude::wasm_bindgen(js_name = lastUserHint)]
    fn last_user_hint() -> Option<String>;
}
#[cfg(not(target_arch = "wasm32"))]
fn last_user_hint() -> Option<String> {
    None
}

const SHARE_TITLE_LIMIT: usize = 200;
const SHARE_TEXT_LIMIT: usize = 4000;
const SHARE_URL_LIMIT: usize = 2048;
const SHARE_TOTAL_LIMIT: usize = 6000;

#[cfg(test)]
#[derive(Clone, Copy)]
pub(crate) struct TestStorage {
    pub hint: Option<&'static str>,
    pub get: fn(&str) -> Read,
    pub set: fn(&str, &str) -> Write,
    pub remove: fn(&str) -> Write,
}

#[derive(Default)]
pub(super) struct Drafts {
    values: HashMap<String, String>,
    // While auth is unresolved, never read an unscoped key. A dirty session
    // (including an explicitly emptied one) wins over a late storage read.
    dirty: HashSet<String>,
    owner: Option<String>,
    pending: HashMap<String, Vec<(bool, String)>>,
    focus: Option<String>,
    // Home may coexist with a warm, off-route session. Never borrow that
    // session's editor, permission state or pending send for a landing edit.
    landing: TextEdit,
    landing_loaded: bool,
    // Encoded hint + newline + draft. False means storage denied the write
    // and the URL is still the authoritative reload fallback.
    parked: Option<(String, bool)>,
    creating: Option<(String, bool)>,
    #[cfg(test)]
    pub reader: Option<fn(&str) -> Read>,
    #[cfg(test)]
    pub(crate) storage: Option<TestStorage>,
}

impl Drafts {
    #[cfg(any(test, target_arch = "wasm32"))]
    pub(super) fn reset(&self) -> Self {
        Self {
            #[cfg(test)]
            storage: self.storage,
            ..Default::default()
        }
    }
    fn hint(&self) -> Option<String> {
        #[cfg(test)]
        if let Some(store) = self.storage {
            return store.hint.map(str::to_owned);
        }
        last_user_hint()
    }
    fn clear_parked(&mut self) {
        if let Some((raw, true)) = self.parked.take()
            && self.get_raw(PENDING_SHARE).ok().flatten().as_ref() == Some(&raw)
        {
            let _ = self.remove_raw(PENDING_SHARE);
        }
    }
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
            let _ = self.remove_raw(&key);
        } else if self.set_raw(&key, value).is_err() {
            let _ = self.remove_raw(&key);
        }
    }
    fn read(&mut self, id: &str) -> Result<String, String> {
        #[cfg(test)]
        if let Some(reader) = self.reader {
            return self.read_with(id, &reader);
        }
        #[cfg(test)]
        if let Some(store) = self.storage {
            return self.read_with(id, &store.get);
        }
        self.read_with(id, &bridge::storage_get)
    }
    fn get_raw(&self, key: &str) -> Read {
        #[cfg(test)]
        if let Some(storage) = self.storage {
            return (storage.get)(key);
        }
        bridge::storage_get(key)
    }
    fn set_raw(&self, key: &str, value: &str) -> Write {
        #[cfg(test)]
        if let Some(storage) = self.storage {
            return (storage.set)(key, value);
        }
        bridge::storage_set(key, value)
    }
    fn remove_raw(&self, key: &str) -> Write {
        #[cfg(test)]
        if let Some(storage) = self.storage {
            return (storage.remove)(key);
        }
        bridge::storage_remove(key)
    }
    fn read_with(&mut self, id: &str, load: &impl Fn(&str) -> Read) -> Result<String, String> {
        if id.is_empty() {
            return Ok(String::new());
        }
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
    #[cfg(test)]
    pub(crate) fn install_test_storage(&mut self, storage: TestStorage) {
        self.drafts.storage = Some(storage);
    }
    pub(super) fn restore_draft(&mut self) {
        if let Ok(value) = self.drafts.read(&self.session_id) {
            self.composer.edit = TextEdit::new(value);
        }
    }
    // A verified, warm owner can write directly. On cold start persist a
    // separate handoff before returning permission to replace the share URL.
    pub(crate) fn ingest_landing_seed(&mut self, text: &str) -> bool {
        if text.is_empty() {
            return false;
        }
        let d = &mut self.drafts;
        if d.owner.is_some() {
            d.landing = TextEdit::new(text);
            return self.persist_landing();
        }
        // React never persists an anonymous share: /share sits inside
        // ProtectedShell (App.tsx:183-194), which bounces signed-out visits
        // to /login carrying pathname+search in router state (App.tsx:93-104),
        // and writeDraft only runs after setStorageScope(me.user)
        // (auth/provider.tsx:86, pages/LandingPage.tsx:92). The null-scope
        // plain key (storage/scope.ts:31-33) is thus unreachable for /share
        // in React — and exactly the leak here. Without a hint there is no
        // bindable identity: do not park at all (single slot: this also
        // overwrites any earlier handoff). The seed is lost — same-tab and
        // after reload alike, fail-closed — rather than letting the next
        // verified account claim it. Scrubbing the URL keeps the text out
        // of history either way.
        let Some(hint) = d.hint().filter(|hint| !hint.trim().is_empty()) else {
            d.parked = None;
            let _ = d.remove_raw(PENDING_SHARE);
            return true;
        };
        let raw = format!("{}\n{text}", encode(&hint));
        let saved = d.set_raw(PENDING_SHARE, &raw).is_ok();
        d.parked = Some((raw, saved));
        saved
    }
    // Only Home reloads consume durable handoffs. A login/identity boundary
    // clears any anonymous handoff; it must not follow the next account.
    pub(crate) fn discard_pending_share(&mut self) {
        self.drafts.clear_parked();
    }
    pub(crate) fn landing_ready(&self) -> bool {
        self.drafts.owner.is_some() && self.drafts.landing_loaded
    }
    pub(crate) fn landing_edit(&self) -> &TextEdit {
        &self.drafts.landing
    }
    pub(crate) fn landing_edit_mut(&mut self) -> &mut TextEdit {
        &mut self.drafts.landing
    }
    pub(crate) fn persist_landing(&mut self) -> bool {
        let d = &mut self.drafts;
        let Some(key) = d.key("") else { return false };
        d.landing_loaded = true;
        let text = &d.landing.text;
        let saved = if text.is_empty() {
            d.remove_raw(&key).is_ok()
        } else {
            d.set_raw(&key, text).is_ok()
        };
        if saved {
            d.clear_parked();
        }
        saved
    }
    pub(crate) fn restore_landing_draft(&mut self) {
        let d = &mut self.drafts;
        if d.owner.is_none()
            && d.parked.is_none()
            && let Ok(Some(raw)) = d.get_raw(PENDING_SHARE)
        {
            if let Some((hint, text)) = raw.split_once('\n')
                && !hint.is_empty()
                && d.hint().is_some_and(|user| encode(&user) == hint)
                && !text.is_empty()
                && text.chars().count() <= SHARE_TOTAL_LIMIT
            {
                d.parked = Some((raw, true));
            } else {
                // Includes legacy handoffs whose first line was empty.
                let _ = d.remove_raw(PENDING_SHARE);
            }
        }
        let Some(key) = d.key("") else { return };
        if let Some((raw, durable)) = &d.parked
            && let Some((hint, text)) = raw.split_once('\n')
        {
            // A second tab may already have consumed/replaced this handoff.
            let current = !durable || d.get_raw(PENDING_SHARE).ok().flatten().as_ref() == Some(raw);
            let matches = d.owner.as_deref().is_some_and(|user| {
                !user.trim().is_empty() && encode(user) == hint && d.hint().as_deref() == Some(user)
            });
            if current && matches {
                d.landing = TextEdit::new(text);
                self.persist_landing();
                return;
            }
            // A remembered user cannot authorize a different verified owner.
            d.clear_parked();
        }
        if d.landing_loaded || d.landing.is_composing() {
            return;
        }
        // Storage is best effort; after verification blocked storage must
        // not permanently disable an otherwise usable in-memory editor.
        d.landing = TextEdit::new(d.get_raw(&key).ok().flatten().unwrap_or_default());
        d.landing_loaded = true;
    }
    pub(crate) fn can_send_landing(&self) -> bool {
        self.landing_ready()
            && !self.landing_edit().is_composing()
            && !self.landing_edit().text.trim().is_empty()
    }
    pub(crate) fn snapshot_landing(&mut self, home: bool, send: bool) {
        self.drafts.creating =
            (home && self.can_send_landing()).then(|| (self.drafts.landing.text.clone(), send));
    }
    #[cfg(any(test, target_arch = "wasm32"))]
    pub(crate) fn finish_landing(&mut self, created: Option<&str>) {
        let Some((text, send)) = self.drafts.creating.take() else {
            return;
        };
        let Some(id) = created.filter(|id| !id.is_empty() && *id == self.session_id) else {
            return;
        };
        // Never replace a live edit, queued fill, or a target whose stored
        // value couldn't be read. Leave Home intact for recovery instead.
        if !self.composer.edit.text.is_empty()
            || self.composer.edit.is_composing()
            || self.drafts.pending.contains_key(id)
            || !self.drafts.read(id).is_ok_and(|value| value.is_empty())
        {
            return;
        }
        self.composer.edit = TextEdit::new(&text);
        self.park_draft();
        if send {
            self.composer.initial = Some(text.clone());
        }
        if self.drafts.landing.text == text && !self.drafts.landing.is_composing() {
            let Some(key) = self.drafts.key("") else {
                return;
            };
            // Another tab may have replaced the stored value during create.
            let stored = self.drafts.get_raw(&key).ok().flatten();
            if stored.as_deref() == Some(text.as_str()) {
                let _ = self.drafts.remove_raw(&key);
                self.drafts.landing = TextEdit::default();
            } else {
                self.drafts.landing = TextEdit::new(stored.unwrap_or_default());
            }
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

// ChatPage consumes pendingPrompt once after readiness. All asynchronous
// gates converge here; manual submits, edits and detach cancel the intent.
#[cfg(any(test, target_arch = "wasm32"))]
pub(super) fn send_initial(s: &mut AppState) {
    if !route_matches_session(s, &s.chat.session_id) {
        return;
    }
    if let Some(flight) = s.chat.take_initial() {
        spawn_send(s, flight);
    }
}

#[cfg(any(test, target_arch = "wasm32"))]
pub(crate) fn bind_me(state: &mut AppState, raw: &str) -> bool {
    let Ok(v) = rune::rune_json::parse_owned(raw) else {
        return false;
    };
    let Some(user) = model::non_empty(&v, "user") else {
        return false;
    };
    if state.auth.user().is_some_and(|verified| verified != user) {
        crate::history::identity_boundary(state);
        return false;
    }
    bind_owner(state, user.to_owned())
}

/// A different /me is an identity transition, never a local draft reset.
/// The same boundary as login/invite drops every in-flight operation and
/// starts fresh authoritative loads, including /me for the new generation.
#[cfg(any(test, target_arch = "wasm32"))]
pub(crate) fn bind_owner(state: &mut AppState, owner: String) -> bool {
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
    chat.restore_landing_draft();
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

/// Derives the shared draft from the `/share?title=&text=&url=` target
/// (`apps/web/src/pages/SharePage.tsx` + `pwa/share.ts::composeSharedText`).
/// Bounds and truncation marker match React; the caller scrubs the URL once
/// the seed is persisted so a reload reads the draft instead of re-ingesting.
pub(crate) fn shared_seed_from_url(url: &str) -> Option<String> {
    let path_end = url.find(['?', '#']).unwrap_or(url.len());
    if crate::app_router::route_for_path(&url[..path_end]) != crate::app_router::Route::Share {
        return None;
    }
    let query = url[path_end..].split('#').next().unwrap_or("");
    let query = query.strip_prefix('?').unwrap_or("");
    let mut title: Option<String> = None;
    let mut text: Option<String> = None;
    let mut href: Option<String> = None;
    for pair in query.split('&') {
        let (key, value) = pair.split_once('=').unwrap_or((pair, ""));
        let value = crate::app_router::percent_decode(value).trim().to_owned();
        match crate::app_router::percent_decode(key).as_str() {
            "title" if title.is_none() => title = Some(value),
            "text" if text.is_none() => text = Some(value),
            "url" if href.is_none() => href = Some(value),
            _ => {}
        }
    }
    let title = title.unwrap_or_default();
    let text = text.unwrap_or_default();
    let href = href.unwrap_or_default();
    let mut truncated = false;
    let cap = |value: &str, limit: usize, truncated: &mut bool| -> String {
        if value.chars().count() > limit {
            *truncated = true;
        }
        value.chars().take(limit).collect()
    };
    let mut parts = Vec::new();
    let capped_title = if !title.is_empty() && title != text {
        let capped = cap(&title, SHARE_TITLE_LIMIT, &mut truncated);
        parts.push(capped.clone());
        capped
    } else {
        String::new()
    };
    let capped_text = if !text.is_empty() {
        cap(&text, SHARE_TEXT_LIMIT, &mut truncated)
    } else {
        String::new()
    };
    if !capped_text.is_empty() {
        parts.push(capped_text.clone());
    }
    if !href.is_empty() && !capped_title.contains(&href) && !capped_text.contains(&href) {
        parts.push(cap(&href, SHARE_URL_LIMIT, &mut truncated));
    }
    let joined = parts.join("\n\n");
    let points: Vec<char> = joined.chars().collect();
    let draft =
        if points.len() > SHARE_TOTAL_LIMIT || (truncated && points.len() == SHARE_TOTAL_LIMIT) {
            truncated = true;
            points[..SHARE_TOTAL_LIMIT - 1].iter().collect()
        } else {
            joined
        };
    if !truncated {
        return (!draft.is_empty()).then_some(draft);
    }
    Some(format!("{draft}…"))
}
