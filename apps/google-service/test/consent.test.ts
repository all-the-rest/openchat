import { createHash } from "node:crypto"
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { GOOGLE_SCOPES, GOOGLE_TOKEN_URL } from "../src/auth/oauth"
import { runConsent, validateLoopbackRedirect } from "../src/cli/consent"
import { loadConsentClient, parseConsentArgs, runConsentCli } from "../src/cli/consent-cli"

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function tempFile(name = "token.json"): string {
  const dir = mkdtempSync(join(tmpdir(), "google-consent-"))
  dirs.push(dir)
  return join(dir, name)
}

const REFRESH = "refresh-consent-secret"
const ACCESS = "access-consent-secret"
const VERIFIER_FIELD = "code_verifier"

interface Opened {
  promise: Promise<string>
  resolve: (url: string) => void
}

function deferred(): Opened {
  let resolve!: (url: string) => void
  const promise = new Promise<string>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

interface ConsentRun {
  outFile: string
  authUrl: string
  logs: string[]
  calls: Array<{ url: string; init: RequestInit | undefined }>
  done: Promise<{ file: string; scopes: string[] }>
}

async function startConsent(
  options: { tokenAnswer?: unknown; status?: number; timeoutMs?: number } = {},
): Promise<ConsentRun> {
  const outFile = tempFile()
  const opened = deferred()
  const logs: string[] = []
  const calls: Array<{ url: string; init: RequestInit | undefined }> = []
  const done = runConsent({
    clientId: "desktop-client-id",
    clientSecret: "desktop-client-secret",
    outFile,
    fetch: async (url, init) => {
      calls.push({ url: String(url), init })
      return new Response(
        JSON.stringify(
          options.tokenAnswer ?? {
            access_token: ACCESS,
            refresh_token: REFRESH,
            expires_in: 3600,
            scope: GOOGLE_SCOPES.join(" "),
          },
        ),
        { status: options.status ?? 200 },
      )
    },
    openBrowser: (url) => opened.resolve(url),
    log: (line) => logs.push(line),
    timeoutMs: options.timeoutMs,
  })
  return { outFile, authUrl: await opened.promise, logs, calls, done }
}

function callbackUrl(authUrl: string, query: string): string {
  const redirect = new URL(authUrl).searchParams.get("redirect_uri")
  return `${redirect}?${query}`
}

describe("validateLoopbackRedirect", () => {
  it("accepts the bare loopback origin", () => {
    expect(validateLoopbackRedirect("http://127.0.0.1:41234/")).toBe("http://127.0.0.1:41234")
  })

  it.each([
    ["a wildcard IPv4 bind", "http://0.0.0.0:1234/"],
    ["a wildcard IPv6 bind", "http://[::]:1234/"],
    ["IPv6 loopback", "http://[::1]:1234/"],
    ["localhost", "http://localhost:1234/"],
    ["a foreign host", "http://chat.example.com:1234/"],
    ["https", "https://127.0.0.1:1234/"],
    ["a path", "http://127.0.0.1:1234/callback"],
    ["a query", "http://127.0.0.1:1234/?x=1"],
    ["a fragment", "http://127.0.0.1:1234/#frag"],
    ["userinfo", "http://user@127.0.0.1:1234/"],
    ["no port", "http://127.0.0.1/"],
    ["not a URL", "127.0.0.1"],
  ])("refuses %s", (_label, value) => {
    expect(() => validateLoopbackRedirect(value)).toThrow()
  })
})

describe("runConsent", () => {
  it("completes one loopback consent with PKCE and writes the token file 0600", async () => {
    const flow = await startConsent()
    const auth = new URL(flow.authUrl)
    expect(auth.searchParams.get("access_type")).toBe("offline")
    expect(auth.searchParams.get("prompt")).toBe("consent")
    expect(auth.searchParams.get("code_challenge_method")).toBe("S256")
    expect(auth.searchParams.get("scope")?.split(" ")).toEqual([...GOOGLE_SCOPES])
    const redirect = auth.searchParams.get("redirect_uri") ?? ""
    expect(new URL(redirect).hostname).toBe("127.0.0.1")
    expect(new URL(redirect).port).not.toBe("")
    const state = auth.searchParams.get("state") ?? ""
    expect(state.length).toBeGreaterThanOrEqual(43)
    const challenge = auth.searchParams.get("code_challenge") ?? ""

    const answer = await fetch(callbackUrl(flow.authUrl, `code=code-1&state=${state}`))
    expect(answer.status).toBe(200)
    const result = await flow.done
    expect(result.file).toBe(flow.outFile)
    expect(result.scopes).toEqual([...GOOGLE_SCOPES])
    expect(statSync(flow.outFile).mode & 0o777).toBe(0o600)
    const written = JSON.parse(readFileSync(flow.outFile, "utf8")) as Record<string, unknown>
    expect(written.refreshToken).toBe(REFRESH)
    expect(written.scopes).toEqual([...GOOGLE_SCOPES])

    const exchange = flow.calls.find((call) => call.url === GOOGLE_TOKEN_URL)
    const form = new URLSearchParams(String(exchange?.init?.body))
    expect(form.get("code")).toBe("code-1")
    expect(form.get("grant_type")).toBe("authorization_code")
    expect(form.get("redirect_uri")).toBe(redirect)
    const verifier = form.get(VERIFIER_FIELD) ?? ""
    expect(verifier.length).toBeGreaterThanOrEqual(43)
    expect(createHash("sha256").update(verifier, "ascii").digest("base64url")).toBe(challenge)

    for (const line of flow.logs) {
      expect(line).not.toContain(REFRESH)
      expect(line).not.toContain(ACCESS)
      expect(line).not.toContain(verifier)
    }
  })

  it("refuses a callback whose state does not match and never exchanges", async () => {
    const flow = await startConsent()
    const failure = expect(flow.done).rejects.toThrow(/state/)
    await fetch(callbackUrl(flow.authUrl, "code=code-1&state=wrong-state"))
    await failure
    expect(flow.calls).toHaveLength(0)
    expect(existsSync(flow.outFile)).toBe(false)
  })

  it("handles only the first callback request", async () => {
    const flow = await startConsent()
    const state = new URL(flow.authUrl).searchParams.get("state") ?? ""
    await fetch(callbackUrl(flow.authUrl, `code=code-1&state=${state}`))
    await fetch(callbackUrl(flow.authUrl, `code=code-2&state=${state}`)).catch(() => undefined)
    await flow.done
    expect(flow.calls).toHaveLength(1)
    expect(new URLSearchParams(String(flow.calls[0]?.init?.body)).get("code")).toBe("code-1")
  })

  it("refuses a declined consent without exchanging", async () => {
    const flow = await startConsent()
    const failure = expect(flow.done).rejects.toThrow(/declined/)
    const state = new URL(flow.authUrl).searchParams.get("state") ?? ""
    // Google sends the state on error callbacks too; the state is checked first.
    await fetch(callbackUrl(flow.authUrl, `error=access_denied&state=${state}`))
    await failure
    expect(flow.calls).toHaveLength(0)
  })

  it("refuses a grant without a refresh token and writes no file", async () => {
    const flow = await startConsent({ tokenAnswer: { access_token: ACCESS, expires_in: 3600 } })
    const failure = expect(flow.done).rejects.toThrow(/no refresh token/)
    const state = new URL(flow.authUrl).searchParams.get("state") ?? ""
    await fetch(callbackUrl(flow.authUrl, `code=code-1&state=${state}`))
    await failure
    expect(existsSync(flow.outFile)).toBe(false)
  })

  it("maps a refused exchange to a fixed error without upstream text", async () => {
    const flow = await startConsent({
      status: 400,
      tokenAnswer: { error: "invalid_grant", error_description: `bad ${REFRESH}` },
    })
    const failure: Promise<Error> = flow.done.then(
      () => new Error("expected a refusal"),
      (caught: unknown) => (caught instanceof Error ? caught : new Error(String(caught))),
    )
    const state = new URL(flow.authUrl).searchParams.get("state") ?? ""
    await fetch(callbackUrl(flow.authUrl, `code=code-1&state=${state}`))
    const error = await failure
    expect(error.message).toMatch(/refused/)
    expect(error.message).not.toContain(REFRESH)
  })

  it("times out without a callback", async () => {
    const flow = await startConsent({ timeoutMs: 100 })
    await expect(flow.done).rejects.toThrow(/timed out/)
  })

  it("refuses to overwrite an existing token file without force", async () => {
    const outFile = tempFile()
    writeFileSync(outFile, "keep")
    await expect(
      runConsent({
        clientId: "id",
        clientSecret: "secret",
        outFile,
        openBrowser: () => undefined,
        log: () => undefined,
      }),
    ).rejects.toThrow(/exists/)
    expect(readFileSync(outFile, "utf8")).toBe("keep")
  })
})

describe("consent CLI", () => {
  it("takes the Desktop client from the env pair or a client JSON, never both", () => {
    expect(
      loadConsentClient({
        GOOGLE_DESKTOP_CLIENT_ID: "id",
        GOOGLE_DESKTOP_CLIENT_SECRET: "secret",
      }),
    ).toEqual({ clientId: "id", clientSecret: "secret" })
    const file = tempFile("client.json")
    writeFileSync(file, JSON.stringify({ installed: { client_id: "file-id", client_secret: "file-secret" } }))
    expect(loadConsentClient({}, file)).toEqual({ clientId: "file-id", clientSecret: "file-secret" })
    expect(() => loadConsentClient({ GOOGLE_DESKTOP_CLIENT_ID: "id" }, file)).toThrow(/either/)
    expect(() => loadConsentClient({})).toThrow(/GOOGLE_DESKTOP_CLIENT_ID/)
    expect(() => loadConsentClient({ GOOGLE_DESKTOP_CLIENT_ID: "id" })).toThrow(/together/)
  })

  it("has no argument that could carry a token", () => {
    expect(() => parseConsentArgs(["--refresh-token", "secret"])).toThrow(/unknown argument/)
    expect(parseConsentArgs(["--out", "x.json", "--force"]).outFile).toBe("x.json")
  })

  it("prints a help text without secrets and refuses bad arguments", async () => {
    const out: string[] = []
    const err: string[] = []
    const io = {
      env: {},
      stdout: (line: string) => out.push(line),
      stderr: (line: string) => err.push(line),
    }
    expect(await runConsentCli(["--help"], io)).toBe(0)
    expect(out.join("\n")).toContain("google-consent")
    expect(out.join("\n")).not.toContain("refreshToken")
    expect(await runConsentCli(["--nope"], io)).toBe(2)
    expect(err.join("\n")).toContain("unknown argument")
  })
})
