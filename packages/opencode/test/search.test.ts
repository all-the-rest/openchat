import { describe, expect, it } from "vitest"
import { EVENT } from "@openchat/contracts"
import type { SearchSource } from "@openchat/contracts"
import { FakeBackend } from "../src"

const ALL: SearchSource[] = ["chats", "workspace", "web", "apps"]

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timed out after ${ms}ms`)), ms)
    promise.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (error: unknown) => {
        clearTimeout(timer)
        reject(error)
      },
    )
  })
}

/** Prompts and waits until the run is terminal, so message text is stored. */
async function promptAndWait(backend: FakeBackend, sessionID: string, text: string): Promise<void> {
  const controller = new AbortController()
  const done = (async () => {
    for await (const event of backend.subscribe(controller.signal)) {
      if (
        event.type === EVENT.executionSucceeded ||
        event.type === EVENT.executionFailed ||
        event.type === EVENT.interrupted
      ) {
        controller.abort()
        return
      }
    }
  })()
  await backend.prompt(sessionID, { text })
  await withTimeout(done, 2000)
}

describe("fake search", () => {
  it("finds a chat by title and a message by its text", async () => {
    const backend = new FakeBackend({ delayMs: 0, workspace: "/workspace" })
    const session = await backend.createSession({ title: "Alpha planning", directory: "/workspace" })
    await promptAndWait(backend, session.id, "Let us talk about beta today")

    const byTitle = await backend.search({ query: "alpha", sources: ["chats"], limit: 10 })
    expect(byTitle.hits).toContainEqual({
      source: "chats",
      id: `chat-${session.id}`,
      title: "Alpha planning",
      sessionID: session.id,
    })

    const byText = await backend.search({ query: "beta", sources: ["chats"], limit: 10 })
    const messageHit = byText.hits.find((hit) => hit.messageID !== undefined)
    expect(messageHit).toMatchObject({
      source: "chats",
      title: "Alpha planning",
      sessionID: session.id,
    })
    expect(messageHit?.snippet).toContain("beta")
  })

  it("groups workspace, web and app hits with their source fields", async () => {
    const backend = new FakeBackend({ delayMs: 0 })

    const workspace = await backend.search({ query: "product-scope", sources: ["workspace"], limit: 10 })
    expect(workspace.hits[0]).toMatchObject({
      source: "workspace",
      title: "docs/spec/01-product-scope.md",
      path: "docs/spec/01-product-scope.md",
    })

    const web = await backend.search({ query: "opencode", sources: ["web"], limit: 10 })
    expect(web.hits.length).toBeGreaterThan(0)
    expect(web.hits[0]).toMatchObject({ source: "web", provider: "fake" })
    expect(web.hits[0]?.url).toMatch(/^https:\/\/example\.test\//)

    const apps = await backend.search({ query: "github", sources: ["apps"], limit: 10 })
    expect(apps.hits).toEqual([
      {
        source: "apps",
        id: "app-server-github",
        title: "GitHub",
        snippet: "Issues, pull requests and repository search.",
        app: "github",
        appKind: "server",
        status: "needs_auth",
      },
    ])
  })

  it("queries only the requested sources and caps every group", async () => {
    const backend = new FakeBackend({ delayMs: 0 })
    await backend.createSession({ title: "One", directory: "/workspace" })
    await backend.createSession({ title: "Two", directory: "/workspace" })

    const appsOnly = await backend.search({ query: "e", sources: ["apps"], limit: 10 })
    expect(new Set(appsOnly.hits.map((hit) => hit.source))).toEqual(new Set(["apps"]))

    const capped = await backend.search({ query: "e", sources: ALL, limit: 1 })
    for (const source of ALL) {
      expect(capped.hits.filter((hit) => hit.source === source).length).toBeLessThanOrEqual(1)
    }
  })

  it("reports a disabled source without searching it", async () => {
    const backend = new FakeBackend({ delayMs: 0, disabledSources: ["web"] })
    const outcome = await backend.search({ query: "opencode", sources: ALL, limit: 10 })

    expect(outcome.available).toEqual(["chats", "workspace", "apps"])
    expect(outcome.hits.some((hit) => hit.source === "web")).toBe(false)
    expect(outcome.failed).toEqual([])
  })

  it("isolates a failing source from the others", async () => {
    const backend = new FakeBackend({ delayMs: 0, failingSources: ["workspace"] })
    const outcome = await backend.search({ query: "opencode", sources: ALL, limit: 10 })

    expect(outcome.failed).toEqual(["workspace"])
    expect(outcome.hits.some((hit) => hit.source === "workspace")).toBe(false)
    expect(outcome.hits.some((hit) => hit.source === "web")).toBe(true)
  })
})

