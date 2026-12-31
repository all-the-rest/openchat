import { expect, test } from '@playwright/test'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { guardExternalRequests, login } from '../e2e/helpers.ts'
import { runeInit } from '../e2e/native-fixture.ts'
import { PWA_ORIGIN } from '../e2e/pwa-fixture.ts'

// Resource Timing sees foreground entries, not all service worker install
// requests. No routing interception (which disables HTTP cache), no threshold,
// no real service or user data. Compare medians on the same runner/profile.
async function snapshot(page, phase, after = 0) {
  return page.evaluate(({ phase, after }) => ({
    phase,
    timestampMs: performance.now(),
    mountedMs: performance.getEntriesByName('benchmark-rune-mounted')[0]?.startTime ?? null,
    resources: performance.getEntriesByType('resource').filter(entry => entry.startTime >= after)
      .filter(entry => new URL(entry.name).origin === location.origin)
      .map(entry => ({ path: new URL(entry.name).pathname,
        startMs: entry.startTime, durationMs: entry.duration, transferBytes: entry.transferSize,
        encodedBytes: entry.encodedBodySize, decodedBytes: entry.decodedBodySize })),
  }), { phase, after })
}

test('inventory cold and warm production startup and first settings view', async ({ browser }, testInfo) => {
  const samples = []
  for (let index = 0; index < 3; index++) {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'en-US' })
    try {
      await runeInit(context)
      await context.addInitScript(() => {
        performance.setResourceTimingBufferSize(2000)
        const mark = () => {
          if (document.getElementById('root')?.dataset.runeBoot === 'mounted' &&
              performance.getEntriesByName('benchmark-rune-mounted').length === 0) {
            performance.mark('benchmark-rune-mounted')
            observer.disconnect()
          }
        }
        const observer = new MutationObserver(mark)
        observer.observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-rune-boot'] })
        mark()
      })
      const page = await context.newPage()
      const external = guardExternalRequests(page)
      await page.goto(`${PWA_ORIGIN}/`, { waitUntil: 'domcontentloaded' })
      await expect(page.locator('#root')).toHaveAttribute('data-rune-boot', 'mounted')
      await expect(page.getByTestId('login-page')).toBeVisible()
      await page.waitForFunction(() => performance.getEntriesByName('benchmark-rune-mounted').length === 1)
      const cold = await snapshot(page, 'cold')
      // Let the normal production PWA installer finish, then reload the same
      // context. This includes any ordinary cache/service-worker behavior.
      await page.waitForFunction(() => Boolean(navigator.serviceWorker?.controller), undefined, { timeout: 30_000 })
      await page.reload({ waitUntil: 'domcontentloaded' })
      await expect(page.locator('#root')).toHaveAttribute('data-rune-boot', 'mounted')
      await expect(page.getByTestId('login-page')).toBeVisible()
      await page.waitForFunction(() => performance.getEntriesByName('benchmark-rune-mounted').length === 1)
      const warm = await snapshot(page, 'warm')
      await login(page)
      await expect(page.getByTestId('composer')).toBeVisible()
      const before = await page.evaluate(() => performance.now())
      await page.getByTestId('app-settings').click()
      await expect(page).toHaveURL(/\/settings$/)
      await expect(page.getByTestId('server-status')).toBeVisible()
      const settings = await snapshot(page, 'first-settings', before)
      samples.push({ index, cold, warm, settings, settingsVisibleMs: settings.timestampMs - before })
      expect(external).toEqual([])
    } finally { await context.close() }
  }
  const output = testInfo.outputPath('rune-startup.json')
  mkdirSync(dirname(output), { recursive: true })
  const data = { browser: browser.version(), samples, notes: 'Synthetic local production build; forced native CPU fixture. Resource Timing is foreground only, not service worker network accounting; no timing threshold.' }
  writeFileSync(output, JSON.stringify(data, null, 2))
  await testInfo.attach('rune-startup', { path: output, contentType: 'application/json' })
})
