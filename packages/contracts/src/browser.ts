/**
 * Hans browser surface contract (openchat#221, hans#154).
 *
 * OpenChat renders the server-side owner browser and sends only whitelisted
 * input; the BFF holds the Hans credentials and proxies every call. These
 * shapes are the documented subset of `docs/browser-client-protocol.md`
 * (`protocol: 1`): no page content, URL, credential or ticket ever travels in
 * an event or in the transcript.
 */
import { z } from "zod"

/** One operator attachment; `viewer` cannot drive, `controller` can. */
export type BrowserRole = "viewer" | "controller"

export interface BrowserAttachment {
  /** Hans attachment id (`att_…`); never persisted by OpenChat. */
  id: string
  role: BrowserRole
  connected: boolean
  lastSeen?: number
}

/** Attach answer; `protocol` is the negotiated client contract version. */
export interface BrowserAttachResult {
  attachmentID: string
  role: BrowserRole
  protocol: number
  seq?: number
}

/** Which side holds the in-memory control lease. */
export interface BrowserControlView {
  control: "agent" | "owner"
  leaseExpiresAt: number | null
  updatedAt?: number
}

/** Metadata of the latest frame; bytes stay on the owner-scoped frame route. */
export interface BrowserFrameMeta {
  frameID: string
  tabID: string
  width: number
  height: number
}

/** Single-use live-stream ticket, sent in the first WebSocket message. */
export interface BrowserTicket {
  ticket: string
  expiresAt: number
  attachmentID: string
}

/** The whitelisted verbs Hans accepts; anything else is refused here too. */
export const BROWSER_ACTIONS = [
  "click",
  "hover",
  "fill",
  "scroll",
  "press",
  "select",
  "focus",
] as const

export type BrowserActionName = (typeof BROWSER_ACTIONS)[number]

/** Keys that would turn a whitelisted action into arbitrary page control. */
const FORBIDDEN_ARG_KEYS = new Set([
  "url",
  "evaluate",
  "expression",
  "script",
  "cdp",
  "method",
  "params",
])

export function hasForbiddenArgKey(value: unknown, depth = 0): boolean {
  if (depth > 8) return true
  if (Array.isArray(value)) return value.some((entry) => hasForbiddenArgKey(entry, depth + 1))
  if (value === null || typeof value !== "object") return false
  return Object.entries(value as Record<string, unknown>).some(
    ([key, entry]) => FORBIDDEN_ARG_KEYS.has(key) || hasForbiddenArgKey(entry, depth + 1),
  )
}

const boundedId = z.string().min(1).max(200)

export const browserAttachSchema = z
  .object({
    surface: z.literal("browser"),
    version: z.number().int().min(1).max(100),
    capabilities: z.union([z.record(z.string(), z.unknown()), z.array(z.unknown())]).optional(),
    role: z.enum(["viewer", "controller"]).optional(),
  })
  .strict()

export type BrowserAttachRequest = z.infer<typeof browserAttachSchema>

export const browserActionSchema = z
  .object({
    attachmentID: boundedId,
    action: z.enum(BROWSER_ACTIONS),
    tabID: boundedId,
    args: z.record(z.string(), z.unknown()),
  })
  .strict()
  .refine((value) => !hasForbiddenArgKey(value.args), "Forbidden action argument")

export type BrowserActionRequest = z.infer<typeof browserActionSchema>

export const browserControlPatchSchema = z.union([
  z.object({ control: z.literal("owner") }).strict(),
  z.object({ control: z.literal("agent"), release: z.literal(true) }).strict(),
])

export type BrowserControlPatch = z.infer<typeof browserControlPatchSchema>

export const browserStreamTicketSchema = z.object({ attachmentID: boundedId }).strict()

export type BrowserStreamTicketRequest = z.infer<typeof browserStreamTicketSchema>

export const browserSigninSchema = z
  .object({
    attachmentID: boundedId,
    tabID: boundedId,
    username: z.string().max(320).optional(),
    password: z.string().min(1).max(1024),
    submit: z.boolean().optional(),
  })
  .strict()

export type BrowserSigninRequest = z.infer<typeof browserSigninSchema>

/** Largest accepted browser request body on the BFF (issue #221). */
export const BROWSER_BODY_MAX_BYTES = 4 * 1024

/** Largest frame the BFF forwards; Hans caps frames well below this. */
export const BROWSER_FRAME_MAX_BYTES = 8 * 1024 * 1024
