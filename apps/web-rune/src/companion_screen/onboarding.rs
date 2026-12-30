//! First-run onboarding dialog (`CompanionOnboarding`): intro → name →
//! optional apps (only when `/api/info` reports apps available) → finish,
//! where created with the chosen/default name and navigated to the new
//! Companion's conversation.
use super::model::*;
use super::sprite::sprite;
use super::*;
use crate::components::{
    button::{ButtonVariant, button},
    text_input::text_input,
};
use rune::{LiveRegion, TextStyle, col, row, text};
use rune_kit::ControlSize;

const BODY: TextStyle = TextStyle::new(14., 400.).lh(20.);
const SMALL: TextStyle = TextStyle::new(12., 400.).lh(17.);
const COPY_KEYS: [(&str, &str); 3] = [
    (
        "companion.onboarding.intro.title",
        "companion.onboarding.intro.body",
    ),
    (
        "companion.onboarding.apps.title",
        "companion.onboarding.apps.body",
    ),
    (
        "companion.onboarding.finish.title",
        "companion.onboarding.finish.body",
    ),
];

pub(super) fn open(s: &mut AppState, tx: &mut Tx) {
    s.companion.onboarding_open = true;
    s.companion.onboarding_return = Some("companion-onboarding-start".to_owned());
    s.companion.onboarding_step = Step::Intro;
    s.companion.onboarding_name = TextEdit::default();
    s.companion.onboarding_ticket = None;
    s.companion.onboarding_error = false;
    tx.focus("companion-onboarding-close", false);
}

/// Tx-free close for the Kit dialog's on_close (Escape / kit close button).
pub(super) fn close_quiet(s: &mut AppState) {
    if s.companion.onboarding_ticket.is_some() {
        return;
    }
    s.companion.onboarding_open = false;
}

fn close(s: &mut AppState, tx: &mut Tx) {
    if s.companion.onboarding_ticket.is_some() {
        return;
    }
    let target = s.companion.onboarding_return.take();
    s.companion.onboarding_open = false;
    restore(tx, &target, &["companion-onboarding-close"]);
}

fn steps(s: &AppState) -> Vec<Step> {
    if s.companion.apps_available == Some(true) {
        vec![Step::Intro, Step::NameStep, Step::Apps, Step::Finish]
    } else {
        vec![Step::Intro, Step::NameStep, Step::Finish]
    }
}

fn chosen_name(s: &AppState) -> String {
    let trimmed = s.companion.onboarding_name.text.trim();
    if trimmed.is_empty() {
        t("companion.name").to_owned()
    } else {
        truncate_utf16(trimmed, NAME_MAX_UTF16)
    }
}

fn finish(s: &mut AppState) {
    if s.companion.onboarding_ticket.is_some() {
        return;
    }
    let name = chosen_name(s);
    let seq = s.companion.next_seq();
    let visit = s.companion.visit;
    let ticket = OnboardTicket {
        visit,
        seq,
        name: name.clone(),
    };
    s.companion.onboarding_error = false;
    s.companion.onboarding_ticket = Some(ticket);
    let stored = s.companion.onboarding_ticket.as_ref().unwrap();
    browser::send(
        s,
        FetchJob::Onboard {
            ticket: OnboardTicket {
                visit: stored.visit,
                seq: stored.seq,
                name: stored.name.clone(),
            },
            request: create_request(&stored.name, None),
        },
    );
}

