import { act, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import type { ReactNode } from "react"
import { MemoryRouter, Route, Routes } from "react-router-dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { CompletionProvider, COMPLETION_STORAGE_KEY } from "../src/chat/completion"
import { I18nProvider } from "../src/i18n/provider"
import { ModelsSettings } from "../src/settings/ModelsSettings"
import { MotionProvider } from "../src/theme/motion"
import { ThemeProvider } from "../src/theme/provider"
import { CATALOGUE, MODELS } from "./model-fixtures"

const mocks = vi.hoisted(() => ({
  models: vi.fn(),
  adminDefaultModel: vi.fn(),
  setAdminDefaultModel: vi.fn(),
  auth: vi.fn(),
  hostDefaultModel: vi.fn(),
}))

const completionControl = vi.hoisted(() => ({ throwOnSet: false }))

vi.mock("../src/chat/completion", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/chat/completion")>()
  return {
    ...actual,
    useCompletionOrNull: () => {
      const value = actual.useCompletionOrNull()
      if (!value || !completionControl.throwOnSet) return value
      return {
        ...value,
        setModel: () => {
          throw new Error("storage unavailable")
        },
        setAgent: () => {
          throw new Error("storage unavailable")
        },
      }
    },
  }
})

vi.mock("../src/auth/provider", () => ({ useAuthOrNull: mocks.auth }))
vi.mock("../src/api/client", () => ({ api: mocks }))

function defaults() {
  mocks.models.mockResolvedValue(MODELS)
  mocks.hostDefaultModel.mockResolvedValue({ model: MODELS[0] })
}

function wrap(
  children: ReactNode,
  initialEntries: string[] = ["/settings/models"],
  locale: "en" | "de" = "en",
) {
  return render(
    <ThemeProvider initialTheme="dark">
      <MotionProvider>
        <I18nProvider initialLocale={locale}>
          <MemoryRouter initialEntries={initialEntries}>
            <CompletionProvider catalogue={CATALOGUE}>{children}</CompletionProvider>
          </MemoryRouter>
        </I18nProvider>
      </MotionProvider>
    </ThemeProvider>,
  )
}

function wrapRoutes(initialEntries: string[] = ["/settings/models"]) {
  return wrap(
    <Routes>
      <Route path="/settings/models" element={<ModelsSettings />} />
    </Routes>,
    initialEntries,
  )
}

beforeEach(() => {
  window.localStorage.clear()
  completionControl.throwOnSet = false
  for (const fn of Object.values(mocks)) fn.mockReset()
  defaults()
})

afterEach(() => {
  window.localStorage.clear()
  delete document.documentElement.dataset.motion
})

