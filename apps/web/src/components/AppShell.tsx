import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react"
import { Link, Outlet, useNavigate } from "react-router-dom"
import { AppBarMenu } from "../components/AppBarMenu"
import { SidebarToggle } from "../components/controls"
import { HostStatusBanner } from "../components/HostStatusBanner"
import { InstallHint } from "../components/InstallHint"
import { OfflineBanner } from "../components/OfflineBanner"
import { UpdateNotice } from "../components/UpdateNotice"
import { SearchIcon, SettingsIcon } from "../components/icons"
import { ShortcutsHelp } from "../components/ShortcutsHelp"
import { useSessions } from "../chat/sessions"
import { readSidebarCollapsed, writeSidebarCollapsed } from "../chat/sidebar-state"
import { useT } from "../i18n/provider"
import { useMediaQuery } from "../lib/useMediaQuery"
import { SessionSidebar } from "../chat/SessionSidebar"
import { CommandPalette } from "../palette/CommandPalette"
import { PaletteChatProvider } from "../palette/current-chat"
import { useSurface } from "../surface/SurfaceProvider"

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

/** Desktop layout breakpoint, matching Tailwind's `lg` (spec 08). */
const WIDE_QUERY = "(min-width: 1024px)"

/** Global shortcuts must not steal a typed capital letter from text fields. */
function isTypingTarget(target: EventTarget | null) {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable ||
      target.tagName === "INPUT" ||
      target.tagName === "TEXTAREA" ||
      target.tagName === "SELECT")
  )
}

