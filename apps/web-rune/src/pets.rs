//! The Pets settings sub-view as a Rune island (#165). The pet store
//! (`usePets`), upload, creation, the row action menu and the edit dialog stay
//! in React; the island renders the choice list and reports selection/retry
//! intents as `openchat-pets-change`. `/settings/pets` stays React-owned until
//! the interactive parts have a verified Rune equivalent.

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
    #[cfg(target_arch = "wasm32")]
    host: rune::web::IslandHost,
}

impl PetsState {
    #[cfg(target_arch = "wasm32")]
    pub(crate) fn from_host(host: rune::web::IslandHost, props: PetsProps) -> Self {
        Self { props, last: None, host }
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn from_props(props: PetsProps) -> Self {
        Self { props, last: None }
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

fn pet_row(t: &Tokens, pet: &Pet, active: bool) -> El {
    let id = pet.id.clone();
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
    row()
        .key(format!("pet-row-{}", pet.id))
        .test_id("pet-row")
        .w_full()
        .gap(12.0)
        .center_y()
        .px(8.0)
        .py(8.0)
        .radius(12.0)
        .fill(t.bg_surface())
        .border(1.0, if active { t.accent() } else { t.border_subtle() })
        .child(
            radio(t, "pet-radio", pet.name.clone(), active)
                .on_press(move |s: &mut PetsState, _tx: &mut rune::Tx| s.select_pet(&id)),
        )
        .child(details)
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
            root = root.child(pet_row(&t, pet, p.active_id == pet.id));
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
