//! The Data settings sub-view as a Rune island (#165). The export state and
//! actions (API, document builders, `saveBlob`, focus lifecycle) stay in React
//! (`useDataSettings`); the island renders the state and reports intents as
//! `openchat-data-change`. The destructive delete-all section is mirrored too:
//! the token field is island-local, while the BFF call, the token re-check and
//! the translated status stay in React (`useDataDeletion`). `/settings/data`
//! stays React-owned until the parity suite covers the whole sub-view.

use rune::rune_json::{self, Value};
use rune::tok::type_;
use rune::{Cx, El, TextEdit, TextStyle, col, el, row, text, text_input};
use rune_i18n::Key;

use crate::i18n::{self, Arg};
use crate::theme::Tokens;

/// One chat row, flattened by the host.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Session {
    pub id: String,
    /// Already resolved by the host (`title` or the untitled label).
    pub title: String,
}

/// Typed props from the React host.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct DataProps {
    /// `loading`, `ready` or `error`.
    pub status: String,
    pub sessions: Vec<Session>,
    /// The session being exported, empty when none.
    pub busy_id: String,
    pub export_all_busy: bool,
    pub failed: bool,
    pub done: bool,
    /// Announcement for the status region, already translated by the host.
    pub announcement: String,
    /// The exact confirmation token, a contract constant.
    pub delete_token: String,
    pub delete_pending: bool,
    /// `idle`, `pending`, `success`, `partial` or `error`.
    pub delete_phase: String,
    /// The deletion status message, already translated by the host.
    pub delete_message: String,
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

fn session(item: &Value) -> Option<Session> {
    let id = item.get("id").and_then(Value::as_str)?.to_owned();
    let title = field(item, "title");
    Some(Session {
        title: if title.is_empty() { id.clone() } else { title },
        id,
    })
}

/// Decodes the props; unknown fields are ignored, missing ones default.
pub fn parse_props(json: &str) -> Result<DataProps, String> {
    let value = rune_json::parse_owned(json).map_err(|err| format!("invalid props JSON: {err}"))?;
    if value.as_object().is_none() {
        return Err("data props must be a JSON object".into());
    }
    Ok(DataProps {
        status: match field(&value, "status").as_str() {
            "" => "loading".to_owned(),
            status => status.to_owned(),
        },
        sessions: value
            .get("sessions")
            .and_then(Value::as_array)
            .map(|items| items.iter().filter_map(session).collect())
            .unwrap_or_default(),
        busy_id: field(&value, "busyID"),
        export_all_busy: flag(&value, "exportAllBusy"),
        failed: flag(&value, "failed"),
        done: flag(&value, "done"),
        announcement: field(&value, "announcement"),
        delete_token: field(&value, "deleteToken"),
        delete_pending: flag(&value, "deletePending"),
        delete_phase: field(&value, "deletePhase"),
        delete_message: field(&value, "deleteMessage"),
    })
}

impl DataProps {
    fn busy(&self) -> bool {
        !self.busy_id.is_empty() || self.export_all_busy
    }
}

/// Island state: the props plus the intent the user triggered.
pub struct DataState {
    pub props: DataProps,
    /// The typed confirmation token; the runtime owns it while the field has
    /// focus, so no per-keystroke round-trip to React is needed.
    pub edit: TextEdit,
    /// `(action, session id)` of the last press, for native tests.
    pub last: Option<(String, String)>,
    #[cfg(target_arch = "wasm32")]
    host: rune::web::IslandHost,
}

