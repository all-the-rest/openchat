//! One session's document panel. Only a transcript supplies the owning session;
//! a standalone artifact URL must never guess an owner or a lineage.
use crate::{app::AppState, app_router::Route, chat_screen::encode, i18n, theme::Tokens, viewer};
use crate::{
    i18n::Arg,
    viewer::{action, label},
};
use rune::{El, TextEdit, Tx};
use rune::{LiveRegion, ScrollSpec, col, row};
fn t(key: &str) -> &'static str {
    i18n::text(i18n::key(key))
}
fn fmt(key: &str, args: &[(&str, Arg)]) -> String {
    i18n::format(i18n::key(key), args)
}
mod model;
use model::*;
mod browser;
mod email;
mod sections;
mod view;
pub(crate) use view::{dialog, part};
#[cfg(test)]
mod tests;

#[derive(Default, PartialEq, Debug)]
enum Phase {
    #[default]
    Loading,
    Ready,
    ReadOnly,
    SourceError,
}
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Choice {
    Open,
    Theirs,
    Mine,
}
#[derive(Debug)]
enum Job {
    List(Choice, u64),
    Load(Vec<Version>, Choice, u64),
    Fallback,
    Compare(Version),
    Restore(Version, u64),
    Save(Snapshot),
}
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct Ticket(u64, u64);
#[derive(Clone, Debug, PartialEq, Eq)]
struct Confirmation {
    epoch: u64,
    revision: u64,
    parent: String,
    restore: Option<String>,
}
struct Conflict {
    current: Option<Version>,
    parent: u64,
    source: Option<String>,
    loading: bool,
}
#[derive(Default)]
pub(crate) struct State {
    opener: String,
    epoch: u64,
    seq: u64,
    revision: u64,
    feedback: u64,
    target: Option<Target>,
    open: bool,
    phase: Phase,
    versions: Vec<Version>,
    // Saving on top can use a fresher parent, but a rejected write must
    // leave the original draft, kind and base bound together.
    retry_versions: Option<Vec<Version>>,
    source: String,
    draft: TextEdit,
    fallback: Option<String>,
    saving: bool,
    error: Option<&'static str>,
    saved: Option<u64>,
    conflict: Option<Conflict>,
    confirm: Option<Confirmation>,
    pending: Option<Target>,
    preview: bool,
    instruction: TextEdit,
    email: email::Fields,
}
impl State {
    pub(crate) fn visible(&self, route: &Route) -> bool {
        self.open && matches!(route, Route::Chat { session_id, .. }
            if self.target.as_ref().is_some_and(|t| t.session == *session_id))
    }
    pub(crate) fn clear(&mut self) {
        *self = Self {
            epoch: self.epoch + 1,
            ..Default::default()
        }
    }
    pub(crate) fn destination(&mut self, route: &Route) {
        if !matches!(route,Route::Chat{session_id,..} if self.target.as_ref().is_some_and(|t|t.session==*session_id))
        {
            self.clear()
        }
    }
    fn ticket(&self) -> Ticket {
        Ticket(self.epoch, self.seq)
    }
    fn head(&self) -> Option<&Version> {
        self.versions.first()
    }
    fn email(&self) -> bool {
        self.head()
            .map(|h| h.kind.as_str())
            .or_else(|| self.target.as_ref().map(|t| t.kind.as_str()))
            == Some("html-email")
    }
    fn dirty(&self) -> bool {
        self.draft.text != self.source
    }
    fn valid(&self) -> bool {
        !self.draft.text.trim().is_empty() && self.draft.text.len() <= CAP
    }
    fn can_save(&self) -> bool {
        self.phase == Phase::Ready
            && self.dirty()
            && self.valid()
            && !self.saving
            && self.conflict.is_none()
            && self.confirm.is_none()
    }
    fn begin(&mut self, job: Job) -> (Ticket, Job) {
        // A superseding action invalidates the comparison read's ticket too.
        if !matches!(job, Job::Compare(_))
            && let Some(conflict) = &mut self.conflict
        {
            conflict.loading = false;
        }
        self.seq += 1;
        self.saving = !matches!(
            job,
            Job::Compare(_)
                | Job::Fallback
                | Job::Load(_, Choice::Open, _)
                | Job::List(Choice::Open, _)
        );
        self.confirm = None;
        self.pending = None;
        self.saved = None;
        self.error = None;
        (self.ticket(), job)
    }
    fn start(&mut self, target: Target) -> Option<(Ticket, Job)> {
        if !valid_segment(&target.doc)
            || !valid_segment(&target.clicked)
            || !viewer::valid(&target.content)
            || !allowed_kind(&target.kind)
            || target.session.is_empty()
        {
            return None;
        }
        self.open = true;
        if let Some(active) = &self.target {
            if active.session == target.session && active.doc == target.doc {
                self.target = Some(target);
                self.cancel();
                return None;
            }
            if active.session == target.session && self.saving {
                return None;
            }
            if active.session == target.session && self.dirty() {
                self.confirm = self.confirmation(None);
                self.pending = Some(target);
                return None;
            }
        }
        self.clear();
        self.open = true;
        self.preview = target.kind == "html-email";
        self.target = Some(target);
        Some(self.begin(Job::List(Choice::Open, 0)))
    }
    fn confirmation(&self, restore: Option<String>) -> Option<Confirmation> {
        Some(Confirmation {
            epoch: self.epoch,
            revision: self.revision,
            parent: self.head()?.id.clone(),
            restore,
        })
    }
    fn cancel(&mut self) {
        self.pending = None;
        self.confirm = None;
    }
    fn hide(&mut self) {
        self.cancel();
        self.open = false;
        self.email.clear_recipients();
        self.feedback += 1;
        self.instruction = TextEdit::default();
    }
    fn close(&mut self) {
        if self.confirm.is_some() {
            self.cancel()
        } else if self.saving {
            return;
        } else if self.dirty() {
            self.confirm = self.confirmation(None)
        } else {
            self.hide()
        }
    }
    fn confirm(&mut self, captured: &Confirmation) -> Option<(Ticket, Job)> {
        if self.saving
            || self.confirm.as_ref() != Some(captured)
            || self.confirmation(captured.restore.clone()).as_ref() != Some(captured)
        {
            return None;
        }
        self.confirm = None;
        if let Some(id) = &captured.restore {
            let selected = self.versions.iter().skip(1).find(|v| v.id == *id)?.clone();
            return Some(self.begin(Job::Restore(selected, self.revision)));
        }
        let next = self.pending.take();
        let opener = self.opener.clone();
        self.set_draft(self.source.clone());
        self.saved = None;
        self.error = None;
        if let Some(next) = next {
            let job = self.start(next);
            self.opener = opener;
            return job;
        }
        self.hide();
        None
    }
    fn set_draft(&mut self, value: String) {
        self.revision += 1;
        self.feedback += 1;
        if self.email() {
            self.email.load(&value)
        }
        self.draft = TextEdit::new(value);
        self.cancel();
    }
    fn edited(&mut self) {
        self.revision += 1;
        self.feedback += 1;
        self.email.copied = None;
        self.cancel();
        self.saved = None;
        self.error = None;
    }
    fn save(&mut self) -> Option<(Ticket, Job)> {
        if !self.can_save() {
            return None;
        }
        let parent = self.head()?.clone();
        Some(self.begin(Job::Save(Snapshot {
            parent,
            revision: self.revision,
            content: self.draft.text.clone(),
        })))
    }
    fn resolve(&mut self, choice: Choice) -> Option<(Ticket, Job)> {
        if self.saving || self.confirm.is_some() {
            return None;
        }
        if choice == Choice::Open {
            if !matches!(self.phase, Phase::ReadOnly | Phase::SourceError) {
                return None;
            }
            self.phase = Phase::Loading;
        } else {
            let conflict = self.conflict.as_ref()?;
            if choice == Choice::Mine && (conflict.current.is_none() || !self.valid()) {
                return None;
            }
        }
        Some(self.begin(Job::List(choice, self.revision)))
    }
    fn conflict(&mut self, current: Option<Version>, parent: u64) -> Option<Job> {
        self.conflict = Some(Conflict {
            current: current.clone(),
            parent,
            source: None,
            loading: current.is_some(),
        });
        current.map(Job::Compare)
    }
    fn listed(&mut self, rows: Option<Vec<Version>>, choice: Choice, revision: u64) -> Option<Job> {
        if choice == Choice::Open {
            return Some(
                rows.map(|r| Job::Load(r, choice, revision))
                    .unwrap_or(Job::Fallback),
            );
        }
        let conflict = self.conflict.as_ref()?;
        let named = conflict.current.clone();
        let parent = conflict.parent;
        let Some(mut rows) = rows.or_else(|| named.clone().map(|v| vec![v])) else {
            self.error = Some("document.saveFailed");
            return None;
        };
        let latest = rows[0].clone();
        // Never silently accept a third head between comparison and click.
        if named
            .as_ref()
            .is_none_or(|v| v.id != latest.id || v.content != latest.content)
        {
            return self.conflict(Some(latest), parent);
        }
        if revision != self.revision {
            return None;
        }
        if rows.len() == 1 {
            rows.extend(
                self.versions
                    .iter()
                    .filter(|v| v.number < latest.number)
                    .cloned(),
            );
        }
        if choice == Choice::Theirs {
            return Some(Job::Load(rows, choice, revision));
        }
        self.retry_versions = Some(rows);
        Some(Job::Save(Snapshot {
            parent: latest,
            revision,
            content: self.draft.text.clone(),
        }))
    }
    fn complete(
        &mut self,
        ticket: Ticket,
        job: Job,
        status: u16,
        body: String,
    ) -> Option<(Ticket, Job)> {
        if ticket != self.ticket() {
            return None;
        }
        let target = self.target.as_ref()?;
        self.seq += 1;
        self.saving = false;
        let ok = (200..300).contains(&status);
        let source = || (ok && body.len() <= CAP).then(|| body.clone());
        let next = match job {
            Job::List(choice, revision) => {
                let rows = if ok { lineage(&body, target) } else { None };
                self.listed(rows, choice, revision)
            }
            Job::Fallback => {
                self.phase = Phase::ReadOnly;
                self.fallback = source();
                None
            }
            Job::Load(rows, choice, revision) => {
                if let Some(content) = source() {
                    if self.revision == revision {
                        let before = self.email();
                        self.versions = rows;
                        if self.email() != before {
                            self.email = Default::default();
                            self.preview = self.email();
                        }
                        self.phase = Phase::Ready;
                        self.source = content.clone();
                        self.set_draft(content);
                        self.conflict = None;
                        self.fallback = None;
                    }
                } else if choice == Choice::Open {
                    self.phase = Phase::SourceError
                } else {
                    self.error = Some("document.saveFailed")
                }
                None
            }
            Job::Compare(current) => {
                if let Some(c) = &mut self.conflict
                    && c.current.as_ref() == Some(&current)
                {
                    c.source = source();
                    c.loading = false;
                }
                None
            }
            Job::Restore(_, revision) => {
                if revision != self.revision {
                    return None;
                }
                if let Some(content) = source() {
                    Some(Job::Save(Snapshot {
                        parent: self.head()?.clone(),
                        revision,
                        content,
                    }))
                } else {
                    self.error = Some("document.saveFailed");
                    None
                }
            }
            Job::Save(snapshot) => {
                let retry = self.retry_versions.take();
                match outcome(status, &body, target, &snapshot.parent) {
                    Outcome::Saved(version) => {
                        let before = self.email();
                        if let Some(rows) = retry {
                            self.versions = rows
                        }
                        self.versions.retain(|v| v.id != version.id);
                        self.versions.insert(0, version.clone());
                        if self.email() != before {
                            self.email = Default::default();
                            self.preview = self.email();
                            if self.email() {
                                self.email.load(&self.draft.text)
                            }
                        }
                        self.source = snapshot.content;
                        if self.revision == snapshot.revision {
                            if self.dirty() {
                                self.set_draft(self.source.clone())
                            }
                            self.saved = Some(version.number);
                        }
                        self.conflict = None;
                        None
                    }
                    Outcome::Conflict(current, parent) => self.conflict(current, parent),
                    failure => {
                        if self.revision == snapshot.revision {
                            self.error = Some(if matches!(failure, Outcome::Invalid) {
                                "document.saveRejected"
                            } else {
                                "document.saveFailed"
                            });
                        }
                        None
                    }
                }
            }
        };
        next.map(|job| self.begin(job))
    }
}
fn send(s: &mut AppState, job: Option<(Ticket, Job)>) {
    if let Some((ticket, job)) = job {
        browser::send(s, ticket, job)
    }
}
#[cfg(any(test, target_arch = "wasm32"))]
fn settle(
    s: &mut AppState,
    tx: &mut Tx,
    ticket: Ticket,
    job: Job,
    status: u16,
    body: String,
) -> bool {
    if s.editor.ticket() != ticket {
        return false;
    }
    let previous = s.editor.head().map(|h| h.id.clone());
    let update = matches!(&job,Job::Save(_) if status==201)
        || matches!(&job, Job::Load(_,Choice::Theirs,revision) if *revision==s.editor.revision);
    let next = s.editor.complete(ticket, job, status, body);
    if update
        && next.is_none()
        && s.editor.conflict.is_none()
        && s.editor.error.is_none()
        && let (Some(target), Some(head)) = (&s.editor.target, s.editor.head())
        && previous.as_ref() != Some(&head.id)
        && s.chat.session_id == target.session
    {
        s.chat.document_heads.insert(
            (target.doc.clone(), target.clicked.clone()),
            (head.content.clone(), head.number),
        );
    }
    if next.is_none() && s.editor.open && tx.focused() == Some("document-save-status") {
        if s.editor.conflict.is_some() {
            tx.focus("document-load-current", false)
        } else if s.editor.can_save() {
            tx.focus("document-save", false)
        } else {
            tx.focus("document-version-line", false)
        }
    }
    send(s, next);
    true
}

/// Headless fixture that opens the editor on a chat session without a fetch.
#[cfg(test)]
pub(crate) fn test_open(session: &str) -> State {
    let mut editor = State::default();
    editor.open = true;
    editor.target = Some(model::Target {
        session: session.into(),
        doc: "d".into(),
        clicked: "v1".into(),
        content: "a".repeat(64),
        kind: "text".into(),
        title: "Clicked".into(),
    });
    editor
}
