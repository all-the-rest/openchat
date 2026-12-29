//! The Apps page shell, Google card and server list (`AppsPage`,
//! `GoogleConnectCard`, `ServerList`). The persistent shell announcer
//! (`status`) carries the page notice so a narrow-drawer toggle never
//! unmounts the live region; the in-page notice copy is `a11y_hidden`
//! (tasks precedent). Email and skills render in M3-6b.
use super::*;
use crate::app_router::SettingsSection;
use google::ServerGoogle;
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
/// A real-disabled control (`disabled` + unfocusable, tasks precedent).
pub(super) fn button(
    tokens: &Tokens,
    key: &str,
    test_id: &str,
    label: &str,
    off: bool,
    press: impl Fn(&mut AppState, &mut Tx) + 'static,
) -> El {
    let mut el = row()
        .key(key.to_owned())
        .role("button")
        .label(label.to_owned())
        .focusable(!off)
        .press_on_return()
        .on_press(press)
        .center_y()
        .min_h(44.)
        .px(10.)
        .radius(tokens.radius_sm())
        .border(1., tokens.border_subtle())
        .hover_fill(tokens.bg_hover())
        .disabled(off);
    if !test_id.is_empty() {
        el = el.test_id(test_id.to_owned());
    }
    el.child(line(tokens, label).color(tokens.text_primary()))
}
/// A button with no `data-testid` (React controls that carry only a
/// `data-tool-control` / implicit identity keep searchable keys here).
pub(super) fn button_plain(
    tokens: &Tokens,
    key: &str,
    label: &str,
    off: bool,
    press: impl Fn(&mut AppState, &mut Tx) + 'static,
) -> El {
    button(tokens, key, "", label, off, press)
}
/// An `aria-disabled` control: stays focusable (React parity for the
/// Google connect/recheck buttons), presses are guarded in-handler.
pub(super) fn aria_button(
    tokens: &Tokens,
    key: &str,
    test_id: &str,
    label: &str,
    off: bool,
    press: impl Fn(&mut AppState, &mut Tx) + 'static,
) -> El {
    button(tokens, key, test_id, label, false, press).aria_disabled(off)
}
pub(super) fn banner(
    tokens: &Tokens,
    id: &str,
    message: &str,
    dismiss: Option<impl Fn(&mut AppState, &mut Tx) + 'static>,
) -> El {
    let mut row = row()
        .key(id.to_owned())
        .test_id(id.to_owned())
        .role("alert")
        .gap(8.)
        .center_y()
        .child(
            line(tokens, message.to_owned())
                .color(tokens.danger())
                .grow(1.),
        );
    if let Some(dismiss) = dismiss {
        let key = format!("{id}-dismiss");
        row = row.child(button(
            tokens,
            &key,
            &key,
            t("chat.dismiss"),
            false,
            dismiss,
        ));
    }
    row
}

pub(crate) fn nav(s: &AppState, tokens: &Tokens) -> El {
    let el = button(
        tokens,
        "nav-apps",
        "nav-apps",
        t("nav.apps"),
        false,
        |s, tx| {
            crate::history::navigate(s, tx, Route::Apps);
        },
    )
    .role("link");
    if s.route == Route::Apps {
        el.fill(tokens.bg_selected())
    } else {
        el
    }
}

/// The one persistent, route-exclusive announcer (shell chain in
/// `history/view.rs`): the page notice, alive across drawer toggles.
pub(crate) fn status(s: &AppState, tokens: &Tokens) -> El {
    let text = s
        .apps
        .notice
        .as_ref()
        .map_or_else(String::new, Notice::render);
    text_el(text)
        .key("apps-announcer")
        .test_id("apps-announcer")
        .role("status")
        .live_region(LiveRegion::Polite)
        .absolute(0., 0.)
        .size(2., 2.)
        .color(tokens.bg_app())
}
fn text_el(value: String) -> El {
    text(value)
}

