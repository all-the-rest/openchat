import { spawnSync } from "node:child_process"
import { readFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { describe, expect, it } from "vitest"

/**
 * The production images ship one esbuild ESM bundle without `node_modules`.
 * CJS dependencies (for example `debug` under `web-push`) call `require()` on
 * Node builtins at import time; without the `createRequire(import.meta.url)`
 * banner esbuild's `__require` shim throws `Dynamic require of "tty" is not
 * supported` and the container crash-loops before it reads its environment.
 *
 * The server bundle is executed directly: failing on the expected missing
 * `OPENCODE_PASSWORD` proves every module evaluated first without the shim
 * error. The other two entry points are pinned by the same banner text.
 */
const ROOT = resolve(import.meta.dirname, "..", "..", "..")

function packageScript(app: string): string {
  const manifest = JSON.parse(
    readFileSync(join(ROOT, "apps", app, "package.json"), "utf8"),
  ) as { scripts?: Record<string, string> }
  return manifest.scripts?.["build:image"] ?? ""
}

describe.skipIf(process.platform === "win32")("image bundles", () => {
  it("defines a real require shim for bundled CJS dependencies in every image", () => {
    for (const app of ["server", "artifact-host", "code-host"]) {
      const script = packageScript(app)
      expect(script, `${app} must bundle with esbuild`).toContain("--bundle")
      expect(script, `${app} needs the CJS require banner`).toContain(
        "createRequire as __openchatCreateRequire",
      )
      expect(script, `${app} banner must bind require`).toContain(
        "const require = __openchatCreateRequire(import.meta.url)",
      )
    }
  })

  it("server bundle loads web-push at boot without a dynamic-require crash", () => {
    const build = spawnSync("pnpm", ["--filter", "@openchat/server", "run", "build:image"], {
      cwd: ROOT,
      encoding: "utf8",
      env: { ...process.env, CI: "true" },
    })
    expect(build.status, `${build.stdout}\n${build.stderr}`).toBe(0)

    const result = spawnSync(process.execPath, [join(ROOT, "apps/server/dist/index.mjs")], {
      cwd: ROOT,
      encoding: "utf8",
      timeout: 15_000,
      env: {
        PATH: process.env.PATH ?? "",
        NODE_ENV: "production",
        BACKEND_MODE: "live",
      },
    })
    const output = `${result.stdout}${result.stderr}`

    expect(result.error, "the bundle must exit on config validation, not hang").toBeUndefined()
    expect(output).not.toContain("Dynamic require of")
    expect(output).toContain("OPENCODE_PASSWORD must be set")
  })
})
