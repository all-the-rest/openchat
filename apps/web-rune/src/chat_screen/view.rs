//! Transcript view: plain-text paragraphs and a bounded static Markdown subset.
//! Every string is in the a11y
//! tree (role labels are visible small headings rather than sr-only text),
//! and a deep-linked message is focusable at `tab_index(-1)` so the
//! focus-once settle in `chat_screen` can land on it.

use super::*;
use crate::components::button::{ButtonVariant, button};
use crate::i18n;
use crate::kit_adapter::kit_from_tokens;
use crate::theme::Tokens;
use rune::{Cx, El, TextStyle, col, el, row, text};
use rune_kit::ControlSize;

const BODY: TextStyle = TextStyle::new(15., 400.).lh(24.);
const SMALL: TextStyle = TextStyle::new(12., 400.).lh(17.);

fn t(key: &str) -> &'static str {
    i18n::text(i18n::key(key))
}

fn role_label(role: Role) -> &'static str {
    match role {
        Role::User => t("chat.youSaid"),
        Role::Assistant => t("chat.assistantSaid"),
        Role::System => t("memory.actor.system"),
    }
}

fn paragraph(key: String, body: String, tokens: &Tokens, danger: bool) -> El {
    text(body)
        .key(key)
        .wrap_anywhere()
        .w_full()
        .font(BODY)
        .color(if danger {
            tokens.danger()
        } else {
            tokens.text_primary()
        })
}

/// Plain-text rendering of one part for slice 1. Non-text parts stay readable
/// (tool name/output/error, artifact title, the localized unknown line) but
/// claim no card parity with later slices.
fn part_paragraphs(part: &ChatPart, tokens: &Tokens, user: bool) -> Vec<El> {
    let ink = if user {
        tokens.bubble_user_text()
    } else {
        tokens.text_primary()
    };
    let paint = |key: String, body: String, danger: bool, ink| {
        text(body)
            .key(key)
            .wrap_anywhere()
            .w_full()
            .font(BODY)
            .color(if danger { tokens.danger() } else { ink })
    };
    let mut lines: Vec<(String, bool)> = Vec::new();
    match part {
        ChatPart::Text { text, .. } | ChatPart::Reasoning { text, .. } => {
            if !text.is_empty() {
                let body = text.clone();
                return vec![paint(
                    format!("chat-part-{}", part.id()),
                    body,
                    false,
                    if matches!(part, ChatPart::Reasoning { .. }) {
                        tokens.text_secondary()
                    } else {
                        ink
                    },
                )];
            }
        }
        ChatPart::Tool {
            name,
            input,
            output,
            error,
            ..
        } => {
            lines.push((name.clone(), false));
            if let Some(input) = input.as_ref().filter(|s| !s.is_empty()) {
                lines.push((input.clone(), false));
            }
            if let Some(output) = output.as_ref().filter(|s| !s.is_empty()) {
                lines.push((output.clone(), false));
            }
            if let Some(error) = error.as_ref().filter(|s| !s.is_empty()) {
                lines.push((error.clone(), true));
            }
        }
        ChatPart::Error { message, .. } => lines.push((
            if message.is_empty() {
                t("render.errorUnknown").into()
            } else {
                message.clone()
            },
            true,
        )),
        ChatPart::Artifact {
            title, artifact_id, ..
        } => lines.push((
            if title.is_empty() {
                artifact_id.clone()
            } else {
                title.clone()
            },
            false,
        )),
        ChatPart::Unknown { type_name, .. } => lines.push((
            i18n::format(
                i18n::key("render.unknownPart"),
                &[("type", i18n::Arg::Text(type_name))],
            ),
            false,
        )),
    }
    lines
        .into_iter()
        .enumerate()
        .map(|(index, (body, danger))| {
            paint(
                format!("chat-part-{}-{index}", part.id()),
                body,
                danger,
                ink,
            )
        })
        .collect()
}

