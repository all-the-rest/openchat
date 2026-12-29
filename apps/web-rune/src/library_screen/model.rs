use super::*;
use std::collections::HashSet;

pub(super) fn surface(body: Option<&str>) -> (Option<bool>, Option<String>) {
    let root = body.and_then(|raw| rune_json::parse_owned(raw).ok());
    let artifacts = root.as_ref().and_then(|v| v.get("artifacts"));
    if !matches!(
        artifacts.and_then(|v| v.get("available")),
        Some(Value::Bool(true))
    ) {
        return (Some(false), None);
    }
    let pin = artifacts
        .and_then(|v| v.get("origin"))
        .and_then(Value::as_str)
        .map(|v| v.trim_end_matches('/').to_owned());
    (Some(true), pin)
}
pub(super) fn valid_id(id: &str) -> bool {
    id.len() == 64
        && id
            .bytes()
            .all(|b| b.is_ascii_digit() || matches!(b, b'a'..=b'f'))
}
pub(super) struct Item {
    pub id: String,
    pub title: String,
    pub bytes: f64,
    pub date: String,
    pub thumbnail: Option<String>,
}
impl Item {
    pub fn target(&self) -> Route {
        Route::Artifact(crate::chat_screen::encode(&self.id))
    }
}
#[derive(Default)]
pub(super) struct Groups {
    pub documents: Vec<Item>,
    pub images: Vec<Item>,
    pub files: Vec<Item>,
    pub image_count: usize,
}
impl Groups {
    pub fn empty(&self, images: bool) -> bool {
        self.images.is_empty() && (images || self.documents.is_empty() && self.files.is_empty())
    }
    pub fn visible(&self, id: &str, images: bool) -> bool {
        self.images.iter().any(|i| i.id == id)
            || !images && self.documents.iter().chain(&self.files).any(|i| i.id == id)
    }
}
/// One pass preserves the server's newest-first order. Only trusted images
/// retain a signed URL; a rejected image remains reachable as a file row.
pub(super) fn partition(body: &str, pin: Option<&str>) -> Option<Groups> {
    let root = rune_json::parse_owned(body).ok()?;
    let rows = root.get("artifacts").unwrap_or(&root).as_array()?;
    let mut ids = HashSet::new();
    let mut groups = Groups::default();
    for row in rows {
        let string = |key: &str| row.get(key)?.as_str();
        let id = string("id")?;
        let bytes = row.get("bytes")?.as_f64()?;
        let title = string("title")?;
        if !valid_id(id)
            || !ids.insert(id)
            || title.trim().is_empty()
            || !(0.0..=9_007_199_254_740_991.).contains(&bytes)
            || bytes.fract() != 0.
        {
            return None;
        }
        let mut item = Item {
            id: id.into(),
            title: title.into(),
            bytes,
            date: string("createdAt")?.into(),
            thumbnail: None,
        };
        let mime = match row.get("mime") {
            None => "",
            Some(v) => v.as_str()?,
        };
        match mime {
            "" | "text/html" | "text/html; charset=utf-8" | "application/pdf" => {
                groups.documents.push(item)
            }
            "image/png" | "image/jpeg" | "image/gif" | "image/webp" => {
                groups.image_count += 1;
                if let Some(url) = string("url").filter(|url| {
                    pin.is_some_and(|origin| bridge::is_trusted_artifact_url(url, id, origin))
                }) {
                    item.thumbnail = Some(url.into());
                    groups.images.push(item)
                } else {
                    groups.files.push(item)
                }
            }
            _ => groups.files.push(item),
        }
    }
    Some(groups)
}
