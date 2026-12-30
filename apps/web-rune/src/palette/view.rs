use super::*;
use crate::{
    islands::{palette_icon, shortcuts_help_group as help},
    theme::Tokens,
};
use rune::{Cx, El, ScrollSpec, canvas, col, row, text, tok::type_};

pub(crate) fn status(s: &AppState, tokens: &Tokens) -> El {
    text(match s.palette.notice {
        Some(key) => t(key).to_owned(),
        None if s.route == Route::Home => s.share.announcement(s).unwrap_or_default().into(),
        None => crate::chat_screen::dictation::announcement(s)
            .unwrap_or_else(|| s.approvals.badge()),
    })
        .key("palette-status")
        .test_id("palette-status")
        .role("status")
        .live_region(rune::LiveRegion::Polite)
        .absolute(0., 0.)
        .size(2., 2.)
        .color(tokens.bg_app())
}
fn glyph(tokens: &Tokens, icon: Icon) -> El {
    canvas(palette_icon::glyph_shape(icon, palette_icon::ink(tokens)))
        .size(16., 16.)
        .a11y_hidden()
}
fn button(key: &str, label: &str, child: El, press: fn(&mut AppState, &mut Tx)) -> El {
    row()
        .key(key)
        .test_id(key)
        .role("button")
        .label(label.to_owned())
        .focusable(true)
        .press_on_return()
        .on_press(press)
        .center()
        .size(44., 44.)
        .child(child)
}

