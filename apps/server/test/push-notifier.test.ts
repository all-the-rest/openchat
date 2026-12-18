import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { EVENT } from "@openchat/contracts"
import type { EventEnvelope } from "@openchat/contracts"
import { afterEach, describe, expect, it, vi } from "vitest"
import { mapEventToPush, PushNotifier } from "../src/push-notifier"
import { createPushStore } from "../src/push-store"
import { createFakeSender } from "../src/push-sender"

const dirs: string[] = []
afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true })
})

const emptyEvents = { subscribe: () => (async function* () {})() }

async function harness(enabled = true) {
  const dir = await mkdtemp(join(tmpdir(), "openchat-push-notifier-"))
  dirs.push(dir)
  const store = createPushStore({ dir })
  const sender = createFakeSender()
  store.upsert("owner", {
    endpoint: "https://push.test/a",
    keys: { p256dh: "p", auth: "a" },
  })
  store.setPreferences("owner", {
    enabled, turns: true, automations: true, permissions: true,
  })
  const notifier = new PushNotifier({
    events: emptyEvents,
    principal: "owner",
    store,
    sender,
    warn: () => {},
  })
  return { store, sender, notifier }
}

function event(type: string, data: Record<string, unknown>, id = "evt_1"): EventEnvelope {
  return { id, created: 1_700_000_000_000, type, data }
}

const MERGED_ENDPOINT = "https://push.test/merged"

/** One device subscribed under both the legacy key and the merged account id. */
async function mergedHarness() {
  const dir = await mkdtemp(join(tmpdir(), "openchat-push-notifier-"))
  dirs.push(dir)
  const store = createPushStore({ dir })
  const sender = createFakeSender()
  const target = "u_admin"
  const legacy = "owner"
  const renamed = "renamed"
  for (const user of [legacy, renamed, target]) {
    store.upsert(user, { endpoint: MERGED_ENDPOINT, keys: { p256dh: "p", auth: "a" } })
    store.setPreferences(user, {
      enabled: true, turns: true, automations: true, permissions: true,
    })
  }
  const mergedPrincipal = { target, legacy: [legacy, renamed] }
  const notifier = new PushNotifier({
    events: emptyEvents,
    principal: target,
    store,
    sender,
    mergedPrincipal,
    warn: () => {},
  })
  return { store, sender, notifier, target, mergedPrincipal }
}

describe("mapEventToPush", () => {
  it("maps turn outcomes to a session path with no content", () => {
    expect(mapEventToPush(event(EVENT.executionSucceeded, {
      sessionID: "ses_1", messageID: "msg_1", text: "secret prompt",
    }))).toEqual({
      kind: "turn.finished", category: "turns", url: "/c/ses_1", id: "ses_1:msg_1",
    })
    expect(mapEventToPush(event(EVENT.executionFailed, {
      sessionID: "ses_1", messageID: "msg_1", error: "secret output",
    }))?.kind).toBe("turn.failed")
  })

  it("maps automation runs by outcome to /tasks", () => {
    expect(mapEventToPush(event(EVENT.automationRunFinished, {
      automationId: "aut_1", run: 3, outcome: "success", title: "secret title",
    }))).toEqual({
      kind: "automation.finished", category: "automations", url: "/tasks", id: "aut_1:3",
    })
    expect(mapEventToPush(event(EVENT.automationRunFinished, {
      automationId: "aut_2", outcome: "failed",
    }))?.kind).toBe("automation.failed")
  })

  it("maps a permission request from its id field", () => {
    expect(mapEventToPush(event(EVENT.permissionAsked, {
      sessionID: "ses_1", id: "per_1", tool: "secret tool", action: "secret action",
    }))).toEqual({
      kind: "permission.requested", category: "permissions", url: "/c/ses_1", id: "per_1",
    })
    // No producer emits `requestID` on `permission.asked`; do not invent one.
    expect(mapEventToPush(event(EVENT.permissionAsked, {
      sessionID: "ses_1", requestID: "per_2",
    }))).toBeNull()
  })

  it("ignores events that are not triggers", () => {
    expect(mapEventToPush(event(EVENT.textDelta, { sessionID: "ses_1" }))).toBeNull()
    expect(mapEventToPush(event(EVENT.automationRunFinished, { outcome: "success" }))).toBeNull()
  })
})

