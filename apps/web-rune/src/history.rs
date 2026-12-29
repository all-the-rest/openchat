//! Account-scoped session history navigation and mutations shared by Home and Chat.
use crate::{app::AppState, app_router::Route};
use rune::TextEdit;
use std::collections::{HashMap, HashSet};
mod mutation;
mod mutation_view;
mod view;
pub(crate) use view::{navigate, shell};
#[cfg(test)]
mod tests;

#[derive(Clone, Debug, Default, PartialEq)]
pub(crate) struct Session {
    pub(crate) id: String,
    pub(crate) title: String,
    pub(crate) parent: Option<String>,
    pub(crate) updated: f64,
    pub(crate) pinned: bool,
    pub(crate) archived: bool,
}

impl Session {
    #[cfg(any(test, target_arch = "wasm32"))]
    pub(crate) fn from_value(value: &rune::rune_json::Value, id_key: &str) -> Option<Self> {
        use rune::rune_json::Value;
        let string = |key: &str| {
            value
                .get(key)
                .and_then(Value::as_str)
                .filter(|v| !v.is_empty())
        };
        let flag = |key: &str| value.get(key).and_then(Value::as_bool).unwrap_or_default();
        let id = string(id_key)?;
        if matches!(id, "." | "..") {
            return None;
        }
        Some(Self {
            id: id.into(),
            title: string("title").unwrap_or_default().into(),
            parent: string("parentID").map(String::from),
            updated: value
                .get("updated")
                .and_then(Value::as_f64)
                .unwrap_or_default(),
            pinned: flag("pinned"),
            archived: flag("archived"),
        })
    }
}

#[cfg(any(test, target_arch = "wasm32"))]
fn parse(body: &str, companions: bool) -> Option<Vec<Session>> {
    use rune::rune_json;
    let value = rune_json::parse_owned(body).ok()?;
    let items = value.as_array().or_else(|| {
        value
            .get(if companions { "companions" } else { "sessions" })?
            .as_array()
    })?;
    let id_key = if companions { "sessionID" } else { "id" };
    let mut seen = HashSet::new();
    let mut rows = Vec::new();
    for item in items {
        let Some(row) = Session::from_value(item, id_key) else {
            if companions {
                return None;
            }
            continue;
        };
        if seen.insert(row.id.clone()) {
            rows.push(row);
        }
    }
    Some(rows)
}

struct Group {
    root: usize,
    children: Vec<usize>,
    orphan: bool,
}

