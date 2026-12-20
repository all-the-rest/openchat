import { createECDH, randomBytes } from "node:crypto"
import { describe, expect, it, vi } from "vitest"
import { generateVAPIDKeys } from "web-push"
import type { PushSubscriptionRecord } from "@openchat/contracts"
import {
  buildPushPayload,
  createFakeSender,
  createWebPushSender,
  isGoneStatus,
  pinnedLookup,
  pushTag,
  PUSH_TTL_SECONDS,
  withDeadline,
} from "../src/push-sender"

const subscription: PushSubscriptionRecord = {
  userId: "owner",
  endpoint: "https://push.test/a",
  keys: { p256dh: "p", auth: "a" },
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
}

describe("push payload", () => {
  it("contains only kind, url and tag", () => {
    const payload = buildPushPayload("turn.finished", "/c/ses_1", "ses_1:msg_1")
    expect(Object.keys(payload).sort()).toEqual(["kind", "tag", "url"])
    expect(payload.kind).toBe("turn.finished")
    expect(payload.url).toBe("/c/ses_1")
    expect(JSON.stringify(payload)).not.toContain("secret")
  })

  it("uses a stable bounded tag and collapses absolute paths to root", () => {
    expect(pushTag("turn.finished", "ses_1:msg_1")).toBe(pushTag("turn.finished", "ses_1:msg_1"))
    expect(pushTag("turn.finished", "ses_1:msg_1").length).toBeLessThanOrEqual(32)
    expect(buildPushPayload("turn.finished", "https://evil.test/x", "id").url).toBe("/")
    expect(buildPushPayload("turn.finished", "/c/ses_1?q=secret", "id").url).toBe("/")
  })
})

describe("pinned transport lookup", () => {
  it("answers with the validated address instead of resolving again", () => {
    const lookup = pinnedLookup("10.0.0.5")
    const one = vi.fn()
    lookup("rebind.test", { all: false }, one)
    expect(one).toHaveBeenCalledWith(null, "10.0.0.5", 4)
    const all = vi.fn()
    lookup("rebind.test", { all: true }, all)
    expect(all).toHaveBeenCalledWith(null, [{ address: "10.0.0.5", family: 4 }])
  })
})

describe("delivery deadline", () => {
  it("bounds the whole delivery, not each address", async () => {
    await expect(withDeadline(Promise.resolve("ok"), Date.now() + 1_000)).resolves.toBe("ok")
    // A never-settling lookup or socket loses to the shared deadline.
    await expect(withDeadline(new Promise(() => {}), Date.now() + 10)).rejects.toThrow(
      /deadline/,
    )
    // An already-expired budget rejects without starting anything.
    await expect(withDeadline(new Promise(() => {}), Date.now() - 1)).rejects.toThrow(
      /deadline/,
    )
  })
})

describe("fake push sender", () => {
  it("records minimal deliveries with TTL and topic and never uses the network", async () => {
    const sender = createFakeSender()
    const payload = buildPushPayload("automation.failed", "/tasks", "aut_1:1")
    const result = await sender.send(subscription, payload)
    expect(result).toEqual({ status: 201, gone: false })
    expect(sender.sent).toEqual([{
      userId: "owner",
      endpoint: subscription.endpoint,
      payload,
      TTL: PUSH_TTL_SECONDS,
      topic: payload.tag,
    }])
  })

  it.each([404, 410])("reports status %i as gone", async (status) => {
    const sender = createFakeSender()
    sender.statuses.set(subscription.endpoint, status)
    expect(isGoneStatus(status)).toBe(true)
    expect(await sender.send(subscription, buildPushPayload("turn.failed", "/c/ses_1", "id")))
      .toEqual({ status, gone: true })
  })

  it("throws on other upstream errors", async () => {
    const sender = createFakeSender()
    sender.statuses.set(subscription.endpoint, 500)
    await expect(sender.send(subscription, buildPushPayload("turn.failed", "/c/ses_1", "id")))
      .rejects.toThrow("500")
  })
})

describe("web-push sender construction", () => {
  it("sanitizes invalid VAPID configuration without echoing key material", () => {
    const secret = "super-secret-private-value"
    let message = ""
    try {
      createWebPushSender({
        VAPID_SUBJECT: "mailto:owner@example.test",
        VAPID_PUBLIC_KEY: "bad",
        VAPID_PRIVATE_KEY: secret,
      })
    } catch (error) {
      message = error instanceof Error ? error.message : String(error)
    }
    expect(message).toBe("VAPID configuration is invalid")
    expect(message).not.toContain(secret)
  })

  it("refuses a private push endpoint without touching the network", async () => {
    const keys = generateVAPIDKeys()
    const clientKeys = createECDH("prime256v1")
    clientKeys.generateKeys()
    const sender = createWebPushSender({
      VAPID_SUBJECT: "mailto:owner@example.test",
      VAPID_PUBLIC_KEY: keys.publicKey,
      VAPID_PRIVATE_KEY: keys.privateKey,
    })
    const result = await sender.send(
      {
        ...subscription,
        endpoint: "https://127.0.0.1:9/a",
        // Real client keys: the payload is encrypted before the guard runs.
        keys: {
          p256dh: clientKeys.getPublicKey().toString("base64url"),
          auth: randomBytes(16).toString("base64url"),
        },
      },
      buildPushPayload("turn.finished", "/c/ses_1", "id"),
    )
    expect(result).toEqual({ status: 403, gone: false })
  })
})
