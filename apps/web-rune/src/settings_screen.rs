//! Responsive settings frame (#165/#261). The frame owns
//! nav query, drawer visibility, account role and section-specific state.
//!
//! Drawer links and wide sidebar mounts dismiss the drawer; passive
//! same-route URL reapplies do not.
//!
//! Facade-forced deviations: the search label is visible (React: `sr-only`);
//! the narrow trigger is a labelled text button, not icon-only; the drawer
//! carries an explicit close button (`close_drawer`) beside the dialog
//! facade's own close button (same `settings.indexClose` label), while the
//! Kit modal stack owns initial/final focus. Cold-load deep links keep the
//! documented first-frame arrival-focus gap.
use rune::{Current, Cx, El, TextEdit, TextStyle, Tx, col, row, text, tok::type_};
use rune_kit::ControlSize;
#[cfg(target_arch = "wasm32")]
use rune::AppHandle;
use crate::{
    app::AppState,
    app_router::{Route, SettingsSection},
    components::{
        button::{self, ButtonVariant},
        dialog, text_input,
    },
    i18n,
    kit_adapter::kit_from_tokens,
    settings_sections::GROUPS,
    theme::Tokens,
};

pub(crate) use crate::settings_sections::{SECTIONS, SectionEntry};

/// React `text-xl font-semibold` (20pt/600, 28pt line height).
const HEADING_FONT: TextStyle = TextStyle::new(20.0, 600.0).lh(28.0);
/// React `text-xs font-medium` group label (12pt, 17pt line height).
const GROUP_LABEL_FONT: TextStyle = TextStyle::new(12.0, 500.0).lh(17.0);

const ROLE_ENDPOINT: &str = "/api/auth/me";

/// Frame-local state. `role` mirrors the auth provider (retained across
/// entries); query and drawer reset per visit like React's remount.
pub struct SettingsFrameState {
    pub(crate) agents: crate::agents_screen::AgentsState,
    pub(crate) data: crate::data_screen::DataState,
    pub(crate) connectors: crate::connectors_screen::ConnectorsState,
    pub(crate) accounts: crate::accounts_screen::AccountsState,
    pub(crate) pets: crate::pets_screen::PetsState,
    pub(crate) nav_query: TextEdit,
    pub(crate) drawer_open: bool,
    pub(crate) role: Option<String>,
}

impl Default for SettingsFrameState {
    fn default() -> Self {
        Self {
            agents: Default::default(),
            data: Default::default(),
            connectors: Default::default(),
            accounts: Default::default(),
            pets: Default::default(),
            nav_query: TextEdit::new(""),
            drawer_open: false,
            role: None,
        }
    }
}

impl SettingsFrameState {
    /// Per-visit reset: query cleared, drawer closed, role retained.
    pub(crate) fn reset_for_entry(&mut self) {
        self.nav_query.replace_text("");
        self.drawer_open = false;
    }

    /// Route transitions (`None` = not a settings route): entering resets
    /// query+drawer; section moves and leaving close the drawer only;
    /// same-route reapply is a no-op (React's pathname dismissal).
    pub(crate) fn frame_on_route_change(
        &mut self,
        previous: Option<SettingsSection>,
        current: Option<SettingsSection>,
    ) {
        if current == Some(SettingsSection::Agents) && previous != current {
            self.agents.enter();
        }
        if current == Some(SettingsSection::Data) && previous != current {
            self.data.enter();
        }
        if current == Some(SettingsSection::Connectors) && previous != current {
            self.connectors.enter();
        }
        if current == Some(SettingsSection::Accounts) && previous != current {
            self.accounts.enter();
        }
        if current == Some(SettingsSection::Pets) && previous != current {
            self.pets.enter();
        }
        if previous == Some(SettingsSection::Data) && previous != current {
            self.data.leave();
        }
        if previous == Some(SettingsSection::Accounts) && previous != current {
            self.accounts.leave();
        }
        if previous == Some(SettingsSection::Pets) && previous != current {
            self.pets.leave();
        }
        match (previous, current) {
            (None, Some(_)) => self.reset_for_entry(),
            (Some(prev), Some(next)) if prev != next => self.drawer_open = false,
            (Some(_), None) => self.drawer_open = false,
            _ => {}
        }
    }
}

