//! Deterministic reducers over parsed envelopes. The subscriber must guard the
//! active session before calling these; no transport or global locale state here.
use super::model::*;
use crate::i18n::{key, locale_index, text_in};
use rune::rune_json::Value;
use std::collections::{HashMap, HashSet};

fn suffix(env: &Value) -> String {
    non_empty(env, "id")
        .map(str::to_owned)
        .unwrap_or_else(|| number(env, "created").unwrap_or_default().to_string())
}
fn shell(id: &str, env: &Value, data: &Value) -> ChatMessage {
    ChatMessage {
        id: id.into(),
        session_id: text(data, "sessionID").unwrap_or_default().into(),
        role: Role::Assistant,
        parts: vec![],
        created: number(env, "created"),
        status: MessageStatus::Streaming,
        usage: None,
    }
}
fn ensure<'a>(
    messages: &'a mut Vec<ChatMessage>,
    id: &str,
    env: &Value,
    data: &Value,
) -> &'a mut ChatMessage {
    if let Some(i) = messages.iter().position(|m| m.id == id) {
        return &mut messages[i];
    }
    messages.push(shell(id, env, data));
    messages.last_mut().unwrap()
}
fn target(messages: &[ChatMessage], id: Option<&str>) -> Option<usize> {
    id.and_then(|id| messages.iter().position(|m| m.id == id))
        .or_else(|| {
            messages
                .iter()
                .rposition(|m| m.status == MessageStatus::Streaming)
        })
}
fn delta(messages: &mut Vec<ChatMessage>, env: &Value, data: &Value, reasoning: bool) {
    let Some(mid) = text(data, "messageID")
        .or_else(|| text(data, "assistantMessageID"))
        .filter(|id| !id.is_empty())
    else {
        return;
    };
    let Some(chunk) = non_empty(data, "delta") else {
        return;
    };
    let kind = if reasoning { "reasoning" } else { "text" };
    let id = text(data, "partID")
        .map(str::to_owned)
        .unwrap_or_else(|| format!("{kind}-{}", number(data, "ordinal").unwrap_or_default()));
    let parts = &mut ensure(messages, mid, env, data).parts;
    for part in parts.iter_mut() {
        match part {
            ChatPart::Reasoning { id: p, text } if reasoning && *p == id => {
                text.push_str(chunk);
                return;
            }
            ChatPart::Text { id: p, text } if !reasoning && *p == id => {
                text.push_str(chunk);
                return;
            }
            _ => {}
        }
    }
    let text = chunk.into();
    parts.push(if reasoning {
        ChatPart::Reasoning { id, text }
    } else {
        ChatPart::Text { id, text }
    });
}
pub fn merge_snapshot_parts(
    parts: &mut Vec<ChatPart>,
    snapshot: impl IntoIterator<Item = ChatPart>,
) {
    for mut part in snapshot {
        if let Some(old) = parts.iter_mut().find(|p| p.id() == part.id()) {
            if let (
                ChatPart::Tool {
                    started_at,
                    ended_at,
                    ..
                },
                ChatPart::Tool {
                    started_at: start,
                    ended_at: end,
                    ..
                },
            ) = (&mut part, &*old)
            {
                *started_at = started_at.or(*start);
                *ended_at = ended_at.or(*end);
            }
            *old = part;
        } else {
            parts.push(part);
        }
    }
}

#[cfg(any(test, target_arch = "wasm32"))]
pub(super) struct PendingTerminal {
    id: Option<String>,
    completion: Option<Value>,
}

#[cfg(any(test, target_arch = "wasm32"))]
impl PendingTerminal {
    pub(super) fn unresolved(messages: &[ChatMessage], kind: &str, data: &Value) -> Option<Self> {
        let completed = match kind {
            "session.message.completed" => true,
            "session.interrupted" => false,
            _ => return None,
        };
        let id = non_empty(data, "messageID").or_else(|| non_empty(data.get("message")?, "id"));
        if messages
            .iter()
            .any(|m| id.map_or(m.status == MessageStatus::Streaming, |id| m.id == id))
        {
            return None;
        }
        Some(Self {
            id: id.map(str::to_owned),
            completion: completed.then(|| data.clone()),
        })
    }

