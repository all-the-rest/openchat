/**
 * Web Push surface shared by the BFF and the web client (#76).
 *
 * The payload is intentionally tiny: an event kind, a same-origin path and a
 * collapse tag. No prompt, message, output, permission detail or account email
 * ever crosses this boundary — the service worker renders a generic localized
 * title from the kind alone.
 */
import { z } from "zod"

/** The five notifiable outcomes. A kind is all a notification title needs. */
export const PUSH_KINDS = [
  "turn.finished",
  "turn.failed",
  "automation.finished",
  "automation.failed",
  "permission.requested",
] as const
export type PushKind = (typeof PUSH_KINDS)[number]

export function isPushKind(value: unknown): value is PushKind {
  return typeof value === "string" && (PUSH_KINDS as readonly string[]).includes(value)
}

/** Server-side category preferences; the master switch gates all of them. */
export const PUSH_CATEGORIES = ["turns", "automations", "permissions"] as const
export type PushCategory = (typeof PUSH_CATEGORIES)[number]

export interface PushPreferences {
  enabled: boolean
  turns: boolean
  automations: boolean
  permissions: boolean
}

/** Off by default: push is opt-in and never prompts on page load. */
export const DEFAULT_PUSH_PREFERENCES: PushPreferences = {
  enabled: false,
  turns: true,
  automations: true,
  permissions: true,
}

export interface PushPayload {
  kind: PushKind
  /** Same-origin path the service worker focuses or opens on click. */
  url: string
  /** Stable collapse id; also used as the web-push topic and notification tag. */
  tag: string
}

export const pushSubscriptionSchema = z
  .object({
    endpoint: z
      .string()
      .url()
      .max(2048)
      .refine((value) => {
        try {
          const url = new URL(value)
          return url.protocol === "https:" && !url.username && !url.password && !url.hash
        } catch {
          return false
        }
      }, "endpoint must be an https URL"),
    keys: z
      .object({
        p256dh: z.string().regex(/^[A-Za-z0-9_-]{1,256}$/),
        auth: z.string().regex(/^[A-Za-z0-9_-]{1,256}$/),
      })
      .strict(),
  })
  .strict()

export type PushSubscriptionInput = z.infer<typeof pushSubscriptionSchema>

/** One stored device. `userId` reserves the record for #94 account mapping. */
export interface PushSubscriptionRecord extends PushSubscriptionInput {
  userId: string
  createdAt: string
  updatedAt: string
}

export const pushDeleteSchema = z
  .object({ endpoint: z.string().min(1).max(2048) })
  .strict()

export const pushPreferencesSchema = z
  .object({
    enabled: z.boolean(),
    turns: z.boolean(),
    automations: z.boolean(),
    permissions: z.boolean(),
  })
  .strict()

export interface PushPublicKeyResponse {
  publicKey: string
}