export function AppShell() {
  const t = useT()
  const { appsAvailable, artifactsAvailable } = useSurface()
  const { create } = useSessions()
  const navigate = useNavigate()
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => readSidebarCollapsed())
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [paletteNotice, setPaletteNotice] = useState("")
  const [shortcutsOpen, setShortcutsOpen] = useState(false)
  const wide = useMediaQuery(WIDE_QUERY)
  const drawerRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const desktopToggleRef = useRef<HTMLButtonElement>(null)
  const paletteTriggerRef = useRef<HTMLButtonElement>(null)
  const paletteReturnFocus = useRef<HTMLElement | null>(null)
  const restoreFocus = useRef(false)
  const restoreDesktopFocus = useRef(false)
  const creating = useRef(false)

  // The drawer is off-canvas only below the wide breakpoint. While it is closed
  // there its content is inert and unmounted, so it cannot be tabbed into.
  const drawerHidden = !wide && !sidebarOpen

  // The desktop collapse is a per-browser preference; the drawer state above
  // is per visit. Writing after mount also normalises an unreadable value.
  useEffect(() => {
    writeSidebarCollapsed(sidebarCollapsed)
  }, [sidebarCollapsed])

  // Collapsing unmounts the sidebar. If focus was inside it, hand focus to the
  // toggle (which stays visible) instead of letting it fall to <body>.
  const toggleSidebar = useCallback(() => {
    const drawer = drawerRef.current
    const active = document.activeElement
    if (!sidebarCollapsed && drawer && active instanceof Node && drawer.contains(active)) {
      restoreDesktopFocus.current = true
    }
    setSidebarCollapsed((current) => !current)
  }, [sidebarCollapsed])

  useEffect(() => {
    if (!sidebarCollapsed || !restoreDesktopFocus.current) return
    restoreDesktopFocus.current = false
    desktopToggleRef.current?.focus()
  }, [sidebarCollapsed])

  // `Ctrl/Cmd+K` toggles the palette from anywhere in the protected shell; the
  // opener is remembered so closing returns focus to it once the page behind
  // the dialog is no longer inert.
  const openPalette = useCallback(() => {
    const active = document.activeElement
    paletteReturnFocus.current =
      active instanceof HTMLElement && active !== document.body ? active : paletteTriggerRef.current
    // Two modal layers would fight over focus; the drawer closes first.
    setSidebarOpen(false)
    setPaletteOpen(true)
  }, [])

  const closePalette = useCallback(() => setPaletteOpen(false), [])
  const closeShortcuts = useCallback(() => setShortcutsOpen(false), [])

  // `Shift+N` mirrors the sidebar's New chat button (owner decision, impl 07).
  const startNewChat = useCallback(async () => {
    if (creating.current) return
    creating.current = true
    try {
      const session = await create()
      navigate(`/c/${session.id}`)
    } finally {
      creating.current = false
    }
  }, [create, navigate])

  // Layout effect, not a passive one: the shortcut must be armed before the
  // opener is painted, otherwise a Ctrl+K between commit and effect flush is
  // lost — a race the palette's own E2E hit under four parallel workers.
  useLayoutEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const key = event.key.toLowerCase()
      const chord = event.metaKey || event.ctrlKey

      if (chord && key === "k") {
        event.preventDefault()
        setShortcutsOpen(false)
        if (paletteOpen) closePalette()
        else openPalette()
        return
      }

      if (chord && key === "/") {
        event.preventDefault()
        if (paletteOpen) closePalette()
        setShortcutsOpen((open) => !open)
        return
      }

      if (
        event.shiftKey &&
        !chord &&
        !event.altKey &&
        key === "n" &&
        !isTypingTarget(event.target)
      ) {
        event.preventDefault()
        setShortcutsOpen(false)
        setPaletteOpen(false)
        setSidebarOpen(false)
        void startNewChat()
      }
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [paletteOpen, openPalette, closePalette, startNewChat])

  useEffect(() => {
    if (paletteOpen) return
    const target = paletteReturnFocus.current
    if (!target) return
    paletteReturnFocus.current = null
    target.focus()
  }, [paletteOpen])

  useEffect(() => {
    if (!sidebarOpen) {
      if (restoreFocus.current) {
        restoreFocus.current = false
        if (wide) {
          // The drawer toggle is `lg:hidden`; on a wide viewport focus a
          // visible control instead so focus never lands on a hidden element.
          ;(
            desktopToggleRef.current ??
            paletteTriggerRef.current ??
            document.getElementById("main-content")
          )?.focus()
        } else {
          triggerRef.current?.focus()
        }
      }
      return
    }

    restoreFocus.current = true
    const drawer = drawerRef.current

    const focusable = () =>
      Array.from(drawer?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])

    focusable()[0]?.focus()

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault()
        setSidebarOpen(false)
        return
      }
      if (event.key !== "Tab") return

      const nodes = focusable()
      const first = nodes[0]
      const last = nodes[nodes.length - 1]
      if (!first || !last) {
        event.preventDefault()
        return
      }

      const active = document.activeElement
      const inside = drawer !== null && active instanceof Node && drawer.contains(active)

      if (event.shiftKey) {
        if (!inside || active === first) {
          event.preventDefault()
          last.focus()
        }
      } else if (!inside || active === last) {
        event.preventDefault()
        first.focus()
      }
    }

    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [sidebarOpen])

  return (
    <PaletteChatProvider>
      <div className="flex h-dvh overflow-hidden bg-app text-base-content">
        {/* First focusable in the shell so one Tab from page load skips the bar. */}
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:absolute focus:start-[max(0.5rem,env(safe-area-inset-left))] focus:top-[max(0.5rem,env(safe-area-inset-top))] focus:z-50 focus:rounded-row focus:bg-elevated focus:px-3 focus:py-2 focus:text-sm"
        >
          {t("nav.skipToContent")}
        </a>

        {sidebarOpen ? (
          <div
            className="fixed inset-0 z-30 bg-scrim lg:hidden"
            aria-hidden="true"
            onClick={() => setSidebarOpen(false)}
          />
        ) : null}

        <div
          ref={drawerRef}
          data-testid="app-drawer"
          role={sidebarOpen ? "dialog" : undefined}
          aria-modal={sidebarOpen ? true : undefined}
          aria-label={sidebarOpen ? t("session.listLabel") : undefined}
          inert={drawerHidden || paletteOpen || shortcutsOpen}
          className={`fixed inset-y-0 start-0 z-40 transition-transform duration-200 lg:static lg:z-auto lg:translate-x-0 ${
            sidebarOpen ? "translate-x-0" : "-translate-x-full"
          }`}
        >
          {(wide && !sidebarCollapsed) || sidebarOpen ? (
            <SessionSidebar
              onNavigate={() => setSidebarOpen(false)}
              appsAvailable={appsAvailable === true}
              artifactsAvailable={artifactsAvailable === true}
            />
          ) : null}
        </div>

        <div
          data-testid="app-content"
          inert={sidebarOpen && !wide ? true : paletteOpen || shortcutsOpen}
          className="flex min-w-0 flex-1 flex-col"
        >
          <div
            role="banner"
            data-testid="app-bar"
            className="flex min-h-12 shrink-0 items-center gap-2 border-b border-subtle ps-[max(0.5rem,env(safe-area-inset-left))] pe-[max(0.5rem,env(safe-area-inset-right))] pt-[max(0px,env(safe-area-inset-top))]"
          >
            <SidebarToggle
              ref={triggerRef}
              open={sidebarOpen}
              onOpen={() => setSidebarOpen(true)}
              className="lg:hidden"
            />
            <SidebarToggle
              ref={desktopToggleRef}
              open={!sidebarCollapsed}
              onOpen={toggleSidebar}
              label={
                sidebarCollapsed ? t("nav.expandSidebar") : t("nav.collapseSidebar")
              }
              testId="sidebar-collapse"
              controls={sidebarCollapsed ? null : "app-sidebar"}
              className="hidden lg:inline-flex"
            />
            {/* The desktop sidebar already shows the name; below `lg` it is the
                only place it appears, and the menu trigger must not wrap. */}
            <span className="min-w-0 flex-1 truncate px-1 text-sm font-semibold lg:hidden">
              {t("app.name")}
            </span>
            <button
              type="button"
              ref={paletteTriggerRef}
              data-testid="palette-open"
              onClick={openPalette}
              aria-label={t("palette.open")}
              title={t("palette.open")}
              aria-keyshortcuts="Control+K Meta+K"
              className="btn btn-ghost btn-sm btn-square pointer-coarse:min-h-11 pointer-coarse:min-w-11"
            >
              <SearchIcon className="size-5" />
            </button>
            <Link
              to="/settings"
              data-testid="app-settings"
              aria-label={t("nav.settings")}
              title={t("nav.settings")}
              className="btn btn-ghost btn-sm btn-square pointer-coarse:min-h-11 pointer-coarse:min-w-11"
            >
              <SettingsIcon className="size-5" />
            </Link>
            <AppBarMenu />
          </div>

          {/* PWA shell state sits on every protected route, directly under the
              bar: connection first, then the host, then the deployment and
              install notices. */}
          <div data-testid="app-banners">
            <OfflineBanner />
            <HostStatusBanner />
            <UpdateNotice />
            <InstallHint />
          </div>

          <main id="main-content" className="flex min-h-0 flex-1 flex-col">
            <Outlet />
          </main>
        </div>

        <CommandPalette open={paletteOpen} onClose={closePalette} onNotice={setPaletteNotice} />
        <ShortcutsHelp open={shortcutsOpen} onClose={closeShortcuts} />
        <span role="status" aria-live="polite" data-testid="palette-status" className="sr-only">
          {paletteNotice}
        </span>
      </div>
    </PaletteChatProvider>
  )
}
