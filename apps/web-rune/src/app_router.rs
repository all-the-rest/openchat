//! Pure route parsing and canonical path formatting for the full Rune app.
//!
//! Shared-chat tokens are retained only in [`Route::SharedChat`] route state.
//! Never put them in labels, test IDs, accessibility text, logs, or events.
//! In debug builds, [`Route::DevPreview`] mirrors the eight
//! `import.meta.env.DEV`-only proof paths; release builds do not route them.

/// A route in the App.tsx table. Dynamic IDs are opaque single path segments.
#[derive(Clone, PartialEq, Eq)]
pub enum Route {
    Home,
    Login,
    AcceptInvite,
    SharedChat(String),
    Share,
    Search,
    /// Development-only proof route; the subpath is a known static route tail.
    #[cfg(debug_assertions)]
    DevPreview(String),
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
}

/// Returns the route matching the pathname from the React route table.
///
/// Query and fragment suffixes are ignored and trailing slashes tolerated.
/// Static segments match case-insensitively; chat IDs are decoded after splitting.
/// Unknown `/settings` descendants map to the index like React's replace redirect.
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
        [segment] if segment.eq_ignore_ascii_case("login") => Route::Login,
        [segment] if segment.eq_ignore_ascii_case("accept-invite") => Route::AcceptInvite,
        [prefix, token] if prefix.eq_ignore_ascii_case("shared") => {
            Route::SharedChat((*token).to_owned())
        }
        [segment] if segment.eq_ignore_ascii_case("share") => Route::Share,
        [segment] if segment.eq_ignore_ascii_case("search") => Route::Search,
        #[cfg(debug_assertions)]
        [segment] if segment.eq_ignore_ascii_case("rune") => Route::DevPreview(String::new()),
        #[cfg(debug_assertions)]
        [prefix, section]
            if prefix.eq_ignore_ascii_case("rune") && section.eq_ignore_ascii_case("settings") =>
        {
            Route::DevPreview("settings".to_owned())
        }
        #[cfg(debug_assertions)]
        [prefix, section, screen]
            if prefix.eq_ignore_ascii_case("rune") && section.eq_ignore_ascii_case("settings") =>
        {
            match screen.to_ascii_lowercase().as_str() {
                "pet-creation" | "instructions" | "memory" | "connectors" | "rules"
                | "rule-form" => {
                    Route::DevPreview(format!("settings/{}", screen.to_ascii_lowercase()))
                }
                _ => Route::NotFound,
            }
        }
        [prefix, session_id] if prefix.eq_ignore_ascii_case("c") => Route::Chat {
            session_id: percent_decode(&session_id.replace('+', "%2B")),
            message_id: None,
        },
        [prefix, session_id, message_id] if prefix.eq_ignore_ascii_case("c") => Route::Chat {
            session_id: percent_decode(&session_id.replace('+', "%2B")),
            message_id: Some(percent_decode(&message_id.replace('+', "%2B"))),
        },
        [prefix, companion_id] if prefix.eq_ignore_ascii_case("agent") => {
            Route::Companion((*companion_id).to_owned())
        }
        [prefix] if prefix.eq_ignore_ascii_case("settings") => {
            Route::Settings(SettingsSection::Index)
        }
        [prefix, section] if prefix.eq_ignore_ascii_case("settings") => {
            let section = match section.to_ascii_lowercase().as_str() {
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
        [prefix, ..] if prefix.eq_ignore_ascii_case("settings") => {
            Route::Settings(SettingsSection::Index)
        }
        [segment] if segment.eq_ignore_ascii_case("approvals") => Route::Approvals,
        [segment] if segment.eq_ignore_ascii_case("memory") => Route::Memory,
        [segment] if segment.eq_ignore_ascii_case("tasks") => Route::Tasks,
        [segment] if segment.eq_ignore_ascii_case("worktrees") => Route::Worktrees,
        [segment] if segment.eq_ignore_ascii_case("apps") => Route::Apps,
        [segment] if segment.eq_ignore_ascii_case("library") => Route::Library,
        [segment] if segment.eq_ignore_ascii_case("images") => Route::Images,
        // The legacy artifact index is a replace redirect to the library page.
        [segment] if segment.eq_ignore_ascii_case("artifacts") => Route::Library,
        [prefix, id] if prefix.eq_ignore_ascii_case("artifacts") => {
            Route::Artifact((*id).to_owned())
        }
        _ => Route::NotFound,
    }
}

/// Reads only `token` from the fragment, matching `URLSearchParams` decoding.
/// A query-string token is deliberately ignored.
pub fn token_from_url(url: &str) -> Option<String> {
    let fragment = url.split_once('#')?.1;
    for pair in fragment.split('&') {
        let (key, value) = pair.split_once('=').unwrap_or((pair, ""));
        if percent_decode(key) == "token" {
            let token = percent_decode(value);
            return (!token.is_empty()).then_some(token);
        }
    }
    None
}

