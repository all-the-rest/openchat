//! Read-only transcript view for `/shared/:token`, porting the three
//! branches of React `SharedChatPage.tsx` (loading / unavailable / ready)
//! onto the native token styles. Message bodies render as plain wrapped
//! text — the same slice-1 treatment as the native chat transcript
//! (`chat_screen` view: no Markdown engine yet), so links, images and code
//! fences stay inert text here rather than the React renderer's clickable
//! anchors (`target=_blank rel=noopener noreferrer`) or embedded media.
//! There is deliberately no composer, input, or edit/delete/share action in
//! any branch.

use super::{Phase, State};
use crate::{
    app::AppState,
    i18n,
    islands::{
        shared_chat_readonly_note_copy as note_copy, shared_chat_unknown_body_copy as unknown_copy,
    },
    kit_adapter::kit_from_tokens,
    theme::Tokens,
};
use rune::{Cx, El, LiveRegion, ScrollSpec, TextStyle, col, el, text};
use rune_kit::ControlSize;

use crate::components::button::{ButtonVariant, button};

/// React `text-xl font-semibold` (20pt/600, 28pt line height).
const HEADING_FONT: TextStyle = TextStyle::new(20.0, 600.0).lh(28.0);
/// React `text-xs font-semibold` role label (13pt/600, 17pt line height).
const ROLE_FONT: TextStyle = TextStyle::new(13.0, 600.0).lh(17.0);

fn t(key: &str) -> &'static str {
    i18n::text(i18n::key(key))
}

/// The one live region on this public route (`role="status"`, polite). The
/// protected palette shell mounts nothing here (`palette::protected` is
/// false for shared routes and its shell passes the page through), and the
/// history shell is not mounted either, so this persistent announcer — 2pt
/// and background-colored like the worktrees/palette status nodes — is the
/// sole region in every state tree.
fn announcer(state: &State) -> El {
    let label = match &state.phase {
        Phase::Loading => t("share.loading"),
        Phase::Unknown => t("share.unknownTitle"),
        Phase::Failed => t("share.loadFailed"),
        Phase::Ready(_) => "",
    };
    text(label.to_owned())
        .key("shared-status")
        .role("status")
        .live_region(LiveRegion::Polite)
        .absolute(0.0, 0.0)
        .size(2.0, 2.0)
}

fn heading(key: &str, label: &str, tokens: &Tokens) -> El {
    text(label.to_owned())
        .key(key.to_owned())
        .role("heading")
        .level(1)
        .wrap_anywhere()
        .w_full()
        .font(HEADING_FONT)
        .color(tokens.text_primary())
}

fn unavailable(state: &State, tokens: &Tokens, kit: &rune_kit::Kit) -> El {
    match &state.phase {
        Phase::Unknown => col()
            .key("shared-unavailable-body")
            .w_full()
            .gap(8.0)
            .child(heading("shared-unavailable-title", t("share.unknownTitle"), tokens))
            .child(
                text(t("share.unknownBody").to_owned())
                    .key("shared-unknown-body")
                    .wrap_anywhere()
                    .w_full()
                    .font(unknown_copy::BODY_FONT)
                    .color(unknown_copy::body_ink(tokens)),
            ),
        Phase::Failed => col()
            .key("shared-failed-body")
            .w_full()
            .gap(16.0)
            .child(heading("shared-unavailable-title", t("share.loadFailed"), tokens))
            .child(
                button(
                    tokens,
                    kit,
                    ButtonVariant::Ghost,
                    ControlSize::Small,
                    t("share.retry"),
                    "shared-retry",
                    false,
                    false,
                    super::retry,
                ),
            ),
        _ => col().key("shared-unavailable-body").w_full(),
    }
}

fn ready(app: &AppState, tokens: &Tokens) -> El {
    let Phase::Ready(chat) = &app.shared.phase else {
        return col().key("shared-ready-body").w_full();
    };
    let date = super::browser::date(chat.expires_at, i18n::active_locale());
    let expiry = i18n::format(
        i18n::key("share.expiresNote"),
        &[("date", i18n::Arg::Text(&date))],
    );
    let mut messages = col()
        .key("shared-message-list")
        .w_full()
        .gap(24.0)
        .mt(24.0);
    for message in &chat.messages {
        messages = messages.child(
            col()
                .key(format!("shared-message-{}", message.id))
                .test_id(format!("shared-message-{}", message.id))
                .w_full()
                .gap(4.0)
                .child(
                    text(t(if message.role == super::model::Role::User {
                        "share.roleUser"
                    } else {
                        "share.roleAssistant"
                    })
                    .to_owned())
                    .key(format!("shared-message-label-{}", message.id))
                    .wrap_anywhere()
                    .w_full()
                    .font(ROLE_FONT)
                    .color(tokens.text_secondary()),
                )
                .child(
                    text(message.text.clone())
                        .key(format!("shared-message-text-{}", message.id))
                        .wrap_anywhere()
                        .w_full()
                        .font(unknown_copy::BODY_FONT)
                        .color(tokens.text_primary()),
                ),
        );
    }
    col()
        .key("shared-ready-body")
        .w_full()
        .child(
            col()
                .key("shared-header")
                .w_full()
                .gap(4.0)
                .pb(16.0)
                .child(heading("shared-title", &chat.title, tokens))
                .child(
                    text(expiry)
                        .key("shared-expiry")
                        .test_id("shared-chat-expiry")
                        .wrap_anywhere()
                        .w_full()
                        .font(note_copy::NOTE_FONT)
                        .color(note_copy::note_ink(tokens)),
                )
                .child(
                    text(t("share.readOnly").to_owned())
                        .key("shared-note")
                        .wrap_anywhere()
                        .w_full()
                        .font(note_copy::NOTE_FONT)
                        .color(note_copy::note_ink(tokens)),
                ),
        )
        .child(el().key("shared-header-rule").w_full().h(1.0).fill(tokens.border_subtle()))
        .child(messages)
}

pub(crate) fn view(app: &AppState, cx: &mut Cx<AppState>) -> El {
    let tokens = Tokens::resolve(app.dark(cx.system_dark()));
    let kit = kit_from_tokens(tokens);
    let [top, right, bottom, left] = cx.safe_area();
    let state = &app.shared;
    let test_id = match &state.phase {
        Phase::Loading => "shared-chat-loading",
        Phase::Unknown | Phase::Failed => "shared-chat-unavailable",
        Phase::Ready(_) => "shared-chat",
    };
    let body = match &state.phase {
        Phase::Loading => text(t("share.loading").to_owned())
            .key("shared-loading-text")
            .wrap_anywhere()
            .w_full()
            .font(unknown_copy::BODY_FONT)
            .color(unknown_copy::body_ink(&tokens)),
        Phase::Unknown | Phase::Failed => unavailable(state, &tokens, &kit),
        Phase::Ready(_) => ready(app, &tokens),
    };
    col()
        .key("shared-screen")
        .test_id(test_id)
        .w_full()
        .h_full()
        .fill(tokens.bg_app())
        .pt(top)
        .pr(right)
        .pb(bottom)
        .pl(left)
        .child(announcer(state))
        .child(
            col()
                .key("shared-scroll")
                .scroll(ScrollSpec::default())
                .w_full()
                .min_h(0.0)
                .grow(1.0)
                .child(
                    col()
                        .key("shared-content")
                        .w_full()
                        .max_w(768.0)
                        .self_center()
                        .px(16.0)
                        .py(40.0)
                        .child(body),
                ),
        )
}
