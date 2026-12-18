import { readFileSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { expect, test, type Page } from "@playwright/test"
import { guardExternalRequests, login, startChat } from "./helpers"
import { PWA_ORIGIN } from "./pwa-fixture"

/**
 * The PWA needs a production build: Vite's dev server has no service worker.
 * This spec therefore uses its own BFF with `WEB_DIST_DIR` pointing at
 * `apps/web/dist` (built by the webServer command). Serial because the version
 * test edits that shared `sw.js` on disk.
 */
test.describe.configure({ mode: "serial" })
test.use({ baseURL: PWA_ORIGIN })

const WEB_DIR = dirname(dirname(fileURLToPath(import.meta.url)))
const SW_PATH = join(WEB_DIR, "dist", "sw.js")

async function waitForControlledShell(page: Page): Promise<void> {
  await expect(page.locator('link[rel="manifest"]')).toHaveCount(1)
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready
    if (navigator.serviceWorker.controller) return
    await new Promise<void>((resolve) => {
      navigator.serviceWorker.addEventListener("controllerchange", () => resolve(), { once: true })
    })
  })
  // `ready` resolves only after install finished, so the precache exists now.
  const cached = await page.evaluate(async () => (await caches.keys()).length > 0)
  expect(cached).toBe(true)
}

test("installability metadata is served same-origin with the right types", async ({ page }) => {
  const external = guardExternalRequests(page)
  await page.goto("/")

  await expect(page.locator('link[rel="manifest"]')).toHaveAttribute(
    "href",
    "/manifest.webmanifest",
  )
  const manifestResponse = await page.request.get(`${PWA_ORIGIN}/manifest.webmanifest`)
  expect(manifestResponse.ok()).toBe(true)
  expect(manifestResponse.headers()["content-type"]).toContain("application/manifest+json")
  const manifest = (await manifestResponse.json()) as {
    name: string
    display: string
    theme_color: string
    icons: Array<{ purpose?: string }>
    shortcuts: Array<{ name: string; url: string; icons: Array<{ src: string; sizes: string }> }>
    share_target: { action: string; method: string; params: Record<string, string> }
  }
  expect(manifest.name).toBe("OpenChat")
  expect(manifest.display).toBe("standalone")
  expect(manifest.theme_color).toBe("#0f1115")
  expect(manifest.icons.some((icon: { purpose?: string }) => icon.purpose === "maskable")).toBe(true)
  // Home-screen shortcuts + GET share target (#86), served from the same
  // committed manifest the install uses.
  expect(manifest.shortcuts).toEqual([
    {
      name: "New chat",
      short_name: "New chat",
      url: "/",
      icons: [{ src: "icons/icon-192.png", sizes: "192x192", type: "image/png" }],
    },
    {
      name: "Search",
      short_name: "Search",
      url: "/search",
      icons: [{ src: "icons/icon-192.png", sizes: "192x192", type: "image/png" }],
    },
  ])
  expect(manifest.share_target).toEqual({
    action: "/share",
    method: "GET",
    params: { title: "title", text: "text", url: "url" },
  })
  const shortcutIcon = await page.request.get(`${PWA_ORIGIN}/${manifest.shortcuts[0]?.icons[0]?.src}`)
  expect(shortcutIcon.ok()).toBe(true)
  expect(shortcutIcon.headers()["content-type"]).toBe("image/png")

  const icon = await page.request.get(`${PWA_ORIGIN}/icons/icon-192.png`)
  expect(icon.ok()).toBe(true)
  expect(icon.headers()["content-type"]).toBe("image/png")
  const sw = await page.request.get(`${PWA_ORIGIN}/sw.js`)
  expect(sw.ok()).toBe(true)
  expect(sw.headers()["content-type"]).toContain("text/javascript")
  expect(external).toEqual([])
})

const SHARE_QUERY =
  "title=Hello&text=one+two&url=https%3A%2F%2Fexample.com%2Fa%3Fb%3D1"
const SHARE_DRAFT = "Hello\n\none two\n\nhttps://example.com/a?b=1"

test("share target fills the composer as a draft and never sends (#86)", async ({ page }) => {
  const external = guardExternalRequests(page)
  await page.goto("/")
  await login(page)

  await page.goto(`/share?${SHARE_QUERY}`)
  // The redirect scrubs the share params onto the landing route…
  await expect(page).toHaveURL(/\/$/)
  // …and the content sits in the composer as an editable draft.
  await expect(page.getByTestId("composer")).toHaveValue(SHARE_DRAFT)
  // Never auto-sent: sending from the landing page creates a session and
  // navigates to /c/:id; neither happened.
  expect(new URL(page.url()).pathname).toBe("/")
  await expect(page.getByTestId("send")).toBeEnabled()

  // The scrubbed reload keeps the persisted draft (localStorage) —
  // the share state is gone, the content is not re-filled or lost.
  await page.reload()
  await expect(page.getByTestId("composer")).toHaveValue(SHARE_DRAFT)
  expect(new URL(page.url()).pathname).toBe("/")
  expect(external).toEqual([])
})

