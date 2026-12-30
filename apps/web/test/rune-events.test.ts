import { cleanup, render, waitFor } from "@testing-library/react"
import { createElement } from "react"
import { describe, expect, it, vi } from "vitest"
import { parseRuneActionEvent, safeRunePropsJson } from "../src/rune/events"

const { loadRuneRuntime, mountRuneIsland, updateIsland, unmountIsland } = vi.hoisted(() => ({
  loadRuneRuntime: vi.fn(),
  mountRuneIsland: vi.fn(),
  updateIsland: vi.fn(),
  unmountIsland: vi.fn(),
}))

vi.mock("../src/i18n/provider", () => ({
  useI18n: () => ({ locale: "en" }),
}))

vi.mock("../src/rune/runtime", () => ({
  loadRuneRuntime,
}))

import { RuneSurface } from "../src/rune/RuneSurface"

const glue = {
  default: vi.fn().mockResolvedValue(undefined),
  set_locale: vi.fn(),
  mount_rune_island: mountRuneIsland,
}

describe("Rune island event boundary", () => {
  it("accepts only the action/payload envelope", () => {
    const payload = { path: "/settings/models" }
    expect(parseRuneActionEvent({ action: "navigate", payload })).toEqual({
      action: "navigate",
      payload,
    })
    const normalProps = {
      headingText: "Access token settings",
      rows: [{ label: "Password is not inspected in values", selected: true }],
      seat: 44,
    }
    expect(safeRunePropsJson(normalProps)).toBe(JSON.stringify(normalProps))
  })

  it("rejects flat, incomplete, and extended event details", () => {
    for (const detail of [
      { navigate: "/settings/models" },
      { action: "navigate" },
      { action: "", payload: {} },
      { action: "a".repeat(129), payload: {} },
      { action: "navigate", payload: null },
      { action: "navigate", payload: [] },
      { action: "navigate", payload: {}, extra: true },
      Object.defineProperty({}, "action", { get: () => "navigate", enumerable: true }),
    ]) {
      expect(parseRuneActionEvent(detail)).toBeNull()
    }
    for (const key of [
      "passphrase",
      "pass phrase",
      "jwt",
      "j.w.t",
      "bearer",
      "bea-rer",
      "password",
      "api_key",
      "access-key",
    ]) {
      expect(safeRunePropsJson({ nested: [{ [key]: "not-inspected-value" }] })).toBeNull()
    }
    const cyclic: Record<string, unknown> = {}
    cyclic.self = cyclic
    expect(safeRunePropsJson(cyclic)).toBeNull()
    expect(safeRunePropsJson({ sparse: new Array(0xffff_ffff) })).toBeNull()
    const largeValue = "x".repeat(2 * 1024 * 1024)
    expect(safeRunePropsJson({ first: largeValue, second: largeValue })).toBeNull()
  })

  it("fails closed for throwing proxy traps and never mounts or updates rejected props", async () => {
    const hostile = new Proxy(
      {},
      {
        ownKeys() {
          throw new Error("trap")
        },
      },
    )
    expect(parseRuneActionEvent(hostile)).toBeNull()
    expect(safeRunePropsJson(hostile)).toBeNull()

    vi.clearAllMocks()
    loadRuneRuntime.mockResolvedValue(glue)
    mountRuneIsland.mockReturnValue({
      update: updateIsland,
      unmount: unmountIsland,
    })

    const invalid = render(
      createElement(RuneSurface, {
        island: "openchat-test",
        props: { nested: [{ "pass phrase": "planted-secret" }] },
      }),
    )
    await waitFor(() => {
      expect(invalid.getByTestId("rune-surface")).toHaveAttribute("data-rune-status", "unavailable")
    })
    expect(loadRuneRuntime).not.toHaveBeenCalled()
    expect(mountRuneIsland).not.toHaveBeenCalled()
    expect(updateIsland).not.toHaveBeenCalled()
    cleanup()

    const oversizedValue = "x".repeat(4 * 1024 * 1024 + 1)
    const oversized = render(
      createElement(RuneSurface, {
        island: "openchat-test",
        props: { content: oversizedValue },
      }),
    )
    await waitFor(() => {
      expect(oversized.getByTestId("rune-surface")).toHaveAttribute(
        "data-rune-status",
        "unavailable",
      )
    })
    expect(loadRuneRuntime).not.toHaveBeenCalled()
    expect(mountRuneIsland).not.toHaveBeenCalled()
    cleanup()

    const surface = render(
      createElement(RuneSurface, {
        island: "openchat-test",
        props: { label: "first", nested: { selected: true } },
      }),
    )
    await waitFor(() => expect(mountRuneIsland).toHaveBeenCalledTimes(1))
    expect(mountRuneIsland.mock.calls[0]?.[2]).toBe('{"label":"first","nested":{"selected":true}}')
    updateIsland.mockClear()

    surface.rerender(
      createElement(RuneSurface, {
        island: "openchat-test",
        props: { label: "second", nested: { selected: false } },
      }),
    )
    await waitFor(() => {
      expect(updateIsland).toHaveBeenCalledWith(
        '{"label":"second","nested":{"selected":false}}',
      )
    })
    updateIsland.mockClear()

    surface.rerender(
      createElement(RuneSurface, {
        island: "openchat-test",
        props: { nested: { "j.w.t": "planted-secret" } },
      }),
    )
    await waitFor(() => expect(unmountIsland).toHaveBeenCalledTimes(1))
    expect(mountRuneIsland).toHaveBeenCalledTimes(1)
    expect(updateIsland).not.toHaveBeenCalled()
    surface.unmount()

    mountRuneIsland.mockClear()
    updateIsland.mockClear()
    unmountIsland.mockClear()
    const sizedSurface = render(
      createElement(RuneSurface, {
        island: "openchat-test",
        props: { content: "small" },
      }),
    )
    // Mount schedules the ready effect; let its valid update finish before testing rejection.
    await waitFor(() => expect(updateIsland).toHaveBeenCalledWith('{"content":"small"}'))
    updateIsland.mockClear()
    sizedSurface.rerender(
      createElement(RuneSurface, {
        island: "openchat-test",
        props: { content: oversizedValue },
      }),
    )
    await waitFor(() => expect(unmountIsland).toHaveBeenCalledTimes(1))
    expect(mountRuneIsland).toHaveBeenCalledTimes(1)
    expect(updateIsland).not.toHaveBeenCalled()
  })
})
