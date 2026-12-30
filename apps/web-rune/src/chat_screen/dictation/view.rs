use super::*;
use crate::{islands::dictation_consent_copy as copy, theme::Tokens};
use rune::{El, LineCap, Shape, TextStyle, Tx, canvas, col, row, text};
use rune_kit::{Dialog, Kit};

fn duration(ms: u64) -> String {
    format!("{}:{:02}", ms / 60000, ms / 1000 % 60)
}
fn bytes(n: u64) -> String {
    if n < 1024 {
        format!("{n} B")
    } else if n < 1048576 {
        format!("{} KB", (n + 512) / 1024)
    } else {
        format!("{} MB", n.saturating_add(524288) / 1048576)
    }
}
fn fmt(key: &str, param: &str, value: String) -> String {
    i18n::format(i18n::key(key), &[(param, i18n::Arg::Text(&value))])
}
impl Dictation {
    pub(super) fn notice(&self) -> Option<String> {
        let c = self.config.as_ref()?;
        Some(if self.limit? == "time" {
            fmt(
                "dictation.limit.time",
                "duration",
                duration(c.seconds.saturating_mul(1000)),
            )
        } else {
            fmt("dictation.limit.size", "size", bytes(c.bytes))
        })
    }
}
fn line(k: &Tokens, value: impl Into<String>) -> El {
    text(value.into())
        .font(TextStyle::new(13., 400.).lh(18.))
        .wrap_anywhere()
        .min_w(0.)
        .color(k.text_muted())
}
fn control(s: &AppState, k: &Tokens, id: &'static str, key: &'static str, action: Action) -> El {
    let visit = s.chat.mic().visit.get();
    let label = t(key);
    let mut button = row()
        .key(id)
        .test_id(id)
        .role("button")
        .focusable(true)
        .press_on_return()
        .label(label)
        .help(label)
        .min_w(44.)
        .min_h(44.)
        .center()
        .px(6.)
        .radius(k.radius_md())
        .hover_fill(k.bg_hover())
        .on_press(move |s: &mut AppState, tx: &mut Tx| {
            if !visible(s) || s.chat.mic().visit.get() != visit {
                return;
            }
            s.chat.composer.dictation.action(action);
            if matches!(
                action,
                Action::Stop | Action::Cancel | Action::Retry | Action::Dismiss
            ) && tx.focused() == Some(id)
            {
                tx.focus("dictation", false);
            }
        });
    if id == "dictation" {
        return button;
    }
    if id == "dictation-consent-download" {
        button = button.fill(k.bg_selected())
    }
    let icon = match id {
        "dictation-cancel" | "dictation-dismiss" => Some("M5 5L19 19M5 19L19 5"),
        "dictation-stop" => Some("M5 5H19V19H5Z"),
        _ => None,
    };
    button.child(if let Some(path) = icon {
        glyph(path, k.text_primary())
    } else {
        line(k, label).color(k.text_primary())
    })
}
fn glyph(path: &str, color: rune::Color) -> El {
    canvas(
        Shape::new()
            .view_box(24., 24.)
            .stroke_svg(path, 1.8, LineCap::Round, color),
    )
    .size(20., 20.)
    .a11y_hidden()
}
pub(in crate::chat_screen) fn mic(s: &AppState, k: &Tokens) -> Option<El> {
    if !visible(s) || s.chat.mic().unsupported {
        return None;
    }
    let phase = s.chat.mic().phase;
    let recording = phase == Phase::Recording;
    let disabled = matches!(
        phase,
        Phase::Stopping | Phase::Transcribing | Phase::Deleting
    );
    let busy = disabled || phase == Phase::Requesting;
    let key = if recording {
        "dictation.stop"
    } else if matches!(phase, Phase::Stopping | Phase::Transcribing) {
        "dictation.transcribing"
    } else {
        "dictation.start"
    };
    let path = if busy {
        "M4 12A8 8 0 1 1 12 20"
    } else {
        "M9 5A3 3 0 0 1 15 5V11A3 3 0 0 1 9 11ZM5 11A7 7 0 0 0 19 11M12 18V22M9 22H15"
    };
    Some(
        control(s, k, "dictation", key, Action::Toggle)
            .press_on_down()
            .checked(recording)
            .busy(busy)
            .aria_disabled(disabled)
            .radius(k.radius_full())
            .fill(k.bg_surface())
            .child(glyph(
                path,
                if recording {
                    k.danger()
                } else {
                    k.text_primary()
                },
            )),
    )
}
pub(in crate::chat_screen) fn pill(s: &AppState, k: &Tokens) -> Option<El> {
    let d = s.chat.mic();
    if !visible(s) || !matches!(d.phase, Phase::Requesting | Phase::Recording) {
        return None;
    }
    let mut pill = row()
        .key("dictation-pill")
        .test_id("dictation-pill")
        .w_full()
        .center_y()
        .gap(6.)
        .px(8.)
        .fill(k.bg_surface())
        .radius(k.radius_full())
        .child(
            row()
                .size(10., 10.)
                .radius(5.)
                .fill(k.danger())
                .a11y_hidden(),
        );
    if d.phase == Phase::Requesting {
        pill = pill.child(line(k, t("dictation.requesting")).grow(1.));
    } else {
        let elapsed = duration(d.elapsed);
        pill = pill
            .role("group")
            .label(t("dictation.recording"))
            .child(
                line(k, elapsed.clone())
                    .key("dictation-elapsed")
                    .test_id("dictation-elapsed")
                    .label(fmt("dictation.elapsed", "duration", elapsed)),
            )
            .child(
                row()
                    .key("dictation-level")
                    .test_id("dictation-level")
                    .role("meter")
                    .label(t("dictation.level"))
                    .range_value(d.level as f64, 0., 100.)
                    .size(80., 6.)
                    .fill(k.bg_hover())
                    .child(
                        row()
                            .size(0.8 * d.level as f32, 6.)
                            .fill(k.accent())
                            .a11y_hidden(),
                    ),
            )
            .child(row().grow(1.))
            .child(control(
                s,
                k,
                "dictation-stop",
                "dictation.stop",
                Action::Stop,
            ));
    }
    Some(pill.child(control(
        s,
        k,
        "dictation-cancel",
        "dictation.cancel",
        Action::Cancel,
    )))
}
pub(in crate::chat_screen) fn feedback(s: &AppState, k: &Tokens) -> Option<El> {
    if !visible(s) {
        return None;
    }
    let d = s.chat.mic();
    let c = d.config.as_ref()?;
    if d.unsupported {
        return Some(
            line(k, t("dictation.error.unsupported"))
                .key("dictation-unavailable")
                .test_id("dictation-unavailable")
                .role("status")
                .w_full(),
        );
    }
    let mut path = row().w_full().center_y().gap(6.).child(
        line(
            k,
            t(if d.local() && c.server {
                "dictation.path.fallback"
            } else if d.local() {
                "dictation.path.local"
            } else if c.server {
                "dictation.path.server"
            } else {
                "dictation.error.unavailable"
            }),
        )
        .key("dictation-path")
        .test_id("dictation-path")
        .grow(1.),
    );
    if c.local && !d.needs_consent() {
        let choice = if d.local() {
            control(
                s,
                k,
                "dictation-delete-model",
                "dictation.model.delete",
                Action::Forget,
            )
        } else {
            control(
                s,
                k,
                "dictation-use-local",
                "dictation.model.useLocal",
                Action::Accept,
            )
        };
        path = path.child(choice.grow(1.).aria_disabled(d.phase == Phase::Deleting));
    }
    let mut root = col().key("dictation-feedback").gap(4.).w_full().child(path);
    if let Some((loaded, total, resumed)) = d.progress {
        let key = if resumed {
            "dictation.model.resuming"
        } else {
            "dictation.model.progress"
        };
        let label = i18n::format(
            i18n::key(key),
            &[
                ("loaded", i18n::Arg::Text(&bytes(loaded))),
                ("total", i18n::Arg::Text(&bytes(total))),
            ],
        );
        let portion = (loaded as f64 / total.max(1) as f64).min(1.) as f32;
        root = root.child(
            col()
                .key("dictation-progress")
                .test_id("dictation-progress")
                .child(line(k, label.clone()))
                .child(
                    row()
                        .role("progressbar")
                        .label(label)
                        .range_value(loaded as f64, 0., total as f64)
                        .w_full()
                        .h(5.)
                        .fill(k.bg_hover())
                        .child(row().h(5.).grow(portion).fill(k.accent()))
                        .child(row().grow(1. - portion)),
                ),
        );
    }
    if matches!(d.phase, Phase::Stopping | Phase::Transcribing) {
        root = root.child(
            line(k, t("dictation.transcribing"))
                .key("dictation-busy")
                .test_id("dictation-busy")
                .role("status"),
        );
    }
    if let Some(notice) = d.notice() {
        root = root.child(
            line(k, notice)
                .key("dictation-notice")
                .test_id("dictation-notice")
                .role("status")
                .color(k.warning()),
        );
    }
    if let Phase::Error(key) = d.phase {
        root = root.child(
            col()
                .key("dictation-error")
                .test_id("dictation-error")
                .role("alert")
                .w_full()
                .child(line(k, t(key)).w_full().color(k.danger()))
                .child(
                    row()
                        .child(control(
                            s,
                            k,
                            "dictation-retry",
                            "dictation.retry",
                            Action::Retry,
                        ))
                        .child(control(
                            s,
                            k,
                            "dictation-dismiss",
                            "chat.dismiss",
                            Action::Dismiss,
                        )),
                ),
        );
    }
    Some(root)
}
pub(crate) fn dialog(s: &AppState, k: &Tokens, kit: &Kit, layer: &mut Vec<El>) {
    let d = s.chat.mic();
    if !visible(s) || !d.ask() || s.editor.visible(&s.route) {
        return;
    }
    let c = d.config.as_ref().unwrap();
    let title = t("dictation.download.title");
    let body = fmt(
        if c.server {
            "dictation.download.fallback"
        } else {
            "dictation.download.body"
        },
        "size",
        bytes(c.total),
    );
    // Reuse the island typography but not its aria-hidden fixed canvas: Kit
    // owns the sole accessible heading, copy and modal focus stack.
    let mut content = col()
        .test_id("dictation-consent")
        .w_full()
        .gap(4.)
        .child(
            text(title)
                .role("heading")
                .level(3)
                .w_full()
                .wrap_anywhere()
                .color(k.text_primary())
                .font(copy::TITLE_FONT),
        )
        .child(
            text(body)
                .w_full()
                .wrap_anywhere()
                .py(copy::BODY_PAD)
                .color(k.text_primary())
                .font(copy::BODY_FONT),
        )
        .child(
            control(
                s,
                k,
                "dictation-consent-download",
                "dictation.download.start",
                Action::Accept,
            )
            .w_full(),
        );
    if c.server {
        content = content.child(
            control(
                s,
                k,
                "dictation-consent-server",
                "dictation.download.server",
                Action::Server,
            )
            .w_full(),
        )
    }
    content = content.child(
        control(
            s,
            k,
            "dictation-consent-cancel",
            "dictation.download.cancel",
            Action::Decline,
        )
        .w_full(),
    );
    let visit = d.visit.get();
    Dialog::new("dictation-consent", title)
        .open(true)
        .header(false)
        .fit()
        .click_outside(false)
        .focus_return("dictation")
        .child(content)
        .on_close(move |s: &mut AppState| {
            if s.chat.mic().visit.get() == visit {
                s.chat.composer.dictation.consent_hidden = true;
            }
        })
        .build(kit, layer);
}
pub(crate) fn escape(s: &AppState, shell: El) -> El {
    if !visible(s)
        || s.editor.visible(&s.route)
        || !matches!(s.chat.mic().phase, Phase::Requesting | Phase::Recording)
    {
        return shell;
    }
    shell.on_key_preview(|s: &mut AppState, event: &rune::KeyEvent, tx: &mut Tx| {
        if event.key != rune::Key::Escape {
            return false;
        }
        s.chat.composer.dictation.action(Action::Cancel);
        if matches!(tx.focused(), Some("dictation-stop" | "dictation-cancel")) {
            tx.focus("dictation", false)
        }
        true
    })
}
