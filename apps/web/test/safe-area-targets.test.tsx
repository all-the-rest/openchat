import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import type { SessionInfo } from "@openchat/contracts"
import { render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter, Route, Routes } from "react-router-dom"
import { afterEach, describe, expect, it, vi } from "vitest"
import { Composer } from "../src/chat/Composer"
import { ChatHeaderActions } from "../src/chat/ChatHeaderActions"
import { ChatMenu } from "../src/chat/ChatMenu"
import { SessionGroupRow } from "../src/chat/SessionRows"
import { SurfaceProvider } from "../src/surface/SurfaceProvider"
import { AppShell } from "../src/components/AppShell"
import { ShortcutsHelp } from "../src/components/ShortcutsHelp"
import { RecordingPill } from "../src/dictation/RecordingPill"
import { I18nProvider } from "../src/i18n/provider"
import { ThemeProvider } from "../src/theme/provider"

/**
 * Issue #85 audit pins. Shell coarse targets use Tailwind's
 * `pointer-coarse:` variant, which jsdom cannot evaluate — these pin the
 * declarations (measured for real by `mobile-safe-area.spec.ts` E2E).
 * The composer's JS `(pointer: coarse)` mechanism is pinned behaviourally.
 * `env()` insets resolve to 0 in jsdom/CDP (no cutout emulation), so inset
 * pins assert declarations; see docs/implementation/48-safe-area-targets.md.
 */

const mocks = vi.hoisted(() => ({ info: vi.fn(), create: vi.fn() }))

vi.mock("../src/api/client", () => ({ api: mocks }))

vi.mock("../src/auth/provider", () => ({
  useAuthOrNull: () => null,
  useAuth: () => ({
    status: "authenticated",
    user: "tester",
    signIn: vi.fn(),
    signOut: vi.fn(),
    retry: vi.fn(),
  }),
}))

vi.mock("../src/chat/sessions", () => ({
  useSessions: () => ({
    sessions: [],
    loading: false,
    failed: false,
    refresh: vi.fn(),
    create: mocks.create,
    setFlags: vi.fn(),
  }),
}))

const WEB_DIR = join(dirname(fileURLToPath(import.meta.url)), "..")

function stubMatchMedia(queries: Record<string, boolean>) {
  vi.stubGlobal(
    "matchMedia",
    vi.fn().mockImplementation(
      (query: string) =>
        ({
          matches: queries[query] ?? false,
          media: query,
          onchange: null,
          addListener: vi.fn(),
          removeListener: vi.fn(),
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
          dispatchEvent: vi.fn(),
        }) as unknown as MediaQueryList,
    ),
  )
}

afterEach(() => {
  vi.unstubAllGlobals()
  mocks.info.mockReset()
  mocks.create.mockReset()
})

function sessionFixture(overrides: Partial<SessionInfo> = {}): SessionInfo {
  return {
    id: "ses_1",
    title: "Audit chat",
    directory: "/tmp",
    created: 0,
    updated: 0,
    pinned: false,
    archived: false,
    paused: false,
    ...overrides,
  }
}

describe("viewport safe-area declaration", () => {
  it("index.html opts into viewport-fit=cover so env() insets resolve", () => {
    const html = readFileSync(join(WEB_DIR, "index.html"), "utf8")
    expect(html).toContain("viewport-fit=cover")
    // Android Chrome resizes the layout viewport above the software
    // keyboard (iOS Safari ignores the token; see doc 48 caveat).
    expect(html).toContain("interactive-widget=resizes-content")
  })

  it("composer dock and chat header declare safe-area padding (declaration pin; env() is 0 in jsdom)", () => {
    const dock = readFileSync(join(WEB_DIR, "src/chat/ChatComposerDock.tsx"), "utf8")
    expect(dock).toContain("pb-[max(0.75rem,env(safe-area-inset-bottom))]")
    expect(dock).toContain("env(safe-area-inset-left)")
    const chatPage = readFileSync(join(WEB_DIR, "src/pages/ChatPage.tsx"), "utf8")
    expect(chatPage).toContain("env(safe-area-inset-left)")
    expect(chatPage).toContain("env(safe-area-inset-right)")
  })
})

