//! The Pets settings sub-view as a Rune island (#165). The pet store
//! (`usePets`), upload, creation and the edit dialog stay in React; the island
//! renders the choice list and the row action menu (edit/download intents and
//! the confirmed delete) and reports intents as `openchat-pets-change`.
//! `/settings/pets` stays React-owned until the remaining parts have a
//! verified Rune equivalent.

use rune::rune_json::{self, Value};
use rune::tok::type_;
use rune::{Cx, El, col, el, row, text};
use crate::i18n;
use crate::theme::Tokens;

/// One owner pet, flattened by the host.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Pet {
    pub id: String,
    pub name: String,
    pub description: String,
}

/// Typed props from the React host.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct PetsProps {
    pub loading: bool,
    pub failed: bool,
    /// The active choice is the cleared preset.
    pub preset_active: bool,
    /// The active owner pet id, empty when the preset is active.
    pub active_id: String,
    pub pets: Vec<Pet>,
    /// The pet whose delete request is in flight, empty when none.
    pub deleting_id: String,
    /// The pet whose delete failed, empty when none.
    pub delete_failed_id: String,
}

fn field(value: &Value, name: &str) -> String {
    value
        .get(name)
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_owned()
}

fn flag(value: &Value, name: &str) -> bool {
    value.get(name).and_then(Value::as_bool).unwrap_or(false)
}

fn pet(item: &Value) -> Option<Pet> {
    let id = item.get("id").and_then(Value::as_str)?.to_owned();
    Some(Pet {
        name: {
            let name = field(item, "name");
            if name.is_empty() { id.clone() } else { name }
        },
        description: field(item, "description"),
        id,
    })
}

/// Decodes the props; unknown fields are ignored, missing ones default.
pub fn parse_props(json: &str) -> Result<PetsProps, String> {
    let value = rune_json::parse_owned(json).map_err(|err| format!("invalid props JSON: {err}"))?;
    if value.as_object().is_none() {
        return Err("pets props must be a JSON object".into());
    }
    Ok(PetsProps {
        loading: flag(&value, "loading"),
        failed: flag(&value, "failed"),
        preset_active: flag(&value, "presetActive"),
        active_id: field(&value, "activeId"),
        deleting_id: field(&value, "deletingId"),
        delete_failed_id: field(&value, "deleteFailedId"),
        pets: value
            .get("pets")
            .and_then(Value::as_array)
            .map(|items| items.iter().filter_map(pet).collect())
            .unwrap_or_default(),
    })
}

/// Island state: the props plus the intent the user triggered.
pub struct PetsState {
    pub props: PetsProps,
    /// `(action, pet id)` of the last press, for native tests.
    pub last: Option<(String, String)>,
    /// The row whose action menu is open.
    pub menu_open: Option<String>,
    /// The row whose delete confirmation is open.
    pub confirm_id: Option<String>,
    #[cfg(target_arch = "wasm32")]
    host: rune::web::IslandHost,
}

