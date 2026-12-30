//! Session mutations: non-optimistic writes with generation-guarded apply.
//!
//! React parity (`apps/web/src/chat/sessions.tsx`, `useSessionRowActions.ts`,
//! `SessionRowMenu.tsx`): create POST `/api/sessions` `{model?,agent?}`, rename/pin/archive
//! PATCH `/api/sessions/:id` with one field at a time, delete DELETE
//! `/api/sessions/:id` `{}`. The BFF answers the refreshed `SessionInfo` for
//! create/patch; delete returns `{ ok: true }`. The store updates only after a
//! successful response. Unlike React, dismiss the menu on submit and report
//! failures in the shared panel, retaining the unchanged row.

use super::*;
use crate::bridge::{FetchRequest, FetchResponse};
use crate::i18n;

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum MutationAction {
    Create,
    Rename { id: String, title: String },
    SetPinned { id: String, pinned: bool },
    SetArchived { id: String, archived: bool },
    Delete { id: String },
}

#[derive(Clone, Debug, PartialEq)]
pub(crate) enum MutationResult {
    Created(Session),
    Updated(Session),
    Deleted(String),
}

fn session_url(id: &str) -> String {
    format!("/api/sessions/{}", crate::chat_screen::encode(id))
}

fn json(method: &str, url: String, body: &str) -> FetchRequest {
    FetchRequest {
        method: method.into(),
        url,
        body: Some(body.into()),
    }
}

/// React's completion provider keeps this tab's explicit selections even
/// when storage rejects a write. `Some(None)` explicitly clears a default.
/// Lives in History so an identity boundary drops both overrides.
#[derive(Default, Debug)]
pub(crate) struct Defaults {
    pub(crate) model: Option<Option<String>>,
    pub(crate) agent: Option<Option<String>>,
}

impl Defaults {
    fn body(&self, raw: Option<&str>) -> String {
        let stored = crate::models_screen::completion_from(raw);
        let mut fields = Vec::new();
        for (name, value) in [
            ("model", self.model.as_ref().unwrap_or(&stored.model)),
            ("agent", self.agent.as_ref().unwrap_or(&stored.agent)),
        ] {
            if let Some(value) = value.as_deref().filter(|v| !v.is_empty()) {
                fields.push(format!("\"{name}\":{}", quote(value)));
            }
        }
        format!("{{{}}}", fields.join(","))
    }
}

impl MutationAction {
    fn request(&self, defaults: &Defaults, raw: Option<&str>) -> FetchRequest {
        match self {
            Self::Create => json("POST", "/api/sessions".into(), &defaults.body(raw)),
            Self::Rename { id, title } => json(
                "PATCH",
                session_url(id),
                &format!("{{\"title\":{}}}", quote(title)),
            ),
            Self::SetPinned { id, pinned } => json(
                "PATCH",
                session_url(id),
                &format!("{{\"pinned\":{pinned}}}"),
            ),
            Self::SetArchived { id, archived } => json(
                "PATCH",
                session_url(id),
                &format!("{{\"archived\":{archived}}}"),
            ),
            Self::Delete { id } => json("DELETE", session_url(id), "{}"),
        }
    }

    pub(crate) fn error_key(&self) -> MutationError {
        match self {
            Self::Create => MutationError::Create,
            Self::Rename { .. } => MutationError::Rename,
            Self::SetPinned { pinned, .. } => {
                if *pinned {
                    MutationError::Pin
                } else {
                    MutationError::Unpin
                }
            }
            Self::SetArchived { archived, .. } => {
                if *archived {
                    MutationError::Archive
                } else {
                    MutationError::Unarchive
                }
            }
            Self::Delete { .. } => MutationError::Delete,
        }
    }

