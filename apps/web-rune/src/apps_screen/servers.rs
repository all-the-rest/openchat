//! MCP server actions and the add/remove dialog state machines
//! (`AppsPage.runAction`, `AddServerDialog`, `RemoveServerDialog`).
//! Actions post to the host and then re-read `/api/apps`; the add dialog
//! previews discovered tools read-only in its created phase. The
//! per-server tool panel (`ServerTools`) is M3-6b.
use super::*;
use google::ServerGoogle;
use rune_kit::ComboboxState;

#[derive(Default)]
pub(super) struct RemoveDialog {
    pub target: Option<Server>,
    pub removing: bool,
    pub problem: Option<Notice>,
    pub opener: Option<String>,
    pub(super) seq: u64,
    /// Page-feedback generation captured at confirm: the removal is a
    /// page mutation like the row actions, so older reads cannot publish
    /// feedback over it (and its own follow-up read carries this gen).
    pub(super) feedback: u64,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(super) enum ToolsState {
    #[default]
    Loading,
    Ready,
    Unavailable,
    Failed,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum TestPhase {
    Idle,
    AwaitingTest,
    AwaitingConnect,
    /// The connect answer is in; the apps refresh is in flight.
    RefreshAfterConnect,
    /// A non-ready probe (or failed connect) refresh is in flight.
    RefreshAfterFailure,
    AwaitingTools,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub(super) struct DraftSnap {
    pub(super) fields: [String; 5],
    pub(super) mode: AuthMode,
    pub(super) ack: bool,
}

#[derive(Default)]
pub(super) struct AddDialog {
    pub open: bool,
    pub name: TextEdit,
    pub description: TextEdit,
    pub url: TextEdit,
    pub header_name: TextEdit,
    pub auth_value: TextEdit,
    pub auth_mode: AuthMode,
    pub auth_combo: ComboboxState,
    pub ack: bool,
    pub errors: validation::AddErrors,
    pub server_error: Option<Notice>,
    pub creating: bool,
    pub(super) submitted: Option<DraftSnap>,
    pub created: Option<Created>,
    pub tools: Vec<ToolPreview>,
    pub tools_state: ToolsState,
    pub status_text: Option<String>,
    pub test_failure: Option<String>,
    pub test_error: Option<Notice>,
    pub test_unsupported: bool,
    pub tools_unsupported: bool,
    pub testing: bool,
    pub(super) phase: TestPhase,
    pub(super) probe_tools: Vec<String>,
    pub(super) refreshed_ok: bool,
    /// Generation of every in-flight dialog request; bumped on open so a
    /// completion from a previous opening drops whole.
    pub(super) seq: u64,
    pub(super) tools_seq: u64,
    pub(super) test_seq: u64,
    pub opener: Option<String>,
}
impl Default for TestPhase {
    fn default() -> Self {
        Self::Idle
    }
}
impl AddDialog {
    pub(super) fn snapshot(&self) -> DraftSnap {
        DraftSnap {
            fields: [
                self.name.text.clone(),
                self.description.text.clone(),
                self.url.text.clone(),
                self.header_name.text.clone(),
                self.auth_value.text.clone(),
            ],
            mode: self.auth_mode,
            ack: self.ack,
        }
    }
    pub(super) fn busy(&self) -> bool {
        self.creating || self.testing
    }
    pub(super) fn tools_offered(&self, state: &State) -> bool {
        state.cap(Capability::ListTools) && !self.tools_unsupported
    }
    pub(super) fn test_offered(&self, state: &State) -> bool {
        state.cap(Capability::Test) && !self.test_unsupported
    }
}

impl State {
    // -- row actions -----------------------------------------------------
    pub(super) fn begin_action(&mut self, server: &Server, action: ServerAction) -> Option<Job> {
        if self.busy.is_some() {
            return None;
        }
        self.pending_row = Some((server.name.clone(), action));
        self.action_seq += 1;
        self.feedback += 1;
        self.busy = Some(BusyServer {
            seq: self.action_seq,
            action,
            label: server.label.clone(),
            feedback: self.feedback,
        });
        self.banner = None;
        self.notice = None;
        self.bump_recheck();
        Some(Job::ServerAction {
            seq: self.action_seq,
            name: server.name.clone(),
            action,
        })
    }

    /// Applies a row-action answer. Success sets the notice and fires the
    /// silent re-read (busy clears and row focus settles when that read
    /// lands, via `LoadAfter::RowSettle`); failure settles immediately.
    pub(super) fn finish_action(
        &mut self,
        seq: u64,
        outcome: Result<Probe, Failure>,
    ) -> ActionDone {
        let Some(busy) = self.busy.as_ref() else {
            return ActionDone::Stale;
        };
        if busy.seq != seq {
            return ActionDone::Stale;
        }
        let (action, label, feedback) = (busy.action, busy.label.clone(), busy.feedback);
        match outcome {
            Ok(probe) => {
                if feedback == self.feedback {
                    self.notice = Some(match action {
                        ServerAction::Connect | ServerAction::Disconnect => {
                            probe_notice(action, "ready", &label)
                        }
                        _ => probe_notice(action, &probe.status, &label),
                    });
                }
                self.after_load = Some(LoadAfter::RowSettle);
                return ActionDone::Reload(self.reload());
            }
            Err(failure) => {
                if action == ServerAction::Test || action == ServerAction::Reconnect {
                    if failure.unsupported() {
                        self.learn(match action {
                            ServerAction::Test => Capability::Test,
                            _ => Capability::Reconnect,
                        });
                    }
                }
                if feedback == self.feedback {
                    let notice = if matches!(action, ServerAction::Test | ServerAction::Reconnect) {
                        probe_action_error(&failure)
                    } else {
                        app_action_error(&failure)
                    };
                    self.banner = Some(notice);
                }
            }
        }
        self.busy = None;
        ActionDone::Failed
    }

    pub(super) fn settle_busy(&mut self) {
        self.busy = None;
    }

    // -- remove dialog ---------------------------------------------------
    pub(super) fn open_remove(&mut self, server: Server, opener: String) {
        self.remove.opener = Some(opener);
        self.remove.problem = None;
        self.remove.target = Some(server);
    }
    pub(super) fn cancel_remove(&mut self) -> Option<String> {
        if self.remove.removing {
            return None;
        }
        self.remove.target = None;
        self.remove.problem = None;
        self.remove.opener.take()
    }
    pub(super) fn begin_remove(&mut self) -> Option<Job> {
        let name = self.remove.target.as_ref()?.name.clone();
        if self.remove.removing {
            return None;
        }
        self.bump_recheck();
        self.feedback += 1;
        self.remove.feedback = self.feedback;
        self.banner = None;
        self.notice = None;
        self.remove.seq += 1;
        self.remove.removing = true;
        self.remove.problem = None;
        Some(Job::DeleteServer {
            seq: self.remove.seq,
            name,
        })
    }
    /// Remove answer. Success/unsupported close the dialog (the caller
    /// settles focus on the heading from the parked dialog focus);
    /// `Removing` keeps it open with the problem inside.
    pub(super) fn finish_remove(&mut self, seq: u64, outcome: Result<(), Failure>) -> RemoveDone {
        let Some(target) = self.remove.target.clone() else {
            return RemoveDone::Stale;
        };
        if seq != self.remove.seq || !self.remove.removing {
            return RemoveDone::Stale;
        }
        self.remove.removing = false;
        let current = self.remove.feedback == self.feedback;
        match outcome {
            Ok(()) => {
                self.remove.target = None;
                self.remove.problem = None;
                self.remove.opener = None;
                if current {
                    self.banner = None;
                    self.notice = Some(Notice::with(
                        "apps.action.removeDone",
                        "server",
                        target.label.clone(),
                    ));
                }
                RemoveDone::Removed
            }
            Err(failure) if failure.unsupported() => {
                self.learn(Capability::Delete);
                self.remove.target = None;
                self.remove.problem = None;
                self.remove.opener = None;
                if current {
                    self.banner = Some(remove_server_error(&failure));
                }
                RemoveDone::Closed
            }
            Err(failure) => {
                self.remove.problem = Some(remove_server_error(&failure));
                RemoveDone::Failed
            }
        }
    }
}

pub(super) enum ActionDone {
    Stale,
    Failed,
    Reload(Option<Job>),
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum RemoveDone {
    Stale,
    Removed,
    Closed,
    Failed,
}
#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) enum CreateDone {
    Stale,
    Created(String),
    Failed,
}
#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) enum CreatedTestNext {
    Stale,
    Done,
    Refresh,
    Connect(String),
}

/// The row action button key for the focus settle, when the row still
/// offers that action and it is enabled (busy has cleared by then).
pub(super) fn action_button_key(
    state: &State,
    server: &Server,
    action: ServerAction,
) -> Option<String> {
    let suppress = servers_suppress_google(state, server);
    let offered = match action {
        ServerAction::Connect | ServerAction::Disconnect => {
            !suppress && action_for(&server.status, server.user_managed()) == Some(action)
        }
        ServerAction::Test => !suppress && probe_offered(server) && state.cap(Capability::Test),
        ServerAction::Reconnect => {
            !suppress && probe_offered(server) && state.cap(Capability::Reconnect)
        }
    };
    offered.then(|| button_key(server, action))
}

pub(super) fn button_key(server: &Server, action: ServerAction) -> String {
    format!("apps-server-{}-{}", action.word(), server.name)
}

pub(super) fn probe_offered(server: &Server) -> bool {
    let failed = matches!(server.status.as_str(), "failed" | "needs_auth");
    failed || (server.status == "disabled" && server.user_managed())
}

/// Google-sidecar action suppression (`ServerList`): unsigned or
/// not-yet-settled Google rows offer no transport actions.
pub(super) fn servers_suppress_google(state: &State, server: &Server) -> bool {
    if !server.sidecar() {
        return false;
    }
    match state.google.server_state {
        ServerGoogle::Pending => true,
        ServerGoogle::Known(GoogleState::Connected) => false,
        ServerGoogle::Known(_) => true,
        ServerGoogle::Unknown => false,
    }
}
