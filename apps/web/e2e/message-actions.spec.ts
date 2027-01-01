import { expect, test } from "@playwright/test"
import { guardExternalRequests, login, startChat } from "./helpers"

test("the message actions offer the appropriate controls and edit restores the draft on cancel", async ({ page }) => {
  const external = guardExternalRequests(page)
  await page.goto("/")
  await expect(page).toHaveURL(/\/login$/)
  await login(page)
  const sessionID = await startChat(page)

  const composer = page.getByTestId("composer")
  const prompt = "hello actions"
  const draft = "unfinished draft for the next turn"
  await composer.fill(prompt)
  await page.getByTestId("send").click()

  const transcript = page.getByTestId("transcript")
  const userMessage = transcript.getByTestId("message-user").last()
  const assistant = transcript.getByTestId("message-assistant").last()
  await expect(userMessage).toContainText(prompt)
  // Editing and branching become available only after this turn has settled.
  await expect(assistant).toContainText("finishes with a completed message.")
  await expect(page.getByTestId("chat-status")).toHaveText("Ready")

  await expect(userMessage.getByRole("button", { name: "Copy message" })).toBeVisible()
  await expect(userMessage.getByRole("button", { name: "Branch from here" })).toBeVisible()
  await expect(userMessage.getByRole("button", { name: "Continue" })).toHaveCount(0)
  await expect(userMessage.getByRole("button", { name: "Retry" })).toHaveCount(0)
  const edit = userMessage.getByRole("button", { name: "Edit message" })
  await expect(edit).toBeVisible()

  await composer.fill(draft)
  await edit.click()
  const editing = page.getByTestId("composer-editing")
  await expect(editing).toBeVisible()
  await expect(editing).toContainText("Editing a message. Sending creates a new branch.")
  await expect(composer).toHaveValue(prompt)
  await editing.getByRole("button", { name: "Cancel" }).click()
  await expect(editing).toHaveCount(0)
  await expect(composer).toHaveValue(draft)
  expect(new URL(page.url()).pathname).toBe(`/c/${sessionID}`)
  await expect(transcript.getByTestId("message-user")).toHaveCount(1)

  await expect(assistant.getByRole("button", { name: "Edit message" })).toHaveCount(0)
  await expect(assistant.getByRole("button", { name: "Branch from here" })).toHaveCount(0)
  await expect(assistant.getByRole("button", { name: "Copy message" })).toBeVisible()
  expect(external).toEqual([])
})