fn skeleton(tokens: &Tokens) -> El {
    // Mirrors the transcript skeleton island bars (16pt bars, 12pt gaps,
    // 2/3 + 1/2 + 3/5 widths); the bars stay out of the a11y tree and the
    // persistent focusable status carries the announcement.
    let fill = crate::islands::transcript_skeleton::bar_fill(tokens);
    let mut bars = col().key("chat-skeleton").w_full().gap(12.).a11y_hidden();
    for (index, (num, den)) in [(2, 3), (1, 2), (3, 5)].iter().enumerate() {
        let mut bar = row()
            .key(format!("chat-skeleton-bar-{index}"))
            .w_full()
            .h(16.)
            .a11y_hidden()
            .child(
                el().key(format!("chat-skeleton-fill-{index}"))
                    .h(16.)
                    .min_w(0.)
                    .grow(*num as f32)
                    .radius(tokens.radius_sm())
                    .fill(fill)
                    .a11y_hidden(),
            );
        if den > num {
            bar = bar.child(
                el().key(format!("chat-skeleton-rest-{index}"))
                    .h(16.)
                    .min_w(0.)
                    .grow((*den - *num) as f32)
                    .a11y_hidden(),
            );
        }
        bars = bars.child(bar);
    }
    col()
        .key("chat-loading")
        .test_id("chat-loading")
        .w_full()
        .gap(12.)
        .child(bars)
}