    #[cfg(any(test, target_arch = "wasm32"))]
    pub(crate) fn to_result(
        &self,
        response: Result<FetchResponse, String>,
    ) -> Result<MutationResult, MutationError> {
        let err = self.error_key();
        let response = response.map_err(|_| err)?;
        if !(200..300).contains(&response.status) {
            return Err(err);
        }
        match self {
            Self::Delete { id } => Ok(MutationResult::Deleted(id.clone())),
            Self::Create
            | Self::Rename { .. }
            | Self::SetPinned { .. }
            | Self::SetArchived { .. } => {
                use rune::rune_json;
                let value = rune_json::parse_owned(&response.body).map_err(|_| err)?;
                let row = Session::from_value(&value, "id").ok_or(err)?;
                Ok(if matches!(self, Self::Create) {
                    MutationResult::Created(row)
                } else {
                    if !matches!(self, Self::Rename { id, .. } | Self::SetPinned { id, .. } | Self::SetArchived { id, .. } if *id == row.id)
                    {
                        return Err(err);
                    }
                    MutationResult::Updated(row)
                })
            }
        }
    }
}

fn quote(value: &str) -> String {
    use std::fmt::Write;
    let mut out = String::with_capacity(value.len() + 2);
    out.push('"');
    for ch in value.chars() {
        match ch {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => {
                write!(out, "\\u{:04x}", c as u32).unwrap();
            }
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

impl History {
    /// Applies a settled mutation iff its generation still matches the current
    /// destination. A stale completion cannot resurrect deleted rows or
    /// reinsert renamed titles. Disclosure, collapse, and filter state stay put.
    #[cfg(any(test, target_arch = "wasm32"))]
    pub(crate) fn apply(
        &mut self,
        generation: u64,
        _route: &Route,
        action: &MutationAction,
        result: Result<MutationResult, MutationError>,
    ) -> bool {
        if generation != self.generation {
            return false;
        }
        self.pending_mutation = false;
        let Ok(result) = result else {
            self.mutation_error = Some(action.error_key());
            return true;
        };
        // An older list response must not overwrite this successful write.
        self.pending = false;
        self.mutation_error = None;
        match result {
            MutationResult::Created(row) => {
                if !self.companions.contains(&row.id) {
                    self.created_here.insert(row.id.clone());
                    self.rows.retain(|existing| existing.id != row.id);
                    self.rows.insert(0, row);
                    self.rebuild();
                }
            }
            MutationResult::Updated(row) => self.update_row(row),
            MutationResult::Deleted(id) => {
                self.rows.retain(|r| r.id != id);
                self.titles.remove(&id);
                self.created_here.remove(&id);
                self.verified_rows.remove(&id);
                self.expanded.remove(&id);
                if self.menu.as_deref() == Some(&id) {
                    self.menu = None;
                    self.mode = MenuMode::Menu;
                }
                self.groups = groups(&self.rows);
            }
        }
        true
    }

    #[cfg(any(test, target_arch = "wasm32"))]
    pub(crate) fn unarchived(&mut self, row: Session) {
        if self.pending {
            self.unarchived_during_load.insert(row.id.clone());
        }
        self.update_row(row);
    }

    #[cfg(any(test, target_arch = "wasm32"))]
    fn update_row(&mut self, row: Session) {
        if !self.companions.contains(&row.id) {
            if let Some(existing) = self.rows.iter_mut().find(|r| r.id == row.id) {
                *existing = row;
                self.rebuild();
            }
        } else if row.title.trim().is_empty() {
            self.titles.remove(&row.id);
        } else {
            self.titles.insert(row.id.clone(), row.title.clone());
        }
    }

    #[cfg(any(test, target_arch = "wasm32"))]
    fn rebuild(&mut self) {
        self.titles.retain(|id, _| self.companions.contains(id));
        self.titles.extend(
            self.rows
                .iter()
                .filter(|r| !r.title.trim().is_empty())
                .map(|r| (r.id.clone(), r.title.clone())),
        );
        self.groups = groups(&self.rows);
    }
}

/// Starts a mutation. The non-Web build has no bridge: no state is fabricated.
pub(crate) fn spawn(state: &mut AppState, action: MutationAction) {
    start(state, action, false);
}

pub(crate) fn send_landing(state: &mut AppState) {
    if state.route == Route::Home && !state.first_run.visible() && crate::share_target::can_send(state) {
        start(state, MutationAction::Create, true);
    }
}

fn start(state: &mut AppState, action: MutationAction, send: bool) {
    // Create never targets an existing row, so it remains safe before lookup.
    if let MutationAction::Rename { id, .. }
    | MutationAction::SetPinned { id, .. }
    | MutationAction::SetArchived { id, .. }
    | MutationAction::Delete { id } = &action
    {
        if !state.history.rows.iter().any(|row| row.id == *id) || !state.history.may_mutate(id) {
            return;
        }
    }
    if state.history.pending_mutation {
        return;
    }
    if matches!(action, MutationAction::Create) {
        let home = state.route == Route::Home && !state.first_run.visible();
        crate::share_target::snapshot(state, home, send);
    }
    state.history.pending_mutation = true;
    state.history.mutation_error = None;
    state.history.menu = None;
    state.history.mode = MenuMode::Menu;
    state.history.ack = false;
    #[cfg(test)]
    {
        state.history.last_action = Some(action.clone());
    }
    #[cfg(target_arch = "wasm32")]
    if let Some(handle) = state.handle.clone() {
        let generation = state.history.generation;
        let ticket = send.then(|| crate::share_target::SendTicket::new(state));
        let raw = if matches!(action, MutationAction::Create) {
            crate::bridge::storage_get(crate::models_screen::COMPLETION_KEY)
                .ok()
                .flatten()
        } else {
            None
        };
        let url = action.request(&state.history.defaults, raw.as_deref());
        wasm_bindgen_futures::spawn_local(async move {
            let response = crate::bridge::fetch(&url).await;
            handle.update_if(move |state, tx| {
                let result = action.to_result(response);
                if let Some(ticket) = ticket {
                    let created = match &result {
                        Ok(MutationResult::Created(row)) => Some(row),
                        _ => None,
                    };
                    if let Some(changed) = ticket.abandoned(
                        state, created.map(|row| row.id.as_str()), crate::share_target::discard,
                    ) {
                        return changed;
                    }
                    if let Some(row) = created
                        && crate::share_target::upload(state, ticket, row.clone()) {
                        return true;
                    }
                }
                apply_and_navigate(state, tx, generation, &action, result)
            });
        });
    }
}

pub(crate) fn title_of(state: &AppState, id: &str) -> String {
    state
        .history
        .title(id)
        .unwrap_or_else(|| i18n::text(i18n::key("session.untitled")))
        .to_owned()
}

/// Applies a settled mutation and handles create/delete/archive-active navigation.
#[cfg(any(test, target_arch = "wasm32"))]
pub(crate) fn apply_and_navigate(
    state: &mut AppState,
    tx: &mut rune::Tx,
    generation: u64,
    action: &MutationAction,
    result: Result<MutationResult, MutationError>,
) -> bool {
    let created = if let Ok(MutationResult::Created(row)) = &result {
        Some(row.id.clone())
    } else {
        None
    };
    let archived_active = matches!(action, MutationAction::SetArchived { archived: true, .. })
        && matches!(&result, Ok(MutationResult::Updated(row)) if row.archived
            && matches!(&state.route, Route::Chat { session_id, .. } if session_id == &row.id));
    let deleted_active = matches!(&result, Ok(MutationResult::Deleted(id))
        if matches!(&state.route, Route::Chat { session_id, .. } if session_id == id));
    if !state
        .history
        .apply(generation, &state.route, action, result)
    {
        return false;
    }
    if let Some(id) = created {
        super::view::navigate(
            state,
            tx,
            Route::Chat {
                session_id: id.clone(),
                message_id: None,
            },
        );
        state.chat.finish_landing(Some(&id));
    } else if matches!(action, MutationAction::Create) {
        state.chat.finish_landing(None);
    } else if deleted_active || archived_active {
        super::view::navigate(state, tx, Route::Home);
    }
    true
}

#[cfg(test)]
#[path = "mutation_tests.rs"]
mod tests;

#[test]
fn create_uses_browser_model_and_agent_but_never_variant() {
    let request = |defaults: &Defaults, raw: &str| {
        let req = MutationAction::Create.request(defaults, Some(raw));
        assert_eq!(req.url, "/api/sessions");
        assert_eq!(req.method, "POST");
        req.body.unwrap()
    };
    let defaults = Defaults::default();
    for raw in [
        "invalid",
        "{}",
        r#"{"model":"","agent":null,"variant":"fast"}"#,
    ] {
        assert_eq!(request(&defaults, raw), "{}");
    }
    let both = r#"{"model":"provider/m","variant":"fast","agent":"a\"b"}"#;
    assert_eq!(
        request(&defaults, both),
        r#"{"model":"provider/m","agent":"a\"b"}"#
    );
    for raw in [r#"{"model":"m"}"#, r#"{"agent":"a"}"#] {
        assert_eq!(request(&defaults, raw), raw);
    }
    let mut s = AppState::default();
    s.history.defaults.model = Some(Some("local".into()));
    s.history.defaults.agent = Some(None);
    assert_eq!(request(&s.history.defaults, both), r#"{"model":"local"}"#);
    identity_boundary(&mut s);
    assert_eq!(request(&s.history.defaults, "{}"), "{}");
}

#[test]
fn requests_and_responses_match_react_contract() {
    let defaults = Defaults::default();
    let create = MutationAction::Create.request(&defaults, None);
    assert_eq!(
        (
            create.method.as_str(),
            create.url.as_str(),
            create.body.as_deref()
        ),
        ("POST", "/api/sessions", Some("{}"))
    );
    let rename = MutationAction::Rename {
        id: "a/b+c".into(),
        title: "He said \"hi\"".into(),
    }
    .request(&defaults, None);
    assert_eq!(rename.method, "PATCH");
    assert_eq!(rename.url, "/api/sessions/a%2Fb%2Bc");
    assert_eq!(
        rename.body.as_deref(),
        Some(r#"{"title":"He said \"hi\""}"#)
    );
    let pin = MutationAction::SetPinned {
        id: "p".into(),
        pinned: true,
    }
    .request(&defaults, None);
    assert_eq!(pin.body.as_deref(), Some(r#"{"pinned":true}"#));
    let archive = MutationAction::SetArchived {
        id: "p".into(),
        archived: true,
    }
    .request(&defaults, None);
    assert_eq!(archive.body.as_deref(), Some(r#"{"archived":true}"#));
    let del = MutationAction::Delete { id: "p".into() }.request(&defaults, None);
    assert_eq!(
        (del.method.as_str(), del.body.as_deref()),
        ("DELETE", Some("{}"))
    );

    let ok = MutationAction::Create.to_result(Ok(FetchResponse {
        status: 200,
        retry_after: None,
        body: r#"{"id":"new","title":"Created"}"#.into(),
    }));
    assert_eq!(
        ok,
        Ok(MutationResult::Created(Session {
            id: "new".into(),
            title: "Created".into(),
            ..Default::default()
        }))
    );
    assert!(
        MutationAction::Delete { id: "p".into() }
            .to_result(Ok(FetchResponse {
                status: 200,
                retry_after: None,
                body: r#"{"ok":true}"#.into(),
            }))
            .is_ok()
    );
    assert_eq!(
        MutationAction::Rename {
            id: "p".into(),
            title: "x".into()
        }
        .to_result(Ok(FetchResponse {
            status: 500,
            retry_after: None,
            body: "{}".into()
        })),
        Err(MutationError::Rename)
    );
    assert_eq!(
        MutationAction::Create.to_result(Ok(FetchResponse {
            status: 200,
            retry_after: None,
            body: "junk".into()
        })),
        Err(MutationError::Create)
    );
}