pub(crate) fn percent_decode(value: &str) -> String {
    let bytes = value.as_bytes();
    let mut decoded = Vec::with_capacity(bytes.len());
    let mut index = 0;
    while index < bytes.len() {
        match bytes[index] {
            b'+' => {
                decoded.push(b' ');
                index += 1;
            }
            b'%' if index + 2 < bytes.len() => {
                // Byte-wise hex parsing: slicing the &str at index+1..index+3
                // could split a multi-byte code point and panic on an
                // untrusted invite URL.
                let hex_value = |byte: u8| -> Option<u8> {
                    match byte {
                        b'0'..=b'9' => Some(byte - b'0'),
                        b'a'..=b'f' => Some(byte - b'a' + 10),
                        b'A'..=b'F' => Some(byte - b'A' + 10),
                        _ => None,
                    }
                };
                match (hex_value(bytes[index + 1]), hex_value(bytes[index + 2])) {
                    (Some(hi), Some(lo)) => {
                        decoded.push(hi * 16 + lo);
                        index += 3;
                    }
                    _ => {
                        decoded.push(b'%');
                        index += 1;
                    }
                }
            }
            byte => {
                decoded.push(byte);
                index += 1;
            }
        }
    }
    String::from_utf8_lossy(&decoded).into_owned()
}

/// Mirrors the three React replace redirects: `/artifacts` keeps its search and
/// drops its hash, unknown `/settings/*` paths drop both, and
/// `/settings#custom-rules` preserves its search while moving the hash to
/// `/settings/agents`. Valid routes with trailing slashes are matched as-is and
/// are not rewritten.
pub fn redirect_target(path: &str) -> Option<String> {
    let path_end = path.find(['?', '#']).unwrap_or(path.len());
    let pathname = &path[..path_end];
    let suffix = &path[path_end..];
    let normalized_pathname = pathname.trim_end_matches('/');
    if normalized_pathname.eq_ignore_ascii_case("/artifacts") {
        let search = suffix.split('#').next().unwrap_or("");
        return Some(format!("/library{search}"));
    }

    if normalized_pathname.eq_ignore_ascii_case("/settings") {
        if normalized_pathname == "/settings" {
            if let Some((search, "custom-rules")) = suffix.split_once('#') {
                let search = if search.starts_with('?') { search } else { "" };
                return Some(format!("/settings/agents{search}#custom-rules"));
            }
        }
        return None;
    }

    let settings_descendant = normalized_pathname
        .strip_prefix('/')
        .and_then(|path| path.split_once('/'))
        .is_some_and(|(root, _)| root.eq_ignore_ascii_case("settings"));
    let known_settings_route = [
        "/settings/models",
        "/settings/agents",
        "/settings/appearance",
        "/settings/data",
        "/settings/connectors",
        "/settings/pets",
        "/settings/notifications",
        "/settings/accounts",
    ]
    .iter()
    .any(|route| normalized_pathname.eq_ignore_ascii_case(route));
    if settings_descendant && !known_settings_route {
        return Some("/settings".to_owned());
    }

    None
}

/// Formats a canonical path for a route.
///
/// Chat IDs are raw identifiers; other routes retain verbatim segments.
pub fn path_for_route(route: &Route) -> String {
    match route {
        Route::Home => "/".to_owned(),
        Route::Login => "/login".to_owned(),
        Route::AcceptInvite => "/accept-invite".to_owned(),
        Route::SharedChat(token) => format!("/shared/{token}"),
        Route::Share => "/share".to_owned(),
        Route::Search => "/search".to_owned(),
        #[cfg(debug_assertions)]
        Route::DevPreview(subpath) if subpath.is_empty() => "/rune".to_owned(),
        #[cfg(debug_assertions)]
        Route::DevPreview(subpath) => format!("/rune/{subpath}"),
        Route::Chat {
            session_id,
            message_id: None,
        } => format!("/c/{}", crate::chat_screen::encode(session_id)),
        Route::Chat {
            session_id,
            message_id: Some(message_id),
        } => format!(
            "/c/{}/{}",
            crate::chat_screen::encode(session_id),
            crate::chat_screen::encode(message_id)
        ),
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
        Route::Artifact(id) => format!("/artifacts/{id}"),
        Route::NotFound => "/not-found".to_owned(),
    }
}