describe("composer coarse targets (JS pointer:coarse mechanism)", () => {
  it("enlarges send/stop/actions to 44px only for a coarse pointer", () => {
    stubMatchMedia({ "(pointer: coarse)": true })
    const view = (running: boolean) => (
      <I18nProvider initialLocale="en">
        <Composer onSend={vi.fn(async () => undefined)} onStop={vi.fn()} running={running} />
      </I18nProvider>
    )
    // Send and Stop never render together: idle shows Send, a run shows Stop
    // as the one primary action (#212).
    const { rerender } = render(view(false))
    expect(screen.getByTestId("composer-actions")).toHaveClass("min-h-11")
    expect(screen.getByTestId("send")).toHaveClass("min-h-11", "min-w-11")

    rerender(view(true))
    expect(screen.getByTestId("stop")).toHaveClass("min-h-11", "min-w-11")
  })
})

describe("app shell, app-bar menu and sidebar drawer (CSS pointer-coarse mechanism)", () => {
  it("pins safe-area and 44px coarse classes on the audited surfaces", async () => {
    const user = userEvent.setup()
    // Narrow layout: app-bar OWNS the top edge, the menu exists, and the
    // sidebar is a drawer opened by its toggle.
    stubMatchMedia({ "(min-width: 1024px)": false })
    mocks.info.mockResolvedValue({
      apps: { available: true },
    })
    mocks.create.mockResolvedValue({ id: "ses_new" })
    render(
      <ThemeProvider initialTheme="dark">
        <I18nProvider initialLocale="en">
          <MemoryRouter initialEntries={["/"]}>
            <SurfaceProvider>
              <Routes>
                <Route element={<AppShell />}>
                  <Route index element={<p>chat home</p>} />
                </Route>
              </Routes>
            </SurfaceProvider>
          </MemoryRouter>
        </I18nProvider>
      </ThemeProvider>,
    )

    // (b) Safe-area: the app bar is the viewport-top surface. The banners
    // wrapper carries no top inset (the bar's inset is the single offset —
    // no double-inset).
    expect(screen.getByTestId("app-banners").className).not.toContain("safe-area-inset-top")

    const appBar = screen.getByTestId("app-bar")
    expect(appBar.className).toContain("env(safe-area-inset-top)")
    expect(appBar.className).toContain("env(safe-area-inset-left)")
    expect(appBar.className).toContain("env(safe-area-inset-right)")

    // Header icon buttons: 44×44 on coarse pointers at every width.
    expect(screen.getByTestId("palette-open")).toHaveClass("pointer-coarse:min-h-11", "pointer-coarse:min-w-11")
    expect(screen.getByTestId("app-settings")).toHaveClass("pointer-coarse:min-h-11", "pointer-coarse:min-w-11")
    expect(screen.getByTestId("sidebar-toggle")).toHaveClass("pointer-coarse:min-h-11", "pointer-coarse:min-w-11")

    // App-bar menu: trigger and items.
    expect(screen.getByTestId("app-bar-menu")).toHaveClass("pointer-coarse:min-h-11", "pointer-coarse:min-w-11")
    await user.click(screen.getByTestId("app-bar-menu"))
    expect(screen.getByTestId("menu-search")).toHaveClass("pointer-coarse:min-h-11")

    // Sidebar drawer: aside insets, nav rows, new-chat primary button.
    await user.click(screen.getByTestId("sidebar-toggle"))
    const aside = document.getElementById("app-sidebar")
    expect(aside?.className).toContain("env(safe-area-inset-left)")
    expect(aside?.className).toContain("env(safe-area-inset-top)")
    expect(aside?.className).toContain("env(safe-area-inset-bottom)")
    expect(screen.getByTestId("new-chat")).toHaveClass("pointer-coarse:min-h-11")
    expect(screen.getByTestId("nav-tasks")).toHaveClass("pointer-coarse:min-h-11")
    expect(screen.getByTestId("nav-approvals")).toHaveClass("pointer-coarse:min-h-11")
    expect(screen.getByTestId("session-filter")).toHaveClass("pointer-coarse:min-h-11")
  })
})

