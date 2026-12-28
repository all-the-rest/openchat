//! Account-scoped, read-only navigation shared by Home and Chat.
use crate::{app::AppState, app_router::Route};
use rune::TextEdit;
use std::collections::{HashMap, HashSet};
mod view;
pub(crate) use view::shell;
#[cfg(test)]
mod tests;

#[derive(Default)]
struct Session {
    id: String,
    title: String,
    parent: Option<String>,
    updated: f64,
    pinned: bool,
    archived: bool,
}

#[cfg(any(test, target_arch = "wasm32"))]
fn parse(body: &str, companions: bool) -> Option<Vec<Session>> {
    use rune::rune_json::{self, Value};
    let value = rune_json::parse_owned(body).ok()?;
    let items = value.as_array().or_else(|| {
        value
            .get(if companions { "companions" } else { "sessions" })?
            .as_array()
    })?;
    let mut seen = HashSet::new();
    let mut rows = Vec::new();
    for item in items {
        let string = |key: &str| {
            item.get(key)
                .and_then(Value::as_str)
                .filter(|v| !v.is_empty())
        };
        let flag = |key: &str| item.get(key).and_then(Value::as_bool).unwrap_or_default();
        let Some(id) = string(if companions { "sessionID" } else { "id" }) else {
            if companions {
                return None;
            }
            continue;
        };
        if matches!(id, "." | "..") || !seen.insert(id) {
            continue;
        }
        rows.push(Session {
            id: id.into(),
            title: string("title").unwrap_or_default().into(),
            parent: string("parentID").map(String::from),
            updated: item
                .get("updated")
                .and_then(Value::as_f64)
                .unwrap_or_default(),
            pinned: flag("pinned"),
            archived: flag("archived"),
        });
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

#[derive(Default)]
pub(crate) struct History {
    rows: Vec<Session>,
    /// Titles from all parsed sessions, including companion sessions excluded
    /// from `rows`, so excluded transcript sessions still show their title.
    titles: HashMap<String, String>,
    groups: Vec<Group>,
    #[cfg(any(test, target_arch = "wasm32"))]
    companions: HashSet<String>,
    generation: u64,
    pending: bool,
    failed: bool,
    expanded: HashSet<String>,
    collapsed: [bool; 2],
    reveal: bool,
    narrow_open: bool,
    filter: TextEdit,
}
impl History {
    pub(crate) fn home() -> Self {
        Self {
            pending: true,
            ..Default::default()
        }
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
        self.pending = matches!(route, Route::Home | Route::Chat { .. });
        self.failed = false;
        self.narrow_open = false;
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
    fn finish(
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
        if let Some(ids) = companions {
            self.companions = ids.into_iter().map(|r| r.id).collect();
        }
        self.failed = sessions.is_none();
        if let Some(rows) = sessions {
            self.titles = rows
                .iter()
                .filter(|r| !r.title.trim().is_empty())
                .map(|r| (r.id.clone(), r.title.clone()))
                .collect();
            self.rows = rows;
        }
        self.rows.retain(|r| !self.companions.contains(&r.id));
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
#[cfg(any(test, target_arch = "wasm32"))]
pub(crate) fn identity_boundary(state: &mut AppState) {
    state.history = History {
        generation: state.history.generation,
        ..Default::default()
    };
    state.history.destination(&state.route);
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
