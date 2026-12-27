import { ApiError } from "../api/transport"
import type { MessageKey, MessageVars } from "../i18n"

/** One translatable message, resolved with `t()` at render time. */
export interface AppNotice {
  key: MessageKey
  vars?: MessageVars
}

/** True when the BFF answered the fixed 501 `unsupported` vocabulary. */
export function isUnsupported(error: unknown): boolean {
  return (
    error instanceof ApiError && (error.status === 501 || error.code === "unsupported")
  )
}

/**
 * True for the fixed 403 `forbidden` vocabulary. The Google routes are
 * admin-only (#187), so a non-admin must simply not see the card — showing
 * the retryable load error instead would strand them on an unfixable panel.
 */
export function isForbidden(error: unknown): boolean {
  return error instanceof ApiError && (error.status === 403 || error.code === "forbidden")
}

/**
 * Maps a failed connect/disconnect to a local message. The BFF's error text is
 * never shown: only the HTTP status and the stable `code` pick the wording.
 */
export function appActionError(error: unknown): AppNotice {
  if (!(error instanceof ApiError)) return { key: "apps.error.failed" }

  if (error.status === 401) return { key: "apps.error.sessionExpired" }
  if (error.status === 429 || error.code === "too_many_requests") {
    return error.retryAfter === undefined
      ? { key: "apps.error.throttled" }
      : { key: "apps.error.throttledAfter", vars: { seconds: error.retryAfter } }
  }
  if (isUnsupported(error)) {
    return { key: "apps.error.unsupported" }
  }
  if (error.status === 404 || error.code === "apps_unknown_server" || error.code === "not_found") {
    return { key: "apps.error.unknownServer" }
  }
  if (error.status === 409 || error.code === "apps_disabled") {
    return { key: "apps.disabledNote" }
  }
  if (error.status === 502 || error.code === "apps_unavailable" || error.code === "unavailable") {
    return { key: "apps.error.host" }
  }
  return { key: "apps.error.failed" }
}

/** Shared fixed-code mapping for the MCP admin actions (create/test/reconnect/remove). */
function adminError(error: unknown, conflictKey: MessageKey): AppNotice {
  if (!(error instanceof ApiError)) return { key: "apps.error.failed" }
  if (error.status === 401) return { key: "apps.error.sessionExpired" }
  if (error.status === 429 || error.code === "too_many_requests") {
    return error.retryAfter === undefined
      ? { key: "apps.error.throttled" }
      : { key: "apps.error.throttledAfter", vars: { seconds: error.retryAfter } }
  }
  if (isUnsupported(error)) return { key: "apps.error.unsupported" }
  if (error.status === 404 || error.code === "not_found") {
    return { key: "apps.error.unknownServer" }
  }
  if (error.status === 409 || error.code === "conflict") return { key: conflictKey }
  if (error.status === 400 || error.code === "invalid" || error.code === "invalid_request") {
    return { key: "apps.error.invalidServer" }
  }
  if (error.status === 502 || error.code === "unavailable") {
    return { key: "apps.error.host" }
  }
  return { key: "apps.error.failed" }
}

/** Create failures: a 409 is a name that is already taken. */
export function createServerError(error: unknown): AppNotice {
  return adminError(error, "apps.error.nameExists")
}

/** Remove failures: a 409 means the host operator owns the configuration. */
export function removeServerError(error: unknown): AppNotice {
  return adminError(error, "apps.error.operatorManaged")
}

/** The success-side notice of a test/reconnect probe, keyed by the host's result status. */
export function mcpProbeNotice(
  action: "test" | "reconnect",
  status: string,
  serverLabel: string,
): AppNotice {
  const key =
    action === "test"
      ? status === "ready"
        ? "apps.action.testReady"
        : status === "needs_auth"
          ? "apps.action.testNeedsAuth"
          : "apps.action.testFailed"
      : status === "ready"
        ? "apps.action.reconnectDone"
        : status === "needs_auth"
          ? "apps.action.reconnectNeedsAuth"
          : "apps.action.reconnectFailed"
  return { key, vars: { server: serverLabel } }
}

/** Google connect/disconnect transport failures; fixed codes only (#87). */
export function googleActionError(error: unknown): AppNotice {
  return adminError(error, "apps.error.failed")
}

/**
 * The BFF callback redirect lands on `/apps?google=…&code=<fixed>`; this maps
 * that fixed code to copy. Anything unknown — including a forged query —
 * reads as the generic unavailable outcome, never reflected text.
 */
const GOOGLE_CALLBACK_KEYS: Record<string, MessageKey> = {
  denied: "apps.google.errorDenied",
  invalid: "apps.google.errorInvalid",
  state_mismatch: "apps.google.errorStateMismatch",
  unsupported: "apps.error.unsupported",
  unavailable: "apps.google.errorUnavailable",
}

