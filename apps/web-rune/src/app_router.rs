//! Pure route parsing and canonical path formatting for the full Rune app.
//!
//! Shared-chat tokens are retained only in [`Route::SharedChat`] route state.
//! Never put them in labels, test IDs, accessibility text, logs, or events.

/// A route in the App.tsx table. Dynamic IDs are opaque single path segments.
#[derive(Clone, PartialEq, Eq)]
pub enum Route {
    Home,
    Login,
    AcceptInvite,
    SharedChat(String),
    Share,
    Search,
    Chat {
        session_id: String,
        message_id: Option<String>,
    },
    Companion(String),
    Settings(SettingsSection),
    Approvals,
    Memory,
    Tasks,
    Worktrees,
    Apps,
    Library,
    Images,
    Artifacts,
    Artifact(String),
    NotFound,
}

/// A settings page from the nested settings route table.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SettingsSection {
    Index,
    Models,
    Agents,
    Appearance,
    Data,
    Connectors,
    Pets,
    Notifications,
    Accounts,
}

impl SettingsSection {
    fn path_segment(self) -> Option<&'static str> {
        match self {
            Self::Index => None,
            Self::Models => Some("models"),
            Self::Agents => Some("agents"),
            Self::Appearance => Some("appearance"),
            Self::Data => Some("data"),
            Self::Connectors => Some("connectors"),
            Self::Pets => Some("pets"),
            Self::Notifications => Some("notifications"),
            Self::Accounts => Some("accounts"),
        }
    }

    fn route_label(self) -> &'static str {
        match self {
            Self::Index => "settings",
            Self::Models => "settings/models",
            Self::Agents => "settings/agents",
            Self::Appearance => "settings/appearance",
            Self::Data => "settings/data",
            Self::Connectors => "settings/connectors",
            Self::Pets => "settings/pets",
            Self::Notifications => "settings/notifications",
            Self::Accounts => "settings/accounts",
        }
    }
}

impl Route {
    /// A structural route label. Dynamic IDs and shared-chat tokens are omitted.
    pub fn kind_label(&self) -> &'static str {
        match self {
            Self::Home => "home",
            Self::Login => "login",
            Self::AcceptInvite => "accept-invite",
            Self::SharedChat(_) => "shared-chat",
            Self::Share => "share",
            Self::Search => "search",
            Self::Chat { .. } => "chat",
            Self::Companion(_) => "companion",
            Self::Settings(section) => section.route_label(),
            Self::Approvals => "approvals",
            Self::Memory => "memory",
            Self::Tasks => "tasks",
            Self::Worktrees => "worktrees",
            Self::Apps => "apps",
            Self::Library => "library",
            Self::Images => "images",
            Self::Artifacts => "artifacts",
            Self::Artifact(_) => "artifact",
            Self::NotFound => "not-found",
        }
    }
}

