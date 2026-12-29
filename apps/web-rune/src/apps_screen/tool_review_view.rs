//! The inline review prompt (`ToolReview`): the added/changed/removed
//! groups against the approved snapshot and per-tool/bulk approvals for
//! everything the host still flags pending. A pure-removal refresh says
//! so instead of showing an approval prompt over an empty pending list.
use super::*;
use rune::{El, Tx, col, row};
use tools::{ToolDiff, approve_all_key, approve_key};
use view::{button_plain, line};

fn send_job(_s: &mut AppState, job: Job) {
    #[cfg(target_arch = "wasm32")]
    browser::send(_s, job);
    #[cfg(not(target_arch = "wasm32"))]
    let _ = job;
}

fn start(s: &mut AppState, tx: &mut Tx, server: &str, job: Option<Job>) {
    if let Some(job) = job {
        s.apps.park_panel_focus(server, tx);
        send_job(s, job);
    }
}

pub(super) fn review(
    server: &Server,
    diff: Option<&ToolDiff>,
    pending: &[ToolPolicy],
    busy: bool,
    tokens: &Tokens,
) -> El {
    let name = &server.name;
    let only_removed = diff.is_some_and(|diff| {
        diff.added.is_empty()
            && diff.changed.is_empty()
            && !diff.removed.is_empty()
            && pending.is_empty()
    });
    let heading_text = t("apps.tools.reviewTitle");
    let body_text = t(if only_removed {
        "apps.tools.removedBody"
    } else {
        "apps.tools.reviewBody"
    });
    let seat = crate::islands::tools_review_copy::host_seat(heading_text, body_text);
    let mut body = col()
        .key(format!("apps-tools-review-{name}"))
        .test_id("apps-tools-review")
        .role("region")
        .labelled_by(format!("apps-tools-review-heading-{name}"))
        .w_full()
        .gap(8.)
        .px(12.)
        .py(8.)
        .radius(tokens.radius_sm())
        .border(1., tokens.border_subtle())
        .fill(tokens.bg_app())
        .child(
            col()
                .key(format!("apps-tools-review-copy-{name}"))
                .w_full()
                .gap(8.)
                .min_h(seat.unwrap_or_default() as f32)
                .child(
                    line(tokens, heading_text)
                        .key(format!("apps-tools-review-heading-{name}"))
                        .role("heading")
                        .level(3)
                        .font(crate::islands::tools_review_copy::HEADING_FONT)
                        .color(tokens.text_primary()),
                )
                .child(
                    line(tokens, body_text)
                        .font(crate::islands::tools_review_copy::BODY_FONT)
                        .color(tokens.text_secondary()),
                ),
        );
    if let Some(diff) = diff {
        body = body.child(diff_group(
            tokens,
            name,
            t("apps.tools.added"),
            &diff.added,
            false,
        ));
        body = body.child(diff_group(
            tokens,
            name,
            t("apps.tools.changed"),
            &diff.changed,
            true,
        ));
        body = body.child(diff_group(
            tokens,
            name,
            t("apps.tools.removed"),
            &diff.removed,
            false,
        ));
    }
    if !pending.is_empty() {
        let mut list = col()
            .key(format!("apps-tools-pending-list-{name}"))
            .w_full()
            .gap(4.);
        for tool in pending {
            let aria = fmt("apps.tools.approveFor", &[("tool", Arg::Text(&tool.name))]);
            let (srv, srv2, tool_name) = (name.clone(), name.clone(), tool.name.clone());
            list = list.child(
                row()
                    .key(format!("apps-tools-pending-{name}-{}", tool.name))
                    .test_id("apps-tools-pending")
                    .w_full()
                    .flex_wrap()
                    .gap(8.)
                    .center_y()
                    .child(line(tokens, tool.name.clone()).color(tokens.text_primary()))
                    .child(line(tokens, t("apps.tools.pending")))
                    .child(
                        button_plain(
                            tokens,
                            &approve_key(name, &tool.name),
                            t("apps.tools.approve"),
                            busy,
                            move |s, tx| {
                                let job = s.apps.begin_approve(
                                    &srv2,
                                    Some(vec![tool_name.clone()]),
                                    format!("approve:{tool_name}"),
                                );
                                start(s, tx, &srv, job);
                            },
                        )
                        .label(aria),
                    ),
            );
        }
        body = body.child(list);
        if pending.len() > 1 {
            let (srv, srv2) = (name.clone(), name.clone());
            body = body.child(
                row()
                    .key(format!("apps-tools-approve-all-row-{name}"))
                    .child(button_plain(
                        tokens,
                        &approve_all_key(name),
                        t("apps.tools.approveAll"),
                        busy,
                        move |s, tx| {
                            let job = s.apps.begin_approve(&srv2, None, "approve-all:".into());
                            start(s, tx, &srv, job);
                        },
                    )),
            );
        }
    }
    body
}

fn diff_group(
    tokens: &Tokens,
    server: &str,
    title: &str,
    items: &[ToolPolicy],
    with_description: bool,
) -> El {
    let mut group = col()
        .key(format!("apps-tools-diff-{server}-{title}"))
        .w_full()
        .gap(2.);
    if items.is_empty() {
        return group;
    }
    group = group.child(line(tokens, title.to_owned()).color(tokens.text_primary()));
    for tool in items {
        let text = if with_description && !tool.description.is_empty() {
            format!("{} — {}", tool.name, tool.description)
        } else {
            tool.name.clone()
        };
        group = group.child(
            line(tokens, text)
                .key(format!("apps-tools-diff-item-{server}-{}", tool.name))
                .test_id("apps-tools-diff-item"),
        );
    }
    group
}
