//! The "create with the assistant" panel as a Rune island (#165). The pending
//! session, the storage and the start/import/dismiss round-trips stay in React
//! (`usePetCreation`); the island renders the states, keeps the name draft
//! locally (Rune's text input has no per-keystroke callback) and reports
//! intents as `openchat-pet-creation-change`. `/settings/pets` stays
//! React-owned.

use rune::rune_json::{self, Value};
use rune::tok::type_;
use rune::{Cx, El, TextEdit, TextStyle, col, el, text, text_input};

use crate::i18n::{self, Arg};
use crate::theme::Tokens;

/// Typed props from the React host; the error strings are already localized.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct PetCreationProps {
    pub pending: bool,
    pub session_id: String,
    pub starting: bool,
    pub start_error: String,
    pub importing: bool,
    pub import_error: String,
    /// The name of the pet the last import created, empty when none.
    pub imported: String,
    pub dismissing: bool,
    pub dismiss_error: String,
    /// The host draft at mount; the island edits its own copy afterwards.
    pub name: String,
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

pub fn parse_props(raw: &str) -> Result<PetCreationProps, String> {
    let value: Value = rune_json::parse_owned(raw).map_err(|err| err.to_string())?;
    if !matches!(value, Value::Object(_)) {
        return Err("pet creation props must be an object".into());
    }
    Ok(PetCreationProps {
        pending: flag(&value, "pending"),
        session_id: field(&value, "sessionId"),
        starting: flag(&value, "starting"),
        start_error: field(&value, "startError"),
        importing: flag(&value, "importing"),
        import_error: field(&value, "importError"),
        imported: field(&value, "imported"),
        dismissing: flag(&value, "dismissing"),
        dismiss_error: field(&value, "dismissError"),
        name: field(&value, "name"),
    })
}

pub struct PetCreationState {
    pub props: PetCreationProps,
    pub name: TextEdit,
    /// `(action, payload)` of the last press, for native tests.
    pub last: Option<(String, String)>,
    #[cfg(target_arch = "wasm32")]
    host: rune::web::IslandHost,
}

