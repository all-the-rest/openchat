import { describe, expect, it } from "vitest"
import type { ChatBackend, HansProvisionedAccount, HansReconcileSummary } from "@openchat/opencode"
import { loadEnv } from "../src/env"
import type { AccountStore } from "../src/account-store"
import {
  ACCOUNT_RECONCILE_INTERVAL_MS,
  createAccountReconcile,
  hansSyncUser,
} from "../src/account-reconcile"

/**
 * Wiring decision for the runtime account mirror (#205): it stays off without
 * the forwarded SSO header (the sync user is not a Hans admin then) and runs
 * as HANS_SYNC_USER, serialized, over a fresh account snapshot.
 */

const CREDENTIALS = { OPENCHAT_PASSWORD: "dev-password", HANS_PASSWORD: "service-password" }
const SUMMARY: HansReconcileSummary = {
  created: 1,
  updated: 2,
  disabled: 0,
  deleted: 0,
  kept: 0,
  failed: 0,
}

function backend(calls: Array<[HansProvisionedAccount[], string]> = []): ChatBackend {
  return {
    provisionAccount: async () => {},
    reconcileAccounts: async (accounts: HansProvisionedAccount[], syncUser: string) => {
      calls.push([accounts, syncUser])
      return SUMMARY
    },
  } as unknown as ChatBackend
}

function store(users: Array<{ id: string; role: "super-admin" | "admin" | "user"; disabledAt?: string }>): AccountStore {
  return { users: () => users } as unknown as AccountStore
}

describe("Hans account mirror wiring", () => {
  it("stays off without the forwarded header", () => {
    const config = loadEnv({
      source: { ...CREDENTIALS, BACKEND_MODE: "hans" },
      warn: () => {},
    })
    expect(hansSyncUser(config, backend())).toBeUndefined()
  })

  it("stays off when the adapter cannot reconcile or the mode is fake", () => {
    const config = loadEnv({
      source: {
        ...CREDENTIALS,
        BACKEND_MODE: "hans",
        HANS_SSO_HEADER: "X-OpenChat-User",
      },
      warn: () => {},
    })
    expect(hansSyncUser(config, {} as ChatBackend)).toBeUndefined()
    const fake = loadEnv({
      source: { ...CREDENTIALS, BACKEND_MODE: "fake", HANS_SSO_HEADER: "X-OpenChat-User" },
      warn: () => {},
    })
    expect(hansSyncUser(fake, backend())).toBeUndefined()
  })

  it("passes the configured sync user", () => {
    const config = loadEnv({
      source: {
        ...CREDENTIALS,
        BACKEND_MODE: "hans",
        HANS_SSO_HEADER: "X-OpenChat-User",
        HANS_SYNC_USER: "mirror-bot",
      },
      warn: () => {},
    })
    expect(hansSyncUser(config, backend())).toBe("mirror-bot")
    const defaults = loadEnv({
      source: { ...CREDENTIALS, BACKEND_MODE: "hans", HANS_SSO_HEADER: "X-OpenChat-User" },
      warn: () => {},
    })
    expect(hansSyncUser(defaults, backend())).toBe("openchat-sync")
  })

  it("snapshots the store and runs as the sync user", async () => {
    const calls: Array<[HansProvisionedAccount[], string]> = []
    const reconcile = createAccountReconcile({
      accounts: store([
        { id: "u_alpha12345678", role: "super-admin" },
        { id: "u_beta123456789", role: "user", disabledAt: "2026-12-21T00:00:00Z" },
      ]),
      backend: backend(calls),
      syncUser: "openchat-sync",
      log: () => {},
    })
    await reconcile()
    expect(calls).toEqual([
      [
        [
          { id: "u_alpha12345678", role: "super-admin", disabled: false },
          { id: "u_beta123456789", role: "user", disabled: true },
        ],
        "openchat-sync",
      ],
    ])
  })

  it("serializes runs and keeps a failure out of the caller", async () => {
    const order: string[] = []
    let release: () => void = () => {}
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    let first = true
    const reconcile = createAccountReconcile({
      accounts: store([]),
      backend: {
        reconcileAccounts: async () => {
          order.push(first ? "start-1" : "start-2")
          if (first) {
            first = false
            await gate
            order.push("end-1")
            throw new Error("boom")
          }
          order.push("end-2")
          return SUMMARY
        },
      } as unknown as ChatBackend,
      syncUser: "openchat-sync",
      log: () => {},
      warn: (message) => order.push(message),
    })
    const one = reconcile()
    const two = reconcile()
    release()
    await Promise.all([one, two])
    expect(order).toEqual([
      "start-1",
      "end-1",
      "Hans account mirror failed; the next run retries",
      "start-2",
      "end-2",
    ])
  })

  it("keeps an hourly cadence", () => {
    expect(ACCOUNT_RECONCILE_INTERVAL_MS).toBe(60 * 60 * 1000)
  })
})
