use super::super::*;
use super::*;
use rune::{
    Key, KeyEvent, Mods,
    rune_json::{self, Value},
};

const LIST: &str = r#"{"pets":[
{"id":"pet_1","name":"Mia","description":"A small cat","atlas":{"width":1536,"height":2288,"version":2},"createdAt":"2026-12-17T00:00:00Z","updatedAt":"2026-12-17T00:00:00Z"},
{"id":"pet_2","name":"Bo","atlas":{"width":1536,"height":1872,"version":1}}]}"#;
const LIST_EDITED: &str = r#"{"pets":[
{"id":"pet_1","name":"Mia 2","description":"A big cat","atlas":{"width":1536,"height":2288,"version":2}},
{"id":"pet_2","name":"Bo","atlas":{"width":1536,"height":1872,"version":1}}]}"#;

fn ready_state() -> PetsState {
    PetsState {
        list: List::Ready(vec![
            PetEntry { id: "pet_1".into(), name: "Mia".into(), description: Some("A small cat".into()), atlas_version: 2 },
            PetEntry { id: "pet_2".into(), name: "Bo".into(), description: None, atlas_version: 2 },
        ]),
        ..Default::default()
    }
}
fn runtime() -> rune::Runtime<AppState> {
    rune::Runtime::new(AppState::from_url("/settings/pets"), view, (600., 1600.), rune::Env::new(false, 1.))
}
fn settle_load(rt: &mut rune::Runtime<AppState>, body: &str) {
    rt.update(|state, tx| {
        let pets = &mut state.settings.pets;
        let request = pets.start_load().expect("loading flight arms");
        assert!(pets.finish_load(request, pets_from(200, body), tx, |_| Ok(())));
    });
    rt.frame(1. / 60.);
}
fn find<'a>(v: &'a Value, field: &str, value: &str) -> Option<&'a Value> {
    if v.get(field).and_then(Value::as_str) == Some(value) {
        return Some(v);
    }
    v.get("children")?.as_array()?.iter().find_map(|c| find(c, field, value))
}
fn node<'a>(v: &'a Value, key: &str) -> &'a Value {
    find(v, "key", key).unwrap_or_else(|| panic!("missing {key}"))
}
fn focused_key(rt: &rune::Runtime<AppState>) -> Option<String> {
    rt.elements().iter().find(|e| e.focused).and_then(|e| e.key.clone())
}
fn click(rt: &mut rune::Runtime<AppState>, key: &str) {
    let _ = rt.accessibility_action(key, rune::a11y::Action::Click, None);
    rt.frame(1. / 60.);
}
fn open_dialog(rt: &mut rune::Runtime<AppState>, id: &str) {
    click(rt, &edit_key(id));
    rt.settle_all();
    rt.frame(1. / 60.);
}
fn counter_text(count: i64) -> String {
    crate::i18n::format(crate::i18n::key("pets.edit.counter"), &[("count", crate::i18n::Arg::Int(count))])
}
/// Begins a save flight and parks focus inside the modal, mirroring `save()`
/// (the native click path finishes synchronously, so an in-flight
/// completion is driven manually in the tests below).
fn begin_parked(rt: &mut rune::Runtime<AppState>) -> EditTicket {
    let mut ticket = None;
    rt.update(|state, tx| {
        ticket = state.settings.pets.begin_edit_save();
        tx.focus(FORM_KEY, false);
    });
    rt.frame(1. / 60.);
    assert_eq!(focused_key(rt).as_deref(), Some(FORM_KEY));
    ticket.expect("valid draft begins a flight")
}

