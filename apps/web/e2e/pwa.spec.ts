import { readFileSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { expect, test, type Page } from "@playwright/test"
import { guardExternalRequests, login, runeInit, startChat, submitLogin } from "./helpers"
import { PWA_ORIGIN } from "./pwa-fixture"
import { E2E_PNG_BYTES, E2E_PNG_NAME } from "./upload-fixture"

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
    share_target: {
      action: string
      method: string
      enctype?: string
      params: {
        title: string
        text: string
        url: string
        files?: Array<{ name: string; accept: string[] }>
      }
    }
  }
  expect(manifest.name).toBe("OpenChat")
  expect(manifest.display).toBe("standalone")
  expect(manifest.theme_color).toBe("#0f1115")
  expect(manifest.icons.some((icon: { purpose?: string }) => icon.purpose === "maskable")).toBe(true)
  // Home-screen shortcuts + POST share target with files (#86, #105), served
  // from the same committed manifest the install uses.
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
  expect(manifest.share_target).toMatchObject({
    action: "/share",
    method: "POST",
    enctype: "multipart/form-data",
    params: { title: "title", text: "text", url: "url" },
  })
  // The POST/files leg (#105): the OS may share the types the upload accepts.
  expect(manifest.share_target.params.files?.[0]?.name).toBe("files")
  expect(manifest.share_target.params.files?.[0]?.accept).toContain("image/png")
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
  await submitLogin(page)

  await expect(page).toHaveURL(/\/$/)
  await expect(page.getByTestId("composer")).toHaveValue(SHARE_DRAFT)
  expect(new URL(page.url()).pathname).toBe("/")
  expect(external).toEqual([])
})

test("POST file share survives login as a pending chip and uploads only on send (#105)", async ({
  page,
}) => {
  const external = guardExternalRequests(page)
  // The OS share sheet posts without our session; the BFF stashes the files
  // behind a one-time token and redirects into the app.
  const posted = await page.request.post(`${PWA_ORIGIN}/share`, {
    maxRedirects: 0,
    multipart: {
      title: "Shared image",
      text: "look at this",
      files: { name: E2E_PNG_NAME, mimeType: "image/png", buffer: E2E_PNG_BYTES },
    },
  })
  expect(posted.status()).toBe(303)
  const location = posted.headers()["location"] ?? ""
  expect(location).toMatch(/^\/share\?stash=[A-Za-z0-9_-]+$/)

  // Unauthenticated: the normal login round trip returns to the stash URL.
  await page.goto(`${PWA_ORIGIN}${location}`)
  await expect(page.getByTestId("login-email")).toBeVisible()
  await submitLogin(page)

  // Claimed once: the text is a draft and the file is a pending chip.
  // Nothing was uploaded and no chat was created by the share itself.
  await expect(page.getByTestId("composer")).toHaveValue("Shared image\n\nlook at this")
  const chip = page.getByTestId("pending-share-file")
  await expect(chip).toHaveAttribute("data-status", "pending")
  await expect(page.getByTestId("pending-share-file-name")).toHaveText(E2E_PNG_NAME)
  expect(new URL(page.url()).pathname).toBe("/")
  await expect(page.getByTestId("send")).toBeEnabled()

  // Sending creates the chat, uploads through the ordinary chat-file path
  // and references the stored file in the prompt.
  await page.getByTestId("send").click()
  await expect(page).toHaveURL(/\/c\/[^/]+$/)
  const userMessage = page.getByTestId("message-user").last()
  await expect(userMessage).toBeVisible()
  // The fixture PNG has valid magic but no decodable image data, so the
  // preview falls back to its download link - the honest UI either way.
  const attachment = userMessage.getByRole("link", { name: E2E_PNG_NAME })
  await expect(attachment).toBeVisible()
  await expect(attachment).toHaveAttribute("href", /\/files\/pasted\.png$/)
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
  await runeInit(page)
  await page.goto("/")
  await login(page)
  await startChat(page)
  await waitForControlledShell(page)

  // Online check: the shared banner island mounts and paints the localized
  // lines before the offline reload. The SW precache allowlist does not include
  // the `no-store` `/rune/app.js` bundle, so the offline reload below keeps the
  // React accessible/visible fallback while the island cannot load.
  await page.evaluate(() => {
    Object.defineProperty(navigator, "onLine", { configurable: true, value: false })
    window.dispatchEvent(new Event("offline"))
  })
  const onlineBanner = page.getByTestId("offline-banner")
  await expect(onlineBanner).toBeVisible()
  await expect(
    onlineBanner.locator('[data-testid="rune-surface"][data-rune-island="openchat-banner-notice"]'),
  ).toHaveAttribute("data-rune-status", "ready", { timeout: 60_000 })
  await expect(onlineBanner).toContainText("You are offline")
  await page.evaluate(() => {
    Object.defineProperty(navigator, "onLine", { configurable: true, value: true })
    window.dispatchEvent(new Event("online"))
  })
  await expect(onlineBanner).toHaveCount(0)

  await context.setOffline(true)
  try {
    await page.reload()
    await expect(page.getByTestId("app-bar")).toBeVisible()
    const banner = page.getByTestId("offline-banner")
    await expect(banner).toBeVisible()
    await expect(
      banner.locator('[data-testid="rune-surface"][data-rune-island="openchat-banner-notice"]'),
    ).toHaveAttribute("data-rune-status", /ready|unavailable/, { timeout: 15_000 })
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
