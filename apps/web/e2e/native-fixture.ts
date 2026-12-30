import { test as base, type BrowserContext, type Page } from "@playwright/test"

// Rune reads these globals during mount. Install before navigation (including
// redirects and additional tabs), never in submitLogin after the mirror exists.
export async function runeInit(target: Page | BrowserContext): Promise<void> {
  await target.addInitScript(() => {
    Object.assign(globalThis, { RUNE_AUTOMATION: true, RUNE_CPU_FIRST: "only" })
  })
}

export const test = base.extend({
  context: async ({ context }, use) => {
    await runeInit(context)
    await use(context)
  },
})

export * from "@playwright/test"
