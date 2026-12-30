/**
 * `i18n:rune` — converts the committed Lingui PO catalogs into the flat JSON
 * catalogs `rune-i18n` embeds at build time.
 *
 * Format (see `crates/rune-i18n/src/codegen.rs` in Rune): a catalog folder
 * holds `locales.json` and one subfolder per layer, with `<layer>/<id>.json`
 * as a flat key → ICU message object. The first locale is the source: its
 * keys define the catalog, and other locales fall back to it.
 *
 * `--check` compares the committed files with a fresh conversion instead of
 * writing, so stale catalogs fail like the compiled Lingui bundles do.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { LOCALES, SOURCE_LOCALE, loadCatalog, type CatalogLocale } from "./catalogs.ts"

const WEB_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "..")
export const DEFAULT_OUT_DIR = resolve(WEB_DIR, "../web-rune/catalogs")

const LAYER = "app"

/** Suffixes `rune-i18n` reads as plural families (`base.one`, `base.other`, …). */
const PLURAL_SUFFIX = /\.(?:zero|one|two|few|many|other)$/

const LOCALE_LABELS: Record<CatalogLocale, string> = {
  en: "English",
  de: "Deutsch",
}

export interface RuneCatalogs {
  /** `locales.json`, serialized. */
  manifest: string
  /** `<layer>/<locale>.json`, serialized, keyed by file name. */
  messages: Map<string, string>
}

function sortedObject(entries: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(entries).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
}

function serialize(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`
}

/**
 * Pure conversion. `catalogs` maps each locale to its Lingui entries.
 *
 * - The source locale must translate every key; an empty source message is an
 *   error, never a silently blank UI string.
 * - Other locales drop empty translations so `rune-i18n` falls back to the
 *   source locale instead of rendering an empty string.
 * - Keys ending in a plural category would be reinterpreted by `rune-i18n` as
 *   a plural family, so they are rejected (they are also absent today).
 */
export function toRuneCatalogs(catalogs: Record<CatalogLocale, Record<string, string>>): RuneCatalogs {
  const source = catalogs[SOURCE_LOCALE]
  const sourceKeys = Object.keys(source).sort()
  if (sourceKeys.length === 0) throw new Error("source catalog is empty")

  for (const key of sourceKeys) {
    if ((source[key] ?? "").length === 0) {
      throw new Error(`${SOURCE_LOCALE}: message ${key} is empty`)
    }
    if (PLURAL_SUFFIX.test(key)) {
      throw new Error(`${SOURCE_LOCALE}: message ${key} ends in a plural category`)
    }
  }

  const messages = new Map<string, string>()
  for (const locale of LOCALES) {
    const entries = catalogs[locale]
    const translated: Record<string, string> = {}
    for (const key of sourceKeys) {
      const message = entries[key]
      if (message !== undefined && message.length > 0) translated[key] = message
    }
    messages.set(`${LAYER}/${locale}.json`, serialize(sortedObject(translated)))
  }

  const manifest = {
    layers: [LAYER],
    locales: LOCALES.map((locale) => ({
      id: locale,
      tag: locale,
      label: LOCALE_LABELS[locale],
    })),
  }

  return { manifest: serialize(manifest), messages }
}

/** Reads the PO catalogs from the web app and converts them. */
export async function buildRuneCatalogs(): Promise<RuneCatalogs> {
  const loaded = await Promise.all(LOCALES.map((locale) => loadCatalog(locale, WEB_DIR)))
  const catalogs = Object.fromEntries(
    loaded.map((catalog) => [catalog.locale, catalog.entries.entries]),
  ) as Record<CatalogLocale, Record<string, string>>
  return toRuneCatalogs(catalogs)
}

/** Writes the catalogs, or with `check`, verifies the committed copies. */
export function emitRuneCatalogs(
  result: RuneCatalogs,
  outDir = DEFAULT_OUT_DIR,
  check = false,
): string[] {
  const files = [["locales.json", result.manifest] as const, ...result.messages.entries()]
  const problems: string[] = []
  for (const [name, content] of files) {
    const path = join(outDir, name)
    if (check) {
      let committed: string
      try {
        committed = readFileSync(path, "utf8")
      } catch {
        problems.push(`${path} is missing; run \`pnpm --filter @openchat/web i18n:rune\``)
        continue
      }
      if (committed !== content) {
        problems.push(`${path} is stale; run \`pnpm --filter @openchat/web i18n:rune\``)
      }
      continue
    }
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, content)
  }
  return problems
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const check = process.argv.includes("--check")
  const result = await buildRuneCatalogs()
  const problems = emitRuneCatalogs(result, DEFAULT_OUT_DIR, check)
  if (problems.length > 0) {
    for (const problem of problems) console.error(problem)
    process.exit(1)
  }
  console.log(
    check
      ? "i18n:rune: catalogs are up to date"
      : `i18n:rune: wrote ${result.messages.size + 1} files to ${DEFAULT_OUT_DIR}`,
  )
}