pub(crate) fn view(s: &AppState, tokens: &Tokens) -> El {
    let apps = &s.apps;
    let mut page = col()
        .key("apps-page")
        .w_full()
        .max_w(768.)
        .px(16.)
        .py(24.)
        .gap(20.);
    let mut header = row()
        .key("apps-header")
        .w_full()
        .gap(12.)
        .items_start()
        .child(
            col()
                .key("apps-header-copy")
                .gap(4.)
                .grow(1.)
                .child(heading(tokens, HEADING, t("apps.title"), 1))
                .child(line(tokens, t("apps.description"))),
        );
    let data = apps.data.as_ref();
    let ready_available =
        apps.status == LoadStatus::Ready && data.is_some_and(|data| data.available);
    if apps.cap(Capability::Create) && ready_available {
        header = header.child(button(
            tokens,
            "apps-add-open",
            "apps-add-open",
            t("apps.addServer"),
            apps.busy.is_some(),
            |s, tx| {
                s.apps.open_add("apps-add-open".into());
                tx.focus_in("apps-add-name", "input", false);
            },
        ));
    }
    page = page.child(header);
    if !apps.cap(Capability::Create) && ready_available {
        page = page.child(line(tokens, t("apps.addUnsupported")));
    }
    if let Some(notice) = &apps.banner {
        let message = notice.render();
        page = page.child(banner(
            tokens,
            "apps-banner",
            &message,
            Some(|s: &mut AppState, _: &mut Tx| s.apps.banner = None),
        ));
    }
    let notice_text = apps
        .notice
        .as_ref()
        .map_or_else(String::new, Notice::render);
    page = page.child(
        text(notice_text)
            .key(NOTICE_KEY)
            .test_id(NOTICE_KEY)
            .role("status")
            .live_region(LiveRegion::Polite)
            .min_h(20.)
            .wrap_anywhere()
            .font(type_::BODY)
            .color(tokens.text_muted())
            .a11y_hidden(),
    );
    match apps.status {
        LoadStatus::Loading => {
            page = page.child(
                line(tokens, t("apps.loading"))
                    .key("apps-loading")
                    .test_id("apps-loading")
                    .role("status")
                    .live_region(LiveRegion::Polite),
            );
        }
        LoadStatus::Error => {
            page = page
                .child(
                    line(tokens, t("apps.loadFailed"))
                        .key("apps-load-error")
                        .role("alert")
                        .color(tokens.danger()),
                )
                .child(
                    row()
                        .key("apps-error-actions")
                        .gap(8.)
                        .child(button(
                            tokens,
                            RETRY,
                            RETRY,
                            t("apps.retry"),
                            false,
                            |s, _| {
                                if let Some(job) = s.apps.retry() {
                                    #[cfg(target_arch = "wasm32")]
                                    browser::send(s, job);
                                    #[cfg(not(target_arch = "wasm32"))]
                                    let _ = job;
                                }
                            },
                        ))
                        .child(button(
                            tokens,
                            "diagnostics-link",
                            "diagnostics-link",
                            t("diagnostics.open"),
                            false,
                            |s, tx| {
                                crate::history::navigate(
                                    s,
                                    tx,
                                    Route::Settings(SettingsSection::Index),
                                );
                            },
                        )),
                );
        }
        LoadStatus::Ready => match data {
            None => {}
            Some(data) if !data.available => {
                let note = t("apps.unavailable");
                let seat = crate::islands::apps_unavailable_copy::host_seat(note)
                    .unwrap_or_default() as f32;
                page = page.child(
                    line(tokens, note)
                        .key("apps-unavailable")
                        .min_h(seat.max(20.)),
                );
            }
            Some(data) => {
                let mut content = col()
                    .key("apps-content")
                    .w_full()
                    .gap(20.)
                    .child(google_view::google_card(s, tokens));
                if let Some(email) = email_view::email_card(s, tokens) {
                    content = content.child(email);
                }
                content = content
                    .child(server_list(s, tokens))
                    .child(skills_section(s, tokens, data));
                page = page.child(content);
            }
        },
    }
    page
}