/// Sections for a role: management sees all; others lose Accounts.
pub(crate) fn visible_sections(role: Option<&str>) -> Vec<SectionEntry> {
    let management = matches!(role, Some("admin" | "super-admin"));
    SECTIONS
        .iter()
        .copied()
        .filter(|entry| management || !entry.admin_only)
        .collect()
}

/// Case-insensitive label filter (React's trimmed needle); empty keeps all.
pub(crate) fn filter_sections(sections: &[SectionEntry], query: &str) -> Vec<SectionEntry> {
    let needle = query.trim().to_lowercase();
    if needle.is_empty() {
        return sections.to_vec();
    }
    sections
        .iter()
        .copied()
        .filter(|entry| {
            i18n::text(i18n::key(entry.label_key))
                .to_lowercase()
                .contains(&needle)
        })
        .collect()
}

/// Non-empty groups in display order, each with its entries in table order.
pub(crate) fn grouped_sections(
    sections: &[SectionEntry],
) -> Vec<(&'static str, &'static str, Vec<SectionEntry>)> {
    GROUPS
        .iter()
        .filter_map(|&(group_id, label_key)| {
            let entries: Vec<SectionEntry> = sections
                .iter()
                .copied()
                .filter(|entry| entry.group_id == group_id)
                .collect();
            (!entries.is_empty()).then_some((group_id, label_key, entries))
        })
        .collect()
}

/// The role string from a 2xx `/api/auth/me` body, else `None`.
pub(crate) fn role_from_me(status: u16, body: &str) -> Option<String> {
    if !(200..300).contains(&status) {
        return None;
    }
    let value = rune::rune_json::parse_owned(body).ok()?;
    let role = value.get("role")?.as_str()?;
    (!role.is_empty()).then(|| role.to_owned())
}

fn section_entry(section: SettingsSection) -> &'static SectionEntry {
    SECTIONS
        .iter()
        .find(|entry| entry.section == section)
        .expect("every SettingsSection has a table entry")
}

/// Stable heading key per section; the app's arrival-focus hook targets it.
pub(crate) fn heading_key(section: SettingsSection) -> &'static str {
    match section {
        SettingsSection::Index => "settings-section-index",
        SettingsSection::Models => "settings-section-models",
        SettingsSection::Agents => "settings-section-agents",
        SettingsSection::Appearance => "settings-section-appearance",
        SettingsSection::Data => "settings-section-data",
        SettingsSection::Connectors => "settings-section-connectors",
        SettingsSection::Pets => "settings-section-pets",
        SettingsSection::Notifications => "settings-section-notifications",
        SettingsSection::Accounts => "settings-section-accounts",
    }
}

fn current_section(state: &AppState) -> SettingsSection {
    match state.route {
        Route::Settings(section) => section,
        _ => SettingsSection::Index,
    }
}

/// Opens the drawer; Kit's modal stack places and restores focus.
pub(crate) fn open_drawer(state: &mut AppState, _tx: &mut Tx) {
    state.settings.drawer_open = true;
}

/// Closes the drawer, restoring trigger focus (React's `closeDrawer`).
pub(crate) fn close_drawer(state: &mut AppState, tx: &mut Tx) {
    state.settings.drawer_open = false;
    tx.focus("settings-index-trigger", true);
}

/// Dialog `on_close` dismissal (Escape / facade close button).
fn dismiss_drawer(state: &mut AppState) {
    state.settings.drawer_open = false;
}