describe("sidebar session rows", () => {
  it("session link, child toggle and rows carry coarse 44px classes", () => {
    render(
      <I18nProvider initialLocale="en">
        <MemoryRouter>
          <ul>
            <SessionGroupRow
              group={{
                session: sessionFixture(),
                children: [sessionFixture({ id: "ses_child", title: "Child chat" })],
                orphan: false,
              }}
              expanded={false}
              onToggle={vi.fn()}
            />
          </ul>
        </MemoryRouter>
      </I18nProvider>,
    )
    expect(screen.getByTestId("session-item")).toHaveClass("pointer-coarse:min-h-11")
    expect(screen.getByTestId("session-children-toggle")).toHaveClass(
      "pointer-coarse:min-h-11",
      "pointer-coarse:min-w-11",
    )
  })
})

describe("header overflow (ChatHeaderActions)", () => {
  it("trigger is a 44px coarse target", () => {
    render(
      <I18nProvider initialLocale="en">
        <ChatHeaderActions>
          <button type="button">Overflow child</button>
        </ChatHeaderActions>
      </I18nProvider>,
    )
    expect(screen.getByTestId("chat-header-more")).toHaveClass(
      "pointer-coarse:min-h-11",
      "pointer-coarse:min-w-11",
    )
  })

  it("hands the sliders glyph to the chrome-icon island in an a11y-hidden seat", () => {
    stubMatchMedia({ "(pointer: coarse)": true })
    render(<I18nProvider initialLocale="en"><ChatHeaderActions><button type="button">Overflow child</button></ChatHeaderActions></I18nProvider>)
    const trigger = screen.getByTestId("chat-header-more")
    expect(trigger.querySelector("svg")).toBeNull()
    const surface = within(trigger).getByTestId("rune-surface")
    expect(surface).toHaveAttribute("data-rune-island", "openchat-chrome-icon")
    expect(surface.parentElement).toHaveAttribute("aria-hidden", "true")
    expect(surface.parentElement?.getAttribute("style")).toContain("--chrome-icon-seat: 44px")
  })
})

describe("session menu (ChatMenu)", () => {
  it("trigger and menu items are 44px coarse targets", async () => {
    const user = userEvent.setup()
    render(
      <ThemeProvider initialTheme="dark">
        <I18nProvider initialLocale="en">
          <MemoryRouter>
            <ChatMenu
              title="Audit chat"
              messages={[]}
              onRename={() => Promise.resolve(true)}
              onDelete={() => Promise.resolve(true)}
            />
          </MemoryRouter>
        </I18nProvider>
      </ThemeProvider>,
    )
    expect(screen.getByTestId("chat-menu")).toHaveClass(
      "pointer-coarse:min-h-11",
      "pointer-coarse:min-w-11",
    )
    await user.click(screen.getByTestId("chat-menu"))
    expect(screen.getByTestId("chat-rename")).toHaveClass("pointer-coarse:min-h-11")
    expect(screen.getByTestId("chat-delete")).toHaveClass("pointer-coarse:min-h-11")
  })
})

/** Narrow AppShell render shared by the palette pins. */
function renderShell(entry = "/") {
  render(
    <ThemeProvider initialTheme="dark">
      <I18nProvider initialLocale="en">
        <MemoryRouter initialEntries={[entry]}>
          <SurfaceProvider>
            <Routes>
              <Route element={<AppShell />}>
                <Route index element={<p>chat home</p>} />
              </Route>
            </Routes>
          </SurfaceProvider>
        </MemoryRouter>
      </I18nProvider>
    </ThemeProvider>,
  )
}