pub(crate) fn shell(s: &AppState, cx: &mut Cx<AppState>, page: El) -> El {
    if !protected(&s.route) {
        return page;
    }
    let tokens = Tokens::resolve(s.dark(cx.system_dark()));
    let (w, h) = cx.window_size();
    let [top, right, bottom, left] = cx.safe_area();
    let trigger = button(
        "palette-open",
        t("palette.open"),
        glyph(tokens, Icon::Search),
        |s, tx| toggle(s, tx, Overlay::Commands),
    )
    // El::help is Rune's title-equivalent tooltip. Rune 62e6d89 has
    // no aria-keyshortcuts setter; expose the chord in the description
    // instead, retaining the localized accessible name and trigger test id.
    .help(t("palette.open"))
    .description(t("shortcuts.keys.palette"))
    .hover_fill(tokens.bg_hover())
    // Also arm standalone Rune runtimes without the web App capture hook.
    .key_layer(capture);
    let root = col()
        .key("protected-shell")
        .w_full()
        .h_full()
        .fill(tokens.bg_app())
        .child(
            row()
                .role("banner")
                .test_id("app-bar")
                .pt(top)
                .pl(left)
                .w_full()
                .child(trigger),
        )
        .child(col().w_full().min_h(0.).grow(1.).child(page));
    let Some(open) = s.palette.open else {
        return root;
    };
    let commands = open == Overlay::Commands;
    let y = (h * 0.12).max(top);
    let available = (w - left.max(16.) - right.max(16.)).max(0.);
    let width = available.min(if commands { 576. } else { 448. });
    let height = (h - y - bottom.max(16.)).max(0.);
    let key = if commands {
        "command-palette"
    } else {
        "shortcuts-help"
    };
    let dialog = col()
        .key(key)
        .test_id(key)
        .role("dialog")
        .modal_tx(true, close)
        .on_key_preview(move |s: &mut AppState, e: &KeyEvent, tx: &mut Tx| {
            capture(s, e, tx) || (commands && input_key(s, e, tx, tokens.is_dark()))
        })
        .absolute(left.max(16.) + (available - width) / 2., y)
        .w(width)
        .border(1., tokens.border_subtle())
        .radius(tokens.radius_lg())
        .fill(tokens.bg_elevated());
    let dialog = if commands {
        commands_view(
            dialog.h(height.min(h * 0.7)).label(t("palette.label")),
            s,
            tokens,
        )
    } else {
        help_view(
            dialog.max_h(height).labelled_by("shortcuts-help-title"),
            tokens,
        )
    };
    root.child(
        col()
            .absolute(0., 0.)
            .size(w, h)
            .a11y_hidden()
            .fill(rune::Color::srgb(0).alpha(if tokens.is_dark() { 0.55 } else { 0.35 })),
    )
    .child(dialog)
}
fn close_button(tokens: &Tokens, help: bool) -> El {
    button(
        if help {
            "shortcuts-help-close"
        } else {
            "palette-close"
        },
        t(if help {
            "shortcuts.close"
        } else {
            "palette.close"
        }),
        text("×")
            .font(type_::TITLE)
            .color(tokens.text_secondary())
            .a11y_hidden(),
        close,
    )
    .hover_fill(tokens.bg_hover())
}
fn line(tokens: &Tokens, value: impl Into<String>) -> El {
    text(value.into())
        .font(rune::TextStyle::new(13., 400.))
        .color(tokens.text_secondary())
        .wrap_anywhere()
}
fn option(tokens: &'static Tokens, item: &Item, active: bool) -> El {
    let mut copy = col().min_w(0.).grow(1.).child(
        text(item.label.clone())
            .truncate()
            .font(type_::BODY)
            .color(tokens.text_primary()),
    );
    let mut label = item.label.clone();
    if let Some(hint) = &item.hint {
        copy = copy.child(line(tokens, hint.clone()));
        label.push_str(&format!(", {hint}"));
    }
    let mut el = row()
        .key(option_key(&item.id))
        .role("option")
        .label(label)
        .a11y_selected(active)
        .test_id(if item.chat() {
            "palette-chat-option"
        } else {
            "palette-option"
        })
        .disabled(item.disabled)
        .focusable(false)
        .preserve_focus_on_press(true)
        .w_full()
        .min_h(44.)
        .gap(8.)
        .px(12.)
        .py(8.)
        .radius(tokens.radius_sm())
        .child(glyph(tokens, item.icon))
        .child(copy);
    if active {
        el = el.fill(tokens.bg_selected())
    }
    if item.disabled {
        return el.opacity(0.6);
    }
    let hover = item.id.clone();
    let id = item.id.clone();
    el.on_hover_change(move |s: &mut AppState, over, tx| {
        if over {
            let list = items(s, tokens.is_dark());
            s.palette.select(&list, &hover, tx)
        }
    })
    .on_press(move |s: &mut AppState, tx: &mut Tx| run(s, tx, &id, tokens.is_dark()))
}
pub(super) fn feedback(p: &State, chats: bool) -> Option<(String, bool)> {
    match p.status {
        Status::Idle if !chats => Some((t("session.empty").into(), false)),
        Status::Loading => Some((t("palette.searching").into(), false)),
        Status::Error => Some((t("palette.searchFailed").into(), true)),
        Status::Ready if !chats => Some((
            i18n::format(
                i18n::key("palette.noResults"),
                &[("query", i18n::Arg::Text(p.query.text.trim()))],
            ),
            false,
        )),
        _ => None,
    }
}
fn commands_view(mut dialog: El, s: &AppState, tokens: &'static Tokens) -> El {
    let p = &s.palette;
    p.dark.set(tokens.is_dark());
    let items = items(s, tokens.is_dark());
    let active = p.active(&items);
    let mut input = rune::text_input(&p.query, type_::BODY)
        .key("palette-input")
        .test_id("palette-input")
        .role("combobox")
        .single_line()
        .auto_complete(rune::AutoComplete::List)
        .label(t("palette.label"))
        .expanded(true)
        .controls("palette-list")
        .autofill(rune::Autofill::Off)
        .placeholder(t("palette.placeholder"), tokens.text_muted())
        .color(tokens.text_primary())
        .on_edit(|s: &mut AppState| &mut s.palette.query)
        .on_input_change(edit)
        .min_w(0.)
        .grow(1.)
        .h(44.);
    if let Some(item) = active {
        input = input.active_descendant(option_key(&item.id))
    }
    dialog = dialog.child(
        row()
            .w_full()
            .center_y()
            .px(12.)
            .gap(8.)
            .child(glyph(tokens, Icon::Search))
            .child(input)
            .child(close_button(tokens, false)),
    );
    if p.attempted && s.history.mutation_error == Some(history::MutationError::Create) {
        dialog = dialog.child(
            line(tokens, t("session.createFailed"))
                .role("alert")
                .color(tokens.danger()),
        );
    }
    let mut list = col()
        .key("palette-list")
        .test_id("palette-list")
        .role("listbox")
        .label(t("palette.label"))
        .w_full();
    let mut group = None;
    for item in &items {
        if group != Some(item.chat()) {
            group = Some(item.chat());
            let heading = if !item.chat() {
                "palette.actions"
            } else if p.query.text.trim().is_empty() {
                "palette.recent"
            } else {
                "palette.chats"
            };
            list = list.child(
                line(tokens, t(heading).to_uppercase())
                    .role("presentation")
                    .px(12.)
                    .py(6.),
            );
        }
        list = list.child(option(
            tokens,
            item,
            active.is_some_and(|a| a.id == item.id),
        ));
    }
    let mut body = col()
        .w_full()
        .min_h(0.)
        .grow(1.)
        .scroll(ScrollSpec::default())
        .px(4.)
        .child(list);
    if let Some((message, error)) = feedback(p, group == Some(true)) {
        let el = line(tokens, message).px(12.).py(8.);
        body = body.child(if error {
            el.role("alert").color(tokens.danger())
        } else {
            el
        });
    }
    dialog
        .child(body)
        .child(line(tokens, t("palette.hint")).px(12.).py(8.))
}
const GROUPS: &[(&str, &[&str])] = &[
    (
        "navigation",
        &["palette", "newChat", "menuMove", "menuChoose"],
    ),
    ("composer", &["send", "newline"]),
    ("overlays", &["shortcutsHelp", "escape"]),
];
fn help_view(dialog: El, tokens: &Tokens) -> El {
    let heading = row()
        .w_full()
        .center_y()
        .child(
            text(t("shortcuts.title"))
                .key("shortcuts-help-title")
                .role("heading")
                .level(2)
                .font(type_::TITLE)
                .color(tokens.text_primary())
                .grow(1.)
                .min_w(0.)
                .wrap_anywhere(),
        )
        .child(close_button(tokens, true));
    let mut body = col()
        .scroll(ScrollSpec::default())
        .min_h(0.)
        .gap(16.)
        .pb(16.);
    for &(group, entries) in GROUPS {
        let id = format!("shortcuts-group-{group}");
        let mut section = col()
            .key(format!("{id}-section"))
            .role("region")
            .labelled_by(&id)
            .test_id(&id)
            .gap(help::ROW_GAP)
            .child(
                text(t(&format!("shortcuts.group.{group}")).to_uppercase())
                    .key(id)
                    .role("heading")
                    .level(3)
                    .font(help::HEADING_FONT)
                    .color(help::heading_ink(tokens)),
            );
        for entry in entries {
            let id = format!("shortcut-{entry}");
            section = section.child(
                row()
                    .key(&id)
                    .test_id(id)
                    .w_full()
                    .center_y()
                    .gap(help::COLUMN_GAP)
                    .child(
                        text(t(&format!("shortcuts.list.{entry}")))
                            .role("term")
                            .min_w(0.)
                            .grow(1.)
                            .truncate()
                            .font(help::ROW_FONT)
                            .color(help::label_ink(tokens)),
                    )
                    .child(
                        text(t(&format!("shortcuts.keys.{entry}")))
                            .role("definition")
                            .font(help::KBD_FONT)
                            .color(help::keys_ink(tokens))
                            .radius(help::KBD_RADIUS)
                            .border(help::KBD_BORDER, help::kbd_border(tokens))
                            .px(help::KBD_PAD_X)
                            .py(help::KBD_PAD_Y),
                    ),
            );
        }
        body = body.child(section);
    }
    dialog.px(16.).pt(12.).gap(12.).child(heading).child(body)
}
