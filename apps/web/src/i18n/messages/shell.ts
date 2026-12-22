/**
 * App shell, navigation and host status.
 *
 * Explicit ids keep the public `t("key")` API stable; the German text lives in
 * `src/locales/de/messages.po`.
 */
import { msg } from "@lingui/core/macro"

export const shell = {
  "app.name": msg({ id: "app.name", message: "OpenChat" }),
  "app.tagline": msg({ id: "app.tagline", message: "A workspace for your agent." }),
  "app.loading": msg({ id: "app.loading", message: "Loading…" }),

  "host.unreachable": msg({ id: "host.unreachable", message: "OpenCode host not reachable" }),
  "host.unreachableHint": msg({ id: "host.unreachableHint", message: "The app is running, but the OpenCode host did not answer. Retry once the tunnel is back." }),
  "host.retry": msg({ id: "host.retry", message: "Retry" }),

  "nav.skipToContent": msg({ id: "nav.skipToContent", message: "Skip to content" }),
  "nav.openSidebar": msg({ id: "nav.openSidebar", message: "Open chat list" }),
  "nav.closeSidebar": msg({ id: "nav.closeSidebar", message: "Close chat list" }),
  "nav.collapseSidebar": msg({ id: "nav.collapseSidebar", message: "Collapse sidebar" }),
  "nav.expandSidebar": msg({ id: "nav.expandSidebar", message: "Expand sidebar" }),
  "diagnostics.open": msg({ id: "diagnostics.open", message: "Diagnostics" }),
  "nav.chats": msg({ id: "nav.chats", message: "Chats" }),
  "nav.sessionsLabel": msg({ id: "nav.sessionsLabel", message: "Chat sessions" }),
  "nav.newChat": msg({ id: "nav.newChat", message: "New chat" }),
  "nav.main": msg({ id: "nav.main", message: "Main navigation" }),
  "nav.search": msg({ id: "nav.search", message: "Search" }),
  "nav.apps": msg({ id: "nav.apps", message: "Apps" }),
  "nav.worktrees": msg({ id: "nav.worktrees", message: "Worktrees" }),
  "nav.library": msg({ id: "nav.library", message: "Library" }),
  "nav.settings": msg({ id: "nav.settings", message: "Settings" }),
  "nav.approvals": msg({ id: "nav.approvals", message: "Approvals" }),
  "api.tooManySeconds": msg({
    id: "api.tooManySeconds",
    message: "Too many requests — try again in {seconds} seconds.",
  }),

  "menu.trigger": msg({ id: "menu.trigger", message: "Open menu" }),
  "menu.label": msg({ id: "menu.label", message: "App menu" }),


  "notFound.title": msg({ id: "notFound.title", message: "Page not found" }),
  "notFound.description": msg({
    id: "notFound.description",
    message: "The page {path} does not exist or has moved.",
  }),
  "notFound.newChat": msg({ id: "notFound.newChat", message: "Start a new chat" }),
  "notFound.searchChats": msg({ id: "notFound.searchChats", message: "Search chats" }),
} as const
