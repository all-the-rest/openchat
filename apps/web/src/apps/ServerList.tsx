import { type CSSProperties } from "react"
import { GOOGLE_SIDECAR_NAMES, type AppServer, type AppStatus } from "@openchat/contracts"
import { useT } from "../i18n/provider"
import { RuneSurface } from "../rune/RuneSurface"
import { STATUS_LABEL } from "../search/sources"
import type { McpAdminCapability, McpAdminCapabilities } from "./capabilities"
import { ServerTools } from "./ServerTools"
import type { AppAction } from "./types"

// Narrowest 288 pt `/apps` column: 320 px viewport − 32 pt `AppsPage` `px-4`,
// full width through `AppsPage`'s `gap-5` container and this `gap-2` section.
// Mirrored in `server_list_heading_copy.rs`: 20 columns = 14.40 pt/col ≥ one
// full-width 14 px glyph advance of `text-sm font-semibold`.
const HEADING_COLUMNS = 20
const HEADING_LINE = 20 // --text-sm--line-height: 1.25rem
export const SERVER_LIST_HEADING_COPY_MIN_SEAT = 20
export const SERVER_LIST_HEADING_COPY_MAX_SEAT = 120

/** Exact canvas height mirrored by `host_seat` in `server_list_heading_copy.rs`; null above the cap keeps visible DOM copy (no island). */
export function serverListHeadingCopySeat(headingText: string): number | null {
  const lines = Math.max(1, Math.ceil([...headingText].length / HEADING_COLUMNS))
  const required = HEADING_LINE * lines
  return required > SERVER_LIST_HEADING_COPY_MAX_SEAT ? null : Math.max(SERVER_LIST_HEADING_COPY_MIN_SEAT, required)
}

/**
 * Which connect/disconnect action the host API offers for a status.
 * A user-added `disabled` row may connect (it is stored, not host-off);
 * an operator `disabled` row has none.
 */
export function actionFor(status: AppStatus, userManaged: boolean): AppAction | null {
  if (status === "connected" || status === "pending") return "disconnect"
  if (status === "failed" || status === "needs_auth") return "connect"
  if (status === "disabled" && userManaged) return "connect"
  return null
}

/**
 * The operator-preconfigured Google sidecars (#87, locked decision 2;
 * `GOOGLE_SIDECAR_NAMES` in contracts is the one reserved-name set, also
 * enforced at create time). They are host-owned by definition: the Hans
 * inventory reports them without `managedBy: "api"`, which is the truthful
 * signal. When the host does not report them, no row exists at all.
 */

/**
 * A row is user-managed when the host reports `managedBy: "api"` — what
 * Hans v0.9.2+ and the fake emit for API-created servers (hans#80).
 * Everything else — operator rows, a different owner value, the internal
 * sidecar entries, rows with no field at all — fails closed as host-owned.
 * The Google sidecars are reserved host-owned regardless of any field.
 */
export function isUserManaged(server: AppServer): boolean {
  if (GOOGLE_SIDECAR_NAMES.has(server.name)) return false
  return server.managedBy === "api"
}

function label(server: AppServer): string {
  return server.title ?? server.name
}

