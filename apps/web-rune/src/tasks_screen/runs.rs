use super::*;
use schedules::{Schedule, State};
pub(super) struct History {
    pub creation: schedules::Creation,
    pub open: bool,
    pub phase: Phase,
    pub rows: Vec<Run>,
}
pub(super) struct Run {
    id: String,
    pub started: f64,
    duration: f64,
    outcome: String,
    trigger: String,
    action: String,
    output: String,
    error: String,
    message: String,
}
impl Run {
    fn parse(v: &Value) -> Option<Self> {
        Some(Self {
            id: field(v, "id").filter(|s| segment(s))?.into(),
            started: timestamp(v, "startedAt")?,
            duration: v.get("durationMs")?.as_f64()?.max(0.),
            outcome: field(v, "outcome")?.into(),
            trigger: field(v, "trigger")?.into(),
            action: field(v, "action")?.into(),
            output: string(v, "output"),
            error: string(v, "error"),
            message: field(v, "messageID")
                .filter(|s| segment(s))
                .unwrap_or_default()
                .into(),
        })
    }
    fn label(&self) -> &str {
        t(match self.outcome.trim().to_ascii_lowercase().as_str() {
            "ok" | "success" | "completed" => "tasks.runs.outcomeOk",
            "error" | "failed" => "tasks.runs.outcomeFailed",
            "fired" => "tasks.runs.outcomeFired",
            "running" => "tasks.runs.outcomeRunning",
            "cancelled" | "canceled" => "tasks.runs.outcomeCancelled",
            _ => return &self.outcome,
        })
    }
    fn view(&self, r: &Schedule, tokens: &Tokens) -> El {
        let key = format!("tasks-run-{}-{}-{}", r.id.len(), r.id, self.id);
        let mut el = col()
            .key(&key)
            .test_id("tasks-run")
            .role("listitem")
            .gap(4.)
            .px(12.)
            .py(8.)
            .fill(tokens.bg_app())
            .border(1., tokens.border_subtle())
            .child(line(tokens, self.label()).test_id("tasks-run-outcome"))
            .child(
                line(tokens, dated("tasks.runs.started", self.started))
                    .test_id("tasks-run-started"),
            )
            .child(
                line(
                    tokens,
                    fmt(
                        "tasks.runs.duration",
                        &[("duration", Arg::Text(&duration(self.duration)))],
                    ),
                )
                .test_id("tasks-run-duration"),
            )
            .child(line(tokens, with_text("tasks.runs.trigger", &self.trigger)))
            .child(line(tokens, with_text("tasks.runs.action", &self.action)));
        for (value, label, id) in [
            (&self.output, "tasks.runs.outputLabel", "tasks-run-output"),
            (
                &self.error,
                "tasks.runs.errorLabel",
                "tasks-run-error-preview",
            ),
        ] {
            if !value.is_empty() {
                el = el
                    .child(line(tokens, t(label)))
                    .child(line(tokens, value).test_id(id).max_lines(4));
            }
        }
        if !self.message.is_empty() && !r.session.is_empty() {
            el = el.child(
                link(
                    tokens,
                    "tasks-run-session",
                    &format!("{key}-session"),
                    t("tasks.runs.openResult"),
                    Route::Chat {
                        session_id: r.session.clone(),
                        message_id: Some(self.message.clone()),
                    },
                )
                .label(dated("tasks.runs.openResultFrom", self.started)),
            );
        }
        el
    }
}
fn duration(ms: f64) -> String {
    let (value, unit, digits) = if ms < 1000. {
        (ms.round(), "millisecond", 0)
    } else if ms < 60_000. {
        (ms / 1000., "second", 1)
    } else {
        (ms / 60_000., "minute", 1)
    };
    #[cfg(target_arch = "wasm32")]
    {
        use js_sys::{Array, Intl::NumberFormat, Object, Reflect};
        use wasm_bindgen::JsValue;
        let options = Object::new();
        for (k, v) in [
            ("unit", JsValue::from(unit)),
            ("style", "unit".into()),
            ("maximumFractionDigits", digits.into()),
        ] {
            let _ = Reflect::set(&options, &k.into(), &v);
        }
        NumberFormat::new(&Array::of1(&i18n::active_locale().into()), &options)
            .format()
            .call1(&JsValue::NULL, &value.into())
            .ok()
            .and_then(|v| v.as_string())
            .unwrap_or_default()
    }
    #[cfg(not(target_arch = "wasm32"))]
    {
        let _ = unit;
        format!("{value:.prec$}", prec = digits)
    }
}
impl Store {
    pub(super) fn toggle_runs(&mut self, id: &str, retry: bool) -> Option<(u64, FetchRequest)> {
        let r = self.board.as_ref()?.schedule(id)?;
        let state = &mut self.schedules;
        let h = state.runs.entry(id.into()).or_insert_with(|| History {
            creation: r.creation(),
            open: false,
            phase: Phase::Idle,
            rows: vec![],
        });
        if retry {
            if !h.open || h.phase != Phase::Error {
                return None;
            }
        } else {
            h.open = !h.open;
            if !h.open || h.phase != Phase::Idle {
                return None;
            }
        }
        state.serial += 1;
        h.phase = Phase::Loading(state.serial);
        Some((
            state.serial,
            get(&format!("{}/runs?limit=20", schedules::path(id))),
        ))
    }
}
impl History {
    pub fn finish(&mut self, serial: u64, result: Response) -> bool {
        if self.phase != Phase::Loading(serial) {
            return false;
        }
        self.phase = match result {
            Err(Failure::Unsupported) => Phase::Unsupported,
            Err(_) => Phase::Error,
            Ok(body) => {
                if let Some(rows) = rune_json::parse_owned(&body).ok().and_then(|v| {
                    let mut seen = HashSet::new();
                    Some(
                        list(&v, "runs")?
                            .iter()
                            .filter_map(Run::parse)
                            .filter(|r| seen.insert(r.id.clone()))
                            .collect::<Vec<_>>(),
                    )
                }) {
                    self.rows = rows;
                    self.rows.sort_by(|a, b| b.started.total_cmp(&a.started));
                    Phase::Ready
                } else {
                    Phase::Error
                }
            }
        };
        true
    }
}
fn load(s: &mut AppState, tx: &mut Tx, id: &str, retry: bool) {
    let Some((serial, request)) = s.tasks.toggle_runs(id, retry) else {
        return;
    };
    let id = id.to_owned();
    if retry {
        tx.focus(format!("tasks-runs-loading-{id}"), false);
    }
    dispatch(s, request, move |s, tx, result| {
        complete(s, tx, &id, retry, serial, result)
    });
}
pub(super) fn complete(
    s: &mut AppState,
    tx: &mut Tx,
    id: &str,
    retry: bool,
    serial: u64,
    result: Response,
) {
    // A serial belongs to one history instance. Check that the instance
    // still belongs to the current row, then reject superseded serials
    // (including a replacement already opened under the same schedule ID).
    if let Some(row) = s.tasks.board.as_ref().and_then(|b| b.schedule(id))
        && let Some(h) = s.tasks.schedules.runs.get_mut(id)
        && h.creation.matches(row)
        && h.finish(serial, result)
        && retry
        && h.open
        && !s.history.narrow_open
    {
        settle_parked(
            tx,
            &format!("tasks-runs-loading-{id}"),
            if h.phase == Phase::Error {
                format!("tasks-runs-retry-{id}")
            } else {
                format!("tasks-runs-panel-{id}")
            },
        );
    }
}
pub(super) fn view(state: &State, r: &Schedule, tokens: &Tokens) -> El {
    let id = r.id.clone();
    let panel = format!("tasks-runs-panel-{id}");
    let open = state
        .runs
        .get(&id)
        .filter(|h| h.open && h.creation.matches(r));
    let mut el = col().gap(8.).child(
        button(
            tokens,
            "tasks-runs-toggle",
            &format!("tasks-runs-toggle-{id}"),
            t("tasks.runs.history"),
            move |s, tx| load(s, tx, &id, false),
        )
        .expanded(open.is_some())
        .controls(&panel)
        .label(titled("tasks.runs.toggle", &r.title)),
    );
    let Some(h) = open else { return el };
    let id = r.id.clone();
    let status = |k: &str, tag: &str| line(tokens, t(k)).role("status").test_id(tag);
    let body = match h.phase {
        Phase::Loading(_) => status("tasks.runs.loading", "tasks-runs-loading")
            .key(format!("tasks-runs-loading-{id}"))
            .live_region(rune::LiveRegion::Polite)
            .focusable(true)
            .tab_index(-1),
        Phase::Unsupported => status("tasks.runs.unsupported", "tasks-runs-unsupported"),
        Phase::Error => col()
            .child(
                line(tokens, t("tasks.runs.failed"))
                    .role("alert")
                    .test_id("tasks-runs-error"),
            )
            .child(button(
                tokens,
                "tasks-runs-retry",
                &format!("tasks-runs-retry-{id}"),
                t("tasks.retry"),
                move |s, tx| load(s, tx, &id, true),
            )),
        _ if h.rows.is_empty() => status("tasks.runs.empty", "tasks-runs-empty"),
        _ => {
            let mut list = col().gap(8.).role("list").test_id("tasks-runs-list");
            for run in &h.rows {
                list = list.child(run.view(r, tokens));
            }
            list
        }
    };
    el = el.child(
        col()
            .key(panel)
            .focusable(true)
            .tab_index(-1)
            .test_id("tasks-runs-panel")
            .child(body),
    );
    el
}
