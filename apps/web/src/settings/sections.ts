import type { AccountRole } from "@openchat/contracts"
import type { MessageKey } from "../i18n"

/**
 * The settings destinations (#214). This table is the single source of truth
 * for the grouped index in `SettingsLayout` and the settings commands in the
 * command palette; both read path, label and group from here so they cannot
 * drift apart.
 */

/** Concerns the index groups its entries by, in display order. */
export type SettingsGroupID =
  | "identity"
  | "appBehaviour"
  | "dataPrivacy"
  | "integrations"
  | "companion"
  | "administration"

export interface SettingsGroup {
  id: SettingsGroupID
  label: MessageKey
}

export const SETTINGS_GROUPS: readonly SettingsGroup[] = [
  { id: "identity", label: "settings.group.identity" },
  { id: "appBehaviour", label: "settings.group.appBehaviour" },
  { id: "dataPrivacy", label: "settings.group.dataPrivacy" },
  { id: "integrations", label: "settings.group.integrations" },
  { id: "companion", label: "settings.group.companion" },
  { id: "administration", label: "settings.group.administration" },
]

export interface SettingsSection {
  to: string
  label: MessageKey
  group: SettingsGroupID
  /** Exact match for the index entry; sub-views are matched by prefix. */
  end?: boolean
  /** Only for accounts with a management role (#94). */
  adminOnly?: boolean
}

/** The settings sub-views (MV-01 plus notifications, #76), the overview (#78) and accounts (#94). */
export const SETTINGS_SECTIONS: readonly SettingsSection[] = [
  { to: "/settings", label: "settings.navOverview", group: "identity", end: true },
  { to: "/settings/models", label: "settings.navModels", group: "appBehaviour" },
  { to: "/settings/agents", label: "settings.navAgents", group: "appBehaviour" },
  { to: "/settings/appearance", label: "settings.navAppearance", group: "appBehaviour" },
  { to: "/settings/data", label: "settings.navData", group: "dataPrivacy" },
  { to: "/settings/connectors", label: "settings.navConnectors", group: "integrations" },
  { to: "/settings/pets", label: "pets.title", group: "companion" },
  { to: "/settings/notifications", label: "notifications.title", group: "appBehaviour" },
  {
    to: "/settings/accounts",
    label: "accounts.title",
    group: "administration",
    adminOnly: true,
  },
]

/** Admin-only sections need a management role; Basic mode has none. */
export function visibleSections(role: AccountRole | null): readonly SettingsSection[] {
  if (role === "admin" || role === "super-admin") return SETTINGS_SECTIONS
  return SETTINGS_SECTIONS.filter((section) => !section.adminOnly)
}
