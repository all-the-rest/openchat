use super::*;
use crate::{
    islands::{approvals_badge, permission_request_copy as copy, request_age, session_link},
    theme::Tokens,
};
use rune::{El, LiveRegion, Tx, canvas, col, row, text, tok::type_};

fn line(tokens: &Tokens, value: impl Into<String>) -> El {
    text(value.into())
        .wrap_anywhere()
        .font(type_::BODY)
        .color(tokens.text_secondary())
}
fn control(
    tokens: &Tokens,
    key: &str,
    label: &str,
    press: impl Fn(&mut AppState, &mut Tx) + 'static,
) -> El {
    row()
        .key(key)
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
        .child(line(tokens, label).color(tokens.text_primary()))
}
pub(crate) fn nav(s: &AppState, tokens: &Tokens) -> El {
    let data = s.approvals.data.as_ref().filter(|q| !q.requests.is_empty());
    let badge = s.approvals.badge();
    let mut link = row()
        .key("nav-approvals")
        .test_id("nav-approvals")
        .role("link")
        .label(format!("{} {badge}", t("nav.approvals")).trim().to_owned())
        .focusable(true)
        .press_on_return()
        .on_press(|s: &mut AppState, tx: &mut Tx| crate::history::navigate(s, tx, Route::Approvals))
        .gap(8.)
        .px(8.)
        .min_h(44.)
        .center_y()
        .hover_fill(tokens.bg_hover())
        .child(
            canvas(approvals_badge::shield_shape(tokens.text_primary(), 18.))
                .size(18., 18.)
                .a11y_hidden(),
        )
        .child(line(tokens, t("nav.approvals")));
    if let Some(q) = data {
        link = link.child(
            row()
                .test_id("nav-approvals-badge")
                .fill(tokens.accent())
                .radius(tokens.radius_full())
                .px(6.)
                .a11y_hidden()
                .child(text(q.requests.len().to_string()).color(rune::Color::srgb_u8(11, 13, 17))),
        );
    }
    let live = text(badge)
        .test_id("nav-approvals-live")
        .size(2., 2.)
        .color(tokens.bg_app());
    // These routes own a persistent announcement region in the shell.
    link.child(if matches!(s.route, Route::Approvals | Route::Search | Route::Tasks | Route::Memory | Route::Apps | Route::Library | Route::Images | Route::Artifact(_) | Route::Companion(_) | Route::Chat { .. }) || s.editor.visible(&s.route) || s.first_run.connected_notice().is_some() || (s.route==Route::Home && s.share.announcement(s).is_some()) {
        live
    } else {
        live.live_region(LiveRegion::Polite)
    })
}
fn choice(tokens: &Tokens, r: &Row, c: Choice, busy: bool) -> El {
    let (wrapper, label, context) = match c {
        Choice::Once => (
            "approval-once-choice",
            "chat.permissionAllowOnce",
            "approvals.allowOnceFor",
        ),
        Choice::Always => (
            "approval-always-choice",
            "chat.permissionAllowAlways",
            "approvals.allowAlwaysFor",
        ),
        Choice::Deny => (
            "approval-deny-choice",
            "chat.permissionDeny",
            "approvals.denyFor",
        ),
        Choice::Handled => ("", "approvals.markHandled", "approvals.markHandledFor"),
    };
    let id = r.id.clone();
    let mut button = control(tokens, &id.key(c.selector()), t(label), move |s, tx| {
        if s.route != Route::Approvals {
            return;
        }
        if let Some(p) = s.approvals.begin(&id, c) {
            tx.focus("approvals-status", false);
            #[cfg(target_arch = "wasm32")]
            browser::decide(s, p);
            #[cfg(not(target_arch = "wasm32"))]
            let _ = p;
        }
    })
    .test_id(c.selector())
    .label(r.context(context))
    .disabled(busy)
    .focusable(!busy);
    if matches!(c, Choice::Once | Choice::Handled) {
        button = button
            .fill(tokens.bg_selected())
            .border(1., tokens.accent());
    }
    if c == Choice::Handled {
        return button;
    }
    let group = col().test_id(wrapper).gap(4.);
    if c == Choice::Always
        && let Some(rule) = r.rule()
    {
        return group
            .child(button.description(rule.clone()))
            .child(line(tokens, rule).test_id("approval-standing-rule"));
    }
    group.child(button)
}
fn card(tokens: &Tokens, store: &Store, r: &Row) -> El {
    let handoff = r.id.handoff;
    let mut card = col()
        .key(r.id.key("row"))
        .test_id(if handoff {
            "approval-handoff"
        } else {
            "approval-request"
        })
        .gap(4.)
        .padding(12.)
        .border(1., tokens.border_subtle())
        .radius(tokens.radius_md())
        .fill(tokens.bg_surface());
    if !handoff {
        card = card.child(line(tokens, t("chat.permissionTitle")).color(copy::primary_ink(tokens)));
    }
    card = card.child(
        line(
            tokens,
            fmt("chat.permissionTool", &[("tool", Arg::Text(&r.tool))]),
        )
        .color(copy::primary_ink(tokens)),
    );
    if !r.action.is_empty() {
        card = card.child(line(tokens, &r.action).color(copy::primary_ink(tokens)));
    }
    if !handoff && !r.resources.is_empty() {
        card = card.child(
            line(
                tokens,
                fmt(
                    "chat.permissionResources",
                    &[("resources", Arg::Text(&r.resources.join(", ")))],
                ),
            )
            .color(copy::muted_ink(tokens)),
        );
    }
    let session_id = r.id.session.clone();
    card = card.child(
        row()
            .key(r.id.key("session"))
            .role("link")
            .href(crate::app_router::path_for_route(&Route::Chat {
                session_id: session_id.clone(),
                message_id: None,
            }))
            .label(fmt(
                "approvals.openChatFor",
                &[("title", Arg::Text(r.session()))],
            ))
            .focusable(true)
            .press_on_return()
            .on_press(move |s: &mut AppState, tx: &mut Tx| {
                crate::history::navigate(
                    s,
                    tx,
                    Route::Chat {
                        session_id: session_id.clone(),
                        message_id: None,
                    },
                )
            })
            .child(line(tokens, r.session()).font(session_link::TEXT_FONT)),
    );
    let busy = store.busy.contains_key(&r.id);
    if handoff {
        card = card.child(choice(tokens, r, Choice::Handled, busy));
    } else {
        #[cfg(target_arch = "wasm32")]
        let relative = browser::relative;
        #[cfg(not(target_arch = "wasm32"))]
        let relative = |d| relative_unit(d).0.to_string();
        let age = r.age(store.now, relative);
        if !age.is_empty() {
            card = card.child(
                line(tokens, age)
                    .color(request_age::text_ink(tokens))
                    .test_id("approval-request-age"),
            );
        }
        for c in [Choice::Once, Choice::Always, Choice::Deny] {
            card = card.child(choice(tokens, r, c, busy));
        }
    }
    if let Some(error) = store.errors.get(&r.id) {
        card = card.child(
            line(tokens, error)
                .role("alert")
                .live_region(LiveRegion::Assertive)
                .color(tokens.danger()),
        );
    }
    card
}
/// The shell keeps this node mounted while the narrow drawer replaces the page.
pub(crate) fn status(s: &AppState, tokens: &Tokens) -> El {
    text(s.approvals.announcement.clone())
        .key("approvals-status")
        .test_id("approvals-status")
        .role("status")
        .live_region(LiveRegion::Polite)
        .focusable(true)
        .tab_index(-1)
        .absolute(0., 0.)
        .size(2., 2.)
        .color(tokens.bg_app())
}

