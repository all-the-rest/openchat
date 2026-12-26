import type { CSSProperties } from "react"
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react"
import type { AppServer, AppsResponse, CreatedMcpServer } from "@openchat/contracts"
import { api } from "../api/client"
import { ErrorBanner } from "../components/ErrorBanner"
import { DiagnosticsLink } from "../components/DiagnosticsLink"
import { useT } from "../i18n/provider"
import { RuneSurface } from "../rune/RuneSurface"
import { RemoveServerDialog } from "./RemoveServerDialog"
import { ServerList } from "./ServerList"
import { SkillList } from "./SkillList"
import {
  mcpCapabilities,
  type McpAdminCapability,
  type McpAdminCapabilities,
} from "./capabilities"
import {
  appActionError,
  isUnsupported,
  mcpProbeNotice,
  probeActionError,
  removeServerError,
  type AppNotice,
} from "./errors"
import { GoogleConnectCard } from "./GoogleConnectCard"
import { EmailCard } from "./EmailCard"
import { useGoogleCallbackNotice } from "./useGoogleCallbackNotice"
import type { AppAction } from "./types"
import {
  useRowFocusRestore,
  type PendingRowFocus,
} from "./useRowFocusRestore"

/**
 * The add dialog is only needed after a click on its trigger, so it rides
 * its own chunk like the chat menu; the page renders before it resolves.
 */
const AddServerDialog = lazy(() =>
  import("./AddServerDialog").then((module) => ({ default: module.AddServerDialog })),
)

type LoadStatus = "loading" | "ready" | "error"

// Narrowest 288 pt full-width column (`max-w-3xl px-4` at 320 px), mirrored in
// `apps_unavailable_copy.rs`: 20 conservative code-point columns = 14.40 pt/col
// ≥ one full-width 14 px glyph advance for `text-sm`.
const NOTE_COLUMNS = 20
const NOTE_LINE = 20 // --text-sm--line-height: 1.25rem
export const APPS_UNAVAILABLE_COPY_MIN_SEAT = 20
export const APPS_UNAVAILABLE_COPY_MAX_SEAT = 160

/** Exact canvas height mirrored by `host_seat` in `apps_unavailable_copy.rs`; null above the cap keeps visible DOM copy (no island). */
export function appsUnavailableCopySeat(noteText: string): number | null {
  const required = NOTE_LINE * Math.max(1, Math.ceil([...noteText].length / NOTE_COLUMNS))
  return required > APPS_UNAVAILABLE_COPY_MAX_SEAT ? null : Math.max(APPS_UNAVAILABLE_COPY_MIN_SEAT, required)
}

function label(server: AppServer): string {
  return server.title ?? server.name
}

/**
 * `/apps` — the workspace's MCP servers and skills.
 *
 * The host owns every status here, so an action never mutates the row: it
 * posts the action and re-reads `/api/apps`, then renders the host's next
 * answer. Admin
 * affordances follow the deployment's capabilities; a host that answers
 * `unsupported` for one loses that affordance for the rest of the session.
 */
