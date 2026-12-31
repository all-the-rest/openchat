use super::*;
use crate::{
    app_router::path_for_route, components::text_input::text_input, i18n,
    kit_adapter::kit_from_tokens, theme::Tokens,
};
use rune::{Cx, El, ScrollSpec, Tx, col, row, text, tok::type_};
fn t(name: &str) -> &'static str {
    i18n::text(i18n::key(name))
}
pub(super) fn action(
    tokens: &Tokens,
    key: &str,
    label: &str,
    press: impl Fn(&mut AppState, &mut Tx) + 'static,
) -> El {
    row()
        .key(key)
        .test_id(key)
        .role("button")
        .label(label.to_owned())
        .focusable(true)
        .press_on_return()
        .on_press(press)
        .center_y()
        .min_h(44.)
        .px(8.)
        .hover_fill(tokens.bg_hover())
        .child(
            text(label.to_owned())
                .wrap_anywhere()
                .font(type_::BODY)
                .color(tokens.text_primary()),
        )
}
pub(crate) fn navigate(state: &mut AppState, tx: &mut Tx, route: Route) {
    let path = path_for_route(&route);
    if state.route != route {
        if tx.push_url(&path).is_err() {
            return;
        }
        state.apply_url(&path);
        crate::chat_screen::spawn_load(state);
        #[cfg(target_arch = "wasm32")]
        crate::search_screen::spawn(state);
        let _ = crate::bridge::set_document(state.route_title(), state.locale());
    }
    state.history.narrow_open = false;
    // AppsPage has no mount autofocus (its heading is a restore target
    // only), so navigation there moves no focus.
    if matches!(route, Route::Apps | Route::Artifact(_)) {
        return;
    }
    if matches!(route, Route::Companion(_)) {
        // Heading mounts after history settles; replay the focus then.
        crate::companion_screen::arm_arrival_focus(state);
    }
    tx.focus(
        if matches!(route, Route::Library | Route::Images) {
            crate::library_screen::status_key(&route)
        } else if route == Route::Memory {
            "memory-heading"
        } else if route == Route::Approvals {
            "approvals-heading"
        } else if route == Route::Search {
            "search-query"
        } else if route == Route::Tasks {
            "tasks-heading"
        } else if route == Route::Home {
            "app-title"
        } else {
            "chat-heading"
        },
        false,
    );
}
impl Session {
    fn name(&self) -> &str {
        if self.title.trim().is_empty() {
            t("session.untitled")
        } else {
            &self.title
        }
    }
    fn link(&self, s: &AppState, tokens: &Tokens, orphan: bool) -> El {
        let id = self.id.clone();
        let selected = matches!(&s.route,Route::Chat{session_id,..} if session_id==&id);
        let badge = if self.archived {
            Some(t("session.archivedBadge"))
        } else if orphan {
            Some(t("session.agentBadge"))
        } else {
            None
        };
        let unread = s.history.attention.unread(&id);
        let mut label = self.name().to_owned();
        if unread { label.push_str(&format!(", {}", t("session.unread"))); }
        if let Some(marker) = badge {
            label.push_str(&format!(", {marker}"));
        }
        let destination = Route::Chat { session_id: id.clone(), message_id: None };
        let mut link = row()
            .key(format!("session-link-{id}"))
            .test_id("session-item")
            // href supplies real anchor semantics. Install on_press afterwards
            // to retain in-app history, drawer dismissal and focus handling.
            .href(path_for_route(&destination))
            .label(label)
            .focusable(true)
            .press_on_return()
            .on_press(move |s: &mut AppState, tx: &mut Tx| {
                navigate(s, tx, destination.clone())
            })
            .min_w(0.)
            .grow(1.)
            .h(44.)
            .center_y()
            .px(8.)
            .gap(6.)
            .hover_fill(tokens.bg_hover());
        if selected {
            link = link.current(rune::Current::Page).fill(tokens.bg_selected());
        }
        if let Some(marker) = badge {
            link = link.child(
                text(marker)
                    .key(format!("session-marker-{}", self.id))
                    .font(rune::TextStyle::new(12., 600.))
                    .color(tokens.text_secondary()),
            );
        }
        if unread {
            link = link.child(text("•").a11y_hidden().color(tokens.accent()));
        }
        link.child(
            text(self.name().to_owned())
                .min_w(0.)
                .grow(1.)
                .truncate()
                .font(type_::BODY)
                .color(tokens.text_primary()),
        )
    }
}
fn with_actions(line: El, h: &History, item: &Session, tokens: &Tokens) -> El {
    if !h.may_mutate(&item.id) {
        return line;
    }
    let mut line = line.child(mutation_view::row_trigger(&item.id, item.name(), tokens));
    if item.archived {
        line = line.child(mutation_view::unarchive(item, tokens));
    }
    let mut wrap = col()
        .w_full()
        .key(format!("session-row-menu-wrap-{}", item.id))
        .test_id("session-row-menu-wrap")
        .child(line);
    if h.menu.as_deref() == Some(&item.id) {
        wrap = wrap.child(
            row()
                .pl(16.)
                .w_full()
                .child(mutation_view::row_menu(item, h, tokens)),
        );
    }
    wrap
}
fn section(mut list: El, s: &AppState, tokens: &Tokens, index: usize) -> El {
    let h = &s.history;
    let pinned = index == 0;
    let mut groups = h
        .groups
        .iter()
        .filter(|g| h.rows[g.root].pinned == pinned)
        .peekable();
    if groups.peek().is_none() {
        return list;
    }
    let closed = h.collapsed[index];
    let name = if pinned {
        "session.pinned"
    } else {
        "session.recent"
    };
    list = list.child(
        action(
            &tokens,
            name,
            &format!("{} {}", if closed { "▸" } else { "▾" }, t(name)),
            move |s, _| {
                s.history.reveal = false;
                s.history.collapsed[index] = !s.history.collapsed[index];
            },
        )
        .expanded(!closed)
        .label(t(name))
        .w_full(),
    );
    if closed {
        return list;
    }
    for group in groups {
        let root = &h.rows[group.root];
        let open = h.expanded.contains(&root.id);
        let mut line = row().w_full().child(root.link(s, tokens, group.orphan));
        if !group.children.is_empty() {
            let id = root.id.clone();
            let key = format!("session-children-{id}");
            let label = format!(
                "{}: {} ({})",
                root.name(),
                t("session.childrenLabel"),
                group.children.len()
            );
            line = line.child(
                action(
                    &tokens,
                    &key,
                    if open { "▾" } else { "▸" },
                    move |s, _| {
                        s.history.reveal = false;
                        if !s.history.expanded.remove(&id) {
                            s.history.expanded.insert(id.clone());
                        }
                    },
                )
                .label(label)
                .expanded(open)
                .w(44.),
            );
        }
        list = list.child(with_actions(line, h, root, tokens));
        if open {
            for &i in &group.children {
                let child = &h.rows[i];
                let line = row().pl(16.).w_full().child(child.link(s, tokens, false));
                list = list.child(with_actions(line, h, child, tokens));
            }
        }
    }
    list
}
fn panel(s: &AppState, tokens: &Tokens) -> El {
    let h = &s.history;
    let mut list = col()
        .key("session-history")
        .role("navigation")
        .label(t("session.listLabel"))
        .px(12.)
        .gap(4.)
        .scroll(ScrollSpec::default())
        // Companion atlases need window-space clips on the first scroll
        // frame, just like DOM-backed gallery images.
        .paint_contained_self()
        .fill(tokens.bg_surface());
    list = list.child(mutation_view::new_chat(tokens));
    list = list.child(crate::companion_screen::entry(s, tokens));
    list = list.child(crate::approvals_screen::nav(s, tokens));
    list = list.child(crate::tasks_screen::nav(s, tokens));
    list = list.child(
        action(tokens, "nav-memory", t("nav.memory"), |s, tx| {
            navigate(s, tx, Route::Memory)
        })
        .role("link"),
    );
    list = list.child(crate::apps_screen::nav(s, tokens));
    // React's sidebar settings entry (`app-settings`); the palette command
    // alone left no discoverable route to the settings index.
    list = list.child(
        action(tokens, "app-settings", t("settings.title"), |s, tx| {
            navigate(s, tx, Route::Settings(crate::app_router::SettingsSection::Index))
        })
        .role("link"),
    );
    if s.library.available() {
        let link = action(tokens, "nav-library", t("nav.library"), |s, tx| {
            if s.route == Route::Library {
                s.history.narrow_open = false;
                tx.focus("library-heading", false);
            } else {
                navigate(s, tx, Route::Library)
            }
        })
        .role("link");
        list = list.child(if s.route == Route::Library {
            link.fill(tokens.bg_selected())
        } else {
            link
        });
    }
    if h.mutation_error.is_some() {
        list = list.child(mutation_view::mutation_error(s, tokens));
    }
    if s.route != Route::Home {
        list = list.child(action(
            tokens,
            "session-home",
            t("app.route.home"),
            |s, tx| navigate(s, tx, Route::Home),
        ));
    }
    list = list.child(text_input(
        tokens,
        &kit_from_tokens(tokens),
        &h.filter,
        "session-filter",
        t("session.filterLabel"),
        t("session.filterPlaceholder"),
        None,
        None,
        false,
        |s: &mut AppState| &mut s.history.filter,
        |_, _| {},
        None::<fn(&mut AppState, &mut Tx)>,
    ));
    let status = |key| {
        text(t(key))
            .role("status")
            .wrap_anywhere()
            .font(type_::BODY)
            .color(tokens.text_secondary())
    };
    if h.failed {
        list = list.child(status("session.loadFailed")).child(action(
            tokens,
            "session-retry",
            t("chat.retry"),
            |s, _| {
                if s.history.pending_mutation {
                    return;
                }
                super::reload(s);
            },
        ));
    } else if h.pending {
        list = list.child(status("session.loading"));
    }
    if h.rows.is_empty() {
        return if h.pending || h.failed {
            list
        } else {
            list.child(status("session.empty"))
        };
    }
    if h.attention.available {
        list = list.child(action(tokens, "session-unread-filter",
            t(if h.attention.unread_only { "session.showAll" } else { "session.showUnread" }),
            |s, _| s.history.attention.unread_only = !s.history.attention.unread_only));
    }
    if h.attention.error {
        list = list.child(status("session.attentionFailed"));
    }
    let needle = h.filter.text.trim().to_lowercase();
    if !needle.is_empty() || h.attention.unread_only {
        let mut hits: Vec<_> = h
            .rows
            .iter()
            .filter(|r| r.name().to_lowercase().contains(&needle) && (!h.attention.unread_only || h.attention.unread(&r.id)))
            .collect();
        hits.sort_by(|a, b| b.updated.total_cmp(&a.updated));
        if hits.is_empty() {
            return list.child(status("session.noMatch"));
        }
        for hit in hits {
            let line = row().w_full().child(hit.link(s, tokens, false));
            list = list.child(with_actions(line, h, hit, tokens));
        }
        return list;
    }
    if h.groups.is_empty() {
        return list.child(status("session.emptyAllArchived"));
    }
    section(section(list, s, tokens, 0), s, tokens, 1)
}
fn content(s: &AppState, cx: &mut Cx<AppState>, tokens: &Tokens) -> El {
    if s.route == Route::Tasks {
        col()
            .key("tasks-scroll-container")
            .min_h(0.)
            .grow(1.)
            .scroll(ScrollSpec::default())
            .child(crate::tasks_screen::view(s, tokens))
    } else if matches!(s.route, Route::Library | Route::Images) {
        crate::library_screen::view(s, tokens, cx.window_size().0)
    } else if s.route == Route::Memory {
        col()
            .key("memory-scroll")
            .min_h(0.)
            .grow(1.)
            .scroll(ScrollSpec::default())
            .child(crate::memory_screen::view(s, tokens))
    } else if s.route == Route::Approvals {
        // Chat owns its transcript viewport so its composer stays pinned.
        col()
            .min_h(0.)
            .grow(1.)
            .scroll(ScrollSpec::default())
            .child(crate::approvals_screen::view(s, tokens))
    } else if matches!(s.route, Route::Artifact(_)) {
        crate::viewer::view(s, tokens, cx)
    } else if s.route == Route::Apps {
        col()
            .key("apps-scroll")
            .test_id("apps-scroll")
            .min_h(0.)
            .grow(1.)
            .scroll(ScrollSpec::default())
            .child(crate::apps_screen::view(s, tokens))
    } else if s.route == Route::Search {
        // `SearchPage` `data-testid="search-scroll-container"`.
        col()
            .key("search-scroll-container")
            .test_id("search-scroll-container")
            .min_h(0.)
            .grow(1.)
            .scroll(ScrollSpec::default())
            .child(crate::search_screen::view(s, cx))
    } else if matches!(s.route, Route::Companion(_)) {
        crate::companion_screen::view(s, cx)
    } else {
        crate::chat_screen::view(s, cx)
    }
}

