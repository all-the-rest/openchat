//! Tolerant transcript model for the chat read core (M2-1).
//!
//! Shapes mirror `packages/contracts/src/transcript.ts` and the BFF reads in
//! `apps/web/src/api/client.ts` / `documents.ts`, parsed tolerantly the way
//! `apps/web/src/state/parts.ts` reads snapshots: one bad message or part
//! never fails the whole transcript, unknown roles are skipped (the host
//! sends only user/assistant/system), unknown part types are kept as an
//! explicit fallback, and duplicate message ids keep the first copy.

use rune::rune_json::{self, Value};
use std::collections::{HashMap, HashSet};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Role {
    User,
    Assistant,
    System,
}

impl Role {
    pub fn as_str(self) -> &'static str {
        match self {
            Role::User => "user",
            Role::Assistant => "assistant",
            Role::System => "system",
        }
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum MessageStatus {
    Streaming,
    #[default]
    Complete,
    Stopped,
    Error,
    Unknown,
}

#[derive(Clone, Debug, PartialEq)]
pub struct DocumentSummary {
    pub document_id: String,
    pub version_id: String,
    pub version: u64,
    pub kind: String,
}

#[derive(Clone, Debug, PartialEq)]
pub enum ChatPart {
    Text {
        id: String,
        text: String,
    },
    Reasoning {
        id: String,
        text: String,
    },
    Tool {
        id: String,
        call_id: String,
        name: String,
        status: String,
        input: Option<String>,
        output: Option<String>,
        error: Option<String>,
        started_at: Option<f64>,
        ended_at: Option<f64>,
    },
    Error {
        id: String,
        message: String,
        code: Option<String>,
        retryable: bool,
    },
    Artifact {
        id: String,
        artifact_id: String,
        title: String,
        mime: Option<String>,
        document: Option<DocumentSummary>,
    },
    #[allow(dead_code)]
    Unknown {
        id: String,
        type_name: String,
    },
}

impl ChatPart {
    pub fn id(&self) -> &str {
        match self {
            ChatPart::Text { id, .. }
            | ChatPart::Reasoning { id, .. }
            | ChatPart::Tool { id, .. }
            | ChatPart::Error { id, .. }
            | ChatPart::Artifact { id, .. }
            | ChatPart::Unknown { id, .. } => id,
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct ChatMessage {
    pub id: String,
    pub session_id: String,
    pub role: Role,
    pub parts: Vec<ChatPart>,
    pub created: Option<f64>,
    pub status: MessageStatus,
    pub usage: Option<TokenUsage>,
}

pub(super) fn text<'a>(value: &'a Value, key: &str) -> Option<&'a str> {
    value.get(key).and_then(Value::as_str)
}

pub(super) fn non_empty<'a>(value: &'a Value, key: &str) -> Option<&'a str> {
    text(value, key).filter(|s| !s.is_empty())
}

fn positive_int(value: &Value, key: &str) -> Option<u64> {
    let n = value.get(key).and_then(Value::as_f64)?;
    (n.is_finite() && n.fract() == 0.0 && n > 0.0 && n <= 9_007_199_254_740_991.0)
        .then_some(n as u64)
}

const DOCUMENT_KINDS: [&str; 3] = ["html-email", "markdown", "text"];

fn document_summary(value: Option<&Value>) -> Option<DocumentSummary> {
    let raw = value?;
    let kind = text(raw, "kind")?;
    if !DOCUMENT_KINDS.contains(&kind) {
        return None;
    }
    Some(DocumentSummary {
        document_id: non_empty(raw, "documentID")?.into(),
        version_id: non_empty(raw, "versionID")?.into(),
        version: positive_int(raw, "version")?,
        kind: kind.into(),
    })
}