test("unauthenticated share returns through login with content intact (#86)", async ({ page }) => {
  const external = guardExternalRequests(page)
  await page.goto(`/share?${SHARE_QUERY}`)

  // ProtectedShell diverts to login; the requested share URL (query
  // included) is the post-login target.
  await expect(page.getByTestId("login-email")).toBeVisible()
  await page.getByTestId("login-email").fill("owner@localhost")
  await page.getByTestId("login-password").fill("test-password")
  await page.getByTestId("login-submit").click()

  await expect(page).toHaveURL(/\/$/)
  await expect(page.getByTestId("composer")).toHaveValue(SHARE_DRAFT)
  expect(new URL(page.url()).pathname).toBe("/")
  expect(external).toEqual([])
})

test("empty share lands on the new-chat page with an empty draft (#86)", async ({ page }) => {
  const external = guardExternalRequests(page)
  await page.goto("/")
  await login(page)

  await page.goto("/share")
  await expect(page).toHaveURL(/\/$/)
  await expect(page.getByTestId("composer")).toHaveValue("")
  expect(external).toEqual([])
})

test("390px viewport: a long near-cap share lands intact as a draft, visible, without horizontal overflow (#86)", async ({
  page,
}) => {
  const external = guardExternalRequests(page)
  await page.goto("/")
  await login(page)
  await page.setViewportSize({ width: 390, height: 844 })

  // Near every cap at once: title/text/url all over their field caps, so
  // the composed draft is cut at the 6000 total with the single marker.
  const title = "t".repeat(250)
  const text = "x".repeat(4500)
  const url = `https://example.com/${"u".repeat(2100)}`
  const joined = `${"t".repeat(200)}\n\n${"x".repeat(4000)}\n\n${url.slice(0, 2048)}`
  const expectedDraft = `${joined.slice(0, 5999)}…`
  const query = new URLSearchParams({ title, text, url }).toString()

  await page.goto(`/share?${query}`)
  await expect(page).toHaveURL(/\/$/)
  const composer = page.getByTestId("composer")
  await expect(composer).toBeVisible()
  await expect(composer).toHaveValue(expectedDraft)
  // Arrival is announced politely; the draft is intact and unsent.
  await expect(page.getByTestId("share-arrival-announcement")).toContainText(
    "Shared text added to your draft.",
  )
  expect(new URL(page.url()).pathname).toBe("/")
  await expect(page.getByTestId("send")).toBeEnabled()
  const overflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }))
  expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.innerWidth)
  expect(external).toEqual([])
})

test("home-screen shortcut urls resolve to their routes (#86)", async ({ page }) => {
  const external = guardExternalRequests(page)
  await page.goto("/")
  await login(page)

  // "Search" shortcut → /search.
  await page.goto("/search")
  await expect(page.getByRole("heading", { name: "Search" })).toBeVisible()
  expect(new URL(page.url()).pathname).toBe("/search")

  // "New chat" shortcut → / (the landing composer).
  await page.goto("/")
  await expect(page.getByTestId("composer")).toBeVisible()
  expect(new URL(page.url()).pathname).toBe("/")
  expect(external).toEqual([])
})

test("offline reload keeps the shell and explains the disabled composer", async ({ page, context }) => {
  const external = guardExternalRequests(page)
  await page.goto("/")
  await login(page)
  await startChat(page)
  await waitForControlledShell(page)

  await context.setOffline(true)
  try {
    await page.reload()
    await expect(page.getByTestId("app-bar")).toBeVisible()
    const banner = page.getByTestId("offline-banner")
    await expect(banner).toBeVisible()
    await expect(banner).toContainText("You are offline")
    await expect(page.getByTestId("composer")).toBeDisabled()
    await expect(page.getByText("Sending is unavailable while offline. Reconnect to start a new prompt."))
      .toBeVisible()
  } finally {
    await context.setOffline(false)
  }
  expect(external).toEqual([])
})

test("a new deployment shows the notice without reloading by itself", async ({ page }) => {
  const external = guardExternalRequests(page)
  await page.goto("/")
  await login(page)
  await waitForControlledShell(page)

  const original = readFileSync(SW_PATH, "utf8")
  const bumped = original.replace(/const VERSION = "[^"]+"/, 'const VERSION = "test-bump"')
  expect(bumped).not.toBe(original)
  await page.evaluate(() => {
    Object.defineProperty(window as Window & { __pwaNoSilentReload?: boolean }, "__pwaNoSilentReload", {
      value: true,
      configurable: true,
    })
  })

  try {
    writeFileSync(SW_PATH, bumped)
    await page.evaluate(async () => {
      const registration = await navigator.serviceWorker.getRegistration()
      await registration?.update()
    })
    const notice = page.getByTestId("update-notice")
    await expect(notice).toBeVisible()
    await expect(notice).toContainText("A new version is available")
    await expect(page.getByTestId("update-reload")).toBeEnabled()

    // The marker and the URL survive: the notice never reloaded the page.
    expect(
      await page.evaluate(
        () => (window as Window & { __pwaNoSilentReload?: boolean }).__pwaNoSilentReload,
      ),
    ).toBe(true)
    expect(new URL(page.url()).pathname).toBe("/")
  } finally {
    writeFileSync(SW_PATH, original)
  }
  expect(external).toEqual([])
})
