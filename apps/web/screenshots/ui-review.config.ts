// UI-review route manifest: captured pages/states. Auth routes use the real
// login form; the seed project writes session IDs once per run.

import { type Page } from "@playwright/test"
import { readFileSync } from "node:fs"
import { isAbsolute, resolve } from "node:path"
import process from "node:process"
import {
  waitForAppBarMenu,
  waitForAppsInventory,
  waitForCodeStub,
  waitForMermaid,
  waitForSearchResults,
  waitForToolCards,
} from "./waits"

export type UiReviewState = "filled" | "empty"
export type UiReviewViewport = "mobile" | "tablet" | "desktop" | "wide"
export type UiReviewAuth = "user" | "none"

/** `theme`/`locale` seed localStorage before mount; `action` runs after load. */
export type UiReviewTheme = "dark" | "light"
export type UiReviewLocale = "en" | "de"
export type UiReviewVariantAction = "open-drawer" | "expand-tool" | "start-dictation"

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
  /** Landmarks; the chat app bar and the Code bar are both `banner`. */
  scope: "banner" | "complementary" | "main"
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
  expectedTitle: string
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
const APP_TITLE = "OpenChat"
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
      expectedTitle: APP_TITLE,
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
      expectedTitle: APP_TITLE,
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
        { kind: "click", scope: "main", role: "button", testid: "invite-create" },
      ],
      waitForContentReady: async (page) => {
        await page.getByTestId("invite-url").waitFor({ state: "visible" })
      },
      variants: [DARK, GERMAN],
    },
    {
      name: "login",
      path: "/login",
      expectedTitle: APP_TITLE,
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
      expectedTitle: APP_TITLE,
      states: ["empty"],
      auth: "user",
      viewports: ALL_VIEWPORTS,
      note: "Transcript empty state. The sidebar lists the four sessions the seed project created for this run, in creation order.",
      variants: [
        DARK,
        GERMAN,
        // The drawer only exists below the wide breakpoint.
        { name: "drawer", action: "open-drawer", viewports: ["mobile", "tablet"] },
      ],
    },
    {
      name: "shell-menu",
      path: "/",
      expectedTitle: APP_TITLE,
      states: ["empty"],
      auth: "user",
      viewports: ["mobile", "tablet"],
      note: "The app bar's overflow menu at the narrow layouts: the Chat | Code switch, Search, Apps and New chat. The session list stays in the drawer.",
      nav: [
        {
          kind: "click",
          scope: "banner",
          role: "button",
          testid: "app-bar-menu",
        },
      ],
      waitForContentReady: waitForAppBarMenu,
    },
    {
      name: "chat-rich",
      path: "/c/:sessionId",
      expectedTitle: APP_TITLE,
      states: ["filled"],
      auth: "user",
      viewports: ALL_VIEWPORTS,
      seeds: { filled: seedRichChat },
      nav: chatTranscript,
      scrollContainerSelector: '[data-testid="transcript"]',
      waitForContentReady: waitForMermaid,
      variants: [DARK, GERMAN],
    },
    {
      name: "chat-tools",
      path: "/c/:sessionId",
      expectedTitle: APP_TITLE,
      states: ["filled"],
      auth: "user",
      viewports: ["mobile", "desktop"],
      seeds: { filled: seedToolsChat },
      nav: chatTranscript,
      scrollContainerSelector: '[data-testid="transcript"]',
      waitForContentReady: waitForToolCards,
      variants: [DARK, { name: "expanded", action: "expand-tool" }],
    },
    {
      name: "chat-error",
      path: "/c/:sessionId",
      expectedTitle: APP_TITLE,
      states: ["filled"],
      auth: "user",
      viewports: ["mobile", "desktop"],
      seeds: { filled: seedErrorChat },
      nav: chatTranscript,
      scrollContainerSelector: '[data-testid="transcript"]',
    },
    {
      name: "search",
      path: searchQuery,
      expectedTitle: APP_TITLE,
      states: ["filled"],
      auth: "user",
      viewports: ALL_VIEWPORTS,
      note: "Grouped multi-source search over the fake fixtures: workspace and web hits for 'opencode', web citations with provider and hostname, the source toggles including a disabled one.",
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
      expectedTitle: APP_TITLE,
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
      expectedTitle: APP_TITLE,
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
      waitForContentReady: waitForAppsInventory,
    },
    {
      name: "code-stub",
      path: "/code",
      expectedTitle: APP_TITLE,
      states: ["filled"],
      auth: "user",
      viewports: ALL_VIEWPORTS,
      note: "The frame is the stub Code host from apps/web/e2e/code-stub.ts, not the OpenCode UI: the capture shows the app's slim bar, the translated frame title and the stub page. Below 1024 px the app shows the desktop-orientation notice instead of the frame, by design.",
      nav: [
        {
          kind: "goto",
          path: "/code",
          reason: "The switch sits in the bar on wide layouts and in the overflow menu below 1024 px; the route is the same destination and e2e/shell-menu.spec.ts covers the menu click.",
        },
      ],
      waitForContentReady: waitForCodeStub,
    },
    {
      name: "chat-empty",
      path: "/c/:sessionId",
      expectedTitle: APP_TITLE,
      states: ["empty"],
      auth: "user",
      viewports: ["mobile", "desktop"],
      seeds: { empty: seedEmptyChat },
      nav: chatTranscript,
      scrollContainerSelector: '[data-testid="transcript"]',
      // The microphone and the recording pill only render when the BFF
      // advertises a configured STT service, which the screenshots config sets.
      variants: [{ name: "recording", action: "start-dictation" }],
    },
  ],
}

export const routes = uiReviewConfig.routes
