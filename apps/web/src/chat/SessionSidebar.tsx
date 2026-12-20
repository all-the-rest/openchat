import { useMemo, useState } from "react"
import { NavLink, useNavigate } from "react-router-dom"
import { useAuth } from "../auth/provider"
import {
  AppsIcon,
  ArtifactsIcon,
  BrainIcon,
  ChevronDownIcon,
  PlusIcon,
  SearchIcon,
  TasksIcon,
  WorktreeIcon,
} from "../components/icons"
import { ApprovalsNavLink } from "./ApprovalsNavLink"
import { LocaleSelect, ThemeToggle } from "../components/controls"
import { ErrorBanner } from "../components/ErrorBanner"
import { CompanionEntry } from "../companion/CompanionEntry"
import { useCompanions } from "../companion/useCompanions"
import { useT } from "../i18n/provider"
import {
  groupSessions,
  readExpandedSessions,
  readPinnedCollapsed,
  writeExpandedSessions,
  writePinnedCollapsed,
} from "./session-groups"
import { SessionGroupRow, SessionSearchRow } from "./SessionRows"
import { useSessions } from "./sessions"

export function SessionSidebar({
  onNavigate,
  appsAvailable = false,
  artifactsAvailable = false,
  codeConfigured = false,
}: {
  onNavigate?: () => void
  /** From `/api/info`; the entry stays hidden when the host has no app surface. */
  appsAvailable?: boolean
  /** From `/api/info`; hidden and inert when artifact storage is not configured. */
  artifactsAvailable?: boolean
  /** From `/api/info`; worktrees need the host's Code surface. */
  codeConfigured?: boolean
}) {
  const t = useT()
  const auth = useAuth()
  const navigate = useNavigate()
  const { sessions, loading, failed, create, setFlags } = useSessions()
  // Same shared store the Companion rows use: no second fetch. Companion
  // sessions are shown once, by their Companion row, not as ordinary chats.
  const { companions } = useCompanions()
  const [filter, setFilter] = useState("")
  const [creating, setCreating] = useState(false)
  const [createFailed, setCreateFailed] = useState(false)
  const [pinnedCollapsed, setPinnedCollapsed] = useState<boolean>(() => readPinnedCollapsed())
  const [unarchiving, setUnarchiving] = useState(false)
  const [flagFailed, setFlagFailed] = useState(false)
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => readExpandedSessions())

  // Archived chats leave both sidebar sections (MV-04) but stay in the loaded
  // list, where the title filter below still finds them with their marker.
  // Pinned roots move to the Pinned section (MV-03); a pinned child stays
  // grouped under its parent, so nothing is ever duplicated.
  const companionSessions = useMemo(
    () => new Set(companions.map((entry) => entry.sessionID)),
    [companions],
  )
  const ordinary = useMemo(
    () => sessions.filter((session) => !companionSessions.has(session.id)),
    [sessions, companionSessions],
  )
  const visibleSessions = useMemo(() => ordinary.filter((session) => !session.archived), [ordinary])
  const hasArchived = ordinary.some((session) => session.archived)
  const groups = useMemo(() => groupSessions(visibleSessions), [visibleSessions])
  const pinnedGroups = useMemo(
    () =>
      groups
        .filter((group) => group.session.pinned)
        .sort((left, right) => right.session.updated - left.session.updated),
    [groups],
  )
  const mainGroups = useMemo(() => groups.filter((group) => !group.session.pinned), [groups])

  const togglePinned = () => {
    setPinnedCollapsed((current) => {
      const next = !current
      writePinnedCollapsed(next)
      return next
    })
  }

  const unarchive = async (sessionID: string) => {
    if (unarchiving || !setFlags) return
    setUnarchiving(true)
    setFlagFailed(false)
    try {
      await setFlags(sessionID, { archived: false })
    } catch {
      setFlagFailed(true)
    } finally {
      setUnarchiving(false)
    }
  }

  const toggleGroup = (sessionID: string) => {
    setExpanded((current) => {
      const next = new Set(current)
      if (next.has(sessionID)) next.delete(sessionID)
      else next.add(sessionID)
      writeExpandedSessions(next)
      return next
    })
  }

  // The sidebar stays the title surface: the palette is the global entry, this
  // filters the already loaded list locally and never queries the host, so a
  // matching subagent chat appears as its own flat hit below.
  const needle = filter.trim().toLowerCase()
  const matchesTitle = (session: { title: string }) =>
    (session.title || t("session.untitled")).toLowerCase().includes(needle)
  // While filtering, the flat hit list owns the area: archived chats (already
  // excluded from the sections above) appear here with their marker, pinned
  // ones lose their section, and grouping is replaced by recency order.
  const searching = needle.length > 0
  const searchHits = searching
    ? ordinary.filter(matchesTitle).sort((left, right) => right.updated - left.updated)
    : []

  const startNewChat = async () => {
    if (creating) return
    setCreating(true)
    setCreateFailed(false)
    try {
      const session = await create()
      onNavigate?.()
      navigate(`/c/${session.id}`)
    } catch {
      setCreateFailed(true)
    } finally {
      setCreating(false)
    }
  }

  const signOut = async () => {
    await auth.signOut()
    navigate("/login", { replace: true })
  }

  return (
    <aside
      id="app-sidebar"
      className="flex h-dvh w-[340px] max-w-[85vw] flex-col overflow-y-auto border-e border-subtle bg-sidebar ps-[env(safe-area-inset-left)] pe-[env(safe-area-inset-right)] pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]"
    >
      <div className="flex items-center gap-2 px-3 pb-2 pt-3">
        <span className="min-w-0 flex-1 truncate text-sm font-semibold">{t("app.name")}</span>
        <span className="text-xs text-muted" data-testid="sidebar-identity">
          {auth.displayName ?? auth.user}
        </span>
      </div>

      <div className="px-3">
        <button
          type="button"
          data-testid="new-chat"
          onClick={() => void startNewChat()}
          disabled={creating}
          className="btn btn-primary btn-sm w-full justify-start gap-2 pointer-coarse:min-h-11"
        >
          <PlusIcon className="size-4" />
          {t("nav.newChat")}
        </button>
      </div>

      {/* Companion rows sit directly below New chat and above the shipped
          sections; the existing session rows, pins, search and drawer are
          untouched. */}
      <CompanionEntry onNavigate={onNavigate} appsAvailable={appsAvailable} />

      {createFailed ? (
        <div className="px-3 pt-2">
          <ErrorBanner
            message={t("session.createFailed")}
            onDismiss={() => setCreateFailed(false)}
          />
        </div>
      ) : null}

      <nav aria-label={t("nav.main")} className="mt-4 flex flex-col">
        <div className="flex flex-col gap-0.5 px-2 pb-2">
          <NavLink
            to="/tasks"
            data-testid="nav-tasks"
            onClick={() => onNavigate?.()}
            className={({ isActive }) =>
              `flex items-center gap-2 rounded-row px-2 py-1.5 text-sm pointer-coarse:min-h-11 ${
                isActive ? "bg-selected text-base-content" : "text-secondary hover:bg-hover"
              }`
            }
          >
            <TasksIcon className="size-4" />
            {t("tasks.title")}
          </NavLink>
          <NavLink
            to="/search?scope=all"
            data-testid="nav-search"
            onClick={() => onNavigate?.()}
            className={({ isActive }) =>
              `flex items-center gap-2 rounded-row px-2 py-1.5 text-sm pointer-coarse:min-h-11 ${
                isActive ? "bg-selected text-base-content" : "text-secondary hover:bg-hover"
              }`
            }
          >
            <SearchIcon className="size-4" />
            {t("nav.search")}
          </NavLink>
          <NavLink
            to="/memory"
            data-testid="nav-memory"
            onClick={() => onNavigate?.()}
            className={({ isActive }) =>
              `flex items-center gap-2 rounded-row px-2 py-1.5 text-sm pointer-coarse:min-h-11 ${
                isActive ? "bg-selected text-base-content" : "text-secondary hover:bg-hover"
              }`
            }
          >
            <BrainIcon className="size-4" />
            {t("nav.memory")}
          </NavLink>
          <ApprovalsNavLink onNavigate={onNavigate} />
          {appsAvailable ? (
            <NavLink
              to="/apps"
              data-testid="nav-apps"
              onClick={() => onNavigate?.()}
              className={({ isActive }) =>
                `flex items-center gap-2 rounded-row px-2 py-1.5 text-sm pointer-coarse:min-h-11 ${
                  isActive ? "bg-selected text-base-content" : "text-secondary hover:bg-hover"
                }`
              }
            >
              <AppsIcon className="size-4" />
              {t("nav.apps")}
            </NavLink>
          ) : null}
          {codeConfigured ? (
            <NavLink
              to="/worktrees"
              data-testid="nav-worktrees"
              onClick={() => onNavigate?.()}
              className={({ isActive }) =>
                `flex items-center gap-2 rounded-row px-2 py-1.5 text-sm pointer-coarse:min-h-11 ${
                  isActive ? "bg-selected text-base-content" : "text-secondary hover:bg-hover"
                }`
              }
            >
              <WorktreeIcon className="size-4" />
              {t("nav.worktrees")}
            </NavLink>
          ) : null}
          {artifactsAvailable ? (
            <NavLink
              to="/library"
              data-testid="nav-library"
              onClick={() => onNavigate?.()}
              className={({ isActive }) =>
                `flex items-center gap-2 rounded-row px-2 py-1.5 text-sm pointer-coarse:min-h-11 ${
                  isActive ? "bg-selected text-base-content" : "text-secondary hover:bg-hover"
                }`
              }
            >
              <ArtifactsIcon className="size-4" />
              {t("nav.library")}
            </NavLink>
          ) : null}
        </div>
        <h2 className="px-3 pb-1 text-xs font-medium uppercase tracking-wide text-muted">
          {t("nav.chats")}
        </h2>
        <div className="px-2 pb-2">
          <label htmlFor="session-filter" className="sr-only">
            {t("session.filterLabel")}
          </label>
          <input
            id="session-filter"
            type="search"
            data-testid="session-filter"
            maxLength={100}
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
            placeholder={t("session.filterPlaceholder")}
            className="w-full rounded-row border border-subtle bg-surface px-2 py-1 text-sm placeholder:text-muted pointer-coarse:min-h-11"
          />
        </div>
        {flagFailed ? (
          <div className="px-2 pb-2">
            <ErrorBanner
              message={t("session.unarchiveFailed")}
              onDismiss={() => setFlagFailed(false)}
            />
          </div>
        ) : null}
        <div className="px-2 pb-2">
          {loading ? (
            <p className="px-2 py-1 text-xs text-muted">{t("session.loading")}</p>
          ) : failed ? (
            <p className="px-2 py-1 text-xs text-error">{t("session.loadFailed")}</p>
          ) : searching ? (
            searchHits.length === 0 ? (
              <p className="px-2 py-1 text-xs text-muted">{t("session.noMatch")}</p>
            ) : (
              <ul aria-label={t("session.listLabel")} className="flex flex-col gap-0.5">
                {searchHits.map((session) => (
                  <SessionSearchRow
                    key={session.id}
                    session={session}
                    onNavigate={onNavigate}
                    onUnarchive={(id) => void unarchive(id)}
                    unarchiving={unarchiving}
                  />
                ))}
              </ul>
            )
          ) : visibleSessions.length === 0 ? (
            <p className="px-2 py-1 text-xs text-muted">
              {t(hasArchived ? "session.emptyAllArchived" : "session.empty")}
            </p>
          ) : (
            <>
              {pinnedGroups.length > 0 ? (
                <section aria-labelledby="sidebar-pinned-heading" className="pb-2">
                  <h2 id="sidebar-pinned-heading">
                    <button
                      type="button"
                      data-testid="sidebar-pinned-toggle"
                      aria-expanded={!pinnedCollapsed}
                      aria-controls="sidebar-pinned-list"
                      onClick={togglePinned}
                      className="flex w-full items-center gap-1 px-2 pb-1 text-start text-sm font-medium text-muted hover:text-base-content pointer-coarse:min-h-11"
                    >
                      <ChevronDownIcon
                        className={`size-3.5 transition-transform ${pinnedCollapsed ? "-rotate-90" : ""}`}
                      />
                      {t("session.pinned")}
                    </button>
                  </h2>
                  <ul
                    id="sidebar-pinned-list"
                    data-testid="sidebar-pinned-list"
                    aria-label={t("session.pinned")}
                    hidden={pinnedCollapsed}
                    className="flex flex-col gap-0.5"
                  >
                    {pinnedGroups.map((group) => (
                      <SessionGroupRow
                        key={group.session.id}
                        group={group}
                        expanded={expanded.has(group.session.id)}
                        onToggle={toggleGroup}
                        onNavigate={onNavigate}
                      />
                    ))}
                  </ul>
                </section>
              ) : null}
              {mainGroups.length > 0 ? (
                <ul aria-label={t("session.listLabel")} className="flex flex-col gap-0.5">
                  {mainGroups.map((group) => (
                    <SessionGroupRow
                      key={group.session.id}
                      group={group}
                      expanded={expanded.has(group.session.id)}
                      onToggle={toggleGroup}
                      onNavigate={onNavigate}
                    />
                  ))}
                </ul>
              ) : null}
            </>
          )}
        </div>
      </nav>

      <div className="sticky bottom-0 mt-auto flex items-center gap-2 border-t border-subtle bg-sidebar p-3">
        <LocaleSelect />
        <ThemeToggle />
        <span className="flex-1" />
        <button type="button" onClick={() => void signOut()} className="btn btn-ghost btn-sm pointer-coarse:min-h-11">
          {t("auth.signOut")}
        </button>
      </div>
    </aside>
  )
}
