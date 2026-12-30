//! `/agent/:companionId` page states + header cluster (`CompanionPage`,
//! `CompanionHeader`, `CompanionActivityControl`): resolve from the shared
//! history companions read, then run the native chat on the resolved
//! session under the companion header. Unknown/failed resolution never
//! fabricates a conversation.
use super::model::*;
use super::sprite::sprite;
use super::*;
use crate::components::{
    button::{ButtonVariant, button, link},
    spinner::{SpinnerSize, spinner},
};
use crate::kit_adapter::kit_from_tokens;
use rune::{Cx, LiveRegion, TextStyle, col, row, text};
use rune_kit::ControlSize;

mod more;

const BODY: TextStyle = TextStyle::new(14., 400.).lh(20.);
const SMALL: TextStyle = TextStyle::new(12., 400.).lh(17.);

/// Persistent shell announcer (route-exclusive chain in `history/view`).
pub(crate) fn status(s: &AppState, tokens: &Tokens) -> El {
    // One announcer for the route: transient palette copy feedback first
    // (it clears on the next palette visit), then dictation state, then
    // the companion's own announcement.
    text(match s.palette.notice {
        Some(key) => t(key).to_owned(),
        None => crate::chat_screen::dictation::announcement(s)
            .unwrap_or_else(|| s.companion.announcement.clone()),
    })
    .key("companion-announcer")
    .test_id("companion-announcer")
    .role("status")
    .live_region(LiveRegion::Polite)
    .focusable(true)
    .tab_index(-1)
    .absolute(0., 0.)
    .size(2., 2.)
    .color(tokens.bg_app())
}

pub(crate) fn view(s: &AppState, cx: &mut Cx<AppState>) -> El {
    let tokens = Tokens::resolve(s.dark(cx.system_dark()));
    let kit = kit_from_tokens(&tokens);
    if s.history.pending {
        return col()
            .key("companion-page-loading")
            .test_id("companion-page-loading")
            .role("status")
            .w_full()
            .h_full()
            .center()
            .gap(12.)
            .child(spinner(
                &tokens,
                &kit,
                SpinnerSize::Medium,
                "companion-page-spinner",
                false,
            ))
            .child(
                text(t("companion.page.loading"))
                    .wrap_anywhere()
                    .font(BODY)
                    .color(tokens.text_muted()),
            );
    }
    let Route::Companion(id) = &s.route else {
        return crate::chat_screen::view(s, cx);
    };
    if s.history.companions_failed {
        return col()
            .key("companion-page-failed")
            .test_id("companion-page-failed")
            .role("alert")
            .w_full()
            .h_full()
            .center()
            .gap(12.)
            .padding(24.)
            .child(
                text(t("companion.page.loadFailed"))
                    .wrap_anywhere()
                    .font(BODY)
                    .color(tokens.danger()),
            )
            .child(
                button(
                    &tokens,
                    &kit,
                    ButtonVariant::Primary,
                    ControlSize::Small,
                    t("companion.entry.retry"),
                    "companion-page-retry",
                    false,
                    false,
                    |s: &mut AppState, _: &mut Tx| crate::history::reload(s),
                )
                .test_id("companion-page-retry"),
            );
    }
    let Some(record) = s.history.companion(id) else {
        return col()
            .key("companion-page-missing")
            .test_id("companion-page-missing")
            .w_full()
            .h_full()
            .center()
            .gap(12.)
            .padding(24.)
            .child(
                text(t("companion.page.notFound"))
                    .key("companion-page-missing-heading")
                    .role("heading")
                    .level(1)
                    .focusable(true)
                    .tab_index(-1)
                    .wrap_anywhere()
                    .font(TextStyle::new(20., 600.).lh(30.))
                    .color(tokens.text_primary()),
            )
            .child(
                text(t("companion.page.notFoundBody"))
                    .wrap_anywhere()
                    .font(BODY)
                    .color(tokens.text_muted()),
            )
            .child(
                link(
                    &tokens,
                    &kit,
                    ButtonVariant::Primary,
                    ControlSize::Small,
                    t("companion.page.backHome"),
                    "/",
                    "companion-page-home",
                    false,
                    None::<fn(&mut AppState, &mut Tx)>,
                )
                .test_id("companion-page-home"),
            );
    };
    col()
        .key("companion-screen")
        .test_id("companion-screen")
        .w_full()
        .h_full()
        .min_h(0.)
        .child(header(s, &tokens, cx.window_size().0, record))
        .child(crate::chat_screen::view(s, cx))
}

