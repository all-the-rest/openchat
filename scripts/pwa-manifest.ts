/**
 * Single source of truth for the committed web app manifest.
 *
 * `scripts/icons.ts` derives the icon list here and writes the JSON into
 * `apps/web/public/manifest.webmanifest`, so the manifest and the generated PNG
 * set cannot drift apart. Name/description come from the compiled English
 * catalog (the `pwa.*` messages), not from a second copy of the text.
 */
import { I18n } from "@lingui/core"
import { messages as english } from "../apps/web/src/locales/en/messages.ts"

export const THEME_COLOR = "#0f1115"
export const BACKGROUND_COLOR = "#0f1115"
export const MANIFEST_PATH = "manifest.webmanifest"

export interface ManifestIcon {
  src: string
  sizes: string
  type: "image/png"
  purpose?: "any" | "maskable"
}

/** One home-screen shortcut (`shortcuts[]`): label, target URL, icon(s). */
export interface ManifestShortcut {
  name: string
  short_name: string
  url: string
  icons: ManifestIcon[]
}

/**
 * The `share_target` (#86 GET text leg, #105 POST/files leg). Chromium sends
 * the registered `params` to `action` when the installed PWA is picked from
 * the OS share sheet. With files the method must be POST and the encoding
 * multipart: the BFF stashes the files behind a one-time token and redirects
 * into the app. Text-only shares still land as a `/share?title=…` draft, the
 * same URL the original GET form produced.
 */
export interface ShareTargetFileParam {
  name: string
  accept: string[]
}

export interface ShareTarget {
  action: string
  method: "POST"
  enctype: "multipart/form-data"
  params: {
    title: string
    text: string
    url: string
    files: ShareTargetFileParam[]
  }
}

export interface WebAppManifest {
  name: string
  short_name: string
  description: string
  start_url: string
  scope: string
  display: "standalone"
  background_color: string
  theme_color: string
  categories: string[]
  lang: string
  icons: ManifestIcon[]
  shortcuts: ManifestShortcut[]
  share_target: ShareTarget
}

/** GET share-target action route (App.tsx `/share`, inside the protected shell). */
export const SHARE_TARGET_ACTION = "/share"

/**
 * What the OS file picker may offer: exactly the extensions the chat-file
 * upload sniffs and accepts (`file-sniff.ts`), so a shared file is not
 * promised a preview it will fail to store.
 */
export const SHARE_FILE_ACCEPT = [
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "application/pdf",
  "text/plain",
  "text/markdown",
  "text/csv",
  "application/json",
  "application/zip",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
]

/** Shortcut icon: the committed 192 px app icon, reused for both shortcuts. */
export const SHORTCUT_ICON = {
  src: "icons/icon-192.png",
  sizes: "192x192",
  type: "image/png",
} as const

export const ICON_FILES = [
  { file: "icon-192.png", size: 192, purpose: "any" },
  { file: "icon-512.png", size: 512, purpose: "any" },
  { file: "icon-maskable-512.png", size: 512, purpose: "maskable" },
  { file: "apple-touch-icon-180.png", size: 180, purpose: "any" },
  { file: "favicon-16.png", size: 16, purpose: "any" },
  { file: "favicon-32.png", size: 32, purpose: "any" },
  { file: "favicon-48.png", size: 48, purpose: "any" },
] as const

/** Builds the manifest from the English catalog plus the icon file list. */
export function buildManifest(): WebAppManifest {
  const i18n = new I18n({ locale: "en", messages: { en: english } })
  return {
    name: i18n._("pwa.name"),
    short_name: i18n._("pwa.shortName"),
    description: i18n._("pwa.description"),
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: BACKGROUND_COLOR,
    theme_color: THEME_COLOR,
    categories: ["productivity", "utilities"],
    lang: "en",
    // Home-screen long-press shortcuts (#86). The manifest is a single
    // `lang: "en"` document, so these labels are English only — there is
    // no per-locale shortcut name; the German catalog entries exist for
    // parity, not because the installed shortcut localizes.
    shortcuts: [
      {
        name: i18n._("pwa.shortcutNewChat"),
        short_name: i18n._("pwa.shortcutNewChat"),
        url: "/",
        icons: [{ ...SHORTCUT_ICON }],
      },
      {
        name: i18n._("pwa.shortcutSearch"),
        short_name: i18n._("pwa.shortcutSearch"),
        url: "/search",
        icons: [{ ...SHORTCUT_ICON }],
      },
    ],
    share_target: {
      action: SHARE_TARGET_ACTION,
      method: "POST",
      enctype: "multipart/form-data",
      params: {
        title: "title",
        text: "text",
        url: "url",
        files: [{ name: "files", accept: [...SHARE_FILE_ACCEPT] }],
      },
    },
    icons: ICON_FILES.map(({ file, size, purpose }) => ({
      src: `icons/${file}`,
      sizes: `${size}x${size}`,
      type: "image/png" as const,
      ...(purpose === "maskable" ? { purpose: "maskable" as const } : {}),
    })),
  }
}

/** Stable JSON with a trailing newline, safe to commit and compare in tests. */
export function manifestJson(): string {
  return `${JSON.stringify(buildManifest(), null, 2)}\n`
}
