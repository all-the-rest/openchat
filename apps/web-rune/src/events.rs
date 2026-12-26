//! Strict Rust-side event values shared with the non-React JavaScript bridge.
//!
//! Events use `{ action, payload }`. Unknown top-level fields are rejected so
//! contract drift is visible at the boundary. Credential-bearing fetch request
//! bodies belong only to the F1 bridge and must bypass `ActionEvent`.
//! `ActionEvent::new` only stores its inputs; `to_value` is the outbound
//! validation boundary. A `null` payload from `new` is invalid outbound,
//! although [`ActionEvent::from_value`] normalizes an incoming `null` payload
//! to an empty object.
//!
//! Call [`reject_secret_keys`] on values headed to events, props, test IDs, or
//! accessibility labels. It is a key-name gate, not a way to inspect secret
//! values. The bridge's fetch request bodies are the one permitted secret
//! channel; they do not pass through `ActionEvent`.

use std::fmt;

use rune::rune_json::{self, Value};

/// Maximum number of Unicode scalar values in an action name.
pub const MAX_ACTION_LEN: usize = 128;
/// Maximum compact serialized event size, in UTF-8 bytes.
pub const MAX_EVENT_JSON: usize = 65_536;
/// Maximum nesting depth allowed at the event boundary.
pub const MAX_EVENT_DEPTH: usize = 64;

const MAX_EVENT_NODES: usize = 16_384;
const EVENT_PREFIX: &str = "{\"action\":";
const EVENT_MIDDLE: &str = ",\"payload\":";
const EVENT_SUFFIX: &str = "}";

const SECRET_KEY_PARTS: &[&str] = &[
    "secret",
    "token",
    "password",
    "passwd",
    "authorization",
    "api_key",
    "apikey",
    "api-key",
    "cookie",
    "credential",
    "private_key",
    "privatekey",
    "private-key",
    "access_key",
    "accesskey",
    "access-key",
];

/// An action and its object payload, suitable for the Rust→JS event contract.
#[derive(Clone, PartialEq)]
pub struct ActionEvent {
    pub action: String,
    pub payload: Value,
}

impl fmt::Debug for ActionEvent {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter
            .debug_struct("ActionEvent")
            .field("action", &self.action)
            .field("payload", &"[REDACTED]")
            .finish()
    }
}

impl ActionEvent {
    /// Builds an event without validating it. Outbound validation happens in
    /// [`Self::to_value`]; in particular, `payload` must be an object.
    pub fn new(action: impl Into<String>, payload: Value) -> Self {
        Self {
            action: action.into(),
            payload,
        }
    }

    /// Converts the event to an object after validating its complete contract.
    ///
    /// This method cannot return a validation error due to its contract, so it
    /// panics with a generic message on invalid input. The message never
    /// includes action or payload contents.
    pub fn to_value(&self) -> Value {
        assert!(
            validate_outbound_parts(&self.action, &self.payload).is_ok(),
            "ActionEvent failed validation"
        );
        Value::Object(vec![
            ("action".into(), Value::String(self.action.clone())),
            ("payload".into(), self.payload.clone()),
        ])
    }

    /// Decodes and validates the strict `{ action, payload }` contract.
    ///
    /// `payload` may be omitted or `null`, both of which become an empty
    /// object. Only `action` and `payload` are allowed at the top level.
    pub fn from_value(value: &Value) -> Result<ActionEvent, String> {
        validate_event(value, true)
    }

    /// Serializes the event as compact JSON.
    ///
    /// Rune's JSON writer rejects non-finite floats. Such a value is not a
    /// valid JSON event, and all contract violations panic before serialization
    /// rather than emitting a partial or misleading event.
    pub fn to_json(&self) -> String {
        rune_json::to_string(&self.to_value()).expect("ActionEvent serialization failed")
    }
}

/// Validates an event and returns its normalized representation.
///
/// The decoder permits a missing or null payload and normalizes it to an empty
/// object. Outbound validation disables that compatibility behavior. Size is
/// checked against this original value before any normalization.
fn validate_event(
    value: &Value,
    allow_missing_or_null_payload: bool,
) -> Result<ActionEvent, String> {
    preflight_json(value)?;

    let fields = value
        .as_object()
        .ok_or_else(|| "event must be an object".to_owned())?;

    let mut has_action = false;
    let mut has_payload = false;
    for (key, _) in fields {
        match key.as_str() {
            "action" if !has_action => has_action = true,
            "payload" if !has_payload => has_payload = true,
            "action" | "payload" => {
                return Err("event has a duplicate top-level field".into());
            }
            _ => return Err("event has an unknown top-level field".into()),
        }
    }

    let action = value
        .get("action")
        .and_then(Value::as_str)
        .ok_or_else(|| "event `action` must be a string".to_owned())?;
    validate_action(action)?;

    let payload = match value.get("payload") {
        Some(Value::Object(fields)) => fields,
        None | Some(Value::Null) if allow_missing_or_null_payload => {
            return Ok(ActionEvent {
                action: action.to_owned(),
                payload: Value::Object(Vec::new()),
            });
        }
        None => return Err("event `payload` is required".into()),
        Some(_) if allow_missing_or_null_payload => {
            return Err("event `payload` must be an object or null".into());
        }
        Some(_) => return Err("event `payload` must be an object".into()),
    };

    Ok(ActionEvent {
        action: action.to_owned(),
        payload: Value::Object(payload.clone()),
    })
}

/// Rejects recursively nested keys associated with credentials or secrets.
///
/// Traversal is iterative and bounded by [`MAX_EVENT_DEPTH`],
/// [`MAX_EVENT_NODES`], and [`MAX_EVENT_JSON`]. The bounded error names only the
/// offending key; values are never included. Matching is case-insensitive
/// substring matching against the explicit list above.
pub fn reject_secret_keys(value: &Value) -> Result<(), String> {
    preflight_json(value)
}

