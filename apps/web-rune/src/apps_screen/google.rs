//! The Google connect card state machine (`GoogleConnectCard.tsx`):
//! disconnected → connecting → connected / needs_auth, plus
//! not_configured with the admin setup guide. Unsupported and forbidden
//! hide the card entirely; a transient failure keeps the last settled
//! state on an honest error with Retry. Status reads carry sequence and
//! recheck-operation tickets so a stale answer drops whole.
use super::*;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(super) enum GooglePhase {
    #[default]
    Loading,
    Retrying,
    Ready,
    Error,
    Gone,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum GoogleBusy {
    Connect,
    Disconnect,
    Recheck,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum Recheck {
    State(GoogleState),
    Error,
    Unavailable,
}
impl Recheck {
    pub(super) fn key(self) -> &'static str {
        match self {
            Self::State(GoogleState::Connected) => "apps.google.recheckConnected",
            Self::State(GoogleState::Disconnected) => "apps.google.recheckDisconnected",
            Self::State(GoogleState::NeedsAuth) => "apps.google.recheckNeedsAuth",
            Self::State(GoogleState::NotConfigured) => "apps.google.recheckNotConfigured",
            Self::Error => "apps.google.recheckFailed",
            Self::Unavailable => "apps.google.recheckUnavailable",
        }
    }
}

/// What the server rows believe about Google sign-in (`AppsPage`
/// `googleState`): pending until the card settles, unknown when the card
/// is gone, else the settled state.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(super) enum ServerGoogle {
    #[default]
    Pending,
    Unknown,
    Known(GoogleState),
}

pub(super) const GOOGLE_HEADING: &str = "apps-google-heading";
pub(super) const GOOGLE_RETRY: &str = "apps-google-retry";
pub(super) const RECHECK: &str = "apps-google-recheck";

#[derive(Default)]
pub(super) struct Card {
    pub settled: bool,
    pub phase: GooglePhase,
    pub status: Option<GoogleStatus>,
    pub busy: Option<GoogleBusy>,
    pub outcome: Option<Recheck>,
    pub problem: Option<Notice>,
    pub confirm_open: bool,
    pub just_disconnected: bool,
    pub server_state: ServerGoogle,
    status_seq: u64,
    action_seq: u64,
    recheck_op: u64,
    pub reset_version: u64,
    retry_pending: bool,
    /// The state captured when Recheck was pressed from its own focused
    /// button; `Some` arms the settle restore. Cleared on any reset.
    recheck_prev: Option<GoogleState>,
    gone_fallback: bool,
    pub disconnect_opener: Option<String>,
    pub disconnect_seq: u64,
}

impl Card {
    /// The recheck-reset effect: a page-level mutation start clears the
    /// settled recheck announcement and cancels a running recheck.
    pub(super) fn apply_reset(&mut self) {
        self.reset_version += 1;
        self.outcome = None;
        self.recheck_op += 1;
        if self.phase == GooglePhase::Retrying {
            self.phase = GooglePhase::Error;
        }
        if self.busy == Some(GoogleBusy::Recheck) {
            self.busy = None;
        }
        self.recheck_prev = None;
        self.retry_pending = false;
    }

    pub(super) fn begin_status(&mut self, recheck: bool) -> Option<Job> {
        self.status_seq += 1;
        Some(Job::GoogleStatus {
            seq: self.status_seq,
            recheck,
            op: self.recheck_op,
            reset: self.reset_version,
        })
    }

    /// Recheck press (`startRecheck`): the restore state is captured only
    /// when the press came from the focused Recheck button itself.
    pub(super) fn begin_recheck(&mut self, pressed_focused: bool) -> Option<Job> {
        if self.busy == Some(GoogleBusy::Recheck) {
            return None;
        }
        self.recheck_op += 1;
        if pressed_focused {
            self.recheck_prev = self.status.as_ref().map(|status| status.state);
        } else {
            self.recheck_prev = None;
        }
        self.busy = Some(GoogleBusy::Recheck);
        self.begin_status(true)
    }

    /// The card Retry: mark the retry restore, show the retrying state,
    /// and recheck without a captured restore state.
    pub(super) fn begin_retry(&mut self) -> Option<Job> {
        if self.phase != GooglePhase::Error {
            return None;
        }
        self.retry_pending = true;
        self.outcome = None;
        self.phase = GooglePhase::Retrying;
        self.begin_recheck(false)
    }

