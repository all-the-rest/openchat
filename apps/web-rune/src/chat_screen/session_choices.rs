//! Existing-session selection only. The host supplies the session catalogue and
//! authoritative revision. Neither this panel nor its state changes permissions.
use super::*;
use crate::{
    components::button::{ButtonVariant, button},
    i18n,
    theme::Tokens,
};
use rune::{
    El, TextEdit, col,
    rune_json::{self, Value},
    text,
};
use rune_kit::{ControlSize, Kit, TextArea};
use std::collections::HashSet;

#[derive(Debug, Clone, PartialEq, Eq)]
struct Choice {
    id: String,
    name: String,
    active: bool,
}
#[derive(Debug, Clone, PartialEq, Eq)]
struct Selection {
    revision: Option<u64>,
    choices: Vec<Choice>,
}
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Issue {
    Unavailable,
    Failed,
    Conflict,
}

pub(super) struct Panel {
    open: bool,
    busy: bool,
    ticket: u64,
    search: TextEdit,
    selection: Option<Selection>,
    issue: Option<Issue>,
}
impl Default for Panel {
    fn default() -> Self {
        Self {
            open: false,
            busy: false,
            ticket: 0,
            search: TextEdit::new(""),
            selection: None,
            issue: None,
        }
    }
}
impl Panel {
    /// A same-session reentry follows a discarded off-route completion. Retire
    /// the request ticket as well as the visible state before another read.
    pub(super) fn retire(&mut self) {
        let ticket = self.ticket + 1;
        *self = Self {
            ticket,
            ..Self::default()
        };
    }
}
fn valid_id(id: &str) -> bool {
    let tail = ["skill:", "mcp:operator:", "mcp:user:"]
        .iter()
        .find_map(|p| id.strip_prefix(p));
    tail.is_some_and(|s| {
        !s.is_empty()
            && s.len() <= 64
            && s.as_bytes()[0].is_ascii_alphanumeric()
            && s.bytes()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'_' | b'.' | b'-'))
    })
}
fn parse(status: u16, body: &str) -> Result<Selection, Issue> {
    if matches!(status, 401 | 403 | 404 | 501) {
        return Err(Issue::Unavailable);
    }
    if !(200..300).contains(&status) {
        return Err(Issue::Failed);
    }
    let v = rune_json::parse_owned(body).map_err(|_| Issue::Failed)?;
    if v.get("version").and_then(Value::as_u64) != Some(1)
        || v.get("activationIsIntent").and_then(Value::as_bool) != Some(true)
    {
        return Err(Issue::Failed);
    }
    match v.get("supported").and_then(Value::as_bool) {
        Some(true) => {}
        Some(false) => return Err(Issue::Unavailable),
        None => return Err(Issue::Failed),
    }
    let revision = match v.get("revision") {
        Some(Value::Null) => None,
        Some(r) => Some(
            r.as_u64()
                .filter(|n| *n > 0 && *n <= 9_007_199_254_740_991)
                .ok_or(Issue::Failed)?,
        ),
        None => return Err(Issue::Failed),
    };
    match (v.get("mode").and_then(Value::as_str), revision) {
        (Some("native"), Some(_)) | (Some("legacy"), None) => {}
        _ => return Err(Issue::Failed),
    }
    let rows = v
        .get("catalog")
        .and_then(Value::as_array)
        .ok_or(Issue::Failed)?;
    if rows.len() > 1024 {
        return Err(Issue::Failed);
    }
    let mut ids = HashSet::new();
    let mut choices = Vec::new();
    for r in rows {
        let meta = r.get("metadata").ok_or(Issue::Failed)?;
        let id = meta
            .get("id")
            .and_then(Value::as_str)
            .filter(|x| valid_id(x))
            .ok_or(Issue::Failed)?;
        let name = meta
            .get("name")
            .and_then(Value::as_str)
            .filter(|s| s.encode_utf16().count() <= 128)
            .ok_or(Issue::Failed)?;
        if !ids.insert(id) {
            return Err(Issue::Failed);
        }
        choices.push(Choice {
            id: id.into(),
            name: if name.trim().is_empty() {
                id.into()
            } else {
                name.into()
            },
            active: r
                .get("active")
                .and_then(Value::as_bool)
                .ok_or(Issue::Failed)?,
        });
    }
    Ok(Selection { revision, choices })
}
fn edit(selection: &Selection, id: &str) -> Option<String> {
    let choice = selection.choices.iter().find(|c| c.id == id)?;
    let quoted = rune_json::to_string(&Value::String(id.into())).ok()?;
    let revision = selection
        .revision
        .map_or_else(|| "null".into(), |v| v.to_string());
    let (active, suppressed) = if choice.active {
        (String::new(), quoted)
    } else {
        (quoted, String::new())
    };
    Some(format!(
        r#"{{"version":1,"expectedRevision":{revision},"activate":[{active}],"suppress":[{suppressed}]}}"#
    ))
}
fn t(k: &str) -> &'static str {
    i18n::text(i18n::key(k))
}
#[cfg(not(target_arch = "wasm32"))]
fn fetch(_: &mut AppState, _: Option<String>) {}
#[cfg(target_arch = "wasm32")]
fn fetch(state: &mut AppState, id: Option<String>) {
    let Some(session) = route_session(state) else {
        return;
    };
    let Some(handle) = state.handle.clone() else {
        return;
    };
    let generation = state.chat.generation;
    let panel = &mut state.chat.session_choices;
    if panel.busy || !panel.open {
        return;
    }
    let mutation = match id {
        Some(id) => match panel.selection.as_ref().and_then(|v| edit(v, &id)) {
            Some(body) => Some(body),
            None => return,
        },
        None => None,
    };
    panel.busy = true;
    panel.issue = None;
    panel.ticket += 1;
    let ticket = panel.ticket;
    let url = format!("/api/sessions/{}/capabilities", encode(&session));
    wasm_bindgen_futures::spawn_local(async move {
        let mut issue = None;
        if let Some(body) = mutation {
            match crate::bridge::fetch(&crate::bridge::FetchRequest {
                method: "PATCH".into(),
                url: url.clone(),
                body: Some(body),
            })
            .await
            {
                Ok(r) if (200..300).contains(&r.status) => {}
                Ok(r) if r.status == 409 => issue = Some(Issue::Conflict),
                _ => issue = Some(Issue::Failed),
            }
        }
        let result = crate::bridge::fetch(&crate::bridge::FetchRequest {
            method: "GET".into(),
            url,
            body: None,
        })
        .await
        .map_err(|_| Issue::Failed)
        .and_then(|r| parse(r.status, &r.body));
        handle.update_if(move |s, tx| {
            if s.chat.generation != generation
                || !route_matches_session(s, &session)
                || s.chat.session_choices.ticket != ticket
            {
                return false;
            }
            let panel = &mut s.chat.session_choices;
            panel.busy = false;
            panel.selection = None;
            match result {
                Ok(v) => {
                    panel.selection = Some(v);
                    panel.issue = issue;
                }
                Err(e) => panel.issue = Some(e),
            }
            tx.invalidate_memos_by_prefix("");
            true
        });
    });
}

