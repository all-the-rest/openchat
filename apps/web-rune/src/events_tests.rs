use super::*;
use tear_pbt::prelude::*;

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
        ActionEvent::from_value(&object(vec![("action", Value::String(String::new()))])).is_err()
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

    let camel_case = event_value(object(vec![(
        "accessKey",
        Value::String("camel-case-planted-value".into()),
    )]));
    let error = ActionEvent::from_value(&camel_case).unwrap_err();
    assert!(error.contains("accessKey"));
    assert!(!error.contains("camel-case-planted-value"));
}

#[test]
fn secret_key_matching_is_case_insensitive_and_substring_based() {
    let variant = object(vec![("TOKEN", Value::Null)]);
    assert!(reject_secret_keys(&variant).unwrap_err().contains("TOKEN"));

    let camel_case = object(vec![(
        "accessKey",
        Value::String("another-planted-value".into()),
    )]);
    let error = reject_secret_keys(&camel_case).unwrap_err();
    assert!(error.contains("accessKey"));
    assert!(!error.contains("another-planted-value"));

    let hyphenated = object(vec![(
        "ACCESS-KEY",
        Value::String("hyphenated-planted-value".into()),
    )]);
    let error = reject_secret_keys(&hyphenated).unwrap_err();
    assert!(error.contains("ACCESS-KEY"));
    assert!(!error.contains("hyphenated-planted-value"));

    let clean = object(vec![("monkey", Value::String("safe".into()))]);
    assert_eq!(reject_secret_keys(&clean), Ok(()));
}

#[test]
fn private_key_variants_are_rejected() {
    for key in ["privateKey", "private-key"] {
        assert!(
            reject_secret_keys(&object(vec![(key, Value::String("x".into()))])).is_err(),
            "{key} must be recognized as secret-like"
        );
    }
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

#[test]
fn deeply_nested_values_are_rejected_by_bounded_preflight() {
    let mut nested = Value::Null;
    for _ in 0..=MAX_EVENT_DEPTH {
        nested = Value::Array(vec![nested]);
    }

    let error = reject_secret_keys(&nested).unwrap_err();
    assert!(error.contains("nesting"));
}

#[test]
fn escape_heavy_strings_are_bounded_before_serialization() {
    let secret = "never-echo-this-value";
    let value = event_value(object(vec![(
        "body",
        Value::String(format!("{}{}", "\\\"\n".repeat(12_000), secret)),
    )]));
    let error = ActionEvent::from_value(&value).unwrap_err();

    assert!(error.contains("maximum size"));
    assert!(!error.contains(secret));
}

#[tear_pbt::test]
fn event_preflight_size_matches_rune_serializer_for_generated_strings() {
    let empty_body = event_value(object(vec![("body", Value::String(String::new()))]));
    let base_size = rune_json::to_string(&empty_body).unwrap().len();
    let plain_boundary = MAX_EVENT_JSON - base_size;
    let mixed_groups = plain_boundary / 7;
    let unicode_boundary = plain_boundary / 3;

    property(
        gens::tuple((gens::usize_range(0..=MAX_EVENT_JSON), gens::u8_range(0..=8))),
        |_cx, (size, pattern)| {
            let body = if pattern == 8 {
                // Rune escapes the quote, backslash, and line feed, but
                // leaves slash as one byte in this boundary-heavy mix.
                "/\"\\\n".repeat(size)
            } else {
                let character = match pattern {
                    0 => 'x',
                    1 => '"',
                    2 => '\\',
                    3 => '\n',
                    4 => '\u{0001}',
                    5 => '/',
                    6 => '\u{2028}',
                    7 => '\u{2029}',
                    _ => unreachable!("generator bounds the pattern"),
                };
                character.to_string().repeat(size)
            };
            let value = event_value(object(vec![("body", Value::String(body))]));
            let serialized = rune_json::to_string(&value).unwrap();
            let accepted = ActionEvent::from_value(&value).is_ok();

            prop_assert_eq!(
                accepted,
                serialized.len() <= MAX_EVENT_JSON,
                "event preflight acceptance must match Rune's serialized byte cap"
            );
        },
    )
    // The pinned Rune writer leaves slash and U+2028/U+2029 raw; include
    // those boundary cases alongside the slash/quote/backslash/newline mix.
    .example((plain_boundary - 1, 0))
    .example((plain_boundary, 0))
    .example((plain_boundary + 1, 0))
    .example((plain_boundary, 5))
    .example((plain_boundary + 1, 5))
    .example((mixed_groups, 8))
    .example((mixed_groups + 1, 8))
    .example((unicode_boundary, 6))
    .example((unicode_boundary + 1, 6))
    .example((unicode_boundary, 7))
    .example((unicode_boundary + 1, 7))
    .id("event_preflight_size_matches_rune_serializer_for_generated_strings")
    .check();
}

#[test]
fn traversal_node_limit_is_applied_by_the_secret_key_gate() {
    let value = Value::Array(vec![Value::Array(Vec::new()); MAX_EVENT_NODES]);
    assert!(
        reject_secret_keys(&value)
            .unwrap_err()
            .contains("traversal")
    );
}

#[test]
fn action_event_debug_never_formats_payload_secrets() {
    let secret = "payload-secret-that-must-not-be-printed";
    let event = ActionEvent::new("save", object(vec![("note", Value::String(secret.into()))]));

    let debug = format!("{event:?}");
    assert!(debug.contains("[REDACTED]"));
    assert!(!debug.contains(secret));
}

#[test]
#[should_panic(expected = "ActionEvent failed validation")]
fn outbound_empty_action_is_rejected() {
    ActionEvent::new("", Value::Object(Vec::new())).to_value();
}

#[test]
#[should_panic(expected = "ActionEvent failed validation")]
fn outbound_overlong_action_is_rejected() {
    ActionEvent::new("x".repeat(MAX_ACTION_LEN + 1), Value::Object(Vec::new())).to_value();
}

#[test]
#[should_panic(expected = "ActionEvent failed validation")]
fn outbound_array_payload_is_rejected() {
    ActionEvent::new("save", Value::Array(Vec::new())).to_value();
}

#[test]
#[should_panic(expected = "ActionEvent failed validation")]
fn outbound_string_payload_is_rejected() {
    ActionEvent::new("save", Value::String("not an object".into())).to_value();
}

#[test]
#[should_panic(expected = "ActionEvent failed validation")]
fn outbound_integer_payload_is_rejected() {
    ActionEvent::new("save", Value::Int(1)).to_value();
}

#[test]
#[should_panic(expected = "ActionEvent failed validation")]
fn outbound_oversize_payload_is_rejected() {
    ActionEvent::new(
        "save",
        object(vec![("body", Value::String("x".repeat(MAX_EVENT_JSON)))]),
    )
    .to_value();
}

#[test]
#[should_panic(expected = "ActionEvent failed validation")]
fn outbound_to_json_rejects_invalid_events() {
    ActionEvent::new("save", Value::Null).to_json();
}
