use super::*;
use create::Mode;

use schedules::Change;
const SESSION: &str = r#"[{"id":"a/ü","title":"Chat"}]"#;
const ROW: &str = r#"{"id":"a/+ü","sessionID":"a/ü","title":"Reminder","prompt":"Ping","status":"active","triggerKind":"every","triggerDetail":"5 minutes","timezone":"UTC","nextRunAt":1234,"endsAt":5678,"lastRunAt":123,"lastError":"problem","runCount":2,"updated":1}"#;
const APPS: &str = r#"{"servers":[{"name":"a/+ü"},{"name":"other"},null,{"name":".."}]}"#;
const EVENTS: &str = r#"{"eventsCapable":true,"events":[{"name":"pull","delivery":["pull"]},{"name":"arg","delivery":["push"],"requiresArgs":true},{"name":"ok","description":"Info","delivery":["push","poll"]},{"name":"bad","delivery":true}]}"#;
const RUN: &str = r#"{"id":"r","startedAt":123,"durationMs":2300,"action":"prompt","trigger":"cron","outcome":"ok","output":"report","error":"err","messageID":"m/+"}"#;
const ID: &str = "a/+ü";
fn board() -> Board {
    Board::parse(SESSION, "[]")
        .unwrap()
        .with_schedules(
            [
                format!("[{ROW}]"),
                format!(
                    r#"{{"schedules":[{},{}]}}"#,
                    ROW.replace(ID, "b").replace("active", "paused"),
                    ROW.replace(ID, "c").replace("active", "done")
                ),
            ]
            .into_iter(),
        )
        .unwrap()
}
fn ready() -> AppState {
    let mut s = AppState::from_url("/tasks");
    let ticket = s.tasks.load(false).unwrap();
    s.tasks.rows(ticket, Some(board()));
    s.tasks.finish(ticket, None);
    s
}
fn discovered() -> events::Discovery {
    let mut d = events::Discovery::default();
    let (serial, r) = d.begin_servers().unwrap();
    assert_eq!(r.method, "GET");
    assert_eq!(r.url, "/api/apps");
    assert!(r.body.is_none());
    d.finish_servers(serial, Ok(APPS.into()));
    d
}
#[test]
fn normalize_and_reject_malformed_or_ambiguous() {
    let b = board();
    assert_eq!(b.schedules.len(), 3);
    assert_eq!(b.schedules[0].id, ID);
    assert_eq!(b.schedules[1].status, "paused");
    let malformed = format!(
        r#"[null,{{}}, {ROW},{ROW},{},{},{}]"#,
        ROW.replace(ID, ".."),
        ROW.replace(ID, "x").replace("active", "future"),
        ROW.replace(ID, "b").replace("1234", "null")
    );
    let b = Board::parse(SESSION, "[]")
        .unwrap()
        .with_schedules([malformed].into_iter())
        .unwrap();
    assert_eq!(b.schedules.len(), 2);
    assert_eq!(b.schedules[0].status, "future");
    assert!(
        !b.schedules[1]
            .summary()
            .contains(&dated("tasks.schedules.nextRun", 1234.))
    );
    assert!(
        Board::parse(SESSION, "[]")
            .unwrap()
            .with_schedules(["bad".into()].into_iter())
            .is_none()
    );
    let mut store = ready().tasks;
    store.board = Some(b);
    assert!(store.change("x", Change::Pause).is_none());
}
#[test]
fn explicit_actions_guard_lock_and_successor() {
    let mut s = ready().tasks;
    assert!(s.change("c", Change::Pause).is_none());
    assert!(s.change(ID, Change::Resume).is_none());
    assert!(s.change(ID, Change::Delete).is_none());
    for (op, id, method, url) in [
        (
            Change::Pause,
            ID,
            "POST",
            "/api/schedules/a%2F%2B%C3%BC/pause",
        ),
        (Change::Resume, "b", "POST", "/api/schedules/b/resume"),
        (Change::Delete, ID, "DELETE", "/api/schedules/a%2F%2B%C3%BC"),
    ] {
        s.schedules.confirming = Some(s.board.as_ref().unwrap().schedule(id).unwrap().identity());
        let m = s.change(id, op).unwrap();
        assert!(s.change("b", Change::Resume).is_none());
        assert_eq!(m.request.url, url);
        assert_eq!(m.request.method, method);
        assert_eq!(m.request.body.as_deref(), Some("{}"));
        let schedules::RowOutcome::Failed(target) =
            s.schedules
                .changed(m.generation, m.success, m.failure, m.deleted, false)
        else {
            panic!()
        };
        assert_eq!(
            target,
            if op == Change::Delete {
                format!("tasks-delete-confirm-{id}")
            } else {
                format!("tasks-action-{id}")
            }
        );
        assert_eq!(s.schedules.banner, Some("tasks.action.failed"));
        assert!(!s.schedules.busy);
    }
    let m = s.change(ID, Change::Delete).unwrap();
    assert!(
        s.schedules
            .changed(m.generation, m.success, m.failure, m.deleted, true)
            == schedules::RowOutcome::Refresh
    );
    assert_eq!(s.schedules.pending_focus.as_deref(), Some("tasks-delete-b"));
    assert!(s.schedules.busy && s.schedules.confirming.is_none());
    assert!(s.schedules.notice.contains("Reminder"));
}
#[test]
fn lazy_runs_retry_cache_and_stale_rejection() {
    let mut s = ready();
    let store = &mut s.tasks;
    assert!(store.schedules.runs.is_empty());
    let (first, req) = store.toggle_runs(ID, false).unwrap();
    assert_eq!(req.url, "/api/schedules/a%2F%2B%C3%BC/runs?limit=20");
    assert!(req.body.is_none());
    assert_eq!(req.method, "GET");
    assert!(store.toggle_runs(ID, false).is_none());
    assert!(store.toggle_runs(ID, false).is_none());
    assert!(store.toggle_runs(ID, true).is_none());
    assert!(
        store
            .schedules
            .runs
            .get_mut(ID)
            .unwrap()
            .finish(first, Err(Failure::Failed))
    );
    let (retry, _) = store.toggle_runs(ID, true).unwrap();
    let h = store.schedules.runs.get_mut(ID).unwrap();
    assert!(!h.finish(first, Ok("[]".into())));
    let body = format!(
        r#"{{"runs":[null,{{}},{RUN},{}]}}"#,
        RUN.replace("123", "999").replace("\"r\"", "\"b\"")
    );
    assert!(h.finish(retry, Ok(body)));
    assert_eq!(h.rows.len(), 2);
    assert_eq!(h.rows[0].started, 999.);
    for _ in 0..2 {
        assert!(store.toggle_runs(ID, false).is_none());
    }
    assert_eq!(store.schedules.runs[ID].phase, Phase::Ready);
    let mut empty = board();
    empty.schedules.clear();
    store.schedules.reconcile(&empty);
    assert!(store.schedules.runs.is_empty());
    let (ticket, _) = store.toggle_runs(ID, false).unwrap();
    assert_ne!(ticket, retry);
    let h = store.schedules.runs.get_mut(ID).unwrap();
    assert!(!h.finish(retry, Ok("[]".into())));
    h.finish(ticket, response(501, String::new()));
    assert_eq!(h.phase, Phase::Unsupported);
    crate::history::identity_boundary(&mut s);
    assert!(s.tasks.schedules.runs.is_empty());
}
#[test]
fn discovery_requires_matching_server_push_and_no_args() {
    let mut d = discovered();
    assert_eq!(d.names, [ID, "other"]);
    assert_eq!(d.server, ID);
    assert!(d.begin_servers().is_none());
    let (old, r) = d.begin().unwrap();
    assert_eq!(r.method, "GET");
    assert_eq!(r.url, "/api/apps/a%2F%2B%C3%BC/events");
    assert!(d.begin().is_none());
    d.choose_server("other");
    assert!(d.finish(old, Ok(EVENTS.into())).is_none());
    assert_eq!(d.phase, Phase::Idle);
    let (serial, _) = d.begin().unwrap();
    assert_eq!(
        d.finish(serial, Ok(EVENTS.into())).as_deref(),
        Some("tasks-create-event-option-ok")
    );
    for name in ["pull", "arg", "bad", "unknown"] {
        d.selected = name.into();
        assert!(d.selection().is_none());
    }
    d.selected = "ok".into();
    assert_eq!(d.selection(), Some(("other", "ok")));
    for (result, expected) in [
        (
            response(400, r#"{"error":{"code":"unsupported"}}"#.into()),
            Phase::Unsupported,
        ),
        (response(501, "".into()), Phase::Unsupported),
        (Ok(r#"{"eventsCapable":false}"#.into()), Phase::Unsupported),
        (Ok("{}".into()), Phase::Error),
        (response(403, "".into()), Phase::Error),
    ] {
        let (ticket, _) = d.begin().unwrap();
        assert!(d.selection().is_none());
        d.finish(ticket, result);
        assert_eq!(d.phase, expected);
    }
}
#[test]
fn timing_payloads_and_create_lifecycle() {
    for (mode, expected) in [
        (
            Mode::After,
            r#"{"prompt":"Ping","ends":{"after":"30 minutes"}}"#,
        ),
        (
            Mode::At,
            r#"{"prompt":"Ping","ends":{"at":"2099-01-01T10:00Z"}}"#,
        ),
        (
            Mode::Every,
            r#"{"prompt":"Ping","every":"1 hour","timezone":"UTC","endDate":"2099-01-01T10:00Z"}"#,
        ),
        (
            Mode::Cron,
            r#"{"prompt":"Ping","cron":"0 9 * * 1","timezone":"UTC","endDate":"2099-01-01T10:00Z"}"#,
        ),
        (
            Mode::Event,
            r#"{"prompt":"Ping","event":{"server":"a/+ü","event":"ok"}}"#,
        ),
    ] {
        let mut store = ready().tasks;
        let f = &mut store.schedules.form;
        f.session = "removed".into();
        f.mode = mode;
        f.fields[0] = TextEdit::new(" Ping ");
        f.fields[2] = TextEdit::new("2099-01-01T10:00");
        f.fields[5] = TextEdit::new(" UTC ");
        f.fields[6] = TextEdit::new("2099-01-01T10:00");
        if mode == Mode::Event {
            assert!(store.create(0.).unwrap().is_none());
            let mut d = discovered();
            let (serial, _) = d.begin().unwrap();
            d.finish(serial, Ok(EVENTS.into()));
            d.selected = "ok".into();
            store.schedules.form.discovery = d;
        }
        let req = store.create(0.).unwrap().unwrap();
        assert_eq!(req.url, "/api/sessions/a%2F%C3%BC/schedules");
        assert_eq!(req.method, "POST");
        assert_eq!(req.body.as_deref(), Some(expected));
        assert!(store.create(0.).unwrap().is_none());
        assert!(!store.created(Err(Failure::Failed)));
        assert_eq!(store.schedules.banner, Some("tasks.create.failed"));
        assert_eq!(store.schedules.form.fields[0].text, " Ping ");
        assert!(store.create(0.).unwrap().is_some());
        assert!(store.created(Ok(ROW.into())));
        assert!(store.schedules.form.creating && store.schedules.form.saved);
        assert!(store.schedules.form.fields[0].text.is_empty());
        assert!(store.schedules.notice.contains("UTC"));
        assert!(store.schedules.notice.contains("5 minutes"));
    }
}
#[test]
fn validation_table() {
    use validation::*;
    for (text, after, every) in [
        ("0 days", false, false),
        ("1 second", true, false),
        ("59 seconds", true, false),
        ("60 seconds", true, true),
        ("1 MINUTE", true, true),
        ("90 days", true, true),
        ("91 days", false, false),
        ("12 weeks", true, true),
        ("13 weeks", false, false),
        ("2160 hours", true, true),
        ("129601 minutes", false, false),
        ("7776000 seconds", true, true),
        ("-1 hour", false, false),
        ("1.5 hours", false, false),
        ("1 hour extra", false, false),
    ] {
        assert_eq!(duration(text, false), after, "{text}");
        assert_eq!(duration(text, true), every, "{text}");
    }
    for good in [
        "* * * * *",
        "0,59 0-23 1-31 1,12 0-7",
        "*/5 1-7/3 1 * 7",
        " 0  9 * * 1 ",
    ] {
        assert!(valid_cron(good), "{good}");
    }
    for bad in [
        "* * * *",
        "* * * * * *",
        "60 * * * *",
        "0 24 * * *",
        "0 1 0 * *",
        "0 1 32 * *",
        "0 1 * 0 *",
        "0 1 * 13 *",
        "0 1 * 1 8",
        "+1 * * * *",
        "*/0 * * * *",
        "2,,4 * * * *",
        "4-1 * * * *",
        "*/2/2 * * * *",
        "1-2-3 * * * *",
    ] {
        assert!(!valid_cron(bad), "{bad}");
    }
    for good in [
        "UTC",
        "z",
        "-23:59",
        "+00:00",
        "Europe/Vienna",
        "Etc/GMT+5",
        &"a".repeat(64),
    ] {
        assert!(timezone(good), "{good}");
    }
    for bad in [
        "+24:00",
        "+12:60",
        "a//b",
        "../x",
        "a/",
        "1a",
        "A B",
        &"a".repeat(65),
    ] {
        assert!(!timezone(bad), "{bad}");
    }
    let now = 946684800000.;
    assert!(!future("2000-01-01T00:00Z", now));
    assert!(future("2000-01-01T00:00:00.001Z", now));
    assert!(!future("2000-01-01T01:00+01:00", now));
    assert!(future("2100-12-31T23:59", now));
    for bad in [
        "1999-12-30T00:00",
        "2101-01-01T00:00",
        "2029-13-01T04:05",
        "2027-01-01T25:00",
        "2027-01-01",
        "bad",
    ] {
        assert!(!future(bad, 0.), "{bad}");
    }
}
#[test]
fn absolute_schedule_payloads_never_omit_zone() {
    use super::validation::wire_instant;
    for (input, expected) in [
        ("2099-01-01T10:00", "2099-01-01T10:00Z"),
        ("2099-01-01T10:00:12.123", "2099-01-01T10:00:12.123Z"),
        ("2099-07-01T10:00+02:00", "2099-07-01T10:00+02:00"),
        ("2099-01-01T10:00Z", "2099-01-01T10:00Z"),
    ] {
        assert_eq!(wire_instant(input).as_deref(), Some(expected));
        for mode in [Mode::At, Mode::Every, Mode::Cron] {
            let mut store = ready().tasks;
            let f = &mut store.schedules.form;
            f.mode = mode;
            f.fields[0] = TextEdit::new("Ping");
            f.fields[2] = TextEdit::new(input);
            f.fields[5] = TextEdit::new("Europe/Vienna");
            f.fields[6] = TextEdit::new(input);
            let req = store.create(0.).unwrap().unwrap();
            let raw = req.body.unwrap();
            let field = if mode == Mode::At { "at" } else { "endDate" };
            assert!(raw.contains(&format!(r#""{field}":"{expected}""#)));
            if mode != Mode::At {
                assert!(raw.contains(r#""timezone":"Europe/Vienna""#));
            }
        }
    }
    assert!(wire_instant("bad").is_none());
}

#[test]
fn validation_localized_and_in_field_order() {
    let mut s = ready().tasks;
    let f = &mut s.schedules.form;
    f.fields = [
        " ",
        "none",
        "yesterday",
        "1 second",
        "bad",
        "+25:00",
        "past",
    ]
    .map(TextEdit::new);
    for (mode, index, key) in [
        (Mode::After, 1, "tasks.create.errorDuration"),
        (Mode::At, 2, "tasks.create.errorAt"),
        (Mode::Every, 3, "tasks.create.errorEvery"),
        (Mode::Cron, 4, "tasks.create.errorCron"),
    ] {
        f.mode = mode;
        let errors = validation::validate(f, 0.);
        assert_eq!(errors[0], Some("tasks.create.errorPrompt"));
        assert_eq!(errors[index], Some(key));
        assert_eq!(
            errors[5],
            mode.recurring().then_some("tasks.create.errorTimezone")
        );
        assert_eq!(
            errors[6],
            mode.recurring().then_some("tasks.create.errorEndDate")
        );
    }
    assert!(matches!(s.create(0.), Err("tasks-create-prompt")));
    s.schedules.form.fields[0] = TextEdit::new("ok");
    assert!(matches!(s.create(0.), Err("tasks-create-cron")));
}

mod completions;
mod render;