fn validate_outbound_parts(action: &str, payload: &Value) -> Result<(), String> {
    validate_action(action)?;
    if !matches!(payload, Value::Object(_)) {
        return Err("event `payload` must be an object".into());
    }

    let mut estimated_bytes = EVENT_PREFIX.len() + EVENT_MIDDLE.len() + EVENT_SUFFIX.len();
    add_json_string_size(action, &mut estimated_bytes)?;
    scan_value(payload, 1, &mut estimated_bytes)?;
    Ok(())
}

fn validate_action(action: &str) -> Result<(), String> {
    if action.is_empty() {
        return Err("event `action` must not be empty".into());
    }
    if action.chars().take(MAX_ACTION_LEN + 1).count() > MAX_ACTION_LEN {
        return Err("event `action` is too long".into());
    }
    Ok(())
}

/// Performs the bounded iterative preflight, including the secret-key scan.
fn preflight_json(value: &Value) -> Result<(), String> {
    let mut estimated_bytes = 0;
    scan_value(value, 0, &mut estimated_bytes)
}

enum Children<'a> {
    Object(std::slice::Iter<'a, (String, Value)>),
    Array(std::slice::Iter<'a, Value>),
}

impl<'a> Children<'a> {
    fn next(&mut self) -> Option<(Option<&'a str>, &'a Value)> {
        match self {
            Self::Object(fields) => fields
                .next()
                .map(|(key, value)| (Some(key.as_str()), value)),
            Self::Array(items) => items.next().map(|value| (None, value)),
        }
    }
}

struct Frame<'a> {
    children: Children<'a>,
    child_depth: usize,
    first: bool,
}

fn scan_value(value: &Value, root_depth: usize, estimated_bytes: &mut usize) -> Result<(), String> {
    let mut pending = Some((value, root_depth));
    let mut frames = Vec::<Frame<'_>>::new();
    let mut nodes = 0;

    while pending.is_some() || !frames.is_empty() {
        if let Some((current, depth)) = pending.take() {
            if depth > MAX_EVENT_DEPTH {
                return Err("event nesting exceeds the maximum depth".into());
            }
            nodes += 1;
            if nodes > MAX_EVENT_NODES {
                return Err("event traversal exceeds the maximum size".into());
            }

            match current {
                Value::Object(fields) => {
                    add_bytes(estimated_bytes, 1)?;
                    if fields.is_empty() {
                        add_bytes(estimated_bytes, 1)?;
                    } else {
                        frames.push(Frame {
                            children: Children::Object(fields.iter()),
                            child_depth: depth + 1,
                            first: true,
                        });
                    }
                }
                Value::Array(items) => {
                    add_bytes(estimated_bytes, 1)?;
                    if items.is_empty() {
                        add_bytes(estimated_bytes, 1)?;
                    } else {
                        frames.push(Frame {
                            children: Children::Array(items.iter()),
                            child_depth: depth + 1,
                            first: true,
                        });
                    }
                }
                Value::Null => add_bytes(estimated_bytes, 4)?,
                Value::Bool(value) => add_bytes(estimated_bytes, if *value { 4 } else { 5 })?,
                Value::Int(value) => add_bytes(estimated_bytes, value.to_string().len())?,
                Value::Uint(value) => add_bytes(estimated_bytes, value.to_string().len())?,
                Value::Float(value) if !value.is_finite() => {
                    return Err("event is not valid finite JSON".into());
                }
                Value::Float(value) => {
                    add_bytes(estimated_bytes, value.to_string().len().saturating_add(2))?
                }
                Value::String(value) => add_json_string_size(value, estimated_bytes)?,
            }
        } else {
            let frame = frames.last_mut().expect("pending value or traversal frame");
            if let Some((key, child)) = frame.children.next() {
                if frame.first {
                    frame.first = false;
                } else {
                    add_bytes(estimated_bytes, 1)?;
                }

                if let Some(key) = key {
                    add_json_string_size(key, estimated_bytes)?;
                    if is_secret_key(key) {
                        return Err(secret_key_error(key));
                    }
                    add_bytes(estimated_bytes, 1)?;
                }
                pending = Some((child, frame.child_depth));
            } else {
                add_bytes(estimated_bytes, 1)?;
                frames.pop();
            }
        }
    }
    Ok(())
}

fn is_secret_key(key: &str) -> bool {
    SECRET_KEY_PARTS.iter().any(|part| {
        key.as_bytes()
            .windows(part.len())
            .any(|window| window.eq_ignore_ascii_case(part.as_bytes()))
    })
}

fn secret_key_error(key: &str) -> String {
    let bounded_key: String = key.chars().take(64).collect();
    format!("secret-like key at {bounded_key:?}")
}

fn add_json_string_size(value: &str, estimated_bytes: &mut usize) -> Result<(), String> {
    add_bytes(estimated_bytes, 1)?;
    for character in value.chars() {
        let encoded_size = match character {
            '"' | '\\' | '\u{08}' | '\u{0c}' | '\n' | '\r' | '\t' => 2,
            character if character <= '\u{1f}' => 6,
            character => character.len_utf8(),
        };
        add_bytes(estimated_bytes, encoded_size)?;
    }
    add_bytes(estimated_bytes, 1)
}

fn add_bytes(estimated_bytes: &mut usize, amount: usize) -> Result<(), String> {
    if amount > MAX_EVENT_JSON.saturating_sub(*estimated_bytes) {
        return Err("event JSON exceeds the maximum size".into());
    }
    *estimated_bytes += amount;
    Ok(())
}

#[cfg(test)]
#[path = "events_tests.rs"]
mod tests;
