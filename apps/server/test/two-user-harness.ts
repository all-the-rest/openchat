import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { EventEnvelope } from "@openchat/contracts"
import { BackendError, FakeBackend, currentHansUser } from "@openchat/opencode"
import type { ChatBackend } from "@openchat/opencode"
import { createApp } from "../src/app"
import {
  TEST_ADMIN_EMAIL,
  TEST_PASSWORD_HASH,
  login,
  makeConfig,
  testAccountStore,
} from "./helpers"

/**
 * Shared setup for the two-user isolation tests (#94).
 *
 * Both accounts log in for real, and every request runs through the normal
 * auth middleware and route stack. The host behind the app is the fake
 * backend, not Hans: the fake has one shared store and a global event fan-out,
 * so `ownedHost` stands in for Hans' documented ownership filter and
 * `bucketedEvents` for its per-owner event bus. That proves the BFF half -
 * principal propagation plus every store and route the BFF owns itself - not
 * Hans' internal isolation, whose acceptance run needs a deployed Hans.
 */
export const MEMBER_EMAIL = "member@localhost"
export const PASSWORD = "secret-password"

const dirs: string[] = []
const servers: Array<{ stop(): void }> = []

export function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  dirs.push(dir)
  return dir
}

/** Registers an app whose hubs and timers must stop when the test ends. */
export function keepServer(server: { stop(): void }): void {
  servers.push(server)
}

/** Removes every temp directory and stops every app made since the last call. */
export function cleanupTwoUserHarness(): void {
  for (const server of servers.splice(0)) server.stop()
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
}

export async function until(predicate: () => boolean, ms = 2000): Promise<void> {
  const deadline = Date.now() + ms
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error("timed out")
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}

export interface HostCall {
  method: string
  principal: string
}

/**
 * Stand-in for Hans' ownership filter over the shared fake store.
 *
 * The fake host keeps one session/schedule store, so on its own it cannot
 * answer "can B see A's chat?". This wrapper adds the documented Hans contract
 * - rows belong to the principal that created them and a foreign id answers
 * `not_found` - and records the principal of every host call. A BFF that
 * failed to propagate the caller's identity would fail these assertions, but
 * the wrapper is a test double: real-Hans isolation is Hans' own tested
 * contract (Hans `docs/privacy.md`), not proven here.
 */
export function ownedHost(fake: FakeBackend): { backend: ChatBackend; calls: HostCall[] } {
  const sessions = new Map<string, string>()
  const schedules = new Map<string, string>()
  const calls: HostCall[] = []
  const who = (): string => currentHansUser() ?? ""
  const requireOwner = (owners: Map<string, string>, id: string): void => {
    const owner = owners.get(id)
    if (owner !== undefined && owner !== who()) {
      throw new BackendError("not_found", "Not found")
    }
  }

  const backend = new Proxy(fake, {
    get(target, property) {
      const value = Reflect.get(target, property, target)
      if (typeof value !== "function") return value
      const method = String(property)
      return (...args: unknown[]) => {
        calls.push({ method, principal: who() })
        if (method === "listSessions") {
          return (async () => {
            const list = await target.listSessions()
            for (const session of list) {
              if (!sessions.has(session.id)) sessions.set(session.id, who())
            }
            return list.filter((session) => sessions.get(session.id) === who())
          })()
        }
        if (method === "createSession") {
          return (async () => {
            const created = await target.createSession(
              args[0] as Parameters<ChatBackend["createSession"]>[0],
            )
            sessions.set(created.id, who())
            return created
          })()
        }
        if (method === "createSchedule") {
          const input = args[0] as Parameters<ChatBackend["createSchedule"]>[0]
          requireOwner(sessions, input.sessionID)
          return (async () => {
            const row = await target.createSchedule(input)
            schedules.set(row.id, who())
            return row
          })()
        }
        if (typeof args[0] === "string") {
          requireOwner(sessions, args[0])
          requireOwner(schedules, args[0])
        }
        return (value as (...a: unknown[]) => unknown).apply(target, args)
      }
    },
  }) as ChatBackend

  return { backend, calls }
}

export interface TwoUserServer {
  app: ReturnType<typeof createApp>
  config: ReturnType<typeof makeConfig>
  accounts: ReturnType<typeof testAccountStore>
  fake: FakeBackend
  host?: { calls: HostCall[] }
  adminCookie: string
  memberCookie: string
  adminID: string
  memberID: string
}

