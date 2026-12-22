import { useCallback, useEffect, useRef, useState } from "react"
import { Link, Outlet, useLocation, useNavigate } from "react-router-dom"
import { useAuthOrNull } from "../auth/provider"
import { MenuIcon } from "../components/icons"
import { useT } from "../i18n/provider"
import { useMediaQuery } from "../lib/useMediaQuery"
import { SettingsIndexDrawer } from "./SettingsIndexDrawer"
import { SettingsNav } from "./SettingsNav"
import { visibleSections } from "./sections"

export { SETTINGS_SECTIONS, visibleSections } from "./sections"
export type { SettingsGroupID, SettingsSection } from "./sections"

/** Desktop layout breakpoint, matching Tailwind's `lg` (spec 08). */
const WIDE_QUERY = "(min-width: 1024px)"

/**
 * Settings shell (#78, #214): a searchable, grouped sub-navigation column on
 * desktop and, below `lg`, the same index inside a modal drawer behind one
 * labelled trigger, so a detail page is never pushed below a full link list.
 * The active sub-view keeps its selected row style at every width and each
 * detail page renders its own title in the content column (capped at 768 px).
 *
 * The legacy `/settings#custom-rules` deep link (#73) redirects here to the
 * rules editor's new seat in `/settings/agents`, keeping the hash so the
 * agents view can scroll to it.
 */
export function SettingsLayout() {
  const t = useT()
  const location = useLocation()
  const navigate = useNavigate()
  const wide = useMediaQuery(WIDE_QUERY)
  const sections = visibleSections(useAuthOrNull()?.role ?? null)
  const [drawerOpen, setDrawerOpen] = useState(false)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const previousPath = useRef(location.pathname)

  // `/settings/#custom-rules` (trailing slash) is the same legacy link.
  const path = location.pathname.replace(/\/+$/, "") || "/"

  useEffect(() => {
    if (path === "/settings" && location.hash === "#custom-rules") {
      navigate(`/settings/agents${location.search}#custom-rules`, { replace: true })
    }
  }, [path, location.search, location.hash, navigate])

  // Choosing a section (or any route change) dismisses the drawer. Focus is
  // left to the arriving view, which moves it to its own heading.
  useEffect(() => {
    if (previousPath.current === location.pathname) return
    previousPath.current = location.pathname
    setDrawerOpen(false)
  }, [location.pathname])

  // Growing past `lg` unmounts the drawer; do not restore it when shrinking back.
  useEffect(() => {
    if (wide) setDrawerOpen(false)
  }, [wide])

  const closeDrawer = useCallback(() => {
    setDrawerOpen(false)
    triggerRef.current?.focus()
  }, [])

  const onOverview = path === "/settings"

  return (
    <div className="mx-auto w-full max-w-[1100px] px-4 py-6 lg:flex lg:gap-8">
      <div className="shrink-0 lg:w-64">
        <div className="flex items-center justify-between gap-2">
          <h1 className="text-xl font-semibold">{t("settings.title")}</h1>
          {wide ? null : (
            <button
              ref={triggerRef}
              type="button"
              data-testid="settings-index-trigger"
              aria-haspopup="dialog"
              aria-expanded={drawerOpen}
              aria-controls={drawerOpen ? "settings-index-drawer" : undefined}
              aria-label={t("settings.indexOpen")}
              title={t("settings.indexOpen")}
              onClick={() => setDrawerOpen(true)}
              className="btn btn-ghost btn-sm btn-square pointer-coarse:min-h-11 pointer-coarse:min-w-11"
            >
              <MenuIcon className="size-5" />
            </button>
          )}
        </div>
        {!onOverview ? (
          <p className="mt-2 lg:hidden">
            <Link
              to="/settings"
              className="inline-flex min-h-11 items-center text-sm text-secondary underline-offset-2 hover:underline"
            >
              {t("settings.backToSettings")}
            </Link>
          </p>
        ) : null}
        {wide ? (
          <div className="mt-6">
            <SettingsNav sections={sections} />
          </div>
        ) : null}
      </div>
      <div className="mt-6 min-w-0 flex-1 lg:mt-0 lg:max-w-[768px]">
        <Outlet />
      </div>
      {!wide && drawerOpen ? (
        <SettingsIndexDrawer sections={sections} onClose={closeDrawer} />
      ) : null}
    </div>
  )
}
