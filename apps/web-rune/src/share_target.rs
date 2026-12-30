//! Public POST /share has no account (share-target-routes.ts); the store
//! consumes a bearer, not a user/token pair (share-target-store.ts::claim).
//! Only the authenticated landing session can claim. Unlike persistent text,
//! File objects never cross visits. Veto a missing/changed device hint both
//! before claim and at settlement; verify the landing owner again before send.
mod compose;
use crate::{app::AppState, app_router::Route, i18n, theme::Tokens};
pub(crate) use compose::parse;
use rune::{El, Tx, col, row, text};
use std::sync::{Arc, Weak};
#[cfg(target_arch = "wasm32")]
mod browser;
#[cfg(target_arch = "wasm32")]
pub(crate) use browser::{claim, discard, upload};
#[cfg(test)]
mod tests;

// Only a visit-local duplicate detector, never an authorization check. Keep
// no bearer copy in app state, including after a veto or a consumed claim.
fn fingerprint(token: &str) -> u64 {
    use std::hash::{DefaultHasher, Hash, Hasher};
    let mut hash = DefaultHasher::new();
    token.hash(&mut hash);
    hash.finish()
}
#[derive(Default)]
enum Claim {
    #[default]
    None,
    Ready(u64),
    InFlight(u64),
    Finished(u64),
}
#[derive(Default)]
pub(crate) struct State {
    pub error: Option<&'static str>,
    claim: Claim,
    arrival: bool,
    delivered: Option<u64>,
    owner: String,
    pub(crate) visit: Arc<()>,
    files: Vec<File>,
}
struct File {
    name: String,
    size: String,
    failed: bool,
    #[cfg(target_arch = "wasm32")]
    raw: wasm_bindgen::JsValue,
}
fn t(k: &str) -> &'static str {
    i18n::text(i18n::key(k))
}
impl State {
    fn current(&self, s: &AppState) -> bool {
        s.auth.user() == Some(&self.owner) && s.chat.share_matches(&self.owner)
    }
    pub(crate) fn pending(&self, s: &AppState) -> bool {
        s.route == Route::Home
            && s.chat.landing_ready()
            && !self.files.is_empty()
            && self.current(s)
    }
    fn remove(&mut self, index: usize) {
        if index < self.files.len() {
            self.files.remove(index);
        }
        self.arrival = false;
        if !self.files.iter().any(|f| f.failed) {
            self.error = None;
        }
    }
    pub(crate) fn destination(&mut self, input: compose::Input) -> Option<String> {
        *self = Self {
            claim: input
                .token
                .as_deref()
                .map_or(Claim::None, |v| Claim::Ready(fingerprint(v))),
            arrival: input.draft.is_some(),
            error: input.error,
            ..Default::default()
        };
        input.draft
    }
    pub(crate) fn claiming(&self) -> bool {
        matches!(self.claim, Claim::InFlight(_))
    }
    pub(crate) fn redispatch(&self, token: &str) -> Option<&'static str> {
        let id = fingerprint(token);
        match self.claim {
            Claim::InFlight(current) if id == current => Some("/share"),
            Claim::Finished(current) if id == current => Some("/"),
            _ => None,
        }
    }
    pub fn announcement(&self, s: &AppState) -> Option<&'static str> {
        if let Some(key) = self.error {
            return Some(t(key));
        }
        if !self.arrival || s.route != Route::Home || !s.chat.landing_ready() {
            return None;
        }
        // LandingPage gives files precedence for a combined handoff.
        if !self.files.is_empty() {
            return self.pending(s).then(|| t("pwa.shareFilesFilled"));
        }
        s.chat.seed_applied().then(|| t("pwa.shareFilled"))
    }
    pub fn delivered(&mut self, tx: &mut Tx) {
        self.delivered = Some(tx.frame_id());
        tx.wake_after(std::time::Duration::ZERO);
    }
    pub fn poll(&mut self, tx: &Tx) -> bool {
        if self.delivered.is_some_and(|frame| frame != tx.frame_id()) {
            self.delivered = None;
            self.arrival = false;
            return true;
        }
        false
    }
}
pub(crate) fn can_send(s: &AppState) -> bool {
    if s.share.files.is_empty() {
        s.chat.can_send_landing()
    } else {
        s.share.pending(s) && !s.chat.landing_edit().is_composing()
    }
}
pub(crate) fn snapshot(s: &mut AppState, home: bool, send: bool) {
    if home && send && s.share.pending(s) {
        s.chat.snapshot_files();
    } else {
        s.chat.snapshot_landing(home, send);
    }
}
#[cfg(any(test, target_arch = "wasm32"))]
fn begin(s: &mut AppState, scrubbed: bool) -> Option<Weak<()>> {
    let Claim::Ready(id) = s.share.claim else {
        return None;
    };
    let owner = s
        .auth
        .user()
        .filter(|user| scrubbed && s.route == Route::Share && s.chat.share_matches(user));
    let Some(user) = owner else {
        // Terminal even without a request: home() must not cancel the error.
        s.share.claim = Claim::Finished(id);
        s.share.error = Some("pwa.shareErrorFailed");
        return None;
    };
    s.share.claim = Claim::InFlight(id);
    s.share.owner = user.into();
    Some(Arc::downgrade(&s.share.visit))
}
#[cfg(any(test, target_arch = "wasm32"))]
fn settle(
    s: &mut AppState,
    ticket: Weak<()>,
    result: Result<(Option<String>, Vec<File>), &'static str>,
) -> bool {
    if ticket.upgrade().is_none() || s.route != Route::Share {
        return false;
    }
    let Claim::InFlight(id) = s.share.claim else {
        return false;
    };
    s.share.claim = Claim::Finished(id);
    s.share.visit = Arc::default();
    match result {
        Ok((draft, files)) if s.share.current(s) => {
            s.share.arrival = draft.is_some() || !files.is_empty();
            if let Some(seed) = draft {
                s.chat.ingest_landing_seed(&seed);
            }
            s.share.files = files;
        }
        Err(key) => s.share.error = Some(key),
        _ => s.share.error = Some("pwa.shareErrorFailed"),
    }
    true
}
// Navigation invalidates the UI visit, not the authority to clean up its
// throwaway session. Identity changes invalidate both, even a same-user login.
#[cfg(any(test, target_arch = "wasm32"))]
pub(crate) struct SendTicket {
    visit: Weak<()>,
    owner: Option<String>,
    identity: crate::settings_screen::RoleTicket,
    generation: u64,
}
#[cfg(any(test, target_arch = "wasm32"))]
impl SendTicket {
    pub(crate) fn new(s: &AppState) -> Self {
        Self {
            visit: Arc::downgrade(&s.share.visit),
            owner: s.share.pending(s).then(|| s.share.owner.clone()),
            identity: s.settings.role_ticket(),
            generation: s.history.generation,
        }
    }
    fn cleanup(&self, s: &AppState, id: &str) -> Option<crate::bridge::FetchRequest> {
        let owner = self.owner.as_deref()?;
        if self.identity != s.settings.role_ticket()
            || s.auth.user() != Some(owner)
            || !s.chat.share_matches(owner)
            || matches!(id, "" | "." | "..")
        {
            return None;
        }
        Some(crate::bridge::FetchRequest {
            method: "DELETE".into(),
            url: format!("/api/sessions/{}", crate::chat_screen::encode(id)),
            body: Some("{}".into()),
        })
    }
    // Both create and upload settle here. Never publish an abandoned result.
    pub(crate) fn abandoned(
        &self,
        s: &mut AppState,
        created: Option<&str>,
        dispatch: impl FnOnce(crate::bridge::FetchRequest),
    ) -> Option<bool> {
        let same_generation = self.generation == s.history.generation;
        if same_generation && self.visit.upgrade().is_some() {
            return None;
        }
        if let Some(request) = created.and_then(|id| self.cleanup(s, id)) {
            dispatch(request);
        }
        if same_generation {
            s.history.pending_mutation = false;
            s.chat.finish_landing(None);
        }
        Some(same_generation)
    }
}
// Keep the entire batch for retry. A partially uploaded batch never becomes
// a prompt; the caller deletes the throwaway session best-effort.
#[cfg(any(test, target_arch = "wasm32"))]
fn finish_upload(s: &mut AppState, stored: Vec<Option<String>>) -> bool {
    if s.share.pending(s)
        && stored.len() == s.share.files.len()
        && stored.iter().all(Option::is_some)
    {
        s.chat
            .landing_references(stored.into_iter().flatten().collect());
        return true;
    }
    for (file, name) in s.share.files.iter_mut().zip(stored) {
        file.failed = name.is_none();
    }
    s.share.error = Some("composer.sharedFilesFailed");
    s.history.pending_mutation = false;
    s.chat.finish_landing(None);
    false
}
pub(crate) fn error(s: &AppState, k: &Tokens) -> El {
    let mut root = col().w_full();
    if let Some(key) = s.share.error {
        root = root.child(
            row()
                .w_full()
                .center_y()
                .child(text(t(key)).grow(1.).wrap_anywhere().color(k.danger()))
                .child(
                    row()
                        .role("button")
                        .key("share-dismiss")
                        .label(t("chat.dismiss"))
                        .focusable(true)
                        .press_on_return()
                        .size(44., 44.)
                        .center()
                        .child(text("×").color(k.text_primary()))
                        .on_press(|s: &mut AppState, _: &mut Tx| s.share.error = None),
                ),
        );
    }
    root
}
pub(crate) fn view(s: &AppState, k: &Tokens) -> El {
    let mut list = row()
        .key("pending-share-files")
        .test_id("pending-share-files")
        .role("list")
        .label(t("composer.sharedFilesLabel"))
        .gap(6.)
        .w_full()
        .h(48.)
        .scroll_x()
        .scroll_x_wheel(true);
    for (i, file) in s.share.files.iter().enumerate() {
        let label = i18n::format(
            i18n::key("composer.sharedFileRemove"),
            &[("name", i18n::Arg::Text(&file.name))],
        );
        let status = if file.failed {
            "composer.sharedFileFailed"
        } else {
            "composer.sharedFilePending"
        };
        let visit = Arc::downgrade(&s.share.visit);
        list = list.child(
            row()
                .key(format!("pending-share-{i}"))
                .test_id("pending-share-file")
                .role("listitem")
                .center_y()
                .gap(6.)
                .px(6.)
                .radius(k.radius_sm())
                .fill(k.bg_hover())
                .child(
                    text(file.name.clone())
                        .test_id("pending-share-file-name")
                        .help(file.name.clone())
                        .max_w(192.)
                        .color(k.text_primary()),
                )
                .child(text(file.size.clone()).color(k.text_secondary()))
                .child(text(t(status)).color(if file.failed {
                    k.danger()
                } else {
                    k.text_secondary()
                }))
                .child(
                    row()
                        .key(format!("remove-share-{i}"))
                        .test_id("pending-share-file-remove")
                        .role("button")
                        .label(label)
                        .focusable(true)
                        .press_on_return()
                        .size(44., 44.)
                        .center()
                        .child(text("×").color(k.text_primary()))
                        .on_press(move |s: &mut AppState, _: &mut Tx| {
                            if visit.upgrade().is_some() && !s.history.pending_mutation {
                                s.share.remove(i);
                            }
                        }),
                ),
        );
    }
    list
}
