use super::*;
use tear_pbt::prelude::*;

#[test]
fn modes_have_distinct_wire_and_catalog_names() {
    assert_eq!(Draft::default().mode, Mode::Ask);
    for (mode, wire, suffix) in [
        (Mode::Ask, "ask", "Ask"),
        (Mode::Auto, "auto", "Auto"),
        (Mode::ExplicitOnly, "explicit-only", "ExplicitOnly"),
        (Mode::Handoff, "handoff", "Handoff"),
    ] {
        assert_eq!(mode.as_str(), wire);
        assert_eq!(mode.label_key(), format!("settings.ruleMode{suffix}"));
        assert_eq!(mode.hint_key(), format!("settings.ruleMode{suffix}Hint"));
    }
}

#[test]
fn first_invalid_field_wins_and_blocks_writes() {
    for (tool, server, field, key) in [
        ("\u{feff}", "", Field::Tool, "settings.ruleToolRequired"),
        ("", "a b", Field::Tool, "settings.ruleServerNeedsTool"),
        ("a\u{feff}b", "a b", Field::Tool, "settings.ruleToolInvalid"),
        (
            "a",
            "a\u{2028}b",
            Field::Server,
            "settings.ruleServerInvalid",
        ),
    ] {
        let draft = Draft {
            tool: tool.into(),
            server: server.into(),
            ..Draft::default()
        };
        assert_eq!(draft.validate(), Some(FieldError { field, key }));
        assert!(draft.write_body(false).is_none());
    }
    assert_eq!(trim("\u{a0}\u{85}x\u{200b}\u{feff}"), "\u{85}x\u{200b}");
    assert!(!whitespace('\u{85}'));
}

#[test]
fn blank_note_is_omitted_on_create_and_cleared_on_update() {
    let draft = Draft {
        tool: "  search\n".into(),
        resource: "\u{feff}".into(),
        note: "\t ".into(),
        ..Draft::default()
    };
    assert_eq!(draft.preview(), "search");
    for editing in [false, true] {
        let value = rune_json::parse_owned(&draft.write_body(editing).unwrap()).unwrap();
        let pattern = value.get("actionPattern").unwrap();
        assert_eq!(pattern.get("tool").unwrap().as_str(), Some("search"));
        assert!(pattern.get("server").is_none());
        assert!(pattern.get("resource").is_none());
        assert_eq!(value.get("mode").unwrap().as_str(), Some("ask"));
        if editing {
            assert!(matches!(value.get("note"), Some(Value::Null)));
        } else {
            assert!(value.get("note").is_none());
        }
    }
}

#[test]
fn rows_preserve_order_and_raw_summary_while_preview_trims() {
    let RulesOutcome::Loaded(rows) = rules_from(
        200,
        r#"[
        {"id":"b","mode":"explicit-only","actionPattern":{"server":"s","tool":"t","resource":" my file "},"note":" n "},
        {"id":"a","mode":"ask","actionPattern":{"tool":"read"}}
    ]"#,
    ) else {
        panic!("valid rules")
    };
    assert_eq!(rows[0].id, "b");
    assert_eq!(rows[0].summary(), "s · t ·  my file ");
    assert_eq!(rows[0].draft.preview(), "s · t · my file");
    assert_eq!(rows[0].draft.note, " n ");
    assert_eq!(rows[0].draft.mode, Mode::ExplicitOnly);
    assert_eq!(rows[1].summary(), "read");
    assert!(rows[1].draft.note.is_empty());
}