pub fn view(state: &AppState, cx: &mut Cx<AppState>) -> El {
    let tokens = Tokens::resolve(state.dark(cx.system_dark()));
    let kit = kit_from_tokens(tokens);
    let s = &state.chat;
    // M4-3 COMPANION PLUMBING: on a companion route the header cluster owns
    // the visible name (React `ChatPage` replaces its whole header), so the
    // transcript heading stays as the invisible h1 + focus target only.
    let companion_name = match &state.route {
        crate::app_router::Route::Companion(id) => state.history.companion(id).map(|c| c.display_name.as_str()),
        _ => None,
    };
    let heading: &str = companion_name
        .or_else(|| {
            state
                .history
                .title(&s.session_id)
                .or(s.title.as_deref())
                .filter(|title| !title.trim().is_empty())
        })
        .unwrap_or_else(|| t("app.route.chat"));
    let mut root = col()
        .key("chat-scroll")
        .scroll(rune::ScrollSpec::default())
        .min_h(0.)
        .grow(1.)
        .w_full()
        .gap(16.)
        .px(16.)
        .py(16.)
        .child(if companion_name.is_some() {
            text(heading.to_owned())
                .key(HEADING)
                .test_id(HEADING)
                .role("heading")
                .level(1)
                .focusable(true)
                .tab_index(-1)
                .size(2., 2.)
                .color(tokens.bg_app())
        } else {
            text(heading.to_owned())
                .key(HEADING)
                .test_id(HEADING)
                .role("heading")
                .level(1)
                .focusable(true)
                .tab_index(-1)
                .wrap_anywhere()
                .font(TextStyle::new(20., 600.).lh(30.))
                .color(tokens.text_primary())
        })
        .child(
            text(t(s.status_key()))
                .color(if s.status == ChatLoadStatus::Error {
                    tokens.danger()
                } else {
                    tokens.text_secondary()
                })
                .wrap_anywhere()
                .w_full()
                .key(STATUS)
                .test_id(STATUS)
                .role("status")
                .focusable(true)
                .tab_index(-1)
                .min_h(20.)
                .font(BODY),
        );
    if let Some(error) = s.action_error {
        root = root.child(
            text(t(error.key()))
                .key("chat-action-error")
                .role("alert")
                .wrap_anywhere()
                .w_full()
                .font(BODY)
                .color(tokens.danger()),
        );
    }
    if s.status == ChatLoadStatus::Ready && s.target_message_id.as_ref()
        .is_some_and(|id| !s.messages.iter().any(|m| &m.id == id)) {
        root = root.child(text(t(if s.next_before.is_some() {
            "chat.historyTargetPending"
        } else { "chat.historyTargetMissing" })).key("chat-history-target-status")
            .role("status").wrap_anywhere().color(tokens.text_secondary()));
    }
    if s.status == ChatLoadStatus::Ready && s.next_before.is_some() {
        root = root.child(
            button(&tokens, &kit, ButtonVariant::Outline, ControlSize::Small,
                t(if s.loading_older() { "chat.historyLoading" } else { "chat.historyOlder" }),
                "chat-history-older", !s.can_load_older(), s.loading_older(), super::pagination::load_older).test_id("chat-history-older"),
        );
        if let Some(error) = s.older_error {
            root = root.child(text(t(error.key())).key("chat-history-error")
                .test_id("chat-history-error").role("alert").color(tokens.danger()));
        }
    }
    root = root.child(match s.status {
        ChatLoadStatus::Loading => skeleton(&tokens),
        ChatLoadStatus::Error => col()
            .key("chat-load-error")
            .test_id("chat-load-error")
            .w_full()
            .gap(8.)
            .child(
                button(
                    &tokens,
                    &kit,
                    ButtonVariant::Outline,
                    ControlSize::Small,
                    t("chat.retry"),
                    RETRY,
                    false,
                    false,
                    retry,
                )
                .test_id(RETRY),
            ),
        ChatLoadStatus::Ready if s.messages.is_empty() => col()
            .key("chat-empty")
            .test_id("chat-empty")
            .w_full()
            .gap(8.)
            .child(
                text(t("landing.heading"))
                    .key("chat-empty-heading")
                    .role("heading")
                    .level(2)
                    .wrap_anywhere()
                    .font(TextStyle::new(20., 600.).lh(30.))
                    .color(tokens.text_primary()),
            )
            .child(paragraph(
                "chat-empty-description".into(),
                t("landing.description").into(),
                &tokens,
                false,
            )),
        ChatLoadStatus::Ready => {
            let mut list = col()
                .key("chat-transcript")
                .test_id("chat-transcript")
                .w_full()
                .gap(24.);
            for message in &s.messages {
                let highlighted = s.target_message_id.as_deref() == Some(message.id.as_str());
                let mut card = col()
                    .key(format!("message-{}", message.id))
                    .test_id(format!("message-{}", message.role.as_str()))
                    .w_full()
                    .gap(4.)
                    .px(8.)
                    .py(4.)
                    .radius(tokens.radius_md());
                if message.role == Role::User {
                    card = card.fill(tokens.bubble_user());
                }
                if highlighted {
                    card = card
                        .border(2., tokens.accent())
                        .focusable(true)
                        .tab_index(-1);
                }
                card = card.child(
                    text(role_label(message.role))
                        .key(format!("message-label-{}", message.id))
                        .role("heading")
                        .level(4)
                        .wrap_anywhere()
                        .w_full()
                        .font(SMALL)
                        .color(if message.role == Role::User {
                            tokens.bubble_user_text()
                        } else {
                            tokens.text_muted()
                        }),
                );
                for part in &message.parts {
                    if let ChatPart::Artifact { artifact_id, title, document, id, .. } = part
                        && let Some(link) = crate::document_editor::part(
                            state, &tokens, id, artifact_id, title, document.as_ref(),
                        )
                    {
                        card = card.child(link);
                        continue;
                    }
                    if let Some(markdown) = super::static_markdown::assistant_part(message, part, &kit) {
                        card = card.child(markdown);
                        continue;
                    }
                    for line in part_paragraphs(part, &tokens, message.role == Role::User) {
                        card = card.child(line);
                    }
                }
                list = list.child(card);
            }
            list
        }
    });
    let mut root = col()
        .key("chat-screen")
        .test_id("chat-screen")
        .w_full()
        .h_full()
        .min_h(0.)
        .child(root);
    if s.status == ChatLoadStatus::Ready {
        root = root.child(
            composer_view::dock(state, &tokens, &kit)
                .shrink_by(0.)
                .px(12.)
                .py(8.),
        );
    }
    // Warm deep-link arrivals (same session, new message id) and cold mounts
    // settle here; after a load, `finish_load` settles the same way. The
    // highlight is consumed at most once per target.
    root.on_mount(|state: &mut AppState, tx: &mut Tx| {
        settle_highlight(state, tx);
    })
}