describe("command palette and shortcuts help (fix-round surfaces)", () => {
  it("palette close button and option rows are 44px coarse targets", async () => {
    const user = userEvent.setup()
    stubMatchMedia({ "(min-width: 1024px)": false })
    mocks.info.mockResolvedValue({
      apps: { available: true },
    })
    renderShell()
    await user.click(screen.getByTestId("palette-open"))
    expect(
      screen.getByRole("button", { name: "Close command palette" }),
    ).toHaveClass("pointer-coarse:min-h-11", "pointer-coarse:min-w-11")
    expect(screen.getAllByTestId("palette-option")[0]).toHaveClass("pointer-coarse:min-h-11")
  })

  it("shortcuts help close button is a 44px coarse target and the card is height-bounded", () => {
    render(
      <I18nProvider initialLocale="en">
        <ShortcutsHelp open onClose={vi.fn()} />
      </I18nProvider>,
    )
    expect(screen.getByTestId("shortcuts-help-close")).toHaveClass(
      "pointer-coarse:min-h-11",
      "pointer-coarse:min-w-11",
    )
    // Keyboard-shrunk viewport: the card caps at dvh minus top offset + 1rem and scrolls.
    expect(screen.getByTestId("shortcuts-help")).toHaveClass("overflow-y-auto")
    expect(screen.getByTestId("shortcuts-help").className).toContain("max-h-[calc(100dvh"); expect(screen.getByRole("heading", { name: "Keyboard shortcuts" }).parentElement!).toHaveClass("sticky", "top-0", "z-10", "bg-elevated", "pt-4")
  })
})

