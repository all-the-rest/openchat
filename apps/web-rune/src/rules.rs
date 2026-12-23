//! The custom-rules list as a Rune island (#165). The state and the CRUD
//! round-trips stay in React (`useRules`); the island renders the list, the
//! inline delete confirmation and the status notes, and reports intents as
//! `openchat-rules-change`. The add/edit form stays React-owned for now.
//! `/settings/agents` stays React-owned.

use rune::rune_json::{self, Value};
use rune::tok::type_;
use rune::{Cx, El, col, el, row, text};
use rune_i18n::Key;

use crate::i18n::{self, Arg};
use crate::theme::Tokens;

/// One custom rule, flattened by the host.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Rule {
    pub id: String,
    /// The one-line pattern summary the host already joined.
    pub summary: String,
    /// `auto`, `explicit-only`, `ask` or `handoff`.
    pub mode: String,
    pub note: String,
}

/// Typed props from the React host.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct RulesProps {
    pub unsupported: bool,
    pub load_failed: bool,
    /// The list request settled (React's `rules !== null`).
    pub loaded: bool,
    pub rules: Vec<Rule>,
    /// The row whose delete confirmation is open, empty when none.
    pub confirm_delete_id: String,
    pub busy: bool,
    pub delete_failed: bool,
    pub saved_stale: bool,
    /// Seconds to wait after a 429, `0` when none.
    pub retry_after: i64,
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

fn rule(item: &Value) -> Option<Rule> {
    let id = item.get("id").and_then(Value::as_str)?.to_owned();
    Some(Rule {
        summary: field(item, "summary"),
        mode: field(item, "mode"),
        note: field(item, "note"),
        id,
    })
}

pub fn parse_props(raw: &str) -> Result<RulesProps, String> {
    let value: Value = rune_json::parse_owned(raw).map_err(|err| err.to_string())?;
    if !matches!(value, Value::Object(_)) {
        return Err("rules props must be an object".into());
    }
    Ok(RulesProps {
        unsupported: flag(&value, "unsupported"),
        load_failed: flag(&value, "loadFailed"),
        loaded: flag(&value, "loaded"),
        rules: value
            .get("rules")
            .and_then(Value::as_array)
            .map(|items| items.iter().filter_map(rule).collect())
            .unwrap_or_default(),
        confirm_delete_id: field(&value, "confirmDeleteId"),
        busy: flag(&value, "busy"),
        delete_failed: flag(&value, "deleteFailed"),
        saved_stale: flag(&value, "savedStale"),
        retry_after: number(&value, "retryAfter"),
    })
}

pub struct RulesState {
    pub props: RulesProps,
    /// `(action, payload)` of the last press, for native tests.
    pub last: Option<(String, String)>,
    #[cfg(target_arch = "wasm32")]
    host: rune::web::IslandHost,
}

