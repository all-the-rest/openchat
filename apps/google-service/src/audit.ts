/**
 * Fixed-line audit for the Google service (#106): every line is
 * `google <area> result=<word>` where both parts come from closed unions, so
 * an address, subject, scope list, code or token can never reach a log.
 */
export type AuditArea = "oauth" | "token" | "api" | "import" | "gmail" | "calendar"
export type AuditResult =
  | "started"
  | "connected"
  | "disconnected"
  | "refreshed"
  | "needs_auth"
  | "unavailable"
  | "throttled"
  | "denied"
  | "not_configured"
  | "invalid"
  | "ok"
  | "sent"
  | "trashed"
  | "deleted"

export function auditLine(area: AuditArea, result: AuditResult): string {
  return `google ${area} result=${result}`
}

export type Auditor = (area: AuditArea, result: AuditResult) => void

/** Builds the auditor over a warn sink; never accepts free-form text. */
export function createAuditor(warn: (message: string) => void): Auditor {
  return (area, result) => warn(auditLine(area, result))
}
