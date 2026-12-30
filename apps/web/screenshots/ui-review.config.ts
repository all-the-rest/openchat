// UI-review route manifest: captured pages/states. Auth routes use the real
// login form; the seed project writes session IDs once per run.

import { expect, type Page } from "@playwright/test"
import { readFileSync } from "node:fs"
import { isAbsolute, resolve } from "node:path"
import process from "node:process"
import {
  waitForAppsInventory,
  waitForCommandPalette,
  waitForRichChat,
  waitForSearchResults,
  waitForToolOutput,
} from "./waits"

export type UiReviewState = "filled" | "empty"
export type UiReviewViewport = "mobile" | "tablet" | "desktop" | "wide"
export type UiReviewAuth = "user" | "none"

/** `theme`/`locale` seed localStorage before mount; `action` runs after load. */
export type UiReviewTheme = "dark" | "light"
export type UiReviewLocale = "en" | "de"
export type UiReviewVariantAction = "start-dictation"

export interface UiReviewVariant {
  name: string
  theme?: UiReviewTheme
  locale?: UiReviewLocale
  action?: UiReviewVariantAction
  /** Viewports that get this variant; defaults to every route viewport. */
  viewports?: UiReviewViewport[]
}

export interface UiReviewViewportSize {
  width: number
  height: number
}

export interface UiReviewClickStep {
  kind: "click"
  /** Landmarks; `page` = unscoped (the native protected shell has no `main` landmark; its app bar is `banner`). */
  scope: "banner" | "complementary" | "page"
  role: "link" | "button"
  name?: string
  /** Target by test id instead of accessible name, for chrome without a stable one. */
  testid?: string
  within?: string
}

export interface UiReviewGotoStep {
  kind: "goto"
  path: string
  reason: string
}

export type UiReviewNavStep = UiReviewClickStep | UiReviewGotoStep

export type UiReviewSeed = () => Promise<Record<string, unknown>>

/** Scenario keys of the seed file, in the order `seedAll()` creates them. */
export const uiReviewSeedKeys = ["rich", "tools", "error", "empty"] as const

export type UiReviewSeedKey = (typeof uiReviewSeedKeys)[number]

export interface UiReviewSeedRecord {
  sessionId: string
}

export type UiReviewSeedFile = Record<UiReviewSeedKey, UiReviewSeedRecord>

export interface UiReviewRoute {
  name: string
  path: string
  states: UiReviewState[]
  auth?: UiReviewAuth
  viewports?: UiReviewViewport[]
  note?: string
  /** Native document title (`route_title_key`) in English; see `expectedTitleDe`. */
  expectedTitle: string
  /** German variant of the route title; defaults to `expectedTitle` when equal. */
  expectedTitleDe?: string
  seeds?: Partial<Record<UiReviewState, UiReviewSeed>>
  leadingSections?: number
  trailingSections?: number
  scrollContainerSelector?: string
  waitForContentReady?: (page: Page) => Promise<void>
  nav?: UiReviewNavStep[]
  variants?: UiReviewVariant[]
}

export interface UiReviewConfig {
  outputDir: string
  primaryOrigin: string
  viewportSizes: Record<UiReviewViewport, UiReviewViewportSize>
  scrollContainerSelector?: string
  routes: UiReviewRoute[]
}

/** Development credentials for the seeded BFF: its user default and password. */
export const uiReviewUser = "owner@localhost"
export const uiReviewPassword = "test-password"
/** Environment variable that points setup project and workers at the seed file. */
export const uiReviewSeedFileEnv = "UI_REVIEW_SEEDS"
export const uiReviewSeedFileDefault = "test-results/ui-review-seeds.json"

/** Absolute seed path; the config sets it so every process reads the same file. */
export function uiReviewSeedFilePath(): string {
  const configured = process.env[uiReviewSeedFileEnv] ?? uiReviewSeedFileDefault
  return isAbsolute(configured) ? configured : resolve(process.cwd(), configured)
}

const ORIGIN = "http://127.0.0.1:5173"
const ALL_VIEWPORTS: UiReviewViewport[] = ["mobile", "tablet", "desktop", "wide"]

let seedFileCache: UiReviewSeedFile | undefined

