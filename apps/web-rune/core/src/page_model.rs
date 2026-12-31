use super::model::{ChatMessage, message_from};
use rune_json::{self, Value};
use std::collections::HashSet;

/// A bounded, chronological BFF page. The cursor is an opaque string;
/// an empty display page with a cursor is not the end of history.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct MessagePage {
    pub messages: Vec<ChatMessage>,
    pub next_before: Option<String>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PageError {
    Failed,
    Access,
    Oversize,
    Unsupported,
}

impl PageError {
    pub fn key(self) -> &'static str {
        match self {
            Self::Failed | Self::Access => "chat.loadFailed",
            Self::Oversize => "chat.historyOversize",
            Self::Unsupported => "chat.historyUnsupported",
        }
    }
}

pub fn message_page_from(
    status: u16,
    body: &str,
    session_id: &str,
) -> Result<MessagePage, PageError> {
    if matches!(status, 401 | 403 | 404) {
        return Err(PageError::Access);
    }
    if status == 413 {
        return Err(PageError::Oversize);
    }
    if status == 501 {
        return Err(PageError::Unsupported);
    }
    if !(200..300).contains(&status) {
        return Err(PageError::Failed);
    }
    let raw = rune_json::parse_owned(body).map_err(|_| PageError::Failed)?;
    let rows = raw
        .get("messages")
        .and_then(Value::as_array)
        .ok_or(PageError::Failed)?;
    let next_before = match raw.get("nextBefore") {
        Some(Value::Null) => None,
        Some(Value::String(cursor))
            if !cursor.is_empty()
                && cursor.len() <= 200
                && !cursor.bytes().any(|b| b <= 32 || b == 127) =>
        {
            Some(cursor.clone())
        }
        _ => return Err(PageError::Failed),
    };
    // Unlike the legacy permissive parser, cursor traversal must never
    // advance past a malformed or duplicate row or silently discarded part.
    let mut ids = HashSet::new();
    let mut messages = Vec::with_capacity(rows.len());
    for row in rows {
        let parts = row
            .get("parts")
            .and_then(Value::as_array)
            .ok_or(PageError::Failed)?;
        let message = message_from(row).ok_or(PageError::Failed)?;
        if message.session_id != session_id
            || !ids.insert(message.id.clone())
            || message.parts.len() != parts.len()
            || parts
                .iter()
                .any(|part| match part.get("type").and_then(Value::as_str) {
                    None | Some("") => true,
                    Some("text" | "reasoning") => {
                        part.get("text").and_then(Value::as_str).is_none()
                    }
                    Some("error") => part.get("message").and_then(Value::as_str).is_none(),
                    _ => false,
                })
        {
            return Err(PageError::Failed);
        }
        messages.push(message);
    }
    Ok(MessagePage {
        messages,
        next_before,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn paged_unknown_future_part_is_preserved() {
        let page = message_page_from(200,
            r#"{"messages":[{"id":"m","sessionID":"s","role":"assistant","parts":[{"id":"p","type":"future-kind"}]}],"nextBefore":"next"}"#,
            "s").unwrap();
        assert_eq!(page.messages[0].parts[0].id(), "p");
    }
}