fn skills_section(s: &AppState, tokens: &Tokens, data: &AppsData) -> El {
    let _ = s;
    let mut section = col()
        .key("apps-skills")
        .role("region")
        .labelled_by("apps-skills-heading")
        .w_full()
        .gap(8.)
        .child(heading(tokens, "apps-skills-heading", t("apps.skills"), 2));
    if data.skills.is_empty() {
        let empty = t("apps.noSkills");
        let seat = crate::islands::apps_no_skills_copy::host_seat(empty).unwrap_or_default() as f32;
        section = section.child(
            line(tokens, empty)
                .font(crate::islands::apps_no_skills_copy::EMPTY_FONT)
                .min_h(seat.max(20.)),
        );
        return section;
    }
    let mut list = col().key("apps-skill-list").w_full().gap(6.);
    for skill in &data.skills {
        let mut row_el = col()
            .key(format!("apps-skill-row-{}", skill.id))
            .test_id("apps-skill")
            .w_full()
            .gap(2.)
            .px(12.)
            .py(8.)
            .radius(tokens.radius_sm())
            .border(1., tokens.border_subtle())
            .fill(tokens.bg_surface());
        let mut head = row()
            .key(format!("apps-skill-head-{}", skill.id))
            .w_full()
            .gap(8.)
            .center_y()
            .child(
                line(tokens, skill.name.clone())
                    .min_w(0.)
                    .grow(1.)
                    .truncate()
                    .color(tokens.text_primary()),
            );
        if skill.autoinvoke {
            head = head.child(
                line(tokens, t("apps.auto").to_owned())
                    .key(format!("apps-skill-auto-{}", skill.id))
                    .test_id("apps-skill-auto")
                    .font(crate::islands::skill_auto_badge::BADGE_FONT)
                    .min_h(20.)
                    .px(8.)
                    .radius(crate::islands::skill_auto_badge::RADIUS)
                    .border(1., tokens.border_subtle())
                    .color(tokens.text_secondary()),
            );
        }
        row_el = row_el.child(head);
        if let Some(description) = &skill.description {
            row_el = row_el.child(line(tokens, description.clone()));
        }
        list = list.child(row_el);
    }
    section.child(list)
}

fn server_list(s: &AppState, tokens: &Tokens) -> El {
    let apps = &s.apps;
    let heading_text = t("apps.servers");
    let seat = crate::islands::server_list_heading_copy::host_seat(heading_text).unwrap_or_default()
        as f32;
    let section = col()
        .key("apps-servers")
        .role("region")
        .labelled_by("apps-servers-heading")
        .w_full()
        .gap(8.)
        .child(heading(tokens, "apps-servers-heading", heading_text, 2).min_h(seat.max(20.)));
    let Some(data) = &apps.data else {
        return section;
    };
    if data.servers.is_empty() {
        return section.child(line(tokens, t("apps.noServers")));
    }
    let mut list = col().key("apps-server-list").w_full().gap(6.);
    for server in &data.servers {
        list = list.child(server_row(s, server, tokens));
    }
    section.child(list)
}