    pub(super) fn resolve(self, messages: &mut [ChatMessage]) {
        // Never retarget an explicit miss to a different run, or a later local send.
        let Some(message) = messages.iter_mut().rev().find(|m| {
            m.status == MessageStatus::Streaming && self.id.as_ref().is_none_or(|id| id == &m.id)
        }) else {
            return;
        };
        if let Some(data) = self.completion {
            complete(std::slice::from_mut(message), &data);
        } else {
            message.status = MessageStatus::Stopped;
        }
    }
}

fn complete(messages: &mut [ChatMessage], data: &Value) {
    let snapshot = data.get("message");
    let id = non_empty(data, "messageID").or_else(|| non_empty(snapshot?, "id"));
    let Some(i) = target(messages, id) else {
        return;
    };
    let message = &mut messages[i];
    message.status = match non_empty(data, "status").or_else(|| text(snapshot?, "status")) {
        Some("stopped") => MessageStatus::Stopped,
        Some("error") => MessageStatus::Error,
        _ => MessageStatus::Complete,
    };
    if let Some(parts) = snapshot.and_then(|v| v.get("parts")?.as_array()) {
        merge_snapshot_parts(
            &mut message.parts,
            parts.iter().filter_map(snapshot_part_from),
        );
    }
}
fn error(messages: &mut Vec<ChatMessage>, env: &Value, data: &Value) {
    let mid = text(data, "messageID");
    let id = format!("error-{}", suffix(env));
    // Unlike completion, an explicit ID miss skips the streaming fallback.
    let index = match mid {
        Some(mid) if !mid.is_empty() => messages.iter().position(|m| m.id == mid),
        _ => messages
            .iter()
            .rposition(|m| m.status == MessageStatus::Streaming),
    }
    .or_else(|| messages.iter().rposition(|m| m.role == Role::Assistant));
    let message = match index {
        Some(i) => &mut messages[i],
        None => {
            messages.push(shell(mid.unwrap_or(&id), env, data));
            messages.last_mut().unwrap()
        }
    };
    if message.parts.iter().any(|p| p.id() == id) {
        return;
    }
    message.status = MessageStatus::Error;
    if !message
        .parts
        .iter()
        .any(|p| matches!(p, ChatPart::Error { .. }))
    {
        message.parts.push(ChatPart::Error {
            id,
            message: text(data, "message").unwrap_or_default().into(),
            code: non_empty(data, "code").map(str::to_owned),
            retryable: data
                .get("retryable")
                .and_then(Value::as_bool)
                .unwrap_or(false),
        });
    }
}
fn fallback(messages: &mut Vec<ChatMessage>, env: &Value, data: &Value, locale: &str) {
    let suffix = suffix(env);
    let id = format!("fallback-{suffix}");
    if messages.iter().any(|m| m.id == id) {
        return;
    }
    let locale = locale_index(locale);
    let text = match data.get("to").and_then(|v| non_empty(v, "modelID")) {
        Some(model) => {
            text_in(locale, const { key("chat.fallback.notice") }).replace("{model}", model)
        }
        None => text_in(locale, const { key("chat.fallback.notice.plain") }).into(),
    };
    messages.push(ChatMessage {
        role: Role::System,
        status: MessageStatus::Complete,
        parts: vec![ChatPart::Text {
            id: format!("fallback-notice-{suffix}"),
            text,
        }],
        ..shell(&id, env, data)
    });
}

