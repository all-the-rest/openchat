//! Strict Rust-side event values shared with the non-React JavaScript bridge.
//!
//! Events use `{ action, payload }`. Unknown top-level fields are rejected so
//! contract drift is visible at the boundary. Credential-bearing fetch request
//! bodies belong only to the F1 bridge and must bypass `ActionEvent`.
//!
//! Call [`reject_secret_keys`] on values headed to events, props, test IDs, or
//! accessibility labels. It is a key-name gate, not a way to inspect secret
//! values. The bridge's fetch request bodies are the one permitted secret
//! channel; they do not pass through `ActionEvent`.

use rune::rune_json::{self, Value};

/// Maximum number of Unicode scalar values in an action name.
pub const MAX_ACTION_LEN: usize = 128;
/// Maximum compact serialized event size, in UTF-8 bytes.
pub const MAX_EVENT_JSON: usize = 65_536;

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
    "access_key",
];

/// An action and its object payload, suitable for the Rust→JS event contract.
#[derive(Clone, Debug, PartialEq)]
pub struct ActionEvent {
    pub action: String,
    pub payload: Value,
}

impl ActionEvent {
    /// Builds an event. Boundary validation occurs when decoding; callers
    /// creating outbound values must still use an action of valid length.
    pub fn new(action: impl Into<String>, payload: Value) -> Self {
        Self {
            action: action.into(),
            payload,
        }
    }

    /// Converts the event to an object, failing closed for secret-like keys.
    ///
    /// This method cannot return a validation error due to its contract. Use
    /// [`reject_secret_keys`] directly when a recoverable error is needed.
    pub fn to_value(&self) -> Value {
        let value = Value::Object(vec![
            ("action".into(), Value::String(self.action.clone())),
            ("payload".into(), self.payload.clone()),
        ]);
        assert!(
            reject_secret_keys(&value).is_ok(),
            "ActionEvent contains a secret-like key"
        );
        value
    }

    /// Decodes and validates the strict `{ action, payload }` contract.
    ///
    /// `payload` may be omitted or `null`, both of which become an empty
    /// object. Only `action` and `payload` are allowed at the top level.
    pub fn from_value(value: &Value) -> Result<ActionEvent, String> {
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
        if action.is_empty() {
            return Err("event `action` must not be empty".into());
        }
        if action.chars().count() > MAX_ACTION_LEN {
            return Err("event `action` is too long".into());
        }

        let payload = match value.get("payload") {
            None | Some(Value::Null) => Value::Object(Vec::new()),
            Some(Value::Object(fields)) => Value::Object(fields.clone()),
            Some(_) => return Err("event `payload` must be an object or null".into()),
        };

        reject_secret_keys(value)?;

        let json =
            rune_json::to_string(value).map_err(|_| "event is not valid finite JSON".to_owned())?;
        if json.len() > MAX_EVENT_JSON {
            return Err("event JSON exceeds the maximum size".into());
        }

        Ok(ActionEvent {
            action: action.to_owned(),
            payload,
        })
    }

    /// Serializes the event as compact JSON.
    ///
    /// Rune's JSON writer rejects non-finite floats. Such a value is not a
    /// valid JSON event, so this method treats it as a caller programming
    /// error rather than emitting a partial or misleading event.
    pub fn to_json(&self) -> String {
        rune_json::to_string(&self.to_value())
            .expect("ActionEvent payload must contain finite JSON values")
    }
}