describe("in-context primary controls", () => {
  it("recording pill stop/cancel are 44px coarse targets", () => {
    render(
      <I18nProvider initialLocale="en">
        <RecordingPill
          elapsedMs={1000}
          level={0.5}
          requesting={false}
          onStop={vi.fn()}
          onCancel={vi.fn()}
        />
      </I18nProvider>,
    )
    expect(screen.getByTestId("dictation-stop")).toHaveClass(
      "pointer-coarse:min-h-11",
      "pointer-coarse:min-w-11",
    )
    expect(screen.getByTestId("dictation-cancel")).toHaveClass(
      "pointer-coarse:min-h-11",
      "pointer-coarse:min-w-11",
    )
  })

  it("representative dialog/steer/submit surfaces declare coarse 44px (declaration pins)", () => {
    // Declaration pins (whole-surface renders would be disproportionate);
    // DOM pins above cover the shell surfaces end-to-end.
    const pins: Array<[string, string]> = [
      ["src/chat/ApprovalsNavLink.tsx", "pointer-coarse:min-h-11"],
      ["src/apps/RemoveServerDialog.tsx", "btn-error btn-sm pointer-coarse:min-h-11"],
      ["src/apps/GoogleConnectCard.tsx", "btn btn-primary btn-sm pointer-coarse:min-h-11"],
      ["src/apps/GoogleConnectCard.tsx", "btn btn-sm pointer-coarse:min-h-11"],
      ["src/apps/GoogleNotConfigured.tsx", "btn btn-sm pointer-coarse:min-h-11"], ["src/apps/GoogleConnected.tsx", "btn btn-sm pointer-coarse:min-h-11"],
      ["src/worktrees/RemoveWorktreeDialog.tsx", "btn-error btn-sm pointer-coarse:min-h-11"], ["src/apps/GoogleDisconnectDialog.tsx", "btn btn-ghost btn-sm pointer-coarse:min-h-11"], ["src/apps/GoogleDisconnectDialog.tsx", "btn btn-error btn-sm pointer-coarse:min-h-11"],
      ["src/tasks/ActivitySteerControls.tsx", "pointer-coarse:min-h-11"],
      ["src/onboarding/OAuthFlow.tsx", "btn-primary btn-sm pointer-coarse:min-h-11"],
      ["src/settings/RuleForm.tsx", "btn-primary btn-sm pointer-coarse:min-h-11"],
      ["src/artifacts/DraftPanel.tsx", "btn-primary btn-xs pointer-coarse:min-h-11"],
      ["src/chat/AddMenu.tsx", "ps-[max(0.5rem,env(safe-area-inset-left))]"],
      ["src/pages/LandingPage.tsx", "pb-[max(2.5rem,env(safe-area-inset-bottom))]"],
      ["src/palette/CommandPalette.tsx", "pt-[max(12vh,env(safe-area-inset-top))]"],
      ["src/components/ShortcutsHelp.tsx", "pt-[max(12vh,env(safe-area-inset-top))]"],
      ["src/chat/SessionSidebar.tsx", "pe-[env(safe-area-inset-right)]"],
      ["src/components/AppShell.tsx", "focus:top-[max(0.5rem,env(safe-area-inset-top))]"],
      ["src/apps/AddServerDialog.tsx", "pt-[max(1rem,env(safe-area-inset-top))]"],
      ["src/chat/ArchiveSessionDialog.tsx", "pb-[max(1rem,env(safe-area-inset-bottom))]"],
      ["src/artifacts/DraftPanel.tsx", "pb-[max(0.75rem,env(safe-area-inset-bottom))]"],
      ["src/pages/memory/MemoryFactRow.tsx", "btn btn-primary btn-xs pointer-coarse:min-h-11"],
      ["src/pages/memory/MemoryFactRow.tsx", "btn btn-error btn-xs pointer-coarse:min-h-11"],
      ["src/pages/memory/MemoryFactRow.tsx", "px-2 py-1 text-sm pointer-coarse:min-h-11"],
      ["src/pages/LoginPage.tsx", "btn btn-primary mt-5 w-full pointer-coarse:min-h-11"],
      ["src/dictation/DictationFeedback.tsx", "btn btn-primary pointer-coarse:min-h-11"],
      ["src/components/OfflineBanner.tsx", "ps-[max(1rem,env(safe-area-inset-left))]"],
      ["src/components/HostStatusBanner.tsx", "ps-[max(1rem,env(safe-area-inset-left))]"],
      ["src/components/UpdateNotice.tsx", "ps-[max(1rem,env(safe-area-inset-left))]"],
      ["src/components/InstallHint.tsx", "ps-[max(1rem,env(safe-area-inset-left))]"],
    ]
    for (const [file, needle] of pins) {
      expect(readFileSync(join(WEB_DIR, file), "utf8"), file).toContain(needle)
    }
    // Search hit rows: interactive branches carry the floor (3 branches); the
    // non-interactive branch carries none. Google controls pin by count below.
    const search = readFileSync(join(WEB_DIR, "src/search/SearchResults.tsx"), "utf8")
    expect(search.split("hover:bg-hover pointer-coarse:min-h-11")).toHaveLength(4); expect(readFileSync(join(WEB_DIR, "src/pages/memory/MemoryFactRow.tsx"), "utf8").split("px-2 py-1 text-sm pointer-coarse:min-h-11")).toHaveLength(4); expect(readFileSync(join(WEB_DIR, "src/apps/GoogleConnectCard.tsx"), "utf8").split("pointer-coarse:min-h-11")).toHaveLength(3); expect(readFileSync(join(WEB_DIR, "src/apps/GoogleDisconnectDialog.tsx"), "utf8").split("pointer-coarse:min-h-11")).toHaveLength(3)
    // Session panel: header + both scroll seats declare side insets.
    const panel = readFileSync(join(WEB_DIR, "src/chat/SessionSidePanel.tsx"), "utf8")
    expect(panel.split("env(safe-area-inset-left)")).toHaveLength(5)
    expect(panel.split("env(safe-area-inset-right)")).toHaveLength(5)
  })

  it("transcript jump-to-latest declares 44px coarse classes (declaration pin; button mounts only when unpinned)", () => {
    const transcript = readFileSync(join(WEB_DIR, "src/chat/Transcript.tsx"), "utf8")
    const jump = transcript.slice(transcript.indexOf('data-testid="jump-latest"'))
    expect(jump.slice(0, 400)).toContain("pointer-coarse:min-h-11")
    expect(jump.slice(0, 400)).toContain("pointer-coarse:min-w-11")
  })
})