pub(crate) fn shell(s: &AppState, cx: &mut Cx<AppState>) -> El {
    let tokens = &Tokens::resolve(s.dark(cx.system_dark()));
    let kit = kit_from_tokens(tokens);
    let mut layer = Vec::new();
    mutation_view::dialogs(s, tokens, &kit, &mut layer);
    crate::apps_screen::dialogs(s, tokens, &kit, &mut layer);
    crate::companion_screen::dialogs(s, tokens, &kit, &mut layer);
    crate::chat_screen::dictation::dialog(s, tokens, &kit, &mut layer);
    let wide = cx.window_size().0 >= tokens.number("breakpoint-lg");
    let [top, right, bottom, left] = cx.safe_area();
    let mut shell = if wide { row() } else { col() }
        .key("app-root")
        .w_full()
        .h_full()
        .pt(top)
        .pb(bottom)
        .pl(left)
        .pr(right)
        .fill(tokens.bg_app());
    if s.route == Route::Memory {
        shell = shell.child(crate::memory_screen::status(s, tokens));
    } else if matches!(s.route, Route::Library | Route::Images) {
        shell = shell.child(crate::library_screen::status(s, tokens));
    } else if s.route == Route::Approvals {
        shell = shell.child(crate::approvals_screen::status(s, tokens));
    } else if s.route == Route::Search {
        shell = shell.child(crate::search_screen::status(s, tokens));
    } else if s.route == Route::Tasks {
        shell = shell.child(crate::tasks_screen::status(s, tokens));
    } else if s.route == Route::Apps {
        shell = shell.child(crate::apps_screen::status(s, tokens));
    } else if matches!(s.route, Route::Artifact(_)) {
        shell = shell.child(crate::viewer::status(s, tokens));
    } else if s.editor.visible(&s.route) {
        // The editor's live status belongs inside its modal focus scope.
        crate::document_editor::dialog(s, tokens, &kit, &mut layer);
    } else if let Some(notice) = s.first_run.connected_notice() {
        shell = shell.child(text(notice).key("first-run-notice")
            .test_id("first-run-notice").role("status").live_region(rune::LiveRegion::Polite)
            .focusable(true).tab_index(-1)
            .absolute(0.,0.).size(2.,2.).color(tokens.bg_app())
            .on_mount(|s: &mut AppState, tx: &mut Tx| s.first_run.mark_connected_delivered(tx)));
    } else if s.route == Route::Home && s.share.announcement(s).is_some() {
        let status = crate::palette::status(s, tokens);
        shell = shell.child(if s.share.error.is_none() && s.palette.notice.is_none() {
            status.key("share-arrival-announcement").test_id("share-arrival-announcement")
                .on_mount(|s: &mut AppState, tx: &mut Tx| s.share.delivered(tx))
        } else { status });
    } else if matches!(s.route, Route::Companion(_)) {
        shell = shell.child(crate::companion_screen::status(s, tokens));
    } else if matches!(s.route, Route::Chat { .. }) && (wide || s.history.narrow_open) {
        // The panel's badge is passive here: one shell status carries
        // copy feedback, dictation and the approvals badge in that order.
        shell = shell.child(crate::palette::status(s, tokens));
    } else if matches!(s.route, Route::Chat { .. }) {
        // No panel mounts nav-approvals-live, so this one narrow announcer
        // carries palette copy feedback first, then dictation state —
        // never two competing live regions for the route.
        shell = shell.child(
            text(match s.palette.notice {
                Some(key) => t(key).to_owned(),
                None => crate::chat_screen::dictation::announcement(s).unwrap_or_default(),
            })
            .key("dictation-announcer")
            .test_id("dictation-announcer")
            .size(2., 2.)
            .color(tokens.bg_app())
            .live_region(rune::LiveRegion::Polite),
        );
    }
    shell = crate::chat_screen::dictation::escape(s, shell);
    let home = s.route == Route::Home;
    let heading = || {
        text(s.route_title())
            .key("app-title")
            .role("heading")
            .level(1)
            .focusable(true)
            .tab_index(-1)
            .font(type_::TITLE)
            .color(tokens.text_primary())
    };
    let landing = || {
        let title = heading();
        let mut body = col().w_full().gap(12.).child(title);
        if s.share.error.is_some() {
            body = body.child(crate::share_target::error(s, tokens));
        }
        body.child(crate::chat_screen::composer_view::dock(s, tokens, &kit))
    };
    if wide {
        shell = shell.child(panel(s, tokens).w(288.).h_full());
        let body = if home {
            col()
                .scroll(ScrollSpec::default())
                .px(16.)
                .py(16.)
                .child(landing())
        } else {
            content(s, cx, tokens)
        };
        shell = shell.child(
            col()
                .key("session-content")
                .min_w(0.)
                .min_h(0.)
                .grow(1.)
                .child(body),
        );
    } else if home {
        shell = shell
            .child(landing())
            .child(panel(s, tokens).w_full().grow(1.).min_h(0.));
    } else {
        let open = s.history.narrow_open;
        shell = shell.child(
            action(
                &tokens,
                "session-toggle",
                t(if open {
                    "nav.collapseSidebar"
                } else {
                    "nav.expandSidebar"
                }),
                |s, _| s.history.narrow_open = !s.history.narrow_open,
            )
            .expanded(open),
        );
        if open {
            shell = shell.child(panel(s, tokens).w_full().grow(1.).min_h(0.));
        } else {
            shell = shell.child(
                col()
                    .key("session-content")
                    .min_w(0.)
                    .min_h(0.)
                    .grow(1.)
                    .child(content(s, cx, tokens)),
            );
        }
    }
    rune_kit::root(shell, layer)
}