/// Rejects recursively nested keys associated with credentials or secrets.
///
/// The returned path contains object key names and array indices only; values
/// are never included in the error. Matching is case-insensitive substring
/// matching against the explicit list above.
pub fn reject_secret_keys(value: &Value) -> Result<(), String> {
    fn visit(value: &Value, path: &str) -> Result<(), String> {
        match value {
            Value::Object(fields) => {
                for (key, child) in fields {
                    let child_path = format!("{path}[{key:?}]");
                    let lowercase_key = key.to_lowercase();
                    if SECRET_KEY_PARTS
                        .iter()
                        .any(|part| lowercase_key.contains(part))
                    {
                        return Err(format!("secret-like key at {child_path}"));
                    }
                    visit(child, &child_path)?;
                }
            }
            Value::Array(items) => {
                for (index, child) in items.iter().enumerate() {
                    visit(child, &format!("{path}[{index}]"))?;
                }
            }
            Value::Null
            | Value::Bool(_)
            | Value::Int(_)
            | Value::Uint(_)
            | Value::Float(_)
            | Value::String(_) => {}
        }
        Ok(())
    }

    visit(value, "$")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn object(fields: Vec<(&str, Value)>) -> Value {
        Value::Object(
            fields
                .into_iter()
                .map(|(key, value)| (key.into(), value))
                .collect(),
        )
    }

    fn event_value(payload: Value) -> Value {
        object(vec![
            ("action", Value::String("save".into())),
            ("payload", payload),
        ])
    }

    #[test]
    fn event_round_trips_through_its_value_shape() {
        let event = ActionEvent::new("save", object(vec![("enabled", Value::Bool(true))]));
        assert_eq!(ActionEvent::from_value(&event.to_value()).unwrap(), event);
        assert_eq!(
            rune_json::parse_owned(&event.to_json()).unwrap(),
            event.to_value()
        );
    }

    #[test]
    fn action_is_required_non_empty_and_bounded() {
        assert!(
            ActionEvent::from_value(&object(vec![("payload", Value::Object(Vec::new()))])).is_err()
        );
        assert!(
            ActionEvent::from_value(&object(vec![("action", Value::String(String::new()))]))
                .is_err()
        );
        assert!(
            ActionEvent::from_value(&object(vec![(
                "action",
                Value::String("x".repeat(MAX_ACTION_LEN + 1))
            )]))
            .is_err()
        );
    }

    #[test]
    fn absent_or_null_payload_becomes_an_empty_object() {
        let absent = object(vec![("action", Value::String("refresh".into()))]);
        let null = event_value(Value::Null);
        let empty = Value::Object(Vec::new());

        assert_eq!(ActionEvent::from_value(&absent).unwrap().payload, empty);
        assert_eq!(ActionEvent::from_value(&null).unwrap().payload, empty);
    }

    #[test]
    fn payload_must_be_an_object_or_null() {
        assert!(ActionEvent::from_value(&event_value(Value::Array(Vec::new()))).is_err());
        assert!(ActionEvent::from_value(&event_value(Value::Bool(false))).is_err());
    }

    #[test]
    fn unknown_top_level_fields_are_rejected() {
        let value = object(vec![
            ("action", Value::String("save".into())),
            ("extra", Value::Bool(true)),
        ]);
        assert!(ActionEvent::from_value(&value).is_err());
    }

    #[test]
    fn secret_keys_are_rejected_at_object_depth_and_inside_arrays() {
        let nested = event_value(object(vec![(
            "a",
            object(vec![("Password", Value::String("planted-value".into()))]),
        )]));
        let error = ActionEvent::from_value(&nested).unwrap_err();
        assert!(error.contains("Password"));
        assert!(!error.contains("planted-value"));

        let array = event_value(object(vec![(
            "items",
            Value::Array(vec![object(vec![(
                "api_key",
                Value::String("another-planted-value".into()),
            )])]),
        )]));
        let error = ActionEvent::from_value(&array).unwrap_err();
        assert!(error.contains("api_key"));
        assert!(!error.contains("another-planted-value"));
    }

    #[test]
    fn secret_key_matching_is_case_insensitive_and_substring_based() {
        let variant = object(vec![("TOKEN", Value::Null)]);
        assert!(reject_secret_keys(&variant).unwrap_err().contains("TOKEN"));

        let clean = object(vec![("monkey", Value::String("safe".into()))]);
        assert_eq!(reject_secret_keys(&clean), Ok(()));
    }

    #[test]
    fn serialized_event_size_is_bounded() {
        let value = event_value(object(vec![(
            "body",
            Value::String("x".repeat(MAX_EVENT_JSON)),
        )]));
        assert!(
            ActionEvent::from_value(&value)
                .unwrap_err()
                .contains("maximum size")
        );
    }
}
