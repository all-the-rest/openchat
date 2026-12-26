/**
 * Message descriptors shared with the Rune UI and its route/document labels.
 *
 * The Lingui catalogs remain the source of truth; `i18n:rune` converts these
 * entries into the embedded Rune catalog at build time.
 */
import { msg } from "@lingui/core/macro"

export const rune = {
  "surface.enqueue": msg({ id: "surface.enqueue", message: "Queue a message" }),
  "surface.queued": msg({ id: "surface.queued", message: "Queued messages: {count}" }),
  "app.route.home": msg({ id: "app.route.home", message: "Home" }),
  "app.route.acceptInvite": msg({
    id: "app.route.acceptInvite",
    message: "Accept invitation",
  }),
  "app.route.sharedChat": msg({ id: "app.route.sharedChat", message: "Shared chat" }),
  "app.route.share": msg({ id: "app.route.share", message: "Share" }),
  "app.route.chat": msg({ id: "app.route.chat", message: "Chat" }),
  "app.route.artifact": msg({ id: "app.route.artifact", message: "Artifact" }),
  "app.route.notFound": msg({ id: "app.route.notFound", message: "Page not found" }),
  "app.route.preview": msg({ id: "app.route.preview", message: "Development preview" }),
} as const