#[test]
fn patch_request_trims_name_encodes_id_and_writes_nothing_optimistically() {
    let mut state = ready_state();
    assert!(state.open_edit("pet_1"));
    state.edit.name.replace_text("  Mia 2  ");
    state.edit.description.replace_text("A big cat");
    let ticket = state.begin_edit_save().expect("valid draft begins a flight");
    assert_eq!(ticket.request.method, "PATCH");
    assert_eq!(ticket.request.url, "/api/pets/pet_1");
    let body = rune_json::parse_owned(ticket.request.body.as_deref().expect("patch body")).expect("patch body parses");
    assert_eq!(body.get("name").and_then(Value::as_str), Some("Mia 2"));
    assert_eq!(body.get("description").and_then(Value::as_str), Some("A big cat"));
    // No optimistic write: the listed row is untouched during the flight.
    assert_eq!(state.row("pet_1").expect("row").name, "Mia");
    assert!(state.edit.pending());

    let mut odd =
        PetsState { list: List::Ready(vec![PetEntry { id: "a/b c+d?".into(), name: "Odd".into(), description: None, atlas_version: 2 }]), ..Default::default() };
    assert!(odd.open_edit("a/b c+d?"));
    let ticket = odd.begin_edit_save().expect("valid draft begins a flight");
    assert_eq!(ticket.request.url, "/api/pets/a%2Fb%20c%2Bd%3F");
    let body = rune_json::parse_owned(ticket.request.body.as_deref().expect("patch body")).unwrap();
    assert_eq!(body.get("description").and_then(Value::as_str), Some(""));

    // A whitespace-only name is required-empty after the JS trim.
    let mut blank = ready_state();
    assert!(blank.open_edit("pet_1"));
    blank.edit.name.replace_text(" \u{feff} ");
    assert!(blank.begin_edit_save().is_none());
    assert!(blank.edit.name_error && !blank.edit.pending());
}

#[test]
fn dialog_prefills_counts_and_focuses_name_first() {
    let _locale = crate::i18n::locale_lock();
    let mut rt = runtime();
    settle_load(&mut rt, LIST);
    // An Edit button per row, labelled with the pet.
    let edit_label = format!("{}: Mia", t("pets.row.edit"));
    assert_eq!(node(&rt.accessibility_json(), &edit_key("pet_1"))["name"].as_str(), Some(edit_label.as_str()));
    node(&rt.accessibility_json(), &edit_key("pet_2"));

    open_dialog(&mut rt, "pet_1");
    let pets = &rt.state.settings.pets;
    assert_eq!(pets.edit.id.as_deref(), Some("pet_1"));
    assert_eq!(pets.edit.name.text, "Mia");
    assert_eq!(pets.edit.description.text, "A small cat");
    assert!(pets.edit.name.focused, "autofocus lands on the name field");

    let tree = rt.accessibility_json();
    assert!(find(&tree, "role", "dialog").is_some(), "modal dialog renders");
    assert_eq!(node(&tree, COUNTER_KEY)["name"].as_str(), Some(counter_text(11).as_str()));
}

#[test]
fn name_required_error_and_eighty_unit_budget() {
    let _locale = crate::i18n::locale_lock();
    let mut rt = runtime();
    settle_load(&mut rt, LIST);
    open_dialog(&mut rt, "pet_1");
    rt.update(|state, _| state.settings.pets.edit.name.replace_text("   "));
    rt.frame(1. / 60.);
    click(&mut rt, SAVE_KEY);
    rt.settle_all();
    rt.frame(1. / 60.);
    let pets = &rt.state.settings.pets;
    assert!(pets.edit.name_error && !pets.edit.pending() && pets.edit.is_open());
    assert!(pets.edit.name.focused, "the rejected save focuses the name field");
    let tree = rt.accessibility_json();
    let name_error = find(&tree, "name", t("pets.edit.nameRequired")).expect("name error");
    assert!(
        name_error
            .get("states")
            .and_then(Value::as_array)
            .is_some_and(|states| { states.iter().any(|state| state.as_str() == Some("live-assertive")) }),
        "the name error announces assertively"
    );

    // Typing stops at the 80-unit budget (React maxLength parity).
    rt.update(|state, tx| {
        state.settings.pets.edit.name.replace_text("");
        tx.focus(NAME_KEY, false);
    });
    rt.frame(1. / 60.);
    for _ in 0..90 {
        rt.key(KeyEvent { key: Key::Text("a".into()), mods: Mods::default() });
        rt.frame(1. / 60.);
    }
    assert_eq!(utf16_len(&rt.state.settings.pets.edit.name.text), NAME_MAX);
}

