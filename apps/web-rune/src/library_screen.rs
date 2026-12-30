//! ProtectedShell's two artifact list seats. Info settles before either list
//! mounts, so a pending pin cannot expose an image or move a focused tile.
use crate::{app::AppState, app_router::Route, bridge, i18n, theme::Tokens};
use rune::{
    El, Tx,
    rune_json::{self, Value},
};
mod browser;
mod model;
#[cfg(test)]
mod tests;
mod view;
use model::*;
pub(crate) use view::{status, view};

#[derive(Default)]
pub(crate) struct State {
    visit: u64,
    seq: u64,
    available: Option<bool>,
    origin: Option<String>,
    phase: Phase,
    retrying: bool,
    arrival: Arrival,
    // Viewer back-link seat for M4-2; never carry signed URLs across routes.
    pub(crate) viewer_from: Option<Route>,
}
#[derive(Default)]
enum Phase {
    #[default]
    Pending,
    Loading,
    Error,
    Ready(Groups),
}
#[derive(Clone, Copy, PartialEq, Eq)]
enum Read {
    Info,
    List,
}
#[derive(Clone, Copy)]
struct Ticket {
    visit: u64,
    seq: u64,
    read: Read,
}
impl Ticket {
    fn request(self) -> bridge::FetchRequest {
        bridge::FetchRequest {
            method: "GET".into(),
            url: match self.read {
                Read::Info => "/api/info",
                Read::List => "/api/artifacts",
            }
            .into(),
            body: None,
        }
    }
}
impl State {
    pub(crate) fn origin(&self) -> &str {
        self.origin.as_deref().unwrap_or_default()
    }
    pub(crate) fn available(&self) -> bool {
        self.available == Some(true)
    }
    fn begin(&mut self, read: Read) -> Ticket {
        self.seq += 1;
        self.retrying = read == Read::List && matches!(self.phase, Phase::Error);
        self.phase = if read == Read::List {
            Phase::Loading
        } else {
            Phase::Pending
        };
        Ticket {
            visit: self.visit,
            seq: self.seq,
            read,
        }
    }
}
fn page(route: &Route) -> Option<&'static str> {
    match route {
        Route::Library => Some("library"),
        Route::Images => Some("images"),
        _ => None,
    }
}
pub(crate) fn status_key(route: &Route) -> &'static str {
    if *route == Route::Images {
        "images-status"
    } else {
        "library-status"
    }
}
fn start(s: &mut AppState, read: Read) {
    let ticket = s.library.begin(read);
    browser::send(s, ticket)
}
pub(crate) fn destination(s: &mut AppState) {
    let m = &mut s.library;
    m.visit += 1;
    m.phase = Phase::Pending;
    m.arrival = Default::default();
    // Only the activating list row can set this, after navigate succeeds.
    m.viewer_from = None;
    if let Some(name) = page(&s.route) {
        m.arrival = Arrival::read(name);
        // Reconfirm the pin on every direct/list visit, even with cached nav.
        start(s, Read::Info);
    } else if matches!(s.route, Route::Artifact(_)) || (s.history.pending && m.available.is_none()) {
        // A viewer visit must reconfirm the same gate as a list visit, even
        // when the shell already knows to show the library navigation link.
        start(s, Read::Info)
    }
}
#[cfg(any(test, target_arch = "wasm32"))]
pub(crate) fn identity_boundary(s: &mut AppState) {
    for name in ["library", "images"] {
        for field in ["scroll", "focus"] {
            browser::store(field, name, None)
        }
    }
    s.library = State {
        visit: s.library.visit,
        ..Default::default()
    };
    destination(s)
}
fn displaced(tx: &Tx, route: &Route) -> bool {
    tx.focused().is_none_or(|key| key == status_key(route))
}
fn complete(s: &mut AppState, tx: &mut Tx, ticket: Ticket, body: Option<&str>) -> bool {
    let m = &mut s.library;
    if ticket.visit != m.visit || ticket.seq != m.seq {
        return false;
    }
    m.seq += 1;
    let name = page(&s.route);
    match ticket.read {
        Read::Info => {
            (m.available, m.origin) = surface(body);
            if name.is_none() && !matches!(s.route, Route::Artifact(_)) {
                return true;
            }
            if !m.available() {
                if tx.replace_url("/").is_ok() {
                    s.apply_url("/");
                    let _ = bridge::set_document(s.route_title(), s.locale());
                    if tx
                        .focused()
                        .is_none_or(|key| matches!(key, "images-status" | "library-status"))
                    {
                        tx.focus("app-title", false)
                    }
                }
            } else if let Some(name) = name {
                if !m.arrival.returning() && displaced(tx, &s.route) {
                    tx.focus(format!("{name}-heading"), false)
                }
                start(s, Read::List)
            } else {
                crate::viewer::available(s)
            }
        }
        Read::List => {
            let Some(name) = name else { return false };
            if let Some(groups) = body.and_then(|raw| partition(raw, m.origin.as_deref())) {
                m.phase = Phase::Ready(groups);
                // Restore after layout, including when a narrow drawer hid the list.
            } else {
                m.phase = Phase::Error;
                if m.retrying && displaced(tx, &s.route) {
                    tx.focus(format!("{name}-retry"), false)
                }
            }
        }
    }
    true
}
#[derive(Default)]
struct Arrival {
    offset: f32,
    opener: Option<String>,
    done: bool,
}
impl Arrival {
    fn read(name: &str) -> Self {
        Self {
            offset: position(
                browser::read("scroll", name)
                    .and_then(|v| v.parse().ok())
                    .unwrap_or_default(),
            ),
            opener: browser::read("focus", name).filter(|id| valid_id(id)),
            done: false,
        }
    }
    fn returning(&self) -> bool {
        self.offset > 0. || self.opener.is_some()
    }
}
fn position(value: f32) -> f32 {
    if value.is_finite() {
        value.round().clamp(0., 100_000.)
    } else {
        0.
    }
}
fn restore(s: &mut AppState, tx: &mut Tx, visit: u64) {
    let m = &mut s.library;
    let Phase::Ready(groups) = &m.phase else {
        return;
    };
    if m.visit != visit || m.arrival.done {
        return;
    }
    let Some(name) = page(&s.route) else { return };
    let arrival = &mut m.arrival;
    arrival.done = true;
    browser::store("focus", name, None);
    if (arrival.returning() || m.retrying) && displaced(tx, &s.route) {
        let target = arrival
            .opener
            .take()
            .filter(|id| groups.visible(id, s.route == Route::Images))
            .map(|id| format!("artifact-link-{id}"))
            .unwrap_or_else(|| format!("{name}-heading"));
        tx.focus(target, false);
    }
    tx.scroll_to_instant(format!("{name}-scroll"), 0., arrival.offset);
}
