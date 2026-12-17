import { GOOGLE_SIDECAR_NAMES, type AppServer, type AppStatus } from "@openchat/contracts"
import { useT } from "../i18n/provider"
import { STATUS_LABEL } from "../search/sources"
import type { McpAdminCapability, McpAdminCapabilities } from "./capabilities"
import { ServerTools } from "./ServerTools"
import type { AppAction } from "./types"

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
 * Hans v0.9.2+ and the fake emit for API-created servers (hans#80). Only
 * the pinned live list has no owner field at all: there a name mark from a
 * create in this browser is the interim stand-in until the live list
 * supplies an authoritative field (#67 removes that adapter). Marks are
 * never consulted on Hans/fake rows. Everything else — operator rows, a
 * different owner value, the internal sidecar entries, rows with neither
 * signal — fails closed as host-owned. The Google sidecars are reserved
 * host-owned regardless of any field or mark.
 */
export function isUserManaged(
  server: AppServer,
  liveMode: boolean,
  userMarked: ReadonlySet<string>,
): boolean {
  if (GOOGLE_SIDECAR_NAMES.has(server.name)) return false
  return server.managedBy === "api" || (liveMode && userMarked.has(server.name))
}

function label(server: AppServer): string {
  return server.title ?? server.name
}

function ServerRow({
  server,
  busy,
  capabilities,
  liveMode,
  userMarked,
  onAction,
  onRemove,
  onUnsupported,
}: {
  server: AppServer
  busy: boolean
  capabilities: McpAdminCapabilities
  liveMode: boolean
  userMarked: ReadonlySet<string>
  onAction(server: AppServer, action: AppAction): void
  onRemove(server: AppServer, opener: HTMLElement): void
  onUnsupported(capability: McpAdminCapability): void
}) {
  const t = useT()
  const statusKey = STATUS_LABEL[server.status]
  const userManaged = isUserManaged(server, liveMode, userMarked)
  // A live row kept removable by the mark says so instead of implying host
  // configuration. Reserved sidecars never read as browser-added.
  const browserMarked =
    liveMode &&
    !GOOGLE_SIDECAR_NAMES.has(server.name) &&
    server.managedBy !== "api" &&
    userMarked.has(server.name)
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
            className="btn btn-sm"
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
            className="btn btn-sm"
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
            className="btn btn-sm"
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
            className="btn btn-sm"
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
      {browserMarked ? (
        <p data-testid="apps-server-owner" className="text-xs text-muted">
          {t("apps.browserMarkedNote")}
        </p>
      ) : userManaged ? null : (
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
  liveMode,
  userMarked,
  onAction,
  onRemove,
  onUnsupported,
}: {
  servers: AppServer[]
  /** The server whose request runs; every row's button waits for it. */
  busyName: string | null
  /** Admin affordances this deployment can perform (capability honesty). */
  capabilities: McpAdminCapabilities
  /** Only the pinned live list needs the interim name mark. */
  liveMode: boolean
  /** Names created from this browser (live mode only; see userServers). */
  userMarked: ReadonlySet<string>
  onAction(server: AppServer, action: AppAction): void
  onRemove(server: AppServer, opener: HTMLElement): void
  onUnsupported(capability: McpAdminCapability): void
}) {
  const t = useT()

  return (
    <section aria-labelledby="apps-servers-heading" className="flex flex-col gap-2">
      <h2 id="apps-servers-heading" className="text-sm font-semibold">
        {t("apps.servers")}
      </h2>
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
              liveMode={liveMode}
              userMarked={userMarked}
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
