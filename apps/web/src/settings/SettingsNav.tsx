import { useId, useState, type CSSProperties, type RefObject } from "react"
import { NavLink } from "react-router-dom"
import { SearchIcon } from "../components/icons"
import { useT } from "../i18n/provider"
import { RuneSurface } from "../rune/RuneSurface"
import { SETTINGS_GROUPS, type SettingsSection } from "./sections"

const LINK =
  "flex min-h-11 items-center rounded-row px-3 py-2 text-sm text-secondary hover:bg-hover lg:min-h-0 lg:pointer-coarse:min-h-11"
const LINK_ACTIVE = " bg-selected font-medium text-base-content"

const LABEL_LINE = 17 // --text-xs--line-height: 1.0625rem
const LABEL_COLUMNS = 16 // 223pt / 16 = 13.94pt/col >= 13px + 0.325pt tracking-wide
const LABEL_PAD_BOTTOM = 4 // pb-1
export const SETTINGS_NAV_GROUP_LABEL_COPY_MIN_SEAT = 21
export const SETTINGS_NAV_GROUP_LABEL_COPY_MAX_SEAT = 120

/** Exact canvas height mirrored by `host_seat` in `settings_nav_group_label_copy.rs`; null above the cap keeps visible DOM copy (no island). */
export function settingsNavGroupLabelCopySeat(labelText: string): number | null {
  const lines = Math.max(1, Math.ceil([...labelText].length / LABEL_COLUMNS))
  const required = LABEL_LINE * lines + LABEL_PAD_BOTTOM
  return required > SETTINGS_NAV_GROUP_LABEL_COPY_MAX_SEAT
    ? null
    : Math.max(SETTINGS_NAV_GROUP_LABEL_COPY_MIN_SEAT, required)
}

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
          {groups.map(({ group, entries }) => {
            // Host-side uppercase mirrors the CSS `uppercase` transform on h2
            // so the island receives the exact displayed label string.
            const labelText = t(group.label).toUpperCase()
            const seat = settingsNavGroupLabelCopySeat(labelText)
            const wrapperStyle = {
              "--settings-nav-group-label-copy-seat": `${seat ?? 0}px`,
            } as CSSProperties
            return (
              <section
                key={group.id}
                data-testid={`settings-group-${group.id}`}
                aria-labelledby={`${id}-${group.id}`}
              >
                <div
                  className={
                    seat === null
                      ? ""
                      : "relative min-h-[var(--settings-nav-group-label-copy-seat)]"
                  }
                  style={wrapperStyle}
                >
                  <h2
                    id={`${id}-${group.id}`}
                    className="px-3 pb-1 text-xs font-medium uppercase tracking-wide break-words text-muted"
                  >
                    {t(group.label)}
                  </h2>
                  {seat === null ? null : (
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-x-0 top-0 h-[var(--settings-nav-group-label-copy-seat)]"
                    >
                      <RuneSurface
                        island="openchat-settings-nav-group-label-copy"
                        props={{ labelText, seat }}
                        className="h-[var(--settings-nav-group-label-copy-seat)] w-full"
                      />
                    </div>
                  )}
                </div>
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
            )
          })}
        </nav>
      )}
    </div>
  )
}
