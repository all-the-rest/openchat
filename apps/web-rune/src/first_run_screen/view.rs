use super::*;
use crate::{
    components::button::{ButtonVariant, button},
    islands::first_run_header::{BODY_FONT, TITLE_FONT},
    theme::Tokens,
};
use rune::{El, LiveRegion, ScrollSpec, col, text};
use rune_kit::{ControlSize, Kit, TextInput};

struct Ui<'a> {
    tokens: &'a Tokens,
    kit: &'a Kit,
    c: &'a Card,
    seq: u64,
}
impl Ui<'_> {
    fn line(&self, label: &str) -> El {
        text(label.to_owned())
            .wrap_anywhere()
            .w_full()
            .font(BODY_FONT)
            .color(self.tokens.text_primary())
    }
    fn status(&self, label: &str) -> El {
        self.line(label)
            .role("status")
            .live_region(LiveRegion::Polite)
    }
    fn action(&self, id: &'static str, k: &str, a: Action, disabled: bool) -> El {
        let seq = self.seq;
        button(
            self.tokens,
            self.kit,
            if matches!(a, Action::Start | Action::Complete | Action::Key) {
                ButtonVariant::Primary
            } else {
                ButtonVariant::Outline
            },
            ControlSize::Small,
            t(k),
            id,
            disabled || self.c.busy.is_some(),
            self.c.busy == Some(a),
            move |s: &mut AppState, _: &mut Tx| {
                if s.first_run.current(seq) {
                    dispatch(s, a)
                }
            },
        )
        .test_id(id)
        .min_h(44.)
    }
    fn choices(&self) -> El {
        let c = self.c;
        let mut group = col()
            .role("radiogroup")
            .label(t("firstRun.methodLabel"))
            .gap(4.)
            .w_full();
        for (p, provider) in c.providers.iter().enumerate() {
            let mut name = string(provider, "name").to_owned();
            if flag(provider, "connected") {
                name.push_str(&format!(" · {}", t("firstRun.connectedBadge")))
            }
            group = group.child(self.line(&name));
            for (m, method) in rows(provider, "methods").iter().enumerate() {
                let id = format!(
                    "provider-method-{}-{}",
                    string(provider, "id"),
                    string(method, "id")
                );
                let mut label = string(method, "label").to_owned();
                if !matches!(string(method, "type"), "oauth" | "key") {
                    label.push_str(&format!(" · {}", t("firstRun.hostOnlyBadge")))
                }
                let seq = self.seq;
                group = group.child(self.choice(
                    &id,
                    &label,
                    c.selection == Some((p, m)),
                    false,
                    move |s| {
                        if s.first_run.current(seq) {
                            select(s, p, m)
                        }
                    },
                ));
            }
        }
        group
    }
    fn choice(
        &self,
        id: &str,
        label: &str,
        on: bool,
        multi: bool,
        change: impl Fn(&mut AppState) + 'static,
    ) -> El {
        let mark = match (multi, on) {
            (true, true) => "☑",
            (true, false) => "☐",
            (false, true) => "◉",
            _ => "○",
        };
        let disabled = self.c.busy.is_some();
        col()
            .key(id.to_owned())
            .test_id(id.to_owned())
            .role(if multi { "checkbox" } else { "radio" })
            .checked(on)
            .label(label.to_owned())
            .focusable(!disabled)
            .disabled(disabled)
            .press_on_return()
            .on_press(move |s: &mut AppState, _: &mut Tx| {
                if !disabled {
                    change(s)
                }
            })
            .w_full()
            .min_h(44.)
            .px(8.)
            .center_y()
            .hover_fill(self.tokens.bg_hover())
            .child(self.line(&format!("{mark}  {label}")))
    }
    fn field(&self, index: usize, f: &Field) -> El {
        let v = &f.spec;
        let id = format!("provider-field-{}", f.key());
        let label = v["title"].as_str().unwrap_or(f.key());
        let help = string(v, "description");
        let kind = string(v, "type");
        let invalid = self.c.invalid.as_deref() == Some(f.key());
        let required = flag(v, "required");
        let mut group = col().gap(4.).w_full();
        let mut control =
            if kind == "boolean" || kind == "multiselect" || !rows(v, "options").is_empty() {
                let seq = self.seq;
                let toggle = move |val: String| {
                    move |s: &mut AppState| {
                        if s.first_run.current(seq)
                            && let Some(f) = s
                                .first_run
                                .card
                                .as_mut()
                                .and_then(|c| c.fields.get_mut(index))
                        {
                            f.toggle(&val)
                        }
                    }
                };
                if kind == "boolean" {
                    self.choice(
                        &id,
                        label,
                        f.value.as_bool() == Some(true),
                        true,
                        toggle(String::new()),
                    )
                } else {
                    let multi = kind == "multiselect";
                    let mut options = col()
                        .role(if multi { "group" } else { "radiogroup" })
                        .label(label.to_owned())
                        .focusable(true)
                        .tab_index(-1)
                        .child(self.line(label));
                    if !multi && !required {
                        options = options.child(self.choice(
                            &format!("{id}-unset"),
                            t("firstRun.fieldUnset"),
                            f.value == Value::Null,
                            false,
                            toggle(String::new()),
                        ));
                    }
                    for (i, o) in rows(v, "options").iter().enumerate() {
                        let selected = f.value == o["value"]
                            || f.value.as_array().is_some_and(|a| a.contains(&o["value"]));
                        options = options.child(self.choice(
                            &format!("{id}-{i}"),
                            string(o, "label"),
                            selected,
                            multi,
                            toggle(string(o, "value").into()),
                        ));
                    }
                    options
                }
            } else {
                group = group.child(self.line(label));
                let input = TextInput::new(&f.edit)
                    .label(label.to_owned())
                    .placeholder(string(v, "placeholder").to_owned())
                    .required(required)
                    .invalid(invalid)
                    .width(None)
                    .height(44.)
                    .disabled(self.c.busy.is_some())
                    .on_edit(move |s: &mut AppState| {
                        &mut s.first_run.card.as_mut().unwrap().fields[index].edit
                    })
                    .on_change(move |s: &mut AppState, _| {
                        if let Some(f) = s
                            .first_run
                            .card
                            .as_mut()
                            .and_then(|c| c.fields.get_mut(index))
                        {
                            f.change()
                        }
                    })
                    .on_submit(submit);
                budget(input, v).build(self.kit)
            };
        let hint = format!("{id}-description");
        if !help.is_empty() {
            control = control
                .description(help.to_owned())
                .described_by(hint.clone());
        }
        group = group.child(
            control
                .key(id.clone())
                .test_id(id)
                .invalid(invalid)
                .required(required),
        );
        if !help.is_empty() {
            group = group.child(self.line(help).key(hint));
        }
        group
    }
    fn input(&self, key: bool, spec: &Value) -> El {
        let c = self.c;
        let (id, label, hint, help, edit) = if key {
            (
                "provider-key-input",
                spec["title"].as_str().unwrap_or(t("firstRun.keyLabel")),
                "provider-key-hint",
                t("firstRun.keyHint"),
                &c.key,
            )
        } else {
            (
                "oauth-code-input",
                t("firstRun.oauth.codeLabel"),
                "oauth-code-hint",
                t("firstRun.oauth.codeHint"),
                &c.code,
            )
        };
        let mut input = TextInput::new(edit)
            .label(label.to_owned())
            .description(help)
            .width(None)
            .height(44.)
            .required(key)
            .invalid(key && c.invalid.as_deref() == Some("key"))
            .disabled(c.busy.is_some() || (!key && c.phase != Phase::Pending))
            .on_edit(move |s: &mut AppState| {
                let c = s.first_run.card.as_mut().unwrap();
                if key { &mut c.key } else { &mut c.code }
            })
            .on_change(|s: &mut AppState, _| {
                if let Some(c) = s.first_run.card.as_mut() {
                    c.revision += 1;
                }
            })
            .on_submit(submit);
        if key {
            input = budget(input.secure(), spec);
        }
        col()
            .gap(4.)
            .w_full()
            .child(self.line(label))
            .child(input.build(self.kit).key(id).test_id(id).described_by(hint))
            .child(self.line(help).key(hint))
    }
    fn oauth(&self, mut form: El) -> El {
        let c = self.c;
        let a = &c.attempt;
        let pending = c.phase == Phase::Pending;
        let status = match c.phase {
            Phase::Pending => t("firstRun.oauth.pending"),
            Phase::Complete => t("firstRun.oauth.done"),
            _ => "",
        };
        form = form.child(
            self.status(status)
                .key("oauth-status")
                .test_id("oauth-status")
                .focusable(true)
                .tab_index(-1),
        );
        if let Some(v) = a["instructions"].as_str() {
            form = form.child(self.line(v));
        }
        let url = string(a, "url");
        if url.starts_with("https://") || url.starts_with("http://") {
            let seq = self.seq;
            form = form.child(
                button(
                    self.tokens,
                    self.kit,
                    ButtonVariant::Ghost,
                    ControlSize::Small,
                    t("firstRun.oauth.open"),
                    "oauth-link",
                    false,
                    false,
                    move |s: &mut AppState, tx: &mut Tx| {
                        if s.first_run.current(seq)
                            && let Some(c) = s.first_run.card.as_ref()
                        {
                            let _ = tx.open_url_redacted(string(&c.attempt, "url"));
                        }
                    },
                )
                .test_id("oauth-link")
                .role("link"),
            );
        }
        if let Some(code) = a["code"].as_str() {
            form = form.child(self.line(code).test_id("oauth-code"));
        }
        let needs = flag(a, "needsCode");
        if needs {
            form = form.child(self.input(false, &Value::Null));
        }
        form.child(self.action(
            "oauth-complete",
            if needs {
                "firstRun.oauth.completeCode"
            } else {
                "firstRun.oauth.complete"
            },
            Action::Complete,
            !pending || (needs && c.code.text.trim().is_empty()),
        ))
        .child(self.action(
            "oauth-cancel",
            "firstRun.oauth.cancel",
            Action::Cancel,
            !pending,
        ))
    }
    fn form(&self, m: &Value) -> El {
        let c = self.c;
        let key = string(m, "type") == "key";
        if !key && string(m, "type") != "oauth" {
            return self.line(t("firstRun.hostOnly"));
        }
        let mut form = col()
            .role("group")
            .label(string(m, "label").to_owned())
            .w_full()
            .gap(10.);
        if c.phase != Phase::Idle {
            form = self.oauth(form)
        } else {
            if key {
                let fallback = Value::Null;
                let secret = rows(m, "form")
                    .iter()
                    .find(|f| flag(f, "secret"))
                    .unwrap_or(&fallback);
                form = form.child(self.input(true, secret));
            }
            for (index, f) in c.fields.iter().enumerate() {
                form = form.child(self.field(index, f));
            }
            form = form.child(if key {
                self.action(
                    "provider-connect-submit",
                    if c.busy == Some(Action::Key) {
                        "firstRun.connecting"
                    } else {
                        "firstRun.connect"
                    },
                    Action::Key,
                    c.key.text.is_empty(),
                )
            } else {
                self.action(
                    "oauth-start",
                    if c.busy == Some(Action::Start) {
                        "firstRun.oauth.starting"
                    } else {
                        "firstRun.oauth.start"
                    },
                    Action::Start,
                    false,
                )
            });
        }
        if let Some(error) = &c.error {
            form = form.child(
                self.line(error)
                    .key("first-run-error")
                    .test_id("first-run-error")
                    .role("alert")
                    .live_region(LiveRegion::Assertive)
                    .focusable(true)
                    .tab_index(-1)
                    .color(self.kit.c.danger.fg),
            );
        }
        form
    }
}
fn budget(input: TextInput, v: &Value) -> TextInput {
    if let Some(max) = v["maxLength"].as_u64() {
        input.input_budget(rune::InputBudget::utf16_user(max as usize))
    } else {
        input
    }
}
fn submit(s: &mut AppState, _: &mut Tx) {
    if let Some(c) = s.first_run.card.as_ref() {
        let action = if c.phase == Phase::Pending {
            Action::Complete
        } else if c.method().is_some_and(|m| string(m, "type") == "key") {
            Action::Key
        } else {
            Action::Start
        };
        dispatch(s, action)
    }
}
pub(crate) fn view(s: &AppState, tokens: &Tokens, kit: &Kit) -> El {
    let c = s.first_run.card.as_ref().unwrap();
    let ui = Ui {
        tokens,
        kit,
        c,
        seq: s.first_run.seq,
    };
    let mut root = col()
        .key("first-run-card")
        .test_id("first-run-card")
        .role("region")
        .labelled_by("first-run-title")
        .w_full()
        .min_h(0.)
        .max_h(390.)
        .scroll(ScrollSpec::default())
        .fill(tokens.bg_surface())
        .px(16.)
        .py(12.)
        .gap(10.)
        .child(
            ui.line(t("firstRun.title"))
                .key("first-run-title")
                .role("heading")
                .level(2)
                .font(TITLE_FONT)
                .focusable(true)
                .tab_index(-1),
        )
        .child(ui.line(t("firstRun.description")))
        .on_unmount(|s: &mut AppState, _: &mut Tx| {
            s.first_run.mounted = false;
            if s.first_run
                .card
                .as_ref()
                .is_some_and(|c| c.phase == Phase::Pending && c.busy.is_none())
            {
                s.first_run.seq += 1;
            }
        })
        .on_mount(|s: &mut AppState, tx: &mut Tx| {
            s.first_run.mounted = true;
            if s.first_run
                .card
                .as_ref()
                .is_some_and(|c| c.phase == Phase::Pending && c.busy.is_none())
            {
                browser::later(s);
            }

            if s.first_run.visible()
                && matches!(tx.focused(), None | Some("composer" | "app-title"))
            {
                tx.focus("first-run-title", false)
            }
        });
    if !c.loaded {
        root = root.child(ui.status(t("firstRun.loading")));
    } else if c.failed {
        root = root
            .child(
                ui.line(t("firstRun.loadFailed"))
                    .role("alert")
                    .live_region(LiveRegion::Assertive),
            )
            .child(ui.action("first-run-retry", "firstRun.retry", Action::Load, false));
    } else if let Some(m) = c.method() {
        root = root
            .child(ui.line(t("firstRun.stepProvider")))
            .child(ui.choices())
            .child(ui.line(t("firstRun.stepDetails")))
            .child(ui.form(m));
    } else {
        root = root.child(ui.status(t("firstRun.noProviders")));
    }
    if let Some(notice) = &c.notice {
        root = root.child(ui.status(notice).test_id("first-run-notice"));
    }
    root.child(ui.action(
        "first-run-verify",
        if matches!(c.busy, Some(Action::Verify | Action::Info | Action::Badges)) {
            "firstRun.verifying"
        } else {
            "firstRun.verify"
        },
        Action::Verify,
        false,
    ))
    .child(ui.line(t("firstRun.verifyHint")))
    .child(
        ui.line(t("firstRun.hostHint"))
            .test_id("first-run-host-hint"),
    )
}