    /// Applies a status read. Returns true when the read was current.
    /// Focus settles are the caller's (`browser::complete`), driven by
    /// [`Card::take_settle`] after this applies.
    pub(super) fn finish_status(
        &mut self,
        seq: u64,
        recheck: bool,
        op: u64,
        reset: u64,
        outcome: Result<GoogleStatus, Failure>,
    ) -> bool {
        if seq != self.status_seq
            || (recheck && (op != self.recheck_op || reset != self.reset_version))
        {
            return false;
        }
        let previous = self.status.as_ref().map(|status| status.state);
        match outcome {
            Ok(next) => {
                if recheck {
                    self.outcome = Some(Recheck::State(next.state));
                }
                self.gone_fallback = false;
                self.settled = true;
                self.server_state = ServerGoogle::Known(next.state);
                self.status = Some(next);
                self.phase = GooglePhase::Ready;
            }
            Err(failure) => {
                let unavailable = failure.unsupported() || failure.forbidden();
                if recheck {
                    self.outcome = Some(if unavailable {
                        Recheck::Unavailable
                    } else {
                        Recheck::Error
                    });
                }
                self.settled = true;
                if unavailable {
                    self.phase = GooglePhase::Gone;
                    self.server_state = ServerGoogle::Unknown;
                } else {
                    // Keep the last settled state on transient failure;
                    // `null` would un-mark the Google rows.
                    self.phase = GooglePhase::Error;
                }
            }
        }
        if recheck && self.busy == Some(GoogleBusy::Recheck) && op == self.recheck_op {
            self.busy = None;
        }
        let _ = previous;
        true
    }

    /// Consumes any pending focus settle after a status read, mirroring
    /// React's retry-restore and recheck-restore effects: retry error →
    /// Retry, retry ready → card heading, recheck state change → card
    /// heading, gone → page heading. The caller applies displacement
    /// checks; this only picks the target.
    pub(super) fn take_settle(&mut self) -> Option<String> {
        if std::mem::take(&mut self.retry_pending) {
            return Some(match self.phase {
                GooglePhase::Error => GOOGLE_RETRY.into(),
                GooglePhase::Gone => HEADING.into(),
                _ => GOOGLE_HEADING.into(),
            });
        }
        if let Some(previous) = self.recheck_prev.take() {
            return Some(match self.phase {
                GooglePhase::Error => GOOGLE_RETRY.into(),
                GooglePhase::Gone => HEADING.into(),
                GooglePhase::Ready if self.current_state() != Some(previous) => {
                    GOOGLE_HEADING.into()
                }
                _ => return None,
            });
        }
        if self.phase == GooglePhase::Gone && self.gone_fallback {
            self.gone_fallback = false;
            return Some(HEADING.into());
        }
        None
    }

    fn current_state(&self) -> Option<GoogleState> {
        self.status.as_ref().map(|status| status.state)
    }

    pub(super) fn begin_connect(&mut self) -> Option<Job> {
        if self.busy.is_some() || self.phase != GooglePhase::Ready {
            return None;
        }
        self.outcome = None;
        self.gone_fallback = true;
        self.busy = Some(GoogleBusy::Connect);
        self.problem = None;
        self.just_disconnected = false;
        self.action_seq += 1;
        Some(Job::GoogleLogin(self.action_seq))
    }

    /// Login-URL failure. Success keeps `busy` set (the page unloads).
    pub(super) fn finish_login(&mut self, seq: u64, failure: Failure) -> bool {
        if seq != self.action_seq || self.busy != Some(GoogleBusy::Connect) {
            return false;
        }
        self.busy = None;
        if failure.unsupported() || failure.forbidden() {
            self.phase = GooglePhase::Gone;
            self.server_state = ServerGoogle::Unknown;
        } else {
            self.gone_fallback = false;
            self.problem = Some(google_action_error(&failure));
        }
        true
    }

    pub(super) fn open_disconnect(&mut self, opener: String) {
        if self.busy.is_some() {
            return;
        }
        self.disconnect_opener = Some(opener);
        self.problem = None;
        self.confirm_open = true;
    }

    pub(super) fn cancel_disconnect(&mut self) -> Option<String> {
        if self.busy == Some(GoogleBusy::Disconnect) {
            return None;
        }
        self.confirm_open = false;
        self.problem = None;
        self.disconnect_opener.take()
    }

    pub(super) fn begin_disconnect(&mut self) -> Option<Job> {
        if self.busy.is_some() || !self.confirm_open {
            return None;
        }
        self.outcome = None;
        self.gone_fallback = true;
        self.busy = Some(GoogleBusy::Disconnect);
        self.problem = None;
        self.disconnect_seq += 1;
        Some(Job::GoogleDisconnect(self.disconnect_seq))
    }

    /// Disconnect answer. Success leaves the follow-up status read and
    /// apps refresh to the caller; `gone_fallback` stays armed until
    /// that read settles (React clears it only on a successful status).
    pub(super) fn finish_disconnect(
        &mut self,
        seq: u64,
        outcome: Result<(), Failure>,
    ) -> Option<DisconnectDone> {
        if seq != self.disconnect_seq || self.busy != Some(GoogleBusy::Disconnect) {
            return None;
        }
        self.busy = None;
        match outcome {
            Ok(()) => {
                self.confirm_open = false;
                self.disconnect_opener = None;
                self.just_disconnected = true;
                Some(DisconnectDone::Disconnected)
            }
            Err(failure) if failure.unsupported() || failure.forbidden() => {
                self.confirm_open = false;
                self.phase = GooglePhase::Gone;
                self.server_state = ServerGoogle::Unknown;
                Some(DisconnectDone::Gone)
            }
            Err(failure) => {
                self.gone_fallback = false;
                self.problem = Some(google_action_error(&failure));
                Some(DisconnectDone::Failed)
            }
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum DisconnectDone {
    Disconnected,
    Gone,
    Failed,
}