#[test]
fn normalizable_rows_stay_listed_with_raw_summaries() {
    let long_tool = "t".repeat(129);
    let long_resource = "r".repeat(513);
    // 501 astral chars = 1002 UTF-16 units, over the 1000 write cap.
    let astral_note = "\u{1f600}".repeat(501);
    let body = format!(
        r#"[
        {{"id":"empty","mode":"ask","actionPattern":{{}}}},
        {{"id":"server-only","mode":"ask","actionPattern":{{"server":"srv"}}}},
        {{"id":"resource-only","mode":"auto","actionPattern":{{"resource":"res"}}}},
        {{"id":"blank-fields","mode":"ask","actionPattern":{{"tool":"","server":"","resource":""}}}},
        {{"id":"space-tool","mode":"ask","actionPattern":{{"tool":"a b"}}}},
        {{"id":"over-cap","mode":"handoff","actionPattern":{{"tool":"{long_tool}","resource":"{long_resource}"}},"note":"{astral_note}"}}
    ]"#
    );
    let RulesOutcome::Loaded(rows) = rules_from(200, &body) else {
        panic!("normalizable rows")
    };
    let ids: Vec<&str> = rows.iter().map(|r| r.id.as_str()).collect();
    assert_eq!(
        ids,
        [
            "empty",
            "server-only",
            "resource-only",
            "blank-fields",
            "space-tool",
            "over-cap"
        ]
    );
    let summaries: Vec<String> = rows.iter().map(Rule::summary).collect();
    assert_eq!(summaries[0], "");
    assert_eq!(summaries[1], "srv");
    assert_eq!(summaries[2], "res");
    assert_eq!(summaries[3], "");
    assert_eq!(summaries[4], "a b");
    assert_eq!(summaries[5], format!("{long_tool} · {long_resource}"));
    let over = &rows[5];
    assert_eq!(over.draft.note.chars().count(), 501);
    assert_eq!(over.draft.note.encode_utf16().count(), 1002);
    assert_eq!(over.draft.mode, Mode::Handoff);
    // Write-path validation is untouched: these rows list and delete, but
    // cannot be saved back without fixing the draft.
    for row in [&rows[3], &rows[4]] {
        assert!(row.draft.validate().is_some());
        assert!(row.draft.write_body(true).is_none());
    }
}

#[test]
fn unsupported_is_distinct_from_empty_or_malformed() {
    use RulesOutcome::*;
    let unsupported = r#"{"error":{"code":"unsupported"}}"#;
    assert_eq!(rules_from(501, ""), Unsupported);
    assert_eq!(rules_from(400, unsupported), Unsupported);
    assert_eq!(rules_from(200, unsupported), Error);
    assert_eq!(rules_from(500, "[]"), Error);
    assert_eq!(rules_from(200, "[]"), Loaded(vec![]));
    for body in ["", "{}", "[null]"] {
        assert_eq!(rules_from(200, body), Error);
    }
    let valid = r#"{"id":"a","mode":"auto","actionPattern":{"tool":"t"}}"#;
    for bad in [
        valid,
        r#"{"id":"","mode":"ask","actionPattern":{"tool":"t"}}"#,
        r#"{"id":"b","mode":"bad","actionPattern":{"tool":"t"}}"#,
        r#"{"id":"b","mode":"ask","actionPattern":"x"}"#,
        r#"{"id":"b","mode":"ask","actionPattern":{"tool":7}}"#,
        r#"{"id":"b","mode":"ask","actionPattern":{"tool":"t","resource":false}}"#,
        r#"{"id":"b","mode":"ask","actionPattern":{"tool":"t"},"note":null}"#,
    ] {
        assert_eq!(rules_from(200, &format!("[{valid},{bad}]")), Error);
    }
}

#[tear_pbt::test]
fn escaped_resource_and_note_survive_writes() {
    property(gens::usize_range(0..=48), |_cx, count| {
        let text = format!("x{}y", "\"\\\n\t🦀".repeat(count));
        let draft = Draft {
            tool: "read".into(),
            resource: format!("\u{feff}{text} "),
            note: format!(" {text}\r"),
            mode: Mode::ALL[count % 4],
            ..Draft::default()
        };
        let body = draft.write_body(count % 2 == 0).unwrap();
        let value = rune_json::parse_owned(&body).unwrap();
        let pattern = value.get("actionPattern").unwrap();
        prop_assert!(pattern.get("resource").unwrap().as_str() == Some(text.as_str()));
        prop_assert!(value.get("note").unwrap().as_str() == Some(text.as_str()));
        prop_assert!(value.get("mode").unwrap().as_str() == Some(draft.mode.as_str()));
    })
    .example(1)
    .id("escaped_resource_and_note_survive_writes")
    .check();
}