impl DataState {
    #[cfg(target_arch = "wasm32")]
    pub(crate) fn from_host(host: rune::web::IslandHost, props: DataProps) -> Self {
        Self { props, edit: TextEdit::new(""), last: None, host }
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn from_props(props: DataProps) -> Self {
        Self { props, edit: TextEdit::new(""), last: None }
    }

    fn emit_with(&mut self, action: &str, extra: Option<(&str, &str)>) {
        self.last = Some((
            action.to_owned(),
            extra.map(|(_, value)| value.to_owned()).unwrap_or_default(),
        ));
        #[cfg(target_arch = "wasm32")]
        {
            let mut detail = vec![("action".into(), Value::String(action.to_owned()))];
            if let Some((key, value)) = extra.filter(|(_, value)| !value.is_empty()) {
                detail.push((key.into(), Value::String(value.to_owned())));
            }
            self.host
                .emit_value("openchat-data-change", &Value::Object(detail))
                .ok();
        }
    }

    fn emit(&mut self, action: &str, session: &str) {
        self.emit_with(action, Some(("session", session)));
    }

    pub fn retry(&mut self) {
        self.emit("retry", "");
    }

    pub fn export_all(&mut self) {
        if self.props.busy() || self.props.sessions.is_empty() {
            return;
        }
        self.emit("export-all", "");
    }

    pub fn export_session(&mut self, session: &str) {
        if self.props.busy() {
            return;
        }
        self.emit("export-session", session);
    }

    /// The token matches and nothing is running.
    pub fn can_delete(&self) -> bool {
        !self.props.delete_pending && !self.props.delete_token.is_empty()
            && self.edit.text == self.props.delete_token
    }

    pub fn delete(&mut self) {
        if !self.can_delete() {
            return;
        }
        let token = self.edit.text.clone();
        self.emit_with("delete", Some(("token", &token)));
    }

    pub fn open_memory_export(&mut self) {
        self.emit_with("open-memory-export", None);
    }

    pub fn open_library(&mut self) {
        self.emit_with("open-library", None);
    }

    pub fn reload(&mut self) {
        self.emit_with("reload", None);
    }
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn apply_props(state: &mut DataState, props: DataProps, tx: &mut rune::Tx) {
    state.props = props;
    tx.invalidate_memos_by_prefix("");
    tx.request_urgent_frame();
}

fn button(t: &Tokens, test_id: &str, label: Key, enabled: bool, primary: bool) -> El {
    let mut control = el()
        .key(test_id)
        .test_id(test_id)
        .role("button")
        .label(i18n::text(label))
        .px(12.0)
        .py(6.0)
        .radius(8.0)
        .fill(if primary { t.accent() } else { t.bg_surface() })
        .border(1.0, t.border_subtle());
    if enabled {
        control = control.focusable(true).press_on_return();
    } else {
        control = control.disabled(true);
    }
    control.child(
        text(i18n::text(label))
            .font(type_::LABEL)
            .color(if enabled { t.text_primary() } else { t.text_muted() }),
    )
}

fn session_row(session: &Session, t: &Tokens, busy: bool, exporting: bool) -> El {
    let label = format!("{}: {}", i18n::text(i18n::key("chat.download")), session.title);
    let mut action = el()
        .key(format!("data-export-session-{}", session.id))
        .test_id("data-export-session")
        .role("button")
        .label(label.clone())
        .px(12.0)
        .py(6.0)
        .radius(8.0)
        .fill(t.bg_surface())
        .border(1.0, t.border_subtle());
    if !busy {
        action = action.focusable(true).press_on_return();
    }
    let id = session.id.clone();
    action = action.on_press(move |s: &mut DataState, _tx: &mut rune::Tx| s.export_session(&id));

    row()
        .key(format!("data-session-row-{}", session.id))
        .test_id("data-session-row")
        .w_full()
        .gap(12.0)
        .center_y()
        .px(12.0)
        .py(8.0)
        .radius(12.0)
        .fill(t.bg_surface())
        .border(1.0, t.border_subtle())
        .child(
            text(session.title.clone())
                .font(type_::BODY)
                .color(t.text_primary()),
        )
        .child(if exporting {
            text(i18n::text(i18n::key("chat.download")))
                .font(type_::LABEL)
                .color(t.accent())
        } else {
            action.child(
                text(i18n::text(i18n::key("chat.download")))
                    .font(type_::LABEL)
                    .color(if busy { t.text_muted() } else { t.text_primary() }),
            )
        })
}

pub fn view(state: &DataState, cx: &mut Cx<DataState>) -> El {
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
        .test_id("settings-data")
        .child(
            col()
                .key("data-header")
                .gap(4.0)
                .child(
                    text(i18n::text(i18n::key("settings.navData")))
                        .key("data-title")
                        .role("heading")
                        .font(type_::TITLE)
                        .color(t.text_primary()),
                )
                .child(
                    text(i18n::text(i18n::key("settings.dataDescription")))
                        .font(type_::BODY)
                        .color(t.text_muted()),
                ),
        )
        .child(
            el()
                .key("data-status")
                .test_id("data-status")
                .role(if p.failed { "alert" } else { "status" })
                .w_full()
                .child(
                    text(p.announcement.clone())
                        .font(type_::BODY)
                        .color(if p.failed {
                            t.danger()
                        } else if p.done {
                            t.success()
                        } else {
                            t.text_muted()
                        }),
                ),
        );

    match p.status.as_str() {
        "loading" => {
            root = root.child(
                text(i18n::text(i18n::key("settings.loading")))
                    .key("data-loading")
                    .font(type_::BODY)
                    .color(t.text_muted()),
            );
        }
        "error" => {
            root = root
                .child(
                    text(i18n::text(i18n::key("settings.dataLoadFailed")))
                        .key("data-load-failed")
                        .font(type_::BODY)
                        .color(t.danger()),
                )
                .child(
                    button(&t, "data-retry", i18n::key("approvals.retry"), true, false)
                        .on_press(|s: &mut DataState, _tx: &mut rune::Tx| s.retry()),
                );
        }
        _ if p.sessions.is_empty() => {
            root = root.child(
                text(i18n::text(i18n::key("settings.dataEmpty")))
                    .key("data-empty")
                    .font(type_::BODY)
                    .color(t.text_muted()),
            );
        }
        _ => {
            let busy = p.busy();
            root = root
                .child(
                    button(&t, "data-export-all", i18n::key("settings.dataExportAll"), !busy, true)
                        .on_press(|s: &mut DataState, _tx: &mut rune::Tx| s.export_all()),
                )
                .child(
                    col()
                        .key("data-session-list")
                        .w_full()
                        .gap(8.0)
                        .children(p.sessions.iter().map(|session| {
                            session_row(
                                session,
                                &t,
                                busy,
                                p.busy_id == session.id,
                            )
                        })),
                );
        }
    }

    root.child(
        text(i18n::text(i18n::key("settings.dataNote")))
            .key("data-note")
            .test_id("data-note")
            .font(type_::BODY)
            .color(t.text_muted()),
    )
    .child(deletion_section(state, &t))
}

fn link(t: &Tokens, test_id: &str, label: Key) -> El {
    el()
        .key(test_id)
        .test_id(test_id)
        .role("link")
        .label(i18n::text(label))
        .focusable(true)
        .press_on_return()
        .py(2.0)
        .child(
            text(i18n::text(label))
                .font(type_::BODY)
                .color(t.accent()),
        )
}

fn deletion_section(state: &DataState, t: &Tokens) -> El {
    let p = &state.props;
    let warning = p.delete_phase == "error" || p.delete_phase == "partial";
    let mut section = col()
        .key("data-delete-section")
        .test_id("data-delete-section")
        .w_full()
        .gap(8.0)
        .padding(16.0)
        .radius(12.0)
        .fill(t.bg_surface())
        .border(1.0, t.danger())
        .child(
            text(i18n::text(i18n::key("settings.dataDeleteTitle")))
                .key("data-delete-title")
                .role("heading")
                .font(type_::TITLE)
                .color(t.text_primary()),
        )
        .child(
            text(i18n::text(i18n::key("settings.dataDeleteWarning")))
                .font(type_::BODY)
                .color(t.danger()),
        )
        .child(
            text(i18n::text(i18n::key("settings.dataDeleteReminder")))
                .font(type_::BODY)
                .color(t.text_muted()),
        )
        .child(
            row()
                .key("data-delete-links")
                .gap(12.0)
                .flex_wrap()
                .child(
                    link(t, "data-delete-memory-link", i18n::key("settings.dataDeleteMemoryLink"))
                        .on_press(|s: &mut DataState, _tx: &mut rune::Tx| s.open_memory_export()),
                ),
        )
        .child(
            row()
                .key("data-delete-artifacts-row")
                .child(
                    link(t, "data-delete-artifacts-link", i18n::key("settings.dataDeleteArtifactsLink"))
                        .on_press(|s: &mut DataState, _tx: &mut rune::Tx| s.open_library()),
                ),
        )
        .child(
            text(i18n::format(
                i18n::key("settings.dataDeleteLabel"),
                &[("token", Arg::Text(&p.delete_token))],
            ))
            .key("data-delete-label")
            .font(type_::BODY)
            .color(t.text_primary()),
        );

    let mut field = text_input(&state.edit, TextStyle::new(14.0, 400.0))
        .key("data-delete-confirm")
        .test_id("data-delete-confirm")
        .label(i18n::format(
            i18n::key("settings.dataDeleteLabel"),
            &[("token", Arg::Text(&p.delete_token))],
        ))
        .single_line()
        .on_edit(|s: &mut DataState| &mut s.edit)
        .w_full()
        .min_h(44.0)
        .px(8.0)
        .py(6.0)
        .radius(8.0)
        .fill(t.bg_app())
        .border(1.0, t.border_subtle());
    if p.delete_pending {
        field = field.disabled(true);
    }
    section = section.child(field).child(
        button(
            t,
            "data-delete-button",
            i18n::key("settings.dataDeleteButton"),
            state.can_delete(),
            false,
        )
        .on_press(|s: &mut DataState, _tx: &mut rune::Tx| s.delete()),
    );

    section = section.child(
        text(p.delete_message.clone())
            .key("data-delete-status")
            .test_id("data-delete-status")
            .role(if warning { "alert" } else { "status" })
            .font(type_::BODY)
            .color(if warning {
                t.danger()
            } else if p.delete_phase == "success" {
                t.success()
            } else {
                t.text_muted()
            }),
    );
    if p.delete_phase == "success" {
        section = section.child(
            button(t, "data-delete-reload", i18n::key("settings.dataDeleteReload"), true, false)
                .on_press(|s: &mut DataState, _tx: &mut rune::Tx| s.reload()),
        );
    }
    section
}

/// Native runner for local iteration on the Data view.
#[cfg(not(target_arch = "wasm32"))]
fn demo_state() -> DataState {
    DataState::from_props(DataProps {
        status: "ready".into(),
        sessions: vec![
            Session { id: "s1".into(), title: "First chat".into() },
            Session { id: "s2".into(), title: "Second chat".into() },
        ],
        ..DataProps::default()
    })
}

#[cfg(not(target_arch = "wasm32"))]
pub fn run_data() {
    rune::run(rune::AppSpec::new(
        "OpenChat Data",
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

    fn ready_state() -> DataState {
        DataState::from_props(DataProps {
            status: "ready".into(),
            sessions: vec![
                Session { id: "s1".into(), title: "First chat".into() },
                Session { id: "s2".into(), title: "Second chat".into() },
            ],
            ..DataProps::default()
        })
    }

    fn app() -> rune::App<DataState> {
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
            r#"{"status":"ready","sessions":[{"id":"a","title":"Chat A"}],"busyID":"a","exportAllBusy":true}"#,
        )
        .unwrap();
        assert_eq!(parsed.status, "ready");
        assert_eq!(parsed.sessions.len(), 1);
        assert_eq!(parsed.sessions[0].title, "Chat A");
        assert_eq!(parsed.busy_id, "a");
        assert!(parsed.export_all_busy);
        assert!(!parsed.failed);
        let deletion = parse_props(
            r#"{"deleteToken":"DELETE","deletePending":true,"deletePhase":"pending","deleteMessage":"Deleting"}"#,
        )
        .unwrap();
        assert_eq!(deletion.delete_token, "DELETE");
        assert!(deletion.delete_pending);
        assert_eq!(deletion.delete_phase, "pending");
        assert_eq!(deletion.delete_message, "Deleting");
        assert_eq!(parse_props("{}").unwrap().status, "loading");
        // A missing title falls back to the id, like the React view.
        assert_eq!(parse_props(r#"{"sessions":[{"id":"x"}]}"#).unwrap().sessions[0].title, "x");
        assert!(parse_props("[]").is_err());
    }

    #[test]
    fn view_renders_the_export_contract() {
        let mut rt: Runtime<DataState> = app().headless_runtime(SIZE, Env::new(true, 1.0));
        rt.frame(0.0);
        let tree = rt.accessibility_json();
        for key in ["data-export-all", "data-session-row-s1", "data-session-row-s2", "data-note"] {
            assert!(by_key(&tree, key).is_some(), "{key} is in the tree");
        }
    }

    #[test]
    fn error_state_offers_retry() {
        let mut rt: Runtime<DataState> = rune::App::new(rune::AppSpec::new(
            "OpenChat",
            SIZE,
            || {
                DataState::from_props(DataProps {
                    status: "error".into(),
                    ..DataProps::default()
                })
            },
            view,
        ))
        .headless_runtime(SIZE, Env::new(true, 1.0));
        rt.frame(0.0);
        let tree = rt.accessibility_json();
        assert!(by_key(&tree, "data-load-failed").is_some());
        assert!(by_key(&tree, "data-retry").is_some());
        assert!(by_key(&tree, "data-export-all").is_none());
    }

    #[test]
    fn delete_needs_the_exact_token() {
        let state = || DataState {
            props: DataProps {
                delete_token: "DELETE".into(),
                ..DataProps::default()
            },
            edit: TextEdit::new("nope"),
            last: None,
        };
        assert!(!state().can_delete());
        let mut rt: Runtime<DataState> =
            rune::App::new(rune::AppSpec::new("OpenChat", SIZE, state, view))
                .headless_runtime(SIZE, Env::new(true, 1.0));
        rt.frame(0.0);
        rt.click("data-delete-button");
        rt.frame(DT);
        assert_eq!(rt.state.last, None, "a wrong token never deletes");
    }

    #[test]
    fn matching_token_reports_the_delete_intent() {
        let mut rt: Runtime<DataState> = rune::App::new(rune::AppSpec::new(
            "OpenChat",
            SIZE,
            || DataState {
                props: DataProps {
                    delete_token: "DELETE".into(),
                    ..DataProps::default()
                },
                edit: TextEdit::new("DELETE"),
                last: None,
            },
            view,
        ))
        .headless_runtime(SIZE, Env::new(true, 1.0));
        rt.frame(0.0);
        rt.click("data-delete-button");
        rt.frame(DT);
        assert_eq!(rt.state.last, Some(("delete".into(), "DELETE".into())));
    }

    #[test]
    fn presses_report_the_intent() {
        let mut rt: Runtime<DataState> = app().headless_runtime(SIZE, Env::new(true, 1.0));
        rt.frame(0.0);
        rt.click("data-export-all");
        rt.frame(DT);
        assert_eq!(rt.state.last, Some(("export-all".into(), String::new())));
        rt.click("data-export-session-s1");
        rt.frame(DT);
        assert_eq!(rt.state.last, Some(("export-session".into(), "s1".into())));
    }
}