#[cfg(test)]
mod tests {
    use super::{Route, SettingsSection, path_for_route, redirect_target, route_for_path};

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
        assert_route("/artifacts", Route::Library);
        assert_route(
            "/artifacts/document-1",
            Route::Artifact("document-1".into()),
        );
    }

    #[cfg(debug_assertions)]
    #[test]
    fn development_preview_routes_are_debug_only() {
        assert_route("/rune", Route::DevPreview(String::new()));
        assert_route("/rune/settings", Route::DevPreview("settings".into()));
        assert_route(
            "/rune/settings/pet-creation",
            Route::DevPreview("settings/pet-creation".into()),
        );
        assert_route(
            "/rune/settings/instructions",
            Route::DevPreview("settings/instructions".into()),
        );
        assert_route(
            "/rune/settings/memory",
            Route::DevPreview("settings/memory".into()),
        );
        assert_route(
            "/rune/settings/connectors",
            Route::DevPreview("settings/connectors".into()),
        );
        assert_route(
            "/rune/settings/rules",
            Route::DevPreview("settings/rules".into()),
        );
        assert_route(
            "/rune/settings/rule-form",
            Route::DevPreview("settings/rule-form".into()),
        );
        assert_route("/rune/unknown", Route::NotFound);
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
            Route::Artifact("artifact".into()),
            Route::NotFound,
        ];

        for route in routes {
            let path = path_for_route(&route);
            assert!(route_for_path(&path) == route, "round trip failed");
        }
    }

    #[cfg(debug_assertions)]
    #[test]
    fn development_preview_paths_round_trip() {
        for route in [
            Route::DevPreview(String::new()),
            Route::DevPreview("settings".into()),
            Route::DevPreview("settings/pet-creation".into()),
            Route::DevPreview("settings/instructions".into()),
            Route::DevPreview("settings/memory".into()),
            Route::DevPreview("settings/connectors".into()),
            Route::DevPreview("settings/rules".into()),
            Route::DevPreview("settings/rule-form".into()),
        ] {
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
            "/settings/models//",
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
        assert_route("/artifacts/", Route::Library);
        assert_route("/artifacts//", Route::Library);
        assert_route("///", Route::NotFound);
    }

    #[test]
    fn static_route_segments_match_without_folding_dynamic_ids() {
        assert_route("/LoGiN", Route::Login);
        assert_route("/SeTtInGs/MoDeLs", Route::Settings(SettingsSection::Models));
        assert_route(
            "/ARTIFACTS/Artifact-ID",
            Route::Artifact("Artifact-ID".into()),
        );
        assert_route(
            "/SHARED/CaseSensitiveToken",
            Route::SharedChat("CaseSensitiveToken".into()),
        );
        assert_route(
            "/C/SessionID/MessageID",
            Route::Chat {
                session_id: "SessionID".into(),
                message_id: Some("MessageID".into()),
            },
        );
    }

    #[test]
    fn redirect_targets_match_react_search_fragment_and_trailing_slash_semantics() {
        assert_eq!(redirect_target("/artifacts"), Some("/library".to_owned()));
        assert_eq!(
            redirect_target("/artifacts?kind=html#results"),
            Some("/library?kind=html".to_owned())
        );
        assert_eq!(
            redirect_target("/artifacts/#results?ignored=1"),
            Some("/library".to_owned())
        );
        assert_eq!(
            redirect_target("/artifacts//?kind=html#results"),
            Some("/library?kind=html".to_owned())
        );
        assert_eq!(
            redirect_target("/settings/not-a-section?tab=all#top"),
            Some("/settings".to_owned())
        );
        assert_eq!(
            redirect_target("/settings/unknown/child?tab=all#top"),
            Some("/settings".to_owned())
        );
        assert_eq!(redirect_target("/settings/models/"), None);
        assert_eq!(redirect_target("/settings/models/?tab=all#top"), None);
        assert_eq!(redirect_target("/settings/"), None);
        assert_eq!(redirect_target("/settings/models//?tab=all#top"), None);
        assert_eq!(
            redirect_target("/settings#custom-rules"),
            Some("/settings/agents#custom-rules".to_owned())
        );
        assert_eq!(
            redirect_target("/settings/#custom-rules"),
            Some("/settings/agents#custom-rules".to_owned())
        );
        assert_eq!(
            redirect_target("/settings?tab=all#custom-rules"),
            Some("/settings/agents?tab=all#custom-rules".to_owned())
        );
        assert_eq!(
            redirect_target("/settings/?tab=all#custom-rules"),
            Some("/settings/agents?tab=all#custom-rules".to_owned())
        );
        assert_eq!(redirect_target("/settings#other"), None);
        assert_eq!(redirect_target("/settings#custom-rules?extra=1"), None);
        assert_eq!(redirect_target("/library"), None);
        assert_eq!(redirect_target("/unknown/route/"), None);
        assert_eq!(
            redirect_target("/ARTIFACTS?kind=html#results"),
            Some("/library?kind=html".to_owned())
        );
        assert_eq!(
            redirect_target("/SETTINGS/unknown"),
            Some("/settings".to_owned())
        );
        assert_eq!(redirect_target("/SETTINGS/MODELS"), None);
        // The React legacy fragment lookup is deliberately literal and case-sensitive.
        assert_eq!(redirect_target("/settings#Custom-Rules"), None);
    }
}