// Resolve paths once per response. A missing parent promotes its child;
// every path entering a cycle falls back to independent roots.
#[cfg(any(test, target_arch = "wasm32"))]
fn groups(rows: &[Session]) -> Vec<Group> {
    let visible: HashMap<_, _> = rows
        .iter()
        .enumerate()
        .filter(|(_, r)| !r.archived)
        .map(|(i, r)| (r.id.as_str(), i))
        .collect();
    let parent = |i: usize| {
        rows[i]
            .parent
            .as_deref()
            .and_then(|id| visible.get(id).copied())
    };
    let mut roots = HashMap::new();
    for &i in visible.values() {
        let mut path = HashSet::new();
        let mut node = i;
        let root = loop {
            if let Some(&known) = roots.get(&node) {
                break known;
            }
            if !path.insert(node) {
                break None;
            }
            match parent(node) {
                Some(p) => node = p,
                None => break Some(node),
            }
        };
        for n in path {
            roots.insert(n, root);
        }
    }
    let mut children: HashMap<usize, Vec<usize>> = HashMap::new();
    let mut list = Vec::new();
    for (i, r) in rows.iter().enumerate() {
        if r.archived {
            continue;
        }
        let root = roots[&i].unwrap_or(i);
        if root == i {
            list.push(Group {
                root,
                children: vec![],
                orphan: r.parent.is_some() && parent(i).is_none(),
            });
        } else {
            children.entry(root).or_default().push(i);
        }
    }
    for group in &mut list {
        group.children = children.remove(&group.root).unwrap_or_default();
    }
    list.sort_by(|a, b| {
        let (a, b) = (&rows[a.root], &rows[b.root]);
        b.pinned.cmp(&a.pinned).then_with(|| {
            if a.pinned {
                b.updated.total_cmp(&a.updated)
            } else {
                std::cmp::Ordering::Equal
            }
        })
    });
    list
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(crate) enum MenuMode {
    #[default]
    Menu,
    Rename,
    Archive,
    Delete,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum MutationError {
    Create,
    Rename,
    Pin,
    Unpin,
    Archive,
    Unarchive,
    Delete,
}

impl MutationError {
    pub(crate) fn key(self) -> &'static str {
        match self {
            Self::Create => "session.createFailed",
            Self::Rename => "chat.renameFailed",
            Self::Pin => "chat.pinFailed",
            Self::Unpin => "chat.unpinFailed",
            Self::Archive => "chat.archiveFailed",
            Self::Unarchive => "session.unarchiveFailed",
            Self::Delete => "chat.deleteFailed",
        }
    }
}

#[derive(Default)]
pub(crate) struct History {
    pub(crate) rows: Vec<Session>,
    /// Titles from all parsed sessions, including companion sessions excluded
    /// from `rows`, so excluded transcript sessions still show their title.
    titles: HashMap<String, String>,
    groups: Vec<Group>,
    companions: HashSet<String>,
    companions_fresh: bool,
    // Only IDs present during a successful lookup remain writable on failure.
    verified_rows: HashSet<String>,
    pub(crate) generation: u64,
    pub(crate) pending: bool,
    // PATCHes that settled before the initial history GET.
    unarchived_during_load: HashSet<String>,
    failed: bool,
    expanded: HashSet<String>,
    collapsed: [bool; 2],
    reveal: bool,
    pub(crate) narrow_open: bool,
    filter: TextEdit,
    pub(crate) menu: Option<String>,
    pub(crate) mode: MenuMode,
    pub(crate) rename_draft: TextEdit,
    pub(crate) ack: bool,
    pub(crate) mutation_error: Option<MutationError>,
    pub(crate) pending_mutation: bool,
    /// Rows created in this tab, preserved if an older list response arrives
    /// before the host includes them (React `createdHere` parity).
    #[cfg(any(test, target_arch = "wasm32"))]
    created_here: HashSet<String>,
    #[cfg(test)]
    pub(crate) last_action: Option<mutation::MutationAction>,
}
impl History {
    pub(crate) fn home() -> Self {
        Self {
            pending: true,
            ..Default::default()
        }
    }
    fn may_mutate(&self, id: &str) -> bool {
        !self.companions.contains(id) && (self.companions_fresh || self.verified_rows.contains(id))
    }
    pub(crate) fn title(&self, id: &str) -> Option<&str> {
        let row_title = self
            .rows
            .iter()
            .find(|r| r.id == id)
            .map(|r| r.title.as_str());
        row_title
            .or_else(|| self.titles.get(id).map(String::as_str))
            .filter(|s| !s.trim().is_empty())
    }
    pub(crate) fn destination(&mut self, route: &Route) {
        self.generation += 1;
        self.unarchived_during_load.clear();
        self.pending = matches!(
            route,
            Route::Home | Route::Chat { .. } | Route::Approvals | Route::Search | Route::Tasks | Route::Memory | Route::Apps
                | Route::Library | Route::Images | Route::Artifact(_)
        );
        self.failed = false;
        self.narrow_open = false;
        self.pending_mutation = false;
        self.mutation_error = None;
        self.rename_draft = TextEdit::default();
        self.menu = None;
        self.mode = MenuMode::Menu;
        self.ack = false;
        self.reveal = true;
        self.reveal_active(route);
    }
    fn reveal_active(&mut self, route: &Route) {
        if !self.reveal {
            return;
        }
        if let Route::Chat { session_id, .. } = route {
            for group in &self.groups {
                let root = &self.rows[group.root];
                let child = group
                    .children
                    .iter()
                    .any(|&i| self.rows[i].id == *session_id);
                if child || root.id == *session_id {
                    self.collapsed[usize::from(!root.pinned)] = false;
                    if child {
                        self.expanded.insert(root.id.clone());
                    }
                    break;
                }
            }
        }
    }
    #[cfg(any(test, target_arch = "wasm32"))]
    pub(crate) fn finish(
        &mut self,
        generation: u64,
        route: &Route,
        sessions: Option<Vec<Session>>,
        companions: Option<Vec<Session>>,
    ) -> bool {
        if generation != self.generation || !self.pending {
            return false;
        }
        self.pending = false;
        // An initial companion fetch failure fails open (empty set), matching
        // React's useCompanions; a failed refresh retains the last good set.
        self.companions_fresh = companions.is_some();
        if let Some(ids) = companions {
            self.companions = ids.into_iter().map(|r| r.id).collect();
        }
        // Keep read-only navigation and offer retry until row ownership is known.
        self.failed = sessions.is_none() || !self.companions_fresh;
        if let Some(rows) = sessions {
            let known: HashSet<_> = rows.iter().map(|r| r.id.as_str()).collect();
            self.created_here.retain(|id| !known.contains(id.as_str()));
            let mut merged: Vec<Session> = self
                .created_here
                .iter()
                .filter_map(|id| self.rows.iter().find(|row| &row.id == id).cloned())
                .collect();
            merged.extend(rows);
            for row in &mut merged {
                if self.unarchived_during_load.contains(&row.id) {
                    row.archived = false;
                }
            }
            self.titles = merged
                .iter()
                .filter(|r| !r.title.trim().is_empty())
                .map(|r| (r.id.clone(), r.title.clone()))
                .collect();
            self.rows = merged;
        }
        self.unarchived_during_load.clear();
        self.rows.retain(|r| !self.companions.contains(&r.id));
        if self.companions_fresh {
            self.verified_rows = self.rows.iter().map(|r| r.id.clone()).collect();
        }
        if self
            .menu
            .as_ref()
            .is_some_and(|id| !self.may_mutate(id) || !self.rows.iter().any(|r| &r.id == id))
        {
            self.menu = None;
            self.mode = MenuMode::Menu;
            self.rename_draft = TextEdit::default();
            self.ack = false;
        }
        self.groups = groups(&self.rows);
        self.reveal_active(route);
        true
    }
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn spawn(state: &AppState) {
    use crate::bridge;
    if !state.history.pending {
        return;
    }
    let Some(handle) = state.handle.clone() else {
        return;
    };
    let generation = state.history.generation;
    async fn get(url: &str, companions: bool) -> Option<Vec<Session>> {
        let r = bridge::fetch(&bridge::FetchRequest {
            method: "GET".into(),
            url: url.into(),
            body: None,
        })
        .await
        .ok()?;
        if !(200..300).contains(&r.status) {
            return None;
        }
        parse(&r.body, companions)
    }
    wasm_bindgen_futures::spawn_local(async move {
        let sessions = get("/api/sessions", false).await;
        let companions = get("/api/companions", true).await;
        handle.update_if(move |s, _| s.history.finish(generation, &s.route, sessions, companions));
    });
}

// Even a stale or unreadable auth response may have installed a cookie.
// Default clears rows, titles, disclosure/filter, and any open rename/delete UI.
#[cfg(any(test, target_arch = "wasm32"))]
pub(crate) fn identity_boundary(state: &mut AppState) {
    state.history = History {
        generation: state.history.generation,
        ..Default::default()
    };
    state.history.destination(&state.route);
    crate::viewer::destination(state);
    state.editor.clear();
    crate::library_screen::identity_boundary(state);
    crate::memory_screen::destination(state);
    crate::apps_screen::reset(state);
    crate::approvals_screen::identity_boundary(state);
    crate::tasks_screen::reset(state);
    crate::worktrees_screen::reset(state);
    crate::search_screen::destination(state);
    state.chat.invalidate();
    if let Route::Chat {
        session_id,
        message_id,
    } = &state.route
    {
        state.chat.enter(session_id, message_id.as_deref());
    }
    #[cfg(target_arch = "wasm32")]
    spawn(state);
    crate::chat_screen::spawn_load(state);
}
