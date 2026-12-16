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
 * The `share_target` (GET form, #86). Chromium appends the registered
 * `params` values to `action` when the installed PWA is picked from the
 * OS share sheet. There is deliberately no `files` param: file sharing
 * requires the POST/multipart form plus a BFF stash for the
 * unauthenticated round trip, deferred in
 * `docs/implementation/49-share-target.md`.
 */
export interface ShareTarget {
  action: string
  method: "GET"
  params: {
    title: string
    text: string
    url: string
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
      method: "GET",
      params: { title: "title", text: "text", url: "url" },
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