function ServerRow({
  server,
  busy,
  capabilities,
  onAction,
  onRemove,
  onUnsupported,
}: {
  server: AppServer
  busy: boolean
  capabilities: McpAdminCapabilities
  onAction(server: AppServer, action: AppAction): void
  onRemove(server: AppServer, opener: HTMLElement): void
  onUnsupported(capability: McpAdminCapability): void
}) {
  const t = useT()
  const statusKey = STATUS_LABEL[server.status]
  const userManaged = isUserManaged(server)
  const disabledHostNote = server.status === "disabled" && !userManaged
  const action = actionFor(server.status, userManaged)
  const failed = server.status === "failed" || server.status === "needs_auth"
  const name = label(server)
  const canProbe = failed || (server.status === "disabled" && userManaged)

  return (
    <li
      data-testid="apps-server"
      data-apps-row={server.name}
      className="flex flex-col gap-1 rounded-row border border-subtle bg-surface px-3 py-2"
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="min-w-0 flex-1 truncate text-sm font-medium">{name}</span>
        <span
          data-testid="apps-server-status"
          tabIndex={-1}
          className="badge badge-sm badge-outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
        >
          {statusKey ? t(statusKey) : server.status}
        </span>
        {action ? (
          <button
            type="button"
            disabled={busy}
            data-apps-action={action}
            data-apps-server={server.name}
            onClick={() => onAction(server, action)}
            aria-label={t(
              action === "connect" ? "apps.connectServer" : "apps.disconnectServer",
              { server: name },
            )}
            className="btn btn-sm pointer-coarse:min-h-11 pointer-coarse:min-w-11"
          >
            {t(action === "connect" ? "apps.connect" : "apps.disconnect")}
          </button>
        ) : null}
        {canProbe && capabilities.test ? (
          <button
            type="button"
            disabled={busy}
            data-apps-action="test"
            data-apps-server={server.name}
            onClick={() => onAction(server, "test")}
            aria-label={t("apps.testServer", { server: name })}
            className="btn btn-sm pointer-coarse:min-h-11 pointer-coarse:min-w-11"
          >
            {t("apps.test")}
          </button>
        ) : null}
        {canProbe && capabilities.reconnect ? (
          <button
            type="button"
            disabled={busy}
            data-apps-action="reconnect"
            data-apps-server={server.name}
            onClick={() => onAction(server, "reconnect")}
            aria-label={t("apps.reconnectServer", { server: name })}
            className="btn btn-sm pointer-coarse:min-h-11 pointer-coarse:min-w-11"
          >
            {t("apps.reconnect")}
          </button>
        ) : null}
        {userManaged && capabilities.delete ? (
          <button
            type="button"
            disabled={busy}
            onClick={(event) => onRemove(server, event.currentTarget)}
            aria-label={t("apps.removeServer", { server: name })}
            className="btn btn-sm pointer-coarse:min-h-11 pointer-coarse:min-w-11"
          >
            {t("apps.remove")}
          </button>
        ) : null}
      </div>
      {failed && server.error ? (
        <p className="text-xs text-muted">{server.error}</p>
      ) : null}
      {disabledHostNote ? (
        <p className="text-xs text-muted">{t("apps.disabledNote")}</p>
      ) : null}
      {userManaged ? null : (
        // A disabled host-owned row shows BOTH notes stacked: the disabled
        // reason above and who owns the configuration here.
        <p data-testid="apps-server-owner" className="text-xs text-muted">
          {t("apps.hostOwnedNote")}
        </p>
      )}
      {capabilities.listTools ? (
        <ServerTools server={server} serverLabel={name} onUnsupported={onUnsupported} />
      ) : null}
    </li>
  )
}

export function ServerList({
  servers,
  busyName,
  capabilities,
  onAction,
  onRemove,
  onUnsupported,
}: {
  servers: AppServer[]
  /** The server whose request runs; every row's button waits for it. */
  busyName: string | null
  /** Admin affordances this deployment can perform (capability honesty). */
  capabilities: McpAdminCapabilities
  onAction(server: AppServer, action: AppAction): void
  onRemove(server: AppServer, opener: HTMLElement): void
  onUnsupported(capability: McpAdminCapability): void
}) {
  const t = useT()
  const headingText = t("apps.servers")
  const seat = serverListHeadingCopySeat(headingText)
  const seatStyle = { "--server-list-heading-copy-seat": `${seat ?? 0}px` } as CSSProperties

  return (
    <section aria-labelledby="apps-servers-heading" className="flex flex-col gap-2">
      <div
        className={seat === null ? "" : "relative min-h-[var(--server-list-heading-copy-seat)]"}
        style={seatStyle}
      >
        <h2 id="apps-servers-heading" className="text-sm font-semibold break-words">
          {headingText}
        </h2>
        {seat === null ? null : (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-0 h-[var(--server-list-heading-copy-seat)]"
          >
            <RuneSurface
              island="openchat-server-list-heading-copy"
              props={{ headingText, seat }}
              className="h-[var(--server-list-heading-copy-seat)] w-full"
            />
          </div>
        )}
      </div>
      {servers.length === 0 ? (
        <p className="text-sm text-muted">{t("apps.noServers")}</p>
      ) : (
        <ul className="flex flex-col gap-1.5">
          {servers.map((server) => (
            <ServerRow
              key={server.name}
              server={server}
              busy={busyName !== null}
              capabilities={capabilities}
              onAction={onAction}
              onRemove={onRemove}
              onUnsupported={onUnsupported}
            />
          ))}
        </ul>
      )}
    </section>
  )
}
