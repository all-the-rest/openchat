import { act, render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { RouterProvider, createMemoryRouter } from "react-router-dom"
import { describe, expect, it, vi } from "vitest"
import { Transcript } from "../src/chat/Transcript"
import { diagnosticsLinkSeat } from "../src/components/DiagnosticsLink"
import { I18nProvider } from "../src/i18n/provider"

const seen = vi.hoisted(() => [] as Array<{ island: string; props: Record<string, unknown> }>)

// jsdom has no wasm: record the island contract while the host link keeps the
// accessible/visible label and navigation.
vi.mock("../src/rune/RuneSurface", () => ({
  RuneSurface: ({ island, props, className }: {
    island: string
    props: Record<string, unknown>
    className?: string
  }) => {
    seen.push({ island, props })
    return <div data-testid="rune-surface" data-rune-island={island} className={className} />
  },
}))

/**
 * Issue #219: a failed transcript keeps navigation and pairs Retry with a
 * secondary Diagnostics link that lands on /settings without replacing the
 * failed route in history; loading and empty states carry no such link.
 */

function renderAt(path: string) {
  const router = createMemoryRouter(
    [
      {
        path: "/c/1",
        element: <Transcript messages={[]} loading={false} failed onRetry={vi.fn()} />,
      },
      { path: "/settings", element: <p>settings page</p> },
    ],
    { initialEntries: [path] },
  )
  render(
    <I18nProvider initialLocale="en">
      <RouterProvider router={router} />
    </I18nProvider>,
  )
  return router
}

describe("transcript error diagnostics", () => {
  it("links Diagnostics beside Retry and keeps the failed route in history", async () => {
    const user = userEvent.setup()
    const router = renderAt("/c/1")

    expect(screen.getByText("Messages could not be loaded.")).toBeInTheDocument()
    const diagnostics = screen.getByRole("link", { name: "Diagnostics" })
    expect(diagnostics).toHaveAttribute("href", "/settings")
    expect(diagnostics).toHaveAttribute("data-testid", "diagnostics-link")
    expect(diagnostics.className).toContain("btn btn-ghost btn-sm relative pointer-coarse:min-h-11")
    expect(diagnostics).toHaveTextContent("Diagnostics")
    expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument()

    // The a11y-hidden island paints the visual label over the host fallback text.
    expect(diagnosticsLinkSeat(false)).toBe(32)
    expect(diagnosticsLinkSeat(true)).toBe(44)
    const surface = within(diagnostics).getByTestId("rune-surface")
    expect(surface.parentElement).toHaveAttribute("aria-hidden", "true")
    expect(surface.parentElement?.className).toContain("absolute inset-0")
    expect(surface).toHaveAttribute("data-rune-island", "openchat-diagnostics-link")
    expect(surface.className).toBe("h-full w-full")
    expect(seen.at(-1)).toEqual({
      island: "openchat-diagnostics-link",
      props: { labelText: "Diagnostics", seat: diagnosticsLinkSeat(false) },
    })

    await user.click(diagnostics)
    expect(await screen.findByText("settings page")).toBeInTheDocument()

    // A push, not a replace: Back returns to the failed transcript.
    await act(async () => {
      await router.navigate(-1)
    })
    expect(await screen.findByText("Messages could not be loaded.")).toBeInTheDocument()
  })

  it("shows no Diagnostics link while loading or empty", async () => {
    const router = createMemoryRouter(
      [
        {
          path: "/c/1",
          element: <Transcript messages={[]} loading failed={false} onRetry={vi.fn()} />,
        },
        {
          path: "/c/2",
          element: <Transcript messages={[]} loading={false} failed={false} onRetry={vi.fn()} />,
        },
      ],
      { initialEntries: ["/c/1"] },
    )
    render(
      <I18nProvider initialLocale="en">
        <RouterProvider router={router} />
      </I18nProvider>,
    )
    expect(screen.queryByTestId("diagnostics-link")).toBeNull()

    await act(async () => {
      await router.navigate("/c/2")
    })
    expect(screen.queryByTestId("diagnostics-link")).toBeNull()
  })
})