/// Returns the route matching the pathname from the React route table.
///
/// Query and fragment suffixes are ignored, and trailing slashes are tolerated.
/// Unknown descendants of `/settings` map to the index because React redirects
/// those paths to `/settings` with replace semantics. Dynamic IDs are split on
/// `/` and are not percent-decoded; callers treat each ID as one opaque segment.
pub fn route_for_path(path: &str) -> Route {
    let path_end = path.find(['?', '#']).unwrap_or(path.len());
    let path = &path[..path_end];
    if path == "/" {
        return Route::Home;
    }

    let normalized = path.trim_end_matches('/');
    if normalized.is_empty() || !normalized.starts_with('/') {
        return Route::NotFound;
    }
    let parts: Vec<&str> = normalized[1..].split('/').collect();
    if parts.iter().any(|part| part.is_empty()) {
        return Route::NotFound;
    }

    match parts.as_slice() {
        ["login"] => Route::Login,
        ["accept-invite"] => Route::AcceptInvite,
        ["shared", token] => Route::SharedChat((*token).to_owned()),
        ["share"] => Route::Share,
        ["search"] => Route::Search,
        ["c", session_id] => Route::Chat {
            session_id: (*session_id).to_owned(),
            message_id: None,
        },
        ["c", session_id, message_id] => Route::Chat {
            session_id: (*session_id).to_owned(),
            message_id: Some((*message_id).to_owned()),
        },
        ["agent", companion_id] => Route::Companion((*companion_id).to_owned()),
        ["settings"] => Route::Settings(SettingsSection::Index),
        ["settings", section] => {
            let section = match *section {
                "models" => Some(SettingsSection::Models),
                "agents" => Some(SettingsSection::Agents),
                "appearance" => Some(SettingsSection::Appearance),
                "data" => Some(SettingsSection::Data),
                "connectors" => Some(SettingsSection::Connectors),
                "pets" => Some(SettingsSection::Pets),
                "notifications" => Some(SettingsSection::Notifications),
                "accounts" => Some(SettingsSection::Accounts),
                _ => None,
            };
            Route::Settings(section.unwrap_or(SettingsSection::Index))
        }
        ["settings", ..] => Route::Settings(SettingsSection::Index),
        ["approvals"] => Route::Approvals,
        ["memory"] => Route::Memory,
        ["tasks"] => Route::Tasks,
        ["worktrees"] => Route::Worktrees,
        ["apps"] => Route::Apps,
        ["library"] => Route::Library,
        ["images"] => Route::Images,
        ["artifacts"] => Route::Artifacts,
        ["artifacts", id] => Route::Artifact((*id).to_owned()),
        _ => Route::NotFound,
    }
}

/// Formats a canonical path for a route.
///
/// Dynamic IDs are inserted verbatim as one path segment: percent encoding and
/// decoding are deliberately outside this router's contract.
pub fn path_for_route(route: &Route) -> String {
    match route {
        Route::Home => "/".to_owned(),
        Route::Login => "/login".to_owned(),
        Route::AcceptInvite => "/accept-invite".to_owned(),
        Route::SharedChat(token) => format!("/shared/{token}"),
        Route::Share => "/share".to_owned(),
        Route::Search => "/search".to_owned(),
        Route::Chat {
            session_id,
            message_id: None,
        } => format!("/c/{session_id}"),
        Route::Chat {
            session_id,
            message_id: Some(message_id),
        } => format!("/c/{session_id}/{message_id}"),
        Route::Companion(id) => format!("/agent/{id}"),
        Route::Settings(section) => match section.path_segment() {
            Some(segment) => format!("/settings/{segment}"),
            None => "/settings".to_owned(),
        },
        Route::Approvals => "/approvals".to_owned(),
        Route::Memory => "/memory".to_owned(),
        Route::Tasks => "/tasks".to_owned(),
        Route::Worktrees => "/worktrees".to_owned(),
        Route::Apps => "/apps".to_owned(),
        Route::Library => "/library".to_owned(),
        Route::Images => "/images".to_owned(),
        Route::Artifacts => "/artifacts".to_owned(),
        Route::Artifact(id) => format!("/artifacts/{id}"),
        Route::NotFound => "/not-found".to_owned(),
    }
}

#[cfg(test)]
mod tests {
    use super::{Route, SettingsSection, path_for_route, route_for_path};

    fn assert_route(path: &str, expected: Route) {
        assert!(
            route_for_path(path) == expected,
            "route mismatch for {path}"
        );
    }

