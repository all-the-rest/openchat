use super::*;
use crate::{i18n::Arg, islands::artifact_card_copy as card, theme::Tokens};
use rune::{Cx, El, LiveRegion, ScrollSpec, Tx, col, row, text};
pub(crate) fn transcript_link(k: &Tokens, id: &str, title: &str, document: bool) -> Option<El> {
    if !valid(id) {
        return None;
    }
    let route = Route::Artifact(encode(id));
    let open = i18n::format(i18n::key("artifacts.open"), &[("title", Arg::Text(title))]);
    Some(
        row()
            .test_id(if document {
                "document-part"
            } else {
                "artifact-transcript-card"
            })
            .role("link")
            .label(open.clone())
            .focusable(true)
            .press_on_return()
            .min_h(44.)
            .center_y()
            .hover_fill(k.bg_hover())
            .on_press(move |s: &mut AppState, tx: &mut Tx| {
                crate::history::navigate(s, tx, route.clone())
            })
            .child(label(k, open)),
    )
}
pub(crate) fn label(k: &Tokens, s: impl Into<String>) -> El {
    text(s.into())
        .font(card::TITLE_FONT)
        .wrap_anywhere()
        .color(k.text_primary())
}
pub(crate) fn action(
    k: &Tokens,
    id: &str,
    name: &str,
    off: bool,
    f: impl Fn(&mut AppState, &mut Tx) + 'static,
) -> El {
    let b = row()
        .key(id)
        .test_id(id)
        .role("button")
        .label(name.to_owned())
        .min_h(44.)
        .center_y()
        .px(8.)
        .disabled(off)
        .focusable(!off)
        .child(label(k, name).color(if off {
            k.text_secondary()
        } else {
            k.text_primary()
        }));
    if off {
        b
    } else {
        b.press_on_return().hover_fill(k.bg_hover()).on_press(f)
    }
}
pub(crate) fn status(s: &AppState, k: &Tokens) -> El {
    label(
        k,
        if s.viewer.draft.copied {
            t("artifacts.draftCopied")
        } else {
            ""
        },
    )
    .role("status")
    .live_region(LiveRegion::Polite)
    .absolute(0., 0.)
    .size(2., 2.)
    .key("artifact-announcer")
    .test_id("artifact-announcer")
    .color(k.bg_app())
}
fn back(k: &Tokens, s: &AppState, id: &str) -> El {
    action(
        k,
        id,
        t(if return_to(s) == Route::Images {
            "images.back"
        } else {
            "library.back"
        }),
        false,
        |s, tx| crate::history::navigate(s, tx, return_to(s)),
    )
    .role("link")
}
fn meta(m: &Meta, _locale: &str) -> String {
    #[cfg(target_arch = "wasm32")]
    let mut line = browser::line(m.bytes, &m.created, _locale);
    #[cfg(not(target_arch = "wasm32"))]
    let mut line = format!("{} · {}", m.bytes, m.created);
    if let Some((kind, version)) = &m.document {
        let kind = t(match kind.as_str() {
            "text" => "artifacts.documentKind.text",
            "markdown" => "artifacts.documentKind.markdown",
            _ => "artifacts.documentKind.htmlEmail",
        });
        line.push_str(" · ");
        line.push_str(&i18n::format(
            i18n::key("artifacts.documentVersionKind"),
            &[("kind", Arg::Text(kind)), ("version", Arg::Text(version))],
        ));
    }
    line
}
fn download_button(k: &Tokens, v: &State, id: &str) -> El {
    action(
        k,
        id,
        t(if v.downloading {
            "artifacts.downloading"
        } else {
            "artifacts.download"
        }),
        v.downloading || v.meta.is_none(),
        |s, _| download(s),
    )
}
fn chrome(k: &Tokens, s: &AppState) -> El {
    let v = &s.viewer;
    let title = label(k, v.title())
        .role("heading")
        .level(1)
        .truncate()
        .min_w(0.)
        .grow(1.);
    if v.present {
        return row()
            .role("region")
            .label(t("artifacts.presentRegion"))
            .test_id("artifact-present-bar")
            .center_y()
            .child(title)
            .child(action(
                k,
                "artifact-exit-present",
                t("artifacts.exitPresent"),
                false,
                |s, tx| present(s, tx, false),
            ));
    }
    let mut bar = col().child(
        row()
            .center_y()
            .child(back(k, s, "artifact-back"))
            .child(title),
    );
    if let Some(m) = &v.meta {
        bar = bar.child(
            label(k, meta(m, s.locale()))
                .font(card::META_FONT)
                .test_id("artifact-viewer-meta"),
        )
    }
    bar = bar.child(
        row()
            .flex_wrap()
            .child(download_button(k, v, "artifact-download"))
            .child(action(
                k,
                "artifact-reset",
                t("artifacts.reset"),
                v.meta.is_none(),
                |s, _| reset(s),
            ))
            .child(action(
                k,
                "artifact-present",
                t("artifacts.present"),
                v.phase != Phase::Ready || !v.verified || v.kind() == Some(Kind::Card),
                |s, tx| present(s, tx, true),
            )),
    );
    for (failed, id, message, refresh) in [
        (
            v.download_failed,
            "artifact-download-dismiss",
            "artifacts.downloadFailed",
            false,
        ),
        (
            v.refresh_failed,
            "artifact-refresh-dismiss",
            "artifacts.refreshFailed",
            true,
        ),
    ] {
        if failed {
            bar = bar.child(
                row()
                    .child(label(k, t(message)).role("alert").grow(1.).min_w(0.))
                    .child(action(k, id, t("chat.dismiss"), false, move |s, _| {
                        if refresh {
                            s.viewer.refresh_failed = false
                        } else {
                            s.viewer.download_failed = false
                        }
                    })),
            )
        }
    }
    bar
}
fn panel(k: &Tokens, s: &AppState) -> El {
    let v = &s.viewer;
    let (title, body) = match v.phase {
        Phase::Missing => ("artifacts.missingTitle", "artifacts.missingBody"),
        Phase::Stale => ("artifacts.staleTitle", "artifacts.staleBody"),
        _ => ("artifacts.errorTitle", "artifacts.errorBody"),
    };
    let mut p = col()
        .role("alert")
        .child(label(k, t(title)).role("heading").level(2))
        .child(label(k, t(body)));
    if v.phase != Phase::Missing {
        let stale = v.phase == Phase::Stale;
        p = p.child(action(
            k,
            if stale {
                "artifact-stale-retry"
            } else {
                "artifact-retry"
            },
            t(if stale {
                "artifacts.reload"
            } else {
                "artifacts.retry"
            }),
            false,
            |s, _| read(s, Read::Load),
        ))
    }
    p.child(back(k, s, "artifact-panel-back"))
}
fn loading(k: &Tokens, id: &str, key: &str) -> El {
    label(k, t(key))
        .test_id(id)
        .role("status")
        .live_region(LiveRegion::Polite)
}
fn content(k: &Tokens, s: &AppState) -> El {
    let v = &s.viewer;
    if v.phase == Phase::Loading {
        return loading(k, "artifact-viewer-loading", "artifacts.viewerLoading");
    }
    if v.phase != Phase::Ready {
        return panel(k, s);
    }
    let Some(m) = &v.meta else { return panel(k, s) };
    let grow = || col().grow(1.).min_h(0.).w_full();
    if m.kind == Kind::Source {
        return grow()
            .scroll(ScrollSpec::default())
            .role("region")
            .label(v.title().to_owned())
            .test_id("document-part")
            .child(if let Some(source) = &v.source {
                label(k, source.clone()).test_id("document-part-source")
            } else {
                label(k, t("artifacts.documentSourceFailed")).role("alert")
            });
    }
    let seat = || {
        grow()
            .key("artifact-media-seat")
            .test_id("artifact-media-seat")
            .role("region")
            .label(v.title().to_owned())
    };
    if matches!(m.kind, Kind::Image | Kind::Card) {
        let (id, kind) = match m.mime.as_str() {
            "image/png" | "image/jpeg" | "image/gif" | "image/webp" => (
                if m.kind == Kind::Image {
                    "artifact-image-card"
                } else {
                    "artifact-file-card"
                },
                "artifacts.kind.image",
            ),
            "application/pdf" => ("artifact-pdf-card", "artifacts.kind.pdf"),
            "" | "text/html" | "text/html; charset=utf-8" => {
                ("artifact-file-card", "artifacts.kind.html")
            }
            _ => ("artifact-file-card", "artifacts.kind.file"),
        };
        let mut card = grow().test_id(id).fill(k.bg_surface());
        if m.kind == Kind::Image {
            card = card.child(seat())
        }
        let open = i18n::format(
            i18n::key("artifacts.open"),
            &[("title", Arg::Text(v.title()))],
        );
        return card
            .child(label(k, v.title()).role("heading").level(3).truncate())
            .child(
                label(k, t(kind))
                    .font(card::BADGE_FONT)
                    .test_id("artifact-card-kind"),
            )
            .child(label(k, meta(m, s.locale())).font(card::META_FONT))
            .child(
                row()
                    .flex_wrap()
                    .child(
                        action(k, "artifact-card-open", &open, false, |s, _| {
                            read(s, Read::Load)
                        })
                        .role("link"),
                    )
                    .child(download_button(k, v, "artifact-card-download")),
            );
    }
    let mut media = grow().child(seat());
    if m.kind == Kind::Pdf {
        media = media.test_id("artifact-pdf-preview")
    }
    if !v.verified {
        media = media.child(
            loading(k, "artifact-handshake-cover", "artifacts.viewerLoading").absolute(0., 0.),
        )
    }
    media
}
fn edit(s: &mut AppState, _: &mut Tx) {
    s.viewer.draft.edited = true;
    s.viewer.draft.copied = false;
    s.viewer.feedback += 1;
}
fn draft(k: &Tokens, s: &AppState) -> El {
    let d = &s.viewer.draft;
    let kit = crate::kit_adapter::kit_from_tokens(k);
    let mut actions = row().flex_wrap();
    if d.pending.is_some() {
        actions = actions.child(action(
            k,
            "artifact-draft-new",
            t("artifacts.draftNewResult"),
            false,
            |s, _| {
                if let Some(next) = s.viewer.draft.pending.take() {
                    s.viewer.replace(*next)
                }
            },
        ))
    }
    actions = actions
        .child(action(
            k,
            "artifact-draft-copy",
            t(if d.copied {
                "artifacts.draftCopied"
            } else {
                "artifacts.draftCopy"
            }),
            false,
            |_s, _| {
                #[cfg(target_arch = "wasm32")]
                browser::clipboard(_s);
            },
        ))
        .child(action(
            k,
            "artifact-draft-dismiss",
            t("artifacts.draftDismiss"),
            false,
            |s, _| s.viewer.replace(Default::default()),
        ));
    let mut panel = col()
        .test_id("artifact-draft")
        .role("region")
        .label(t("artifacts.draftLabel"))
        .scroll(ScrollSpec::default())
        .child(label(k, t("artifacts.draftLabel")).role("heading").level(2))
        .child(actions)
        .child(label(k, t("artifacts.draftTitle")))
        .child(
            rune_kit::TextInput::new(&d.title)
                .width(None)
                .label(t("artifacts.draftTitle"))
                .on_edit(|s: &mut AppState| &mut s.viewer.draft.title)
                .on_change(edit)
                .build(&kit)
                .key("artifact-draft-title")
                .test_id("artifact-draft-title"),
        )
        .child(label(k, t("artifacts.draftText")))
        .child(
            rune_kit::TextArea::new(&d.body)
                .width(None)
                .rows(4)
                .return_inserts_newline(true)
                .label(t("artifacts.draftText"))
                .on_edit(|s: &mut AppState| &mut s.viewer.draft.body)
                .on_change(edit)
                .build(&kit)
                .key("artifact-draft-text")
                .test_id("artifact-draft-text"),
        );
    if !d.data.is_empty() {
        panel = panel
            .child(label(k, t("artifacts.draftData")))
            .child(label(k, t("artifacts.draftDataNote")))
            .child(
                label(k, d.data.clone())
                    .test_id("artifact-draft-data")
                    .label(t("artifacts.draftData")),
            )
    }
    panel
}
pub(crate) fn view(s: &AppState, k: &Tokens, cx: &mut Cx<AppState>) -> El {
    let v = &s.viewer;
    if v.phase == Phase::Gate {
        return loading(k, "artifact-surface-loading", "app.loading");
    }
    let mut root = col()
        .key("artifact-viewer")
        .px(12.)
        .min_h(0.)
        .grow(1.)
        .child(chrome(k, s))
        .child(
            col()
                .test_id("artifact-frame-area")
                .min_h(0.)
                .grow(1.)
                .child(content(k, s)),
        );
    if v.present {
        root = root.test_id("artifact-present-layer")
    } else if !v.draft.signature.is_empty() {
        root = root.child(draft(k, s).h(cx.window_size().1 * 0.4))
    }
    root
}
