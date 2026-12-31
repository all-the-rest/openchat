//! Single accessible notice rows and a caller-composed notice stack.

use rune::{El, IntoPressHandler, TextStyle, col, row, text};
use rune_kit::StateColors;

use crate::{components::button::button, theme::Tokens};

const TITLE_FONT: TextStyle = TextStyle::new(14.0, 600.0).lh(20.0);
const MESSAGE_FONT: TextStyle = TextStyle::new(14.0, 400.0).lh(20.0);

/// Announcement tone. Errors use an assertive alert like
/// `apps/web/src/components/ErrorBanner.tsx`; other notices are polite status
/// messages like `OfflineBanner.tsx` and `HostStatusBanner.tsx`. These are
/// non-modal rows, so none uses `alertdialog`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum NoticeTone {
    Info,
    Success,
    Warning,
    Error,
}

fn colors(kit: &rune_kit::Kit, tone: NoticeTone) -> StateColors {
    match tone {
        NoticeTone::Info => kit.c.info,
        NoticeTone::Success => kit.c.success,
        NoticeTone::Warning => kit.c.warning,
        NoticeTone::Error => kit.c.danger,
    }
}

/// Builds one semantic notice row. All copy and the optional dismiss label are
/// supplied by the caller so they can be localized at the composition site.
pub fn notice<M: 'static>(
    _tokens: &Tokens,
    kit: &rune_kit::Kit,
    tone: NoticeTone,
    title: impl Into<String>,
    message: impl Into<String>,
    key: impl Into<String>,
    dismiss: Option<(String, impl IntoPressHandler<M>)>,
) -> El {
    let key = key.into();
    let title = title.into();
    let message = message.into();
    let palette = colors(kit, tone);
    let role = if tone == NoticeTone::Error {
        "alert"
    } else {
        "status"
    };
    let copy = col()
        .key(format!("{key}-copy"))
        .grow(1.0)
        .shrink()
        .min_w(0.0)
        .items_start()
        .gap(2.0)
        .child(
            text(title)
                .key(format!("{key}-title"))
                .w_full()
                .wrap_anywhere()
                .font(TITLE_FONT)
                .color(palette.fg),
        )
        .child(
            text(message)
                .key(format!("{key}-message"))
                .w_full()
                .min_w(0.0)
                .wrap_anywhere()
                .font(MESSAGE_FONT)
                .color(palette.fg),
        );
    let mut notice = row()
        .key(key.clone())
        .w_full()
        .min_h(44.0)
        .items_start()
        .gap(12.0)
        .px(12.0)
        .py(8.0)
        .fill(palette.bg)
        .border(1.0, palette.border)
        .radius(kit.radius.md)
        .role(role)
        .child(copy);
    if let Some((dismiss_label, on_dismiss)) = dismiss {
        notice = notice.child(button(
            _tokens,
            kit,
            crate::components::button::ButtonVariant::Ghost,
            rune_kit::ControlSize::Regular,
            dismiss_label,
            format!("{key}-dismiss"),
            false,
            false,
            on_dismiss,
        ));
    }
    notice
}

/// Stacks notice rows with a consistent gap. State and ordering remain owned
/// by the caller, which can add or remove any row between renders.
pub fn notice_stack(key: impl Into<String>, notices: impl IntoIterator<Item = El>) -> El {
    let key = key.into();
    let mut stack = col().key(key).w_full().gap(8.0);
    for notice in notices {
        stack = stack.child(notice);
    }
    stack
}

#[cfg(test)]
#[path = "notice_tests.rs"]
mod tests;