pub(crate) fn view(s: &AppState, tokens: &Tokens) -> El {
    let store = &s.approvals;
    let note = |key| line(tokens, t(key));
    let mut page = col()
        .w_full()
        .max_w(768.)
        .px(16.)
        .py(24.)
        .gap(8.)
        .child(
            note("approvals.title")
                .role("heading")
                .level(1)
                .key("approvals-heading")
                .focusable(true)
                .tab_index(-1)
                .font(type_::TITLE)
                .color(tokens.text_primary()),
        )
        .child(note("approvals.description"));
    let Some(q) = &store.data else {
        if !store.failed {
            return page.child(note("approvals.loading"));
        }
        return page
            .child(
                note("approvals.loadFailed")
                    .role("alert")
                    .color(tokens.danger()),
            )
            .child(
                control(tokens, "approvals-retry", t("approvals.retry"), |s, _| {
                    #[cfg(target_arch = "wasm32")]
                    browser::reload(s);
                    #[cfg(not(target_arch = "wasm32"))]
                    s.approvals.reload();
                })
                .test_id("approvals-retry"),
            );
    };
    if store.failed {
        page = page.child(
            note("approvals.stale")
                .role("status")
                .test_id("approvals-stale"),
        );
    }
    let section = |key| {
        col().role("region").label(t(key)).gap(8.).child(
            note(key)
                .role("heading")
                .level(2)
                .color(tokens.text_primary()),
        )
    };
    let mut waiting = section("approvals.waitingHeading")
        .child(note("approvals.standingRuleNote"))
        .child(note("approvals.denyNote"));
    if q.partial {
        waiting = waiting.child(
            note("approvals.partialFailed")
                .test_id("approvals-partial")
                .role("status"),
        );
    }
    if let Some(n) = q.truncated {
        waiting = waiting.child(line(tokens, count("approvals.truncated", n)));
    }
    if q.requests.is_empty() && !q.partial {
        waiting = waiting
            .child(note("approvals.emptyTitle"))
            .child(note("approvals.emptyBody"));
    }
    for r in &q.requests {
        waiting = waiting.child(card(tokens, store, r));
    }
    page = page.child(waiting);
    if q.supported {
        let mut handoffs = section("approvals.handoffsHeading")
            .child(note("approvals.handoffsBody"))
            .child(
                control(
                    tokens,
                    "approval-rules",
                    t("approvals.rulesLink"),
                    |s, tx| {
                        let url = "/settings/agents#custom-rules";
                        if tx.push_url(url).is_ok() {
                            #[cfg(target_arch = "wasm32")]
                            crate::app::apply_url_change(s, url, tx);
                            #[cfg(not(target_arch = "wasm32"))]
                            s.apply_url(url);
                        }
                    },
                )
                .role("link"),
            );
        for r in &q.handoffs {
            handoffs = handoffs.child(card(tokens, store, r));
        }
        page = page.child(handoffs);
    }
    page
}
