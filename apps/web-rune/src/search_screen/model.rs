//! Pure data types, BFF normalization and URL/query encoding for `/search`.
//!
//! Mirrors `packages/contracts` (`SearchSource`, `SearchResponse`, `SearchGroup`,
//! `SearchHit`), `apps/web/src/search/sources.ts` (`SOURCE_LABEL`,
//! `STATUS_LABEL`) and `apps/web/src/api/client.ts` (`api.search`).
//! Unknown host status strings stay verbatim, as in `SearchResults.tsx`.

use crate::bridge::FetchRequest;
use rune::rune_json::{self, Value};

/// Canonical source order, mirrored by `SEARCH_SOURCES` in the contracts.
pub(crate) const SOURCES: [Source; 4] =
    [Source::Chats, Source::Workspace, Source::Web, Source::Apps];

/// BFF query limit, mirrored by `useSearch.ts` (`limit: 20`).
pub(crate) const SEARCH_LIMIT: usize = 20;
/// React `<input maxLength={200}>` / BFF `MAX_QUERY_LENGTH`.
pub(crate) const MAX_QUERY_LENGTH: usize = 200;
/// React `SEARCH_DEBOUNCE_MS`.
pub(crate) const DEBOUNCE_MS: u32 = 250;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash)]
pub(crate) enum Source {
    #[default]
    Chats,
    Workspace,
    Web,
    Apps,
}

impl Source {
    pub(crate) const fn as_str(self) -> &'static str {
        match self {
            Self::Chats => "chats",
            Self::Workspace => "workspace",
            Self::Web => "web",
            Self::Apps => "apps",
        }
    }

    /// `SOURCE_LABEL` from `apps/web/src/search/sources.ts`.
    pub(crate) const fn label_key(self) -> &'static str {
        match self {
            Self::Chats => "search.sourceChats",
            Self::Workspace => "search.sourceWorkspace",
            Self::Web => "search.sourceWeb",
            Self::Apps => "search.sourceApps",
        }
    }

    pub(crate) fn from_str(value: &str) -> Option<Self> {
        SOURCES.into_iter().find(|s| s.as_str() == value)
    }

    pub(crate) const fn index(self) -> usize {
        match self {
            Self::Chats => 0,
            Self::Workspace => 1,
            Self::Web => 2,
            Self::Apps => 3,
        }
    }
}