fn server_row(s: &AppState, server: &Server, tokens: &Tokens) -> El {
    let apps = &s.apps;
    let busy = apps.busy.is_some();
    let user = server.user_managed();
    let failed = matches!(server.status.as_str(), "failed" | "needs_auth");
    let sidecar = server.sidecar();
    let unsigned = sidecar
        && matches!(apps.google.server_state, ServerGoogle::Known(state) if state != GoogleState::Connected);
    let unknown = sidecar
        && matches!(
            apps.google.server_state,
            ServerGoogle::Pending | ServerGoogle::Unknown
        );
    let suppress = servers::servers_suppress_google(apps, server);
    let status_text = if unsigned {
        t("search.status.needsAuth").to_owned()
    } else if unknown {
        t("settings.connectorsUnknownStatus").to_owned()
    } else {
        status_key(&server.status).map_or_else(|| server.status.clone(), |key| t(key).to_owned())
    };
    let mut head = row()
        .key(format!("apps-server-head-{}", server.name))
        .w_full()
        .flex_wrap()
        .gap(8.)
        .center_y()
        .child(
            line(tokens, server.label.clone())
                .min_w(0.)
                .grow(1.)
                .truncate()
                .color(tokens.text_primary()),
        )
        .child(
            line(tokens, status_text)
                .key(format!("apps-server-status-{}", server.name))
                .test_id("apps-server-status")
                .focusable(true)
                .tab_index(-1),
        );
    let action_for_row = if suppress {
        None
    } else {
        action_for(&server.status, user)
    };
    if let Some(action) = action_for_row {
        let key = servers::button_key(server, action);
        let (label_key, aria_key) = match action {
            ServerAction::Connect => ("apps.connect", "apps.connectServer"),
            _ => ("apps.disconnect", "apps.disconnectServer"),
        };
        let aria = fmt(aria_key, &[("server", Arg::Text(&server.label))]);
        let owned = server.clone();
        head = head.child(
            button(
                tokens,
                &key,
                "apps-server-action",
                t(label_key),
                busy,
                move |s, _| {
                    if let Some(job) = s.apps.begin_action(&owned, action) {
                        #[cfg(target_arch = "wasm32")]
                        browser::send(s, job);
                        #[cfg(not(target_arch = "wasm32"))]
                        let _ = job;
                    }
                },
            )
            .label(aria),
        );
    }
    if !suppress && servers::probe_offered(server) {
        for (action, cap, label_key, aria_key) in [
            (
                ServerAction::Test,
                Capability::Test,
                "apps.test",
                "apps.testServer",
            ),
            (
                ServerAction::Reconnect,
                Capability::Reconnect,
                "apps.reconnect",
                "apps.reconnectServer",
            ),
        ] {
            if apps.cap(cap) {
                let key = servers::button_key(server, action);
                let aria = fmt(aria_key, &[("server", Arg::Text(&server.label))]);
                let owned = server.clone();
                head = head.child(
                    button(
                        tokens,
                        &key,
                        "apps-server-action",
                        t(label_key),
                        busy,
                        move |s, _| {
                            if let Some(job) = s.apps.begin_action(&owned, action) {
                                #[cfg(target_arch = "wasm32")]
                                browser::send(s, job);
                                #[cfg(not(target_arch = "wasm32"))]
                                let _ = job;
                            }
                        },
                    )
                    .label(aria),
                );
            }
        }
    }
    if user && apps.cap(Capability::Delete) {
        let key = format!("apps-server-remove-{}", server.name);
        let aria = fmt("apps.removeServer", &[("server", Arg::Text(&server.label))]);
        let owned = server.clone();
        let opener = key.clone();
        head = head.child(
            button(
                tokens,
                &key,
                "apps-server-remove",
                t("apps.remove"),
                busy,
                move |s, tx| {
                    s.apps.open_remove(owned.clone(), opener.clone());
                    tx.focus("apps-remove-cancel", false);
                },
            )
            .label(aria),
        );
    }
    let mut row_el = col()
        .key(format!("apps-server-row-{}", server.name))
        .test_id("apps-server")
        .role("listitem")
        .w_full()
        .gap(4.)
        .px(12.)
        .py(8.)
        .radius(tokens.radius_sm())
        .border(1., tokens.border_subtle())
        .fill(tokens.bg_surface())
        .child(head);
    if failed && let Some(error) = &server.error {
        row_el = row_el.child(line(tokens, error.clone()));
    }
    if server.status == "disabled" && !user {
        row_el = row_el.child(line(tokens, t("apps.disabledNote")));
    }
    if !user {
        row_el = row_el.child(
            line(tokens, t("apps.hostOwnedNote"))
                .key("apps-server-owner")
                .test_id("apps-server-owner"),
        );
    }
    if unsigned {
        let key = "apps.google.sidecarSignInNote";
        let key = match apps.google.server_state {
            ServerGoogle::Known(GoogleState::NotConfigured) => {
                "apps.google.sidecarNotConfiguredNote"
            }
            _ => key,
        };
        row_el = row_el.child(
            line(tokens, t(key))
                .key("apps-server-google-note")
                .test_id("apps-server-google-note"),
        );
    }
    if apps.cap(Capability::ListTools) && !suppress {
        row_el = row_el.child(tools_view::server_tools(s, server, tokens));
    }
    row_el
}
