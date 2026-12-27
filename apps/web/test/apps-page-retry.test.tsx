import { screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { installFetchMock, mock, mockError, mockJson, renderAppsPage, resetMock } from "./apps-mock"

beforeEach(() => {
  resetMock()
  installFetchMock()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

it("restores focus on a repeated failure and successful Apps retry", async () => {
  const user = userEvent.setup()
  let response = 0
  mock.appsRead = () => {
    response += 1
    return response < 3 ? mockError(502, "apps_unavailable") : mockJson(mock.fixture)
  }
  renderAppsPage()

  expect(await screen.findByText("Apps could not be loaded.")).toBeInTheDocument()
  expect(screen.getByRole("link", { name: "Diagnostics" })).toHaveAttribute("href", "/settings")
  await user.click(screen.getByRole("button", { name: "Retry" }))

  const retry = await screen.findByRole("button", { name: "Retry" })
  await waitFor(() => expect(retry).toHaveFocus())
  await user.click(retry)

  expect(await screen.findByRole("region", { name: "Servers" })).toBeInTheDocument()
  await waitFor(() =>
    expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Apps" })),
  )
  expect(response).toBe(3)
})
