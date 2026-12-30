use super::*;
use crate::chat_screen::DocumentSummary;
use rune::{Key, KeyEvent};
use rune_kit::{Dialog, Kit, TextArea, TextInput};

pub(crate) fn part(
    s: &AppState,
    k: &Tokens,
    key: &str,
    id: &str,
    title: &str,
    document: Option<&DocumentSummary>,
) -> Option<El> {
    let Some(doc) = document else {
        return viewer::transcript_link(k, id, title, false);
    };
    if !valid_segment(&doc.document_id)
        || !allowed_kind(&doc.kind)
        || !viewer::valid(id)
        || !valid_segment(&doc.version_id)
    {
        return None;
    }
    let target = Target {
        session: s.chat.session_id.clone(),
        doc: doc.document_id.clone(),
        clicked: doc.version_id.clone(),
        kind: doc.kind.clone(),
        title: title.into(),
        content: id.into(),
    };
    // Historical parts keep their lineage; reopening the preview after a save
    // requests fresh metadata for the resulting head, not the old signed URL.
    let current = s
        .chat
        .document_heads
        .get(&(target.doc.clone(), target.clicked.clone()));
    let link = viewer::transcript_link(k, current.map_or(id, |h| &h.0), title, true)?;
    let opener = format!("document-edit-{key}");
    let focus = opener.clone();
    let version = current.map_or(doc.version, |h| h.1).to_string();
    let line = fmt(
        "artifacts.documentVersionKind",
        &[
            ("version", Arg::Text(&version)),
            ("kind", Arg::Text(sections::kind(&doc.kind))),
        ],
    );
    Some(
        col().child(link).child(
            row().flex_wrap().center_y().child(label(k, line)).child(
                action(k, &opener, t("document.edit"), false, move |s, tx| {
                    if !matches!(&s.route,Route::Chat{session_id,..} if session_id==&target.session)
                    {
                        return;
                    }
                    let job = s.editor.start(target.clone());
                    s.editor.opener = focus.clone();
                    send(s, job);
                    tx.focus("document-panel-heading", false);
                })
                .test_id("document-part-edit"),
            ),
        ),
    )
}
fn close(s: &mut AppState, tx: &mut Tx) {
    let e = &mut s.editor;
    e.close();
    if e.open {
        tx.focus(
            if e.confirm.is_some() {
                "document-keep-editing"
            } else {
                "document-panel-heading"
            },
            false,
        )
    }
}
// The modal masks the shell announcer. Share its mounted status rather
// than adding a competing live region or hiding save/error information.
fn with_notice(s: &AppState, status: &str) -> String {
    match s.palette.notice {
        Some(key) => format!("{status} · {}", t(key)),
        None => status.to_owned(),
    }
}
pub(crate) fn dialog(s: &AppState, k: &Tokens, kit: &Kit, layer: &mut Vec<El>) {
    let e = &s.editor;
    let Some(target) = &e.target else { return };
    if !e.visible(&s.route) {
        return;
    }
    let mut body = col()
        .w_full()
        .gap(10.)
        .test_id("session-files-panel")
        .child(
            label(k, &target.title)
                .role("heading")
                .level(2)
                .key("document-panel-heading")
                .focusable(true)
                .tab_index(-1),
        );
    if let Some(c) = &e.confirm
        && c.restore.is_none()
    {
        let captured = c.clone();
        body = body.child(
            col()
                .role("alert")
                .test_id("document-discard-prompt")
                .child(label(k, t("document.discardPrompt")))
                .child(
                    row()
                        .flex_wrap()
                        .child(action(
                            k,
                            "document-discard",
                            t("document.discard"),
                            false,
                            move |s, tx| {
                                let job = s.editor.confirm(&captured);
                                if s.editor.open {
                                    tx.focus("document-panel-heading", false)
                                }
                                send(s, job);
                            },
                        ))
                        .child(action(
                            k,
                            "document-keep-editing",
                            t("document.keepEditing"),
                            false,
                            |s, tx| {
                                s.editor.cancel();
                                tx.focus("document-panel-heading", false)
                            },
                        )),
                ),
        );
    }
    let inner = match e.phase {
        Phase::Loading => label(k, with_notice(s, t("document.loading")))
            .role("status")
            .live_region(LiveRegion::Polite),
        Phase::ReadOnly | Phase::SourceError => {
            let mut node = col().gap(8.).child(crate::palette::status(s, k));
            if e.phase == Phase::ReadOnly {
                node = node
                    .child(label(k, t("document.readOnlyLineage")).test_id("document-read-only"))
                    .child(match &e.fallback {
                        Some(source) => sections::source(k, "document-read-only-source", source),
                        None => label(k, t("artifacts.documentSourceFailed"))
                            .test_id("document-read-only-error"),
                    });
            } else {
                node = node.child(
                    label(k, t("artifacts.documentSourceFailed"))
                        .role("alert")
                        .test_id("document-source-error"),
                )
            }
            node.child(action(
                k,
                "document-retry",
                t("artifacts.retry"),
                false,
                |s, tx| {
                    let job = s.editor.resolve(Choice::Open);
                    send(s, job);
                    tx.focus("document-panel-heading", false)
                },
            ))
        }
        Phase::Ready => ready(s, k, kit),
    };
    body = body.child(inner);
    Dialog::new("document-panel", t("document.panelTitle"))
        .open(true)
        .width(620.)
        .height(720.)
        .body_scrollable(true)
        .focus_return(e.opener.clone())
        .close_button(false)
        .header_action(action(
            k,
            "session-files-toggle",
            t("files.panelBack"),
            e.saving,
            |s, _| s.editor.hide(),
        ))
        .header_action(action(
            k,
            "session-files-panel-close",
            t("files.panelClose"),
            e.saving,
            close,
        ))
        .on_close_tx(close)
        .child(body)
        .build(&kit.with_touch_controls(true), layer);
}
fn ready(s: &AppState, k: &Tokens, kit: &Kit) -> El {
    let e = &s.editor;
    let Some(head) = e.head() else { return col() };
    let version = head.number.to_string();
    let bytes = e.draft.text.len();
    let count = fmt(
        "document.byteCount",
        &[
            ("used", Arg::Text(&browser::size(bytes, s.locale()))),
            ("max", Arg::Text(&browser::size(CAP, s.locale()))),
        ],
    );
    let description = if e.error == Some("document.saveRejected") {
        t("document.saveRejected")
    } else {
        &count
    };
    let line = fmt(
        "document.versionLine",
        &[
            ("version", Arg::Text(&version)),
            ("count", Arg::Int(e.versions.len() as i64)),
        ],
    );
    let mut node = col().gap(8.).child(
        label(k, line)
            .key("document-version-line")
            .test_id("document-version-line")
            .focusable(true)
            .tab_index(-1),
    );
    if e.email() {
        node = node.child(email_fields(e, k, kit, description))
    } else {
        let source = if e.preview {
            let value = if head.kind == "markdown" {
                sections::markdown(&e.draft.text)
            } else {
                e.draft.text.clone()
            };
            sections::source(k, "document-editor-preview", &value)
        } else {
            col().child(label(k, t("document.sourceLabel"))).child(
                TextArea::new(&e.draft)
                    .rows(10)
                    .invalid(e.error == Some("document.saveRejected") || !e.valid())
                    .description(description)
                    .width(None)
                    .return_inserts_newline(true)
                    .label(t("document.sourceLabel"))
                    .on_edit(|s: &mut AppState| &mut s.editor.draft)
                    .on_change(|s: &mut AppState, _| s.editor.edited())
                    .build(kit)
                    .key("document-editor-source")
                    .test_id("document-editor-source"),
            )
        };
        node = node.child(tabs(e, k, source));
    }
    let status: String = if let Some(error) = e.error {
        t(error).into()
    } else if let Some(number) = e.saved {
        fmt(
            "document.savedVersion",
            &[("version", Arg::Text(&number.to_string()))],
        )
    } else {
        t(if e.dirty() {
            "document.unsaved"
        } else {
            "document.upToDate"
        })
        .to_owned()
    };
    node = node
        .child(
            label(k, count)
                .test_id("document-byte-counter")
                .color(if bytes > CAP {
                    k.danger()
                } else {
                    k.text_secondary()
                }),
        )
        .child(
            row()
                .center_y()
                .flex_wrap()
                .child(action(
                    k,
                    "document-save",
                    t(if e.saving {
                        "document.saving"
                    } else {
                        "document.save"
                    }),
                    !e.can_save(),
                    |s, tx| {
                        let job = s.editor.save();
                        park(s, tx, job)
                    },
                ))
                .child(
                    label(k, with_notice(s, &status))
                        .key("document-save-status")
                        .role("status")
                        .live_region(LiveRegion::Polite)
                        .focusable(true)
                        .tab_index(-1)
                        .color(if e.error.is_some() {
                            k.danger()
                        } else {
                            k.text_secondary()
                        }),
                ),
        );
    if e.draft.text.trim().is_empty() {
        node = node.child(label(k, t("document.emptyDraft")).test_id("document-empty-hint"))
    }
    if !e.email() {
        node = node
            .child(input(
                k,
                kit,
                "document-revision-instruction",
                "document.revisionInstruction",
                &e.instruction,
                |e| &mut e.instruction,
                |_| {},
            ))
            .child(action(
                k,
                "document-ask-revision",
                t("document.askRevision"),
                false,
                |s, _| revision(s),
            ));
        if e.dirty() {
            node = node
                .child(label(k, t("document.revisionSavedOnly")).test_id("document-revision-hint"))
        }
    }
    if let Some(c) = &e.conflict {
        node = node.child(sections::conflict(e, c, k))
    }
    node.child(sections::versions(e, k, s.locale()))
}
pub(super) fn park(s: &mut AppState, tx: &mut Tx, job: Option<(Ticket, Job)>) {
    if job.is_some() {
        tx.focus("document-save-status", false)
    }
    send(s, job)
}
pub(super) fn revision(s: &mut AppState) {
    let e = &mut s.editor;
    let (Some(target), Some(head)) = (&e.target, e.head()) else {
        return;
    };
    if target.session != s.chat.session_id || e.email() {
        return;
    }
    let token = format!("@doc:{}@v{}", target.doc, head.number);
    let mut block = fmt(
        "document.revisionRequest",
        &[
            ("title", Arg::Text(&target.title)),
            ("reference", Arg::Text(&token)),
        ],
    );
    let instruction = e.instruction.text.trim();
    if !instruction.is_empty() {
        block.push_str("\n\n");
        block.push_str(instruction)
    }
    if s.chat.insert_revision(&token, &block) {
        e.instruction = TextEdit::default()
    }
}
fn input(
    k: &Tokens,
    kit: &Kit,
    id: &str,
    key: &str,
    value: &TextEdit,
    access: impl Fn(&mut State) -> &mut TextEdit + 'static,
    change: impl Fn(&mut State) + 'static,
) -> El {
    col().child(label(k, t(key))).child(
        TextInput::new(value)
            .width(None)
            .label(t(key))
            .on_edit(move |s: &mut AppState| access(&mut s.editor))
            .on_change(move |s: &mut AppState, _| change(&mut s.editor))
            .build(kit)
            .key(id)
            .test_id(id),
    )
}
fn email_change(e: &mut State) {
    if let Some(next) = e.email.rebuild(&e.draft.text) {
        e.draft = TextEdit::new(next);
        e.edited()
    }
}
fn email_fields(e: &State, k: &Tokens, kit: &Kit, description: &str) -> El {
    if !e.email.readable {
        return col()
            .child(label(k, t("document.emailUnreadable")).test_id("email-unreadable"))
            .child(sections::source(
                k,
                "email-unreadable-source",
                &e.draft.text,
            ));
    }
    let mut node = col().gap(8.);
    for (i, (id, key)) in [
        ("email-to", "document.emailTo"),
        ("email-cc", "document.emailCc"),
        ("email-bcc", "document.emailBcc"),
    ]
    .into_iter()
    .enumerate()
    {
        node = node.child(input(
            k,
            kit,
            id,
            key,
            &e.email.recipients[i],
            move |e| &mut e.email.recipients[i],
            |e| {
                e.feedback += 1;
                e.email.copied = None
            },
        ))
    }
    let shown = if e.preview {
        sections::source(k, "email-preview", &email::plain(&e.email.body.text))
            .label(t("document.emailPreviewTitle"))
    } else {
        sections::source(k, "email-source", &e.draft.text)
    };
    node.child(input(
        k,
        kit,
        "email-subject",
        "document.emailSubject",
        &e.email.subject,
        |e| &mut e.email.subject,
        email_change,
    ))
    .child(label(k, t("document.emailBody")))
    .child(
        TextArea::new(&e.email.body)
            .rows(8)
            .invalid(e.error == Some("document.saveRejected") || !e.valid())
            .description(description)
            .width(None)
            .return_inserts_newline(true)
            .label(t("document.emailBody"))
            .on_edit(|s: &mut AppState| &mut s.editor.email.body)
            .on_change(|s: &mut AppState, _| email_change(&mut s.editor))
            .build(kit)
            .key("email-body")
            .test_id("email-body"),
    )
    .child(
        row()
            .flex_wrap()
            .child(action(
                k,
                "email-copy",
                t("document.emailCopy"),
                false,
                |_s, _| {
                    #[cfg(target_arch = "wasm32")]
                    browser::copy(_s);
                },
            ))
            .child(
                action(
                    k,
                    "email-open-in-mail",
                    t("document.emailOpenInApp"),
                    false,
                    |_s, _| {
                        #[cfg(target_arch = "wasm32")]
                        let _ = browser::open_mail(&_s.editor.email.mailto());
                    },
                )
                .role("link"),
            ),
    )
    .child(
        label(
            k,
            match e.email.copied {
                Some(true) => t("document.emailCopied"),
                Some(false) => t("document.emailCopyFailed"),
                None => "",
            },
        )
        .role("status")
        .live_region(LiveRegion::Polite),
    )
    .child(tabs(e, k, shown))
}
fn tab(email: bool, preview: bool) -> &'static str {
    match (email, preview) {
        (true, true) => "email-tab-preview",
        (true, false) => "email-tab-source",
        (false, true) => "document-tab-preview",
        (false, false) => "document-tab-source",
    }
}
fn tabs(e: &State, k: &Tokens, content: El) -> El {
    let email = e.email();
    let mut bar = row().role("tablist").label(t(if email {
        "document.emailPreviewTabs"
    } else {
        "document.viewTabs"
    }));
    for preview in [email, !email] {
        let active = e.preview == preview;
        let mut b = action(
            k,
            tab(email, preview),
            t(if preview {
                "document.preview"
            } else {
                "document.source"
            }),
            false,
            move |s, _| s.editor.preview = preview,
        )
        .role("tab")
        .focus_selected(active)
        .tab_index(if active { 0 } else { -1 })
        .on_key(move |s: &mut AppState, ev: &KeyEvent, tx: &mut Tx| {
            if !matches!(ev.key, Key::Left | Key::Right) {
                return false;
            }
            s.editor.preview = !preview;
            tx.focus(tab(email, !preview), false);
            true
        });
        if active {
            b = b.fill(k.bg_selected())
        }
        bar = bar.child(b)
    }
    col().child(bar).child(
        col()
            .role("tabpanel")
            .label(t(if e.preview {
                "document.preview"
            } else {
                "document.source"
            }))
            .child(content),
    )
}
