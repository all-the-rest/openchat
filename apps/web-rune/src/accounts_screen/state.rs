use std::cell::Cell;

use rune::Tx;

use super::{RETRY, ROLES, STATUS};
use crate::{app_router::SettingsSection, bridge::FetchRequest, settings_screen::heading_key};

/// One `GET /api/accounts` row (`disabledAt` is the wire field). The list
/// carries no permission flags: they are derived from the viewer by the
/// mirror below, exactly like React's `mayAdminister`/`mayAssignRole`.
#[derive(Clone, Debug, PartialEq)]
pub(crate) struct AccountRow {
    pub(crate) id: String,
    pub(crate) email: String,
    pub(crate) role: String,
    pub(crate) disabled: bool,
}

/// The signed-in viewer from `GET /api/auth/me`. Basic mode has an email
/// but no role; that is a non-admin viewer, not a load failure.
#[derive(Clone, Default, Debug, PartialEq)]
pub(crate) struct Viewer {
    pub(crate) email: Option<String>,
    pub(crate) role: Option<String>,
}

impl Viewer {
    fn is_admin(&self) -> bool {
        matches!(self.role.as_deref(), Some("admin" | "super-admin"))
    }
    fn is_super_admin(&self) -> bool {
        self.role.as_deref() == Some("super-admin")
    }
    pub(crate) fn is_self(&self, row: &AccountRow) -> bool {
        self.email.is_some() && self.email.as_deref() == Some(row.email.as_str())
    }
}

/// React `mayAdminister`: never self; super-admin anyone else; a plain
/// admin only regular users.
pub(crate) fn may_administer(viewer: &Viewer, row: &AccountRow) -> bool {
    if viewer.is_self(row) {
        return false;
    }
    viewer.is_super_admin() || (viewer.role.as_deref() == Some("admin") && row.role == "user")
}

/// React `mayAssignRole`: super-admin only, and never on oneself.
pub(crate) fn may_assign_role(viewer: &Viewer, row: &AccountRow) -> bool {
    viewer.is_super_admin() && !viewer.is_self(row)
}

#[cfg(any(test, target_arch = "wasm32"))]
pub(crate) fn viewer_from(status: u16, body: &str) -> Option<Viewer> {
    use rune::rune_json::{self, Value};
    if !(200..300).contains(&status) {
        return None;
    }
    let value = rune_json::parse_owned(body).ok()?;
    let field = |name: &str| -> Option<Option<String>> {
        match value.get(name) {
            None | Some(Value::Null) => Some(None),
            Some(Value::String(text)) if !text.is_empty() => Some(Some(text.clone())),
            _ => None,
        }
    };
    Some(Viewer {
        email: field("user")?,
        role: field("role")?,
    })
}

/// Parses `GET /api/accounts`. Like the Agents/Data parsers this fails
/// closed on the whole list: a malformed identity, an unknown role, a
/// mistyped `disabledAt` or a duplicate id must never render a partial
/// list with actions the mirror cannot judge.
#[cfg(any(test, target_arch = "wasm32"))]
pub(crate) fn accounts_from(status: u16, body: &str) -> Option<Vec<AccountRow>> {
    use rune::rune_json::{self, Value};
    if !(200..300).contains(&status) {
        return None;
    }
    let value = rune_json::parse_owned(body).ok()?;
    let items = value
        .as_array()
        .or_else(|| value.get("accounts")?.as_array())?;
    let mut ids = std::collections::HashSet::new();
    items
        .iter()
        .map(|item| {
            let id = item.get("id")?.as_str()?;
            let email = item.get("email")?.as_str()?;
            let role = item.get("role")?.as_str()?;
            if id.is_empty() || email.is_empty() || !ROLES.contains(&role) || !ids.insert(id) {
                return None;
            }
            let disabled = match item.get("disabledAt") {
                None | Some(Value::Null) => false,
                Some(Value::String(at)) => !at.is_empty(),
                Some(_) => return None,
            };
            Some(AccountRow {
                id: id.into(),
                email: email.into(),
                role: role.into(),
                disabled,
            })
        })
        .collect()
}

