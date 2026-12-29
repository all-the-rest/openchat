use super::*;
use create::{Form, Mode};
const SERVER: &str = "tasks-create-event-server";
const LOADING: &str = "tasks-create-events-loading";
#[derive(Default)]
pub(super) struct Discovery {
    pub servers_phase: Phase,
    pub phase: Phase,
    pub names: Vec<String>,
    pub server: String,
    pub events: Vec<Event>,
    pub selected: String,
    serial: u64,
}
pub(super) struct Event {
    name: String,
    description: String,
    delivery: Vec<String>,
    requires_args: bool,
}
impl Event {
    fn parse(v: &Value) -> Option<Self> {
        let name = field(v, "name").filter(|s| !s.trim().is_empty())?.into();
        let delivery = v
            .get("delivery")?
            .as_array()?
            .iter()
            .map(|d| d.as_str().map(String::from))
            .collect::<Option<_>>()?;
        let requires_args = match v.get("requiresArgs") {
            None => false,
            Some(flag) => flag.as_bool()?,
        };
        Some(Self {
            name,
            delivery,
            description: string(v, "description"),
            requires_args,
        })
    }
    fn reason(&self) -> Option<&'static str> {
        if !self.delivery.iter().any(|d| d == "push") {
            Some("tasks.create.eventNotPush")
        } else if self.requires_args {
            Some("tasks.create.eventNeedsArgs")
        } else {
            None
        }
    }
    fn key(&self) -> String {
        format!("tasks-create-event-option-{}", self.name)
    }
    fn label(&self) -> String {
        let mut parts = vec![self.name.clone()];
        if !self.description.is_empty() {
            parts.push(self.description.clone());
        }
        if !self.delivery.is_empty() {
            parts.push(with_text(
                "tasks.create.eventDelivery",
                &self.delivery.join(", "),
            ));
        }
        if let Some(reason) = self.reason() {
            parts.push(t(reason).into());
        }
        parts.join("\n")
    }
}
impl Discovery {
    pub fn selection(&self) -> Option<(&str, &str)> {
        (self.phase == Phase::Ready
            && self.servers_phase == Phase::Ready
            && self.names.contains(&self.server)
            && self
                .events
                .iter()
                .any(|e| e.name == self.selected && e.reason().is_none()))
        .then_some((&self.server, &self.selected))
    }
    pub fn begin_servers(&mut self) -> Option<(u64, FetchRequest)> {
        if matches!(self.servers_phase, Phase::Ready | Phase::Loading(_)) {
            return None;
        }
        self.serial += 1;
        self.servers_phase = Phase::Loading(self.serial);
        Some((self.serial, get("/api/apps")))
    }
    pub fn finish_servers(&mut self, serial: u64, result: Response) {
        if self.servers_phase != Phase::Loading(serial) {
            return;
        }
        let names = result
            .ok()
            .and_then(|body| rune_json::parse_owned(&body).ok())
            .and_then(|v| {
                let mut seen = HashSet::new();
                Some(
                    v.get("servers")?
                        .as_array()?
                        .iter()
                        .filter_map(|s| field(s, "name"))
                        .filter(|name| segment(name) && seen.insert(*name))
                        .map(String::from)
                        .collect::<Vec<_>>(),
                )
            });
        if let Some(names) = names {
            self.servers_phase = Phase::Ready;
            self.names = names;
            if !self.names.contains(&self.server) {
                self.server = self.names.first().cloned().unwrap_or_default();
            }
        } else {
            self.names.clear();
            self.servers_phase = Phase::Error;
        }
    }
    pub fn choose_server(&mut self, id: &str) {
        if !self.names.iter().any(|n| n == id) {
            return;
        }
        self.server = id.into();
        self.phase = Phase::Idle;
        self.selected.clear();
        self.events.clear();
    }
    pub fn begin(&mut self) -> Option<(u64, FetchRequest)> {
        if self.servers_phase != Phase::Ready
            || self.server.is_empty()
            || matches!(self.phase, Phase::Loading(_))
        {
            return None;
        }
        self.serial += 1;
        self.phase = Phase::Loading(self.serial);
        self.selected.clear();
        self.events.clear();
        Some((
            self.serial,
            get(&format!(
                "/api/apps/{}/events",
                crate::chat_screen::encode(&self.server)
            )),
        ))
    }
    pub fn finish(&mut self, serial: u64, result: Response) -> Option<String> {
        if self.phase != Phase::Loading(serial) {
            return None;
        }
        self.phase = Phase::Error;
        let body = match result {
            Err(Failure::Unsupported) => {
                self.phase = Phase::Unsupported;
                return None;
            }
            Err(_) => return None,
            Ok(body) => body,
        };
        let v = rune_json::parse_owned(&body).ok()?;
        if !v.get("eventsCapable")?.as_bool()? {
            self.phase = Phase::Unsupported;
            return None;
        }
        let mut seen = HashSet::new();
        let mut dup = HashSet::new();
        self.events = v
            .get("events")?
            .as_array()?
            .iter()
            .filter_map(Event::parse)
            .collect();
        for e in &self.events {
            if !seen.insert(e.name.clone()) {
                dup.insert(e.name.clone());
            }
        }
        self.events.retain(|e| !dup.contains(&e.name));
        self.phase = Phase::Ready;
        Some(
            self.events
                .iter()
                .find(|e| e.reason().is_none())
                .map(Event::key)
                .unwrap_or_else(|| format!("{SERVER}-trigger")),
        )
    }
}
pub(super) fn servers(s: &mut AppState) {
    if let Some((serial, request)) = s.tasks.schedules.form.discovery.begin_servers() {
        dispatch(s, request, move |s, _, result| {
            s.tasks
                .schedules
                .form
                .discovery
                .finish_servers(serial, result)
        });
    }
}
fn load(s: &mut AppState, tx: &mut Tx) {
    if let Some((serial, request)) = s.tasks.schedules.form.discovery.begin() {
        tx.focus(LOADING, false);
        dispatch(s, request, move |s, tx, result| {
            complete(s, tx, serial, result)
        });
    }
}
pub(super) fn complete(s: &mut AppState, tx: &mut Tx, serial: u64, result: Response) {
    let f = &mut s.tasks.schedules.form;
    if let Some(target) = f.discovery.finish(serial, result)
        && f.mode == Mode::Event
        && !s.history.narrow_open
    {
        settle_parked(tx, LOADING, target);
    }
}
fn picker(d: &Discovery, tokens: &Tokens) -> El {
    let ready = d
        .events
        .iter()
        .filter(|e| e.reason().is_none())
        .collect::<Vec<_>>();
    let mut group = col()
        .role("radiogroup")
        .label(t("tasks.create.eventsWatched"))
        .gap(4.)
        .child(line(tokens, t("tasks.create.eventsWatched")));
    for e in &d.events {
        let selected = e.name == d.selected;
        let off = e.reason().is_some();
        let name = e.name.clone();
        let key = e.key();
        let radio = rune_kit::RadioItem::new(e.label(), selected)
            .key(&key)
            .disabled(off)
            .on_select_tx(move |s: &mut AppState, _| {
                s.tasks.schedules.form.discovery.selected = name.clone()
            })
            .build(&crate::kit_adapter::kit_from_tokens(tokens))
            .test_id("tasks-create-event-option")
            .min_h(44.)
            .tab_index(
                if selected
                    || d.selected.is_empty() && ready.first().is_some_and(|r| r.name == e.name)
                {
                    0
                } else {
                    -1
                },
            )
            .on_key_preview(move |s: &mut AppState, ev: &rune::KeyEvent, tx: &mut Tx| {
                let d = &mut s.tasks.schedules.form.discovery;
                let ready = d
                    .events
                    .iter()
                    .filter(|e| e.reason().is_none())
                    .collect::<Vec<_>>();
                if let Some(i) = ready.iter().position(|e| e.key() == key)
                    && let Some(next) = timing::step(&ev.key, i, ready.len())
                {
                    d.selected = ready[next].name.clone();
                    tx.focus(ready[next].key(), true);
                    return true;
                }
                false
            });
        group = group.child(radio);
    }
    col()
        .gap(4.)
        .child(
            line(
                tokens,
                fmt(
                    "tasks.create.eventsReady",
                    &[("count", Arg::Int(ready.len() as i64))],
                ),
            )
            .role("status")
            .test_id("tasks-create-events-ready"),
        )
        .child(group)
}
pub(super) fn view(f: &Form, tokens: &Tokens) -> El {
    let d = &f.discovery;
    let mut el = col()
        .key("tasks-create-event-fields")
        .test_id("tasks-create-event-fields")
        .gap(8.);
    if d.servers_phase == Phase::Error {
        el = el
            .child(
                line(tokens, t("tasks.create.serversFailed"))
                    .role("alert")
                    .test_id("tasks-create-event-servers-error"),
            )
            .child(button(
                tokens,
                "tasks-create-event-servers-retry",
                "tasks-create-event-servers-retry",
                t("tasks.retry"),
                |s, _| servers(s),
            ));
    }
    let options = d
        .names
        .iter()
        .map(|name| (name.clone(), name.clone()))
        .collect::<Vec<_>>();
    let busy = matches!(d.phase, Phase::Loading(_));
    el = el
        .child(create::select(
            f,
            tokens,
            &options,
            Some(&d.server),
            true,
            busy || matches!(d.servers_phase, Phase::Loading(_)),
        ))
        .child(disabled(
            button(
                tokens,
                "tasks-create-events-list",
                "tasks-create-events-list",
                t("tasks.create.listEvents"),
                load,
            ),
            busy || d.server.is_empty() || d.servers_phase == Phase::Error,
        ))
        .child(line(tokens, t("tasks.create.eventHint")));
    let status = |k: &str, tag: &str| line(tokens, t(k)).key(tag).test_id(tag).role("status");
    let panel = match d.phase {
        Phase::Idle => return el,
        Phase::Loading(_) => status("tasks.create.eventsLoading", LOADING)
            .focusable(true)
            .tab_index(-1),
        Phase::Error => {
            status("tasks.create.eventsFailed", "tasks-create-events-error").role("alert")
        }
        Phase::Unsupported => status(
            "tasks.create.eventsUnsupported",
            "tasks-create-events-unsupported",
        ),
        Phase::Ready if d.events.is_empty() => {
            status("tasks.create.eventsEmpty", "tasks-create-events-empty")
        }
        Phase::Ready => picker(d, tokens),
    };
    el.child(panel)
}
