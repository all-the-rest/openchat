import { expect, test } from "./native-fixture"
import { guardExternalRequests, login, startChat } from "./helpers"

// Residual: native chat_screen/view.rs renders message parts as plain
// paragraphs and has no message action row or composer-edit notice yet.
test.skip("the action row runs as a Rune island and its intents reach the host", async ({
  page,
}) => {
  const external = guardExternalRequests(page)

  await page.goto("/")
  await expect(page).toHaveURL(/\/login$/)
  await login(page)
  await startChat(page)

  await page.getByTestId("composer").locator("input, textarea").fill("hello actions")
  await page.getByTestId("send").click()

  const userMessage = page.getByTestId("message-user").last()
  await expect(userMessage).toBeVisible()
  const row = userMessage.getByRole("group")

  // Edit and branch are host actions on a user message; Continue and Retry are
  // assistant-only and must not be rendered here.
  await expect(row.getByRole("button", { name: "Copy message" })).toBeVisible()
  await expect(row.getByRole("button", { name: "Continue" })).toHaveCount(0)
  const edit = row.getByRole("button", { name: "Edit message" })
  await expect(edit).toBeVisible({ timeout: 30_000 })

  await edit.click()
  const editing = page.getByTestId("composer-editing")
  await expect(editing).toBeVisible()
  await expect(editing.getByText("Editing a message. Sending creates a new branch.")).toBeVisible({
    timeout: 30_000,
  })
  await expect(page.getByTestId("composer").locator("input, textarea")).toHaveValue("hello actions")
  await editing.getByRole("button", { name: "Cancel" }).click()
  await expect(editing).toBeHidden()

  // The assistant row has no user-only action.
  const assistant = page.getByTestId("message-assistant").last()
  await expect(assistant).toBeVisible()
  await expect(assistant.getByRole("button", { name: "Edit message" })).toHaveCount(0)
  await expect(assistant.getByRole("button", { name: "Copy message" })).toBeVisible()

  expect(external).toEqual([])
})