describe("PushNotifier", () => {
  it("sends a minimal payload for each category when enabled", async () => {
    const { notifier, sender } = await harness()
    notifier.handle(event(EVENT.executionSucceeded, { sessionID: "ses_1", messageID: "msg_1" }))
    notifier.handle(event(EVENT.automationRunFinished, { automationId: "aut_1", run: 1 }))
    notifier.handle(event(EVENT.permissionAsked, { sessionID: "ses_1", id: "per_1" }))
    await Promise.resolve()

    expect(sender.sent.map((entry) => entry.payload.kind)).toEqual([
      "turn.finished", "automation.finished", "permission.requested",
    ])
    for (const entry of sender.sent) {
      expect(Object.keys(entry.payload).sort()).toEqual(["kind", "tag", "url"])
    }
  })

  it("dedupes repeated event ids", async () => {
    const { notifier, sender } = await harness()
    const failed = event(EVENT.executionFailed, { sessionID: "ses_1", messageID: "msg_1" })
    notifier.handle(failed)
    notifier.handle(failed)
    notifier.handle(event(EVENT.executionFailed, { sessionID: "ses_1", messageID: "msg_1" }, "evt_2"))
    await Promise.resolve()
    expect(sender.sent).toHaveLength(1)
  })

  it("respects the master toggle and each category preference", async () => {
    const disabled = await harness(false)
    disabled.notifier.handle(event(EVENT.executionSucceeded, { sessionID: "ses_1", messageID: "m" }))
    await Promise.resolve()
    expect(disabled.sender.sent).toHaveLength(0)

    const narrowed = await harness()
    narrowed.store.setPreferences("owner", {
      enabled: true, turns: false, automations: true, permissions: false,
    })
    narrowed.notifier.handle(event(EVENT.executionSucceeded, { sessionID: "ses_1", messageID: "m" }))
    narrowed.notifier.handle(event(EVENT.permissionAsked, { sessionID: "ses_1", id: "p" }))
    narrowed.notifier.handle(event(EVENT.automationRunFinished, { automationId: "a", run: 1 }))
    await Promise.resolve()
    expect(narrowed.sender.sent.map((entry) => entry.payload.kind)).toEqual(["automation.finished"])
  })

  it("prunes an endpoint on 404/410 and warns on other failures", async () => {
    const { notifier, sender, store } = await harness()
    sender.statuses.set("https://push.test/a", 410)
    notifier.handle(event(EVENT.executionSucceeded, { sessionID: "ses_1", messageID: "m1" }))
    await Promise.resolve()
    expect(store.all()).toEqual([])

    store.upsert("owner", { endpoint: "https://push.test/a", keys: { p256dh: "p", auth: "a" } })
    sender.statuses.set("https://push.test/a", 500)
    const warn = vi.fn()
    const failing = new PushNotifier({
      events: emptyEvents,
      principal: "owner",
      store, sender, warn,
    })
    failing.handle(event(EVENT.executionFailed, { sessionID: "ses_1", messageID: "m2" }))
    await Promise.resolve()
    await Promise.resolve()
    expect(warn).toHaveBeenCalledWith("push delivery failed")
    expect(store.all()).toHaveLength(1)
  })

  it("delivers once per endpoint after the principal merge", async () => {
    const { notifier, sender } = await mergedHarness()
    notifier.handle(event(EVENT.executionSucceeded, { sessionID: "ses_1", messageID: "m" }))
    await Promise.resolve()

    expect(sender.sent).toHaveLength(1)
    // The account id is authoritative, even though every legacy key holds a row.
    expect(sender.sent[0]?.userId).toBe("u_admin")
  })

  it("delivers as the legacy principal when no merge is wired (Basic mode)", async () => {
    // Basic mode is the documented rollback: it authenticates as OPENCHAT_USER,
    // so app.ts passes no mergedPrincipal and the legacy row must deliver.
    const { notifier, sender } = await harness()
    notifier.handle(event(EVENT.executionSucceeded, { sessionID: "ses_1", messageID: "m" }))
    await Promise.resolve()

    expect(sender.sent).toHaveLength(1)
    expect(sender.sent[0]?.userId).toBe("owner")
  })

  it("stops delivery when the account disables, despite the legacy rows", async () => {
    const { notifier, sender, store, target } = await mergedHarness()
    store.setPreferences(target, {
      enabled: false, turns: true, automations: true, permissions: true,
    })
    notifier.handle(event(EVENT.executionSucceeded, { sessionID: "ses_1", messageID: "m2" }))
    await Promise.resolve()
    // The account row wins the endpoint dedupe, so its preferences decide.
    expect(sender.sent).toHaveLength(0)
  })

  it("delivers an event only to the hub principal's devices", async () => {
    const { notifier, sender, store, target } = await mergedHarness()
    // A second account with its own device: nothing on this hub may reach it.
    store.upsert("u_other", { endpoint: "https://push.test/other", keys: { p256dh: "p", auth: "a" } })
    store.setPreferences("u_other", {
      enabled: true, turns: true, automations: true, permissions: true,
    })

    notifier.handle(event(EVENT.executionSucceeded, { sessionID: "ses_1", messageID: "m" }))
    await Promise.resolve()

    expect(sender.sent.map((entry) => entry.userId)).toEqual([target])
    expect(sender.sent.map((entry) => entry.endpoint)).toEqual([MERGED_ENDPOINT])
  })

  it("does not deliver the merged family's rows on another principal's hub", async () => {
    const { store, sender, mergedPrincipal } = await mergedHarness()
    store.upsert("u_other", {
      endpoint: "https://push.test/other",
      keys: { p256dh: "p", auth: "a" },
    })
    store.setPreferences("u_other", {
      enabled: true, turns: true, automations: true, permissions: true,
    })
    const notifier = new PushNotifier({
      events: emptyEvents,
      principal: "u_other",
      store,
      sender,
      mergedPrincipal,
      warn: () => {},
    })

    notifier.handle(event(EVENT.executionSucceeded, { sessionID: "ses_1", messageID: "m" }))
    await Promise.resolve()

    // The account and its legacy keys are another user's devices.
    expect(sender.sent.map((entry) => entry.userId)).toEqual(["u_other"])
  })

  it("reconnects to the event stream after it ends", async () => {
    const dir = await mkdtemp(join(tmpdir(), "openchat-push-notifier-"))
    dirs.push(dir)
    const store = createPushStore({ dir })
    store.upsert("owner", {
      endpoint: "https://push.test/a",
      keys: { p256dh: "p", auth: "a" },
    })
    store.setPreferences("owner", {
      enabled: true, turns: true, automations: true, permissions: true,
    })
    const sender = createFakeSender()
    let subscriptions = 0
    const events = {
      subscribe: () => {
        subscriptions += 1
        return (async function* () {
          if (subscriptions === 1) {
            yield event(EVENT.executionSucceeded, { sessionID: "ses_1", messageID: "m" })
          }
        })()
      },
    }
    const notifier = new PushNotifier({ events, principal: "owner", store, sender, reconnectMs: 1 })
    notifier.start()
    for (let i = 0; i < 200 && subscriptions < 2; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 5))
    }
    notifier.stop()
    expect(subscriptions).toBeGreaterThanOrEqual(2)
    expect(sender.sent).toHaveLength(1)
  })
})
