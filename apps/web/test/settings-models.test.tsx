import { render, screen, waitFor, within } from "@testing-library/react"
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
  hostDefaultModel: vi.fn(),
  adminDefaultModel: vi.fn(),
}))

const authControl = vi.hoisted(() => ({ role: null as null | "operator" | "admin" | "super-admin" }))
vi.mock("../src/auth/provider", () => ({ useAuthOrNull: () => authControl.role ? { status: "authenticated", role: authControl.role, authMode: "sso" } : null }))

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

vi.mock("../src/api/client", () => ({ api: mocks }))

function defaults() {
  mocks.models.mockResolvedValue(MODELS)
  mocks.hostDefaultModel.mockResolvedValue({ model: MODELS[0] })
  mocks.adminDefaultModel.mockResolvedValue({ modelId: MODELS[0]!.id })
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
  authControl.role = null
  for (const fn of Object.values(mocks)) fn.mockReset()
  defaults()
})

afterEach(() => {
  window.localStorage.clear()
  delete document.documentElement.dataset.motion
})

describe("models sub-view", () => {
  it("does not show the sandbox without an authenticated admin", async () => {
    wrap(<ModelsSettings />)
    await screen.findAllByTestId("model-row")
    expect(screen.queryByTestId("model-rules-preview")).not.toBeInTheDocument()
  })
  it.each(["admin", "super-admin"] as const)("shows the local sandbox for %s", async (role) => {
    authControl.role = role
    wrap(<ModelsSettings />)
    expect(await screen.findByTestId("model-rules-preview")).toBeInTheDocument()
  })
  it("does not show the sandbox to an ordinary authenticated user", async () => {
    authControl.role = "operator"
    wrap(<ModelsSettings />)
    await screen.findAllByTestId("model-row")
    expect(screen.queryByTestId("model-rules-preview")).not.toBeInTheDocument()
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