/** Memoised read of the setup project's seed file; missing seeds are an error. */
function loadSeeds(): UiReviewSeedFile {
  if (seedFileCache) return seedFileCache
  const file = uiReviewSeedFilePath()
  let raw: string
  try {
    raw = readFileSync(file, "utf8")
  } catch (cause) {
    throw new Error(
      `ui-review seeds are missing at ${file}. The "seed" project ` +
        `(screenshots/seed.setup.ts) writes them once before the viewport projects run, so ` +
        `run the whole set with \`pnpm --filter @openchat/web run test:screenshots\` rather ` +
        `than selecting a single viewport project.`,
      { cause },
    )
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw) as unknown
  } catch (cause) {
    throw new Error(`ui-review seeds at ${file} are not valid JSON`, { cause })
  }
  const record = (parsed ?? {}) as Partial<Record<UiReviewSeedKey, Partial<UiReviewSeedRecord>>>
  const seeds = {} as UiReviewSeedFile
  for (const key of uiReviewSeedKeys) {
    const sessionId = record[key]?.sessionId
    if (typeof sessionId !== "string" || sessionId.length === 0) {
      throw new Error(
        `ui-review seeds at ${file} have no session id for "${key}"; the file is stale or ` +
          `incomplete. Delete it and re-run the screenshot set so the "seed" project ` +
          `recreates it.`,
      )
    }
    seeds[key] = { sessionId }
  }
  seedFileCache = seeds
  return seeds
}

function seededSession(key: UiReviewSeedKey): UiReviewSeed {
  return async () => ({ sessionId: loadSeeds()[key].sessionId })
}

const seedRichChat = seededSession("rich")
const seedToolsChat = seededSession("tools")
const seedErrorChat = seededSession("error")
const seedEmptyChat = seededSession("empty")

const chatTranscript: UiReviewNavStep[] = [
  {
    kind: "goto",
    path: "/c/:sessionId",
    reason: "Dynamic detail route created by the seed; the sidebar label is not stable enough to click.",
  },
]

const searchQuery = "/search?scope=all&q=opencode"
const searchNoHits = "/search?scope=all&q=nothing"

/** Theme/locale variants at the layout extremes; base captures stay light. */
const DARK: UiReviewVariant = { name: "dark", theme: "dark", viewports: ["mobile", "desktop"] }
const GERMAN: UiReviewVariant = { name: "de", locale: "de", viewports: ["mobile", "desktop"] }

