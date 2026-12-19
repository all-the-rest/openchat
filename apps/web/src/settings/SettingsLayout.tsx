import { useEffect } from "react"
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom"
import type { AccountRole } from "@openchat/contracts"
import { useAuthOrNull } from "../auth/provider"
import { useT } from "../i18n/provider"
import type { MessageKey } from "../i18n"

interface Section {
  to: string
  label: MessageKey
  end?: boolean
  /** Only for accounts with a management role (#94). */
  adminOnly?: boolean
}

/** The settings sub-views (MV-01 plus notifications, #76), the overview (#78) and accounts (#94). */
export const SETTINGS_SECTIONS: readonly Section[] = [
  { to: "/settings", label: "settings.navOverview", end: true },
  { to: "/settings/models", label: "settings.navModels" },
  { to: "/settings/agents", label: "settings.navAgents" },
  { to: "/settings/appearance", label: "settings.navAppearance" },
  { to: "/settings/data", label: "settings.navData" },
  { to: "/settings/connectors", label: "settings.navConnectors" },
  { to: "/settings/pets", label: "pets.title" },
  { to: "/settings/notifications", label: "notifications.title" },
  { to: "/settings/accounts", label: "accounts.title", adminOnly: true },
]

/** Admin-only sections need a management role; Basic mode has none. */
export function visibleSections(role: AccountRole | null): readonly Section[] {
  if (role === "admin" || role === "super-admin") return SETTINGS_SECTIONS
  return SETTINGS_SECTIONS.filter((section) => !section.adminOnly)
}

const LINK =
  "flex min-h-11 items-center rounded-row px-3 py-2 text-sm text-secondary hover:bg-hover lg:min-h-0 lg:pointer-coarse:min-h-11"
const LINK_ACTIVE = " bg-selected font-medium text-base-content"

/**
 * Settings shell (#78): a sub-navigation column on desktop, a wrapped link
 * list with a back affordance on mobile, and the active sub-view in a content
 * column capped at 768 px. The legacy `/settings#custom-rules` deep link
 * (#73) redirects here to the rules editor's new seat in `/settings/agents`,
 * keeping the hash so the agents view can scroll to it.
 */
export function SettingsLayout() {
  const t = useT()
  const location = useLocation()
  const navigate = useNavigate()
  const sections = visibleSections(useAuthOrNull()?.role ?? null)

  // `/settings/#custom-rules` (trailing slash) is the same legacy link.
  const path = location.pathname.replace(/\/+$/, "") || "/"

  useEffect(() => {
    if (path === "/settings" && location.hash === "#custom-rules") {
      navigate(`/settings/agents${location.search}#custom-rules`, { replace: true })
    }
  }, [path, location.search, location.hash, navigate])

  const onOverview = path === "/settings"

  return (
    <div className="mx-auto w-full max-w-[1100px] px-4 py-6 lg:flex lg:gap-8">
      <div className="shrink-0 lg:w-56">
        <h1 className="text-xl font-semibold">{t("settings.title")}</h1>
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
        <nav
          aria-label={t("settings.title")}
          className="mt-4 flex flex-wrap gap-1 lg:mt-6 lg:flex-col lg:flex-nowrap"
        >
          {sections.map((section) => (
            <NavLink
              key={section.to}
              to={section.to}
              end={section.end}
              data-testid="settings-nav-link"
              className={({ isActive }) => `${LINK}${isActive ? LINK_ACTIVE : ""}`}
            >
              {t(section.label)}
            </NavLink>
          ))}
        </nav>
      </div>
      <div className="mt-6 min-w-0 flex-1 lg:mt-0 lg:max-w-[768px]">
        <Outlet />
      </div>
    </div>
  )
}