impl PetCreationState {
    #[cfg(target_arch = "wasm32")]
    pub(crate) fn from_host(host: rune::web::IslandHost, props: PetCreationProps) -> Self {
        Self {
            name: TextEdit::new(&props.name),
            props,
            last: None,
            host,
        }
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn from_props(props: PetCreationProps) -> Self {
        Self {
            name: TextEdit::new(&props.name),
            props,
            last: None,
        }
    }

    fn emit(&mut self, action: &str, payload: &str) {
        self.last = Some((action.to_owned(), payload.to_owned()));
        #[cfg(target_arch = "wasm32")]
        {
            let mut fields = Vec::new();
            if !payload.is_empty() {
                fields.push(("value".into(), Value::String(payload.to_owned())));
            }
            crate::events::emit_action_event(
                &self.host,
                "openchat-pet-creation-change",
                action,
                Value::Object(fields),
            )
            .ok();
        }
    }

    pub fn start(&mut self) {
        if self.props.starting || self.props.pending {
            return;
        }
        self.emit("start", "");
    }

    pub fn open_session(&mut self) {
        let session = self.props.session_id.clone();
        if session.is_empty() {
            return;
        }
        self.emit("open-session", &session);
    }

    pub fn import(&mut self) {
        if !self.props.pending || self.props.importing {
            return;
        }
        let name = self.name.text.to_owned();
        self.emit("import", &name);
    }

    pub fn dismiss(&mut self) {
        if !self.props.pending || self.props.dismissing || self.props.importing {
            return;
        }
        self.emit("dismiss", "");
    }
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn apply_props(state: &mut PetCreationState, props: PetCreationProps, tx: &mut rune::Tx) {
    // A successful import clears the host name: follow it, but never clobber
    // an in-progress draft otherwise.
    if props.name.is_empty() && !state.name.text.is_empty() && !props.pending {
        state.name.replace_text("");
    }
    state.props = props;
    tx.invalidate_memos_by_prefix("");
    tx.request_urgent_frame();
}

fn button(t: &Tokens, test_id: &str, label: &str, enabled: bool, primary: bool) -> El {
    let mut control = el()
        .key(test_id)
        .test_id(test_id)
        .role("button")
        .label(label)
        .px(10.0)
        .py(5.0)
        .radius(6.0)
        .fill(if primary { t.accent() } else { t.bg_app() })
        .border(1.0, if primary { t.accent() } else { t.border_subtle() });
    if enabled {
        control = control.focusable(true).press_on_return();
    } else {
        control = control.disabled(true);
    }
    control.child(
        text(label.to_owned())
            .font(type_::LABEL)
            .color(if primary { t.text_inverse() } else { t.text_primary() }),
    )
}

fn note(t: &Tokens, test_id: &str, message: &str, danger: bool) -> El {
    text(message.to_owned())
        .key(test_id)
        .test_id(test_id)
        .role(if danger { "alert" } else { "status" })
        .wrap()
        .font(type_::BODY)
        .color(if danger { t.danger() } else { t.success() })
}

pub fn view(state: &PetCreationState, cx: &mut Cx<PetCreationState>) -> El {
    let t = Tokens::resolve(cx.system_dark());
    let p = &state.props;
    let [top, right, bottom, left] = cx.safe_area();
    let busy = p.importing || p.dismissing;

    let mut root = col()
        .w_full()
        .h_full()
        .gap(8.0)
        .pt(16.0 + top)
        .pr(16.0 + right)
        .pb(16.0 + bottom)
        .pl(16.0 + left)
        .fill(t.bg_app())
        .key("pet-creation")
        .test_id("pet-creation")
        .child(
            text(i18n::text(i18n::key("pets.creation.title")))
                .key("pet-creation-title")
                .role("heading")
                .font(type_::LABEL)
                .color(t.text_secondary()),
        )
        .child(
            text(i18n::text(i18n::key("pets.creation.description")))
                .wrap()
                .font(type_::BODY)
                .color(t.text_muted()),
        );

    let start_label = if p.starting {
        i18n::text(i18n::key("pets.creation.starting"))
    } else {
        i18n::text(i18n::key("pets.creation.start"))
    };
    root = root.child(
        button(&t, "pet-creation-start", start_label, !p.starting && !p.pending, false)
            .on_press(|s: &mut PetCreationState, _tx: &mut rune::Tx| s.start()),
    );
    if !p.start_error.is_empty() {
        root = root.child(note(&t, "pet-creation-error", &p.start_error, true));
    }

    if p.pending {
        let mut panel = col()
            .key("pet-creation-pending")
            .test_id("pet-creation-pending")
            .w_full()
            .gap(6.0)
            .padding(12.0)
            .radius(12.0)
            .fill(t.bg_surface())
            .border(1.0, t.border_subtle())
            .child(
                text(i18n::text(i18n::key("pets.creation.sessionHint")))
                    .wrap()
                    .font(type_::BODY)
                    .color(t.text_primary()),
            )
            .child(
                el()
                    .key("pet-creation-open")
                    .test_id("pet-creation-open")
                    .role("link")
                    .label(i18n::text(i18n::key("pets.creation.openSession")))
                    .focusable(true)
                    .press_on_return()
                    .on_press(|s: &mut PetCreationState, _tx: &mut rune::Tx| s.open_session())
                    .child(
                        text(i18n::text(i18n::key("pets.creation.openSession")))
                            .font(type_::BODY)
                            .color(t.accent()),
                    ),
            )
            .child(
                text(i18n::text(i18n::key("pets.creation.name")))
                    .font(type_::LABEL)
                    .color(t.text_primary()),
            )
            .child(
                text_input(&state.name, TextStyle::new(14.0, 400.0))
                    .key("pet-creation-name")
                    .test_id("pet-creation-name")
                    .label(i18n::text(i18n::key("pets.creation.name")))
                    .on_edit(|s: &mut PetCreationState| &mut s.name)
                    .max_len(80)
                    .w_full()
                    .px(8.0)
                    .py(6.0)
                    .radius(6.0)
                    .fill(t.bg_app())
                    .border(1.0, t.border_subtle()),
            );
        if !p.import_error.is_empty() {
            panel = panel.child(note(&t, "pet-creation-import-error", &p.import_error, true));
        }
        if !p.dismiss_error.is_empty() {
            panel = panel.child(note(&t, "pet-creation-dismiss-error", &p.dismiss_error, true));
        }
        let import_label = if p.importing {
            i18n::text(i18n::key("pets.creation.importing"))
        } else {
            i18n::text(i18n::key("pets.creation.import"))
        };
        panel = panel.child(
            rune::row()
                .key("pet-creation-actions")
                .gap(8.0)
                .flex_wrap()
                .child(
                    button(&t, "pet-creation-import", import_label, !busy, true)
                        .on_press(|s: &mut PetCreationState, _tx: &mut rune::Tx| s.import()),
                )
                .child(
                    button(
                        &t,
                        "pet-creation-dismiss",
                        i18n::text(i18n::key("pets.creation.dismiss")),
                        !busy,
                        false,
                    )
                    .on_press(|s: &mut PetCreationState, _tx: &mut rune::Tx| s.dismiss()),
                ),
        );
        root = root.child(panel);
    }

    if !p.imported.is_empty() {
        root = root.child(
            text(i18n::format(
                i18n::key("pets.creation.imported"),
                &[("name", Arg::Text(&p.imported))],
            ))
            .key("pet-creation-imported")
            .test_id("pet-creation-imported")
            .role("status")
            .wrap()
            .font(type_::BODY)
            .color(t.success()),
        );
    }
    root
}

#[cfg(not(target_arch = "wasm32"))]
fn demo_state() -> PetCreationState {
    PetCreationState::from_props(PetCreationProps {
        pending: true,
        session_id: "ses_demo".into(),
        ..PetCreationProps::default()
    })
}

#[cfg(not(target_arch = "wasm32"))]
pub fn run_pet_creation() {
    rune::run(rune::AppSpec::new(
        "OpenChat Pet Creation",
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
            r#"{"pending":true,"sessionId":"ses_1","starting":false,"startError":"e","importing":false,"importError":"i","imported":"Milo","dismissing":false,"dismissError":"d","name":"M"}"#,
        )
        .unwrap();
        assert!(parsed.pending);
        assert_eq!(parsed.session_id, "ses_1");
        assert_eq!(parsed.start_error, "e");
        assert_eq!(parsed.import_error, "i");
        assert_eq!(parsed.imported, "Milo");
        assert_eq!(parsed.dismiss_error, "d");
        assert_eq!(parsed.name, "M");
        assert_eq!(parse_props("{}").unwrap(), PetCreationProps::default());
        assert!(parse_props("[]").is_err());
    }

    #[test]
    fn the_idle_contract_is_rendered() {
        let mut rt: Runtime<PetCreationState> = rune::App::new(rune::AppSpec::new(
            "OpenChat",
            SIZE,
            || PetCreationState::from_props(PetCreationProps::default()),
            view,
        ))
        .headless_runtime(SIZE, Env::new(true, 1.0));
        rt.frame(0.0);
        let tree = rt.accessibility_json();
        assert!(by_key(&tree, "pet-creation").is_some());
        assert!(by_key(&tree, "pet-creation-start").is_some());
        assert!(by_key(&tree, "pet-creation-pending").is_none());
    }

    #[test]
    fn the_pending_panel_is_rendered() {
        let mut rt: Runtime<PetCreationState> = rune::App::new(rune::AppSpec::new(
            "OpenChat",
            SIZE,
            || {
                PetCreationState::from_props(PetCreationProps {
                    pending: true,
                    session_id: "ses_1".into(),
                    ..PetCreationProps::default()
                })
            },
            view,
        ))
        .headless_runtime(SIZE, Env::new(true, 1.0));
        rt.frame(0.0);
        let tree = rt.accessibility_json();
        for key in [
            "pet-creation-pending",
            "pet-creation-open",
            "pet-creation-name",
            "pet-creation-import",
            "pet-creation-dismiss",
        ] {
            assert!(by_key(&tree, key).is_some(), "{key} is in the tree");
        }
    }

    #[test]
    fn the_import_reports_the_local_name() {
        let mut rt: Runtime<PetCreationState> = rune::App::new(rune::AppSpec::new(
            "OpenChat",
            SIZE,
            || {
                PetCreationState::from_props(PetCreationProps {
                    pending: true,
                    name: "Milo".into(),
                    ..PetCreationProps::default()
                })
            },
            view,
        ))
        .headless_runtime(SIZE, Env::new(true, 1.0));
        rt.frame(0.0);
        rt.click("pet-creation-import");
        rt.frame(DT);
        assert_eq!(rt.state.last, Some(("import".into(), "Milo".into())));
    }

    #[test]
    fn start_and_dismiss_report_their_intents() {
        let mut rt: Runtime<PetCreationState> = rune::App::new(rune::AppSpec::new(
            "OpenChat",
            SIZE,
            || PetCreationState::from_props(PetCreationProps::default()),
            view,
        ))
        .headless_runtime(SIZE, Env::new(true, 1.0));
        rt.frame(0.0);
        rt.click("pet-creation-start");
        rt.frame(DT);
        assert_eq!(rt.state.last, Some(("start".into(), String::new())));

        let mut rt: Runtime<PetCreationState> = rune::App::new(rune::AppSpec::new(
            "OpenChat",
            SIZE,
            || {
                PetCreationState::from_props(PetCreationProps {
                    pending: true,
                    session_id: "ses_1".into(),
                    ..PetCreationProps::default()
                })
            },
            view,
        ))
        .headless_runtime(SIZE, Env::new(true, 1.0));
        rt.frame(0.0);
        rt.click("pet-creation-dismiss");
        rt.frame(DT);
        assert_eq!(rt.state.last, Some(("dismiss".into(), String::new())));
        rt.click("pet-creation-open");
        rt.frame(DT);
        assert_eq!(rt.state.last, Some(("open-session".into(), "ses_1".into())));
    }

    #[test]
    fn busy_states_ignore_presses() {
        let mut rt: Runtime<PetCreationState> = rune::App::new(rune::AppSpec::new(
            "OpenChat",
            SIZE,
            || {
                PetCreationState::from_props(PetCreationProps {
                    pending: true,
                    importing: true,
                    ..PetCreationProps::default()
                })
            },
            view,
        ))
        .headless_runtime(SIZE, Env::new(true, 1.0));
        rt.frame(0.0);
        rt.click("pet-creation-import");
        rt.frame(DT);
        assert_eq!(rt.state.last, None);
    }

    #[test]
    fn the_error_and_imported_notes_are_rendered() {
        let mut rt: Runtime<PetCreationState> = rune::App::new(rune::AppSpec::new(
            "OpenChat",
            SIZE,
            || {
                PetCreationState::from_props(PetCreationProps {
                    pending: true,
                    import_error: "Could not import".into(),
                    dismiss_error: "Could not dismiss".into(),
                    imported: "Milo".into(),
                    ..PetCreationProps::default()
                })
            },
            view,
        ))
        .headless_runtime(SIZE, Env::new(true, 1.0));
        rt.frame(0.0);
        let tree = rt.accessibility_json();
        assert!(by_key(&tree, "pet-creation-import-error").is_some());
        assert!(by_key(&tree, "pet-creation-dismiss-error").is_some());
        assert!(by_key(&tree, "pet-creation-imported").is_some());
    }
}
