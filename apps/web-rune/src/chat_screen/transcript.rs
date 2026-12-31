use super::page_model::{MessagePage, PageError};
use super::{TranscriptData, inbox_from, last_message_usage, model};
use crate::bridge;

fn get(url: String) -> bridge::FetchRequest {
    bridge::FetchRequest {
        method: "GET".into(),
        url,
        body: None,
    }
}

/// Decrease the number of coherent turns on a 413, never fall back to an
/// unbounded endpoint or skip an individually oversized turn.
pub(super) async fn fetch_page(
    session_id: &str,
    before: Option<&str>,
) -> Result<MessagePage, PageError> {
    let mut limit = 20;
    let mut page = loop {
        let response = bridge::fetch(&get(model::page_url(session_id, limit, before)))
            .await
            .map_err(|_| PageError::Failed)?;
        match super::page_model::message_page_from(response.status, &response.body, session_id) {
            Err(PageError::Oversize) if limit > 1 => limit = (limit / 2).max(1),
            result => break result?,
        }
    };
    if before.is_some() && page.next_before.as_deref() == before {
        return Err(PageError::Failed);
    }
    let versions = bridge::fetch(&get(model::documents_url(session_id)))
        .await
        .ok()
        .map_or_else(Vec::new, |r| {
            model::document_versions_from(r.status, &r.body)
        });
    page.messages = model::merge_document_parts(page.messages, &versions);
    Ok(page)
}

/// Messages are authoritative; the shared history supplies the title.
pub(super) async fn fetch_transcript(session_id: &str) -> Result<TranscriptData, PageError> {
    let page = fetch_page(session_id, None).await?;
    let inbox_url = format!(
        "{}/inbox",
        model::messages_url(session_id)
            .strip_suffix("/messages")
            .ok_or(PageError::Failed)?
    );
    let inbox = bridge::fetch(&get(inbox_url))
        .await
        .ok()
        .map_or_else(Vec::new, |r| inbox_from(r.status, &r.body));
    Ok(TranscriptData {
        usage: last_message_usage(&page.messages),
        inbox,
        messages: page.messages,
        title: None,
        next_before: page.next_before,
    })
}