// Match encodeURIComponent's unescaped set; encode UTF-8 bytes, not scalars.
fn encode_segment(id: &str) -> String {
    use std::fmt::Write;
    let mut segment = String::new();
    for byte in id.bytes() {
        if byte.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&byte) {
            segment.push(char::from(byte));
        } else {
            write!(segment, "%{byte:02X}").unwrap();
        }
    }
    segment
}

fn patch_request(id: &str, suffix: &str, body: &str) -> FetchRequest {
    FetchRequest {
        method: "PATCH".into(),
        url: format!("/api/accounts/{}/{}", encode_segment(id), suffix),
        body: Some(body.into()),
    }
}
fn role_patch(id: &str, role: &str) -> FetchRequest {
    let body = rune::rune_json::to_string(&rune::rune_json::Value::Object(vec![(
        "role".into(),
        rune::rune_json::Value::String(role.into()),
    )]))
    .expect("string payload");
    patch_request(id, "role", &body)
}
fn disabled_patch(id: &str, disabled: bool) -> FetchRequest {
    let body = rune::rune_json::to_string(&rune::rune_json::Value::Object(vec![(
        "disabled".into(),
        rune::rune_json::Value::Bool(disabled),
    )]))
    .expect("bool payload");
    patch_request(id, "disabled", &body)
}

#[derive(Default, PartialEq)]
pub(crate) enum List {
    #[default]
    Loading,
    Ready(Vec<AccountRow>),
    Forbidden,
    Error,
}

/// A begun mutation flight. `visit` + `seq` must both still match for its
/// completion to apply, so a flight from a previous visit can neither
/// clear the new visit's busy state nor announce into it.
pub(crate) struct Mutation {
    pub(crate) visit: u64,
    pub(crate) seq: u64,
    pub(crate) id: String,
    pub(crate) request: FetchRequest,
}

/// Invite card phase. The revealed credential itself lives only in the
/// JS bridge host; Rust holds just the phase and a monotonic generation.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(crate) enum InvitePhase {
    #[default]
    Hidden,
    Creating(u32),
    Revealed(u32),
    CreateFailed,
}

/// Accounts state, mirroring `useAccountsSettings`: rows (`List`), a
/// single `busy_id`, a single `failed_id` and a single `confirm_id`.
/// Invite state is the credential-free `InvitePhase` above; the reveal
/// itself is JS-owned (see the module docs).
#[derive(Default)]
pub struct AccountsState {
    pub(crate) visit: u64,
    pub(crate) request: u64,
    pub(crate) started: Cell<Option<u64>>,
    pub(crate) viewer: Viewer,
    /// The last `/api/auth/me` probe failed (as opposed to answering
    /// with a genuine non-admin viewer): errors retry both fetches.
    pub(crate) viewer_unknown: bool,
    pub(crate) list: List,
    pub(crate) retrying: bool,
    pub(crate) busy_id: Option<String>,
    pub(crate) failed_id: Option<String>,
    pub(crate) confirm_id: Option<String>,
    pub(crate) active_mutation: Option<(u64, u64)>,
    pub(crate) mutation_seq: u64,
    pub(crate) invite_phase: InvitePhase,
    /// Monotonic invite generation source; survives `reset` so a stale
    /// completion or dismiss can never match a later create.
    pub(crate) invite_seq: u32,
}

impl AccountsState {
    fn reset(&mut self) {
        // The bridge host outlives routes: dismiss the current invite
        // generation BEFORE clearing, so a revealed link never survives
        // into the next visit. The generation counter itself survives.
        let current = match self.invite_phase {
            InvitePhase::Creating(generation) | InvitePhase::Revealed(generation) => {
                Some(generation)
            }
            _ => None,
        };
        if let Some(generation) = current {
            crate::bridge::dismiss_invite(generation);
        }
        let (visit, request, invite_seq) = (
            self.visit.wrapping_add(1),
            self.request.wrapping_add(1),
            self.invite_seq,
        );
        *self = Self {
            visit,
            request,
            invite_seq,
            ..Default::default()
        };
    }
    pub(crate) fn enter(&mut self) {
        self.reset();
    }
    pub(crate) fn leave(&mut self) {
        self.reset();
    }

