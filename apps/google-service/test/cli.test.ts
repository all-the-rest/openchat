import { mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { parseConsentInput, runCli } from "../src/cli/main"
import { ImportTokenStore } from "../src/import/import-token"

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const INTERNAL = "internal-token-0123456789abcdef0123456789"
const REFRESH = "refresh-cli-secret-0123456789"
const NOW = 1_700_000_000_000

interface CliRun {
  code: number
  out: string[]
  err: string[]
  requests: Array<{ url: string; init: RequestInit | undefined }>
  importTokenFile: string
  pendingToken: string | null
}

async function run(options: {
  argv: string[]
  stdin?: string
  pending?: boolean
  answer?: { status: number; body: unknown }
}): Promise<CliRun> {
  const dir = mkdtempSync(join(tmpdir(), "google-cli-"))
  dirs.push(dir)
  const importTokenFile = join(dir, "data", "import-token.json")
  let pendingToken: string | null = null
  if (options.pending !== false) {
    pendingToken = (await new ImportTokenStore({ file: importTokenFile, now: () => NOW }).mint(0))
      .token
  }
  const out: string[] = []
  const err: string[] = []
  const requests: Array<{ url: string; init: RequestInit | undefined }> = []
  const code = await runCli(options.argv, {
    env: {
      GOOGLE_INTERNAL_TOKEN: INTERNAL,
      GOOGLE_IMPORT_TOKEN_FILE: importTokenFile,
      GOOGLE_INTERNAL_PORT: "9999",
    },
    readStdin: async () => options.stdin ?? "",
    stdout: (line) => out.push(line),
    stderr: (line) => err.push(line),
    now: () => NOW,
    fetch: async (url, init) => {
      requests.push({ url: String(url), init })
      const answer = options.answer ?? { status: 200, body: { ok: true } }
      if (String(url).endsWith("/internal/google/import-token") && answer.status === 200) {
        await new ImportTokenStore({ file: importTokenFile, now: () => NOW }).mint(0)
      }
      return new Response(JSON.stringify(answer.body), { status: answer.status })
    },
  })
  return { code, out, err, requests, importTokenFile, pendingToken }
}

function consentJson(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    version: 1,
    refreshToken: REFRESH,
    scopes: ["https://www.googleapis.com/auth/gmail.modify"],
    createdAt: "2026-12-18T00:00:00.000Z",
    ...overrides,
  })
}

