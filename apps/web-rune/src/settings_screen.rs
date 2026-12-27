//! Full-app settings frame (migration M1, #165/#261): the searchable,
//! grouped settings index and its responsive shell, mirroring React's
//! `SettingsLayout` / `SettingsNav` / `SettingsIndexDrawer`. The frame owns
//! only nav query, drawer visibility and the probed account role; every
//! section body is a placeholder heading for follow-up slices (ServerStatus
//! index, Appearance, Notifications, Models, Agents, Data, Connectors incl.
//! the API-owned `/settings/connectors` island question, Pets, Accounts).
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
    theme::Tokens,
};

/// React `text-xl font-semibold` (20pt/600, 28pt line height).
const HEADING_FONT: TextStyle = TextStyle::new(20.0, 600.0).lh(28.0);
/// React `text-xs font-medium` group label (12pt, 17pt line height).
const GROUP_LABEL_FONT: TextStyle = TextStyle::new(12.0, 500.0).lh(17.0);

const ROLE_ENDPOINT: &str = "/api/auth/me";

/// One settings destination, mirroring `sections.ts`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct SectionEntry {
    pub(crate) section: SettingsSection,
    pub(crate) path: &'static str,
    pub(crate) label_key: &'static str,
    pub(crate) group_id: &'static str,
    pub(crate) segment: &'static str,
    pub(crate) admin_only: bool,
}

/// Group ids and label keys in display order (`SETTINGS_GROUPS`).
pub(crate) const GROUPS: [(&str, &str); 6] = [
    ("identity", "settings.group.identity"),
    ("appBehaviour", "settings.group.appBehaviour"),
    ("dataPrivacy", "settings.group.dataPrivacy"),
    ("integrations", "settings.group.integrations"),
    ("companion", "settings.group.companion"),
    ("administration", "settings.group.administration"),
];

/// All settings destinations in table order (`SETTINGS_SECTIONS`).
pub(crate) const SECTIONS: [SectionEntry; 9] = [
    SectionEntry {
        section: SettingsSection::Index,
        path: "/settings",
        label_key: "settings.navOverview",
        group_id: "identity",
        segment: "index",
        admin_only: false,
    },
    SectionEntry {
        section: SettingsSection::Models,
        path: "/settings/models",
        label_key: "settings.navModels",
        group_id: "appBehaviour",
        segment: "models",
        admin_only: false,
    },
    SectionEntry {
        section: SettingsSection::Agents,
        path: "/settings/agents",
        label_key: "settings.navAgents",
        group_id: "appBehaviour",
        segment: "agents",
        admin_only: false,
    },
    SectionEntry {
        section: SettingsSection::Appearance,
        path: "/settings/appearance",
        label_key: "settings.navAppearance",
        group_id: "appBehaviour",
        segment: "appearance",
        admin_only: false,
    },
    SectionEntry {
        section: SettingsSection::Data,
        path: "/settings/data",
        label_key: "settings.navData",
        group_id: "dataPrivacy",
        segment: "data",
        admin_only: false,
    },
    SectionEntry {
        section: SettingsSection::Connectors,
        path: "/settings/connectors",
        label_key: "settings.navConnectors",
        group_id: "integrations",
        segment: "connectors",
        admin_only: false,
    },
    SectionEntry {
        section: SettingsSection::Pets,
        path: "/settings/pets",
        label_key: "pets.title",
        group_id: "companion",
        segment: "pets",
        admin_only: false,
    },
    SectionEntry {
        section: SettingsSection::Notifications,
        path: "/settings/notifications",
        label_key: "notifications.title",
        group_id: "appBehaviour",
        segment: "notifications",
        admin_only: false,
    },
    SectionEntry {
        section: SettingsSection::Accounts,
        path: "/settings/accounts",
        label_key: "accounts.title",
        group_id: "administration",
        segment: "accounts",
        admin_only: true,
    },
];

/// Frame-local state. `role` mirrors the auth provider (retained across
/// entries); query and drawer reset per visit like React's remount.
pub struct SettingsFrameState {
    pub(crate) nav_query: TextEdit,
    pub(crate) drawer_open: bool,
    pub(crate) role: Option<String>,
}

impl Default for SettingsFrameState {
    fn default() -> Self {
        Self {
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

/// Route-change dismissal seam (no focus restore). `apply_url` drives the
/// same transition via `frame_on_route_change`; kept for link presses.
#[allow(dead_code)]
pub(crate) fn navigate_dismiss(state: &mut AppState, _tx: &mut Tx) {
    state.settings.drawer_open = false;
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
fn nav_view(state: &AppState, tokens: &Tokens, kit: &rune_kit::Kit, test_prefix: &str) -> El {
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
            let mut link = button::link(
                tokens,
                kit,
                ButtonVariant::Ghost,
                ControlSize::Regular,
                i18n::text(i18n::key(entry.label_key)),
                entry.path,
                format!("settings-nav-link-{}", entry.segment),
                false,
                None::<fn(&mut AppState, &mut Tx)>,
            )
            .w_full()
            .test_id("settings-nav-link");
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

/// Placeholder section body: the arrival-focus heading (module docs).
fn section_view(state: &AppState, tokens: &Tokens) -> El {
    let section = current_section(state);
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
        .child(section_view(state, tokens));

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
            .child(header)
            .child(nav_view(state, tokens, &kit, "settings-nav"));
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

    let root = col()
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
        .child(nav_view(state, tokens, &kit, "settings-drawer-nav"))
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
