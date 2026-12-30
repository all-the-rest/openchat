use super::*;
use crate::{
    islands::{tasks_activity_description_copy as description, tasks_server_note_copy as note},
    theme::Tokens,
};
use rune::{El, LiveRegion, Tx, col, row, text, tok::type_};
pub(super) fn line(tokens: &Tokens, value: impl Into<String>) -> El {
    text(value.into())
        .wrap_anywhere()
        .font(type_::BODY)
        .color(tokens.text_secondary())
}
pub(super) fn heading(tokens: &Tokens, id: &str, label: &str, level: u32) -> El {
    line(tokens, label)
        .key(id)
        .test_id(id)
        .role("heading")
        .level(level)
        .focusable(true)
        .tab_index(-1)
        .font(rune::TextStyle::new(
            match level {
                1 => 18.,
                2 => 16.,
                _ => 14.,
            },
            600.,
        ))
        .color(tokens.text_primary())
}
pub(super) fn button(
    tokens: &Tokens,
    id: &str,
    k: &str,
    label: &str,
    press: impl Fn(&mut AppState, &mut Tx) + 'static,
) -> El {
    row()
        .key(k)
        .test_id(id)
        .role("button")
        .label(label.to_owned())
        .focusable(true)
        .press_on_return()
        .on_press(press)
        .center_y()
        .min_h(44.)
        .px(8.)
        .radius(tokens.radius_sm())
        .hover_fill(tokens.bg_hover())
        .child(
            line(tokens, label)
                .min_w(0.)
                .grow(1.)
                .color(tokens.text_primary()),
        )
}
pub(super) fn link(tokens: &Tokens, id: &str, k: &str, label: &str, route: Route) -> El {
    button(tokens, id, k, label, move |s, tx| {
        crate::history::navigate(s, tx, route.clone())
    })
    .role("link")
}
pub(crate) fn nav(s: &AppState, tokens: &Tokens) -> El {
    let el = link(
        tokens,
        "nav-tasks",
        "nav-tasks",
        t("tasks.title"),
        Route::Tasks,
    );
    if s.route == Route::Tasks {
        el.fill(tokens.bg_selected())
    } else {
        el
    }
}
// The drawer replaces the content subtree. One persistent polite region owns
// all three messages; the notice children remain separate focus targets.
pub(crate) fn status(s: &AppState, tokens: &Tokens) -> El {
    let message = |id: &str, value: &str| {
        text(value.to_owned())
            .key(id)
            .test_id(id)
            .size(2., 2.)
            .color(tokens.bg_app())
    };
    col()
        .key("tasks-status")
        .test_id("tasks-status")
        .role("status")
        .live_region(LiveRegion::Polite)
        .absolute(0., 0.)
        .size(2., 6.)
        .child(message("tasks-activity-counts", &s.tasks.announcement))
        .child(
            message(schedules::NOTICE, &s.tasks.schedules.notice)
                .focusable(true)
                .tab_index(-1),
        )
        .child(
            message(NOTICE, &s.tasks.notice)
                .focusable(true)
                .tab_index(-1),
        )
}
pub(crate) fn view(s: &AppState, tokens: &Tokens) -> El {
    let store = &s.tasks;
    let copy = t("tasks.serverNote");
    let mut page = col()
        .w_full()
        .max_w(768.)
        .px(16.)
        .py(24.)
        .gap(20.)
        .child(
            col()
                .gap(4.)
                .child(heading(tokens, "tasks-heading", t("tasks.title"), 1))
                .child(line(tokens, t("tasks.description"))),
        )
        .child(
            col()
                .role("note")
                .test_id("tasks-server-note")
                .min_h(note::host_seat(copy).unwrap_or_default() as f32 + 2.)
                .px(note::NOTE_PAD_X)
                .py(note::NOTE_PAD_Y)
                .radius(tokens.radius_sm())
                .border(1., tokens.border_subtle())
                .fill(note::fill(tokens))
                .child(
                    line(tokens, copy)
                        .font(note::NOTE_FONT)
                        .color(note::note_ink(tokens)),
                ),
        );
    let Some(board) = &store.board else {
        if store.failed {
            return page
                .child(line(tokens, t("tasks.loadFailed")).role("alert"))
                .child(button(
                    tokens,
                    "tasks-retry",
                    "tasks-retry",
                    t("tasks.retry"),
                    |s, _| {
                        if s.route == Route::Tasks && s.tasks.failed {
                            #[cfg(target_arch = "wasm32")]
                            browser::reload(s, false);
                            #[cfg(not(target_arch = "wasm32"))]
                            s.tasks.load(false);
                        }
                    },
                ))
                .child(link(
                    tokens,
                    "diagnostics-link",
                    "diagnostics-link",
                    t("diagnostics.open"),
                    Route::Settings(crate::app_router::SettingsSection::Index),
                ));
        }
        return page.child(
            line(tokens, t("tasks.loading"))
                .role("status")
                .live_region(LiveRegion::Polite)
                .test_id("tasks-loading"),
        );
    };
    let copy = t("tasks.activity.description");
    page = page.child(schedules::view(store, board, tokens));
    page = page.child(
        col()
            .role("region")
            .labelled_by("tasks-activity-heading")
            .test_id("tasks-activity-section")
            .gap(8.)
            .child(heading(
                tokens,
                "tasks-activity-heading",
                t("tasks.activity.title"),
                2,
            ))
            .child(
                line(tokens, copy)
                    .font(description::DESCRIPTION_FONT)
                    .color(description::description_ink(tokens))
                    .min_h(description::host_seat(copy).unwrap_or_default() as f32),
            )
            .child(activity(store, board, tokens)),
    );
    page
}
fn activity(store: &Store, board: &Board, tokens: &Tokens) -> El {
    let mut list = col()
        .key("tasks-activity")
        .test_id("tasks-activity")
        .gap(8.)
        .child(
            line(
                tokens,
                if store.stale {
                    t("tasks.activity.stale")
                } else {
                    ""
                },
            )
            .role("status")
            .test_id("tasks-activity-stale"),
        );
    if store.waiting.is_none() {
        list = list.child(
            line(tokens, t("tasks.activity.waitingUnknown"))
                .role("status")
                .test_id("tasks-activity-waiting-unknown"),
        );
    }
    if board.jobs.is_empty() {
        return list.child(line(tokens, t("tasks.jobs.empty")).test_id("tasks-jobs-empty"));
    }
    if let Some(banner) = &store.banner {
        list = list.child(line(tokens, banner).role("alert")).child(button(
            tokens,
            "tasks-dismiss",
            "tasks-dismiss",
            t("chat.dismiss"),
            |s, _| s.tasks.banner = None,
        ));
    }
    if !store.notice.is_empty() {
        list = list.child(line(tokens, &store.notice).a11y_hidden());
    }
    for (i, jobs) in board.groups(store.waiting.as_ref()).into_iter().enumerate() {
        if jobs.is_empty() {
            continue;
        }
        let name = group_name(i);
        let heading_id = format!("tasks-activity-{name}");
        let mut rows = col()
            .key(format!("tasks-activity-group-{name}"))
            .gap(8.)
            .role("list")
            .test_id(format!("tasks-activity-group-{name}"));
        for job in &jobs {
            rows = rows.child(job_row(store, board, job, i == 0, tokens));
        }
        list = list.child(
            col()
                .key(format!("tasks-activity-region-{name}"))
                .gap(8.)
                .role("region")
                .labelled_by(heading_id.clone())
                .child(heading(tokens, &heading_id, &group_title(i, jobs.len()), 3))
                .child(rows),
        );
    }
    list
}
fn chat(id: &str) -> Route {
    Route::Chat {
        session_id: id.into(),
        message_id: None,
    }
}
fn job_row(store: &Store, board: &Board, job: &Job, waiting: bool, tokens: &Tokens) -> El {
    let label = board.label(job);
    let id = &job.id;
    let expanded = store.expanded.as_ref() == Some(id);
    let detail = key("detail", id);
    let target = id.clone();
    let toggle = button(
        tokens,
        "tasks-activity-toggle",
        &key("toggle", id),
        &format!("{} {label}", if expanded { "▴" } else { "▾" }),
        move |s, _| {
            let store = &mut s.tasks;
            store.expanded = (store.expanded.as_ref() != Some(&target)).then(|| target.clone());
            store.confirming = None;
        },
    )
    .expanded(expanded)
    .controls(detail.clone())
    .label(titled("tasks.activity.toggle", &label));
    let mut row = col()
        .key(key("job", id))
        .role("listitem")
        .test_id("tasks-job")
        .gap(4.)
        .px(12.)
        .py(12.)
        .fill(tokens.bg_surface())
        .border(1., tokens.border_subtle())
        .radius(tokens.radius_sm())
        .child(toggle)
        .child(line(tokens, job.status_label()).test_id("tasks-job-status"));
    if let Some(own) = job.own() {
        row = row.child(link(
            tokens,
            "tasks-job-session",
            &key("session", id),
            &titled("tasks.activity.openConversation", board.title(own)),
            chat(own),
        ));
    }
    if !expanded {
        return row;
    }
    let mut body = col().gap(8.).key(detail).test_id("tasks-activity-detail");
    for (epoch, k) in [
        (job.started, "tasks.jobs.started"),
        (job.finished, "tasks.jobs.finished"),
    ] {
        if let Some(epoch) = epoch {
            body = body.child(line(tokens, dated(k, epoch)));
        }
    }
    if let Some(parent) = job
        .own()
        .and_then(|own| board.session(own))
        .and_then(|s| s.parent.as_deref())
        .filter(|p| !matches!(*p, "." | ".."))
    {
        let title = board.title(parent);
        body = body
            .child(line(tokens, titled("tasks.activity.parent", title)))
            .child(link(
                tokens,
                "tasks-activity-parent",
                &key("parent", id),
                &titled("tasks.activity.openParent", title),
                chat(parent),
            ));
    }
    match job.status.as_str() {
        "completed" => {
            body = body.child(
                line(tokens, t("tasks.activity.unverified"))
                    .test_id("tasks-activity-unverified")
                    .role("status"),
            )
        }
        "error" | "cancelled" => {
            body = body.child(line(tokens, t("tasks.activity.errorInConversation")))
        }
        _ => {}
    }
    if waiting {
        body = body
            .child(line(tokens, t("tasks.activity.waitingApproval")))
            .child(
                link(
                    tokens,
                    "tasks-activity-approvals",
                    &key("approvals", id),
                    t("tasks.activity.openApprovals"),
                    Route::Approvals,
                )
                .label(titled("tasks.activity.openApprovalsFor", &label)),
            );
    }
    if let Some(child) = job.steer() {
        body = body.child(controls(store, id, child, &label, tokens));
    }
    row.child(body)
}
fn controls(store: &Store, id: &str, child: &str, label: &str, tokens: &Tokens) -> El {
    let mut body = col().key(key("controls", id)).gap(4.);
    let target = id.to_owned();
    if store.confirming.as_deref() == Some(id) {
        body = body
            .child(
                line(tokens, titled("tasks.activity.stopNote", label))
                    .test_id("tasks-activity-stop-note"),
            )
            .child(submit(tokens, id, child, label, true, store.busy))
            .child(button(
                tokens,
                "tasks-activity-stop-cancel",
                &key("stop-cancel", id),
                &titled("tasks.activity.stopCancel", label),
                move |s, tx| {
                    s.tasks.confirming = None;
                    tx.focus(key("stop", &target), false);
                },
            ));
    } else {
        body = body.child(
            button(
                tokens,
                "tasks-activity-stop",
                &key("stop", id),
                &titled("tasks.activity.stop", label),
                move |s, tx| {
                    if !s.tasks.busy && s.tasks.expanded.as_ref() == Some(&target) {
                        s.tasks.confirming = Some(target.clone());
                        tx.focus(key("stop-cancel", &target), false);
                    }
                },
            )
            .disabled(store.busy)
            .focusable(!store.busy),
        );
    }
    let empty = TextEdit::new("");
    let edit = store.drafts.get(id).unwrap_or(&empty);
    let name = titled("tasks.activity.redirectLabel", label);
    let target = id.to_owned();
    let changed = target.clone();
    let field = rune_kit::TextArea::new(edit)
        .label(name.clone())
        .width(None)
        .rows(2)
        .return_inserts_newline(true)
        .on_edit(move |s: &mut AppState| s.tasks.drafts.entry(target.clone()).or_default())
        .on_change(move |s: &mut AppState, _| {
            if let Some(edit) = s.tasks.drafts.get_mut(&changed) {
                limit(edit);
            }
        })
        .build(&crate::kit_adapter::kit_from_tokens(tokens))
        .key(key("redirect", id))
        .test_id("tasks-activity-redirect")
        .w_full();
    body.child(line(tokens, name)).child(field).child(submit(
        tokens,
        id,
        child,
        label,
        false,
        store.busy || edit.text.trim().is_empty(),
    ))
}
pub(super) fn limit(edit: &mut TextEdit) {
    let mut units = 0;
    for (i, c) in edit.text.char_indices() {
        units += c.len_utf16();
        if units > 4000 {
            *edit = TextEdit::new(edit.text[..i].to_owned());
            break;
        }
    }
}
fn submit(tokens: &Tokens, id: &str, child: &str, label: &str, stop: bool, disabled: bool) -> El {
    let (part, message) = if stop {
        ("stop-confirm", "tasks.activity.stopConfirm")
    } else {
        ("redirect-send", "tasks.activity.redirectSend")
    };
    let target = id.to_owned();
    let child = child.to_owned();
    button(
        tokens,
        &format!("tasks-activity-{part}"),
        &key(part, id),
        &titled(message, label),
        move |s, tx| {
            if s.route == Route::Tasks
                && let Some(action) = s.tasks.begin(&target, &child, stop)
            {
                tx.focus(NOTICE, false);
                #[cfg(target_arch = "wasm32")]
                browser::steer(s, action);
                #[cfg(not(target_arch = "wasm32"))]
                let _ = action;
            }
        },
    )
    .disabled(disabled)
    .focusable(!disabled)
}