describe("google-cli import --stdin", () => {
  it("posts exactly the refresh token with the internal and import bearers", async () => {
    const result = await run({ argv: ["import", "--stdin"], stdin: consentJson() })
    expect(result.code).toBe(0)
    expect(result.out).toEqual(["google import completed"])
    expect(result.requests).toHaveLength(1)
    const request = result.requests[0]
    expect(request?.url).toBe("http://127.0.0.1:9999/internal/google/import")
    const headers = new Headers(request?.init?.headers)
    expect(headers.get("authorization")).toBe(`Bearer ${INTERNAL}`)
    expect(headers.get("x-import-token")).toBe(result.pendingToken)
    expect(JSON.parse(String(request?.init?.body))).toEqual({ refreshToken: REFRESH })
    for (const line of [...result.out, ...result.err]) {
      expect(line).not.toContain(REFRESH)
      expect(line).not.toContain(result.pendingToken ?? "unreachable")
    }
  })

  it.each([
    ["empty stdin", ""],
    ["non-JSON", "not json"],
    ["a non-object", "[]"],
    ["a missing refresh token", JSON.stringify({ version: 1 })],
    ["a non-string refresh token", JSON.stringify({ refreshToken: 42 })],
    ["an empty refresh token", JSON.stringify({ refreshToken: "" })],
    ["a refresh token with whitespace", JSON.stringify({ refreshToken: "refresh token" })],
    ["oversized stdin", JSON.stringify({ refreshToken: REFRESH, pad: "x".repeat(64 * 1024) })],
  ])("refuses %s without a request", async (_label, stdin) => {
    const result = await run({ argv: ["import", "--stdin"], stdin })
    expect(result.code).toBe(1)
    expect(result.err).toHaveLength(1)
    expect(result.requests).toHaveLength(0)
  })

  it("refuses without a pending import token", async () => {
    const result = await run({ argv: ["import", "--stdin"], stdin: consentJson(), pending: false })
    expect(result.code).toBe(1)
    expect(result.err.join("\n")).toContain("mint-import-token")
    expect(result.requests).toHaveLength(0)
  })

  it("maps a service refusal to its fixed code without echoing a token", async () => {
    const result = await run({
      argv: ["import", "--stdin"],
      stdin: consentJson(),
      answer: { status: 401, body: { error: { code: "unauthorized" } } },
    })
    expect(result.code).toBe(1)
    expect(result.err.join("\n")).toContain("401 unauthorized")
    expect(result.err.join("\n")).not.toContain(REFRESH)
  })

  it("reports an unreachable service in one fixed line", async () => {
    const dir = mkdtempSync(join(tmpdir(), "google-cli-"))
    dirs.push(dir)
    const importTokenFile = join(dir, "data", "import-token.json")
    await new ImportTokenStore({ file: importTokenFile, now: () => NOW }).mint(0)
    const err: string[] = []
    const code = await runCli(["import", "--stdin"], {
      env: {
        GOOGLE_INTERNAL_TOKEN: INTERNAL,
        GOOGLE_IMPORT_TOKEN_FILE: importTokenFile,
      },
      readStdin: async () => consentJson(),
      stdout: () => undefined,
      stderr: (line) => err.push(line),
      fetch: async () => {
        throw new Error("ECONNREFUSED")
      },
    })
    expect(code).toBe(1)
    expect(err.join("\n")).toContain("not reachable")
    expect(err.join("\n")).not.toContain(REFRESH)
  })

  it("requires --stdin", async () => {
    const result = await run({ argv: ["import"], stdin: consentJson() })
    expect(result.code).toBe(2)
    expect(result.requests).toHaveLength(0)
  })
})

describe("google-cli mint-import-token", () => {
  it("writes the pending token file and prints no token value", async () => {
    const result = await run({ argv: ["mint-import-token"], pending: false })
    expect(result.code).toBe(0)
    expect(result.requests).toHaveLength(1)
    expect(result.requests[0]?.url).toBe("http://127.0.0.1:9999/internal/google/import-token")
    expect(new Headers(result.requests[0]?.init?.headers).get("authorization")).toBe(`Bearer ${INTERNAL}`)
    expect(result.requests[0]?.init?.body).toBe("{}")
    const pending = JSON.parse(readFileSync(result.importTokenFile, "utf8")) as { token: string }
    expect(pending.token).toMatch(/^[A-Za-z0-9_-]{43}$/)
    const printed = [...result.out, ...result.err].join("\n")
    expect(printed).not.toContain(pending.token)
    expect(printed).toContain("10 minutes")
  })

  it("reports mint failure without creating a local token", async () => {
    const result = await run({
      argv: ["mint-import-token"], pending: false,
      answer: { status: 503, body: { error: { code: "unavailable" } } },
    })
    expect(result.code).toBe(1)
    expect(result.err.join("\n")).toContain("mint failed (503)")
    expect(await new ImportTokenStore({ file: result.importTokenFile }).read()).toBeNull()
  })

  it("prints usage without secrets for help and unknown commands", async () => {
    const help = await run({ argv: ["--help"], pending: false })
    expect(help.code).toBe(0)
    expect(help.out.join("\n")).toContain("mint-import-token")
    expect(help.out.join("\n")).not.toContain("refreshToken")
    const unknown = await run({ argv: ["bogus"], pending: false })
    expect(unknown.code).toBe(2)
    expect(unknown.err.join("\n")).toContain("unknown command")
  })
})

describe("parseConsentInput", () => {
  it("keeps only the refresh token and trims it", () => {
    expect(parseConsentInput(consentJson({ refreshToken: ` ${REFRESH} ` }))).toEqual({
      refreshToken: REFRESH,
    })
    expect(parseConsentInput(consentJson({ extra: "ignored" }))).toEqual({
      refreshToken: REFRESH,
    })
  })
})