impl PetsState {
    #[cfg(target_arch = "wasm32")]
    pub(crate) fn from_host(host: rune::web::IslandHost, props: PetsProps) -> Self {
        Self { props, last: None, menu_open: None, confirm_id: None, host }
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn from_props(props: PetsProps) -> Self {
        Self { props, last: None, menu_open: None, confirm_id: None }
    }

    fn emit(&mut self, action: &str, pet: &str) {
        self.last = Some((action.to_owned(), pet.to_owned()));
        #[cfg(target_arch = "wasm32")]
        {
            let mut detail = vec![("action".into(), Value::String(action.to_owned()))];
            if !pet.is_empty() {
                detail.push(("pet".into(), Value::String(pet.to_owned())));
            }
            self.host
                .emit_value("openchat-pets-change", &Value::Object(detail))
                .ok();
        }
    }

    pub fn select_preset(&mut self) {
        if !self.props.preset_active {
            self.emit("select-preset", "");
        }
    }

    pub fn select_pet(&mut self, pet: &str) {
        if self.props.active_id != pet {
            self.emit("select-pet", pet);
        }
    }

    pub fn retry(&mut self) {
        self.emit("retry", "");
    }

    pub fn toggle_menu(&mut self, pet: &str) {
        if self.menu_open.as_deref() == Some(pet) {
            self.menu_open = None;
        } else {
            self.menu_open = Some(pet.to_owned());
            self.confirm_id = None;
        }
    }

    pub fn edit(&mut self, pet: &str) {
        self.menu_open = None;
        self.emit("edit", pet);
    }

    pub fn download(&mut self, pet: &str) {
        self.menu_open = None;
        self.emit("download", pet);
    }

    pub fn request_delete(&mut self, pet: &str) {
        self.menu_open = None;
        self.confirm_id = Some(pet.to_owned());
        self.emit("request-delete", pet);
    }

    pub fn cancel_delete(&mut self, pet: &str) {
        if !self.props.deleting_id.is_empty() {
            return;
        }
        self.confirm_id = None;
        self.emit("cancel-delete", pet);
    }

    pub fn confirm_delete(&mut self, pet: &str) {
        if !self.props.deleting_id.is_empty() {
            return;
        }
        self.emit("confirm-delete", pet);
    }
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn apply_props(state: &mut PetsState, props: PetsProps, tx: &mut rune::Tx) {
    state.props = props;
    tx.invalidate_memos_by_prefix("");
    tx.request_urgent_frame();
}

fn radio(t: &Tokens, test_id: &str, label: String, checked: bool) -> El {
    el()
        .key(test_id)
        .test_id(test_id)
        .role("radio")
        .label(label)
        .checked(checked)
        .size(20.0, 20.0)
        .radius(10.0)
        .center_y()
        .fill(if checked { t.accent() } else { t.bg_app() })
        .border(1.0, if checked { t.accent() } else { t.border_subtle() })
        .focusable(true)
        .press_on_return()
}

fn menu_action(t: &Tokens, pet: &str, test_id: &str, label: rune_i18n::Key, enabled: bool) -> El {
    let mut control = el()
        .key(format!("{test_id}-{pet}"))
        .test_id(test_id)
        .role("menuitem")
        .label(i18n::text(label))
        .px(8.0)
        .py(4.0)
        .radius(6.0)
        .fill(t.bg_app())
        .border(1.0, t.border_subtle());
    if enabled {
        control = control.focusable(true).press_on_return();
    } else {
        control = control.disabled(true);
    }
    control.child(
        text(i18n::text(label))
            .font(type_::BODY)
            .color(t.text_primary()),
    )
}

fn pet_row(t: &Tokens, state: &PetsState, pet: &Pet, active: bool) -> El {
    let id = pet.id.clone();
    let menu_open = state.menu_open.as_deref() == Some(pet.id.as_str());
    let confirming = state.confirm_id.as_deref() == Some(pet.id.as_str());
    let deleting = state.props.deleting_id == pet.id;
    let delete_failed = state.props.delete_failed_id == pet.id;
    let mut details = col()
        .key(format!("pet-details-{}", pet.id))
        .gap(2.0)
        .child(text(pet.name.clone()).font(type_::LABEL).color(t.text_primary()));
    if !pet.description.is_empty() {
        details = details.child(
            text(pet.description.clone())
                .font(type_::BODY)
                .color(t.text_muted()),
        );
    }
    let toggle_id = id.clone();
    let mut card = col()
        .key(format!("pet-row-{}", pet.id))
        .test_id("pet-row")
        .w_full()
        .gap(4.0)
        .px(8.0)
        .py(8.0)
        .radius(12.0)
        .fill(t.bg_surface())
        .border(1.0, if active { t.accent() } else { t.border_subtle() })
        .child(
            row()
                .key("pet-row-main")
                .w_full()
                .gap(12.0)
                .center_y()
                .child(
                    radio(t, "pet-radio", pet.name.clone(), active)
                        .on_press(move |s: &mut PetsState, _tx: &mut rune::Tx| s.select_pet(&id)),
                )
                .child(details)
                .child(
                    el()
                        .key("pet-actions")
                        .test_id("pet-actions")
                        .role("button")
                        .label(i18n::format(
                            i18n::key("pets.row.actions"),
                            &[("name", i18n::Arg::Text(&pet.name))],
                        ))
                        .focusable(true)
                        .press_on_return()
                        .px(8.0)
                        .py(4.0)
                        .radius(6.0)
                        .fill(t.bg_app())
                        .border(1.0, t.border_subtle())
                        .on_press(move |s: &mut PetsState, _tx: &mut rune::Tx| {
                            s.toggle_menu(&toggle_id)
                        })
                        .child(text("\u{22ef}").font(type_::LABEL).color(t.text_primary())),
                ),
        );

    if menu_open {
        let edit_id = pet.id.clone();
        let download_id = pet.id.clone();
        let delete_id = pet.id.clone();
        card = card.child(
            row()
                .key("pet-menu")
                .test_id("pet-menu")
                .w_full()
                .gap(4.0)
                .flex_wrap()
                .pt(4.0)
                .border(0.0, t.border_subtle())
                .child(
                    menu_action(t, &pet.id, "pet-menu-edit", i18n::key("pets.row.edit"), true)
                        .on_press(move |s: &mut PetsState, _tx: &mut rune::Tx| s.edit(&edit_id)),
                )
                .child(
                    menu_action(
                        t,
                        &pet.id,
                        "pet-menu-download",
                        i18n::key("pets.row.download"),
                        true,
                    )
                    .on_press(move |s: &mut PetsState, _tx: &mut rune::Tx| {
                        s.download(&download_id)
                    }),
                )
                .child(
                    menu_action(t, &pet.id, "pet-menu-delete", i18n::key("pets.row.delete"), true)
                        .on_press(move |s: &mut PetsState, _tx: &mut rune::Tx| {
                            s.request_delete(&delete_id)
                        }),
                ),
        );
    }

    if confirming {
        let cancel_id = pet.id.clone();
        let confirm_id = pet.id.clone();
        let mut confirm = col()
            .key("pet-delete-confirm")
            .test_id("pet-delete-confirm")
            .w_full()
            .gap(4.0)
            .padding(8.0)
            .radius(8.0)
            .border(1.0, t.danger())
            .child(
                text(i18n::text(i18n::key("pets.delete.confirmTitle")))
                    .font(type_::LABEL)
                    .color(t.text_primary()),
            )
            .child(
                text(i18n::text(i18n::key("pets.delete.confirmBody")))
                    .font(type_::BODY)
                    .color(t.text_muted()),
            );
        if delete_failed {
            confirm = confirm.child(
                text(i18n::text(i18n::key("pets.delete.failed")))
                    .key("pet-delete-error")
                    .test_id("pet-delete-error")
                    .role("alert")
                    .font(type_::BODY)
                    .color(t.danger()),
            );
        }
        let confirm_label = if deleting {
            i18n::key("pets.delete.deleting")
        } else {
            i18n::key("pets.delete.confirm")
        };
        card = card.child(confirm.child(
            row()
                .key("pet-delete-actions")
                .gap(8.0)
                .child(
                    menu_action(
                        t,
                        &pet.id,
                        "pet-delete-cancel",
                        i18n::key("pets.delete.cancel"),
                        !deleting,
                    )
                    .on_press(move |s: &mut PetsState, _tx: &mut rune::Tx| {
                        s.cancel_delete(&cancel_id)
                    }),
                )
                .child(
                    menu_action(t, &pet.id, "pet-delete-confirm-button", confirm_label, !deleting)
                        .on_press(move |s: &mut PetsState, _tx: &mut rune::Tx| {
                            s.confirm_delete(&confirm_id)
                        }),
                ),
        ));
    }
    card
}

pub fn view(state: &PetsState, cx: &mut Cx<PetsState>) -> El {
    let t = Tokens::resolve(cx.system_dark());
    let p = &state.props;
    let [top, right, bottom, left] = cx.safe_area();
    let mut root = col()
        .w_full()
        .h_full()
        .gap(12.0)
        .pt(16.0 + top)
        .pr(16.0 + right)
        .pb(16.0 + bottom)
        .pl(16.0 + left)
        .fill(t.bg_app())
        .test_id("settings-pets")
        .child(
            col()
                .key("pets-header")
                .gap(4.0)
                .child(
                    text(i18n::text(i18n::key("pets.title")))
                        .key("pets-title")
                        .role("heading")
                        .font(type_::TITLE)
                        .color(t.text_primary()),
                )
                .child(
                    text(i18n::text(i18n::key("pets.description")))
                        .font(type_::BODY)
                        .color(t.text_muted()),
                ),
        )
        .child(
            col()
                .key("pets-presets")
                .w_full()
                .gap(8.0)
                .child(
                    text(i18n::text(i18n::key("pets.presets")))
                        .key("pets-presets-title")
                        .role("heading")
                        .font(type_::LABEL)
                        .color(t.text_secondary()),
                )
                .child(
                    row()
                        .key("pet-preset-row")
                        .test_id("pet-preset-row")
                        .w_full()
                        .gap(12.0)
                        .center_y()
                        .px(8.0)
                        .py(8.0)
                        .radius(12.0)
                        .fill(t.bg_surface())
                        .border(
                            1.0,
                            if p.preset_active { t.accent() } else { t.border_subtle() },
                        )
                        .child(
                            radio(
                                &t,
                                "pet-preset-radio",
                                i18n::text(i18n::key("pets.presetCatName")).to_owned(),
                                p.preset_active,
                            )
                            .on_press(|s: &mut PetsState, _tx: &mut rune::Tx| s.select_preset()),
                        )
                        .child(
                            col()
                                .key("pet-preset-details")
                                .gap(2.0)
                                .child(
                                    text(i18n::text(i18n::key("pets.presetCatName")))
                                        .font(type_::LABEL)
                                        .color(t.text_primary()),
                                )
                                .child(
                                    text(i18n::text(i18n::key("pets.presetCatDescription")))
                                        .font(type_::BODY)
                                        .color(t.text_muted()),
                                ),
                        ),
                ),
        )
        .child(
            col()
                .key("pets-own")
                .w_full()
                .gap(8.0)
                .child(
                    text(i18n::text(i18n::key("pets.ownPets")))
                        .key("pets-own-title")
                        .role("heading")
                        .font(type_::LABEL)
                        .color(t.text_secondary()),
                ),
        );

    if p.loading {
        root = root.child(
            text(i18n::text(i18n::key("pets.loading")))
                .key("pets-loading")
                .test_id("pets-loading")
                .font(type_::BODY)
                .color(t.text_muted()),
        );
    } else if p.failed {
        root = root
            .child(
                text(i18n::text(i18n::key("pets.loadFailed")))
                    .key("pets-load-error")
                    .test_id("pets-load-error")
                    .role("alert")
                    .font(type_::BODY)
                    .color(t.danger()),
            )
            .child(
                el()
                    .key("pets-retry")
                    .test_id("pets-retry")
                    .role("button")
                    .label(i18n::text(i18n::key("pets.retry")))
                    .focusable(true)
                    .press_on_return()
                    .px(12.0)
                    .py(6.0)
                    .radius(8.0)
                    .fill(t.bg_surface())
                    .border(1.0, t.border_subtle())
                    .on_press(|s: &mut PetsState, _tx: &mut rune::Tx| s.retry())
                    .child(
                        text(i18n::text(i18n::key("pets.retry")))
                            .font(type_::LABEL)
                            .color(t.text_primary()),
                    ),
            );
    } else if p.pets.is_empty() {
        root = root.child(
            text(i18n::text(i18n::key("pets.empty")))
                .key("pets-empty")
                .test_id("pets-empty")
                .font(type_::BODY)
                .color(t.text_muted()),
        );
    } else {
        for pet in &p.pets {
            root = root.child(pet_row(&t, state, pet, p.active_id == pet.id));
        }
    }

    root.child(
        text(i18n::text(i18n::key("pets.activeHint")))
            .key("pets-active-hint")
            .font(type_::BODY)
            .color(t.text_muted()),
    )
}

/// Native runner for local iteration on the Pets view.
#[cfg(not(target_arch = "wasm32"))]
fn demo_state() -> PetsState {
    PetsState::from_props(PetsProps {
        preset_active: true,
        pets: vec![Pet {
            id: "p1".into(),
            name: "Milo".into(),
            description: "A calm orange cat".into(),
        }],
        ..PetsProps::default()
    })
}

#[cfg(not(target_arch = "wasm32"))]
pub fn run_pets() {
    rune::run(rune::AppSpec::new(
        "OpenChat Pets",
        (390.0, 760.0),
        demo_state,
        view,
    ));
}

#[cfg(test)]
mod tests {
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
}
