import { readFile } from "node:fs/promises"
import { expect, test } from "./native-fixture"
import {
  E2E_ARTIFACT_HOST_URL,
  E2E_ARTIFACT_HTML,
  E2E_ARTIFACT_ID,
  E2E_ARTIFACT_TITLE,
  E2E_VANILLA_ID,
  E2E_VANILLA_TITLE,
  E2E_PDF_TITLE,
  FAKE_DOCUMENT_TITLE,
} from "./artifact-fixture"
import { expectRuneFocus, guardExternalRequests, login } from "./helpers"

/**
 * `/library` (the `/artifacts` alias's target since #83) against the real
 * artifact host and deterministic documents seeded into the store before
 * both servers start. Nothing here writes to the store, so the two tests can
 * run in parallel with the rest of the suite.
 */
const VIEWER_URL = `/artifacts/${E2E_ARTIFACT_ID}`
const SIGNED_URL = new RegExp(
  `^${E2E_ARTIFACT_HOST_URL.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/a/${E2E_ARTIFACT_ID}` +
    "\\?exp=\\d+&sig=[A-Za-z0-9_-]{43}$",
)

test("lists the seeded artifact, opens it sandboxed and downloads its bytes", async ({
  page,
}) => {
  const external = guardExternalRequests(page)
  await page.goto("/")
  await login(page)

  await page.getByTestId("nav-library").click()
  await expect(page).toHaveURL(/\/library$/)
  await expect(page.locator("h1", { hasText: "Library" })).toBeVisible()
  // The seeded HTML, PDF and document-part fixture are documents; the seeded
  // PNG sits in the gallery. Assert by title: the document-parts spec writes
  // an extra version into a new content directory, so exact counts can race.
  for (const title of [E2E_ARTIFACT_TITLE, E2E_PDF_TITLE, FAKE_DOCUMENT_TITLE]) {
    await expect(page.getByRole("link", { name: `Open ${title}` }).first()).toBeVisible()
  }
  await expect(page.getByTestId("artifact-gallery-item")).toHaveCount(1)

  await page.getByRole("link", { name: `Open ${E2E_ARTIFACT_TITLE}` }).click()
  await expect(page).toHaveURL(new RegExp(`${VIEWER_URL}$`))

  const frame = page.getByTestId("artifact-frame")
  await expect(frame).toHaveAttribute("src", SIGNED_URL)
  await expect(frame).toHaveAttribute("sandbox", "allow-scripts")
  await expect(frame).toHaveAttribute("title", E2E_ARTIFACT_TITLE)
  await expect(frame).toHaveAttribute("referrerpolicy", "no-referrer")
  expect(await frame.getAttribute("sandbox")).not.toContain("allow-same-origin")

  // The host serves the document from its own origin and the sandbox runs it.
  const artifact = page.frameLocator('[data-testid="artifact-frame"]')
  await expect(artifact.locator(":is(h1,h2,h3,h4,h5,h6)", { hasText: E2E_ARTIFACT_TITLE })).toBeVisible()

  const downloadPromise = page.waitForEvent("download")
  await page.getByTestId("artifact-download").click()
  const download = await downloadPromise
  expect(download.suggestedFilename()).toBe(`${E2E_ARTIFACT_TITLE}.html`)
  const path = await download.path()
  expect(path).not.toBeNull()
  await expect(readFile(path ?? "", "utf8")).resolves.toBe(E2E_ARTIFACT_HTML)

  expect(external).toEqual([])
})

test("presents the artifact, leaves with Escape and resets at the same URL", async ({ page }) => {
  const external = guardExternalRequests(page)
  await page.goto("/")
  await login(page)
  await page.goto(VIEWER_URL)

  const frame = page.getByTestId("artifact-frame")
  await expect(frame).toHaveAttribute("src", SIGNED_URL)
  const firstSrc = await frame.getAttribute("src")
  const artifact = page.frameLocator('[data-testid="artifact-frame"]')
  await expect(artifact.locator(":is(h1,h2,h3,h4,h5,h6)", { hasText: E2E_ARTIFACT_TITLE })).toBeVisible()
  // A reported height only arrives after the shim accepted `artifact:init`.
  await expect(frame).toHaveAttribute("style", /height: \d+px/)

  await page.getByTestId("artifact-present").click()
  await expect(page.getByTestId("artifact-present-layer")).toBeVisible()
  await expect(page.getByTestId("artifact-present-bar")).toBeVisible()
  await expect(page.getByTestId("artifact-frame")).toBeVisible()
  await expectRuneFocus(page.getByTestId("artifact-exit-present"))

  await page.keyboard.press("Escape")
  await expect(page.getByTestId("artifact-present-layer")).toHaveCount(0)
  await expectRuneFocus(page.getByTestId("artifact-present"))

  // A probe on the current frame element: a reset must replace it, because the
  // parent cannot verify which document the next load belongs to.
  await frame.evaluate((element) => element.setAttribute("data-probe", "first-frame"))

  // Reset restarts the app at the same signed URL: no metadata read, no new
  // signature, no navigation away from the artifact origin.
  let reads = 0
  page.on("request", (request) => {
    const url = new URL(request.url())
    if (url.pathname === `/api/artifacts/${E2E_ARTIFACT_ID}`) reads += 1
  })
  await page.getByTestId("artifact-reset").click()
  await expect(page.getByTestId("artifact-frame")).toHaveAttribute("src", firstSrc ?? "")
  await expect(page.getByTestId("artifact-frame")).toHaveAttribute("src", SIGNED_URL)
  // A fresh frame element and a fresh handshake, not the old document.
  await expect(page.locator('[data-testid="artifact-frame"][data-probe]')).toHaveCount(0)
  await expect(page.getByTestId("artifact-frame")).toHaveAttribute("style", /height: \d+px/)
  await expect(artifact.locator(":is(h1,h2,h3,h4,h5,h6)", { hasText: E2E_ARTIFACT_TITLE })).toBeVisible()
  expect(reads).toBe(0)

  expect(external).toEqual([])
})

// The separately seeded legacy fixture above continues to open/download
// unchanged. This app was compiled through the current framework-free writer.
test("opens and interacts with a newly authored vanilla calculator", async ({ page }) => {
  const external = guardExternalRequests(page)
  await page.goto("/")
  await login(page)
  await page.getByTestId("nav-library").click()
  await page.getByRole("link", { name: `Open ${E2E_VANILLA_TITLE}` }).click()
  await expect(page).toHaveURL(new RegExp(`/artifacts/${E2E_VANILLA_ID}$`))
  const artifact = page.frameLocator('[data-testid="artifact-frame"]')
  await expect(artifact.getByRole("heading", { name: E2E_VANILLA_TITLE })).toBeVisible()
  await expect(artifact.getByTestId("calculator-total")).toHaveText("105")
  await artifact.getByRole("button", { name: "Add 100" }).click()
  await expect(artifact.getByTestId("calculator-total")).toHaveText("210")
  await page.getByTestId("artifact-reset").click()
  await expect(artifact.getByTestId("calculator-total")).toHaveText("105")
  expect(external).toEqual([])
})