#[test]
fn description_counter_over_limit_blocks_save_at_501_allows_500() {
    let _locale = crate::i18n::locale_lock();
    let mut rt = runtime();
    settle_load(&mut rt, LIST);
    open_dialog(&mut rt, "pet_1");
    rt.update(|state, _| state.settings.pets.edit.description.replace_text(&"x".repeat(501)));
    rt.frame(1. / 60.);
    let tree = rt.accessibility_json();
    assert_eq!(node(&tree, COUNTER_KEY)["name"].as_str(), Some(counter_text(501).as_str()));
    assert!(find(&tree, "name", t("pets.edit.overLimit")).is_some(), "over-limit note renders");
    assert!(rt.state.settings.pets.edit.over_limit());
    assert!(
        find(&tree, "key", SAVE_KEY).is_some_and(|save| {
            save.get("states").and_then(Value::as_array).is_some_and(|states| states.iter().any(|s| s.as_str() == Some("disabled")))
        }),
        "save is disabled over the limit"
    );
    assert!(rt.state.settings.pets.begin_edit_save().is_none(), "an over-limit draft never begins");

    rt.update(|state, _| state.settings.pets.edit.description.replace_text(&"x".repeat(500)));
    rt.frame(1. / 60.);
    assert_eq!(node(&rt.accessibility_json(), COUNTER_KEY)["name"].as_str(), Some(counter_text(500).as_str()));
    assert!(!rt.state.settings.pets.edit.over_limit());
    assert!(rt.state.settings.pets.begin_edit_save().is_some(), "500 units exactly may save");
}

#[test]
fn cancel_and_escape_discard_the_draft_and_return_focus_to_edit() {
    let mut rt = runtime();
    settle_load(&mut rt, LIST);
    rt.update(|_, tx| tx.focus(edit_key("pet_1"), false));
    rt.frame(1. / 60.);
    open_dialog(&mut rt, "pet_1");
    rt.update(|state, _| state.settings.pets.edit.name.replace_text("Discarded"));
    rt.frame(1. / 60.);
    click(&mut rt, CANCEL_KEY);
    rt.settle_all();
    rt.frame(1. / 60.);
    assert!(rt.state.settings.pets.edit.id.is_none(), "cancel closes without writing");
    assert_eq!(focused_key(&rt).as_deref(), Some(edit_key("pet_1").as_str()));
    assert_eq!(rt.state.settings.pets.row("pet_1").expect("row").name, "Mia");

    // Reopening serves the listed record again, not the discarded draft.
    open_dialog(&mut rt, "pet_1");
    assert_eq!(rt.state.settings.pets.edit.name.text, "Mia");
    rt.key(KeyEvent { key: Key::Escape, mods: Mods::default() });
    rt.settle_all();
    rt.frame(1. / 60.);
    assert!(rt.state.settings.pets.edit.id.is_none(), "Escape closes without writing");
    assert_eq!(focused_key(&rt).as_deref(), Some(edit_key("pet_1").as_str()));
    let tree = rt.accessibility_json();
    assert!(find(&tree, "role", "dialog").is_none(), "dialog is gone");
    assert!(find(&tree, "key", NAME_KEY).is_none(), "fields unmounted with the dialog");
}

#[test]
fn failed_save_keeps_the_dialog_open_with_its_error() {
    let _locale = crate::i18n::locale_lock();
    let mut rt = runtime();
    settle_load(&mut rt, LIST);
    open_dialog(&mut rt, "pet_1");
    // Headless saves fail synchronously (the delete precedent).
    click(&mut rt, SAVE_KEY);
    rt.settle_all();
    rt.frame(1. / 60.);
    let pets = &rt.state.settings.pets;
    assert!(pets.edit.is_open() && pets.edit.save_failed && !pets.edit.pending());
    assert_eq!(pets.row("pet_1").expect("row").name, "Mia");
    let tree = rt.accessibility_json();
    assert_eq!(node(&tree, "pet-edit-error")["name"], t("pets.edit.failed"));
    assert_eq!(node(&tree, "pet-edit-error")["role"], "alert");
    // No focus assertion here: the native path parks and finishes in one
    // handler, so the displaced-only settling to Save is covered by the
    // dedicated parked-focus tests below instead.
}