    fn row(&self, id: &str) -> Option<&AccountRow> {
        match &self.list {
            List::Ready(rows) => rows.iter().find(|row| row.id == id),
            _ => None,
        }
    }
    pub(crate) fn may_administer_row(&self, row: &AccountRow) -> bool {
        may_administer(&self.viewer, row)
    }
    pub(crate) fn may_assign_role_row(&self, row: &AccountRow) -> bool {
        may_assign_role(&self.viewer, row)
    }
    pub(crate) fn is_admin(&self) -> bool {
        self.viewer.is_admin()
    }

    pub(crate) fn ask_disable(&mut self, id: &str) -> bool {
        // Single confirm (React confirmId): asking again moves it.
        let allowed = self.active_mutation.is_none()
            && self
                .row(id)
                .is_some_and(|row| !row.disabled && self.may_administer_row(row));
        if allowed {
            self.confirm_id = Some(id.into());
        }
        allowed
    }
    pub(crate) fn cancel_disable(&mut self) {
        self.confirm_id = None;
    }

    fn begin(&mut self, id: &str, request: FetchRequest) -> Option<Mutation> {
        if self.active_mutation.is_some() {
            return None;
        }
        self.mutation_seq = self.mutation_seq.wrapping_add(1);
        let seq = self.mutation_seq;
        self.active_mutation = Some((self.visit, seq));
        self.busy_id = Some(id.into());
        self.failed_id = None;
        Some(Mutation {
            visit: self.visit,
            seq,
            id: id.into(),
            request,
        })
    }
    pub(crate) fn begin_role(&mut self, id: &str, role: &str) -> Option<Mutation> {
        if !ROLES.contains(&role) {
            return None;
        }
        let row = self.row(id)?;
        // React's select guard: choosing the current role is a no-op.
        if row.role == role || !self.may_assign_role_row(row) {
            return None;
        }
        self.begin(id, role_patch(id, role))
    }
    pub(crate) fn begin_set_disabled(&mut self, id: &str, disabled: bool) -> Option<Mutation> {
        let row = self.row(id)?;
        if row.disabled == disabled || !self.may_administer_row(row) {
            return None;
        }
        // Disabling requires the open confirmation; enabling does not.
        if disabled && self.confirm_id.as_deref() != Some(id) {
            return None;
        }
        self.begin(id, disabled_patch(id, disabled))
    }

    /// Begins an invite create flight for admins only, mirroring React's
    /// `isAdmin` gate on the card. Returns the `(visit, generation)`
    /// guard the completion must still match; a second begin while one
    /// is creating is refused (the button is disabled in that phase).
    pub(crate) fn begin_create(&mut self) -> Option<(u64, u32)> {
        if !self.viewer.is_admin() || matches!(self.invite_phase, InvitePhase::Creating(_)) {
            return None;
        }
        self.invite_seq = self.invite_seq.wrapping_add(1);
        let generation = self.invite_seq;
        self.invite_phase = InvitePhase::Creating(generation);
        Some((self.visit, generation))
    }

    /// Applies a create completion: stale visit/generation is ignored.
    /// `Created` reveals without stealing focus (the host overlay owns
    /// its focus); `Failed` focuses the canvas invite-error alert.
    pub(crate) fn finish_create(
        &mut self,
        visit: u64,
        generation: u32,
        outcome: crate::bridge::InviteCreateOutcome,
        tx: &mut Tx,
    ) -> bool {
        if visit != self.visit || self.invite_phase != InvitePhase::Creating(generation) {
            return false;
        }
        match outcome {
            crate::bridge::InviteCreateOutcome::Created => {
                self.invite_phase = InvitePhase::Revealed(generation);
            }
            crate::bridge::InviteCreateOutcome::Failed => {
                self.invite_phase = InvitePhase::CreateFailed;
                tx.focus(super::INVITE_ERROR, false);
            }
        }
        true
    }

    /// Hides a revealed invite via the bridge host, clearing the phase.
    pub(crate) fn hide_invite(&mut self) -> bool {
        let InvitePhase::Revealed(generation) = self.invite_phase else {
            return false;
        };
        crate::bridge::dismiss_invite(generation);
        self.invite_phase = InvitePhase::Hidden;
        true
    }

