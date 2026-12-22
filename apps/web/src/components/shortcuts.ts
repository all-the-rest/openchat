import type { MessageKey } from "../i18n"

export type ShortcutGroupID = "navigation" | "composer" | "overlays"

export interface ShortcutGroup {
  id: ShortcutGroupID
  label: MessageKey
}

export interface ShortcutEntry {
  id: string
  group: ShortcutGroupID
  keys: MessageKey
  label: MessageKey
}

/** Task groups in the order the help overlay renders them (#215). */
export const SHORTCUT_GROUPS: readonly ShortcutGroup[] = [
  { id: "navigation", label: "shortcuts.group.navigation" },
  { id: "composer", label: "shortcuts.group.composer" },
  { id: "overlays", label: "shortcuts.group.overlays" },
]

/**
 * Single source of truth for the shortcut reference (#215).
 *
 * Audited against the real handlers in `apps/web/src`: AppShell's global
 * keydown map (Ctrl/Cmd+K palette, Ctrl/Cmd+/ this help, Shift+N new chat,
 * Escape for the drawer), Composer's textarea (Enter sends, Shift+Enter inserts
 * a line), and the Arrow/Home/End/Enter handlers shared by the palette and the
 * menus. Standard browser keys (Tab, Space, zoom) are intentionally absent.
 */
export const SHORTCUTS: readonly ShortcutEntry[] = [
  {
    id: "palette",
    group: "navigation",
    keys: "shortcuts.keys.palette",
    label: "shortcuts.list.palette",
  },
  {
    id: "newChat",
    group: "navigation",
    keys: "shortcuts.keys.newChat",
    label: "shortcuts.list.newChat",
  },
  {
    id: "menuMove",
    group: "navigation",
    keys: "shortcuts.keys.menuMove",
    label: "shortcuts.list.menuMove",
  },
  {
    id: "menuChoose",
    group: "navigation",
    keys: "shortcuts.keys.menuChoose",
    label: "shortcuts.list.menuChoose",
  },
  {
    id: "send",
    group: "composer",
    keys: "shortcuts.keys.send",
    label: "shortcuts.list.send",
  },
  {
    id: "newline",
    group: "composer",
    keys: "shortcuts.keys.newline",
    label: "shortcuts.list.newline",
  },
  {
    id: "shortcutsHelp",
    group: "overlays",
    keys: "shortcuts.keys.shortcutsHelp",
    label: "shortcuts.list.shortcutsHelp",
  },
  {
    id: "escape",
    group: "overlays",
    keys: "shortcuts.keys.escape",
    label: "shortcuts.list.escape",
  },
]