/// Best-effort role probe payload for `/api/auth/me`.
#[cfg(target_arch = "wasm32")]
async fn fetch_role() -> Option<String> {
    let request = crate::bridge::FetchRequest {
        method: "GET".to_owned(),
        url: ROLE_ENDPOINT.to_owned(),
        body: None,
    };
    match crate::bridge::fetch(&request).await {
        Ok(response) => role_from_me(response.status, &response.body),
        Err(_) => None,
    }
}

/// Probes the role; applies only while a settings route is active.
#[cfg(target_arch = "wasm32")]
pub(crate) fn spawn_settings_probe(handle: AppHandle<AppState>) {
    wasm_bindgen_futures::spawn_local(async move {
        let role = fetch_role().await;
        handle.update_if(move |state, _tx| {
            if !matches!(state.route, Route::Settings(_)) {
                return false;
            }
            let changed = state.settings.role != role;
            state.settings.role = role;
            changed
        });
    });
}

/// Searchable grouped index for sidebar and drawer (`test_prefix` = React `testId`).
fn nav_view(
    state: &AppState,
    tokens: &Tokens,
    kit: &rune_kit::Kit,
    test_prefix: &str,
    in_drawer: bool,
) -> El {
    let frame = &state.settings;
    let sections = visible_sections(frame.role.as_deref());
    let filtered = filter_sections(&sections, &frame.nav_query.text);
    let current = current_section(state);
    let transparent = rune::Color::srgb_u8(0, 0, 0).alpha(0.0);

    let mut root = col()
        .key(test_prefix.to_owned())
        .test_id(test_prefix.to_owned())
        .w_full()
        .gap(16.0)
        .child(text_input::text_input(
            tokens,
            kit,
            &frame.nav_query,
            "settings-search",
            i18n::text(i18n::key("settings.searchLabel")),
            i18n::text(i18n::key("settings.searchPlaceholder")),
            None,
            None,
            false,
            |state: &mut AppState| &mut state.settings.nav_query,
            |_: &mut AppState, _: &mut Tx| {},
            None::<fn(&mut AppState, &mut Tx)>,
        ));

    if filtered.is_empty() {
        let query = frame.nav_query.text.trim();
        let empty = i18n::format(
            i18n::key("settings.searchEmpty"),
            &[("query", i18n::Arg::Text(query))],
        );
        return root.child(
            text(empty)
                .key("settings-search-empty")
                .test_id("settings-search-empty")
                .font(type_::BODY)
                .color(tokens.text_muted()),
        );
    }

    for (group_id, group_label_key, entries) in grouped_sections(&filtered) {
        let mut group = col()
            .key(format!("{test_prefix}-group-{group_id}"))
            .w_full()
            .gap(2.0)
            .child(
                // Host-side uppercase mirrors the CSS `uppercase` transform.
                text(i18n::text(i18n::key(group_label_key)).to_uppercase())
                    .key(format!("settings-group-{group_id}"))
                    .test_id(format!("settings-group-{group_id}"))
                    .role("heading")
                    .level(2)
                    .font(GROUP_LABEL_FONT)
                    .color(tokens.text_muted())
                    .px(12.0)
                    .pb(4.0),
            );
        for entry in entries {
            let active = current == entry.section;
            let label = i18n::text(i18n::key(entry.label_key));
            let link_key = format!("settings-nav-link-{}", entry.segment);
            // Drawer activation dismisses first (React `onNavigate`), then
            // navigates — including to the current section. Kit `on_press`
            // overrides href activation, so the handler pushes the URL
            // itself (login-success precedent).
            let mut link = if in_drawer {
                let path = entry.path;
                button::link(
                    tokens,
                    kit,
                    ButtonVariant::Ghost,
                    ControlSize::Regular,
                    label,
                    path,
                    link_key,
                    false,
                    Some(move |state: &mut AppState, tx: &mut Tx| {
                        state.settings.drawer_open = false;
                        // Programmatic push_url does not fire on_url_change,
                        // so arrival focus is driven here (the gate inside
                        // arrival_focus keeps same-section activation a
                        // no-op, matching the sidebar href path).
                        let previous_route = state.route.clone();
                        if tx.push_url(path).is_ok() {
                            state.apply_url(path);
                            crate::agents_screen::spawn_load(state);
                            crate::data_screen::spawn_load(state);
                            crate::connectors_screen::spawn_load(state);
                            crate::accounts_screen::spawn_load(state);
                            crate::pets_screen::spawn_load(state);
                            #[cfg(target_arch = "wasm32")]
                            crate::settings_index_screen::spawn_index_loads(state);
                            #[cfg(target_arch = "wasm32")]
                            if previous_route != state.route {
                                crate::models_screen::load_models(state);
                            }
                            let _ =
                                crate::bridge::set_document(state.route_title(), state.locale());
                            crate::app::arrival_focus(state, tx, &previous_route);
                        }
                    }),
                )
                .w_full()
                .test_id("settings-nav-link")
            } else {
                button::link(
                    tokens,
                    kit,
                    ButtonVariant::Ghost,
                    ControlSize::Regular,
                    label,
                    entry.path,
                    link_key,
                    false,
                    None::<fn(&mut AppState, &mut Tx)>,
                )
                .w_full()
                .test_id("settings-nav-link")
            };
            if active {
                link = link.current(Current::Page);
            }
            group = group.child(
                col()
                    .key(format!("settings-nav-row-{}", entry.segment))
                    .w_full()
                    .fill(if active {
                        tokens.bg_selected()
                    } else {
                        transparent
                    })
                    .radius(tokens.radius_sm())
                    .child(link),
            );
        }
        root = root.child(group);
    }
    root
}

