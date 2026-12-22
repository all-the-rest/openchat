/**
 * Keyboard-shortcuts help overlay.
 *
 * Explicit ids keep the public `t("key")` API stable; the German text lives in
 * `src/locales/de/messages.po`.
 */
import { msg } from "@lingui/core/macro"

export const shortcuts = {
  "shortcuts.title": msg({ id: "shortcuts.title", message: "Keyboard shortcuts" }),
  "shortcuts.close": msg({ id: "shortcuts.close", message: "Close keyboard shortcuts" }),

  "shortcuts.group.navigation": msg({
    id: "shortcuts.group.navigation",
    message: "Navigation",
  }),
  "shortcuts.group.composer": msg({ id: "shortcuts.group.composer", message: "Composer" }),
  "shortcuts.group.overlays": msg({ id: "shortcuts.group.overlays", message: "Overlays" }),

  "shortcuts.keys.palette": msg({ id: "shortcuts.keys.palette", message: "Ctrl/Cmd + K" }),
  "shortcuts.keys.newChat": msg({ id: "shortcuts.keys.newChat", message: "Shift + N" }),
  "shortcuts.keys.menuMove": msg({
    id: "shortcuts.keys.menuMove",
    message: "Arrow keys / Home / End",
  }),
  "shortcuts.keys.menuChoose": msg({ id: "shortcuts.keys.menuChoose", message: "Enter" }),
  "shortcuts.keys.send": msg({ id: "shortcuts.keys.send", message: "Enter" }),
  "shortcuts.keys.newline": msg({ id: "shortcuts.keys.newline", message: "Shift + Enter" }),
  "shortcuts.keys.shortcutsHelp": msg({
    id: "shortcuts.keys.shortcutsHelp",
    message: "Ctrl/Cmd + /",
  }),
  "shortcuts.keys.escape": msg({ id: "shortcuts.keys.escape", message: "Escape" }),

  "shortcuts.list.palette": msg({
    id: "shortcuts.list.palette",
    message: "Open the command palette",
  }),
  "shortcuts.list.newChat": msg({ id: "shortcuts.list.newChat", message: "Start a new chat" }),
  "shortcuts.list.menuMove": msg({
    id: "shortcuts.list.menuMove",
    message: "Move through menus and lists",
  }),
  "shortcuts.list.menuChoose": msg({
    id: "shortcuts.list.menuChoose",
    message: "Choose the highlighted item",
  }),
  "shortcuts.list.send": msg({ id: "shortcuts.list.send", message: "Send the message" }),
  "shortcuts.list.newline": msg({ id: "shortcuts.list.newline", message: "Insert a new line" }),
  "shortcuts.list.shortcutsHelp": msg({
    id: "shortcuts.list.shortcutsHelp",
    message: "Open or close this shortcut reference",
  }),
  "shortcuts.list.escape": msg({
    id: "shortcuts.list.escape",
    message: "Close an overlay or stop editing",
  }),
} as const
