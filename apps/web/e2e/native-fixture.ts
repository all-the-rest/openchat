import { test as base, type BrowserContext, type Page } from "@playwright/test"

// Rune reads these globals during mount. Install before navigation (including
// redirects and additional tabs), never in submitLogin after the mirror exists.
export async function runeInit(target: Page | BrowserContext): Promise<void> {
  await target.addInitScript(() => {
    Object.assign(globalThis, { RUNE_AUTOMATION: true, RUNE_CPU_FIRST: "only" })
  })
}

// Failure diagnostics: a red native-boot run otherwise leaves only an ARIA
// snapshot, which cannot distinguish "request never fired" from "request
// fired but the completion was dropped". Record console/page errors and the
// /api/* request timeline per page and dump it when the test fails.
const diagnostics = new WeakMap<Page, string[]>()

export function attachPageDiagnostics(page: Page): void {
  if (diagnostics.has(page)) return
  const lines: string[] = []
  diagnostics.set(page, lines)
  const push = (line: string) => {
    if (lines.length < 300) lines.push(line)
  }
  page.on("console", (msg) => {
    if (msg.type() === "error" || msg.type() === "warning") {
      push(`console.${msg.type()}: ${msg.text()}`)
    }
  })
  page.on("pageerror", (err) => push(`pageerror: ${err.message}`))
  page.on("requestfailed", (req) => {
    push(`requestfailed: ${req.method()} ${req.url()} ${req.failure()?.errorText ?? ""}`)
  })
  page.on("response", (res) => {
    const url = res.url()
    if (url.includes("/api/")) push(`response: ${res.status()} ${res.request().method()} ${url}`)
  })
}

export function dumpPageDiagnostics(page: Page): void {
  const lines = diagnostics.get(page)
  if (!lines?.length) return
  console.log(`--- page diagnostics (${page.url()}) ---\n${lines.join("\n")}\n--- end page diagnostics ---`)
}

export const test = base.extend({
  context: async ({ context }, use) => {
    await runeInit(context)
    await use(context)
  },
  page: async ({ page }, use, testInfo) => {
    attachPageDiagnostics(page)
    await use(page)
    if (testInfo.status !== "passed" && testInfo.status !== "skipped") {
      dumpPageDiagnostics(page)
    }
  },
})

export * from "@playwright/test"