fn part_from(value: &Value) -> Option<ChatPart> {
    let id = non_empty(value, "id")?.to_owned();
    match text(value, "type")? {
        "text" => Some(ChatPart::Text {
            id,
            text: text(value, "text").unwrap_or_default().into(),
        }),
        "reasoning" => Some(ChatPart::Reasoning {
            id,
            text: text(value, "text").unwrap_or_default().into(),
        }),
        "tool" => {
            let name = non_empty(value, "name")?.to_owned();
            let opt = |key: &str| text(value, key).map(str::to_owned);
            Some(ChatPart::Tool {
                call_id: text(value, "callID")
                    .map(str::to_owned)
                    .unwrap_or_else(|| id.clone()),
                id,
                name,
                status: text(value, "status").unwrap_or_default().into(),
                input: opt("input"),
                output: opt("output"),
                error: opt("error"),
                started_at: number(value, "startedAt"),
                ended_at: number(value, "endedAt"),
            })
        }
        "error" => Some(ChatPart::Error {
            id,
            message: text(value, "message").unwrap_or_default().into(),
            code: text(value, "code").map(str::to_owned),
            retryable: value
                .get("retryable")
                .and_then(Value::as_bool)
                .unwrap_or(false),
        }),
        "artifact" => artifact_part_from_live(value),
        other => Some(ChatPart::Unknown {
            id,
            type_name: other.into(),
        }),
    }
}

pub(super) fn message_from(value: &Value) -> Option<ChatMessage> {
    let role = match text(value, "role")? {
        "user" => Role::User,
        "assistant" => Role::Assistant,
        "system" => Role::System,
        _ => return None,
    };
    Some(ChatMessage {
        id: non_empty(value, "id")?.into(),
        session_id: text(value, "sessionID").unwrap_or_default().into(),
        role,
        parts: value
            .get("parts")
            .and_then(Value::as_array)
            .map(|items| items.iter().filter_map(part_from).collect())
            .unwrap_or_default(),
        created: value
            .get("created")
            .and_then(Value::as_f64)
            .filter(|n| n.is_finite()),
        usage: value.get("usage").and_then(token_usage_from),
        status: match text(value, "status") {
            Some("streaming") => MessageStatus::Streaming,
            Some("complete") => MessageStatus::Complete,
            Some("stopped") => MessageStatus::Stopped,
            Some("error") => MessageStatus::Error,
            _ => MessageStatus::Unknown,
        },
    })
}

/// `GET /api/sessions/:id/messages`: a bare array or a `{messages}` envelope.
/// A non-2xx status, unparseable body or wrong envelope fails the load; bad
/// items inside a sound envelope are skipped one by one.
pub fn messages_from(status: u16, body: &str) -> Option<Vec<ChatMessage>> {
    if !(200..300).contains(&status) {
        return None;
    }
    let value = rune_json::parse_owned(body).ok()?;
    let items = value
        .as_array()
        .or_else(|| value.get("messages")?.as_array())?;
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    for item in items {
        if let Some(message) = message_from(item)
            && seen.insert(message.id.clone())
        {
            out.push(message);
        }
    }
    Some(out)
}

/// One durable document version row (`DocumentVersionResponse`). Only the
/// fields the merge reads are kept; the signed `url` is never retained.
#[derive(Clone, Debug, PartialEq)]
pub struct DocumentVersion {
    pub version_id: String,
    pub document_id: String,
    pub content_id: String,
    pub title: String,
    pub mime: Option<String>,
    pub version: u64,
    pub kind: String,
    pub session_id: Option<String>,
    pub message_id: Option<String>,
}

fn version_from(value: &Value) -> Option<DocumentVersion> {
    let kind = text(value, "kind")?;
    if !DOCUMENT_KINDS.contains(&kind) {
        return None;
    }
    Some(DocumentVersion {
        version_id: non_empty(value, "versionID")?.into(),
        document_id: non_empty(value, "documentID")?.into(),
        content_id: text(value, "contentID")?.into(),
        title: text(value, "title")?.into(),
        mime: text(value, "mime").map(str::to_owned),
        version: positive_int(value, "version")?,
        kind: kind.into(),
        session_id: text(value, "sessionID")
            .filter(|s| !s.is_empty())
            .map(str::to_owned),
        message_id: text(value, "messageID")
            .filter(|s| !s.is_empty())
            .map(str::to_owned),
    })
}

