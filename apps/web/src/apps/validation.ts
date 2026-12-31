import { GOOGLE_SIDECAR_NAMES, type CreateMcpServerRequest } from "@openchat/contracts"
import type { MessageKey } from "../i18n"

/** Authentication choices of the add dialog; OAuth has no create kind. */
export type AddAuthMode = "none" | "bearer" | "header"

export interface AddServerDraft {
  name: string
  description: string
  url: string
  authMode: AddAuthMode
  headerName: string
  /** The credential. Held only until the create submit answers. */
  authValue: string
}

export type AddServerField = "name" | "description" | "url" | "headerName" | "authValue"

export type AddServerErrors = Partial<Record<AddServerField, MessageKey>>

const NAME_PATTERN = /^[A-Za-z0-9_-]+$/
/** RFC 7230 token, mirroring the contract's header-name rule. */
const HEADER_NAME_PATTERN = /^[A-Za-z0-9!#$%&'*+\-.^_`|~]+$/

/**
 * Loopback/LAN hosts plain http may reach, mirroring the contract URL rule
 * (link-local ranges deliberately excluded: they reach cloud metadata).
 */
function isLoopbackOrLanHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "")
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local")) {
    return true
  }
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host)
  if (ipv4) {
    const [a, b] = [Number(ipv4[1]), Number(ipv4[2])]
    return (
      a === 127 ||
      a === 10 ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127)
    )
  }
  if (host.includes(":")) {
    if (host === "::1") return true
    const first = Number.parseInt(host.split(":")[0] ?? "", 16)
    return (first & 0xfe00) === 0xfc00
  }
  // A single-label hostname can only resolve inside the operator's network.
  return !host.includes(".")
}

/** Mirrors the BFF create-URL rule (`valid_create_url` in the contracts). */
function isValidCreateUrl(value: string): boolean {
  if (value.includes("#") || /[\s\u0000-\u001f\u007f]/.test(value)) return false
  const schemeEnd = value.indexOf("://")
  if (schemeEnd === -1) return false
  const scheme = value.slice(0, schemeEnd)
  if (scheme !== "http" && scheme !== "https") return false
  const authority = value.slice(schemeEnd + 3).split(/[/\?]/)[0] ?? ""
  if (authority.length === 0 || authority.includes("@")) return false
  let host = authority
  if (host.startsWith("[")) {
    const close = host.indexOf("]")
    if (close === -1) return false
    const tail = host.slice(close + 1)
    if (tail.length > 0 && !tail.startsWith(":")) return false
    if (tail.startsWith(":") && !/^\d+$/.test(tail.slice(1))) return false
    host = host.slice(1, close)
  } else {
    const colon = host.indexOf(":")
    if (colon !== -1) {
      if (!/^\d+$/.test(host.slice(colon + 1))) return false
      host = host.slice(0, colon)
    }
  }
  if (
    host.length === 0 ||
    host.startsWith(".") ||
    host.endsWith(".") ||
    !/^[A-Za-z0-9._:-]+$/.test(host)
  ) {
    return false
  }
  let parsed: URL
  try {
    parsed = new URL(value)
  } catch {
    return false
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false
  if (parsed.username.length > 0 || parsed.password.length > 0) return false
  if (parsed.hostname.length === 0) return false
  if (parsed.protocol === "https:") return true
  return isLoopbackOrLanHost(parsed.hostname)
}

/**
 * Client-side mirror of the BFF create rules, so the dialog can mark the
 * field at fault inline. The server stays authoritative: a rejected submit
 * still maps to a fixed message, never to upstream wording.
 */
export function validateAddServer(draft: AddServerDraft): AddServerErrors {
  const errors: AddServerErrors = {}
  const name = draft.name.trim()
  if (name.length === 0) {
    errors.name = "apps.add.nameRequired"
  } else if (name.includes("__")) {
    errors.name = "apps.add.nameDoubleUnderscore"
  } else if (GOOGLE_SIDECAR_NAMES.has(name)) {
    // Reserved host-owned sidecar names (#87): a user row with this name
    // would render non-removable with the host-owner note — a zombie row.
    errors.name = "apps.add.nameReserved"
  } else if (name.length > 64 || !NAME_PATTERN.test(name)) {
    errors.name = "apps.add.nameInvalid"
  }
  if (draft.description.trim().length > 512) {
    errors.description = "apps.add.descriptionTooLong"
  }
  const url = draft.url.trim()
  if (url.length === 0) {
    errors.url = "apps.add.urlRequired"
  } else if (url.length > 2048 || !isValidCreateUrl(url)) {
    errors.url = "apps.add.urlInvalid"
  }
  if (draft.authMode === "header") {
    const headerName = draft.headerName.trim()
    if (headerName.length === 0) {
      errors.headerName = "apps.add.headerNameRequired"
    } else if (headerName.length > 128 || !HEADER_NAME_PATTERN.test(headerName)) {
      errors.headerName = "apps.add.headerNameInvalid"
    }
  }
  if (draft.authMode !== "none") {
    if (draft.authValue.length === 0) {
      errors.authValue = "apps.add.authValueRequired"
    } else if (draft.authValue.length > 4096) {
      errors.authValue = "apps.add.authValueTooLong"
    } else if (/[\u0000-\u001f\u007f-\u009f]/.test(draft.authValue)) {
      errors.authValue = "apps.add.authValueInvalid"
    }
  }
  return errors
}

/** Builds the one create request the BFF accepts from a validated draft. */
export function buildCreateRequest(draft: AddServerDraft): CreateMcpServerRequest {
  const description = draft.description.trim()
  return {
    name: draft.name.trim(),
    ...(description.length > 0 ? { description } : {}),
    transport: "url",
    url: draft.url.trim(),
    auth:
      draft.authMode === "bearer"
        ? { kind: "bearer", value: draft.authValue }
        : draft.authMode === "header"
          ? { kind: "header", name: draft.headerName.trim(), value: draft.authValue }
          : { kind: "none" },
  }
}