pub fn apply_message_event(messages: &mut Vec<ChatMessage>, env: &Value, locale: &str) {
    let (Some(kind), Some(data)) = (text(env, "type"), env.get("data")) else {
        return;
    };
    let mid = non_empty(data, "messageID");
    match kind {
        "session.text.delta" | "session.reasoning.delta" => {
            delta(messages, env, data, kind == "session.reasoning.delta")
        }
        "session.tool.updated" => {
            let (Some(mid), Some(part)) = (mid, data.get("part").and_then(tool_part_from)) else {
                return;
            };
            let parts = &mut ensure(messages, mid, env, data).parts;
            if let Some(old) = parts.iter_mut().find(|p| p.id() == part.id()) {
                *old = part;
            } else {
                parts.push(part);
            }
        }
        "session.artifact" => {
            let part = match data.get("part") {
                Some(v) => artifact_part_from_live(v),
                None => artifact_with_id(data, "partID"),
            };
            let (Some(mid), Some(part)) = (mid, part) else {
                return;
            };
            let parts = &mut ensure(messages, mid, env, data).parts;
            if !parts.iter().any(|p| p.id() == part.id()) {
                parts.push(part);
            }
        }
        "session.message.completed" => complete(messages, data),
        "session.interrupted" => {
            if let Some(i) = target(messages, mid) {
                messages[i].status = MessageStatus::Stopped;
            }
        }
        "session.error" | "session.execution.failed" => error(messages, env, data),
        "chat.fallback.notice" => fallback(messages, env, data, locale),
        _ => {}
    }
}

pub fn apply_inbox_event(entries: &mut Vec<InboxEntry>, env: &Value) {
    let Some(data) = env.get("data") else {
        return;
    };
    let Some(id) = non_empty(data, "messageID") else {
        return;
    };
    match text(env, "type") {
        Some("session.inbox.enqueued") => {
            if let Some(entry) = inbox_entry(data, id, number(env, "created").unwrap_or_default()) {
                entries.retain(|e| e.id != id);
                entries.push(entry);
            }
        }
        Some("session.inbox.delivered" | "session.inbox.cancelled") => {
            entries.retain(|e| e.id != id)
        }
        Some("session.inbox.delivery.changed") => {
            if let Some(delivery) = delivery_from(data) {
                for entry in entries.iter_mut().filter(|e| e.id == id) {
                    entry.delivery = delivery;
                }
            }
        }
        _ => {}
    }
}

pub fn apply_compaction_event(notices: &mut Vec<CompactionNotice>, env: &Value) {
    use CompactionStatus::*;
    let Some(data) = env.get("data") else {
        return;
    };
    let Some(session) = non_empty(data, "sessionID") else {
        return;
    };
    let reason = if text(data, "reason") == Some("auto") {
        CompactionReason::Auto
    } else {
        CompactionReason::Manual
    };
    let (status, summary, error) = match text(env, "type") {
        Some("session.compaction.started") => (Started, None, None),
        Some("session.compaction.ended") => {
            (Ended, non_empty(data, "text").map(str::to_owned), None)
        }
        Some("session.compaction.failed") => (
            Failed,
            None,
            data.get("error")
                .and_then(|v| non_empty(v, "message"))
                .map(str::to_owned),
        ),
        _ => return,
    };
    if status != Started
        && let Some(open) = notices
            .iter_mut()
            .rev()
            .find(|n| n.status == Started && n.session_id == session && n.reason == reason)
    {
        open.status = status;
        open.summary = summary;
        open.error = error;
    } else {
        notices.push(CompactionNotice {
            id: text(env, "id").unwrap_or_default().into(),
            session_id: session.into(),
            reason,
            status,
            summary,
            error,
            created: number(env, "created").unwrap_or_default(),
        });
    }
}

/// For permission.replied data only. Returns (request id, localized line).
pub fn permission_denial_notice(
    data: &Value,
    asked_tools: &mut HashMap<String, String>,
    noted_requests: &mut HashSet<String>,
    locale: &str,
) -> Option<(String, String)> {
    let id = non_empty(data, "requestID")?;
    let tool = asked_tools.remove(id);
    if text(data, "decision") != Some("deny")
        || matches!(text(data, "outcome"), Some("expired" | "cancelled"))
        || !noted_requests.insert(id.into())
    {
        return None;
    }
    let locale = locale_index(locale);
    let line = match tool.filter(|t| !t.is_empty()) {
        Some(tool) => {
            text_in(locale, const { key("chat.permissionDenied") }).replace("{tool}", &tool)
        }
        None => text_in(locale, const { key("chat.permissionDeniedGeneric") }).into(),
    };
    Some((id.into(), line))
}

#[cfg(test)]
#[path = "fold_tests.rs"]
mod fold_tests;

#[cfg(test)]
#[path = "fold_pbt_tests.rs"]
mod fold_pbt_tests;