/// `GET /api/artifacts/documents?sessionID=…`: best-effort by contract, so
/// every failure (status, shape, a bad row) degrades to "no versions" or to
/// the surviving rows instead of failing the transcript.
pub fn document_versions_from(status: u16, body: &str) -> Vec<DocumentVersion> {
    if !(200..300).contains(&status) {
        return Vec::new();
    }
    let Ok(value) = rune_json::parse_owned(body) else {
        return Vec::new();
    };
    let Some(items) = value
        .as_array()
        .or_else(|| value.get("versions").and_then(Value::as_array))
    else {
        return Vec::new();
    };
    items.iter().filter_map(version_from).collect()
}

fn document_part(version: &DocumentVersion) -> ChatPart {
    ChatPart::Artifact {
        id: format!("artifact-{}", version.version_id),
        artifact_id: version.content_id.clone(),
        title: version.title.clone(),
        mime: version.mime.clone(),
        document: Some(DocumentSummary {
            document_id: version.document_id.clone(),
            version_id: version.version_id.clone(),
            version: version.version,
            kind: version.kind.clone(),
        }),
    }
}

/// Adds document-version parts a snapshot may have missed (mirrors React's
/// `mergeDocumentParts`): existing parts are never replaced, versions arrive
/// newest first so each message receives them oldest first, and parts whose
/// version id (as `artifact-<versionID>`) is already present are not doubled.
pub fn merge_document_parts(
    mut messages: Vec<ChatMessage>,
    versions: &[DocumentVersion],
) -> Vec<ChatMessage> {
    if versions.is_empty() {
        return messages;
    }
    let mut by_message: HashMap<(String, String), Vec<ChatPart>> = HashMap::new();
    for version in versions {
        if let (Some(session), Some(message)) = (&version.session_id, &version.message_id) {
            by_message
                .entry((session.clone(), message.clone()))
                .or_default()
                .push(document_part(version));
        }
    }
    if by_message.is_empty() {
        return messages;
    }
    for message in &mut messages {
        let Some(parts) = by_message.remove(&(message.session_id.clone(), message.id.clone()))
        else {
            continue;
        };
        let mut known: HashSet<String> = message.parts.iter().map(|p| p.id().to_owned()).collect();
        let fresh: Vec<ChatPart> = parts
            .into_iter()
            .rev()
            .filter(|part| known.insert(part.id().to_owned()))
            .collect();
        message.parts.extend(fresh);
    }
    messages
}

/// `GET /api/sessions`: the title of one session, best-effort. `None` covers
/// every failure and simply leaves the heading at its fallback.
pub fn session_title_from(status: u16, body: &str, session_id: &str) -> Option<String> {
    if !(200..300).contains(&status) || session_id.is_empty() {
        return None;
    }
    let value = rune_json::parse_owned(body).ok()?;
    let items = value
        .as_array()
        .or_else(|| value.get("sessions")?.as_array())?;
    items
        .iter()
        .find(|item| text(item, "id") == Some(session_id))
        .and_then(|item| non_empty(item, "title"))
        .map(str::to_owned)
}

// Match encodeURIComponent's unescaped set; encode UTF-8 bytes, not scalars.
pub(crate) fn encode(value: &str) -> String {
    use std::fmt::Write;
    let mut out = String::with_capacity(value.len());
    for b in value.bytes() {
        if b.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&b) {
            out.push(char::from(b));
        } else {
            write!(out, "%{b:02X}").unwrap();
        }
    }
    out
}

#[cfg(any(test, target_arch = "wasm32"))]
pub(crate) fn messages_url(session_id: &str) -> String {
    format!("/api/sessions/{}/messages", encode(session_id))
}

#[cfg(any(test, target_arch = "wasm32"))]
pub(crate) fn page_url(session_id: &str, limit: u32, before: Option<&str>) -> String {
    let mut url = format!("{}/page?limit={limit}", messages_url(session_id));
    if let Some(cursor) = before {
        url.push_str("&before=");
        url.push_str(&encode(cursor));
    }
    url
}

#[cfg(any(test, target_arch = "wasm32"))]
pub(crate) fn documents_url(session_id: &str) -> String {
    format!("/api/artifacts/documents?sessionID={}", encode(session_id))
}