/** One app, two logged-in accounts, and the shared fake host behind it. */
export async function twoUserServer(options: { owned?: boolean } = {}): Promise<TwoUserServer> {
  const dir = tempDir("openchat-two-user-")
  const config = makeConfig({ WORKSPACE_DIR: dir })
  const fake = new FakeBackend({ workspace: dir, delayMs: 0 })
  const accounts = testAccountStore()
  accounts.createUser({ email: MEMBER_EMAIL, passwordHash: TEST_PASSWORD_HASH, role: "user" })
  const owned = options.owned ? ownedHost(fake) : undefined
  const app = createApp({
    config,
    backend: owned?.backend ?? fake,
    accountStore: accounts,
  })
  keepServer(app)
  const adminID = accounts.findByEmail(TEST_ADMIN_EMAIL)?.id ?? ""
  const memberID = accounts.findByEmail(MEMBER_EMAIL)?.id ?? ""
  return {
    app,
    config,
    accounts,
    fake,
    host: owned,
    adminCookie: await login({ app, config }),
    memberCookie: await login({ app, config }, PASSWORD, MEMBER_EMAIL),
    adminID,
    memberID,
  }
}

export function headers(cookie: string): Record<string, string> {
  return { cookie, "content-type": "application/json" }
}

export function envelope(id: string): EventEnvelope {
  return { id, created: 1, type: "test.event", data: {} }
}

/**
 * Event source bucketed by the caller's principal, like Hans' per-owner bus:
 * a subscription only sees events pushed to the identity it opened under.
 */
export function bucketedEvents(): {
  backend: ChatBackend
  push(principal: string, event: EventEnvelope): void
  subscribed: string[]
} {
  const listeners = new Map<string, Set<(event: EventEnvelope) => void>>()
  const subscribed: string[] = []
  const backend = {
    subscribe(signal?: AbortSignal): AsyncIterable<EventEnvelope> {
      const principal = currentHansUser() ?? ""
      subscribed.push(principal)
      return {
        [Symbol.asyncIterator]: () => {
          const queue: EventEnvelope[] = []
          let wake: ((result: IteratorResult<EventEnvelope>) => void) | undefined
          let done = signal?.aborted ?? false
          const finish = (): void => {
            done = true
            const parked = wake
            wake = undefined
            parked?.({ value: undefined, done: true })
          }
          const listener = (event: EventEnvelope): void => {
            if (done) return
            const parked = wake
            if (parked !== undefined) {
              wake = undefined
              parked({ value: event, done: false })
              return
            }
            queue.push(event)
          }
          let bucket = listeners.get(principal)
          if (bucket === undefined) {
            bucket = new Set()
            listeners.set(principal, bucket)
          }
          bucket.add(listener)
          signal?.addEventListener("abort", () => {
            bucket.delete(listener)
            finish()
          }, { once: true })
          return {
            next: (): Promise<IteratorResult<EventEnvelope>> => {
              const event = queue.shift()
              if (event !== undefined) return Promise.resolve({ value: event, done: false })
              if (done) return Promise.resolve({ value: undefined, done: true })
              return new Promise((resolve) => {
                wake = resolve
              })
            },
            return: async (): Promise<IteratorResult<EventEnvelope>> => {
              bucket.delete(listener)
              finish()
              return { value: undefined, done: true }
            },
          }
        },
      }
    },
  } as unknown as ChatBackend

  return {
    backend,
    subscribed,
    push(principal, event) {
      for (const listener of listeners.get(principal) ?? []) listener(event)
    },
  }
}

/** One SSE data frame from the route, with a deadline so a lost event fails. */
export async function nextEvent(
  reader: ReadableStreamDefaultReader<Uint8Array>,
): Promise<EventEnvelope> {
  const decoder = new TextDecoder()
  const read = async (): Promise<EventEnvelope> => {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) throw new Error("event stream ended")
      const line = decoder
        .decode(value)
        .split("\n")
        .find((entry) => entry.startsWith("data: "))
      if (line !== undefined) return JSON.parse(line.slice(6)) as EventEnvelope
    }
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("no event within the deadline")), 2000)
  })
  try {
    return await Promise.race([read(), deadline])
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}
