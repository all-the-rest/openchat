import { createHash } from "node:crypto"
import { readFileSync, readdirSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import lingui from "@lingui/vite-plugin"
import tailwindcss from "@tailwindcss/vite"
import react from "@vitejs/plugin-react"
import type { Plugin } from "vite"
import { defineConfig } from "vitest/config"

const BFF_TARGET = process.env.OPENCHAT_BFF_TARGET ?? "http://localhost:8787"

/**
 * Syntax highlighting is the single largest renderer dependency family
 * (~150 kB minified: `highlight.js` plus `lowlight`, once per-language grammars
 * included). It belongs to chat only and is loaded alongside the lazy
 * `ChatPage` chunk; a named group keeps it below the 500 kB chunk gate that
 * `scripts/check-bundle.ts` enforces instead of forcing one oversized chunk.
 */
const HIGHLIGHT_MODULES =
  /[\\/]node_modules[\\/](?:\.pnpm[\\/])?(?:highlight\.js|lowlight)(?:@|[\\/])/

/**
 * The Markdown math renderer (`rehype-katex` and its KaTeX dependency) is
 * chat-only. A named group keeps the statically imported `ChatPage` chunk below
 * the 500 kB gate without wrapping the transcript in a lazy Suspense boundary
 * (#92). Matching the wrapper package (not `katex` generically) keeps Mermaid's
 * separately bundled KaTeX copy in its lazy graph.
 */
const MARKDOWN_MODULES =
  /[\\/]node_modules[\\/](?:\.pnpm[\\/])?rehype-katex(?:@|[\\/])/

const WEB_DIR = dirname(fileURLToPath(import.meta.url))
const DIST_DIR = join(WEB_DIR, "dist")
const SW_SOURCE = join(WEB_DIR, "public", "sw.js")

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
 * hand-written service worker. Include every exact precache byte and the
 * worker source in the version so changing a non-manifest asset or the worker
 * never overwrites the active version during installation.
 */
function serviceWorkerVersion(): Plugin {
  return {
    name: "openchat-sw-version",
    apply: "build",
    closeBundle() {
      const manifestPath = join(DIST_DIR, ".vite", "manifest.json")
      const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as Record<
        string,
        { file: string; css?: string[]; assets?: string[] }
      >
      const assets = [...new Set(Object.values(manifest).flatMap((chunk) =>
        [chunk.file, ...(chunk.css ?? []), ...(chunk.assets ?? [])].map((file) => `/${file}`),
      ))].sort()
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
      const precache = [...new Set(["/", "/index.html", "/manifest.webmanifest", ...icons, ...pets, ...assets])]
      const integrity = Object.fromEntries(precache.map((path) => {
        const bytes = readFileSync(join(DIST_DIR, path === "/" ? "index.html" : path.slice(1)))
        return [path, `sha256-${createHash("sha256").update(bytes).digest("base64")}`]
      }))
      const titles = localizedPushTitles()
      let source = readFileSync(SW_SOURCE, "utf8")
      const version = createHash("sha256").update(source).update(JSON.stringify(integrity))
        .update(JSON.stringify(titles)).digest("hex").slice(0, 12)
      source = source.replace('const VERSION = "dev"', `const VERSION = ${JSON.stringify(version)}`)
      source = source.replace(/const PRECACHE = \[[^\]]*\]/, `const PRECACHE = ${JSON.stringify(precache)}`)
      source = source.replace("const INTEGRITY = {}", `const INTEGRITY = ${JSON.stringify(integrity)}`)
      source = source.replace(
        /const PUSH_TITLES = JSON\.parse\('[^']*'\)/,
        `const PUSH_TITLES = ${JSON.stringify(titles)}`,
      )
      if (
        !source.includes(`const VERSION = "${version}"`) ||
        source.includes('"dev"') ||
        !source.includes(`const INTEGRITY = ${JSON.stringify(integrity)}`) ||
        !source.includes(`const PUSH_TITLES = ${JSON.stringify(titles)}`)
      ) {
        throw new Error("service worker version injection failed: placeholders not found")
      }
      writeFileSync(join(DIST_DIR, "sw.js"), source)
    },
  }
}

export default defineConfig({
  plugins: [react(), tailwindcss(), lingui({ macroTransform: true }), serviceWorkerVersion()],
  build: {
    // `scripts/check-bundle.ts` reads the manifest to tell the eager route
    // shell apart from lazily imported route and renderer chunks.
    manifest: true,
    // The only chunks still above 500 kB are in Mermaid's lazy graph (ELK
    // ~1.5 MB, parser core ~629 kB), fetched when a diagram renders. The
    // enforced gate is `scripts/check-bundle.ts` (500 kB, Mermaid graph
    // exempt); this advisory limit only keeps a green build warning-free.
    chunkSizeWarningLimit: 1600,
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: "renderer-highlight", test: HIGHLIGHT_MODULES },
            { name: "renderer-markdown", test: MARKDOWN_MODULES },
          ],
        },
      },
    },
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
    include: ["test/**/*.test.{ts,tsx}"],
    css: false,
    clearMocks: true,
    restoreMocks: true,
  },
})
