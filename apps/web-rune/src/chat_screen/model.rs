//! Compatibility re-exports for the app's transcript model; transport helpers stay here.

pub use openchat_core::model::{
    ChatMessage, ChatPart, CompactionNotice, CompactionReason, CompactionStatus,
    DocumentSummary, DocumentVersion, InboxDelivery, InboxEntry, InboxKind, MessageStatus,
    Role, TokenUsage, artifact_part_from_live, document_versions_from, inbox_from,
    last_message_usage, merge_document_parts, message_text, messages_from,
    session_title_from, snapshot_part_from, token_usage_from, tool_part_from,
};
pub(super) use openchat_core::model::{
    artifact_with_id, delivery_from, inbox_entry, message_from, non_empty, number, text,
};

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