impl RulesState {
    #[cfg(target_arch = "wasm32")]
    pub(crate) fn from_host(host: rune::web::IslandHost, props: RulesProps) -> Self {
        Self {
            props,
            last: None,
            host,
        }
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn from_props(props: RulesProps) -> Self {
        Self { props, last: None }
    }

    fn emit(&mut self, action: &str, payload: &str) {
        self.last = Some((action.to_owned(), payload.to_owned()));
        #[cfg(target_arch = "wasm32")]
        {
            let mut detail = vec![("action".into(), Value::String(action.to_owned()))];
            if !payload.is_empty() {
                detail.push(("id".into(), Value::String(payload.to_owned())));
            }
            self.host
                .emit_value("openchat-rules-change", &Value::Object(detail))
                .ok();
        }
    }

    pub fn retry(&mut self) {
        self.emit("retry", "");
    }

    pub fn request_delete(&mut self, id: &str) {
        if self.props.busy {
            return;
        }
        self.emit("request-delete", id);
    }

    pub fn confirm_delete(&mut self, id: &str) {
        if self.props.busy {
            return;
        }
        self.emit("confirm-delete", id);
    }

    pub fn cancel_delete(&mut self, id: &str) {
        if self.props.busy {
            return;
        }
        self.emit("cancel-delete", id);
    }
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn apply_props(state: &mut RulesState, props: RulesProps, tx: &mut rune::Tx) {
    state.props = props;
    tx.invalidate_memos_by_prefix("");
    tx.request_urgent_frame();
}

fn mode_key(mode: &str) -> Key {
    i18n::key(match mode {
        "auto" => "settings.ruleModeAuto",
        "explicit-only" => "settings.ruleModeExplicitOnly",
        "handoff" => "settings.ruleModeHandoff",
        _ => "settings.ruleModeAsk",
    })
}

fn action(t: &Tokens, test_id: &str, label: Key, enabled: bool, danger: bool) -> El {
    let mut control = el()
        .key(test_id)
        .test_id(test_id)
        .role("button")
        .label(i18n::text(label))
        .px(8.0)
        .py(4.0)
        .radius(6.0)
        .border(1.0, if danger { t.danger() } else { t.border_subtle() })
        .fill(t.bg_app());
    if enabled {
        control = control.focusable(true).press_on_return();
    } else {
        control = control.disabled(true);
    }
    control.child(
        text(i18n::text(label))
            .font(type_::BODY)
            .color(if danger { t.danger() } else { t.text_primary() }),
    )
}

fn rule_row(t: &Tokens, rule: &Rule, confirming: bool, busy: bool) -> El {
    let id = rule.id.clone();
    let mut card = col()
        .key(format!("rule-row-{}", rule.id))
        .test_id("rule-row")
        .w_full()
        .gap(4.0)
        .padding(12.0)
        .radius(12.0)
        .fill(t.bg_surface())
        .border(1.0, t.border_subtle())
        .child(
            text(rule.summary.clone())
                .font(type_::LABEL)
                .color(t.text_primary()),
        )
        .child(
            text(i18n::text(mode_key(&rule.mode)))
                .font(type_::BODY)
                .color(t.text_muted()),
        );
    if !rule.note.is_empty() {
        card = card.child(
            text(rule.note.clone())
                .font(type_::BODY)
                .color(t.text_muted()),
        );
    }
    if confirming {
        let confirm_id = id.clone();
        let cancel_id = id.clone();
        card = card
            .child(
                text(i18n::text(i18n::key("settings.ruleDeleteConfirm")))
                    .font(type_::LABEL)
                    .color(t.text_primary()),
            )
            .child(
                text(i18n::text(i18n::key("settings.ruleDeleteBody")))
                    .font(type_::BODY)
                    .color(t.text_muted()),
            )
            .child(
                row()
                    .key("rule-confirm-actions")
                    .gap(8.0)
                    .child(
                        action(
                            t,
                            "rule-delete-confirm-button",
                            i18n::key("settings.ruleDelete"),
                            !busy,
                            true,
                        )
                        .on_press(move |s: &mut RulesState, _tx: &mut rune::Tx| {
                            s.confirm_delete(&confirm_id)
                        }),
                    )
                    .child(
                        action(t, "rule-delete-cancel", i18n::key("settings.ruleCancel"), !busy, false)
                            .on_press(move |s: &mut RulesState, _tx: &mut rune::Tx| {
                                s.cancel_delete(&cancel_id)
                            }),
                    ),
            );
    } else {
        let row_id = id.clone();
        card = card.child(
            row()
                .key("rule-actions")
                .gap(8.0)
                .child(
                    action(t, "rule-request-delete", i18n::key("settings.ruleDelete"), !busy, false)
                        .on_press(move |s: &mut RulesState, _tx: &mut rune::Tx| {
                            s.request_delete(&row_id)
                        }),
                ),
        );
    }
    card
}

pub fn view(state: &RulesState, cx: &mut Cx<RulesState>) -> El {
    let t = Tokens::resolve(cx.system_dark());
    let p = &state.props;
    let [top, right, bottom, left] = cx.safe_area();
    let mut root = col()
        .w_full()
        .h_full()
        .gap(8.0)
        .pt(16.0 + top)
        .pr(16.0 + right)
        .pb(16.0 + bottom)
        .pl(16.0 + left)
        .fill(t.bg_app())
        .key("rules-editor")
        .test_id("rules-editor")
        .child(
            text(i18n::text(i18n::key("settings.rules")))
                .key("rules-heading")
                .role("heading")
                .font(type_::TITLE)
                .color(t.text_primary()),
        )
        .child(
            text(i18n::text(i18n::key("settings.rulesHint")))
                .font(type_::BODY)
                .color(t.text_muted()),
        )
        .child(
            text("")
                .key("rules-status")
                .test_id("rules-status")
                .role("status"),
        );

    if p.unsupported {
        root = root.child(
            text(i18n::text(i18n::key("settings.rulesUnsupported")))
                .key("rules-unsupported")
                .test_id("rules-unsupported")
                .font(type_::BODY)
                .color(t.text_muted()),
        );
    } else if p.load_failed && !p.loaded {
        root = root
            .child(
                text(i18n::text(i18n::key("settings.rulesLoadFailed")))
                    .key("rules-load-failed")
                    .test_id("rules-load-failed")
                    .role("alert")
                    .font(type_::BODY)
                    .color(t.danger()),
            )
            .child(
                action(&t, "rules-retry", i18n::key("approvals.retry"), true, false)
                    .on_press(|s: &mut RulesState, _tx: &mut rune::Tx| s.retry()),
            );
    } else if !p.loaded {
        root = root.child(
            text(i18n::text(i18n::key("settings.loading")))
                .key("rules-loading")
                .font(type_::BODY)
                .color(t.text_muted()),
        );
    } else {
        if p.rules.is_empty() {
            root = root.child(
                text(i18n::text(i18n::key("settings.rulesEmpty")))
                    .key("rules-empty")
                    .font(type_::BODY)
                    .color(t.text_muted()),
            );
        } else {
            let mut list = col().key("rules-list").w_full().gap(8.0);
            for rule in &p.rules {
                list = list.child(rule_row(
                    &t,
                    rule,
                    rule.id == p.confirm_delete_id,
                    p.busy,
                ));
            }
            root = root.child(list);
        }
        if p.delete_failed {
            let message = if p.retry_after > 0 {
                i18n::format(
                    i18n::key("api.tooManySeconds"),
                    &[("seconds", Arg::Int(p.retry_after))],
                )
            } else {
                i18n::text(i18n::key("settings.rulesDeleteFailed")).to_owned()
            };
            root = root.child(
                text(message)
                    .key("rules-delete-failed")
                    .test_id("rules-delete-failed")
                    .role("alert")
                    .font(type_::BODY)
                    .color(t.danger()),
            );
        }
        if p.saved_stale {
            root = root.child(
                text(i18n::text(i18n::key("settings.rulesSavedStale")))
                    .key("rules-saved-stale")
                    .test_id("rules-saved-stale")
                    .role("status")
                    .font(type_::BODY)
                    .color(t.text_muted()),
            );
        }
    }
    root
}

#[cfg(not(target_arch = "wasm32"))]
fn demo_state() -> RulesState {
    RulesState::from_props(RulesProps {
        loaded: true,
        rules: vec![Rule {
            id: "r1".into(),
            summary: "github · create_issue".into(),
            mode: "ask".into(),
            note: "Ask before filing".into(),
        }],
        ..RulesProps::default()
    })
}

#[cfg(not(target_arch = "wasm32"))]
pub fn run_rules() {
    rune::run(rune::AppSpec::new(
        "OpenChat Rules",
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

    fn ready_state() -> RulesState {
        RulesState::from_props(RulesProps {
            loaded: true,
            rules: vec![Rule {
                id: "r1".into(),
                summary: "github · create_issue".into(),
                mode: "ask".into(),
                note: String::new(),
            }],
            ..RulesProps::default()
        })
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
            r#"{"loaded":true,"rules":[{"id":"a","summary":"s","mode":"auto","note":"n"}],"confirmDeleteId":"a","deleteFailed":true,"retryAfter":5}"#,
        )
        .unwrap();
        assert!(parsed.loaded);
        assert_eq!(parsed.rules.len(), 1);
        assert_eq!(parsed.rules[0].mode, "auto");
        assert_eq!(parsed.confirm_delete_id, "a");
        assert!(parsed.delete_failed);
        assert_eq!(parsed.retry_after, 5);
        assert_eq!(parse_props("{}").unwrap(), RulesProps::default());
        assert!(parse_props("[]").is_err());
    }

    #[test]
    fn view_renders_the_list_contract() {
        let mut rt: Runtime<RulesState> =
            rune::App::new(rune::AppSpec::new("OpenChat", SIZE, ready_state, view))
                .headless_runtime(SIZE, Env::new(true, 1.0));
        rt.frame(0.0);
        let tree = rt.accessibility_json();
        for key in ["rules-editor", "rules-status", "rule-row-r1", "rule-request-delete"] {
            assert!(by_key(&tree, key).is_some(), "{key} is in the tree");
        }
    }

    #[test]
    fn the_confirm_state_offers_both_actions() {
        let mut rt: Runtime<RulesState> = rune::App::new(rune::AppSpec::new(
            "OpenChat",
            SIZE,
            || {
                RulesState::from_props(RulesProps {
                    loaded: true,
                    rules: vec![Rule {
                        id: "r1".into(),
                        summary: "s".into(),
                        ..Rule::default()
                    }],
                    confirm_delete_id: "r1".into(),
                    ..RulesProps::default()
                })
            },
            view,
        ))
        .headless_runtime(SIZE, Env::new(true, 1.0));
        rt.frame(0.0);
        let tree = rt.accessibility_json();
        assert!(by_key(&tree, "rule-delete-confirm-button").is_some());
        assert!(by_key(&tree, "rule-delete-cancel").is_some());
    }

    #[test]
    fn delete_intents_report_the_row() {
        let mut rt: Runtime<RulesState> =
            rune::App::new(rune::AppSpec::new("OpenChat", SIZE, ready_state, view))
                .headless_runtime(SIZE, Env::new(true, 1.0));
        rt.frame(0.0);
        rt.click("rule-request-delete");
        rt.frame(DT);
        assert_eq!(
            rt.state.last,
            Some(("request-delete".into(), "r1".into()))
        );
    }

    #[test]
    fn failed_load_offers_retry() {
        let mut rt: Runtime<RulesState> = rune::App::new(rune::AppSpec::new(
            "OpenChat",
            SIZE,
            || {
                RulesState::from_props(RulesProps {
                    load_failed: true,
                    ..RulesProps::default()
                })
            },
            view,
        ))
        .headless_runtime(SIZE, Env::new(true, 1.0));
        rt.frame(0.0);
        rt.click("rules-retry");
        rt.frame(DT);
        assert_eq!(rt.state.last, Some(("retry".into(), String::new())));
    }

    #[test]
    fn confirm_and_cancel_report_the_row() {
        let mut rt: Runtime<RulesState> = rune::App::new(rune::AppSpec::new(
            "OpenChat",
            SIZE,
            || {
                RulesState::from_props(RulesProps {
                    loaded: true,
                    rules: vec![Rule {
                        id: "r1".into(),
                        summary: "s".into(),
                        ..Rule::default()
                    }],
                    confirm_delete_id: "r1".into(),
                    ..RulesProps::default()
                })
            },
            view,
        ))
        .headless_runtime(SIZE, Env::new(true, 1.0));
        rt.frame(0.0);
        rt.click("rule-delete-confirm-button");
        rt.frame(DT);
        assert_eq!(
            rt.state.last,
            Some(("confirm-delete".into(), "r1".into()))
        );
        rt.click("rule-delete-cancel");
        rt.frame(DT);
        assert_eq!(
            rt.state.last,
            Some(("cancel-delete".into(), "r1".into()))
        );
    }

    #[test]
    fn unsupported_empty_and_failed_notes_are_rendered() {
        let mut rt: Runtime<RulesState> = rune::App::new(rune::AppSpec::new(
            "OpenChat",
            SIZE,
            || {
                RulesState::from_props(RulesProps {
                    unsupported: true,
                    ..RulesProps::default()
                })
            },
            view,
        ))
        .headless_runtime(SIZE, Env::new(true, 1.0));
        rt.frame(0.0);
        assert!(by_key(&rt.accessibility_json(), "rules-unsupported").is_some());

        let mut rt: Runtime<RulesState> = rune::App::new(rune::AppSpec::new(
            "OpenChat",
            SIZE,
            || {
                RulesState::from_props(RulesProps {
                    loaded: true,
                    ..RulesProps::default()
                })
            },
            view,
        ))
        .headless_runtime(SIZE, Env::new(true, 1.0));
        rt.frame(0.0);
        assert!(by_key(&rt.accessibility_json(), "rules-empty").is_some());

        let mut rt: Runtime<RulesState> = rune::App::new(rune::AppSpec::new(
            "OpenChat",
            SIZE,
            || {
                RulesState::from_props(RulesProps {
                    loaded: true,
                    delete_failed: true,
                    retry_after: 5,
                    saved_stale: true,
                    ..RulesProps::default()
                })
            },
            view,
        ))
        .headless_runtime(SIZE, Env::new(true, 1.0));
        rt.frame(0.0);
        let tree = rt.accessibility_json();
        assert!(by_key(&tree, "rules-delete-failed").is_some());
        assert!(by_key(&tree, "rules-saved-stale").is_some());
    }

    #[test]
    fn a_busy_row_ignores_presses() {
        let mut rt: Runtime<RulesState> = rune::App::new(rune::AppSpec::new(
            "OpenChat",
            SIZE,
            || {
                RulesState::from_props(RulesProps {
                    loaded: true,
                    rules: vec![Rule {
                        id: "r1".into(),
                        summary: "s".into(),
                        ..Rule::default()
                    }],
                    busy: true,
                    ..RulesProps::default()
                })
            },
            view,
        ))
        .headless_runtime(SIZE, Env::new(true, 1.0));
        rt.frame(0.0);
        rt.click("rule-request-delete");
        rt.frame(DT);
        assert_eq!(rt.state.last, None);
    }
}