#[test]
fn successful_save_applies_the_reread_and_returns_focus_to_edit() {
    let mut rt = runtime();
    settle_load(&mut rt, LIST);
    rt.update(|_, tx| tx.focus(edit_key("pet_1"), false));
    rt.frame(1. / 60.);
    open_dialog(&mut rt, "pet_1");
    rt.update(|state, _| {
        let edit = &mut state.settings.pets.edit;
        edit.name.replace_text("  Mia 2  ");
        edit.description.replace_text("A big cat");
    });
    rt.frame(1. / 60.);
    rt.update(|state, tx| {
        let pets = &mut state.settings.pets;
        let ticket = pets.begin_edit_save().expect("valid draft begins");
        // Still nothing optimistic while the PATCH is in flight.
        assert_eq!(pets.row("pet_1").expect("row").name, "Mia");
        assert!(pets.finish_edit_save(ticket.visit, ticket.seq, &ticket.id, true, pets_from(200, LIST_EDITED), tx, |_| Ok(())));
    });
    rt.settle_all();
    rt.frame(1. / 60.);
    let pets = &rt.state.settings.pets;
    assert!(pets.edit.id.is_none(), "a successful save closes the dialog");
    let row = pets.row("pet_1").expect("reread row");
    assert_eq!(row.name, "Mia 2");
    assert_eq!(row.description.as_deref(), Some("A big cat"));
    assert_eq!(focused_key(&rt).as_deref(), Some(edit_key("pet_1").as_str()));
    assert!(find(&rt.accessibility_json(), "role", "dialog").is_none());
}

#[test]
fn busy_guards_block_close_save_and_open_and_stale_tickets_never_apply() {
    let mut rt = runtime();
    settle_load(&mut rt, LIST);
    rt.update(|state, tx| {
        let pets = &mut state.settings.pets;
        // A delete flight blocks opening the editor.
        assert!(pets.ask_delete("pet_1"));
        let delete = pets.begin_delete("pet_1").unwrap();
        assert!(!pets.open_edit("pet_1"));
        assert!(pets.finish_delete(delete.visit, delete.seq, &delete.id, false, None, tx, |_| Ok(())));

        assert!(pets.open_edit("pet_1"));
        let ticket = pets.begin_edit_save().expect("valid draft begins");
        assert!(!pets.close_edit(), "Cancel-close is blocked while saving");
        assert!(pets.begin_edit_save().is_none(), "a second save never begins");
        assert!(!pets.open_edit("pet_2"), "opening is blocked while saving");
        // A stale completion applies nowhere and keeps the flight.
        assert!(!pets.finish_edit_save(ticket.visit, ticket.seq + 1, &ticket.id, true, pets_from(200, LIST_EDITED), tx, |_| panic!(
            "stale save must not persist"
        )));
        assert!(pets.edit.pending() && pets.edit.is_open());
        assert_eq!(pets.row("pet_1").expect("row").name, "Mia");
        // Escape-dismissal closes the UI but retains the ticket.
        assert!(pets.dismiss_edit());
        assert!(pets.edit.id.is_none() && pets.edit.pending(), "the flight survives dismissal");
        assert!(!pets.dismiss_edit(), "a second dismissal is a no-op");
        assert!(pets.edit.pending(), "the retained ticket is never dropped by dismissal");
        assert!(!pets.open_edit("pet_2"), "opening stays blocked behind the retained flight");
        // Leaving the visit invalidates the begun flight.
        let (visit, seq, id) = (ticket.visit, ticket.seq, ticket.id.clone());
        pets.leave();
        assert!(!pets.finish_edit_save(visit, seq, &id, true, pets_from(200, LIST_EDITED), tx, |_| panic!("stale save must not persist")));
        assert!(pets.edit.id.is_none() && !pets.edit.pending());
    });
    rt.frame(1. / 60.);
}

