use super::*;
use rune::{Env, Runtime};

const SIZE: (f32, f32) = (390.0, 760.0);
const DT: f64 = 1.0 / 60.0;

fn ready_state() -> PetsState {
    PetsState::from_props(PetsProps {
        preset_active: false,
        active_id: String::new(),
        pets: vec![Pet {
            id: "p1".into(),
            name: "Milo".into(),
            description: "A calm orange cat".into(),
        }],
        ..PetsProps::default()
    })
}

fn app() -> rune::App<PetsState> {
    rune::App::new(rune::AppSpec::new("OpenChat", SIZE, ready_state, view))
}

fn by_key<'a>(node: &'a Value, key: &str) -> Option<&'a Value> {
    if node.get("key").and_then(Value::as_str) == Some(key) {
        return Some(node);
    }
    node.get("children")?
        .as_array()?
        .iter()
        .find_map(|child| by_key(child, key))
}

#[test]
fn props_parse_with_defaults() {
    let parsed = parse_props(
        r#"{"presetActive":true,"activeId":"","pets":[{"id":"a","name":"A","description":"d"}],"failed":false}"#,
    )
    .unwrap();
    assert!(parsed.preset_active);
    assert_eq!(parsed.pets.len(), 1);
    assert_eq!(parsed.pets[0].name, "A");
    assert_eq!(parsed.pets[0].description, "d");
    assert_eq!(parse_props("{}").unwrap(), PetsProps::default());
    assert!(parse_props("[]").is_err());
}

#[test]
fn view_renders_the_choice_contract() {
    let mut rt: Runtime<PetsState> = app().headless_runtime(SIZE, Env::new(true, 1.0));
    rt.frame(0.0);
    let tree = rt.accessibility_json();
    for key in ["pet-preset-row", "pet-preset-radio", "pet-row-p1", "pet-radio"] {
        assert!(by_key(&tree, key).is_some(), "{key} is in the tree");
    }
}

#[test]
fn failed_state_offers_retry() {
    let mut rt: Runtime<PetsState> = rune::App::new(rune::AppSpec::new(
        "OpenChat",
        SIZE,
        || PetsState::from_props(PetsProps { failed: true, ..PetsProps::default() }),
        view,
    ))
    .headless_runtime(SIZE, Env::new(true, 1.0));
    rt.frame(0.0);
    let tree = rt.accessibility_json();
    assert!(by_key(&tree, "pets-load-error").is_some());
    assert!(by_key(&tree, "pets-retry").is_some());
}

#[test]
fn the_row_menu_reports_edit_download_and_delete() {
    let mut rt: Runtime<PetsState> = app().headless_runtime(SIZE, Env::new(true, 1.0));
    rt.frame(0.0);
    rt.click("pet-actions");
    rt.frame(DT);
    rt.click("pet-menu-edit-p1");
    rt.frame(DT);
    assert_eq!(rt.state.last, Some(("edit".into(), "p1".into())));

    rt.click("pet-actions");
    rt.frame(DT);
    rt.click("pet-menu-download-p1");
    rt.frame(DT);
    assert_eq!(rt.state.last, Some(("download".into(), "p1".into())));

    rt.click("pet-actions");
    rt.frame(DT);
    rt.click("pet-menu-delete-p1");
    rt.frame(DT);
    assert_eq!(rt.state.last, Some(("request-delete".into(), "p1".into())));

    rt.click("pet-delete-cancel-p1");
    rt.frame(DT);
    assert_eq!(rt.state.last, Some(("cancel-delete".into(), "p1".into())));

    rt.click("pet-actions");
    rt.frame(DT);
    rt.click("pet-menu-delete-p1");
    rt.frame(DT);
    rt.click("pet-delete-confirm-button-p1");
    rt.frame(DT);
    assert_eq!(rt.state.last, Some(("confirm-delete".into(), "p1".into())));
}

#[test]
fn a_deleting_row_disables_the_confirmation() {
    // The request still opens the confirm, but the confirm press is ignored.
    let mut rt: Runtime<PetsState> = rune::App::new(rune::AppSpec::new(
        "OpenChat",
        SIZE,
        || {
            PetsState::from_props(PetsProps {
                pets: vec![Pet {
                    id: "p1".into(),
                    name: "Milo".into(),
                    ..Pet::default()
                }],
                deleting_id: "p1".into(),
                ..PetsProps::default()
            })
        },
        view,
    ))
    .headless_runtime(SIZE, Env::new(true, 1.0));
    rt.frame(0.0);
    rt.click("pet-actions");
    rt.frame(DT);
    rt.click("pet-menu-delete-p1");
    rt.frame(DT);
    rt.click("pet-delete-confirm-button-p1");
    rt.frame(DT);
    assert_eq!(rt.state.last, Some(("request-delete".into(), "p1".into())));
}

#[test]
fn the_delete_failure_note_is_rendered() {
    let mut rt: Runtime<PetsState> = rune::App::new(rune::AppSpec::new(
        "OpenChat",
        SIZE,
        || {
            PetsState::from_props(PetsProps {
                pets: vec![Pet {
                    id: "p1".into(),
                    name: "Milo".into(),
                    ..Pet::default()
                }],
                delete_failed_id: "p1".into(),
                ..PetsProps::default()
            })
        },
        view,
    ))
    .headless_runtime(SIZE, Env::new(true, 1.0));
    rt.frame(0.0);
    rt.click("pet-actions");
    rt.frame(DT);
    rt.click("pet-menu-delete-p1");
    rt.frame(DT);
    let tree = rt.accessibility_json();
    assert!(by_key(&tree, "pet-delete-error").is_some());
}

#[test]
fn presses_report_the_intent() {
    let mut rt: Runtime<PetsState> = app().headless_runtime(SIZE, Env::new(true, 1.0));
    rt.frame(0.0);
    rt.click("pet-preset-radio");
    rt.frame(DT);
    assert_eq!(rt.state.last, Some(("select-preset".into(), String::new())));
    rt.click("pet-radio");
    rt.frame(DT);
    assert_eq!(rt.state.last, Some(("select-pet".into(), "p1".into())));
}