    #[test]
    fn mirrors_each_app_route_table_entry() {
        assert_route("/", Route::Home);
        assert_route("/login", Route::Login);
        assert_route("/accept-invite", Route::AcceptInvite);
        assert_route(
            "/shared/public-token",
            Route::SharedChat("public-token".into()),
        );
        assert_route("/share", Route::Share);
        assert_route("/search", Route::Search);
        assert_route(
            "/c/session-1",
            Route::Chat {
                session_id: "session-1".into(),
                message_id: None,
            },
        );
        assert_route(
            "/c/session-1/message-2",
            Route::Chat {
                session_id: "session-1".into(),
                message_id: Some("message-2".into()),
            },
        );
        assert_route("/agent/companion-1", Route::Companion("companion-1".into()));
        assert_route("/settings", Route::Settings(SettingsSection::Index));
        assert_route("/settings/models", Route::Settings(SettingsSection::Models));
        assert_route("/settings/agents", Route::Settings(SettingsSection::Agents));
        assert_route(
            "/settings/appearance",
            Route::Settings(SettingsSection::Appearance),
        );
        assert_route("/settings/data", Route::Settings(SettingsSection::Data));
        assert_route(
            "/settings/connectors",
            Route::Settings(SettingsSection::Connectors),
        );
        assert_route("/settings/pets", Route::Settings(SettingsSection::Pets));
        assert_route(
            "/settings/notifications",
            Route::Settings(SettingsSection::Notifications),
        );
        assert_route(
            "/settings/accounts",
            Route::Settings(SettingsSection::Accounts),
        );
        assert_route("/approvals", Route::Approvals);
        assert_route("/memory", Route::Memory);
        assert_route("/tasks", Route::Tasks);
        assert_route("/worktrees", Route::Worktrees);
        assert_route("/apps", Route::Apps);
        assert_route("/library", Route::Library);
        assert_route("/images", Route::Images);
        assert_route("/artifacts", Route::Artifacts);
        assert_route(
            "/artifacts/document-1",
            Route::Artifact("document-1".into()),
        );
    }

    #[test]
    fn route_paths_round_trip_without_decoding_segments() {
        let routes = [
            Route::Home,
            Route::Login,
            Route::AcceptInvite,
            Route::SharedChat("opaque-token".into()),
            Route::Share,
            Route::Search,
            Route::Chat {
                session_id: "session".into(),
                message_id: None,
            },
            Route::Chat {
                session_id: "session".into(),
                message_id: Some("message".into()),
            },
            Route::Companion("companion".into()),
            Route::Settings(SettingsSection::Index),
            Route::Settings(SettingsSection::Models),
            Route::Settings(SettingsSection::Agents),
            Route::Settings(SettingsSection::Appearance),
            Route::Settings(SettingsSection::Data),
            Route::Settings(SettingsSection::Connectors),
            Route::Settings(SettingsSection::Pets),
            Route::Settings(SettingsSection::Notifications),
            Route::Settings(SettingsSection::Accounts),
            Route::Approvals,
            Route::Memory,
            Route::Tasks,
            Route::Worktrees,
            Route::Apps,
            Route::Library,
            Route::Images,
            Route::Artifacts,
            Route::Artifact("artifact".into()),
            Route::NotFound,
        ];

        for route in routes {
            let path = path_for_route(&route);
            assert!(route_for_path(&path) == route, "round trip failed");
        }
    }

    #[test]
    fn unknown_and_settings_unknown_paths_match_react_fallbacks() {
        assert_route("", Route::NotFound);
        assert_route("elsewhere", Route::NotFound);
        assert_route("/no-such-route", Route::NotFound);
        assert_route(
            "/settings/no-such-section",
            Route::Settings(SettingsSection::Index),
        );
        assert_route(
            "/settings/unknown/nested/path",
            Route::Settings(SettingsSection::Index),
        );
        assert_route("/c/session/extra/segment", Route::NotFound);
    }

    #[test]
    fn query_fragments_and_trailing_slashes_are_ignored() {
        assert_route(
            "/settings/models/?tab=all#top",
            Route::Settings(SettingsSection::Models),
        );
        assert_route(
            "/c/session/message/#part",
            Route::Chat {
                session_id: "session".into(),
                message_id: Some("message".into()),
            },
        );
        assert_route("/share?text=hello", Route::Share);
        assert_route("/artifacts/", Route::Artifacts);
        assert_route("///", Route::NotFound);
    }

    #[test]
    fn dynamic_routes_have_id_free_labels() {
        assert_eq!(
            Route::SharedChat("secret".into()).kind_label(),
            "shared-chat"
        );
        assert_eq!(Route::Artifact("secret".into()).kind_label(), "artifact");
        assert_eq!(
            Route::Chat {
                session_id: "secret".into(),
                message_id: None,
            }
            .kind_label(),
            "chat"
        );
    }
}