/// Dispatch each settings section to its own screen.
fn section_view(state: &AppState, tokens: &Tokens, cx: &mut Cx<AppState>) -> El {
    let section = current_section(state);
    if section == SettingsSection::Index {
        return crate::settings_index_screen::view(state, cx);
    }
    if section == SettingsSection::Models {
        return crate::models_screen::view(state, cx);
    }
    if section == SettingsSection::Agents {
        return crate::agents_screen::view(state, cx);
    }
    if section == SettingsSection::Appearance {
        return crate::appearance_screen::view(state, cx);
    }
    if section == SettingsSection::Notifications {
        return crate::notifications_screen::view(state, cx);
    }
    if section == SettingsSection::Data {
        return crate::data_screen::view(state, cx);
    }
    if section == SettingsSection::Connectors {
        return crate::connectors_screen::view(state, cx);
    }
    if section == SettingsSection::Accounts {
        return crate::accounts_screen::view(state, cx);
    }
    if section == SettingsSection::Pets {
        return crate::pets_screen::view(state, cx);
    }
    let key = heading_key(section);
    col().key("settings-section-body").w_full().child(
        text(i18n::text(i18n::key(section_entry(section).label_key)).to_owned())
            .key(key)
            .test_id(key)
            .role("heading")
            .level(1)
            .focusable(true)
            .tab_index(-1)
            .font(HEADING_FONT)
            .color(tokens.text_primary()),
    )
}

