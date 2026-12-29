//! Stop/redirect controls for one activity row (`ActivitySteerControls`).
use super::*;
use crate::components::{
    button::{ButtonVariant, button},
    textarea::textarea,
};
use rune::{KeyEvent, Tx, col, row, text};
use rune_kit::ControlSize;

/// Escape from a focused steer control dismisses the activity popover
/// (target-level preview: Kit buttons/textareas consume Escape before
/// it can bubble to the panel handler) and restores focus to the
/// popover opener — focus was inside the panel by construction.
fn steer_escape(s: &mut AppState, tx: &mut Tx) {
    s.companion.activity_open = false;
    tx.focus("companion-header-activity", false);
}

fn escape_preview() -> impl Fn(&mut AppState, &KeyEvent, &mut Tx) -> bool {
    |s: &mut AppState, ev: &KeyEvent, tx: &mut Tx| {
        if ev.key != rune::Key::Escape {
            return false;
        }
        steer_escape(s, tx);
        true
    }
}

pub(super) fn steer_controls(
    s: &AppState,
    tokens: &Tokens,
    kit: &rune_kit::Kit,
    job: &Job,
    label: &str,
    child: String,
    busy: bool,
) -> El {
    let id = job.id.clone();
    let confirming = s.companion.confirming_stop.as_deref() == Some(id.as_str());
    let draft = s
        .companion
        .steer_drafts
        .get(&id)
        .map(|edit| edit.text.clone())
        .unwrap_or_default();
    let trimmed = draft.trim();
    let overlong = utf16_len(&draft) > REDIRECT_MAX_UTF16;
    let mut controls = col()
        .key(format!("tasks-activity-steer-{id}"))
        .w_full()
        .gap(8.);
    if confirming {
        controls = controls
            .child(
                text(fmt(
                    "tasks.activity.stopNote",
                    &[("title", Arg::Text(label))],
                ))
                .key(format!("tasks-activity-stop-note-{id}"))
                .test_id("tasks-activity-stop-note")
                .wrap_anywhere()
                .font(BODY)
                .color(tokens.text_secondary()),
            )
            .child(
                row()
                    .key(format!("tasks-activity-stop-row-{id}"))
                    .gap(8.)
                    .flex_wrap()
                    .child(
                        button(
                            tokens,
                            kit,
                            ButtonVariant::Danger,
                            ControlSize::Small,
                            fmt("tasks.activity.stopConfirm", &[("title", Arg::Text(label))]),
                            confirm_key(&id),
                            busy,
                            false,
                            {
                                let (id, child, label) =
                                    (id.clone(), child.clone(), label.to_owned());
                                move |s: &mut AppState, _: &mut Tx| {
                                    let seq = s.companion.next_seq();
                                    let visit = s.companion.visit;
                                    begin_steer(
                                        s,
                                        SteerTicket {
                                            visit,
                                            seq,
                                            job: id.clone(),
                                            child: child.clone(),
                                            stop: true,
                                            draft: None,
                                            label: label.clone(),
                                        },
                                    );
                                }
                            },
                        )
                        .test_id("tasks-activity-stop-confirm")
                        .on_key_preview(escape_preview()),
                    )
                    .child(
                        button(
                            tokens,
                            kit,
                            ButtonVariant::Ghost,
                            ControlSize::Small,
                            t("tasks.activity.stopCancel"),
                            format!("tasks-activity-stop-cancel-{id}"),
                            busy,
                            false,
                            {
                                let id = id.clone();
                                move |s: &mut AppState, tx: &mut Tx| {
                                    s.companion.confirming_stop = None;
                                    tx.focus(stop_key(&id), false);
                                }
                            },
                        )
                        .test_id("tasks-activity-stop-cancel")
                        .on_key_preview(escape_preview()),
                    ),
            );
    } else {
        controls = controls.child(
            row()
                .key(format!("tasks-activity-stop-row-{id}"))
                .gap(8.)
                .child(
                    button(
                        tokens,
                        kit,
                        ButtonVariant::Ghost,
                        ControlSize::Small,
                        fmt("tasks.activity.stop", &[("title", Arg::Text(label))]),
                        stop_key(&id),
                        busy,
                        false,
                        {
                            let id = id.clone();
                            move |s: &mut AppState, tx: &mut Tx| {
                                s.companion.confirming_stop = Some(id.clone());
                                tx.focus(format!("tasks-activity-stop-cancel-{id}"), false);
                            }
                        },
                    )
                    .test_id("tasks-activity-stop")
                    .on_key_preview(escape_preview()),
                ),
        );
    }
    let edit_id = id.clone();
    let draft_edit = s
        .companion
        .steer_drafts
        .get(&id)
        .cloned()
        .unwrap_or_default();
    let redirect = textarea(
        tokens,
        kit,
        &draft_edit,
        fmt(
            "tasks.activity.redirectLabel",
            &[("title", Arg::Text(label))],
        ),
        None,
        None,
        2,
        redirect_key(&id),
        busy,
        move |s: &mut AppState| s.companion.steer_drafts.entry(edit_id.clone()).or_default(),
        |_: &mut AppState, _: &mut Tx| {},
    )
    .test_id("tasks-activity-redirect")
    .on_key_preview(escape_preview());
    controls = controls.child(redirect).child(
        button(
            tokens,
            kit,
            ButtonVariant::Primary,
            ControlSize::Small,
            fmt(
                "tasks.activity.redirectSend",
                &[("title", Arg::Text(label))],
            ),
            send_key(&id),
            busy || trimmed.is_empty() || overlong,
            false,
            {
                let (id, child, label) = (id.clone(), child.clone(), label.to_owned());
                move |s: &mut AppState, _: &mut Tx| {
                    let text = s
                        .companion
                        .steer_drafts
                        .get(&id)
                        .map(|e| e.text.trim().to_owned())
                        .unwrap_or_default();
                    if text.is_empty() || utf16_len(&text) > REDIRECT_MAX_UTF16 {
                        return;
                    }
                    let seq = s.companion.next_seq();
                    let visit = s.companion.visit;
                    begin_steer(
                        s,
                        SteerTicket {
                            visit,
                            seq,
                            job: id.clone(),
                            child: child.clone(),
                            stop: false,
                            draft: Some(text),
                            label: label.clone(),
                        },
                    );
                }
            },
        )
        .test_id("tasks-activity-redirect-send")
        .on_key_preview(escape_preview()),
    );
    controls
}