pub(super) fn render(chat: &ChatState, tokens: &Tokens, kit: &Kit) -> El {
    let p = &chat.session_choices;
    let g = chat.generation;
    let trigger = button(
        tokens,
        kit,
        ButtonVariant::Ghost,
        ControlSize::Small,
        t("chat.sessionChoices.title"),
        "session-choices-trigger",
        false,
        false,
        move |s: &mut AppState, tx: &mut Tx| {
            if s.chat.generation != g {
                return;
            }
            let p = &mut s.chat.session_choices;
            p.open = !p.open;
            if p.open {
                tx.focus_when_shown("session-choices-search", false);
                fetch(s, None);
            }
            // Render the open/busy state before the asynchronous response.
            tx.invalidate_memos_by_prefix("");
        },
    )
    .expanded(p.open)
    .test_id("session-choices-trigger");
    let mut root = col().w_full().child(trigger);
    if !p.open {
        return root;
    }
    let search = TextArea::new(&p.search)
        .label(t("chat.sessionChoices.search"))
        .rows(1)
        .on_edit(|s: &mut AppState| &mut s.chat.session_choices.search)
        .on_change(|_: &mut AppState, tx: &mut Tx| {
            tx.invalidate_memos_by_prefix("");
        })
        .build(kit)
        .key("session-choices-search")
        .test_id("session-choices-search")
        .w_full();
    let mut panel = col()
        .key("session-choices-panel")
        .test_id("session-choices-panel")
        .role("group")
        .label(t("chat.sessionChoices.title"))
        .w_full()
        .gap(4.)
        .max_h(190.)
        .scroll(rune::ScrollSpec::default())
        .on_key_preview(move |s: &mut AppState, e: &rune::KeyEvent, tx: &mut Tx| {
            if e.key != rune::Key::Escape || s.chat.generation != g {
                return false;
            }
            s.chat.session_choices.open = false;
            tx.focus("session-choices-trigger", false);
            tx.invalidate_memos_by_prefix("");
            true
        })
        .child(text(t("chat.sessionChoices.info")).wrap_anywhere())
        .child(search)
        .child(button(
            tokens,
            kit,
            ButtonVariant::Outline,
            ControlSize::Small,
            t("chat.sessionChoices.refresh"),
            "session-choices-refresh",
            p.busy,
            false,
            move |s: &mut AppState, tx: &mut Tx| {
                if s.chat.generation == g {
                    if tx.focused() == Some("session-choices-refresh") {
                        tx.focus("session-choices-search", false);
                    }
                    fetch(s, None);
                    tx.invalidate_memos_by_prefix("");
                }
            },
        ));
    if p.busy {
        panel = panel.child(text(t("app.loading")).role("status"));
    }
    if let Some(issue) = p.issue {
        let key = match issue {
            Issue::Unavailable => "chat.sessionChoices.unavailable",
            Issue::Failed => "chat.sessionChoices.failed",
            Issue::Conflict => "chat.sessionChoices.conflict",
        };
        panel = panel.child(text(t(key)).role("status").wrap_anywhere());
    }
    if let Some(v) = &p.selection {
        let q = p.search.text.trim().to_lowercase();
        let mut count = 0;
        for c in v
            .choices
            .iter()
            .filter(|c| c.name.to_lowercase().contains(&q) || c.id.to_lowercase().contains(&q))
        {
            count += 1;
            let id = c.id.clone();
            let kind = if id.starts_with("skill:") {
                t("chat.sessionChoices.skill")
            } else {
                t("chat.sessionChoices.mcp")
            };
            let status = t(if c.active {
                "chat.sessionChoices.active"
            } else {
                "chat.sessionChoices.inactive"
            });
            let label = format!("{}: {} · {}", kind, c.name, status);
            let action = format!(
                "{}: {}",
                t(if c.active {
                    "chat.sessionChoices.suppress"
                } else {
                    "chat.sessionChoices.activate"
                }),
                c.name
            );
            let action_key = format!("session-choice-{}", c.id);
            let focus_key = action_key.clone();
            panel = panel.child(
                col()
                    .w_full()
                    .gap(2.)
                    .child(text(label).wrap_anywhere())
                    .child(button(
                        tokens,
                        kit,
                        ButtonVariant::Outline,
                        ControlSize::Small,
                        action,
                        action_key,
                        p.busy,
                        false,
                        move |s: &mut AppState, tx: &mut Tx| {
                            if s.chat.generation == g {
                                if tx.focused() == Some(focus_key.as_str()) {
                                    tx.focus("session-choices-search", false);
                                }
                                fetch(s, Some(id.clone()));
                                tx.invalidate_memos_by_prefix("");
                            }
                        },
                    )),
            );
        }
        if count == 0 {
            panel = panel.child(text(t("chat.sessionChoices.empty")).wrap_anywhere());
        }
    }
    root = root.child(panel);
    root
}

