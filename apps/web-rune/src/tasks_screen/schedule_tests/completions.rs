use super::*;
use schedules::{Mutation, RowOutcome};
fn start_create(store: &mut Store) {
    store.schedules.form.fields[0] = TextEdit::new(" original ");
    assert!(store.create(0.).unwrap().is_some());
}
fn finish_row(store: &mut Store, m: Mutation, ok: bool) -> RowOutcome {
    store
        .schedules
        .changed(m.generation, m.success, m.failure, m.deleted, ok)
}
#[test]
fn create_clears_only_the_unmodified_original_draft() {
    for change in 0..5 {
        let mut store = ready().tasks;
        start_create(&mut store);
        match change {
            1 => store.schedules.form.fields[0] = TextEdit::new("original"), // whitespace edit
            2 => store.schedules.form.mode = Mode::Every,
            4 => store.schedules.form.fields[0] = TextEdit::new("next request"),
            3 => {
                store.board = Board::parse(r#"[{"id":"replacement"}]"#, "[]");
            }
            _ => {}
        }
        assert!(store.created(Ok(ROW.into())));
        assert_eq!(
            store.schedules.form.fields[0].text,
            match change {
                0 => "",
                1 => "original",
                4 => "next request",
                _ => " original ",
            }
        );
    }
}
#[test]
fn older_creation_does_not_clear_newer_row_failure() {
    let mut store = ready().tasks;
    start_create(&mut store);
    let row = store.change(ID, Change::Pause).unwrap();
    assert!(matches!(
        finish_row(&mut store, row, false),
        RowOutcome::Failed(_)
    ));
    assert!(store.created(Ok(ROW.into())));
    assert_eq!(store.schedules.banner, Some("tasks.action.failed"));
    assert!(store.schedules.notice.is_empty());
    assert!(store.schedules.form.saved);
}
#[test]
fn older_create_failure_cannot_replace_newer_success_in_either_order() {
    for create_first in [true, false] {
        let mut store = ready().tasks;
        start_create(&mut store);
        let row = store.change(ID, Change::Pause).unwrap();
        if create_first {
            assert!(!store.created(Err(Failure::Failed)));
        }
        assert_eq!(finish_row(&mut store, row, true), RowOutcome::Refresh);
        if !create_first {
            assert!(!store.created(Err(Failure::Failed)));
        }
        assert!(!store.schedules.form.creating);
        assert_eq!(store.schedules.banner, None);
        assert!(store.schedules.notice.is_empty());
    }
}
#[test]
fn late_row_failure_cannot_clobber_a_newer_creation() {
    let mut store = ready().tasks;
    let row = store.change(ID, Change::Pause).unwrap();
    start_create(&mut store);
    assert!(store.created(Ok(ROW.into())));
    let notice = store.schedules.notice.clone();
    assert!(!notice.is_empty());
    assert_eq!(finish_row(&mut store, row, false), RowOutcome::Ignored);
    assert_eq!(store.schedules.notice, notice);
    assert_eq!(store.schedules.banner, None);
    assert!(!store.schedules.busy);
}
#[test]
fn out_of_order_row_settlement_preserves_latest_feedback_and_lock() {
    let mut store = ready().tasks;
    let old = store.change(ID, Change::Pause).unwrap();
    // The public guard serializes rows. Simulate a delayed completion after a
    // superseded flight has relinquished its lock, without relaxing that guard.
    assert!(store.change("b", Change::Resume).is_none());
    store.schedules.busy = false;
    store.schedules.confirming = Some(
        store
            .board
            .as_ref()
            .unwrap()
            .schedule("b")
            .unwrap()
            .identity(),
    );
    let newest = store.change("b", Change::Delete).unwrap();
    assert_eq!(finish_row(&mut store, newest, true), RowOutcome::Refresh);
    let notice = store.schedules.notice.clone();
    assert!(!notice.is_empty());
    assert_eq!(finish_row(&mut store, old, false), RowOutcome::Ignored);
    assert!(store.schedules.busy);
    assert_eq!(store.schedules.banner, None);
    assert_eq!(store.schedules.notice, notice);
}
#[test]
fn delete_requires_the_confirmed_session_and_version() {
    for replacement in [
        ROW.replace("a/ü", "other"),
        ROW.replace("\"updated\":1", "\"updated\":2"),
    ] {
        let mut store = ready().tasks;
        store.schedules.confirming = Some(
            store
                .board
                .as_ref()
                .unwrap()
                .schedule(ID)
                .unwrap()
                .identity(),
        );
        let ticket = store.load(true).unwrap();
        store.rows(ticket, Some(board()));
        store.finish(ticket, None);
        assert!(store.schedules.confirming.is_some());
        let next = Board::parse(SESSION, "[]")
            .unwrap()
            .with_schedules([format!("[{replacement}]")].into_iter());
        let ticket = store.load(true).unwrap();
        store.rows(ticket, next);
        store.finish(ticket, None);
        assert!(store.schedules.confirming.is_none());
        assert!(store.change(ID, Change::Delete).is_none());
        store.schedules.confirming = Some(
            store
                .board
                .as_ref()
                .unwrap()
                .schedule(ID)
                .unwrap()
                .identity(),
        );
        assert!(store.change(ID, Change::Delete).is_some());
    }
}