/// `STATUS_LABEL` from `apps/web/src/search/sources.ts`; `None` keeps the wire
/// value as sent by the host.
pub(crate) fn status_key(status: &str) -> Option<&'static str> {
    match status {
        "connected" => Some("search.status.connected"),
        "pending" => Some("search.status.pending"),
        "needs_auth" => Some("search.status.needsAuth"),
        "failed" => Some("search.status.failed"),
        "disabled" => Some("search.status.disabled"),
        "available" => Some("search.status.available"),
        _ => None,
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(crate) enum GroupState {
    #[default]
    Ok,
    Failed,
    Disabled,
}

impl GroupState {
    fn from_str(value: Option<&str>) -> Self {
        match value {
            Some("ok") => Self::Ok,
            Some("failed") => Self::Failed,
            // SearchResults.tsx treats every other state as disabled.
            _ => Self::Disabled,
        }
    }
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub(crate) struct Hit {
    pub(crate) source: Source,
    pub(crate) id: String,
    pub(crate) title: String,
    pub(crate) snippet: Option<String>,
    pub(crate) session_id: Option<String>,
    pub(crate) message_id: Option<String>,
    pub(crate) archived: bool,
    pub(crate) path: Option<String>,
    pub(crate) url: Option<String>,
    pub(crate) provider: Option<String>,
    pub(crate) app: Option<String>,
    pub(crate) app_kind: Option<String>,
    pub(crate) status: Option<String>,
}

impl Hit {
    /// Stable focus key for `[data-search-result]` arrow-key navigation.
    pub(crate) fn focus_key(&self) -> String {
        format!("search-hit-{}-{}", self.source.as_str(), self.id)
    }
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub(crate) struct Group {
    pub(crate) source: Source,
    pub(crate) state: GroupState,
    pub(crate) hits: Vec<Hit>,
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub(crate) struct Response {
    pub(crate) query: String,
    pub(crate) available: Vec<Source>,
    pub(crate) groups: Vec<Group>,
}

impl Response {
    pub(crate) fn total(&self) -> usize {
        self.groups.iter().map(|g| g.hits.len()).sum()
    }

    /// React `showGroups`: all-ok-and-empty groups repeat nothing.
    pub(crate) fn show_groups(&self) -> bool {
        self.groups
            .iter()
            .any(|g| g.state != GroupState::Ok || !g.hits.is_empty())
    }
}

fn string(value: &Value, key: &str) -> Option<String> {
    value
        .get(key)
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .map(str::to_owned)
}

fn hit_from(value: &Value, group_source: Source) -> Option<Hit> {
    let source = string(value, "source")
        .and_then(|s| Source::from_str(&s))
        .unwrap_or(group_source);
    let id = string(value, "id")?;
    let title = string(value, "title").unwrap_or_default();
    let app_kind =
        string(value, "appKind").filter(|k| matches!(k.as_str(), "server" | "tool" | "skill"));
    Some(Hit {
        source,
        id,
        title,
        snippet: string(value, "snippet"),
        session_id: string(value, "sessionID"),
        message_id: string(value, "messageID"),
        archived: value.get("archived").and_then(Value::as_bool) == Some(true),
        path: string(value, "path"),
        url: string(value, "url"),
        provider: string(value, "provider"),
        app: string(value, "app"),
        app_kind,
        status: string(value, "status"),
    })
}

/// `GET /api/search` response normalization. Invalid roots return `None` so
/// the screen falls into its error state; malformed individual rows are skipped
/// and duplicate group sources keep the first group.
pub(crate) fn normalize(body: &str) -> Option<Response> {
    let root = rune_json::parse_owned(body).ok()?;
    if !matches!(root, Value::Object(_)) {
        return None;
    }
    let available = root
        .get("available")
        .and_then(Value::as_array)
        .map(|items| {
            let mut out = Vec::new();
            for item in items {
                if let Some(source) = item.as_str().and_then(Source::from_str)
                    && !out.contains(&source)
                {
                    out.push(source);
                }
            }
            out
        })
        .unwrap_or_default();
    let mut groups = Vec::new();
    for item in root.get("groups")?.as_array()? {
        let Some(source) = item
            .get("source")
            .and_then(Value::as_str)
            .and_then(Source::from_str)
        else {
            continue;
        };
        if groups.iter().any(|g: &Group| g.source == source) {
            continue;
        }
        let state = GroupState::from_str(item.get("state").and_then(Value::as_str));
        let hits = item
            .get("hits")
            .and_then(Value::as_array)
            .map(|rows| rows.iter().filter_map(|v| hit_from(v, source)).collect())
            .unwrap_or_default();
        groups.push(Group {
            source,
            state,
            hits,
        });
    }
    Some(Response {
        query: string(&root, "query").unwrap_or_default(),
        available,
        groups,
    })
}

/// Percent-decodes one query-parameter value (`+` is a space, like
/// `URLSearchParams`); invalid UTF-8 or incomplete escapes stay literal.
fn decode_param(raw: &str) -> String {
    let bytes = raw.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        match bytes[i] {
            b'+' => {
                out.push(b' ');
                i += 1;
            }
            b'%' if i + 2 < bytes.len()
                && let Some(hi) = (bytes[i + 1] as char).to_digit(16)
                && let Some(lo) = (bytes[i + 2] as char).to_digit(16) =>
            {
                out.push((hi * 16 + lo) as u8);
                i += 3;
            }
            byte => {
                out.push(byte);
                i += 1;
            }
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn encode_param(value: &str) -> String {
    let mut out = String::with_capacity(value.len());
    for byte in value.bytes() {
        if byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.' | b'~') {
            out.push(byte as char);
        } else if byte == b' ' {
            out.push('+');
        } else {
            out.push_str(&format!("%{byte:02X}"));
        }
    }
    out
}

/// Parses `q` and `scope` from a path or absolute URL; query/fragment are
/// ignored by the router but owned here for the search screen.
pub(crate) fn parse_query(url: &str) -> (Option<String>, Option<String>) {
    let tail = url.split_once('#').map_or(url, |(head, _)| head);
    let Some((_, query)) = tail.split_once('?') else {
        return (None, None);
    };
    let mut q = None;
    let mut scope = None;
    for pair in query.split('&').filter(|p| !p.is_empty()) {
        let (name, value) = pair.split_once('=').unwrap_or((pair, ""));
        let decoded = decode_param(value);
        match name {
            "q" => q = Some(decoded),
            "scope" => scope = Some(decoded),
            _ => {}
        }
    }
    (q, scope)
}

/// Canonical `/search` URL preserving the `scope` preset and the typed `q`
/// (deleting `q` when trimmed-empty), mirroring `SearchPage.setQuery`.
pub(crate) fn url_for(scope: Option<&str>, query: &str) -> String {
    let mut out = String::from("/search");
    if scope == Some("all") {
        out.push_str("?scope=all");
    }
    if !query.trim().is_empty() {
        out.push_str(if out.contains('?') { "&q=" } else { "?q=" });
        out.push_str(&encode_param(query));
    }
    out
}

/// Mirrors `useSearch.ts` request: trimmed query, canonical selected sources,
/// `limit: 20`.
pub(crate) fn search_request(query: &str, sources: &[Source]) -> FetchRequest {
    limited_request(query, sources, SEARCH_LIMIT)
}

pub(crate) fn limited_request(query: &str, sources: &[Source], limit: usize) -> FetchRequest {
    let names: Vec<&str> = sources.iter().map(|s| s.as_str()).collect();
    FetchRequest {
        method: "GET".into(),
        url: format!(
            "/api/search?q={}&sources={}&limit={}",
            encode_param(query.trim()),
            names.join(","),
            limit
        ),
        body: None,
    }
}

/// Mirrors `SearchPage.unarchive`: PATCH `/api/sessions/:id` with
/// `{"archived":false}` (one field at a time, as `api.setSessionFlags` does).
pub(crate) fn unarchive_request(session_id: &str) -> FetchRequest {
    FetchRequest {
        method: "PATCH".into(),
        url: format!("/api/sessions/{}", crate::chat_screen::encode(session_id)),
        body: Some(r#"{"archived":false}"#.into()),
    }
}
