//! The custom-rule add/edit form as a Rune island (#165). The draft and the
//! CRUD round-trips stay in React (`useRules`); the island edits the fields
//! locally (Rune's text input has no per-keystroke callback) and reports the
//! whole draft on save as `openchat-rule-form-change`, so the host can apply
//! it before validating. `/settings/agents` stays React-owned.
//!
//! Rune has no select widget: the four modes are chips.

use rune::rune_json::{self, Value};
use rune::tok::type_;
use rune::{Cx, El, TextEdit, TextStyle, col, el, row, text, text_input};
use rune_i18n::Key;

use crate::i18n::{self, Arg};
use crate::theme::Tokens;

fn mode_key(mode: &str) -> Key {
    i18n::key(match mode {
        "auto" => "settings.ruleModeAuto",
        "explicit-only" => "settings.ruleModeExplicitOnly",
        "handoff" => "settings.ruleModeHandoff",
        _ => "settings.ruleModeAsk",
    })
}

fn mode_hint_key(mode: &str) -> Key {
    i18n::key(match mode {
        "auto" => "settings.ruleModeAutoHint",
        "explicit-only" => "settings.ruleModeExplicitOnlyHint",
        "handoff" => "settings.ruleModeHandoffHint",
        _ => "settings.ruleModeAskHint",
    })
}

const MODES: [&str; 4] = ["ask", "auto", "explicit-only", "handoff"];

/// Typed props from the React host.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct RuleFormProps {
    pub tool: String,
    pub server: String,
    pub resource: String,
    /// `ask`, `auto`, `explicit-only` or `handoff`.
    pub mode: String,
    pub note: String,
    pub busy: bool,
    /// Editing an existing rule (the button says Save and Cancel shows).
    pub editing: bool,
    /// `tool`, `server` or empty.
    pub field_error_field: String,
    /// The i18n key of the field error.
    pub field_error_key: String,
    pub save_failed: bool,
    /// Seconds to wait after a 429, `0` when none.
    pub retry_after: i64,
    /// Bumped by the host whenever the draft is reset or re-seeded: the
    /// island then replaces its local edits with the new props.
    pub revision: i64,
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

fn number(value: &Value, name: &str) -> i64 {
    value.get(name).and_then(Value::as_i64).unwrap_or(0)
}

pub fn parse_props(raw: &str) -> Result<RuleFormProps, String> {
    let value: Value = rune_json::parse_owned(raw).map_err(|err| err.to_string())?;
    if !matches!(value, Value::Object(_)) {
        return Err("rule form props must be an object".into());
    }
    Ok(RuleFormProps {
        tool: field(&value, "tool"),
        server: field(&value, "server"),
        resource: field(&value, "resource"),
        mode: {
            let mode = field(&value, "mode");
            if MODES.contains(&mode.as_str()) {
                mode
            } else {
                "ask".into()
            }
        },
        note: field(&value, "note"),
        busy: flag(&value, "busy"),
        editing: flag(&value, "editing"),
        field_error_field: field(&value, "fieldErrorField"),
        field_error_key: field(&value, "fieldErrorKey"),
        save_failed: flag(&value, "saveFailed"),
        retry_after: number(&value, "retryAfter"),
        revision: number(&value, "revision"),
    })
}

pub struct RuleFormState {
    pub props: RuleFormProps,
    pub tool: TextEdit,
    pub server: TextEdit,
    pub resource: TextEdit,
    pub note: TextEdit,
    /// The chip-selected mode; the host draft only learns it on save.
    pub mode: String,
    /// `(action, payload)` of the last press, for native tests.
    pub last: Option<(String, String)>,
    /// The save payload `(tool, server, resource, mode, note)`, for tests.
    pub last_draft: Option<(String, String, String, String, String)>,
    /// The host revision the local edits were seeded from.
    pub seeded: i64,
    #[cfg(target_arch = "wasm32")]
    host: rune::web::IslandHost,
}

