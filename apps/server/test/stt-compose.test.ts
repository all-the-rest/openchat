import { execFileSync } from "node:child_process"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { service } from "./hans-compose-fixtures"

/**
 * The BFF's STT_URL interpolation is the switch between server dictation and
 * the browser-only on-device model: `${STT_URL-default}` (no colon) keeps the
 * stt sidecar only while the variable is unset, so an explicit empty value
 * disables server dictation. Compose itself evaluates the expression (CLI
 * only, no daemon) in a throwaway project directory, so the checkout's
 * `.env` cannot leak into the result.
 */
function interpolateSttUrl(expression: string, sttUrl?: string): string {
  const dir = mkdtempSync(join(tmpdir(), "openchat-stt-url-"))
  try {
    const env: NodeJS.ProcessEnv = { ...process.env }
    if (sttUrl === undefined) delete env.STT_URL
    else env.STT_URL = sttUrl
    const rendered = execFileSync(
      "docker",
      ["compose", "-f", "-", "config", "--format", "json"],
      {
        cwd: dir,
        env,
        encoding: "utf8",
        input: `services:\n  probe:\n    image: busybox\n    environment:\n      STT_URL: ${expression}\n`,
      },
    )
    const config = JSON.parse(rendered) as {
      services: { probe: { environment: Record<string, string> } }
    }
    const value = config.services.probe.environment.STT_URL
    if (value === undefined) throw new Error("compose rendered no STT_URL")
    return value
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

describe("STT_URL interpolation (issue #88)", () => {
  it("makes server dictation opt-in: unset keeps the sidecar, empty disables it", () => {
    const expression = /STT_URL: (\$\{STT_URL[^}]*\})/.exec(service("bff"))?.[1]
    if (expression === undefined) throw new Error("bff sets STT_URL from the environment")
    expect(expression).toBe("${STT_URL-http://stt:8090/v1}")
    // The no-colon form matters: `${STT_URL:-…}` would also replace an
    // explicit empty value and re-enable the sidecar behind the owner's back.
    expect(interpolateSttUrl(expression, undefined)).toBe("http://stt:8090/v1")
    expect(interpolateSttUrl(expression, "")).toBe("")
    expect(interpolateSttUrl(expression, "http://whisper:9000/v1")).toBe(
      "http://whisper:9000/v1",
    )
  })
})
