import { createHash } from "node:crypto"
import { existsSync, readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import tailwindcss from "@tailwindcss/vite"
import type { Plugin } from "vite"
import { defineConfig } from "vitest/config"

const BFF_TARGET = process.env.OPENCHAT_BFF_TARGET ?? "http://localhost:8787"

const WEB_DIR = dirname(fileURLToPath(import.meta.url))
const DIST_DIR = join(WEB_DIR, "dist")
const SW_SOURCE = join(WEB_DIR, "public", "sw.js")

// Unlike Vite assets, wasm-bindgen's relative imports have stable filenames.
// Version the entire directory so a waiting SW cannot mix two deployments.
function nativeBundle(build: boolean) {
  const dir = join(WEB_DIR, "public", "rune")
  // The fast CI job builds the host alone; rune supplies the browser artifact.
  if (!build || !existsSync(dir)) return { path: "/rune", assets: [] }
  const hash = createHash("sha256")
  const files = readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name).slice(dir.length + 1))
    .sort()
  for (const file of files) hash.update(file).update(readFileSync(join(dir, file)))
  for (const required of ["app.js", "app_bg.wasm", "bridge.js", "dictation.js", "dictation-engine.js"]) {
    if (!files.includes(required)) throw new Error(`Missing Rune asset: ${required}`)
  }
  const path = `/rune-${hash.digest("hex").slice(0, 16)}`
  // Keep the large lazy ONNX worker graph out of shell installation.
  const assets = files.filter((file) => !file.startsWith("assets/") && /\.(js|mjs|wasm)$/.test(file))
    .map((file) => `${path}/${file}`)
  return { path, assets }
}

const PUSH_TITLE_KEYS = [
  "push.title.turn.finished",
  "push.title.turn.failed",
  "push.title.automation.finished",
  "push.title.automation.failed",
  "push.title.permission.requested",
] as const

/**
 * Generic notification titles come from the i18n catalogs, never from the push
 * payload. The checked-in sw.js carries the same strings so it stays testable;
 * the build replaces them with the compiled catalog values for en/de.
 */
function localizedPushTitles(): Record<string, Record<string, string>> {
  const output: Record<string, Record<string, string>> = {}
  for (const locale of ["en", "de"]) {
    const po = readFileSync(join(WEB_DIR, "src", "locales", locale, "messages.po"), "utf8")
    output[locale] = {}
    for (const key of PUSH_TITLE_KEYS) {
      const pattern = new RegExp(`msgid "${key.replace(/\./g, "\\.")}"\\nmsgstr "([^"]*)"`)
      const short = key.slice("push.title.".length)
      output[locale][short] = pattern.exec(po)?.[1] ?? ""
    }
  }
  return output
}

/**
 * Injects a content-derived version and the exact precache list into the
 * hand-written service worker. Hashing the build manifest means the same source
 * always produces the same version; any asset change produces a new one, which
 * is the signal the in-app "reload to update" notice watches for.
 */
function serviceWorkerVersion(): Plugin {
  let bundle: ReturnType<typeof nativeBundle>
  return {
    name: "openchat-sw-version",
    config(_, env) {
      bundle = nativeBundle(env.command === "build")
      return { define: { "import.meta.env.OPENCHAT_RUNE_DIR": JSON.stringify(bundle.path) } }
    },
    generateBundle(_, output) {
      for (const chunk of Object.values(output)) {
        if (chunk.type !== "chunk") continue
        for (const id of chunk.moduleIds) {
          if (/[/\\](react|react-dom|react-router-dom)[/\\]|[/\\]App\.tsx$/.test(id)) {
            this.error(`React module in native host: ${id}`)
          }
        }
      }
    },
    writeBundle() {
      if (bundle.assets.length) renameSync(join(DIST_DIR, "rune"), join(DIST_DIR, bundle.path))
      const manifestPath = join(DIST_DIR, ".vite", "manifest.json")
      const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as Record<
        string,
        { file: string; css?: string[] }
      >
      const assets = [...new Set(Object.values(manifest)
        .flatMap((chunk) => [chunk.file, ...(chunk.css ?? [])])
        .map((file) => `/${file}`))].sort()
      const icons = readdirSync(join(WEB_DIR, "public", "icons"))
        .filter((name) => name.endsWith(".png"))
        .map((name) => `/icons/${name}`)
        .sort()
      // Pet sprite sheets are full-resolution PNGs fetched once at SW install
      // and served from the cache afterwards (#89).
      const pets = readdirSync(join(WEB_DIR, "public", "pets"))
        .filter((name) => name.endsWith(".png"))
        .map((name) => `/pets/${name}`)
        .sort()
      const precache = [...new Set(["/", "/index.html", "/manifest.webmanifest", ...icons, ...pets, ...assets, ...bundle.assets])]
      const version = createHash("sha256").update(JSON.stringify(manifest)).digest("hex").slice(0, 12)

      let source = readFileSync(SW_SOURCE, "utf8")
      source = source.replace('const VERSION = "dev"', `const VERSION = ${JSON.stringify(version)}`)
      source = source.replace(/const PRECACHE = \[[^\]]*\]/, `const PRECACHE = ${JSON.stringify(precache)}`)
      const titles = localizedPushTitles()
      source = source.replace(
        /const PUSH_TITLES = JSON\.parse\('[^']*'\)/,
        `const PUSH_TITLES = ${JSON.stringify(titles)}`,
      )
      if (
        !source.includes(`const VERSION = "${version}"`) ||
        source.includes('"dev"') ||
        !source.includes(`const PUSH_TITLES = ${JSON.stringify(titles)}`)
      ) {
        throw new Error("service worker version injection failed: placeholders not found")
      }
      writeFileSync(join(DIST_DIR, "sw.js"), source)
    },
  }
}

export default defineConfig({
  plugins: [tailwindcss(), serviceWorkerVersion()],
  build: {
    manifest: true,
  },
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      "/api": { target: BFF_TARGET, changeOrigin: false },
      "/healthz": { target: BFF_TARGET, changeOrigin: false },
    },
  },
  preview: {
    port: 4173,
  },
  test: {
    environment: "jsdom",
    setupFiles: ["./test/setup.ts"],
    include: ["test/**/*.test.ts"],
    css: false,
    clearMocks: true,
    restoreMocks: true,
  },
})