/// Renders the settings frame for the current section at the window width:
/// sidebar at `breakpoint-lg` and wider, header-plus-content with a drawer
/// index below it.
pub fn view(state: &AppState, cx: &mut Cx<AppState>) -> El {
    let tokens = Tokens::resolve(state.dark(cx.system_dark()));
    let kit = kit_from_tokens(tokens);
    let wide = cx.window_size().0 >= tokens.number("breakpoint-lg");
    let section = current_section(state);
    let [top, right, bottom, left] = cx.safe_area();
    // Growing past the breakpoint unmounts the drawer (derived here).
    let effective_open = state.settings.drawer_open && !wide;

    let mut header = row()
        .key("settings-header")
        .w_full()
        .justify_between()
        .items_center()
        .child(
            text(i18n::text(i18n::key("settings.title")).to_owned())
                .key("settings-title")
                .role("heading")
                .level(1)
                .font(HEADING_FONT)
                .color(tokens.text_primary()),
        );
    if !wide {
        header = header.child(
            button::button(
                tokens,
                &kit,
                ButtonVariant::Ghost,
                ControlSize::Regular,
                i18n::text(i18n::key("settings.indexOpen")),
                "settings-index-trigger",
                false,
                false,
                open_drawer,
            )
            .test_id("settings-index-trigger"),
        );
    }

    let content = col()
        .key("settings-content")
        .w_full()
        .child(section_view(state, tokens, cx));

    let mut inner = col()
        .key("settings-inner")
        .w_full()
        .max_w(1100.0)
        .px(16.0)
        .pt(24.0)
        .pb(24.0);
    if wide {
        let nav_col = col()
            .key("settings-nav-col")
            .w(256.0)
            .shrink_by(0.0)
            .gap(24.0)
            // Growing past the breakpoint unmounts the drawer for good
            // (React's resize effect): the wide sidebar mounting is the
            // resize observation point, so a later shrink cannot resurrect it.
            .on_mount(|state: &mut AppState, _tx: &mut Tx| {
                state.settings.drawer_open = false;
            })
            .child(header)
            .child(nav_view(state, tokens, &kit, "settings-nav", false));
        inner = inner.child(
            row()
                .key("settings-body")
                .w_full()
                .gap(32.0)
                .child(nav_col)
                .child(content.grow(1.0).min_w(0.0).max_w(768.0)),
        );
    } else {
        inner = inner.gap(8.0).child(header);
        if section != SettingsSection::Index {
            inner = inner.child(
                button::link(
                    tokens,
                    &kit,
                    ButtonVariant::Ghost,
                    ControlSize::Regular,
                    i18n::text(i18n::key("settings.backToSettings")),
                    "/settings",
                    "settings-back-to-settings",
                    false,
                    None::<fn(&mut AppState, &mut Tx)>,
                )
                .w_full()
                .test_id("settings-back-to-settings"),
            );
        }
        inner = inner.child(content.max_w(768.0).pt(24.0));
    }

    // Keep the entire catalogue reachable, including the final clear action.
    let root = if section == SettingsSection::Models {
        inner = inner.shrink_by(0.0);
        col().scroll(rune::ScrollSpec::default())
    } else {
        col()
    };
    let root = root
        .key("settings-screen")
        .w_full()
        .h_full()
        .items_center()
        .fill(tokens.bg_app())
        .pt(top)
        .pr(right)
        .pb(bottom)
        .pl(left)
        .child(inner);

    if !effective_open {
        return root;
    }
    let drawer_content = col()
        .key("settings-drawer-content")
        .w_full()
        .gap(12.0)
        .child(nav_view(state, tokens, &kit, "settings-drawer-nav", true))
        .child(
            row()
                .key("settings-drawer-close-row")
                .w_full()
                .justify_end()
                .child(
                    button::button(
                        tokens,
                        &kit,
                        ButtonVariant::Ghost,
                        ControlSize::Regular,
                        i18n::text(i18n::key("settings.indexClose")),
                        "settings-drawer-close",
                        false,
                        false,
                        close_drawer,
                    )
                    .test_id("settings-drawer-close"),
                ),
        );
    let mut layer = Vec::new();
    dialog::dialog(
        tokens,
        &kit,
        "settings-index-drawer",
        i18n::text(i18n::key("settings.title")),
        None,
        i18n::text(i18n::key("settings.indexClose")),
        true,
        drawer_content,
        dismiss_drawer,
        &mut layer,
    );
    rune_kit::root(root, layer)
}

#[cfg(test)]
#[path = "settings_screen_tests.rs"]
mod tests;
