use super::{TranscriptData, inbox_from, last_message_usage, model};

/// Messages are authoritative; the shared history supplies the title.
pub(super) async fn fetch_transcript(session_id: &str) -> Option<TranscriptData> {
    use crate::bridge;
    let get = |url: String| bridge::FetchRequest {
        method: "GET".into(),
        url,
        body: None,
    };
    let messages = bridge::fetch(&get(model::messages_url(session_id)))
        .await
        .ok()
        .and_then(|r| model::messages_from(r.status, &r.body))?;
    let versions = bridge::fetch(&get(model::documents_url(session_id)))
        .await
        .ok()
        .map_or_else(Vec::new, |r| {
            model::document_versions_from(r.status, &r.body)
        });
    let inbox_url = format!(
        "{}/inbox",
        model::messages_url(session_id).strip_suffix("/messages")?
    );
    let inbox = bridge::fetch(&get(inbox_url))
        .await
        .ok()
        .map_or_else(Vec::new, |r| inbox_from(r.status, &r.body));
    Some(TranscriptData {
        usage: last_message_usage(&messages),
        inbox,
        messages: model::merge_document_parts(messages, &versions),
        title: None,
    })
}
