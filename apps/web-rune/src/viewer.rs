//! Standalone artifact seat. Document editing belongs to a session, not this route.
use crate::{
    app::AppState,
    app_router::{Route, percent_decode},
    bridge,
    chat_screen::encode,
    i18n,
};
use rune::{
    TextEdit,
    rune_json::{self, Value},
};
mod view;
pub(crate) use view::{action, label, status, transcript_link, view};
#[cfg(target_arch = "wasm32")]
mod browser;
#[cfg(test)]
mod tests;

fn t(key: &str) -> &'static str {
    i18n::text(i18n::key(key))
}

#[derive(Default, PartialEq, Debug, Clone, Copy)]
enum Phase {
    #[default]
    Gate,
    Loading,
    Ready,
    Missing,
    Error,
    Stale,
}
#[derive(PartialEq, Debug, Clone, Copy)]
enum Kind {
    App,
    Email,
    Source,
    Image,
    Pdf,
    File,
    Card,
}
#[derive(Debug)]
struct Meta {
    title: String,
    bytes: f64,
    created: String,
    url: String,
    expires: String,
    document: Option<(String, String)>,
    mime: String,
    kind: Kind,
}
fn string<'a>(v: &'a Value, k: &str) -> Option<&'a str> {
    v.get(k)?.as_str()
}
pub(crate) fn valid(id: &str) -> bool {
    id.len() == 64
        && id
            .bytes()
            .all(|b| b.is_ascii_digit() || matches!(b, b'a'..=b'f'))
}
fn number(v: &Value, key: &str) -> Option<f64> {
    v.get(key)?
        .as_f64()
        .filter(|x| x.is_finite() && x.fract() == 0. && *x >= 0.)
}
fn metadata(raw: &str, id: &str, pin: &str) -> Option<Meta> {
    let v = rune_json::parse_owned(raw).ok()?;
    if !valid(id) || string(&v, "id")? != id {
        return None;
    }
    let url = string(&v, "url")?;
    let mime = match v.get("mime") {
        None => "",
        Some(m) => m.as_str()?,
    };
    let document = if let Some(d) = v.get("document") {
        let version = number(d, "version")?;
        if version < 1. || string(d, "documentID")?.is_empty() || string(d, "versionID")?.is_empty()
        {
            return None;
        }
        Some((string(d, "kind")?.to_owned(), version.to_string()))
    } else {
        None
    };
    let trusted = bridge::is_trusted_artifact_url(url, id, pin);
    let kind = match document.as_ref().map(|(k, _)| k.as_str()) {
        Some("markdown" | "text") => Kind::Source,
        Some("html-email") if matches!(mime, "" | "text/html" | "text/html; charset=utf-8") => {
            if trusted {
                Kind::Email
            } else {
                Kind::Card
            }
        }
        Some(_) => return None,
        None if !trusted => Kind::Card,
        None => match mime {
            "" | "text/html" | "text/html; charset=utf-8" => Kind::App,
            "image/png" | "image/jpeg" | "image/webp" | "image/gif" => Kind::Image,
            "application/pdf" => Kind::Pdf,
            _ => Kind::File,
        },
    };
    Some(Meta {
        title: string(&v, "title")?.into(),
        bytes: number(&v, "bytes")?,
        created: string(&v, "createdAt")?.into(),
        expires: string(&v, "expiresAt")?.into(),
        url: url.into(),
        mime: mime.into(),
        kind,
        document,
    })
}
pub(crate) fn path(id: &str, download: bool) -> String {
    let suffix = if download { "/download" } else { "" };
    format!("/api/artifacts/{}{suffix}", encode(id))
}
fn return_to(s: &AppState) -> Route {
    if s.library.viewer_from == Some(Route::Images) {
        Route::Images
    } else {
        Route::Library
    }
}

#[derive(Default)]
struct Draft {
    signature: String,
    title: TextEdit,
    body: TextEdit,
    data: String,
    edited: bool,
    pending: Option<Box<Draft>>,
    copied: bool,
}
impl Draft {
    fn clipboard(&self) -> String {
        [
            self.title.text.as_str(),
            self.body.text.as_str(),
            self.data.as_str(),
        ]
        .into_iter()
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join("\n\n")
    }
}
#[derive(Clone, Copy, Debug, PartialEq, Default)]
struct Ticket(u64, u64);