describe("models sub-view", () => {
  it.each(["success", "error"])("ignores stale initial and post-save %s after a newer save", async (outcome) => {
    const user = userEvent.setup()
    mocks.auth.mockReturnValue({ status: "authenticated", role: "admin" })
    mocks.adminDefaultModel.mockResolvedValue({ modelId: MODELS[0]!.id })
    mocks.setAdminDefaultModel.mockImplementation(async (modelId: string) => ({ modelId }))
    const initial = Promise.withResolvers<unknown>()
    const firstSave = Promise.withResolvers<unknown>()
    mocks.hostDefaultModel.mockReturnValueOnce(initial.promise).mockReturnValueOnce(firstSave.promise)
    wrapRoutes()
    const picker = await screen.findByRole("combobox")
    await waitFor(() => expect(picker).toHaveValue(MODELS[0]!.id))
    for (const model of [MODELS[1]!, MODELS[0]!]) {
      await user.selectOptions(picker, model.id)
      await user.click(screen.getByRole("button", { name: "Save installation default" }))
    }
    expect(await screen.findByTestId("host-default-model")).toHaveTextContent(MODELS[0]!.name)
    for (const pending of [initial, firstSave]) {
      await act(async () => {
        if (outcome === "error") pending.reject(new Error("late failure"))
        else pending.resolve({ model: MODELS[1] })
      })
      expect(screen.getByTestId("host-default-model")).toHaveTextContent(MODELS[0]!.name)
    }
  })

  it("searches only the reported catalogue by stable model and provider IDs", async () => {
    const user = userEvent.setup()
    mocks.auth.mockReturnValue({ status: "authenticated", role: "admin" })
    mocks.adminDefaultModel.mockResolvedValue({ modelId: MODELS[0]!.id })
    mocks.models.mockResolvedValue([...MODELS, { ...MODELS[0], id: "other/gpt-x", providerID: "other" }])
    wrapRoutes()
    const search = await screen.findByRole("searchbox", { name: "Search models or providers" })
    const picker = screen.getByRole("combobox")
    expect(within(picker).getByRole("option", { name: "Fake Provider · Fake Echo (fake/echo)" })).toBeInTheDocument()
    await user.type(search, "FAKE/ECHO")
    expect(screen.getAllByTestId("model-row")).toHaveLength(1)
    expect(screen.getByTestId("model-row")).toHaveTextContent("Fake Echo")
    expect(within(picker).getAllByRole("option")).toHaveLength(5)
    await user.clear(search)
    await user.type(search, "OPENAI")
    expect(screen.getAllByTestId("model-row")).toHaveLength(2)
    expect(screen.getByRole("region", { name: "OpenAI (openai)" })).toBeInTheDocument()
    expect(screen.getByRole("region", { name: "OpenAI (other)" })).toBeInTheDocument()
    expect(within(picker).getByRole("option", { name: "OpenAI (other) · GPT X (other/gpt-x)" })).toBeInTheDocument()
    await user.clear(search)
    await user.type(search, "does-not-exist")
    expect(screen.getByText("No matching models")).toBeInTheDocument()
    expect(screen.queryByTestId("model-row")).not.toBeInTheDocument()
    expect(mocks.setAdminDefaultModel).not.toHaveBeenCalled()
  })

  it("does not offer stale host-default options during failed catalogue refresh", async () => {
    const user = userEvent.setup()
    mocks.auth.mockReturnValue({ status: "authenticated", role: "admin" })
    mocks.adminDefaultModel.mockResolvedValue({ modelId: MODELS[0]!.id })
    mocks.setAdminDefaultModel.mockImplementation(async (modelId: string) => ({ modelId }))
    const refresh = Promise.withResolvers<unknown>()
    mocks.models.mockResolvedValueOnce(MODELS).mockReturnValueOnce(refresh.promise)
    wrapRoutes()
    const picker = await screen.findByRole("combobox")
    await waitFor(() => expect(picker).toHaveValue(MODELS[0]!.id))
    await user.selectOptions(picker, MODELS[1]!.id)
    await user.click(screen.getByRole("button", { name: "Save installation default" }))
    expect(picker).toBeDisabled()
    expect(within(picker).getAllByRole("option")).toHaveLength(1)
    await act(async () => refresh.reject(new Error("offline")))
    expect(await screen.findByText("The models could not be loaded.")).toBeInTheDocument()
    expect(picker).toBeDisabled()
    expect(screen.getByRole("button", { name: "Save installation default" })).toBeDisabled()
    await user.click(screen.getByRole("button", { name: "Retry" }))
    await waitFor(() => expect(picker).toBeEnabled())
    expect(picker).toHaveValue(MODELS[1]!.id)
    expect(mocks.setAdminDefaultModel).toHaveBeenCalledTimes(1)
  })

  it("shows an unconfigured installation default but blocks selecting it again", async () => {
    const user = userEvent.setup()
    mocks.auth.mockReturnValue({ status: "authenticated", role: "admin" })
    mocks.adminDefaultModel.mockResolvedValue({ modelId: MODELS[1]!.id })
    mocks.models.mockResolvedValue([MODELS[0], { ...MODELS[1], configured: false }])
    mocks.hostDefaultModel.mockResolvedValue({ model: { ...MODELS[1], configured: false } })
    wrapRoutes()
    await waitFor(() => {
      expect(screen.getByTestId("host-default-model")).toHaveTextContent(MODELS[1]!.providerName)
      expect(screen.getByTestId("host-default-model")).toHaveTextContent(MODELS[1]!.id)
      expect(screen.getByTestId("host-default-model")).toHaveTextContent("Not configured on host")
    })
    const picker = await screen.findByRole("combobox")
    await waitFor(() => expect(picker).toHaveValue(MODELS[1]!.id))
    expect(screen.getByRole("button", { name: "Save installation default" })).toBeDisabled()
    await user.selectOptions(picker, MODELS[0]!.id)
    await user.selectOptions(picker, MODELS[1]!.id)
    expect(picker).toHaveValue(MODELS[0]!.id)
    expect(mocks.setAdminDefaultModel).not.toHaveBeenCalled()
  })

  it("shows host-reported local setup and prevents choosing an unconfigured model", async () => {
    mocks.auth.mockReturnValue({ status: "authenticated", role: "admin" })
    mocks.adminDefaultModel.mockResolvedValue({ modelId: MODELS[0]!.id })
    mocks.models.mockResolvedValue([MODELS[0], { ...MODELS[1], configured: false }, MODELS[2]])
    wrapRoutes()
    const rows = await screen.findAllByTestId("model-row")
    expect(rows[1]).toHaveTextContent("Not configured on host")
    expect(within(rows[1]!).getByRole("button")).toBeDisabled()
    expect(within(rows[2]!).getByRole("button")).toBeEnabled()
    const picker = screen.getByRole("combobox")
    expect(within(picker).getByRole("option", { name: /Fake Echo.*Not configured on host/ })).toBeDisabled()
    expect(within(picker).getByRole("option", { name: /Phi Local/ })).toBeEnabled()
  })

  it("renders reported fields, omits unreported context, and sets the browser default", async () => {
    const user = userEvent.setup()
    // A credential-shaped extra field must never reach the DOM.
    mocks.models.mockResolvedValueOnce([
      ...MODELS,
      {
        id: "tiny/zero",
        name: "Zero Context",
        providerID: "tiny",
        providerName: "Tiny Models",
        variants: [],
        contextLimit: 0,
        capabilities: { tools: true, reasoning: false, image: false },
        status: "deprecated",
        apiKey: "sk-do-not-render",
      },
      {
        id: "tiny/alpha",
        name: "Alpha Model",
        providerID: "tiny",
        providerName: "Tiny Models",
        variants: [],
        contextLimit: 1000,
        capabilities: { tools: false, reasoning: false, image: false },
        status: "alpha",
      },
      {
        id: "tiny/beta",
        name: "Beta Model",
        providerID: "tiny",
        providerName: "Tiny Models",
        variants: [],
        contextLimit: 1000,
        capabilities: { tools: false, reasoning: false, image: false },
        status: "beta",
      },
    ])
    wrapRoutes(["/settings/models"])
    const rows = await screen.findAllByTestId("model-row")
    expect(rows).toHaveLength(6)
    // Alpha/beta render their own localized status text, not just deprecated.
    const alpha = rows.find((row) => row.textContent.includes("Alpha Model"))!
    const beta = rows.find((row) => row.textContent.includes("Beta Model"))!
    expect(within(alpha).getByTestId("model-status")).toHaveTextContent("Alpha")
    expect(within(beta).getByTestId("model-status")).toHaveTextContent("Beta")
    const phi = rows.find((row) => row.textContent.includes("Zero Context"))!
    expect(phi).not.toHaveTextContent("Context window")
    expect(phi).toHaveTextContent("Deprecated")
    // Capabilities only where true.
    const gpt = rows.find((row) => row.textContent.includes("GPT X"))!
    // Reported context renders formatted on the row that reports it.
    expect(within(gpt).getByTestId("model-context")).toHaveTextContent("128,000")
    expect(gpt).toHaveTextContent("Tools")
    expect(gpt).toHaveTextContent("Reasoning")
    expect(gpt).not.toHaveTextContent("Image input")
    // No credential-shaped payload text anywhere.
    expect(document.body.textContent).not.toContain("sk-do-not-render")
    expect(document.body.textContent).not.toContain("apiKey")
    // Host default is read-only context.
    expect(await screen.findByTestId("host-default-model")).toHaveTextContent("GPT X")
    expect(screen.getByText("The backend defines this default. OpenChat currently displays it without changing it.")).toBeInTheDocument()
    expect(screen.getByTestId("host-default")).not.toHaveTextContent("OpenCode")

    // Browser-local copy: button name carries provider + model + id, the
    // marker and helper say this browser only (host default unchanged).
    await user.click(
      screen.getByRole("button", {
        name: /Use as default for new chats on this browser: OpenAI GPT X \(gpt-x\)/,
      }),
    )
    expect(JSON.parse(window.localStorage.getItem(COMPLETION_STORAGE_KEY) ?? "{}")).toMatchObject({
      model: "gpt-x",
    })
    expect(gpt).toHaveTextContent("Default on this browser")
    expect(
      screen.getByText(/This choice applies only in this browser; the host default below is unchanged\./),
    ).toBeInTheDocument()
    // Focus lifecycle (success): the activating button unmounted, so focus
    // settles displaced-only on the always-mounted status region.
    await waitFor(() => expect(screen.getByTestId("models-status")).toHaveFocus())
    expect(screen.getByTestId("models-status")).toHaveTextContent(
      "GPT X is now the default for new chats on this browser.",
    )

    // Clear-to-host-default symmetry: same status settle + announcement.
    await user.click(
      screen.getByRole("button", {
        name: /Use the host default instead: OpenAI GPT X \(gpt-x\)/,
      }),
    )
    expect(JSON.parse(window.localStorage.getItem(COMPLETION_STORAGE_KEY) ?? "{}")).toMatchObject({
      model: null,
    })
    await waitFor(() => expect(screen.getByTestId("models-status")).toHaveFocus())
    expect(screen.getByTestId("models-status")).toHaveTextContent(
      "New chats on this browser use the host default again.",
    )
    expect(gpt).not.toHaveTextContent("Default on this browser")
  })

  it("restores focus to the invoker when setting the browser model default fails", async () => {
    const user = userEvent.setup()
    completionControl.throwOnSet = true
    wrapRoutes(["/settings/models"])
    await screen.findAllByTestId("model-row")
    const button = screen.getByRole("button", {
      name: /Use as default for new chats on this browser: OpenAI GPT X/,
    })
    await user.click(button)
    await waitFor(() => expect(button).toHaveFocus())
    expect(screen.getByTestId("models-status")).not.toHaveTextContent("is now the default")
  })

  it("shows the empty state when the host reports no models", async () => {
    mocks.models.mockResolvedValueOnce([])
    wrapRoutes(["/settings/models"])
    expect(await screen.findByText(/No models are reported/)).toBeInTheDocument()
  })

  it("shows an error state with a working retry", async () => {
    const user = userEvent.setup()
    mocks.models
      .mockRejectedValueOnce(new Error("offline"))
      .mockRejectedValueOnce(new Error("still offline"))
    wrapRoutes(["/settings/models"])
    expect(await screen.findByText("The models could not be loaded.")).toBeInTheDocument()
    // Retry-return: the retry fails again, focus settles back to Retry.
    await user.click(screen.getByRole("button", { name: "Retry" }))
    await waitFor(() => expect(screen.getByTestId("models-retry")).toHaveFocus())
    await user.click(screen.getByTestId("models-retry"))
    expect(await screen.findAllByTestId("model-row")).not.toHaveLength(0)
  })

  it("labels the browser-local default in German", async () => {
    wrap(<ModelsSettings />, ["/settings/models"], "de")
    expect(await screen.findAllByTestId("model-row")).not.toHaveLength(0)
    expect(screen.getByText("Das Backend legt dieses Standardmodell fest. OpenChat zeigt es derzeit nur an.")).toBeInTheDocument()
    expect(screen.getByTestId("host-default")).not.toHaveTextContent("OpenCode")
    expect(
      screen.getByText(/Diese Auswahl gilt nur in diesem Browser/),
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", {
        name: /auf diesem Browser verwenden: OpenAI GPT X/,
      }),
    ).toBeInTheDocument()
  })
})
