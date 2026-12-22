import { useId, useState, type RefObject } from "react"
import { NavLink } from "react-router-dom"
import { SearchIcon } from "../components/icons"
import { useT } from "../i18n/provider"
import { SETTINGS_GROUPS, type SettingsSection } from "./sections"

const LINK =
  "flex min-h-11 items-center rounded-row px-3 py-2 text-sm text-secondary hover:bg-hover lg:min-h-0 lg:pointer-coarse:min-h-11"
const LINK_ACTIVE = " bg-selected font-medium text-base-content"

/**
 * Searchable, grouped settings index (#214). One component serves the desktop
 * sidebar and the mobile drawer, so the active row style and the filter
 * behaviour are identical at every width. Filtering matches the localized
 * label, case-insensitively; an empty query shows every entry again.
 */
export function SettingsNav({
  sections,
  testId = "settings-nav",
  onNavigate,
  searchRef,
}: {
  sections: readonly SettingsSection[]
  testId?: string
  /** Runs on every entry activation, e.g. to dismiss a containing drawer. */
  onNavigate?: () => void
  /** Lets a containing drawer land focus in the filter field. */
  searchRef?: RefObject<HTMLInputElement | null>
}) {
  const t = useT()
  const id = useId()
  const [query, setQuery] = useState("")
  const needle = query.trim().toLowerCase()
  const matches =
    needle.length === 0
      ? sections
      : sections.filter((section) => t(section.label).toLowerCase().includes(needle))
  const groups = SETTINGS_GROUPS.map((group) => ({
    group,
    entries: matches.filter((section) => section.group === group.id),
  })).filter(({ entries }) => entries.length > 0)

  return (
    <div data-testid={testId}>
      <label htmlFor={`${id}-search`} className="sr-only">
        {t("settings.searchLabel")}
      </label>
      <div className="relative">
        <SearchIcon className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted" />
        <input
          ref={searchRef}
          id={`${id}-search`}
          type="search"
          data-testid="settings-search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t("settings.searchPlaceholder")}
          autoComplete="off"
          className="w-full rounded-row border border-subtle bg-surface py-2 pe-3 ps-9 text-sm placeholder:text-muted pointer-coarse:min-h-11"
        />
      </div>

      {matches.length === 0 ? (
        <p data-testid="settings-search-empty" className="mt-3 px-3 text-sm text-muted">
          {t("settings.searchEmpty", { query: query.trim() })}
        </p>
      ) : (
        <nav
          aria-label={t("settings.title")}
          data-testid="settings-nav-list"
          className="mt-4 flex flex-col gap-4"
        >
          {groups.map(({ group, entries }) => (
            <section
              key={group.id}
              data-testid={`settings-group-${group.id}`}
              aria-labelledby={`${id}-${group.id}`}
            >
              <h2
                id={`${id}-${group.id}`}
                className="px-3 pb-1 text-xs font-medium uppercase tracking-wide text-muted"
              >
                {t(group.label)}
              </h2>
              <ul className="flex flex-col gap-0.5">
                {entries.map((section) => (
                  <li key={section.to}>
                    <NavLink
                      to={section.to}
                      end={section.end}
                      onClick={onNavigate}
                      data-testid="settings-nav-link"
                      className={({ isActive }) => `${LINK}${isActive ? LINK_ACTIVE : ""}`}
                    >
                      {t(section.label)}
                    </NavLink>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </nav>
      )}
    </div>
  )
}