#[cfg(test)]
mod tests {
    use super::*;
    const VALID: &str = r#"{"version":1,"supported":true,"activationIsIntent":true,"mode":"native","revision":7,"catalog":[{"metadata":{"id":"skill:release","name":"Release"},"active":false},{"metadata":{"id":"mcp:user:docs","name":"Documents"},"active":true}]}"#;
    #[test]
    fn only_offered_choice_and_revision_are_sent() {
        let v = parse(200, VALID).unwrap();
        let body = edit(&v, "skill:release").unwrap();
        let j = rune_json::parse_owned(&body).unwrap();
        assert_eq!(j.get("expectedRevision").and_then(Value::as_u64), Some(7));
        assert_eq!(j.get("activate").unwrap().as_array().unwrap().len(), 1);
        assert!(edit(&v, "skill:missing").is_none());
        let j = rune_json::parse_owned(&edit(&v, "mcp:user:docs").unwrap()).unwrap();
        assert_eq!(j.get("suppress").unwrap().as_array().unwrap().len(), 1);
    }
    #[test]
    fn leaving_then_reentering_same_chat_retires_pending_get() {
        let mut chat = ChatState::default();
        assert!(chat.enter("sample", None));
        chat.session_choices.open = true;
        chat.session_choices.busy = true;
        chat.session_choices.ticket = 5;
        chat.away.set(true);
        assert!(!chat.enter("sample", None));
        let panel = &chat.session_choices;
        assert!(!panel.open && !panel.busy && panel.selection.is_none());
        assert_eq!(panel.ticket, 6);
    }
    #[test]
    fn ordinary_catalog_sizes_unicode_and_missing_display_name_follow_host_contract() {
        let values = (0..513)
            .map(|i| {
                let name = if i == 0 {
                    "界".repeat(128)
                } else if i == 1 {
                    String::new()
                } else {
                    format!("Item {i}")
                };
                format!(
                    r#"{{"metadata":{{"id":"skill:item-{i}","name":"{name}"}},"active":false}}"#
                )
            })
            .collect::<Vec<_>>()
            .join(",");
        let body = format!(
            r#"{{"version":1,"supported":true,"activationIsIntent":true,"mode":"native","revision":1,"catalog":[{values}]}}"#
        );
        let v = parse(200, &body).unwrap();
        assert_eq!(v.choices.len(), 513);
        assert_eq!(v.choices[0].name, "界".repeat(128));
        assert_eq!(v.choices[1].name, "skill:item-1");
    }
    #[test]
    fn unsupported_and_malformed_are_not_selectable() {
        assert_eq!(parse(501, ""), Err(Issue::Unavailable));
        assert_eq!(
            parse(
                200,
                &VALID.replace("\"supported\":true", "\"supported\":false")
            ),
            Err(Issue::Unavailable)
        );
        assert_eq!(
            parse(200, &VALID.replace("skill:release", "mcp:user:docs")),
            Err(Issue::Failed)
        );
    }
}
