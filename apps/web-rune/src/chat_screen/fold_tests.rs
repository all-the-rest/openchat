use super::*;
use rune::rune_json::parse_owned;

fn event(kind: &str, data: &str) -> Value {
    parse_owned(&format!(
        r#"{{"id":"evt","created":42,"type":"{kind}","data":{data}}}"#
    ))
    .unwrap()
}
fn apply(messages: &mut Vec<ChatMessage>, kind: &str, data: &str) {
    apply_message_event(messages, &event(kind, data), "en");
}
fn start() -> Vec<ChatMessage> {
    let mut m = vec![];
    apply(
        &mut m,
        "session.text.delta",
        r#"{"assistantMessageID":"m","sessionID":"s","delta":"Hi"}"#,
    );
    m
}
const DONE: &str = "session.message.completed";
const TOOL: &str = "session.tool.updated";
const RUNNING: &str = r#"{"messageID":"m","part":{"type":"tool","id":"p","name":"read","status":"running","startedAt":10}}"#;

#[test]
fn deltas_match_type_and_id() {
    let mut m = start();
    assert_eq!(m[0].created, Some(42.0));
    assert_eq!(m[0].status, MessageStatus::Streaming);
    apply(
        &mut m,
        "session.text.delta",
        r#"{"messageID":"m","ordinal":0,"delta":"!"}"#,
    );
    for _ in 0..2 {
        apply(
            &mut m,
            "session.reasoning.delta",
            r#"{"messageID":"m","partID":"text-0","delta":"x"}"#,
        );
    }
    apply(
        &mut m,
        "session.text.delta",
        r#"{"messageID":"m","ordinal":1,"delta":"Next"}"#,
    );
    assert_eq!(m.len(), 1);
    assert_eq!(message_text(&m[0]), "Hi!\n\nNext");
    assert!(matches!(&m[0].parts[1],ChatPart::Reasoning{text,..} if text=="xx"));
}
#[test]
fn tool_replaced_by_id_only() {
    let mut m = vec![];
    apply(&mut m, TOOL, RUNNING);
    assert!(matches!(&m[0].parts[0],ChatPart::Tool{call_id,..} if call_id=="p"));
    apply(
        &mut m,
        TOOL,
        r#"{"messageID":"m","part":{"type":"tool","id":"p","callID":"other","name":"read","status":"success","output":"ok","endedAt":11}}"#,
    );
    apply(
        &mut m,
        TOOL,
        r#"{"messageID":"m","part":{"type":"tool","id":"p","name":"read","status":"invalid"}}"#,
    );
    assert!(
        matches!(m[0].parts.as_slice(),[ChatPart::Tool{status,output:Some(out),ended_at:Some(11.0),..}] if status=="success" && out=="ok")
    );
}
#[test]
fn snapshot_adds_tool_and_ignores_unknown() {
    let mut m = start();
    apply(
        &mut m,
        DONE,
        r#"{"message":{"id":"m","status":"stopped","parts":[{"type":"tool","name":"read","id":"p","status":"success","startedAt":2,"endedAt":4},{"type":"other","id":"x"}]}}"#,
    );
    assert_eq!(m[0].status, MessageStatus::Stopped);
    assert_eq!(m[0].parts.len(), 2);
    assert!(matches!(
        m[0].parts[1],
        ChatPart::Tool {
            started_at: Some(2.0),
            ended_at: Some(4.0),
            ..
        }
    ));
}
#[test]
fn snapshot_replaces_text() {
    let mut m = start();
    apply(
        &mut m,
        DONE,
        r#"{"messageID":"missing","message":{"parts":[{"type":"text","id":"text-0","text":"Final"}]}}"#,
    );
    assert_eq!(m[0].status, MessageStatus::Complete);
    assert_eq!(message_text(&m[0]), "Final");
}
#[test]
fn partial_snapshot_keeps_tool_and_timing() {
    let mut m = vec![];
    apply(&mut m, TOOL, RUNNING);
    apply(
        &mut m,
        DONE,
        r#"{"message":{"id":"m","parts":[{"type":"text","id":"t","text":"Answer"}]}}"#,
    );
    assert_eq!(m[0].parts.len(), 2);
    apply(
        &mut m,
        DONE,
        r#"{"message":{"id":"m","parts":[{"type":"tool","name":"read","status":"success","id":"p","endedAt":20}]}}"#,
    );
    assert!(matches!(
        m[0].parts[0],
        ChatPart::Tool {
            started_at: Some(10.0),
            ended_at: Some(20.0),
            ..
        }
    ));
    assert_eq!(message_text(&m[0]), "Answer");
}
#[test]
fn interrupted_and_unknown() {
    let mut m = start();
    apply(&mut m, "session.interrupted", r#"{"messageID":"missing"}"#);
    assert_eq!(m[0].status, MessageStatus::Stopped);
    let before = m.clone();
    for kind in ["session.unknown", "turn.outcome"] {
        apply(&mut m, kind, "{}");
    }
    assert_eq!(before, m);
}
#[test]
fn structured_error_survives_replay_and_failure() {
    let mut m = start();
    for _ in 0..2 {
        apply(
            &mut m,
            "session.error",
            r#"{"message":"Busy","code":"busy","retryable":true}"#,
        );
    }
    let failure = parse_owned(
        r#"{"id":"other","type":"session.execution.failed","data":{"message":"Failed"}}"#,
    )
    .unwrap();
    apply_message_event(&mut m, &failure, "en");
    assert_eq!(m[0].parts.len(), 2);
    assert_eq!(m[0].status, MessageStatus::Error);
    assert!(
        matches!(&m[0].parts[1],ChatPart::Error{message,code:Some(code),retryable:true,..} if message=="Busy" && code=="busy")
    );
    let mut empty = vec![];
    apply_message_event(&mut empty, &failure, "en");
    assert_eq!(empty[0].id, "error-other");
    assert_eq!(empty[0].status, MessageStatus::Error);
}
#[test]
fn unmatched_error_id_skips_older_streaming_assistant() {
    let mut m = start();
    apply(
        &mut m,
        "session.text.delta",
        r#"{"messageID":"new","delta":"Done"}"#,
    );
    apply(&mut m, DONE, r#"{"messageID":"new"}"#);
    assert_eq!(m[1].status, MessageStatus::Complete);
    let mut unnamed = m.clone();
    apply(&mut m, "session.error", r#"{"messageID":"missing"}"#);
    assert_eq!(m[0].status, MessageStatus::Streaming);
    assert_eq!(m[1].status, MessageStatus::Error);
    assert!(matches!(m[1].parts.last(), Some(ChatPart::Error { .. })));
    apply(&mut unnamed, "session.error", "{}");
    assert_eq!(unnamed[0].status, MessageStatus::Error);
    assert_eq!(unnamed[1].status, MessageStatus::Complete);
}
#[test]
fn localized_fallback_replay_and_plain() {
    let kind = "chat.fallback.notice";
    let mut m = vec![];
    for _ in 0..2 {
        apply_message_event(&mut m, &event(kind, r#"{"to":{"modelID":"mini"}}"#), "de");
    }
    assert_eq!(m.len(), 1);
    assert_eq!(m[0].role, Role::System);
    assert_eq!(
        message_text(&m[0]),
        "Nachdem das erste Modell fehlgeschlagen ist, wurde zu mini gewechselt."
    );
    m.clear();
    apply(&mut m, kind, r#"{"to":{"modelID":""}}"#);
    assert_eq!(
        message_text(&m[0]),
        "Switched to a fallback model after the first model failed."
    );
}
#[test]
fn first_receipt_replay_nested_and_hostile_summary() {
    let mut m = vec![];
    let kind = "session.artifact";
    for _ in 0..2 {
        apply(
            &mut m,
            kind,
            r#"{"sessionID":"s","messageID":"m","partID":"p","artifactID":"a","title":"Mail","url":"signed-url","document":{"documentID":"d","versionID":"v","version":1,"kind":"html"}}"#,
        );
    }
    assert_eq!(m.len(), 1);
    assert_eq!(m[0].status, MessageStatus::Streaming);
    assert!(matches!(
        m[0].parts.as_slice(),
        [ChatPart::Artifact { document: None, .. }]
    ));
    apply(
        &mut m,
        kind,
        r#"{"messageID":"m","part":{"id":"p2","artifactID":"b","title":"Nested","document":{"documentID":"d","versionID":"v","version":1,"kind":"markdown","url":"signed-url"}}}"#,
    );
    assert!(matches!(&m[0].parts[1],ChatPart::Artifact{document:Some(d),..} if d.kind=="markdown"));
    assert!(!format!("{m:?}").contains("signed-url"));
}
#[test]
fn snapshot_merges_artifact_lineage_by_id() {
    let mut m = vec![];
    apply(
        &mut m,
        "session.artifact",
        r#"{"messageID":"m","partID":"p","artifactID":"a","title":"Draft"}"#,
    );
    apply(
        &mut m,
        DONE,
        r#"{"message":{"id":"m","parts":[{"type":"artifact","id":"p","artifactID":"a","title":"Final","document":{"documentID":"d","versionID":"v","version":2,"kind":"markdown"}}]}}"#,
    );
    assert_eq!(m[0].status, MessageStatus::Complete);
    assert!(
        matches!(m[0].parts.as_slice(), [ChatPart::Artifact { id, document: Some(d), .. }]
        if id=="p" && d.document_id=="d" && d.version_id=="v" && d.version==2 && d.kind=="markdown")
    );
}
#[test]
fn malformed_artifacts_do_not_create_shells() {
    let mut m = vec![];
    for data in [
        r#"{"messageID":"m","partID":"p","title":"Mail"}"#,
        r#"{"messageID":"m","partID":"p","artifactID":"a"}"#,
        r#"{"messageID":"m","part":{"id":"","artifactID":"a","title":"Mail"}}"#,
    ] {
        apply(&mut m, "session.artifact", data);
        assert!(m.is_empty());
    }
}
#[test]
fn unpaired_compaction_end_creates_terminal_notice() {
    let mut n = vec![];
    let end = event(
        "session.compaction.ended",
        r#"{"sessionID":"s","text":"Only end"}"#,
    );
    apply_compaction_event(&mut n, &end);
    assert_eq!(n.len(), 1);
    assert_eq!(n[0].status, CompactionStatus::Ended);
    assert_eq!(n[0].summary.as_deref(), Some("Only end"));
}
#[test]
fn compaction_pairs_last_open_or_appends() {
    let mut n = vec![];
    let started = "session.compaction.started";
    for _ in 0..2 {
        apply_compaction_event(
            &mut n,
            &event(started, r#"{"sessionID":"s","reason":"auto"}"#),
        );
    }
    apply_compaction_event(&mut n, &event(started, "{}"));
    apply_compaction_event(
        &mut n,
        &event(
            "session.compaction.ended",
            r#"{"sessionID":"s","reason":"auto","text":"Summary"}"#,
        ),
    );
    assert_eq!(n.len(), 2);
    assert_eq!(n[0].status, CompactionStatus::Started);
    assert_eq!(n[1].summary.as_deref(), Some("Summary"));
    for reason in ["manual", "auto"] {
        apply_compaction_event(
            &mut n,
            &event(
                "session.compaction.failed",
                &format!(
                    r#"{{"sessionID":"s","reason":"{reason}","error":{{"message":"No model"}}}}"#
                ),
            ),
        );
    }
    assert_eq!(n.len(), 3);
    for i in [0, 2] {
        assert_eq!(n[i].status, CompactionStatus::Failed);
        assert_eq!(n[i].error.as_deref(), Some("No model"));
    }
}
#[test]
fn inbox_lifecycle() {
    let mut entries = inbox_from(
        200,
        r#"{"entries":[null,{"id":"m","sessionID":"s","kind":"user","delivery":"queue","created":2}]}"#,
    );
    assert_eq!(entries.len(), 1);
    for end in ["session.inbox.delivered", "session.inbox.cancelled"] {
        apply_inbox_event(
            &mut entries,
            &event(
                "session.inbox.enqueued",
                r#"{"sessionID":"s","messageID":"m","kind":"move","delivery":"queue"}"#,
            ),
        );
        apply_inbox_event(
            &mut entries,
            &event(
                "session.inbox.enqueued",
                r#"{"sessionID":"s","messageID":"m","kind":"bad","delivery":"queue"}"#,
            ),
        );
        assert_eq!(entries.len(), 1);
        assert_eq!(entries[0].created, 42.0);
        apply_inbox_event(
            &mut entries,
            &event(
                "session.inbox.delivery.changed",
                r#"{"messageID":"m","delivery":"steer"}"#,
            ),
        );
        assert_eq!(entries[0].delivery, InboxDelivery::Steer);
        apply_inbox_event(&mut entries, &event(end, r#"{"messageID":"m"}"#));
        assert!(entries.is_empty());
    }
}
#[test]
fn usage_requires_all_five_numbers() {
    let m=messages_from(200,r#"[{"id":"m","role":"assistant","usage":{"input":1,"output":2,"reasoning":3,"cache":{"read":4,"write":5}}},{"id":"n","role":"assistant","usage":{"input":6}}]"#).unwrap();
    assert_eq!(m[1].usage, None);
    assert_eq!(last_message_usage(&m).unwrap().cache_write, 5.0);
    assert_eq!(
        token_usage_from(
            &parse_owned(r#"{"input":1,"output":2,"reasoning":3,"cache":{"read":"4","write":5}}"#)
                .unwrap()
        ),
        None
    );
}
#[test]
fn denial_consumes_ask_and_deduplicates() {
    let mut tools = HashMap::from([("r".into(), "read".into())]);
    let mut noted = HashSet::new();
    let deny = parse_owned(r#"{"requestID":"r","decision":"deny"}"#).unwrap();
    assert_eq!(
        permission_denial_notice(&deny, &mut tools, &mut noted, "en")
            .unwrap()
            .1,
        "Denied read"
    );
    assert!(tools.is_empty());
    assert!(permission_denial_notice(&deny, &mut tools, &mut noted, "en").is_none());
    for data in [
        r#"{"requestID":"x","decision":"deny","outcome":"expired"}"#,
        r#"{"requestID":"x","decision":"deny","outcome":"cancelled"}"#,
        r#"{"requestID":"x","decision":"allow"}"#,
    ] {
        let reply = parse_owned(data).unwrap();
        assert!(permission_denial_notice(&reply, &mut tools, &mut noted, "en").is_none());
        assert!(!noted.contains("x"));
    }
    let generic = parse_owned(r#"{"requestID":"x","decision":"deny"}"#).unwrap();
    assert_eq!(
        permission_denial_notice(&generic, &mut tools, &mut noted, "en"),
        Some(("x".into(), "A tool request was denied".into()))
    );
}