impl RuleFormState {
    #[cfg(target_arch = "wasm32")]
    pub(crate) fn from_host(host: rune::web::IslandHost, props: RuleFormProps) -> Self {
        Self {
            tool: TextEdit::new(&props.tool),
            server: TextEdit::new(&props.server),
            resource: TextEdit::new(&props.resource),
            note: TextEdit::new(&props.note),
            mode: props.mode.clone(),
            seeded: props.revision,
            props,
            last: None,
            last_draft: None,
            host,
        }
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn from_props(props: RuleFormProps) -> Self {
        Self {
            tool: TextEdit::new(&props.tool),
            server: TextEdit::new(&props.server),
            resource: TextEdit::new(&props.resource),
            note: TextEdit::new(&props.note),
            mode: props.mode.clone(),
            seeded: props.revision,
            props,
            last: None,
            last_draft: None,
        }
    }

    /// The pattern the current edits would send, trimmed like the write.
    fn preview(&self) -> String {
        [
            self.server.text.trim(),
            self.tool.text.trim(),
            self.resource.text.trim(),
        ]
        .iter()
        .filter(|part| !part.is_empty())
        .copied()
        .collect::<Vec<_>>()
        .join(" · ")
    }

    fn emit(&mut self, action: &str, payload: Value) {
        let summary = payload.as_str().unwrap_or_default().to_owned();
        self.last = Some((action.to_owned(), summary));
        #[cfg(target_arch = "wasm32")]
        {
            let mut detail = vec![
                ("action".into(), Value::String(action.to_owned())),
                ("payload".into(), payload),
            ];
            detail.retain(|(_, value)| !matches!(value, Value::Null));
            self.host
                .emit_value("openchat-rule-form-change", &Value::Object(detail))
                .ok();
        }
    }

    pub fn select_mode(&mut self, mode: &str) {
        if self.props.busy {
            return;
        }
        self.mode = mode.to_owned();
        self.emit("mode", Value::String(mode.to_owned()));
    }

    pub fn save(&mut self) {
        if self.props.busy {
            return;
        }
        let draft = Value::Object(vec![
            ("tool".into(), Value::String(self.tool.text.to_owned())),
            ("server".into(), Value::String(self.server.text.to_owned())),
            (
                "resource".into(),
                Value::String(self.resource.text.to_owned()),
            ),
            ("mode".into(), Value::String(self.mode.clone())),
            ("note".into(), Value::String(self.note.text.to_owned())),
        ]);
        self.last = Some(("save".into(), self.preview()));
        self.last_draft = Some((
            self.tool.text.to_owned(),
            self.server.text.to_owned(),
            self.resource.text.to_owned(),
            self.mode.clone(),
            self.note.text.to_owned(),
        ));
        let _ = &draft;
        #[cfg(target_arch = "wasm32")]
        {
            self.host
                .emit_value("openchat-rule-form-change", &Value::Object(vec![
                    ("action".into(), Value::String("save".into())),
                    ("draft".into(), draft),
                ]))
                .ok();
        }
    }

    pub fn cancel(&mut self) {
        if self.props.busy {
            return;
        }
        self.emit("cancel", Value::Null);
    }
}

impl RuleFormState {
    /// A host draft reset (save, cancel, edit) re-seeds the local edits, so
    /// the form never shows stale values nor re-saves a settled draft.
    #[cfg_attr(not(target_arch = "wasm32"), allow(dead_code))] // native tests drive it
    fn reseed(&mut self, props: &RuleFormProps) {
        self.seeded = props.revision;
        self.tool.replace_text(&props.tool);
        self.server.replace_text(&props.server);
        self.resource.replace_text(&props.resource);
        self.note.replace_text(&props.note);
        self.mode = props.mode.clone();
    }
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn apply_props(state: &mut RuleFormState, props: RuleFormProps, tx: &mut rune::Tx) {
    if props.revision != state.seeded {
        state.reseed(&props);
    }
    state.props = props;
    tx.invalidate_memos_by_prefix("");
    tx.request_urgent_frame();
}

fn chip(t: &Tokens, mode: &str, selected: bool, enabled: bool) -> El {
    let mut control = el()
        .key(format!("rule-mode-{mode}"))
        .test_id(format!("rule-mode-{mode}"))
        .role("radio")
        .label(i18n::text(mode_key(mode)))
        .checked(selected)
        .px(8.0)
        .py(4.0)
        .radius(999.0)
        .border(1.0, if selected { t.accent() } else { t.border_subtle() })
        .fill(if selected { t.bg_selected() } else { t.bg_app() });
    if enabled {
        control = control.focusable(true).press_on_return();
    } else {
        control = control.disabled(true);
    }
    let target = mode.to_owned();
    control
        .child(
            text(i18n::text(mode_key(mode)))
                .font(type_::BODY)
                .color(t.text_primary()),
        )
        .on_press(move |s: &mut RuleFormState, _tx: &mut rune::Tx| s.select_mode(&target))
}

fn labelled_field(
    t: &Tokens,
    test_id: &'static str,
    edit: &TextEdit,
    label: Key,
    invalid: bool,
    busy: bool,
    hint: Option<Key>,
    max_len: usize,
) -> El {
    let mut column = col()
        .key(format!("{test_id}-group"))
        .w_full()
        .gap(4.0)
        .child(
            text(i18n::text(label))
                .font(type_::BODY)
                .color(t.text_primary()),
        );
    let mut input = text_input(edit, TextStyle::new(14.0, 400.0))
        .key(test_id)
        .test_id(test_id)
        .label(i18n::text(label))
        .on_edit(move |s: &mut RuleFormState| match test_id {
            "rule-tool" => &mut s.tool,
            "rule-server" => &mut s.server,
            "rule-resource" => &mut s.resource,
            _ => &mut s.note,
        })
        .w_full()
        .max_len(max_len)
        .px(8.0)
        .py(6.0)
        .radius(6.0)
        .fill(t.bg_surface())
        .border(1.0, if invalid { t.danger() } else { t.border_subtle() });
    if busy {
        input = input.disabled(true);
    }
    column = column.child(input);
    if let Some(hint) = hint {
        column = column.child(
            text(i18n::text(hint))
                .font(type_::BODY)
                .color(t.text_muted()),
        );
    }
    column
}

pub fn view(state: &RuleFormState, cx: &mut Cx<RuleFormState>) -> El {
    let t = Tokens::resolve(cx.system_dark());
    let p = &state.props;
    let [top, right, bottom, left] = cx.safe_area();
    let tool_invalid = p.field_error_field == "tool";
    let server_invalid = p.field_error_field == "server";

    let mut modes = row().key("rule-modes").gap(8.0).flex_wrap();
    for mode in MODES {
        modes = modes.child(chip(&t, mode, state.mode == mode, !p.busy));
    }

    let mut root = col()
        .w_full()
        .h_full()
        .gap(12.0)
        .pt(16.0 + top)
        .pr(16.0 + right)
        .pb(16.0 + bottom)
        .pl(16.0 + left)
        .fill(t.bg_app())
        .key("rule-form")
        .test_id("rule-form")
        .child(
            labelled_field(
                &t,
                "rule-tool",
                &state.tool,
                i18n::key("settings.ruleTool"),
                tool_invalid,
                p.busy,
                None,
                128,
            ),
        )
        .child(
            labelled_field(
                &t,
                "rule-server",
                &state.server,
                i18n::key("settings.ruleServer"),
                server_invalid,
                p.busy,
                None,
                128,
            ),
        )
        .child(
            labelled_field(
                &t,
                "rule-resource",
                &state.resource,
                i18n::key("settings.ruleResource"),
                false,
                p.busy,
                Some(i18n::key("settings.ruleResourceHint")),
                512,
            ),
        )
        .child(
            text(i18n::text(i18n::key("settings.ruleMode")))
                .font(type_::BODY)
                .color(t.text_primary()),
        )
        .child(modes)
        .child(
            text(i18n::text(mode_hint_key(&state.mode)))
                .key("rule-mode-hint")
                .wrap()
                .font(type_::BODY)
                .color(t.text_muted()),
        );

    if state.mode == "auto" {
        let preview = state.preview();
        if !preview.is_empty() {
            root = root.child(
                text(i18n::format(
                    i18n::key("settings.rulePatternPreview"),
                    &[("pattern", Arg::Text(&preview))],
                ))
                .key("rule-pattern-preview")
                .test_id("rule-pattern-preview")
                .wrap()
                .font(type_::BODY)
                .color(t.text_muted()),
            );
        }
        if state.resource.text.trim().is_empty() {
            root = root.child(
                text(i18n::text(i18n::key("settings.ruleAutoAnyResource")))
                    .key("rule-auto-any-resource")
                    .test_id("rule-auto-any-resource")
                    .wrap()
                    .font(type_::BODY)
                    .color(t.text_muted()),
            );
        }
    }

    root = root.child(labelled_field(
        &t,
        "rule-note",
        &state.note,
        i18n::key("settings.ruleNote"),
        false,
        p.busy,
        None,
        1000,
    ));

    if !p.field_error_key.is_empty() {
        root = root.child(
            text(i18n::text(i18n::key(&p.field_error_key)))
                .key("rule-field-error")
                .test_id("rule-field-error")
                .role("alert")
                .font(type_::BODY)
                .color(t.danger()),
        );
    }
    if p.save_failed {
        let message = if p.retry_after > 0 {
            i18n::format(
                i18n::key("api.tooManySeconds"),
                &[("seconds", Arg::Int(p.retry_after))],
            )
        } else {
            i18n::text(i18n::key("settings.rulesFailed")).to_owned()
        };
        root = root.child(
            text(message)
                .key("rule-save-failed")
                .test_id("rule-save-failed")
                .role("alert")
                .font(type_::BODY)
                .color(t.danger()),
        );
    }

    let save_label = if p.editing {
        i18n::key("settings.ruleSave")
    } else {
        i18n::key("settings.ruleAdd")
    };
    let mut save = el()
        .key("rule-save")
        .test_id("rule-save")
        .role("button")
        .label(i18n::text(save_label))
        .px(10.0)
        .py(5.0)
        .radius(6.0)
        .fill(t.accent())
        .child(
            text(i18n::text(save_label))
                .font(type_::LABEL)
                .color(t.text_inverse()),
        );
    save = if p.busy {
        save.disabled(true)
    } else {
        save.focusable(true)
            .press_on_return()
            .on_press(|s: &mut RuleFormState, _tx: &mut rune::Tx| s.save())
    };
    let mut actions = row().key("rule-form-actions").gap(8.0).child(save);
    if p.editing {
        let mut cancel = el()
            .key("rule-cancel-edit")
            .test_id("rule-cancel-edit")
            .role("button")
            .label(i18n::text(i18n::key("settings.ruleCancel")))
            .px(10.0)
            .py(5.0)
            .radius(6.0)
            .fill(t.bg_app())
            .border(1.0, t.border_subtle())
            .child(
                text(i18n::text(i18n::key("settings.ruleCancel")))
                    .font(type_::LABEL)
                    .color(t.text_primary()),
            );
        cancel = if p.busy {
            cancel.disabled(true)
        } else {
            cancel
                .focusable(true)
                .press_on_return()
                .on_press(|s: &mut RuleFormState, _tx: &mut rune::Tx| s.cancel())
        };
        actions = actions.child(cancel);
    }
    root.child(actions)
}

#[cfg(not(target_arch = "wasm32"))]
fn demo_state() -> RuleFormState {
    RuleFormState::from_props(RuleFormProps {
        mode: "ask".into(),
        editing: true,
        ..RuleFormProps::default()
    })
}

#[cfg(not(target_arch = "wasm32"))]
pub fn run_rule_form() {
    rune::run(rune::AppSpec::new(
        "OpenChat Rule Form",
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
            r#"{"tool":"gh","mode":"auto","editing":true,"fieldErrorField":"tool","fieldErrorKey":"settings.ruleToolRequired","retryAfter":9}"#,
        )
        .unwrap();
        assert_eq!(parsed.tool, "gh");
        assert_eq!(parsed.mode, "auto");
        assert!(parsed.editing);
        assert_eq!(parsed.field_error_key, "settings.ruleToolRequired");
        assert_eq!(parsed.retry_after, 9);
        // An unknown or absent mode falls back to ask; the rest is empty.
        assert_eq!(parse_props(r#"{"mode":"bogus"}"#).unwrap().mode, "ask");
        assert_eq!(
            parse_props("{}").unwrap(),
            RuleFormProps { mode: "ask".into(), ..RuleFormProps::default() }
        );
        assert!(parse_props("[]").is_err());
    }

    #[test]
    fn the_form_contract_is_rendered() {
        let mut rt: Runtime<RuleFormState> = rune::App::new(rune::AppSpec::new(
            "OpenChat",
            SIZE,
            || RuleFormState::from_props(RuleFormProps { editing: true, ..Default::default() }),
            view,
        ))
        .headless_runtime(SIZE, Env::new(true, 1.0));
        rt.frame(0.0);
        let tree = rt.accessibility_json();
        for key in [
            "rule-form",
            "rule-tool",
            "rule-server",
            "rule-resource",
            "rule-mode-ask",
            "rule-mode-auto",
            "rule-mode-explicit-only",
            "rule-mode-handoff",
            "rule-note",
            "rule-save",
            "rule-cancel-edit",
        ] {
            assert!(by_key(&tree, key).is_some(), "{key} is in the tree");
        }
    }

    #[test]
    fn save_reports_the_whole_draft() {
        let mut rt: Runtime<RuleFormState> = rune::App::new(rune::AppSpec::new(
            "OpenChat",
            SIZE,
            || {
                RuleFormState::from_props(RuleFormProps {
                    tool: "gh".into(),
                    server: "github".into(),
                    resource: "issue".into(),
                    mode: "ask".into(),
                    ..Default::default()
                })
            },
            view,
        ))
        .headless_runtime(SIZE, Env::new(true, 1.0));
        rt.frame(0.0);
        rt.click("rule-mode-auto");
        rt.frame(DT);
        assert_eq!(rt.state.last, Some(("mode".into(), "auto".into())));
        rt.click("rule-save");
        rt.frame(DT);
        assert_eq!(rt.state.last, Some(("save".into(), "github · gh · issue".into())));
        assert_eq!(rt.state.mode, "auto");
    }

    #[test]
    fn a_host_draft_reset_reseeds_the_form() {
        let mut state = RuleFormState::from_props(RuleFormProps {
            tool: "gh".into(),
            mode: "ask".into(),
            ..Default::default()
        });
        state.mode = "auto".into();
        // A new revision arrives with the reset draft (e.g. after a save).
        state.reseed(&RuleFormProps {
            mode: "ask".into(),
            revision: 1,
            ..Default::default()
        });
        assert_eq!(state.tool.text, "");
        assert_eq!(state.mode, "ask");
        assert_eq!(state.seeded, 1);
    }

    #[test]
    fn cancel_is_only_offered_while_editing() {
        let mut rt: Runtime<RuleFormState> = rune::App::new(rune::AppSpec::new(
            "OpenChat",
            SIZE,
            || RuleFormState::from_props(RuleFormProps::default()),
            view,
        ))
        .headless_runtime(SIZE, Env::new(true, 1.0));
        rt.frame(0.0);
        assert!(by_key(&rt.accessibility_json(), "rule-cancel-edit").is_none());

        let mut rt: Runtime<RuleFormState> = rune::App::new(rune::AppSpec::new(
            "OpenChat",
            SIZE,
            || RuleFormState::from_props(RuleFormProps { editing: true, ..Default::default() }),
            view,
        ))
        .headless_runtime(SIZE, Env::new(true, 1.0));
        rt.frame(0.0);
        rt.click("rule-cancel-edit");
        rt.frame(DT);
        assert_eq!(rt.state.last, Some(("cancel".into(), String::new())));
    }

    #[test]
    fn a_busy_form_ignores_presses() {
        let mut rt: Runtime<RuleFormState> = rune::App::new(rune::AppSpec::new(
            "OpenChat",
            SIZE,
            || RuleFormState::from_props(RuleFormProps { busy: true, ..Default::default() }),
            view,
        ))
        .headless_runtime(SIZE, Env::new(true, 1.0));
        rt.frame(0.0);
        rt.click("rule-save");
        rt.frame(DT);
        assert_eq!(rt.state.last, None);
    }

    #[test]
    fn the_field_error_and_save_failure_are_rendered() {
        let mut rt: Runtime<RuleFormState> = rune::App::new(rune::AppSpec::new(
            "OpenChat",
            SIZE,
            || {
                RuleFormState::from_props(RuleFormProps {
                    field_error_field: "tool".into(),
                    field_error_key: "settings.ruleToolRequired".into(),
                    save_failed: true,
                    retry_after: 5,
                    ..Default::default()
                })
            },
            view,
        ))
        .headless_runtime(SIZE, Env::new(true, 1.0));
        rt.frame(0.0);
        let tree = rt.accessibility_json();
        assert!(by_key(&tree, "rule-field-error").is_some());
        assert!(by_key(&tree, "rule-save-failed").is_some());
    }
}
