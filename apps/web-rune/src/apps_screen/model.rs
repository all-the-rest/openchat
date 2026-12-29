//! Wire models of the Apps screen (M3-6a): the `/api/apps` list, the Google
//! status, a created server, a probe answer and the created-phase tool
//! preview. Parsing is fail-safe like the earlier screens: a malformed
//! identity (empty or duplicate server/tool name) fails the whole payload,
//! absent optional fields fall back the way the React renderers do, and
//! unknown status words stay raw host text. Skills are parsed by M3-6b.
use super::*;
use rune::rune_json::Value;
use std::collections::HashSet;

pub(super) fn is_sidecar(name: &str) -> bool {
    // Both name generations of the reserved Google sidecars (contracts
    // `GOOGLE_SIDECAR_NAMES`); host-owned regardless of any field.
    matches!(
        name,
        "gmail-mcp" | "calendar-mcp" | "openchat-gmail" | "openchat-calendar"
    )
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub(super) struct Server {
    pub name: String,
    pub label: String,
    pub status: String,
    pub error: Option<String>,
    pub managed_by: Option<String>,
}
impl Server {
    pub(super) fn user_managed(&self) -> bool {
        !is_sidecar(&self.name) && self.managed_by.as_deref() == Some("api")
    }
    pub(super) fn sidecar(&self) -> bool {
        is_sidecar(&self.name)
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) struct AppsData {
    pub available: bool,
    pub servers: Vec<Server>,
    pub skills: Vec<Skill>,
}

/// One workspace skill of the `/api/apps` answer (`AppSkill`). The host's
/// `path`/`content` stay upstream and are never read here.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub(super) struct Skill {
    pub id: String,
    pub name: String,
    pub description: Option<String>,
    pub autoinvoke: bool,
}

/// Parses one `skills` array. A malformed identity (missing/empty or
/// duplicate `id`) fails the whole payload, like server/tool names; a
/// missing `name` falls back to the id (React renders an empty title),
/// a non-bool `autoinvoke` reads false.
pub(super) fn skills_from(items: &[Value]) -> Option<Vec<Skill>> {
    let mut seen = HashSet::new();
    items
        .iter()
        .map(|item| {
            let id = item.get("id")?.as_str()?;
            if id.is_empty() || !seen.insert(id.to_owned()) {
                return None;
            }
            Some(Skill {
                name: item
                    .get("name")
                    .and_then(Value::as_str)
                    .map(str::to_owned)
                    .unwrap_or_else(|| id.to_owned()),
                description: item
                    .get("description")
                    .and_then(Value::as_str)
                    .filter(|text| !text.is_empty())
                    .map(str::to_owned),
                autoinvoke: item
                    .get("autoinvoke")
                    .and_then(Value::as_bool)
                    .unwrap_or(false),
                id: id.to_owned(),
            })
        })
        .collect()
}

/// Parses `GET /api/apps`. Mirrors the connectors screen's read of the same
/// payload, hardened per the memory precedent: duplicate names fail the
/// whole payload instead of rendering two rows with one React key. An
/// absent `servers` reads as empty; a present non-array fails. `available`
/// absent or non-bool reads as unavailable.
pub(super) fn apps_from(status: u16, body: &str) -> Option<AppsData> {
    if !(200..300).contains(&status) {
        return None;
    }
    let value = rune_json::parse_owned(body).ok()?;
    value.as_object()?;
    let mut seen = HashSet::new();
    let servers = match value.get("servers") {
        None => Vec::new(),
        Some(items) => items
            .as_array()?
            .iter()
            .map(|item| {
                let name = item.get("name")?.as_str()?;
                if name.is_empty() || !seen.insert(name.to_owned()) {
                    return None;
                }
                let label = item
                    .get("title")
                    .and_then(Value::as_str)
                    .filter(|t| !t.is_empty())
                    .map(str::to_owned)
                    .unwrap_or_else(|| name.to_owned());
                Some(Server {
                    name: name.to_owned(),
                    label,
                    status: item
                        .get("status")
                        .and_then(Value::as_str)
                        .unwrap_or_default()
                        .to_owned(),
                    error: item.get("error").and_then(Value::as_str).map(str::to_owned),
                    managed_by: item
                        .get("managedBy")
                        .and_then(Value::as_str)
                        .map(str::to_owned),
                })
            })
            .collect::<Option<Vec<_>>>()?,
    };
    let skills = match value.get("skills") {
        None => Vec::new(),
        Some(items) => skills_from(items.as_array()?)?,
    };
    let available = value
        .get("available")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    Some(AppsData {
        available,
        servers,
        skills,
    })
}

/// One tool policy row of `GET /api/apps/{name}/tools` (`McpToolPolicy`).
/// `mode` keeps the host's raw word (unknown words render honestly);
/// `input_schema` is the host-sanitized schema value, kept verbatim for
/// the run-form parser and the diff's schema-text comparison.
#[derive(Clone, Debug, PartialEq)]
pub(super) struct ToolPolicy {
    pub name: String,
    pub description: String,
    pub classification: String,
    pub enabled: bool,
    pub mode: String,
    pub pending: bool,
    pub fingerprint: Option<String>,
    pub approved_description: Option<String>,
    pub approved_classification: Option<String>,
    pub input_schema: Option<Value>,
}

#[derive(Clone, Debug, PartialEq)]
pub(super) struct ToolsDetail {
    pub tools: Vec<ToolPolicy>,
}

fn tool_policy_from(item: &Value) -> Option<ToolPolicy> {
    let name = item.get("name")?.as_str()?;
    if name.is_empty() {
        return None;
    }
    Some(ToolPolicy {
        name: name.to_owned(),
        description: item
            .get("description")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_owned(),
        classification: item
            .get("classification")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_owned(),
        enabled: item
            .get("enabled")
            .and_then(Value::as_bool)
            .unwrap_or(false),
        mode: item
            .get("mode")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_owned(),
        pending: item
            .get("pending")
            .and_then(Value::as_bool)
            .unwrap_or(false),
        fingerprint: item
            .get("fingerprint")
            .and_then(Value::as_str)
            .map(str::to_owned),
        approved_description: item
            .get("approvedDescription")
            .and_then(Value::as_str)
            .map(str::to_owned),
        approved_classification: item
            .get("approvedClassification")
            .and_then(Value::as_str)
            .map(str::to_owned),
        input_schema: item.get("inputSchema").cloned(),
    })
}

/// Parses one server detail answer. A malformed entry (no usable name)
/// or a duplicate tool name fails the whole read: the panel then shows
/// its honest failed state instead of a partial invention.
pub(super) fn tools_detail_from(status: u16, body: &str) -> Option<ToolsDetail> {
    if !(200..300).contains(&status) {
        return None;
    }
    let value = rune_json::parse_owned(body).ok()?;
    value.as_object()?;
    let mut seen = HashSet::new();
    let tools = value
        .get("tools")?
        .as_array()?
        .iter()
        .map(|item| {
            let tool = tool_policy_from(item)?;
            if !seen.insert(tool.name.clone()) {
                return None;
            }
            Some(tool)
        })
        .collect::<Option<Vec<_>>>()?;
    Some(ToolsDetail { tools })
}

/// Parses one refreshed policy row (`PATCH .../tools/{tool}` answers the
/// row itself, not the whole detail).
pub(super) fn tool_policy_row_from(status: u16, body: &str) -> Option<ToolPolicy> {
    if !(200..300).contains(&status) {
        return None;
    }
    let value = rune_json::parse_owned(body).ok()?;
    tool_policy_from(&value)
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum GoogleState {
    Disconnected,
    Connected,
    NeedsAuth,
    NotConfigured,
}
impl GoogleState {
    pub(super) fn parse(word: &str) -> Option<Self> {
        Some(match word {
            "disconnected" => Self::Disconnected,
            "connected" => Self::Connected,
            "needs_auth" => Self::NeedsAuth,
            "not_configured" => Self::NotConfigured,
            _ => return None,
        })
    }
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub(super) struct GoogleStatus {
    pub state: GoogleState,
    pub account: Option<String>,
    pub scopes: Vec<String>,
    pub desktop_import: bool,
    pub desktop_missing: bool,
}
impl Default for GoogleState {
    fn default() -> Self {
        Self::Disconnected
    }
}

/// Parses `GET /api/auth/google/status` on a 2xx answer. A non-canonical
/// `state` word is an error outcome, never a guessed state (connectors
/// precedent). Duplicate scopes collapse to their first occurrence.
pub(super) fn google_from(status: u16, body: &str) -> Option<GoogleStatus> {
    if !(200..300).contains(&status) {
        return None;
    }
    let value = rune_json::parse_owned(body).ok()?;
    let state = GoogleState::parse(value.get("state")?.as_str()?)?;
    let account = match value.get("account") {
        None | Some(Value::Null) => None,
        Some(Value::String(text)) => Some(text.clone()),
        Some(_) => return None,
    };
    let mut seen = HashSet::new();
    let scopes = match value.get("scopes") {
        None | Some(Value::Null) => Vec::new(),
        Some(items) => items
            .as_array()?
            .iter()
            .map(|item| item.as_str().map(str::to_owned))
            .collect::<Option<Vec<_>>>()?
            .into_iter()
            .filter(|scope| seen.insert(scope.clone()))
            .collect(),
    };
    let desktop_missing = value
        .get("configuration")
        .and_then(|c| c.get("missingClient"))
        .and_then(Value::as_str)
        == Some("desktop");
    Some(GoogleStatus {
        state,
        account,
        scopes,
        desktop_import: value.get("recovery").and_then(Value::as_str) == Some("desktop_import"),
        desktop_missing,
    })
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) struct Created {
    pub name: String,
    pub status: String,
}

pub(super) fn created_from(status: u16, body: &str) -> Option<Created> {
    if !(200..300).contains(&status) {
        return None;
    }
    let value = rune_json::parse_owned(body).ok()?;
    let name = value.get("name")?.as_str()?;
    if name.is_empty() {
        return None;
    }
    Some(Created {
        name: name.to_owned(),
        status: value.get("status")?.as_str()?.to_owned(),
    })
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub(super) struct Probe {
    pub status: String,
    pub error: Option<String>,
    pub tools: Vec<String>,
}

/// Parses a test/reconnect answer on 2xx. `tools` keeps only string entries
/// (the probe names are a preview fallback, never rendered from raw text
/// beyond plain names); a non-object body fails the probe.
pub(super) fn probe_from(status: u16, body: &str) -> Option<Probe> {
    if !(200..300).contains(&status) {
        return None;
    }
    let value = rune_json::parse_owned(body).ok()?;
    value.as_object()?;
    let tools = value
        .get("tools")
        .and_then(Value::as_array)
        .map(|items| {
            items
                .iter()
                .filter_map(|item| item.as_str().map(str::to_owned))
                .collect()
        })
        .unwrap_or_default();
    Some(Probe {
        status: value.get("status")?.as_str()?.to_owned(),
        error: value
            .get("error")
            .and_then(Value::as_str)
            .map(str::to_owned),
        tools,
    })
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) struct ToolPreview {
    pub name: String,
    pub classification: String,
}

/// Parses the created-phase preview read (`GET /api/apps/{name}/tools`):
/// one fail-safe inventory, duplicates collapsed to the first entry. A
/// malformed entry (no usable name) fails the whole read so the preview
/// shows its honest failed state instead of a partial invention.
pub(super) fn tools_from(status: u16, body: &str) -> Option<Vec<ToolPreview>> {
    if !(200..300).contains(&status) {
        return None;
    }
    let value = rune_json::parse_owned(body).ok()?;
    let mut seen = HashSet::new();
    value
        .get("tools")?
        .as_array()?
        .iter()
        .map(|item| {
            let name = item.get("name")?.as_str()?;
            if name.is_empty() || !seen.insert(name.to_owned()) {
                return Some(None);
            }
            Some(Some(ToolPreview {
                name: name.to_owned(),
                classification: item
                    .get("classification")
                    .and_then(Value::as_str)
                    .unwrap_or_default()
                    .to_owned(),
            }))
        })
        .collect::<Option<Vec<_>>>()
        .map(|rows| rows.into_iter().flatten().collect())
}

/// Human-readable labels for the locked Google scopes (#87 decision 7);
/// both the short names and the full URLs map to the same copy. Unknown
/// scopes render as the host sent them.
pub(super) fn scope_key(scope: &str) -> Option<&'static str> {
    Some(match scope {
        "gmail.modify" | "https://www.googleapis.com/auth/gmail.modify" => {
            "apps.google.scope.gmailModify"
        }
        "calendar.events" | "https://www.googleapis.com/auth/calendar.events" => {
            "apps.google.scope.calendarEvents"
        }
        "calendar.calendarlist.readonly"
        | "https://www.googleapis.com/auth/calendar.calendarlist.readonly" => {
            "apps.google.scope.calendarList"
        }
        _ => return None,
    })
}

/// Which connect/disconnect action the host API offers for a status
/// (`ServerList.actionFor`): a user-added `disabled` row may connect.
pub(super) fn action_for(status: &str, user_managed: bool) -> Option<ServerAction> {
    match status {
        "connected" | "pending" => Some(ServerAction::Disconnect),
        "failed" | "needs_auth" => Some(ServerAction::Connect),
        "disabled" if user_managed => Some(ServerAction::Connect),
        _ => None,
    }
}

/// The host status vocabulary (`search/sources.STATUS_LABEL`); unknown
/// values stay as the host sent them.
pub(super) fn status_key(status: &str) -> Option<&'static str> {
    Some(match status {
        "connected" => "search.status.connected",
        "pending" => "search.status.pending",
        "needs_auth" => "search.status.needsAuth",
        "failed" => "search.status.failed",
        "disabled" => "search.status.disabled",
        "available" => "search.status.available",
        _ => return None,
    })
}

pub(super) fn encode(value: &str) -> String {
    crate::chat_screen::encode(value)
}

pub(super) fn app_path(name: &str) -> String {
    format!("/api/apps/{}", encode(name))
}

/// `URLSearchParams` decoding for one query component: `%XX` bytes and
/// `+` as space, lossy UTF-8 — so `%67oogle` reads as the `google` key
/// and `%63onnected` as its value, exactly as the browser parses them.
fn percent_decode(component: &str) -> String {
    let bytes = component.as_bytes();
    let mut out: Vec<u8> = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        match bytes[i] {
            b'%' if i + 2 < bytes.len() => {
                let hex = |at: usize| (bytes[at] as char).to_digit(16);
                match (hex(i + 1), hex(i + 2)) {
                    (Some(hi), Some(lo)) => {
                        out.push((hi * 16 + lo) as u8);
                        i += 3;
                    }
                    _ => {
                        out.push(b'%');
                        i += 1;
                    }
                }
            }
            b'+' => {
                out.push(b' ');
                i += 1;
            }
            byte => {
                out.push(byte);
                i += 1;
            }
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

pub(super) fn query_pairs(url: &str) -> Option<Vec<(String, String)>> {
    let query = url.split_once('#').map_or(url, |(head, _)| head);
    let query = query.split_once('?')?.1;
    if query.is_empty() {
        return Some(Vec::new());
    }
    Some(
        query
            .split('&')
            .map(|pair| match pair.split_once('=') {
                Some((key, value)) => (percent_decode(key), percent_decode(value)),
                None => (percent_decode(pair), String::new()),
            })
            .collect(),
    )
}

/// `/apps?google=…&code=…` minus the callback pair, preserving every
/// other param and the hash (React `useGoogleCallbackNotice`).
pub(super) fn url_without(url: &str, drop: &[&str]) -> String {
    let (head, hash) = match url.split_once('#') {
        Some((head, hash)) => (head, Some(hash)),
        None => (url, None),
    };
    let (path, query) = match head.split_once('?') {
        Some((path, query)) => (path, query),
        None => return url.to_owned(),
    };
    let kept: Vec<&str> = query
        .split('&')
        .filter(|pair| {
            // Compare decoded (URLSearchParams) but keep kept pairs
            // byte-faithful: `%31` stays `%31`, only the drop test decodes.
            let key = percent_decode(pair.split('=').next().unwrap_or(""));
            !pair.is_empty() && !drop.iter().any(|dropped| *dropped == key)
        })
        .collect();
    let mut out = path.to_owned();
    if !kept.is_empty() {
        out.push('?');
        out.push_str(&kept.join("&"));
    }
    if let Some(hash) = hash {
        out.push('#');
        out.push_str(hash);
    }
    out
}
