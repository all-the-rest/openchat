//! Native Apps screen (`Route::Apps`, M3-6a): the page shell with its
//! loading/error/unavailable states, the Google connect card, and the MCP
//! server list with add/remove dialogs. Per-server tool panels, skills and
//! the email card are M3-6b (see the size-guard split in the M3-6 report).
//!
//! Every completion is generation-guarded: a visit epoch drops anything
//! from a previous visit, per-kind sequence tickets drop superseded
//! reads/actions whole, and a feedback generation keeps a stale mutation
//! from clearing or overwriting newer page feedback. Actions post to the
//! host and then re-read `/api/apps`; rows are never mutated optimistically.
#![cfg_attr(not(any(test, target_arch = "wasm32")), allow(dead_code))]
use crate::{
    app::AppState,
    app_router::Route,
    bridge::FetchRequest,
    i18n::{self, Arg},
    theme::Tokens,
};
#[allow(unused_imports)]
use rune::El;
use rune::{TextEdit, Tx, rune_json};
use std::collections::{HashMap, HashSet};
mod add_server;
mod browser;
mod dialogs;
mod email;
mod email_account_view;
mod email_model;
mod email_policy_view;
mod email_view;
mod errors;
mod google;
mod google_view;
mod model;
mod servers;
mod tool_actions;
mod tool_review_view;
mod tool_run;
mod tool_run_view;
mod tools;
mod tools_view;
mod validation;
mod view;
pub(crate) use dialogs::dialogs;
pub(crate) use view::{nav, status, view};
#[cfg(test)]
mod tests;
use email_model::*;
use errors::*;
use google::Card;
use model::*;
use servers::{AddDialog, RemoveDialog};
use validation::AuthMode;

