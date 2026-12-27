//! Settings destinations and groups, mirroring React's `sections.ts`
//! (the single source of truth for the settings index and palette).

use crate::app_router::SettingsSection;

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