#[derive(Default)]
pub(crate) struct State {
    visit: u64,
    seq: u64,
    id: String,
    phase: Phase,
    meta: Option<Meta>,
    source: Option<String>,
    verified: bool,
    recovered: bool,
    present: bool,
    refresh_failed: bool,
    downloading: bool,
    download_failed: bool,
    draft: Draft,
    feedback: u64,
    #[cfg(target_arch = "wasm32")]
    media: Option<browser::Media>,
    #[cfg(target_arch = "wasm32")]
    frame: Ticket,
}
impl State {
    fn ticket(&self) -> Ticket {
        Ticket(self.visit, self.seq)
    }
    fn advance(&mut self) -> Ticket {
        self.seq += 1;
        self.ticket()
    }
    fn replace(&mut self, draft: Draft) {
        self.feedback += 1;
        self.draft = draft;
    }
    fn result(&mut self, next: Draft) {
        if self.draft.signature == next.signature {
            return;
        }
        if self.draft.edited {
            self.draft.pending = Some(Box::new(next))
        } else {
            self.replace(next)
        }
    }
    fn kind(&self) -> Option<Kind> {
        self.meta.as_ref().map(|m| m.kind)
    }
    fn title(&self) -> &str {
        self.meta
            .as_ref()
            .map(|m| m.title.as_str())
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| t("artifacts.viewerTitle"))
    }
}
pub(crate) fn destination(s: &mut AppState) {
    s.viewer = State {
        visit: s.viewer.visit + 1,
        ..Default::default()
    };
    if let Route::Artifact(raw) = &s.route {
        s.viewer.id = percent_decode(&raw.replace('+', "%2B"));
    }
}
/// Called only after library_screen accepts the current visit's info ticket.
pub(crate) fn available(s: &mut AppState) {
    if valid(&s.viewer.id) {
        read(s, Read::Load)
    } else {
        s.viewer.phase = Phase::Missing
    }
}
#[derive(Clone, Copy, Debug, PartialEq)]
enum Read {
    Load,
    Recover,
    Refresh,
}
#[cfg(any(test, target_arch = "wasm32"))]
fn check_expiry(expires: f64, now: f64) -> Result<(), Phase> {
    if expires.is_finite() && expires > now {
        Ok(())
    } else {
        Err(Phase::Stale)
    }
}
fn finish(
    s: &mut AppState,
    ticket: Ticket,
    mode: Read,
    result: Result<Meta, Phase>,
    source: Option<String>,
) -> bool {
    let v = &mut s.viewer;
    if v.ticket() != ticket {
        return false;
    }
    match result {
        Ok(meta) => {
            v.meta = Some(meta);
            v.source = source.filter(|v| v.len() <= 1_048_576);
            v.refresh_failed = false;
            reset(s);
        }
        Err(_) if mode == Read::Refresh => v.refresh_failed = true,
        Err(_) if mode == Read::Recover => {
            v.phase = Phase::Stale;
            v.clear_media();
        }
        Err(phase) => v.phase = phase,
    }
    true
}
impl State {
    fn clear_media(&mut self) {
        #[cfg(target_arch = "wasm32")]
        {
            self.media = None;
        }
    }
}
fn refused(s: &mut AppState, name: &str) {
    let v = &mut s.viewer;
    if name == "silent" && v.recovered {
        v.verified = true;
        return;
    }
    v.clear_media();
    v.verified = false;
    if v.recovered || name == "expired" {
        v.advance();
        v.phase = Phase::Stale;
    } else {
        v.recovered = true;
        read(s, Read::Recover)
    }
}
fn read(s: &mut AppState, mode: Read) {
    let v = &mut s.viewer;
    if mode == Read::Load {
        v.phase = Phase::Loading;
        v.recovered = false;
        v.refresh_failed = false;
        v.meta = None;
        v.source = None;
        v.verified = false;
        v.clear_media();
    }
    let _ticket = v.advance();
    #[cfg(target_arch = "wasm32")]
    browser::request(s, _ticket, mode)
}
fn reset(s: &mut AppState) {
    let v = &mut s.viewer;
    if v.meta.is_none() {
        return;
    }
    v.advance();
    v.phase = Phase::Ready;
    v.verified = !matches!(v.kind(), Some(Kind::App | Kind::Email));
    #[cfg(target_arch = "wasm32")]
    browser::install(s)
}
fn download(s: &mut AppState) {
    let v = &mut s.viewer;
    if v.downloading || v.meta.is_none() {
        return;
    }
    v.downloading = true;
    v.download_failed = false;
    #[cfg(target_arch = "wasm32")]
    browser::download(s)
}
fn present(s: &mut AppState, tx: &mut rune::Tx, on: bool) {
    s.viewer.present = on;
    tx.focus(
        if on {
            "artifact-exit-present"
        } else {
            "artifact-present"
        },
        false,
    );
}