fn t(key: &str) -> &'static str {
    i18n::text(i18n::key(key))
}
fn fmt(key: &str, args: &[(&str, Arg)]) -> String {
    i18n::format(i18n::key(key), args)
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum ServerAction {
    Connect,
    Disconnect,
    Test,
    Reconnect,
}
impl ServerAction {
    fn word(self) -> &'static str {
        match self {
            Self::Connect => "connect",
            Self::Disconnect => "disconnect",
            Self::Test => "test",
            Self::Reconnect => "reconnect",
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub(super) enum Capability {
    Create,
    Test,
    Reconnect,
    Delete,
    ListTools,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(super) enum LoadStatus {
    #[default]
    Loading,
    Ready,
    Error,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum LoadAfter {
    /// Clear the row-action busy flag and restore row focus at settle.
    RowSettle,
    /// Continue the add dialog's created-phase test after its refresh.
    CreatedRefresh,
}

#[derive(Clone, Debug)]
struct BusyServer {
    seq: u64,
    action: ServerAction,
    label: String,
    feedback: u64,
}

#[derive(Default)]
pub(crate) struct State {
    visit: u64,
    load_seq: u64,
    load_silent: bool,
    load_feedback: u64,
    status: LoadStatus,
    data: Option<AppsData>,
    feedback: u64,
    banner: Option<Notice>,
    notice: Option<Notice>,
    busy: Option<BusyServer>,
    action_seq: u64,
    pending_row: Option<(String, ServerAction)>,
    after_load: Option<LoadAfter>,
    retry_pending: bool,
    learned: HashSet<Capability>,
    google: Card,
    panels: HashMap<String, tools::Panel>,
    email: email::EmailCard,
    /// The initial email load fires once per visit, only after the apps
    /// read first reports available (React mounts `EmailCard` inside the
    /// available branch, never before).
    email_started: bool,
    add: AddDialog,
    remove: RemoveDialog,
    callback_handled: bool,
    strip: Option<String>,
}

pub(super) const HEADING: &str = "apps-heading";
pub(super) const NOTICE_KEY: &str = "apps-notice";
pub(super) const RETRY: &str = "apps-retry";

enum Job {
    Load(u64),
    GoogleStatus {
        seq: u64,
        recheck: bool,
        op: u64,
        reset: u64,
    },
    GoogleLogin(u64),
    GoogleDisconnect(u64),
    ServerAction {
        seq: u64,
        name: String,
        action: ServerAction,
    },
    DeleteServer {
        seq: u64,
        name: String,
    },
    CreateServer {
        seq: u64,
        body: String,
    },
    CreatedTest {
        seq: u64,
        name: String,
    },
    CreatedConnect {
        seq: u64,
        name: String,
    },
    CreatedTools {
        seq: u64,
        dialog_gen: u64,
        name: String,
        fallback: Vec<String>,
    },
    PanelRead {
        seq: u64,
        epoch: u64,
        server: String,
        kind: tools::PanelReadKind,
    },
    PanelPatch {
        seq: u64,
        epoch: u64,
        server: String,
        tool: String,
        body: String,
    },
    PanelRefresh {
        seq: u64,
        epoch: u64,
        server: String,
    },
    PanelApprove {
        seq: u64,
        epoch: u64,
        server: String,
        body: String,
    },
    PanelRun {
        seq: u64,
        epoch: u64,
        server: String,
        tool: String,
        body: String,
    },
    EmailLoad(u64),
    EmailSave {
        seq: u64,
        edit_id: Option<String>,
        body: String,
    },
    EmailDelete {
        seq: u64,
        id: String,
    },
    EmailTest {
        seq: u64,
        id: String,
    },
    EmailPolicy {
        seq: u64,
        body: String,
    },
}
impl Job {
    fn request(&self) -> FetchRequest {
        let (method, url, body): (&str, String, Option<String>) = match self {
            Self::Load(_) => ("GET", "/api/apps".into(), None),
            Self::GoogleStatus { .. } => ("GET", "/api/auth/google/status".into(), None),
            Self::GoogleLogin(_) => (
                "POST",
                "/api/auth/google/login-url".into(),
                Some("{}".into()),
            ),
            Self::GoogleDisconnect(_) => (
                "POST",
                "/api/auth/google/disconnect".into(),
                Some("{}".into()),
            ),
            Self::ServerAction { name, action, .. } => (
                "POST",
                format!("{}/{}", app_path(name), action.word()),
                Some("{}".into()),
            ),
            Self::DeleteServer { name, .. } => ("DELETE", app_path(name), Some("{}".into())),
            Self::CreateServer { body, .. } => ("POST", "/api/apps".into(), Some(body.clone())),
            Self::CreatedTest { name, .. } => (
                "POST",
                format!("{app}/test", app = app_path(name)),
                Some("{}".into()),
            ),
            Self::CreatedConnect { name, .. } => (
                "POST",
                format!("{app}/connect", app = app_path(name)),
                Some("{}".into()),
            ),
            Self::CreatedTools { name, .. } => {
                ("GET", format!("{app}/tools", app = app_path(name)), None)
            }
            Self::PanelRead { server, .. } => {
                ("GET", format!("{app}/tools", app = app_path(server)), None)
            }
            Self::PanelPatch {
                server, tool, body, ..
            } => (
                "PATCH",
                format!(
                    "{app}/tools/{tool}",
                    app = app_path(server),
                    tool = encode(tool)
                ),
                Some(body.clone()),
            ),
            Self::PanelRefresh { server, .. } => (
                "POST",
                format!("{app}/tools/refresh", app = app_path(server)),
                Some("{}".into()),
            ),
            Self::PanelApprove { server, body, .. } => (
                "POST",
                format!("{app}/tools/approve", app = app_path(server)),
                Some(body.clone()),
            ),
            Self::PanelRun {
                server, tool, body, ..
            } => (
                "POST",
                format!(
                    "{app}/tools/{tool}/run",
                    app = app_path(server),
                    tool = encode(tool)
                ),
                Some(body.clone()),
            ),
            Self::EmailLoad(_) => ("GET", "/api/email".into(), None),
            Self::EmailSave { edit_id, body, .. } => match edit_id {
                Some(id) => ("PATCH", email_account_path(id), Some(body.clone())),
                None => ("POST", "/api/email/accounts".into(), Some(body.clone())),
            },
            Self::EmailDelete { id, .. } => ("DELETE", email_account_path(id), None),
            Self::EmailTest { id, .. } => (
                "POST",
                format!("{}/test", email_account_path(id)),
                Some("{}".into()),
            ),
            Self::EmailPolicy { body, .. } => {
                ("PUT", "/api/email/policy".into(), Some(body.clone()))
            }
        };
        FetchRequest {
            method: method.into(),
            url,
            body,
        }
    }
}

pub(crate) fn destination(s: &mut AppState) {
    s.apps = State {
        visit: s.apps.visit + 1,
        ..Default::default()
    };
    if s.route == Route::Apps {
        mount(s);
    }
}

/// Identity boundary: same reset as a route change, preserving nothing
/// but the epoch bump (history::identity_boundary precedent).
pub(crate) fn reset(s: &mut AppState) {
    destination(s);
}

fn mount(s: &mut AppState) {
    if s.route == Route::Apps {
        if let Some(job) = s.apps.begin_load(false) {
            browser::send(s, job);
        }
        if let Some(job) = s.apps.google.begin_status(false) {
            browser::send(s, job);
        }
        // The email load waits for the first available apps read
        // (browser::complete kicks it); firing it here would race the
        // availability gate React mounts the card under.
    }
}

impl State {
    fn cap(&self, capability: Capability) -> bool {
        !self.learned.contains(&capability)
    }
    fn learn(&mut self, capability: Capability) {
        self.learned.insert(capability);
    }
    fn begin_load(&mut self, silent: bool) -> Option<Job> {
        self.begin_load_gen(silent, self.feedback)
    }
    fn begin_load_gen(&mut self, silent: bool, feedback: u64) -> Option<Job> {
        self.load_seq += 1;
        self.load_silent = silent;
        self.load_feedback = feedback;
        if !silent {
            self.status = LoadStatus::Loading;
        }
        Some(Job::Load(self.load_seq))
    }
    /// Silent re-read after a successful action (React `load(true)`).
    fn reload(&mut self) -> Option<Job> {
        self.begin_load(true)
    }
    /// Silent re-read carrying a captured feedback generation (the
    /// removal follow-up): its failure may publish page feedback only
    /// while that generation is still current, so a newer callback
    /// notice landing after the removal is never cleared by it.
    fn reload_with(&mut self, feedback: u64) -> Option<Job> {
        self.begin_load_gen(true, feedback)
    }
    fn bump_recheck(&mut self) {
        self.google.apply_reset();
    }
    fn retry(&mut self) -> Option<Job> {
        self.banner = None;
        self.retry_pending = true;
        self.begin_load(false)
    }
    /// Settle the retry-focus restore: only from displaced focus.
    fn settle_retry(&self, tx: &mut Tx) {
        let displaced = tx.focused().is_none();
        if !displaced {
            return;
        }
        if self.status == LoadStatus::Error {
            tx.focus(RETRY, false);
        } else {
            tx.focus(HEADING, false);
        }
    }
    /// Row-focus restore at action settle (`useRowFocusRestore`): only
    /// when focus is displaced (nowhere, the heading, or inside the apps
    /// region) and no modal dialog is open; consumed exactly once either
    /// way. Never steals intervening navigation focus.
    fn settle_row(&mut self, tx: &mut Tx) {
        let Some((name, action)) = self.pending_row.take() else {
            return;
        };
        if self.add.open || self.remove.target.is_some() {
            return;
        }
        let displaced = match tx.focused() {
            None => true,
            Some(key) => key == HEADING || key.starts_with("apps-server"),
        };
        if !displaced {
            return;
        }
        let target = self
            .data
            .as_ref()
            .and_then(|data| data.servers.iter().find(|server| server.name == name))
            .map(|server| {
                servers::action_button_key(self, server, action)
                    .unwrap_or_else(|| format!("apps-server-status-{name}"))
            })
            .unwrap_or_else(|| HEADING.to_owned());
        tx.focus(target, false);
    }
    /// Applies a `/api/apps` read. A silent failure clears the success
    /// notice and shows the host banner (React `load(true)` catch),
    /// guarded by the feedback generation that fired the read.
    fn finish_load(
        &mut self,
        seq: u64,
        silent: bool,
        feedback: u64,
        outcome: Option<AppsData>,
        tx: &mut Tx,
    ) -> Option<(Option<LoadAfter>, bool)> {
        if seq != self.load_seq {
            return None;
        }
        let after = self.after_load.take();
        let ok = outcome.is_some();
        match outcome {
            Some(data) => {
                self.data = Some(data);
                self.status = LoadStatus::Ready;
            }
            None => {
                if silent {
                    if feedback == self.feedback {
                        self.notice = None;
                        self.banner = Some(Notice::new("apps.error.host"));
                    }
                } else {
                    self.status = LoadStatus::Error;
                }
            }
        }
        if std::mem::take(&mut self.retry_pending) && !silent {
            self.settle_retry(tx);
        }
        Some((after, ok))
    }
    /// Parses the `?google=…` callback arrival once per visit and records
    /// the param-stripped URL for the caller to replace with.
    pub(crate) fn on_url(&mut self, url: &str, on_route: bool) {
        if !on_route || self.callback_handled {
            return;
        }
        let Some(params) = query_pairs(url) else {
            return;
        };
        let Some(google) = params
            .iter()
            .find(|(key, _)| key == "google")
            .map(|(_, value)| value.clone())
        else {
            return;
        };
        self.callback_handled = true;
        self.feedback += 1;
        if google == "connected" {
            self.notice = Some(Notice::new("apps.google.noticeConnected"));
        } else if google == "error" {
            let code = params
                .iter()
                .find(|(key, _)| key == "code")
                .map(|(_, value)| value.as_str());
            self.banner = Some(Notice::new(callback_key(code)));
        }
        self.strip = Some(url_without(url, &["google", "code"]));
    }
    pub(crate) fn take_strip(&mut self) -> Option<String> {
        self.strip.take()
    }
    /// Preserves a callback outcome parsed before the mount-time
    /// `destination()` reset (direct landing on the OAuth return URL),
    /// so the reset cannot wipe the notice/banner/strip of this visit.
    pub(crate) fn take_callback(&mut self) -> Option<(Option<Notice>, Option<Notice>, String)> {
        self.callback_handled.then(|| {
            (
                self.notice.take(),
                self.banner.take(),
                self.strip.take().unwrap_or_default(),
            )
        })
    }
    pub(crate) fn restore_callback(
        &mut self,
        notice: Option<Notice>,
        banner: Option<Notice>,
        strip: String,
    ) {
        self.callback_handled = true;
        self.feedback += 1;
        self.notice = notice;
        self.banner = banner;
        self.strip = Some(strip);
    }
}

/// Settle-displaced focus helper: focus `target` only when the current
/// focus is nowhere or parked on one of `parked` prefixes.
pub(super) fn settle(tx: &mut Tx, parked: &[&str], target: &str) {
    let displaced = match tx.focused() {
        None => true,
        Some(key) => parked.iter().any(|prefix| key.starts_with(prefix)),
    };
    if displaced {
        tx.focus(target.to_owned(), false);
    }
}
