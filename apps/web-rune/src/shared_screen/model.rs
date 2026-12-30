//! Pure payload, request and token handling for the anonymous shared-chat
//! destination. Mirrors `packages/contracts/src/share.ts` (`SharedChat`),
//! the BFF's public read in `apps/server/src/share-routes.ts`
//! (`GET /api/share/:token`, text turns only) and the React client's
//! `shareApi.sharedChat` (`apps/web/src/api/share.ts`).

use crate::bridge::FetchRequest;
use rune::rune_json::{self, Value};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Role {
    User,
    Assistant,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct SharedMessage {
    pub(crate) id: String,
    pub(crate) role: Role,
    pub(crate) text: String,
}

#[derive(Clone, Debug, PartialEq)]
pub(crate) struct SharedChat {
    pub(crate) title: String,
    /// Epoch milliseconds from the wire; rendered like React's
    /// `Intl.DateTimeFormat` expiry date.
    pub(crate) expires_at: f64,
    pub(crate) messages: Vec<SharedMessage>,
}

/// Percent-decodes one raw route segment the way React Router decodes the
/// `:token` param: `%XX` bytes only, `+` stays a literal plus (unlike
/// query-string decoding). Malformed escapes stay verbatim and the result
/// is lossy UTF-8, so untrusted URLs cannot panic.
pub(crate) fn decode_token_segment(raw: &str) -> String {
    let bytes = raw.as_bytes();
    let mut decoded = Vec::with_capacity(bytes.len());
    let mut index = 0;
    while index < bytes.len() {
        match bytes[index] {
            b'%' if index + 2 < bytes.len() => {
                let hex = |byte: u8| -> Option<u8> {
                    match byte {
                        b'0'..=b'9' => Some(byte - b'0'),
                        b'a'..=b'f' => Some(byte - b'a' + 10),
                        b'A'..=b'F' => Some(byte - b'A' + 10),
                        _ => None,
                    }
                };
                match (hex(bytes[index + 1]), hex(bytes[index + 2])) {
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

/// The anonymous read: `GET /api/share/<encodeURIComponent(token)>` with no
/// body, exactly `shareApi.sharedChat`. The endpoint is the BFF's one public
/// route (bearer-token lookup), so no auth header, query or body credential
/// is ever constructed here.
pub(crate) fn request_for(token: &str) -> FetchRequest {
    FetchRequest {
        method: "GET".to_owned(),
        url: format!("/api/share/{}", crate::chat_screen::encode(token)),
        body: None,
    }
}

/// Strict-enough decode of the `SharedChat` wire payload. Title and expiry
/// are required (a missing `expiresAt` renders nothing honest); messages
/// keep only the BFF contract's shape: `user`/`assistant` roles with a
/// non-empty `id` and text. The BFF has already dropped reasoning, tool,
/// error, file and artifact parts and joined text parts with `\n\n`, so no
/// other part kind can reach this screen.
pub(crate) fn parse_chat(body: &str) -> Option<SharedChat> {
    let value = rune_json::parse_owned(body).ok()?;
    let title = value.get("title")?.as_str()?.to_owned();
    let expires_at = value
        .get("expiresAt")?
        .as_f64()
        .filter(|number| number.is_finite())?;
    let items = value.get("messages")?.as_array()?;
    let mut messages = Vec::with_capacity(items.len());
    for item in items {
        let Some(id) = item
            .get("id")
            .and_then(Value::as_str)
            .filter(|id| !id.is_empty())
        else {
            continue;
        };
        let role = match item.get("role").and_then(Value::as_str) {
            Some("user") => Role::User,
            Some("assistant") => Role::Assistant,
            _ => continue,
        };
        let Some(text) = item.get("text").and_then(Value::as_str) else {
            continue;
        };
        if text.trim().is_empty() {
            continue;
        }
        messages.push(SharedMessage {
            id: id.to_owned(),
            role,
            text: text.to_owned(),
        });
    }
    Some(SharedChat {
        title,
        expires_at,
        messages,
    })
}
