/**
 * PWA shell: offline state, install hint and deployment updates.
 *
 * The manifest generator sources its name/description from these descriptors
 * (`pwa.name`, `pwa.shortName`, `pwa.description`), so the install metadata and
 * the in-app notices share one English source. German lives in the PO catalog.
 */
import { msg } from "@lingui/core/macro"

export const pwa = {
  "pwa.name": msg({ id: "pwa.name", message: "OpenChat" }),
  "pwa.shortName": msg({ id: "pwa.shortName", message: "OpenChat" }),
  "pwa.description": msg({
    id: "pwa.description",
    message: "A self-hosted workspace for your agent, available offline.",
  }),
  // Home-screen shortcut labels (#86), sourced into the manifest by
  // `scripts/pwa-manifest.ts` exactly like `pwa.name` above. The single
  // `lang: "en"` manifest cannot localize them; the German entries keep
  // catalog parity only.
  "pwa.shortcutNewChat": msg({ id: "pwa.shortcutNewChat", message: "New chat" }),
  "pwa.shortcutSearch": msg({ id: "pwa.shortcutSearch", message: "Search" }),
  // Share-arrival announcement (#86): polite live-region text the landing
  // page sets only on the share handoff — never on suggestion fills,
  // plain mounts or typed input.
  "pwa.shareFilled": msg({ id: "pwa.shareFilled", message: "Shared text added to your draft." }),
  // POST share-target arrival (#105): files land as pending chips, never sent.
  "pwa.shareFilesFilled": msg({ id: "pwa.shareFilesFilled", message: "Shared files added to your draft." }),
  // Ingest/claim failures, one honest line each - the landing page shows them
  // as a dismissible banner and never fakes success.
  "pwa.shareErrorTooLarge": msg({ id: "pwa.shareErrorTooLarge", message: "The shared files are too large. The limit is 20 MiB per file and in total." }),
  "pwa.shareErrorTooMany": msg({ id: "pwa.shareErrorTooMany", message: "Too many files were shared at once." }),
  "pwa.shareErrorBusy": msg({ id: "pwa.shareErrorBusy", message: "Too many shares arrived at once. Try again in a minute." }),
  "pwa.shareErrorInvalid": msg({ id: "pwa.shareErrorInvalid", message: "The shared content could not be read." }),
  "pwa.shareErrorExpired": msg({ id: "pwa.shareErrorExpired", message: "The shared content is no longer available. Share it again." }),
  "pwa.shareErrorFailed": msg({ id: "pwa.shareErrorFailed", message: "The shared content could not be loaded. Share it again." }),

  "offline.title": msg({ id: "offline.title", message: "You are offline" }),
  "offline.hint": msg({
    id: "offline.hint",
    message: "OpenChat needs a connection to load chats and send messages. Reconnect to continue.",
  }),
  "offline.composerHint": msg({
    id: "offline.composerHint",
    message: "Sending is unavailable while offline. Reconnect to start a new prompt.",
  }),

  "offline.draftPending": msg({ id: "offline.draftPending", message: "Local draft. Nothing is sent on reconnect. Check the conversation before sending again." }),
  "offline.draftDiscard": msg({ id: "offline.draftDiscard", message: "Discard local draft" }),
  "offline.draftDiscardFailed": msg({ id: "offline.draftDiscardFailed", message: "The draft could not be discarded. Your text remains in the editor." }),
  "offline.draftHint": msg({ id: "offline.draftHint", message: "Edit your local draft while offline. Nothing is sent automatically; send it yourself when connected." }),
  "offline.draftStorageWarning": msg({ id: "offline.draftStorageWarning", message: "This draft is not confirmed saved on this device. Keep this tab open." }),

  "offline.draftClearWarning": msg({ id: "offline.draftClearWarning", message: "The saved draft could not be removed. It may return on reload." }),

  "update.title": msg({ id: "update.title", message: "A new version is available" }),
  "update.hint": msg({
    id: "update.hint",
    message: "Close other OpenChat tabs, then reload when you are ready.",
  }),
  "update.reload": msg({ id: "update.reload", message: "Reload to update" }),
  "update.dismiss": msg({ id: "update.dismiss", message: "Later" }),
  "update.streamingHint": msg({
    id: "update.streamingHint",
    message: "Wait for the current answer to finish before reloading.",
  }),

  "install.hint": msg({
    id: "install.hint",
    message: "Install OpenChat on this device for quick access.",
  }),
  "install.install": msg({ id: "install.install", message: "Install" }),
  "install.dismiss": msg({ id: "install.dismiss", message: "Dismiss" }),
} as const