    #[cfg(any(test, target_arch = "wasm32"))]
    pub(crate) fn start_load(&self) -> Option<u64> {
        let request = self.request;
        // Short-circuit first: arming the flag when not loading would
        // poison the next genuine load (the agents precedent).
        (matches!(self.list, List::Loading) && self.started.replace(Some(request)) != Some(request))
            .then_some(request)
    }

    /// Compare-then-clear the armed flight token: a stale completion
    /// must never consume a newer flight's arming (data precedent).
    #[cfg(any(test, target_arch = "wasm32"))]
    fn take_started(&self, request: u64) -> bool {
        if self.started.get() == Some(request) {
            self.started.set(None);
            true
        } else {
            false
        }
    }

    /// Applies a fetched accounts result for the current viewer. A
    /// genuine non-admin viewer always lands on Forbidden, whatever the
    /// list fetch returned; an admin with no parseable list lands on Error.
    fn apply_list(&mut self, accounts: Option<Vec<AccountRow>>) {
        self.list = if !self.viewer.is_admin() {
            List::Forbidden
        } else {
            match accounts {
                Some(rows) => List::Ready(rows),
                None => List::Error,
            }
        };
    }
    fn settle_after_load(&mut self, tx: &mut Tx) {
        if std::mem::take(&mut self.retrying) {
            let target = if matches!(self.list, List::Error) {
                RETRY
            } else {
                heading_key(SettingsSection::Accounts)
            };
            settle(tx, target);
        }
    }

    #[cfg(any(test, target_arch = "wasm32"))]
    pub(crate) fn finish_load(
        &mut self,
        request: u64,
        viewer: Option<Viewer>,
        accounts: Option<Vec<AccountRow>>,
        tx: &mut Tx,
    ) -> bool {
        if !self.take_started(request) {
            return false;
        }
        match viewer {
            // A genuine answer, admin or not: Forbidden vs Ready/Error
            // is apply_list's call. A failed probe (None) is distinct:
            // keep the load error so Retry re-probes viewer and list.
            Some(viewer) => {
                self.viewer = viewer;
                self.viewer_unknown = false;
                self.apply_list(accounts);
            }
            None => {
                self.viewer_unknown = true;
                self.list = List::Error;
            }
        }
        self.settle_after_load(tx);
        true
    }

    /// Accounts-only reload (the Retry button), keeping the viewer that
    /// the initial independent `/api/auth/me` fetch established. Only
    /// used when that viewer is known; unknown-viewer errors retry via
    /// the full spawn_load instead (see `retry`).
    #[cfg(any(test, target_arch = "wasm32"))]
    pub(crate) fn finish_reload(
        &mut self,
        request: u64,
        accounts: Option<Vec<AccountRow>>,
        tx: &mut Tx,
    ) -> bool {
        if !self.take_started(request) {
            return false;
        }
        if self.viewer_unknown {
            self.list = List::Error;
        } else {
            self.apply_list(accounts);
        }
        self.settle_after_load(tx);
        true
    }

    /// React `run` completion: on success the confirmation closes and
    /// the just-reloaded list replaces the rows; on failure the failed
    /// id is kept (and an open disable confirmation stays open), exactly
    /// like React, where only the success path clears `confirmId`.
    pub(crate) fn finish_mutation(
        &mut self,
        visit: u64,
        seq: u64,
        id: &str,
        ok: bool,
        reload: Option<Vec<AccountRow>>,
        tx: &mut Tx,
    ) -> bool {
        if self.active_mutation != Some((visit, seq)) {
            return false;
        }
        self.active_mutation = None;
        self.busy_id = None;
        if !ok {
            self.failed_id = Some(id.into());
            // Focus was parked on STATUS at begin; the failure announces
            // there. Do not steal focus the user has since moved.
            return true;
        }
        self.failed_id = None;
        self.confirm_id = None;
        self.apply_list(reload);
        self.settle_after_load(tx);
        // A mutation parks at STATUS on begin; settle displaced focus to
        // the heading (or Retry when the reload itself failed).
        let target = if matches!(self.list, List::Error) {
            RETRY
        } else {
            heading_key(SettingsSection::Accounts)
        };
        settle(tx, target);
        true
    }
}

fn settle(tx: &mut Tx, key: &str) {
    if matches!(tx.focused(), None | Some(STATUS)) {
        tx.focus(key, false);
    }
}
