use super::*;
use crate::islands::document_conflict_copy as copy;
pub(super) fn kind(value: &str) -> &'static str {
    t(match value {
        "text" => "artifacts.documentKind.text",
        "markdown" => "artifacts.documentKind.markdown",
        _ => "artifacts.documentKind.htmlEmail",
    })
}
pub(super) fn source(k: &Tokens, id: &str, value: &str) -> El {
    col()
        .max_h(180.)
        .w_full()
        .scroll(ScrollSpec::default())
        .fill(k.bg_app())
        .px(8.)
        .py(8.)
        .child(label(k, value).font(copy::BODY_FONT).test_id(id))
}
/// Only text is emitted, including for raw HTML events. No URL handlers,
/// image fetching or JS-capable preview surface.
pub(super) fn markdown(input: &str) -> String {
    use rune_markdown::{Event, Parser, TagEnd};
    let mut out = String::new();
    for event in Parser::new(input) {
        match event {
            Event::Text(v)
            | Event::Code(v)
            | Event::Html(v)
            | Event::InlineHtml(v)
            | Event::InlineMath(v)
            | Event::DisplayMath(v) => out.push_str(&v),
            Event::SoftBreak
            | Event::HardBreak
            | Event::Rule
            | Event::End(
                TagEnd::Paragraph
                | TagEnd::Heading(_)
                | TagEnd::Item
                | TagEnd::CodeBlock
                | TagEnd::TableRow,
            ) => out.push('\n'),
            Event::End(TagEnd::TableCell) => out.push('\t'),
            _ => {}
        }
    }
    out
}
pub(super) fn conflict(e: &State, c: &Conflict, k: &Tokens) -> El {
    let current = c
        .current
        .as_ref()
        .map(|v| v.number.to_string())
        .unwrap_or_else(|| "?".into());
    let body = fmt(
        "document.conflictBody",
        &[
            ("current", Arg::Text(&current)),
            ("parent", Arg::Text(&c.parent.to_string())),
        ],
    );
    let theirs = if let Some(source_text) = &c.source {
        source(k, "document-conflict-current", source_text)
    } else if c.loading {
        label(k, t("artifacts.viewerLoading"))
            .role("status")
            .live_region(LiveRegion::Polite)
    } else {
        label(k, t("artifacts.documentSourceFailed")).test_id("document-conflict-current-error")
    };
    let disabled = e.saving || e.confirm.is_some();
    col()
        .gap(8.)
        .role("alert")
        .label(t("document.conflictTitle"))
        .test_id("document-conflict")
        .child(
            label(k, t("document.conflictTitle"))
                .font(copy::TITLE_FONT)
                .role("heading")
                .level(3),
        )
        .child(label(k, body).font(copy::BODY_FONT))
        .child(label(k, t("document.yourDraft")).role("heading").level(4))
        .child(source(k, "document-conflict-draft", &e.draft.text))
        .child(
            label(k, t("document.currentVersion"))
                .role("heading")
                .level(4),
        )
        .child(theirs)
        .child(
            row()
                .flex_wrap()
                .child(action(
                    k,
                    "document-load-current",
                    t("document.loadCurrent"),
                    disabled,
                    |s, tx| {
                        let job = s.editor.resolve(Choice::Theirs);
                        view::park(s, tx, job)
                    },
                ))
                .child(action(
                    k,
                    "document-save-on-top",
                    t("document.saveOnTop"),
                    disabled || c.current.is_none() || !e.valid(),
                    |s, tx| {
                        let job = s.editor.resolve(Choice::Mine);
                        view::park(s, tx, job)
                    },
                )),
        )
}
pub(super) fn versions(e: &State, k: &Tokens, locale: &str) -> El {
    let mut list = col()
        .role("list")
        .test_id("document-version-list")
        .gap(6.)
        .max_h(210.)
        .scroll(ScrollSpec::default());
    for (index, v) in e.versions.iter().enumerate() {
        let name = kind(&v.kind);
        let version = v.number.to_string();
        let args = [("version", Arg::Text(&version))];
        let meta = fmt(
            "artifacts.meta",
            &[
                ("size", Arg::Text(&browser::size(v.bytes, locale))),
                ("date", Arg::Text(&browser::date(&v.date, locale))),
            ],
        );
        let mut item = col()
            .role("listitem")
            .key(format!("document-row-{}", v.id))
            .test_id("document-version")
            .child(label(k, fmt("document.versionItem", &args)))
            .child(label(k, format!("{name} · {meta}")).font(copy::BODY_FONT));
        let restore = format!("document-restore-{}", v.id);
        if index == 0 {
            item = item.child(label(k, t("document.current")).test_id("document-current-badge"))
        } else if let Some(c) = &e.confirm
            && c.restore.as_ref() == Some(&v.id)
        {
            let captured = c.clone();
            item = item
                .child(label(k, fmt("document.restorePrompt", &args)))
                .child(
                    row()
                        .flex_wrap()
                        .child(action(
                            k,
                            "document-restore-confirm",
                            t("document.restoreConfirm"),
                            e.saving,
                            move |s, tx| {
                                let job = s.editor.confirm(&captured);
                                view::park(s, tx, job)
                            },
                        ))
                        .child(action(
                            k,
                            "document-restore-cancel",
                            t("document.cancel"),
                            false,
                            move |s, tx| {
                                s.editor.cancel();
                                tx.focus(restore.clone(), false)
                            },
                        )),
                )
        } else {
            let id = v.id.clone();
            item = item.child(
                action(
                    k,
                    &restore,
                    t("document.restore"),
                    e.saving || e.confirm.is_some(),
                    move |s, tx| {
                        s.editor.confirm = s.editor.confirmation(Some(id.clone()));
                        tx.focus("document-restore-cancel", false);
                    },
                )
                .test_id("document-restore")
                .label(fmt("document.restoreAction", &args)),
            )
        }
        list = list.child(item)
    }
    col()
        .role("region")
        .label(t("document.versionsTitle"))
        .child(
            label(k, t("document.versionsTitle"))
                .role("heading")
                .level(3),
        )
        .child(list)
}
