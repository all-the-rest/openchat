use super::*;
use crate::kit_adapter::kit_from_tokens;
use rune_kit::{ComboboxState, TextArea, TextInput};
#[derive(Default, Clone, Copy, PartialEq, Eq, Debug)]
pub(super) enum Mode {
    #[default]
    After,
    At,
    Every,
    Cron,
    Event,
}
impl Mode {
    pub fn recurring(self) -> bool {
        matches!(self, Self::Every | Self::Cron)
    }
}
#[derive(PartialEq)]
struct Draft {
    session: String,
    mode: Mode,
    fields: [String; 7],
    server: String,
    event: String,
}
pub(super) struct Form {
    submitted: Option<Draft>,
    pub generation: u64,
    pub mode: Mode,
    pub session: String,
    pub fields: [TextEdit; 7],
    pub errors: validation::Errors,
    pub creating: bool,
    pub saved: bool,
    pub discovery: events::Discovery,
    combos: [ComboboxState; 2],
}
impl Default for Form {
    fn default() -> Self {
        Self {
            submitted: None,
            generation: 0,
            fields: ["", "30 minutes", "", "1 hour", "0 9 * * 1", "", ""].map(TextEdit::new),
            mode: Mode::After,
            session: String::new(),
            combos: Default::default(),
            errors: [None; 7],
            creating: false,
            saved: false,
            discovery: Default::default(),
        }
    }
}
impl Form {
    fn snapshot(&self, board: &Board) -> Option<Draft> {
        Some(Draft {
            session: self.selected(board)?.into(),
            mode: self.mode,
            fields: self.fields.each_ref().map(|edit| edit.text.clone()),
            server: self.discovery.server.clone(),
            event: self.discovery.selected.clone(),
        })
    }
    fn selected<'a>(&'a self, board: &'a Board) -> Option<&'a str> {
        board
            .session(&self.session)
            .or_else(|| board.sessions.first())
            .map(|s| s.id.as_str())
    }
    fn can_submit(&self, board: &Board) -> bool {
        !self.creating
            && self.selected(board).is_some()
            && (self.mode != Mode::Event || self.discovery.selection().is_some())
    }
    fn payload(&self) -> Option<String> {
        let [prompt, after, at, every, cron, zone, end] =
            self.fields.each_ref().map(|e| e.text.as_str());
        let pair = |k: &str, v: &str| (k.to_owned(), Value::String(v.into()));
        let mut body = vec![pair("prompt", prompt.trim())];
        body.push(match self.mode {
            Mode::After => (
                "ends".into(),
                Value::Object(vec![pair("after", after.trim())]),
            ),
            Mode::At => (
                "ends".into(),
                Value::Object(vec![pair("at", &validation::wire_instant(at)?)]),
            ),
            Mode::Every => pair("every", every.trim()),
            Mode::Cron => pair("cron", cron.trim()),
            Mode::Event => {
                let (server, event) = self.discovery.selection()?;
                (
                    "event".into(),
                    Value::Object(vec![pair("server", server), pair("event", event)]),
                )
            }
        });
        if self.mode.recurring() {
            if !zone.trim().is_empty() {
                body.push(pair("timezone", zone.trim()));
            }
            if !end.is_empty() {
                body.push(pair("endDate", &validation::wire_instant(end)?));
            }
        }
        rune_json::to_string(&Value::Object(body)).ok()
    }
}
impl Store {
    pub(super) fn create(&mut self, now: f64) -> Result<Option<FetchRequest>, &'static str> {
        let f = &mut self.schedules.form;
        let Some(board) = &self.board else {
            return Ok(None);
        };
        if !f.can_submit(board) {
            return Ok(None);
        }
        f.errors = validation::validate(f, now);
        if let Some(i) = f.errors.iter().position(Option::is_some) {
            return Err(FIELDS[i].0);
        }
        let Some(body) = f.payload() else {
            return Ok(None);
        };
        let Some(snapshot) = f.snapshot(board) else {
            return Ok(None);
        };
        let url = session_path(&snapshot.session, "schedules");
        f.submitted = Some(snapshot);
        f.creating = true;
        self.schedules.form.generation = self.schedules.start_feedback();
        Ok(Some(FetchRequest {
            method: "POST".into(),
            url,
            body: Some(body),
        }))
    }
}
impl Store {
    pub(super) fn created(&mut self, result: Response) -> bool {
        let state = &mut self.schedules;
        let f = &mut state.form;
        let Some(submitted) = f.submitted.take() else {
            return false;
        };
        let current = f.generation == state.feedback;
        if let Some(r) = result
            .ok()
            .and_then(|body| rune_json::parse_owned(&body).ok())
            .and_then(|v| schedules::Schedule::parse(&v))
        {
            if self.board.as_ref().and_then(|b| f.snapshot(b)).as_ref() == Some(&submitted) {
                f.fields[0] = TextEdit::new("");
            }
            f.saved = true;
            if current {
                state.banner = None;
                state.notice = r.summary();
            }
            true
        } else {
            if current {
                state.banner = Some("tasks.create.failed");
            }
            f.creating = false;
            false
        }
    }
}
fn submit(s: &mut AppState, tx: &mut Tx) {
    #[cfg(target_arch = "wasm32")]
    let now = js_sys::Date::now();
    #[cfg(not(target_arch = "wasm32"))]
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs_f64()
        * 1000.;
    match s.tasks.create(now) {
        Err(key) => tx.focus_in(key, "input", false),
        Ok(None) => {}
        Ok(Some(request)) => {
            tx.focus(schedules::NOTICE, false);
            dispatch(s, request, |s, tx, result| {
                if s.tasks.created(result) {
                    refresh(s);
                } else if s.tasks.schedules.form.generation == s.tasks.schedules.feedback
                    && !s.history.narrow_open
                    && matches!(tx.focused(), None | Some(schedules::NOTICE))
                {
                    tx.focus("tasks-create-submit", false);
                }
            });
        }
    }
}
const FIELDS: [(&str, &str, &str, usize); 7] = [
    (
        "tasks-create-prompt",
        "tasks.create.prompt",
        "tasks.create.promptHint",
        4000,
    ),
    ("tasks-create-duration", "tasks.create.duration", "", 32),
    ("tasks-create-datetime", "tasks.create.datetime", "", 32),
    ("tasks-create-every", "tasks.create.duration", "", 32),
    (
        "tasks-create-cron",
        "tasks.create.cronField",
        "tasks.create.cronHint",
        64,
    ),
    (
        "tasks-create-timezone",
        "tasks.create.timezone",
        "tasks.create.timezoneHint",
        16,
    ),
    (
        "tasks-create-enddate",
        "tasks.create.endDate",
        "tasks.create.endDateHint",
        32,
    ),
];
pub(super) fn input(f: &Form, tokens: &Tokens, i: usize) -> El {
    let kit = &kit_from_tokens(tokens);
    let (id, k, hint, max) = FIELDS[i];
    let required = i <= 4;
    let label = if required {
        format!("{} {}", t(k), t("apps.add.required"))
    } else {
        t(k).to_owned()
    };
    let error = f.errors[i].map(t);
    let hint = (!hint.is_empty()).then(|| t(hint));
    let help = hint.into_iter().chain(error).collect::<Vec<_>>().join(" ");
    let field = &f.fields[i];
    let budget = rune::InputBudget::utf16_user(max);
    // An ISO sample in the exact wire format, not a localized display date.
    #[cfg(target_arch = "wasm32")]
    let example = format!(
        "{}Z",
        &String::from(js_sys::Date::new(&(js_sys::Date::now() + 86_400_000.).into()).to_iso_string())
            [..16]
    );
    #[cfg(not(target_arch = "wasm32"))]
    let example = String::new();
    let mut control = if i == 0 {
        TextArea::new(field)
            .label(label.clone())
            .description(help.clone())
            .width(None)
            .rows(3)
            .return_inserts_newline(true)
            .input_budget(budget)
            .required(true)
            .invalid(error.is_some())
            .on_edit(|s: &mut AppState| &mut s.tasks.schedules.form.fields[0])
            .on_change(|s: &mut AppState, _| s.tasks.schedules.form.errors[0] = None)
            .build(kit)
    } else {
        TextInput::new(field)
            .label(label.clone())
            .description(help.clone())
            .width(None)
            .height(44.)
            .input_budget(budget)
            .required(required)
            .invalid(error.is_some())
            .placeholder(if i == 4 {
                t("tasks.create.cronPlaceholder")
            } else if i == 2 || i == 6 {
                &example
            } else {
                ""
            })
            .on_edit(move |s: &mut AppState| &mut s.tasks.schedules.form.fields[i])
            .on_change(move |s: &mut AppState, _| s.tasks.schedules.form.errors[i] = None)
            .on_submit(submit)
            .build(kit)
    };
    // Rune exposes a single described_by target; combine hint + error there.
    let mut group = col()
        .key(format!("{id}-field"))
        .gap(4.)
        .child(line(tokens, label));
    if !help.is_empty() {
        control = control.description(help).described_by(format!("{id}-help"));
    }
    group = group.child(control.key(id).test_id(id).min_h(44.));
    let mut help = col().key(format!("{id}-help"));
    if let Some(hint) = hint {
        help = help.child(line(tokens, hint).key(format!("{id}-hint")));
    }
    if let Some(error) = error {
        help = help.child(
            line(tokens, error)
                .key(format!("{id}-error"))
                .color(kit.c.danger.fg),
        );
    }
    group.child(help)
}
pub(super) fn select(
    f: &Form,
    tokens: &Tokens,
    options: &[(String, String)],
    selected: Option<&str>,
    server: bool,
    off: bool,
) -> El {
    let (id, label) = if server {
        ("tasks-create-event-server", t("tasks.create.eventServer"))
    } else {
        ("tasks-create-session", t("tasks.create.destination"))
    };
    let i = usize::from(server);
    crate::components::single_select(
        tokens,
        &kit_from_tokens(tokens),
        &f.combos[i],
        options,
        selected,
        id,
        label,
        label,
        label,
        label,
        t("session.noMatch"),
        (!server).then(|| t("tasks.create.sessionHint")),
        None,
        off,
        move |s: &mut AppState| &mut s.tasks.schedules.form.combos[i],
        move |s: &mut AppState, id, _| {
            let f = &mut s.tasks.schedules.form;
            if server {
                f.discovery.choose_server(id);
            } else {
                f.session = id.into();
            }
        },
    )
    .key(format!("{id}-field"))
    .test_id(id)
}
pub(super) fn view(f: &Form, board: &Board, tokens: &Tokens) -> El {
    let mut form = col()
        .key("tasks-create-form")
        .test_id("tasks-create-form")
        .role("form")
        .labelled_by("tasks-create-title")
        .gap(8.)
        .px(12.)
        .py(12.)
        .border(1., tokens.border_subtle())
        .radius(tokens.radius_sm())
        .fill(tokens.bg_surface())
        .child(heading(
            tokens,
            "tasks-create-title",
            t("tasks.create.title"),
            3,
        ));
    if board.sessions.is_empty() {
        form = form.child(line(tokens, t("tasks.create.noSessions")));
    }
    let options = board
        .sessions
        .iter()
        .map(|s| (s.id.clone(), board.title(&s.id).into()))
        .collect::<Vec<_>>();
    form = form
        .child(select(f, tokens, &options, f.selected(board), false, false))
        .child(input(f, tokens, 0))
        .child(timing::view(f, tokens));
    if f.mode.recurring() {
        form = form.child(input(f, tokens, 5)).child(input(f, tokens, 6));
    }
    let off = !f.can_submit(board);
    let hint = if f.mode == Mode::Event && f.selected(board).is_some() && off && !f.creating {
        t("tasks.create.pickEventHint")
    } else {
        ""
    };
    form.child(line(tokens, t("tasks.create.notificationNote")))
        .child(line(tokens, hint).key("tasks-create-submit-hint"))
        .child(disabled(
            button(
                tokens,
                "tasks-create-submit",
                "tasks-create-submit",
                t("tasks.create.submit"),
                submit,
            )
            .described_by("tasks-create-submit-hint")
            .fill(tokens.bg_selected()),
            off,
        ))
}
