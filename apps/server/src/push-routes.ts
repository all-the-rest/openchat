/**
 * Push routes (#76). Every route is behind the shared `/api/*` auth guard; the
 * handlers also refuse a missing principal so a direct registration cannot
 * create an anonymous subscription.
 */
import type { Hono } from "hono"
import {
  pushDeleteSchema,
  pushPreferencesSchema,
  pushSubscriptionSchema,
} from "@openchat/contracts"
import type { AppEnv } from "./app"
import type { VapidEnv } from "./env-vapid"
import {
  BODY_TOO_LARGE,
  INVALID_JSON,
  invalidMessage,
  jsonError,
  payloadTooLarge,
  readJson,
} from "./http"
import type { PushStore } from "./push-store"

/**
 * Fake-mode only. A validly shaped base64url string lets browser push APIs be
 * stubbed in E2E without a real VAPID pair; it is never used to send and is not
 * a secret.
 */
export const FAKE_VAPID_PUBLIC_KEY = Buffer.alloc(65, 4).toString("base64url")

export interface PushRouteDeps {
  store: PushStore
  vapid: VapidEnv
  fakeMode: boolean
}

export function pushPublicKey(deps: PushRouteDeps): string {
  return deps.vapid.VAPID_PUBLIC_KEY || (deps.fakeMode ? FAKE_VAPID_PUBLIC_KEY : "")
}

export function registerPushRoutes(app: Hono<AppEnv>, deps: PushRouteDeps): void {
  const { store } = deps

  app.get("/api/push/vapid-public-key", (c) =>
    c.json({ publicKey: pushPublicKey(deps) }),
  )

  app.post("/api/push/subscriptions", async (c) => {
    const user = c.get("user")
    if (!user) return jsonError(c, 401, "unauthorized", "Authentication required")
    const body = await readJson(c)
    if (body === BODY_TOO_LARGE) return payloadTooLarge(c)
    if (body === INVALID_JSON) {
      return jsonError(c, 400, "invalid_request", "Invalid JSON body")
    }
    const parsed = pushSubscriptionSchema.safeParse(body)
    if (!parsed.success) {
      return jsonError(c, 400, "invalid_request", invalidMessage(parsed.error))
    }
    if (!pushPublicKey(deps)) {
      // 501 is valid but outside `jsonError`'s union; build the same body.
      return c.json(
        { error: { code: "unsupported", message: "Push notifications are not configured" } },
        501,
      )
    }
    const record = store.upsert(user, parsed.data)
    c.header("Cache-Control", "no-store")
    return c.json({ ok: true, endpoint: record.endpoint }, 201)
  })

  app.delete("/api/push/subscriptions", async (c) => {
    const user = c.get("user")
    if (!user) return jsonError(c, 401, "unauthorized", "Authentication required")
    const body = await readJson(c)
    if (body === BODY_TOO_LARGE) return payloadTooLarge(c)
    if (body === INVALID_JSON) {
      return jsonError(c, 400, "invalid_request", "Invalid JSON body")
    }
    const parsed = pushDeleteSchema.safeParse(body)
    if (!parsed.success) {
      return jsonError(c, 400, "invalid_request", invalidMessage(parsed.error))
    }
    store.remove(user, parsed.data.endpoint)
    c.header("Cache-Control", "no-store")
    return c.json({ ok: true })
  })

  app.get("/api/push/preferences", (c) => {
    const user = c.get("user")
    if (!user) return jsonError(c, 401, "unauthorized", "Authentication required")
    c.header("Cache-Control", "no-store")
    return c.json(store.getPreferences(user))
  })

  app.put("/api/push/preferences", async (c) => {
    const user = c.get("user")
    if (!user) return jsonError(c, 401, "unauthorized", "Authentication required")
    const body = await readJson(c)
    if (body === BODY_TOO_LARGE) return payloadTooLarge(c)
    if (body === INVALID_JSON) {
      return jsonError(c, 400, "invalid_request", "Invalid JSON body")
    }
    const parsed = pushPreferencesSchema.safeParse(body)
    if (!parsed.success) {
      return jsonError(c, 400, "invalid_request", invalidMessage(parsed.error))
    }
    c.header("Cache-Control", "no-store")
    return c.json(store.setPreferences(user, parsed.data))
  })
}
