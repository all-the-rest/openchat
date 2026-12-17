import type { PermissionDecision, PermissionRequest } from "@openchat/contracts"
import { BackendError } from "./errors"
import { serializeArguments } from "./hans-normalize"
import { asRecord, idText } from "./hans-records"
import { sanitizeDeep, type Sanitize } from "./hans-sanitize"

/** A host timestamp is used only when it is a finite positive epoch value. */
function hostTimestamp(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? value
    : undefined
}

/**
 * Maps `GET /api/sessions/:id/permissions` (`{data:[{id,tool,detail,createdAt,
 * expiresAt}]}`) onto the permission contract. Hans `detail` is a bounded JSON
 * object (`{tool,arguments}` or a truncated preview) or, from tolerant fixtures,
 * already a string; `action` carries its sanitized text/JSON. Hans has no
 * structured resource list, so `resources` is empty. Host-reported
 * `createdAt`/`expiresAt` are mapped when they are finite positive numbers
 * (epoch ms) and omitted otherwise; no timestamp is inferred (#110).
 */
export function normalizePermissions(
  raw: unknown,
  sessionID: string,
  sanitize: Sanitize,
): PermissionRequest[] {
  if (!Array.isArray(raw)) return []
  const out: PermissionRequest[] = []
  const outSessionID = sanitize(sessionID)
  for (const item of raw) {
    const record = asRecord(item)
    if (!record) continue
    const rawId = idText(record.id)
    if (!rawId) continue
    const id = sanitize(rawId)
    if (!id) continue
    const rawTool = typeof record.tool === "string" ? sanitize(record.tool) : ""
    const tool = rawTool.length > 0 ? rawTool : "tool"
    let action: string
    if (typeof record.detail === "string") {
      action = sanitize(record.detail)
    } else if (record.detail !== undefined && record.detail !== null) {
      action = sanitize(serializeArguments(sanitizeDeep(record.detail, sanitize)))
    } else {
      action = ""
    }
    const createdAt = hostTimestamp(record.createdAt)
    const expiresAt = hostTimestamp(record.expiresAt)
    out.push({
      id,
      sessionID: outSessionID,
      tool,
      action,
      resources: [],
      ...(createdAt !== undefined ? { createdAt } : {}),
      ...(expiresAt !== undefined ? { expiresAt } : {}),
    })
  }
  return out
}

/** The contract decision maps `once`/`always` to Hans `allow`, `deny` to `deny`. */
export function hansPermissionDecision(decision: PermissionDecision): "allow" | "deny" {
  if (decision === "once" || decision === "always") return "allow"
  if (decision === "deny") return "deny"
  throw new BackendError("invalid", "Unknown permission decision")
}