fn hint(tokens: &Tokens, key: &str, value: &str) -> El {
    text(value.to_owned())
        .key(key.to_owned())
        .size(2., 2.)
        .color(tokens.bg_app())
}

fn icon_button(
    tokens: &Tokens,
    key: &str,
    glyph: &str,
    label: String,
    aria_disabled: bool,
    described_by: Option<&str>,
    press: impl Fn(&mut AppState, &mut Tx) + 'static,
) -> El {
    let mut button = row()
        .key(key)
        .test_id(key)
        .role("button")
        .label(label)
        .focusable(true)
        .press_on_return()
        .on_press(press)
        .size(44., 44.)
        .center()
        .radius(tokens.radius_md())
        .hover_fill(tokens.bg_hover());
    if aria_disabled {
        button = button.aria_disabled(true);
    }
    if let Some(hint_key) = described_by {
        button = button.described_by(hint_key.to_owned());
    }
    button.child(
        text(glyph.to_owned())
            .font(BODY)
            .color(tokens.text_secondary()),
    )
}

fn header(s: &AppState, tokens: &Tokens, width: f32, record: &CompanionRecord) -> El {
    let id = record.id.clone();
    let name = record.display_name.clone();
    let profile_open = s.companion.panel == Panel::Profile
        && s.companion.profile_for.as_deref() == Some(id.as_str());
    let profile_button = row()
        .key("companion-header-profile")
        .test_id("companion-header-profile")
        .role("button")
        .label(name.clone())
        .focusable(true)
        .press_on_return()
        .expanded(profile_open)
        .on_press({
            let id = id.clone();
            move |s: &mut AppState, tx: &mut Tx| {
                if s.companion.panel == Panel::Profile
                    && s.companion.profile_for.as_deref() == Some(id.as_str())
                {
                    super::profile::close_panel(s, tx, true);
                } else {
                    s.companion.panel = Panel::Profile;
                    super::profile::open(s, tx, &id, true, "companion-header-profile");
                }
            }
        })
        .center_y()
        .gap(8.)
        .px(8.)
        .py(6.)
        .radius(tokens.radius_md())
        .hover_fill(tokens.bg_hover())
        .min_w(0.)
        .child(sprite(s, record.pet_id.as_deref(), PetState::Idle, 22.))
        .child(
            text(name.clone())
                .min_w(0.)
                .truncate()
                .font(TextStyle::new(14., 500.).lh(20.))
                .color(tokens.text_primary()),
        );
    let wide = width >= 640.;
    let profile_wrap = col()
        .key("companion-header-profile-wrap")
        .min_w(0.)
        .child(profile_button);
    let call = icon_button(
        tokens,
        "companion-header-call",
        "☎",
        t("companion.header.call").to_owned(),
        true,
        Some("companion-header-call-hint"),
        |_: &mut AppState, _: &mut Tx| {},
    );
    let activity_wrap = more::activity_control(s, tokens, record);
    let customise = icon_button(
        tokens,
        "companion-header-customise",
        "⚙",
        t("companion.customise.title").to_owned(),
        false,
        None,
        {
            let id = id.clone();
            move |s: &mut AppState, tx: &mut Tx| {
                super::dialogs::open_pet(s, tx, &id, "companion-header-customise")
            }
        },
    );
    let more_wrap = more::more_control(s, tokens, record);
    let mut bar = row()
        .key("companion-header")
        .test_id("companion-header")
        .w_full()
        .gap(8.)
        .center_y()
        .px(12.)
        .py(6.);
    // Balance the four 44px actions and their three 4px gaps on wide screens.
    if wide {
        bar = bar.child(rune::el().w(188.).a11y_hidden());
    }
    bar = bar.child(el_spacer("companion-header-spacer-left"))
        .child(profile_wrap)
        .child(el_spacer("companion-header-spacer-right"))
        .child(
            row()
                .key("companion-header-actions")
                .gap(4.)
                .center_y()
                .child(call)
                .child(activity_wrap)
                .child(customise)
                .child(more_wrap),
        )
        .child(hint(
            tokens,
            "companion-header-call-hint",
            t("companion.header.callUnavailable"),
        ).absolute(0., 0.));
    if profile_open {
        let content = width - if width >= tokens.number("breakpoint-lg") { 288. } else { 0. };
        let left = if wide { ((content - 288.) / 2.).max(0.) } else { 12. };
        bar = bar.child(super::profile::view(s, tokens, record).absolute(left, 52.));
    }
    bar
}

fn el_spacer(key: &str) -> El {
    use rune::el;
    el().key(key.to_owned()).grow(1.).min_w(0.).a11y_hidden()
}