pub(super) fn artifact_with_id(value: &Value, id_key: &str) -> Option<ChatPart> {
    Some(ChatPart::Artifact {
        id: non_empty(value, id_key)?.into(),
        artifact_id: text(value, "artifactID")?.into(),
        title: text(value, "title")?.into(),
        mime: text(value, "mime").map(str::to_owned),
        document: document_summary(value.get("document")),
    })
}

pub fn artifact_part_from_live(value: &Value) -> Option<ChatPart> {
    artifact_with_id(value, "id")
}

pub fn tool_part_from(value: &Value) -> Option<ChatPart> {
    if text(value, "type") != Some("tool")
        || !matches!(
            text(value, "status")?,
            "queued" | "running" | "success" | "error"
        )
    {
        return None;
    }
    part_from(value)
}

pub fn snapshot_part_from(value: &Value) -> Option<ChatPart> {
    match text(value, "type")? {
        "tool" => tool_part_from(value),
        "text" | "reasoning" | "artifact" | "error" => part_from(value),
        _ => None,
    }
}

pub fn message_text(message: &ChatMessage) -> String {
    message
        .parts
        .iter()
        .filter_map(|p| match p {
            ChatPart::Text { text, .. } => Some(text.as_str()),
            _ => None,
        })
        .collect::<Vec<_>>()
        .join("\n\n")
}

pub(super) fn number(value: &Value, key: &str) -> Option<f64> {
    value.get(key)?.as_f64().filter(|n| n.is_finite())
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct TokenUsage {
    pub input: f64,
    pub output: f64,
    pub reasoning: f64,
    pub cache_read: f64,
    pub cache_write: f64,
}

pub fn token_usage_from(value: &Value) -> Option<TokenUsage> {
    let cache = value.get("cache")?;
    Some(TokenUsage {
        input: number(value, "input")?,
        output: number(value, "output")?,
        reasoning: number(value, "reasoning")?,
        cache_read: number(cache, "read")?,
        cache_write: number(cache, "write")?,
    })
}

pub fn last_message_usage(messages: &[ChatMessage]) -> Option<TokenUsage> {
    messages.iter().rev().find_map(|m| m.usage)
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum InboxKind {
    User,
    Synthetic,
    Compaction,
    Move,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum InboxDelivery {
    Steer,
    Queue,
}
#[derive(Clone, Debug, PartialEq)]
pub struct InboxEntry {
    pub id: String,
    pub session_id: String,
    pub kind: InboxKind,
    pub delivery: InboxDelivery,
    pub text: String,
    pub created: f64,
}
pub(super) fn delivery_from(value: &Value) -> Option<InboxDelivery> {
    match text(value, "delivery")? {
        "steer" => Some(InboxDelivery::Steer),
        "queue" => Some(InboxDelivery::Queue),
        _ => None,
    }
}
pub(super) fn inbox_entry(value: &Value, id: &str, created: f64) -> Option<InboxEntry> {
    Some(InboxEntry {
        id: id.into(),
        session_id: non_empty(value, "sessionID")?.into(),
        kind: match text(value, "kind")? {
            "user" => InboxKind::User,
            "synthetic" => InboxKind::Synthetic,
            "compaction" => InboxKind::Compaction,
            "move" => InboxKind::Move,
            _ => return None,
        },
        delivery: delivery_from(value)?,
        text: text(value, "text").unwrap_or_default().into(),
        created: number(value, "created").unwrap_or(created),
    })
}

pub fn inbox_from(status: u16, body: &str) -> Vec<InboxEntry> {
    if !(200..300).contains(&status) {
        return vec![];
    }
    let Ok(value) = rune_json::parse_owned(body) else {
        return vec![];
    };
    let Some(items) = value
        .as_array()
        .or_else(|| value.get("entries")?.as_array())
    else {
        return vec![];
    };
    items
        .iter()
        .filter_map(|v| inbox_entry(v, non_empty(v, "id")?, 0.0))
        .collect()
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum CompactionReason {
    Auto,
    Manual,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum CompactionStatus {
    Started,
    Ended,
    Failed,
}
#[derive(Clone, Debug, PartialEq)]
pub struct CompactionNotice {
    pub id: String,
    pub session_id: String,
    pub reason: CompactionReason,
    pub status: CompactionStatus,
    pub summary: Option<String>,
    pub error: Option<String>,
    pub created: f64,
}