pub(super) fn dialog(s: &AppState, tokens: &Tokens, kit: &rune_kit::Kit, layer: &mut Vec<El>) {
    let pending = s.companion.onboarding_ticket.is_some();
    let steps = steps(s);
    let step = s.companion.onboarding_step;
    let index = steps
        .iter()
        .position(|candidate| *candidate == step)
        .unwrap_or(0);
    let chosen = chosen_name(s);
    let mut content = col()
        .key("companion-onboarding")
        .test_id("companion-onboarding")
        .role("dialog")
        .label(t("companion.onboarding.title").to_owned())
        .w_full()
        .gap(12.);
    content = content.child(
        row()
            .key("companion-onboarding-head")
            .w_full()
            .gap(8.)
            .center_y()
            .child(
                col()
                    .key("companion-onboarding-headcol")
                    .min_w(0.)
                    .grow(1.)
                    .child(
                        text(t("companion.onboarding.title"))
                            .role("heading")
                            .level(2)
                            .wrap_anywhere()
                            .font(TextStyle::new(18., 600.).lh(26.))
                            .color(tokens.text_primary()),
                    )
                    .child(
                        text(fmt(
                            "companion.onboarding.step",
                            &[
                                ("current", Arg::Int((index + 1) as i64)),
                                ("total", Arg::Int(steps.len() as i64)),
                            ],
                        ))
                        .key("companion-onboarding-step")
                        .test_id("companion-onboarding-step")
                        .role("status")
                        .live_region(LiveRegion::Polite)
                        .wrap_anywhere()
                        .font(SMALL)
                        .color(tokens.text_muted()),
                    ),
            )
            .child(
                button(
                    tokens,
                    kit,
                    ButtonVariant::Ghost,
                    ControlSize::Small,
                    t("companion.onboarding.close"),
                    "companion-onboarding-close",
                    pending,
                    false,
                    |s: &mut AppState, tx: &mut Tx| close(s, tx),
                )
                .test_id("companion-onboarding-close"),
            ),
    );
    content = match step {
        Step::NameStep => content.child(name_step(s, tokens, kit, pending)),
        Step::Intro => content.child(copy_step(tokens, 0, None, false)),
        Step::Apps => content.child(copy_step_apps(s, tokens, kit)),
        Step::Finish => content.child(copy_step(tokens, 2, Some(&chosen), false)),
    };
    if s.companion.onboarding_error {
        content = content.child(
            text(t("companion.onboarding.createFailed"))
                .key("companion-onboarding-error")
                .test_id("companion-onboarding-error")
                .role("alert")
                .wrap_anywhere()
                .font(BODY)
                .color(tokens.danger()),
        );
    }
    let mut actions = row()
        .key("companion-onboarding-actions")
        .w_full()
        .gap(8.)
        .justify_end()
        .flex_wrap();
    if step == Step::Intro {
        actions = actions.child(
            button(
                tokens,
                kit,
                ButtonVariant::Ghost,
                ControlSize::Small,
                t("companion.onboarding.skipSetup"),
                "companion-onboarding-skip-setup",
                pending,
                false,
                |s: &mut AppState, _: &mut Tx| s.companion.onboarding_step = Step::Finish,
            )
            .test_id("companion-onboarding-skip-setup"),
        );
    } else {
        let previous = steps[index.saturating_sub(1)];
        actions = actions.child(
            button(
                tokens,
                kit,
                ButtonVariant::Ghost,
                ControlSize::Small,
                t("companion.onboarding.back"),
                "companion-onboarding-back",
                pending,
                false,
                move |s: &mut AppState, _: &mut Tx| s.companion.onboarding_step = previous,
            )
            .test_id("companion-onboarding-back"),
        );
    }
    if matches!(step, Step::NameStep | Step::Apps) {
        let next = steps[(index + 1).min(steps.len() - 1)];
        actions = actions.child(
            button(
                tokens,
                kit,
                ButtonVariant::Ghost,
                ControlSize::Small,
                t("companion.onboarding.skip"),
                "companion-onboarding-skip",
                pending,
                false,
                move |s: &mut AppState, _: &mut Tx| s.companion.onboarding_step = next,
            )
            .test_id("companion-onboarding-skip"),
        );
    }
    if step == Step::Finish {
        actions = actions.child(
            button(
                tokens,
                kit,
                ButtonVariant::Primary,
                ControlSize::Small,
                if pending {
                    t("companion.onboarding.creating")
                } else {
                    t("companion.onboarding.create")
                },
                "companion-onboarding-create",
                pending,
                pending,
                |s: &mut AppState, _: &mut Tx| finish(s),
            )
            .test_id("companion-onboarding-create"),
        );
    } else {
        let next = steps[(index + 1).min(steps.len() - 1)];
        actions = actions.child(
            button(
                tokens,
                kit,
                ButtonVariant::Primary,
                ControlSize::Small,
                t("companion.onboarding.next"),
                "companion-onboarding-next",
                pending,
                false,
                move |s: &mut AppState, _: &mut Tx| s.companion.onboarding_step = next,
            )
            .test_id("companion-onboarding-next"),
        );
    }
    content = content.child(actions);
    crate::components::dialog::dialog(
        tokens,
        kit,
        "companion-onboarding-dialog",
        t("companion.onboarding.title"),
        None,
        t("companion.onboarding.close"),
        true,
        content,
        |s: &mut AppState| close_quiet(s),
        layer,
    );
}