export function AppsPage() {
  const t = useT()
  const noteText = t("apps.unavailable")
  const noteSeat = appsUnavailableCopySeat(noteText)
  const noteSeatStyle = { "--apps-unavailable-copy-seat": `${noteSeat ?? 0}px` } as CSSProperties

  const [status, setStatus] = useState<LoadStatus>("loading")
  const [data, setData] = useState<AppsResponse | null>(null)
  const [busy, setBusy] = useState<{ name: string; action: AppAction } | null>(null)
  const [banner, setBanner] = useState<AppNotice | null>(null)
  const [notice, setNotice] = useState<AppNotice | null>(null)
  const [addOpen, setAddOpen] = useState(false)
  const [removeTarget, setRemoveTarget] = useState<AppServer | null>(null)
  const [removing, setRemoving] = useState(false)
  const [removeProblem, setRemoveProblem] = useState<AppNotice | null>(null)
  const [learnedUnsupported, setLearnedUnsupported] = useState<
    ReadonlySet<McpAdminCapability>
  >(new Set())
  const alive = useRef(true)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const serversRef = useRef<HTMLDivElement>(null)
  const pendingFocusRef = useRef<PendingRowFocus | null>(null)
  const addOpenerRef = useRef<HTMLElement | null>(null)
  const removeOpenerRef = useRef<HTMLElement | null>(null)

  const capabilities: McpAdminCapabilities = useMemo(() => {
    const effective = mcpCapabilities()
    for (const capability of learnedUnsupported) effective[capability] = false
    return effective
  }, [learnedUnsupported])

  const learnUnsupported = useCallback((capability: McpAdminCapability) => {
    setLearnedUnsupported((current) => {
      if (current.has(capability)) return current
      const next = new Set(current)
      next.add(capability)
      return next
    })
  }, [])

  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  const load = useCallback(async (silent: boolean): Promise<boolean> => {
    if (!silent) setStatus("loading")
    try {
      const response = await api.apps()
      if (!alive.current) return false
      setData(response)
      setStatus("ready")
      return true
    } catch {
      if (!alive.current) return false
      if (silent) {
        // The action succeeded but the outcome is unknown: the banner is the
        // whole story, so a success notice from before the read must go.
        setNotice(null)
        setBanner({ key: "apps.error.host" })
      } else {
        setStatus("error")
      }
      return false
    }
  }, [])

  useEffect(() => {
    void load(false)
  }, [load])

  useGoogleCallbackNotice(setNotice, setBanner)

  // Never restore focus behind an open modal (explicit state, settle-time).
  useRowFocusRestore(busy, pendingFocusRef, serversRef, headingRef, () => addOpen === false && removeTarget === null)

  const runAction = async (server: AppServer, action: AppAction) => {
    if (busy) return
    pendingFocusRef.current = { name: server.name, action }
    setBusy({ name: server.name, action })
    setBanner(null)
    setNotice(null)
    try {
      if (action === "connect") await api.connectApp(server.name)
      else if (action === "disconnect") await api.disconnectApp(server.name)
      else if (action === "test") {
        const result = await api.testMcpServer(server.name)
        if (!alive.current) return
        setNotice(mcpProbeNotice("test", result.status, label(server)))
        await load(true)
        return
      } else {
        const result = await api.reconnectMcpServer(server.name)
        if (!alive.current) return
        setNotice(mcpProbeNotice("reconnect", result.status, label(server)))
        await load(true)
        return
      }
      if (!alive.current) return
      setNotice({
        key: action === "connect" ? "apps.action.connectDone" : "apps.action.disconnectDone",
        vars: { server: label(server) },
      })
      // 204 carries no status; only the host's next read tells the truth.
      await load(true)
    } catch (error) {
      if (!alive.current) return
      if (isUnsupported(error) && (action === "test" || action === "reconnect")) {
        learnUnsupported(action)
      }
      setBanner(
        action === "test" || action === "reconnect"
          ? probeActionError(error)
          : appActionError(error),
      )
    } finally {
      if (alive.current) setBusy(null)
    }
  }

  const onCreated = useCallback(() => {
    void load(true)
  }, [load])

  const refreshList = useCallback(() => load(true), [load])

  /** Focus returns to the button that opened a dialog, or the heading when it is gone. */
  const restoreFocus = (opener: HTMLElement | null) => {
    if (opener !== null && opener.isConnected) opener.focus()
    else headingRef.current?.focus()
  }

  const openAdd = (opener: HTMLElement) => {
    addOpenerRef.current = opener
    setAddOpen(true)
  }

  const closeAdd = useCallback(() => {
    setAddOpen(false)
    const opener = addOpenerRef.current
    addOpenerRef.current = null
    restoreFocus(opener)
  }, [])

  const openRemove = (server: AppServer, opener: HTMLElement) => {
    removeOpenerRef.current = opener
    setRemoveProblem(null)
    setRemoveTarget(server)
  }

  const cancelRemove = useCallback(() => {
    if (removing) return
    setRemoveTarget(null)
    setRemoveProblem(null)
    restoreFocus(removeOpenerRef.current)
    removeOpenerRef.current = null
  }, [removing])

  const confirmRemove = async () => {
    const target = removeTarget
    if (target === null || removing) return
    setRemoving(true)
    setRemoveProblem(null)
    try {
      await api.deleteMcpServer(target.name)
      if (!alive.current) return
      setRemoveTarget(null)
      restoreFocus(null)
      removeOpenerRef.current = null
      setNotice({ key: "apps.action.removeDone", vars: { server: label(target) } })
      await load(true)
    } catch (error) {
      if (!alive.current) return
      if (isUnsupported(error)) {
        // Capability withdrawn: close the dialog (no resubmit loop).
        learnUnsupported("delete")
        setRemoveTarget(null)
        setRemoveProblem(null)
        restoreFocus(null)
        removeOpenerRef.current = null
        setBanner(removeServerError(error))
      } else {
        setRemoveProblem(removeServerError(error))
      }
    } finally {
      if (alive.current) setRemoving(false)
    }
  }

  const retry = () => {
    setBanner(null)
    void load(false)
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-5 px-4 py-6">
        <header className="flex items-start justify-between gap-3">
          <div className="flex flex-col gap-1">
            <h1 ref={headingRef} tabIndex={-1} className="text-lg font-semibold">
              {t("apps.title")}
            </h1>
            <p className="text-sm text-muted">{t("apps.description")}</p>
          </div>
          {capabilities.create && status === "ready" && data?.available ? (
            <button
              type="button"
              data-testid="apps-add-open"
              onClick={(event) => openAdd(event.currentTarget)}
              disabled={busy !== null}
              className="btn btn-primary btn-sm shrink-0 pointer-coarse:min-h-11"
            >
              {t("apps.addServer")}
            </button>
          ) : null}
        </header>

        {capabilities.create || status !== "ready" || !data?.available ? null : (
          <p className="text-sm text-muted">{t("apps.addUnsupported")}</p>
        )}

        {banner ? (
          <ErrorBanner message={t(banner.key, banner.vars)} onDismiss={() => setBanner(null)} />
        ) : null}

        <p
          role="status"
          aria-live="polite"
          data-testid="apps-notice"
          className="min-h-5 text-sm text-muted"
        >
          {notice ? t(notice.key, notice.vars) : null}
        </p>

        {status === "loading" ? (
          <div
            role="status"
            aria-live="polite"
            data-testid="apps-loading"
            className="flex items-center gap-2 text-sm text-muted"
          >
            <span className="loading loading-spinner loading-sm" aria-hidden="true" />
            {t("apps.loading")}
          </div>
        ) : status === "error" ? (
          <div className="flex flex-col items-start gap-2">
            <ErrorBanner message={t("apps.loadFailed")} />
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" onClick={retry} className="btn btn-sm pointer-coarse:min-h-11">
                {t("apps.retry")}
              </button>
              <DiagnosticsLink />
            </div>
          </div>
        ) : data && !data.available ? (
          <div
            className={noteSeat === null ? "" : "relative min-h-[var(--apps-unavailable-copy-seat)]"}
            style={noteSeatStyle}
          >
            <p className="text-sm text-muted break-words">{noteText}</p>
            {noteSeat === null ? null : (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 top-0 h-[var(--apps-unavailable-copy-seat)]"
              >
                <RuneSurface
                  island="openchat-apps-unavailable-copy"
                  props={{ noteText, seat: noteSeat }}
                  className="h-[var(--apps-unavailable-copy-seat)] w-full"
                />
              </div>
            )}
          </div>
        ) : data ? (
          <div ref={serversRef} className="flex flex-col gap-5">
            <GoogleConnectCard onChanged={refreshList} fallbackFocusRef={headingRef} />
            <EmailCard onChanged={refreshList} fallbackFocusRef={headingRef} />
            <ServerList
              servers={data.servers}
              busyName={busy?.name ?? null}
              capabilities={capabilities}
              onAction={(server, action) => void runAction(server, action)}
              onRemove={openRemove}
              onUnsupported={learnUnsupported}
            />
            <SkillList skills={data.skills} />
          </div>
        ) : null}
      </div>

      {addOpen ? (
        <Suspense fallback={null}>
          <AddServerDialog
            capabilities={capabilities}
            onClose={closeAdd}
            onCreated={onCreated}
            onRefresh={refreshList}
            onUnsupported={learnUnsupported}
          />
        </Suspense>
      ) : null}

      {removeTarget === null ? null : (
        <RemoveServerDialog
          serverLabel={label(removeTarget)}
          removing={removing}
          problem={removeProblem}
          onCancel={cancelRemove}
          onConfirm={() => void confirmRemove()}
        />
      )}
    </div>
  )
}
