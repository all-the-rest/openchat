use super::*;
use rune::rune_json::{self, Value};

pub(super) const DOCUMENTS: &str = "/api/artifacts/documents";
pub(super) const CAP: usize = 1_048_576;
#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) struct Target {
    pub session: String,
    pub doc: String,
    pub clicked: String,
    pub content: String,
    pub kind: String,
    pub title: String,
}
#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) struct Version {
    pub id: String,
    pub kind: String,
    pub content: String,
    pub title: String,
    pub number: u64,
    pub date: String,
    pub bytes: usize,
}
#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) struct Snapshot {
    pub parent: Version,
    pub content: String,
    pub revision: u64,
}
pub(super) fn allowed_kind(kind: &str) -> bool {
    matches!(kind, "text" | "markdown" | "html-email")
}
pub(super) fn valid_segment(value: &str) -> bool {
    !matches!(value, "" | "." | "..") && !value.chars().any(char::is_control)
}
fn field<'a>(v: &'a Value, k: &str) -> Option<&'a str> {
    v.get(k)?.as_str()
}
fn uint(v: &Value, k: &str) -> Option<u64> {
    v.get(k)?
        .as_f64()
        .filter(|x| x.fract() == 0. && *x >= 0. && *x <= 9_007_199_254_740_991.)
        .map(|x| x as u64)
}
fn version(v: &Value, target: &Target, fallback: Option<&Version>) -> Option<Version> {
    let id = field(v, "versionID")?;
    let content = field(v, "contentID")?;
    let number = uint(v, "version")?;
    let kind = field(v, "kind")?;
    if !valid_segment(id)
        || !viewer::valid(content)
        || number == 0
        || field(v, "documentID")? != target.doc
        || !allowed_kind(kind)
    {
        return None;
    }
    let (title, bytes) = if let Some(known) = fallback {
        (known.title.clone(), 0)
    } else {
        field(v, "url")?;
        field(v, "expiresAt")?;
        (
            field(v, "title")?.to_owned(),
            usize::try_from(uint(v, "bytes")?).ok()?,
        )
    };
    Some(Version {
        id: id.into(),
        kind: kind.into(),
        content: content.into(),
        title,
        number,
        date: field(v, "createdAt")?.into(),
        bytes,
    })
}
pub(super) fn lineage(body: &str, target: &Target) -> Option<Vec<Version>> {
    let mut ids = std::collections::HashSet::new();
    let rows = rune_json::parse_owned(body)
        .ok()?
        .as_array()?
        .iter()
        .map(|v| version(v, target, None))
        .collect::<Option<Vec<_>>>()?;
    if rows.is_empty()
        || !rows.iter().all(|v| ids.insert(&v.id))
        || rows.windows(2).any(|p| p[0].number <= p[1].number)
    {
        return None;
    }
    Some(rows)
}
pub(super) fn versions_url(doc: &str) -> String {
    format!("{DOCUMENTS}/{}/versions", encode(doc))
}
pub(super) fn payload(target: &Target, save: &Snapshot) -> String {
    let fields = [
        ("title", save.parent.title.as_str()),
        ("kind", &save.parent.kind),
        ("content", &save.content),
        ("documentID", &target.doc),
        ("parentVersionID", &save.parent.id),
        ("sessionID", &target.session),
    ];
    rune_json::to_string(&Value::Object(
        fields
            .into_iter()
            .map(|(k, v)| (k.into(), Value::String(v.into())))
            .collect(),
    ))
    .expect("string fields")
}
#[derive(Debug)]
pub(super) enum Outcome {
    Saved(Version),
    Conflict(Option<Version>, u64),
    Invalid,
    Failed,
}
pub(super) fn outcome(status: u16, body: &str, target: &Target, parent: &Version) -> Outcome {
    if status == 400 {
        return Outcome::Invalid;
    }
    let Ok(v) = rune_json::parse_owned(body) else {
        return Outcome::Failed;
    };
    match status {
        201 => version(&v, target, None)
            .filter(|entry| {
                entry.number == parent.number + 1
                    && entry.kind == parent.kind
                    && field(&v, "sessionID").is_none_or(|session| session == target.session)
                    && entry.id != parent.id
                    && field(&v, "parentVersionID") == Some(parent.id.as_str())
            })
            .map(Outcome::Saved)
            .unwrap_or(Outcome::Failed),
        409 if v.get("error").and_then(|e| field(e, "code")) == Some("artifact_conflict") => {
            if field(&v, "parentVersionID").is_some_and(|id| id != parent.id) {
                return Outcome::Failed;
            }
            let current = v
                .get("current")
                .and_then(|record| version(record, target, Some(parent)));
            let base = v
                .get("parent")
                .and_then(|p| uint(p, "version"))
                .unwrap_or(parent.number);
            Outcome::Conflict(current, base)
        }
        _ => Outcome::Failed,
    }
}