export function googleCallbackErrorKey(code: string | null): MessageKey {
  return (code !== null && GOOGLE_CALLBACK_KEYS[code]) || "apps.google.errorUnavailable"
}

/** Probe/reconnect transport failures; a failed probe answer is a result, not this. */
export function probeActionError(error: unknown): AppNotice {
  return adminError(error, "apps.error.failed")
}

/** True for the fixed 409 `conflict` vocabulary (pending/blocked/ask gates). */
export function isConflict(error: unknown): boolean {
  return (
    error instanceof ApiError && (error.status === 409 || error.code === "conflict")
  )
}

/** Tool-list load failures inside the detail panel (501 is learned separately). */
export function toolLoadError(error: unknown): AppNotice {
  return adminError(error, "apps.error.failed")
}

/**
 * Dedicated per-tool action failures: a 404 names the tool (not the
 * server), a 400 says the change was rejected, and only the 409 wording
 * differs per action. Fixed codes only — never upstream text.
 */
function toolActionError(error: unknown, conflictKey: MessageKey): AppNotice {
  if (!(error instanceof ApiError)) return { key: "apps.error.failed" }
  if (error.status === 401) return { key: "apps.error.sessionExpired" }
  if (error.status === 429 || error.code === "too_many_requests") {
    return error.retryAfter === undefined
      ? { key: "apps.error.throttled" }
      : { key: "apps.error.throttledAfter", vars: { seconds: error.retryAfter } }
  }
  if (isUnsupported(error)) return { key: "apps.error.unsupported" }
  if (error.status === 404 || error.code === "not_found") {
    return { key: "apps.toolError.toolGone" }
  }
  if (error.status === 400 || error.code === "invalid" || error.code === "invalid_request") {
    return { key: "apps.toolError.toolRejected" }
  }
  if (error.status === 409 || error.code === "conflict") return { key: conflictKey }
  if (error.status === 502 || error.code === "unavailable") return { key: "apps.error.host" }
  return { key: "apps.error.failed" }
}

/** Enable/disable failures: a 409 here means the tool still awaits approval. */
export function toolToggleError(error: unknown): AppNotice {
  return toolActionError(error, "apps.toolError.pendingEnable")
}

/** Permission-mode patch failures. */
export function toolModeError(error: unknown): AppNotice {
  return toolActionError(error, "apps.toolError.policyConflict")
}

/** Approve failures. */
export function toolApproveError(error: unknown): AppNotice {
  return toolActionError(error, "apps.toolError.approveConflict")
}

/** Refresh failures. */
export function toolRefreshError(error: unknown): AppNotice {
  return toolActionError(error, "apps.error.failed")
}

/**
 * Run failures, keyed by fixed code only. The policy gates all answer 409
 * `conflict` (the BFF forwards the adapter's code, and the approval-required
 * wording is the adapter's, not the browser's to trust), so the blocked /
 * needs-approval wording comes from the tool's mode in the last host read —
 * never from upstream text, which is never shown.
 */
export function toolRunError(error: unknown, mode: string): AppNotice {
  if (!(error instanceof ApiError)) return { key: "apps.error.failed" }
  if (error.status === 401) return { key: "apps.error.sessionExpired" }
  if (error.status === 429 || error.code === "too_many_requests") {
    return error.retryAfter === undefined
      ? { key: "apps.error.throttled" }
      : { key: "apps.error.throttledAfter", vars: { seconds: error.retryAfter } }
  }
  if (isUnsupported(error)) return { key: "apps.error.unsupported" }
  if (error.status === 404 || error.code === "not_found") {
    return { key: "apps.toolRun.unknown" }
  }
  if (isConflict(error)) {
    if (mode === "ask") return { key: "apps.toolRun.needsApproval" }
    if (mode === "block") return { key: "apps.toolRun.blocked" }
    return { key: "apps.toolRun.unavailable" }
  }
  if (error.status === 400 || error.code === "invalid" || error.code === "invalid_request") {
    return { key: "apps.toolRun.invalidArgs" }
  }
  if (error.status === 502 || error.code === "unavailable") {
    return { key: "apps.error.host" }
  }
  return { key: "apps.error.failed" }
}

/**
 * Maps a test-reply error word to a fixed local message. The host's word is a
 * code (`authentication_failed`, `timeout`, `unavailable`) or, on Hans, a
 * fixed generic sentence; anything else stays the generic local wording, so
 * no upstream text reaches the dialog.
 */
export function probeResultError(code: string | null): MessageKey {
  if (code === "authentication_failed") return "apps.add.testFailedAuth"
  if (code === "timeout") return "apps.add.testFailedTimeout"
  if (code === "unavailable") return "apps.add.testFailedUnavailable"
  return "apps.add.testFailed"
}