#[test]
fn escape_during_flight_keeps_ticket_and_success_applies_reread() {
    let mut rt = runtime();
    settle_load(&mut rt, LIST);
    rt.update(|_, tx| tx.focus(edit_key("pet_1"), false));
    rt.frame(1. / 60.);
    open_dialog(&mut rt, "pet_1");
    rt.update(|state, _| {
        let edit = &mut state.settings.pets.edit;
        edit.name.replace_text("  Mia 2  ");
        edit.description.replace_text("A big cat");
    });
    rt.frame(1. / 60.);
    let ticket = begin_parked(&mut rt);
    assert!(rt.state.settings.pets.edit.pending());

    rt.key(KeyEvent { key: Key::Escape, mods: Mods::default() });
    rt.settle_all();
    rt.frame(1. / 60.);
    let pets = &rt.state.settings.pets;
    assert!(pets.edit.id.is_none() && pets.edit.pending(), "Escape closes the UI but retains the flight");
    assert!(find(&rt.accessibility_json(), "role", "dialog").is_none(), "dialog UI is gone");
    assert_eq!(pets.row("pet_1").expect("row").name, "Mia", "still nothing optimistic");

    rt.update(|state, tx| {
        assert!(state.settings.pets.finish_edit_save(ticket.visit, ticket.seq, &ticket.id, true, pets_from(200, LIST_EDITED), tx, |_| Ok(())));
    });
    rt.settle_all();
    rt.frame(1. / 60.);
    let pets = &rt.state.settings.pets;
    assert!(pets.edit.id.is_none() && !pets.edit.pending(), "the retained ticket completes and clears");
    let row = pets.row("pet_1").expect("reread row");
    assert_eq!(row.name, "Mia 2");
    assert_eq!(row.description.as_deref(), Some("A big cat"));
    assert!(find(&rt.accessibility_json(), "role", "dialog").is_none(), "dialog stays closed");
    assert!(!pets.edit.name.focused && !pets.edit.description.focused, "no focus into the unmounted dialog");
    let focused = focused_key(&rt);
    assert_ne!(focused.as_deref(), Some(SAVE_KEY));
    assert_ne!(focused.as_deref(), Some(CANCEL_KEY));
    assert!(
        matches!(focused.as_deref(), Some(key) if key == edit_key("pet_1") || key == STATUS),
        "focus settles outside the dialog (trigger or park), got {focused:?}"
    );
}

#[test]
fn successful_patch_with_failed_reread_lands_on_retry_from_park() {
    let mut rt = runtime();
    settle_load(&mut rt, LIST);
    open_dialog(&mut rt, "pet_1");
    let ticket = begin_parked(&mut rt);
    rt.update(|state, tx| {
        assert!(state.settings.pets.finish_edit_save(ticket.visit, ticket.seq, &ticket.id, true, None, tx, |_| Ok(())));
    });
    rt.settle_all();
    rt.frame(1. / 60.);
    let pets = &rt.state.settings.pets;
    assert!(pets.edit.id.is_none() && !pets.edit.pending());
    assert!(matches!(pets.list, List::Error), "a failed re-read lands on the load-error state");
    node(&rt.accessibility_json(), RETRY);
    assert_eq!(focused_key(&rt).as_deref(), Some(RETRY), "the form park settles displaced-only to Retry");
}

#[test]
fn failed_save_from_parked_form_settles_to_save() {
    let mut rt = runtime();
    settle_load(&mut rt, LIST);
    open_dialog(&mut rt, "pet_1");
    let ticket = begin_parked(&mut rt);
    rt.update(|state, tx| {
        assert!(state.settings.pets.finish_edit_save(ticket.visit, ticket.seq, &ticket.id, false, None, tx, |_| Ok(())));
    });
    rt.settle_all();
    rt.frame(1. / 60.);
    let pets = &rt.state.settings.pets;
    assert!(pets.edit.is_open() && pets.edit.save_failed && !pets.edit.pending());
    assert_eq!(focused_key(&rt).as_deref(), Some(SAVE_KEY), "the parked submitter regains focus for a retry");
}

#[test]
fn failed_save_does_not_steal_focus_from_the_description() {
    let mut rt = runtime();
    settle_load(&mut rt, LIST);
    open_dialog(&mut rt, "pet_1");
    let ticket = begin_parked(&mut rt);
    // The user moves focus after the park (fields stay enabled in flight).
    rt.update(|_, tx| tx.focus(format!("{DESCRIPTION_KEY}-control"), false));
    rt.frame(1. / 60.);
    assert!(rt.state.settings.pets.edit.description.focused);
    rt.update(|state, tx| {
        assert!(state.settings.pets.finish_edit_save(ticket.visit, ticket.seq, &ticket.id, false, None, tx, |_| Ok(())));
    });
    rt.settle_all();
    rt.frame(1. / 60.);
    let pets = &rt.state.settings.pets;
    assert!(pets.edit.is_open() && pets.edit.save_failed, "the failure is still recorded");
    assert!(pets.edit.description.focused, "completion must not steal focus");
    assert_ne!(focused_key(&rt).as_deref(), Some(SAVE_KEY));
}
