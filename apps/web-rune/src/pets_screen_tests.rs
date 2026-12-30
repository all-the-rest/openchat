use super::*;
use rune::rune_json::Value;
use std::cell::RefCell;

const LIST: &str = r#"{"pets":[
{"id":"pet_1","name":"Mia","description":"A small cat","atlas":{"width":1536,"height":2288,"version":2},"createdAt":"2026-12-17T00:00:00Z","updatedAt":"2026-12-17T00:00:00Z"},
{"id":"pet_2","name":"Bo","atlas":{"width":1536,"height":1872,"version":1}}]}"#;
const LIST_ONE_LEFT: &str = r#"{"pets":[{"id":"pet_2","name":"Bo","atlas":{"width":1536,"height":1872,"version":1}}]}"#;

fn entry(id: &str, name: &str) -> PetEntry {
    PetEntry { id: id.into(), name: name.into(), description: None, atlas_version: 2 }
}
fn ready_state() -> PetsState {
    PetsState {
        list: List::Ready(vec![PetEntry { description: Some("A small cat".into()), ..entry("pet_1", "Mia") }, entry("pet_2", "Bo")]),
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
#[test]
fn parsers_fail_closed_and_accept_both_envelopes() {
    let bare = r#"[{"id":"pet_1","name":"Mia","description":"A small cat","atlas":{"width":1536,"height":2288,"version":2}}]"#;
    let enveloped = format!(r#"{{"pets":{bare}}}"#);
    assert_eq!(pets_from(200, bare), pets_from(201, &enveloped));
    let parsed = pets_from(200, LIST).unwrap();
    assert_eq!(parsed[0].description.as_deref(), Some("A small cat"));
    assert_eq!(parsed[1].description, None);
    // An empty name falls back to the id; a null description is absent.
    let sparse = pets_from(200, r#"[{"id":"x","name":"","description":null}]"#).unwrap();
    assert_eq!(sparse[0].name, "x");
    assert_eq!(sparse[0].description, None);
    for (status, body) in [
        (500, LIST),
        (200, ""),
        (200, "garbage"),
        (200, "null"),
        (200, "{}"),
        (200, r#"{"pets":{}}"#),
        (200, r#"[{"name":"Mia"}]"#),
        (200, r#"[{"id":"","name":"Mia"}]"#),
        (200, r#"[{"id":7,"name":"Mia"}]"#),
        (200, r#"[{"id":"pet_1"}]"#),
        (200, r#"[{"id":"pet_1","name":7}]"#),
        (200, r#"[{"id":"pet_1","name":"Mia","description":7}]"#),
        (200, r#"[{"id":"pet_1","name":"Mia"},{"id":"pet_1","name":"Bo"}]"#),
    ] {
        assert!(pets_from(status, body).is_none(), "{status} {body}");
    }
}

#[test]
fn stored_active_choice_maps_to_the_preset_sentinel() {
    assert_eq!(ACTIVE_KEY, "openchat.activePet");
    assert_eq!(PRESET_ID, "preset:cat");
    assert_eq!(active_from(None), PRESET_ID);
    assert_eq!(active_from(Some("")), PRESET_ID);
    assert_eq!(active_from(Some("pet_1")), "pet_1");
    assert_eq!(active_from(Some(PRESET_ID)), PRESET_ID);
    let mut state = PetsState::default();
    assert_eq!(state.active_id, PRESET_ID);
    state.reset(Some("pet_1"));
    assert_eq!(state.active_id, "pet_1");
    assert!(matches!(state.list, List::Loading));
    state.leave();
    assert_eq!(state.active_id, PRESET_ID);
}

#[test]
fn selection_is_guarded_and_persists_best_effort() {
    let mut state = ready_state();
    let writes = RefCell::new(Vec::<String>::new());
    // Re-selecting the preset is a no-op with no storage write.
    assert!(!state.set_active(PRESET_ID, |value| {
        writes.borrow_mut().push(value.into());
        Ok(())
    }));
    assert!(writes.borrow().is_empty());
    assert!(state.set_active("pet_1", |value| {
        writes.borrow_mut().push(value.into());
        Ok(())
    }));
    assert_eq!(writes.borrow().as_slice(), ["pet_1"]);
    // Unknown ids refuse; the preset always applies.
    assert!(!state.set_active("gone", |_| panic!("must not persist")));
    assert!(state.set_active(PRESET_ID, |value| {
        writes.borrow_mut().push(value.into());
        Ok(())
    }));
    // While loading, only the preset may be chosen.
    let mut loading = PetsState::default();
    assert!(!loading.set_active("pet_1", |_| panic!("must not persist")));
    loading.reset(Some("pet_9"));
    assert!(loading.set_active(PRESET_ID, |_| Ok(())));
    // A storage failure still applies the in-memory choice.
    let mut state = ready_state();
    assert!(state.set_active("pet_2", |_| Err("bridge unavailable".into())));
    assert_eq!(state.active_id, "pet_2");
}

#[test]
fn delete_guards_and_request_shape() {
    let mut state = ready_state();
    state.list = List::Ready(vec![entry("a/b c+d?", "Odd")]);
    assert!(state.begin_delete("a/b c+d?").is_none(), "needs the open confirmation");
    assert!(state.ask_delete("a/b c+d?"));
    assert!(!state.ask_delete("missing"));
    let ticket = state.begin_delete("a/b c+d?").expect("confirmed delete begins");
    assert_eq!(ticket.request.method, "DELETE");
    assert_eq!(ticket.request.url, "/api/pets/a%2Fb%20c%2Bd%3F");
    assert_eq!(ticket.request.body.as_deref(), Some("{}"));
    // No optimistic write: the row is still listed during the flight,
    // and nothing else may begin or ask while it runs.
    assert!(state.row("a/b c+d?").is_some());
    assert!(state.begin_delete("a/b c+d?").is_none());
    assert!(!state.ask_delete("a/b c+d?"));
    assert!(!state.cancel_delete(), "cancel is disabled while deleting");
    assert_eq!(state.deleting_id.as_deref(), Some("a/b c+d?"));
}

#[test]
fn loading_preset_and_ready_rows_render_with_deferred_surfaces_absent() {
    let _locale = crate::i18n::locale_lock();
    let mut rt = runtime();
    rt.frame(1. / 60.);
    let loading = rt.accessibility_json();
    node(&loading, "pets-loading");
    node(&loading, heading());
    node(&loading, "pet-preset-row");
    node(&loading, "pet-preset-radio");
    settle_load(&mut rt, LIST);
    let tree = rt.accessibility_json();
    node(&tree, heading());
    node(&tree, "pet-preset-row");
    node(&tree, STATUS);
    for label in ["Mia", "A small cat", "Bo"] {
        assert!(find(&tree, "name", label).is_some(), "{label}");
    }
    node(&tree, "pet-row-pet_1");
    node(&tree, "pet-row-pet_2");
    assert_eq!(node(&tree, "pets-active-hint")["name"], t("pets.activeHint"));
    // Deferred surfaces: no download/upload/create or sprite URL (the edit
    // dialog opens from each row instead; see pets_screen_edit_tests.rs).
    for absent in ["pet-menu-download", "pet-upload", "pet-creation"] {
        assert!(find(&tree, "test_id", absent).is_none(), "{absent}");
        assert!(find(&tree, "key", absent).is_none(), "{absent}");
    }
    assert!(!tree.to_string().contains("cat-spritesheet"), "{tree}");
    assert!(!tree.to_string().contains("/sheet"), "{tree}");
}

#[test]
fn empty_error_and_retry_states() {
    let _locale = crate::i18n::locale_lock();
    let mut rt = runtime();
    settle_load(&mut rt, r#"{"pets":[]}"#);
    let empty = rt.accessibility_json();
    assert_eq!(node(&empty, "pets-empty")["name"], t("pets.empty"));
    node(&empty, "pet-preset-row");

    let mut rt = runtime();
    rt.update(|state, tx| {
        let pets = &mut state.settings.pets;
        let request = pets.start_load().unwrap();
        assert!(pets.finish_load(request, None, tx, |_| Ok(())));
    });
    rt.frame(1. / 60.);
    let error = rt.accessibility_json();
    assert_eq!(node(&error, "pets-load-error-text")["name"], t("pets.loadFailed"));
    node(&error, RETRY);
    node(&error, "pet-preset-row");
    click(&mut rt, RETRY);
    let pets = &rt.state.settings.pets;
    assert!(pets.retrying && matches!(pets.list, List::Loading));
    assert_eq!(focused_key(&rt).as_deref(), Some(STATUS));
    settle_load(&mut rt, LIST);
    assert_eq!(focused_key(&rt).as_deref(), Some(heading()));
    assert!(matches!(rt.state.settings.pets.list, List::Ready(_)));
}

#[test]
fn stale_stored_active_revalidates_to_preset_on_load() {
    // Through the load flight: the stale id resets and persists once.
    let mut rt = runtime();
    rt.update(|state, _| state.settings.pets.reset(Some("gone")));
    let writes = RefCell::new(Vec::<String>::new());
    rt.update(|state, tx| {
        let pets = &mut state.settings.pets;
        let request = pets.start_load().unwrap();
        assert!(pets.finish_load(request, pets_from(200, LIST), tx, |value| {
            writes.borrow_mut().push(value.into());
            Ok(())
        }));
    });
    rt.frame(1. / 60.);
    assert_eq!(rt.state.settings.pets.active_id, PRESET_ID);
    assert_eq!(writes.borrow().as_slice(), [PRESET_ID]);

    // A known stored id survives revalidation untouched.
    let mut state = ready_state();
    state.reset(Some("pet_2"));
    state.list = List::Ready(vec![entry("pet_2", "Bo")]);
    state.revalidate(|_| panic!("known active id must not persist"));
    assert_eq!(state.active_id, "pet_2");
    state.list = List::Ready(vec![entry("pet_1", "Mia")]);
    let seen = RefCell::new(Vec::<String>::new());
    state.revalidate(|value| {
        seen.borrow_mut().push(value.into());
        Ok(())
    });
    assert_eq!(state.active_id, PRESET_ID);
    assert_eq!(seen.borrow().as_slice(), [PRESET_ID]);
}

#[test]
fn radio_clicks_select_pet_and_preset() {
    let mut rt = runtime();
    settle_load(&mut rt, LIST);
    click(&mut rt, "pet-radio:pet_1");
    assert_eq!(rt.state.settings.pets.active_id, "pet_1");
    let tree = rt.accessibility_json();
    node(&tree, "pet-radio:pet_1");
    click(&mut rt, "pet-preset-radio");
    assert_eq!(rt.state.settings.pets.active_id, PRESET_ID);
}

#[test]
fn inline_confirm_focuses_cancel_restores_trigger_and_fails_closed() {
    let _locale = crate::i18n::locale_lock();
    let mut rt = runtime();
    settle_load(&mut rt, LIST);
    click(&mut rt, &delete_key("pet_1"));
    rt.frame(0.);
    assert_eq!(rt.state.settings.pets.confirm_id.as_deref(), Some("pet_1"));
    assert_eq!(focused_key(&rt).as_deref(), Some(cancel_key("pet_1").as_str()));
    let tree = rt.accessibility_json();
    node(&tree, "pet-delete-confirm-pet_1");
    assert_eq!(node(&tree, &cancel_key("pet_1"))["name"], t("pets.delete.cancel"));

    click(&mut rt, &cancel_key("pet_1"));
    rt.frame(0.);
    assert_eq!(rt.state.settings.pets.confirm_id, None);
    assert_eq!(focused_key(&rt).as_deref(), Some(delete_key("pet_1").as_str()));

    click(&mut rt, &delete_key("pet_1"));
    // Headless deletes fail synchronously: the row, list and confirmation
    // all stay, the inline note appears and focus returns to Cancel.
    click(&mut rt, &confirm_key("pet_1"));
    rt.frame(0.);
    let pets = &rt.state.settings.pets;
    assert_eq!(pets.delete_failed_id.as_deref(), Some("pet_1"));
    assert_eq!(pets.deleting_id, None);
    assert_eq!(pets.confirm_id.as_deref(), Some("pet_1"));
    assert!(pets.row("pet_1").is_some());
    let tree = rt.accessibility_json();
    assert_eq!(node(&tree, "pet-delete-error-pet_1")["name"], t("pets.delete.failed"));
    assert_eq!(node(&tree, STATUS)["role"], "alert");
    assert_eq!(focused_key(&rt).as_deref(), Some(cancel_key("pet_1").as_str()));
}

#[test]
fn successful_delete_applies_the_reread_and_resets_active() {
    let mut rt = runtime();
    settle_load(&mut rt, LIST);
    rt.update(|state, _| state.settings.pets.reset(Some("pet_1")));
    settle_load(&mut rt, LIST);
    assert_eq!(rt.state.settings.pets.active_id, "pet_1");
    let writes = RefCell::new(Vec::<String>::new());
    rt.update(|state, tx| {
        let pets = &mut state.settings.pets;
        assert!(pets.ask_delete("pet_1"));
        let ticket = pets.begin_delete("pet_1").unwrap();
        tx.focus(STATUS, false);
        assert!(pets.finish_delete(ticket.visit, ticket.seq, &ticket.id, true, pets_from(200, LIST_ONE_LEFT), tx, |value| {
            writes.borrow_mut().push(value.into());
            Ok(())
        },));
    });
    rt.frame(1. / 60.);
    let pets = &rt.state.settings.pets;
    assert_eq!(pets.confirm_id, None);
    assert_eq!(pets.deleting_id, None);
    assert_eq!(pets.active_id, PRESET_ID);
    assert_eq!(writes.borrow().as_slice(), [PRESET_ID]);
    assert!(pets.row("pet_1").is_none() && pets.row("pet_2").is_some());
    assert_eq!(focused_key(&rt).as_deref(), Some(heading()));
}

#[test]
fn failed_reread_after_delete_lands_on_error_and_keeps_preset_reset() {
    let mut rt = runtime();
    settle_load(&mut rt, LIST);
    rt.update(|state, _| state.settings.pets.reset(Some("pet_1")));
    settle_load(&mut rt, LIST);
    rt.update(|state, tx| {
        let pets = &mut state.settings.pets;
        assert!(pets.ask_delete("pet_1"));
        let ticket = pets.begin_delete("pet_1").unwrap();
        tx.focus(STATUS, false);
        assert!(pets.finish_delete(ticket.visit, ticket.seq, &ticket.id, true, None, tx, |_| Ok(()),));
    });
    rt.frame(1. / 60.);
    let pets = &rt.state.settings.pets;
    assert_eq!(pets.active_id, PRESET_ID);
    assert!(matches!(pets.list, List::Error));
    assert_eq!(focused_key(&rt).as_deref(), Some(RETRY));
}

#[test]
fn enter_and_leave_invalidate_load_and_delete_flights() {
    let mut rt = runtime();
    rt.update(|state, tx| {
        let pets = &mut state.settings.pets;
        let stale_request = pets.start_load().unwrap();
        pets.leave();
        assert!(!pets.finish_load(stale_request, pets_from(200, LIST), tx, |_| Ok(())));
        let request = pets.start_load().unwrap();
        assert!(pets.finish_load(request, pets_from(200, LIST), tx, |_| Ok(())));
        assert!(!pets.finish_load(request, pets_from(200, LIST), tx, |_| Ok(())));
        // A delete begun before leaving must not apply afterwards.
        assert!(pets.ask_delete("pet_1"));
        let ticket = pets.begin_delete("pet_1").unwrap();
        let (visit, seq, id) = (ticket.visit, ticket.seq, ticket.id.clone());
        pets.enter();
        assert!(!pets.finish_delete(visit, seq, &id, true, pets_from(200, LIST_ONE_LEFT), tx, |_| Ok(())));
        let pets = &state.settings.pets;
        assert!(matches!(pets.list, List::Loading));
        assert_eq!(pets.deleting_id, None);
        assert_eq!(pets.confirm_id, None);
        assert!(pets.flight.is_none());
    });
    rt.frame(1. / 60.);
    node(&rt.accessibility_json(), "pets-loading");
}

#[test]
fn stale_load_finished_after_rearm_does_not_consume_the_new_flight() {
    let mut rt = runtime();
    rt.update(|state, tx| {
        let pets = &mut state.settings.pets;
        let stale_request = pets.start_load().unwrap();
        pets.leave();
        let request = pets.start_load().unwrap();
        assert_ne!(stale_request, request);
        // The previous visit's answer lands after the new flight armed:
        // it must neither apply nor consume the new flight's token.
        assert!(!pets.finish_load(stale_request, pets_from(200, LIST), tx, |_| panic!("stale load must not persist")));
        assert!(matches!(pets.list, List::Loading));
        assert!(!pets.finish_load(request + 1, None, tx, |_| panic!("wrong token must not persist")));
        assert!(matches!(pets.list, List::Loading));
        // The rearmed flight still applies.
        assert!(pets.finish_load(request, pets_from(200, LIST), tx, |_| Ok(())));
        assert!(matches!(pets.list, List::Ready(_)));
    });
    rt.frame(1. / 60.);
    node(&rt.accessibility_json(), "pet-row-pet_1");
}

#[test]
fn stale_delete_finished_after_rearm_does_not_consume_the_new_flight() {
    let mut rt = runtime();
    settle_load(&mut rt, LIST);
    rt.update(|state, tx| {
        let pets = &mut state.settings.pets;
        assert!(pets.ask_delete("pet_1"));
        let old = pets.begin_delete("pet_1").unwrap();
        pets.leave();
        pets.enter();
        let request = pets.start_load().unwrap();
        assert!(pets.finish_load(request, pets_from(200, LIST), tx, |_| Ok(())));
        assert!(pets.ask_delete("pet_1"));
        let current = pets.begin_delete("pet_1").unwrap();
        // The seq reset on re-entry: only the visit distinguishes them.
        assert_eq!(old.seq, current.seq);
        assert_ne!(old.visit, current.visit);
        // The stale completion (and its re-read payload) applies nowhere
        // and leaves the rearmed flight, its row and its list untouched.
        assert!(
            !pets.finish_delete(old.visit, old.seq, &old.id, true, pets_from(200, LIST_ONE_LEFT), tx, |_| panic!("stale delete must not persist"))
        );
        assert_eq!(pets.deleting_id.as_deref(), Some("pet_1"));
        assert_eq!(pets.confirm_id.as_deref(), Some("pet_1"));
        assert!(pets.row("pet_1").is_some() && pets.row("pet_2").is_some());
        // The rearmed flight still applies its own re-read.
        assert!(pets.finish_delete(current.visit, current.seq, &current.id, true, pets_from(200, LIST_ONE_LEFT), tx, |_| Ok(())));
        assert!(pets.flight.is_none());
        assert!(pets.row("pet_1").is_none() && pets.row("pet_2").is_some());
    });
    rt.frame(1. / 60.);
    node(&rt.accessibility_json(), "pet-row-pet_2");
}