export const uiReviewConfig: UiReviewConfig = {
  outputDir: "ui-review",
  primaryOrigin: ORIGIN,
  // Must match the screenshot projects in playwright.screenshots.config.ts.
  viewportSizes: {
    mobile: { width: 390, height: 844 },
    tablet: { width: 820, height: 1180 },
    desktop: { width: 1440, height: 900 },
    wide: { width: 1920, height: 1080 },
  },
  routes: [
    {
      name: "accept-invite",
      path: "/accept-invite",
      expectedTitle: "Accept invitation",
      expectedTitleDe: "Einladung annehmen",
      states: ["empty"],
      auth: "none",
      viewports: ALL_VIEWPORTS,
      note: "Public one-time invite form. The demo token lives in the URL fragment and is never sent to the BFF.",
      nav: [
        {
          kind: "goto",
          path: "/accept-invite#token=demoInviteToken0123456789",
          reason: "Invite acceptance is only reachable through the mailed link.",
        },
      ],
      variants: [DARK, GERMAN],
    },
    {
      name: "accounts-invite",
      path: "/settings/accounts",
      expectedTitle: "Accounts",
      expectedTitleDe: "Konten",
      states: ["empty"],
      auth: "user",
      viewports: ["mobile", "desktop"],
      note: "Super-admin account settings after revealing a fresh one-time invite link.",
      nav: [
        {
          kind: "goto",
          path: "/settings/accounts",
          reason: "Admin-only deep link; the sidebar entry sits in a collapsed menu on mobile.",
        },
        { kind: "click", scope: "page", role: "button", testid: "invite-create" },
      ],
      // `invite-hide` only enters the tree once creation succeeded and the invite is revealed (the link itself is a JS-host overlay, never a Rust node).
      waitForContentReady: async (page) => {
        await page.getByTestId("invite-hide").waitFor({ state: "visible", timeout: 30_000 })
      },
      variants: [DARK, GERMAN],
    },
    {
      name: "login",
      path: "/login",
      expectedTitle: "Sign in",
      expectedTitleDe: "Anmelden",
      states: ["empty"],
      auth: "none",
      viewports: ALL_VIEWPORTS,
      nav: [
        {
          kind: "goto",
          path: "/login",
          reason: "Route guard: unauthenticated visitors land here, so the form is reviewed directly.",
        },
      ],
      variants: [DARK, GERMAN],
    },
    {
      name: "landing",
      path: "/",
      expectedTitle: "Home",
      expectedTitleDe: "Startseite",
      states: ["empty"],
      auth: "user",
      viewports: ALL_VIEWPORTS,
      note: "Transcript empty state. The sidebar lists the four sessions the seed project created for this run, in creation order. At narrow widths the native shell renders the session panel inline below the landing composer, so there is no separate drawer state to capture.",
      variants: [DARK, GERMAN],
    },
    {
      name: "shell-menu",
      path: "/",
      expectedTitle: "Home",
      expectedTitleDe: "Startseite",
      states: ["empty"],
      auth: "user",
      viewports: ["mobile", "tablet"],
      note: "The native command palette at the narrow layouts (the React app-bar overflow menu is gone): Search, Apps, Worktrees, Library, Settings and New chat. The session list stays in the inline panel.",
      nav: [
        {
          kind: "click",
          scope: "banner",
          role: "button",
          testid: "palette-open",
        },
      ],
      waitForContentReady: waitForCommandPalette,
    },
    {
      name: "chat-rich",
      path: "/c/:sessionId",
      expectedTitle: "Chat",
      states: ["filled"],
      auth: "user",
      viewports: ALL_VIEWPORTS,
      seeds: { filled: seedRichChat },
      nav: chatTranscript,
      scrollContainerSelector: '[data-testid="chat-transcript"]',
      waitForContentReady: waitForRichChat,
      variants: [DARK, GERMAN],
    },
    {
      name: "chat-tools",
      path: "/c/:sessionId",
      expectedTitle: "Chat",
      states: ["filled"],
      auth: "user",
      viewports: ["mobile", "desktop"],
      seeds: { filled: seedToolsChat },
      nav: chatTranscript,
      scrollContainerSelector: '[data-testid="chat-transcript"]',
      waitForContentReady: waitForToolOutput,
      // No "expanded" variant: native tool parts render fully expanded as
      // plain paragraphs, so the base capture already shows that state.
      variants: [DARK],
    },
    {
      name: "chat-error",
      path: "/c/:sessionId",
      expectedTitle: "Chat",
      states: ["filled"],
      auth: "user",
      viewports: ["mobile", "desktop"],
      seeds: { filled: seedErrorChat },
      nav: chatTranscript,
      scrollContainerSelector: '[data-testid="chat-transcript"]',
      waitForContentReady: async (page) => {
        await expect(page.getByTestId("message-assistant").last()).toContainText(
          "The provider failed before it could answer.",
          { timeout: 30_000 },
        )
      },
    },
    {
      name: "search",
      path: searchQuery,
      expectedTitle: "Search",
      expectedTitleDe: "Suche",
      states: ["filled"],
      auth: "user",
      viewports: ALL_VIEWPORTS,
      note: "Grouped multi-source search over the fake fixtures: workspace and web hits for 'opencode', web citations with provider and hostname, the source toggles including a disabled one.",
      scrollContainerSelector: '[data-testid="search-scroll-container"]',
      nav: [
        {
          kind: "goto",
          path: searchQuery,
          reason: "The query lives in the URL, so the page loads straight into a result set.",
        },
      ],
      waitForContentReady: waitForSearchResults,
      variants: [DARK, GERMAN],
    },
    {
      name: "search-empty",
      path: searchNoHits,
      expectedTitle: "Search",
      expectedTitleDe: "Suche",
      states: ["empty"],
      auth: "user",
      viewports: ["mobile", "desktop"],
      note: "A query with no matches: the empty-result announcement instead of an empty page.",
      nav: [
        {
          kind: "goto",
          path: searchNoHits,
          reason: "Empty state is a real query, not a blank field.",
        },
      ],
      variants: [DARK],
    },
    {
      name: "apps",
      path: "/apps",
      expectedTitle: "Apps",
      states: ["filled"],
      auth: "user",
      viewports: ALL_VIEWPORTS,
      note: "The fake host's inventory: five MCP servers across the five statuses (connected, needs auth, failed, disabled, pending) with their bounded error text, and the two skills, one with the Auto badge. No real MCP server is contacted.",
      nav: [
        {
          kind: "goto",
          path: "/apps",
          reason: "The app bar has no entry and below 1024 px the sidebar's entry stays unmounted until the drawer opens; the route is the same one `nav-apps` links to, and the click path is covered by e2e/apps.spec.ts.",
        },
      ],
      waitForContentReady: async (page) => {
        await waitForAppsInventory(page)
        await page.getByTestId("apps-skill-auto").first().waitFor({ timeout: 30_000 })
      },
    },
    {
      name: "chat-empty",
      path: "/c/:sessionId",
      expectedTitle: "Chat",
      states: ["empty"],
      auth: "user",
      viewports: ["mobile", "desktop"],
      seeds: { empty: seedEmptyChat },
      nav: chatTranscript,
      // Rune renders the empty state instead of the message list.
      scrollContainerSelector: '[data-testid="chat-empty"]',
      // The microphone and the recording pill only render when the BFF
      // advertises a configured STT service, which the screenshots config sets.
      variants: [{ name: "recording", action: "start-dictation" }],
    },
  ],
}

export const routes = uiReviewConfig.routes