fn name_step(s: &AppState, tokens: &Tokens, kit: &rune_kit::Kit, pending: bool) -> El {
    col()
        .key("companion-onboarding-name")
        .test_id("companion-onboarding-name")
        .w_full()
        .gap(8.)
        .child(
            text(t("companion.onboarding.name.title"))
                .wrap_anywhere()
                .font(TextStyle::new(14., 600.).lh(20.))
                .color(tokens.text_primary()),
        )
        .child(
            text(t("companion.onboarding.name.body"))
                .wrap_anywhere()
                .font(SMALL)
                .color(tokens.text_muted()),
        )
        .child(
            text_input(
                tokens,
                kit,
                &s.companion.onboarding_name,
                "companion-onboarding-name-input",
                t("companion.onboarding.name.title"),
                t("companion.onboarding.name.placeholder"),
                None,
                None,
                pending,
                |s: &mut AppState| &mut s.companion.onboarding_name,
                |_: &mut AppState, _: &mut Tx| {},
                None::<fn(&mut AppState, &mut Tx)>,
            )
            .test_id("companion-onboarding-name-input"),
        )
        .child(
            row()
                .key("companion-onboarding-appearance")
                .w_full()
                .gap(12.)
                .center_y()
                .padding(8.)
                .radius(tokens.radius_md())
                .border(1., tokens.border_subtle())
                .fill(tokens.bg_app())
                .child(sprite(s, None, PetState::Idle, 40.))
                .child(
                    text(t("companion.onboarding.appearance.note"))
                        .wrap_anywhere()
                        .grow(1.)
                        .font(SMALL)
                        .color(tokens.text_muted()),
                ),
        )
}

fn copy_step(tokens: &Tokens, copy_index: usize, chosen: Option<&str>, _apps: bool) -> El {
    let (heading_key, body_key) = COPY_KEYS[copy_index];
    let step_word = ["intro", "apps", "finish"][copy_index];
    let mut body = col()
        .key(format!("companion-onboarding-{step_word}"))
        .test_id(format!("companion-onboarding-{step_word}"))
        .w_full()
        .gap(4.)
        .child(
            text(t(heading_key))
                .wrap_anywhere()
                .font(TextStyle::new(14., 600.).lh(20.))
                .color(tokens.text_primary()),
        )
        .child(
            text(t(body_key))
                .wrap_anywhere()
                .font(BODY)
                .color(tokens.text_secondary()),
        );
    if let Some(chosen) = chosen {
        body = body.child(
            text(fmt(
                "companion.onboarding.finish.named",
                &[("name", name_arg(chosen))],
            ))
            .key("companion-onboarding-summary")
            .test_id("companion-onboarding-summary")
            .wrap_anywhere()
            .font(TextStyle::new(14., 600.).lh(20.))
            .color(tokens.text_primary()),
        );
    }
    body
}

fn copy_step_apps(s: &AppState, tokens: &Tokens, kit: &rune_kit::Kit) -> El {
    let mut body = copy_step(tokens, 1, None, true);
    if s.companion.apps_available == Some(true) {
        body = body.child(
            button(
                tokens,
                kit,
                ButtonVariant::Ghost,
                ControlSize::Small,
                t("companion.onboarding.apps.open"),
                "companion-onboarding-apps-link",
                false,
                false,
                |s: &mut AppState, tx: &mut Tx| {
                    s.companion.onboarding_open = false;
                    s.companion.onboarding_return = None;
                    crate::history::navigate(s, tx, Route::Apps);
                },
            )
            .test_id("companion-onboarding-apps-link"),
        );
    }
    body
}
