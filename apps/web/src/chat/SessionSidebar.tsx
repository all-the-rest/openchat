import { useEffect, useMemo, useState } from "react"
import { NavLink, useLocation, useNavigate } from "react-router-dom"
import { useAuth } from "../auth/provider"
import {
  AppsIcon,
  ArtifactsIcon,
  BrainIcon,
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
  writeExpandedSessions,
} from "./session-groups"
import { SessionHistory } from "./SessionHistory"
import { useSessionRowActions } from "./useSessionRowActions"
import { SessionSearchRow } from "./SessionRows"
import { useSessions } from "./sessions"
import { useSessionAttention } from "./useSessionAttention"

export function SessionSidebar({
  onNavigate,
  appsAvailable = false,
  artifactsAvailable = false,
}: {
  onNavigate?: () => void
  /** From `/api/info`; the entry stays hidden when the host has no app surface. */
  appsAvailable?: boolean
  /** From `/api/info`; hidden and inert when artifact storage is not configured. */
  artifactsAvailable?: boolean
}) {
  const t = useT()
  const auth = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  // `/c/:id` is the open chat; deleting that row must leave the route behind.
  const activeSessionID = /^\/c\/([^/]+)/.exec(location.pathname)?.[1]
  const { sessions, loading, failed, create, rename, remove, setFlags } = useSessions()
  const attention = useSessionAttention(sessions)
  // The explicitly activated row supplies the revision the user saw. Start
  // the existing read operation before a narrow drawer can unmount; never
  // acknowledge from a route effect, reload or later activity refresh.
  const reopen = (id: string) => {
    const observed = attention.rows?.get(id)
    if (id !== activeSessionID && observed?.unread) void attention.toggle(id, observed)
  }
  const [unreadOnly, setUnreadOnly] = useState(false)
  const filteringUnread = Boolean(attention.rows && unreadOnly)
  useEffect(() => { if (!attention.rows) setUnreadOnly(false) }, [attention.rows])
  // Same shared store the Companion rows use: no second fetch. Companion
  // sessions are shown once, by their Companion row, not as ordinary chats.
  const { companions } = useCompanions()
  const [filter, setFilter] = useState("")
  const [creating, setCreating] = useState(false)
  const [createFailed, setCreateFailed] = useState(false)
  const [unarchiving, setUnarchiving] = useState(false)
  const [flagFailed, setFlagFailed] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  // An identical outcome must still be announced: the invisible marker makes
  // the live region's text really change between two equal messages.
  const announce = (message: string) =>
    setNotice((current) => (current === message ? `${message}\u200b` : message))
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

  // Row-menu mutations go through the same sessions store as the header
  // menu (see the hook): a boolean result keeps a refusal visible in the menu.
  const { renameRow, setPinnedRow, archiveRow, deleteRow } = useSessionRowActions({
    rename,
    remove,
    setFlags,
    activeSessionID,
  })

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
  // Title search can find archived chats, but unread-only is an inbox view:
  // exclude archives even when combining both filters. Pinned chats appear
  // once in the flat, recency-ordered results regardless of section.
  const searching = needle.length > 0 || filteringUnread
  const searchHits = searching
    ? (filteringUnread ? visibleSessions : ordinary)
        .filter(session => matchesTitle(session) && (!filteringUnread || attention.rows?.get(session.id)?.unread))
        .sort((left, right) => right.updated - left.updated)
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
        {attention.rows ? (
          <button type="button" data-testid="session-unread-filter" aria-pressed={filteringUnread}
            onClick={() => setUnreadOnly(value => !value)} className="btn btn-ghost btn-xs mx-2 mb-1 justify-start pointer-coarse:min-h-11">
            {t(filteringUnread ? "session.showAll" : "session.showUnread")}
          </button>
        ) : null}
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
                    onNavigate={onNavigate} onReopen={reopen}
                    onUnarchive={(id) => void unarchive(id)}
                    unarchiving={unarchiving}
                    attentionRows={attention.rows} attentionPending={attention.pending} onToggleAttention={attention.toggle} onAnnounce={announce}
                  />
                ))}
              </ul>
            )
          ) : visibleSessions.length === 0 ? (
            <p className="px-2 py-1 text-xs text-muted">
              {t(hasArchived ? "session.emptyAllArchived" : "session.empty")}
            </p>
          ) : (
            <SessionHistory
              pinnedGroups={pinnedGroups}
              mainGroups={mainGroups}
              expanded={expanded}
              onToggleGroup={toggleGroup}
              onNavigate={onNavigate} onReopen={reopen}
              onRename={renameRow}
              onSetPinned={setPinnedRow}
              onArchive={archiveRow}
              onDelete={deleteRow}
              onAnnounce={announce}
              attentionRows={attention.rows} attentionPending={attention.pending} onToggleAttention={attention.toggle}
            />
          )}
        </div>
      </nav>

      {/* Row-menu outcomes outlive the row: pin/archive/delete may unmount it. */}
      <span role="status" aria-live="polite" data-testid="sidebar-status" className="sr-only">
        {notice ?? ""}
      </span>

      <div
        data-testid="sidebar-footer"
        className="sticky bottom-0 mt-auto border-t border-subtle bg-sidebar p-3"
      >
        <p className="truncate pb-2 text-xs text-muted" data-testid="sidebar-identity">
          {auth.displayName ?? auth.user}
        </p>
        <div className="flex items-center gap-2">
          <LocaleSelect />
          <ThemeToggle />
          <span className="flex-1" />
          <button
            type="button"
            onClick={() => void signOut()}
            className="btn btn-ghost btn-sm pointer-coarse:min-h-11"
          >
            {t("auth.signOut")}
          </button>
        </div>
      </div>
    </aside>
  )
}
