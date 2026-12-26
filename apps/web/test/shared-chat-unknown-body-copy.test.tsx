import { cleanup, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useRef } from "react"
import type { SharedChat } from "@openchat/contracts"
import { MemoryRouter, Route, Routes } from "react-router-dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { getI18n } from "../src/i18n"
import { I18nProvider, useI18n } from "../src/i18n/provider"
import {
  SHARED_CHAT_UNKNOWN_BODY_COPY_MAX_SEAT,
  SHARED_CHAT_UNKNOWN_BODY_COPY_MIN_SEAT,
  SharedChatPage,
  sharedChatUnknownBodyCopySeat,
} from "../src/pages/SharedChatPage"

const harness = vi.hoisted(() => ({
  seen: [] as Array<{ instance: number; island: string; props: Record<string, unknown> }>,
  nextInstance: 0,
}))

// jsdom has no wasm: record the strict island contract and track the mounted
// RuneSurface instance while the host DOM keeps the accessible copy/controls.
// Rust tests cover visuals, AA inks and a11y hiding.
vi.mock("../src/rune/RuneSurface", () => ({
  RuneSurface: ({
    island,
    props,
    className,
  }: {
    island: string
    props: Record<string, unknown>
    className?: string
  }) => {
    const instance = useRef<number | null>(null)
    if (instance.current === null) instance.current = ++harness.nextInstance
    const entry = { instance: instance.current, island, props }
    const serialized = JSON.stringify(entry)
    if (!harness.seen.some((prev) => JSON.stringify(prev) === serialized)) {
      harness.seen.push(entry)
    }
    return (
      <div
        data-testid="rune-surface"
        data-rune-island={island}
        data-rune-status="ready"
        data-rune-instance={instance.current}
        className={className}
      />
    )
  },
}))

const ISLAND = "openchat-shared-chat-unknown-body-copy"
const READONLY_ISLAND = "openchat-shared-chat-readonly-note-copy"
const SEAT_VAR = "--shared-chat-unknown-body-copy-seat"

const EN_BODY = "It may have expired or been revoked, or the chat was deleted."
const DE_BODY =
  "Er ist möglicherweise abgelaufen oder wurde zurückgezogen, oder der Chat wurde gelöscht."
const EN_READONLY =
  "Read-only view. Messages are shown as text without tools or attachments."

const CHAT: SharedChat = {
  title: "Planning notes",
  createdAt: 1_700_000_000_000,
  expiresAt: 1_800_000_000_000,
  messages: [
    { id: "m1", role: "user", text: "What is the plan?", created: 1 },
    { id: "m2", role: "assistant", text: "Ship it.", created: 2 },
  ],
}

function LocaleSwitch() {
  const { setLocale } = useI18n()
  return (
    <button type="button" data-testid="switch-locale" onClick={() => setLocale("de")}>
      de
    </button>
  )
}

function renderShared(
  client: { sharedChat: (token: string) => Promise<SharedChat> },
  locale: "en" | "de" = "en",
  withSwitch = false,
) {
  return render(
    <I18nProvider initialLocale={locale}>
      {withSwitch ? <LocaleSwitch /> : null}
      <MemoryRouter initialEntries={["/shared/token-1"]}>
        <Routes>
          <Route path="/shared/:token" element={<SharedChatPage client={client} />} />
        </Routes>
      </MemoryRouter>
    </I18nProvider>,
  )
}

function renderMissingToken(locale: "en" | "de" = "en") {
  return render(
    <I18nProvider initialLocale={locale}>
      <MemoryRouter initialEntries={["/shared"]}>
        <Routes>
          <Route path="/shared" element={<SharedChatPage />} />
        </Routes>
      </MemoryRouter>
    </I18nProvider>,
  )
}

function bodyIslands() {
  return harness.seen.filter((entry) => entry.island === ISLAND)
}

function bodyBox(body = EN_BODY) {
  const p = screen.getByText(body, { selector: "p" })
  return { body: p, wrapper: p.parentElement as HTMLElement }
}

function bodyOverlay(body?: string) {
  return bodyBox(body).wrapper.querySelector('[aria-hidden="true"]')
}

beforeEach(() => {
  window.localStorage.clear()
  window.sessionStorage.clear()
  harness.seen.length = 0
  harness.nextInstance = 0
})

afterEach(() => {
  cleanup()
  window.localStorage.clear()
  window.sessionStorage.clear()
})

describe("shared chat unknown body copy island (#165, #261)", () => {
  it("computes exact host seats for en/de, the floor and the cap", () => {
    // 20*lines over 20 conservative code-point columns.
    expect([...EN_BODY].length).toBe(61)
    expect([...DE_BODY].length).toBe(88)
    expect(sharedChatUnknownBodyCopySeat(EN_BODY)).toBe(80)
    expect(sharedChatUnknownBodyCopySeat(DE_BODY)).toBe(100)
    expect(SHARED_CHAT_UNKNOWN_BODY_COPY_MIN_SEAT).toBe(20)
    expect(SHARED_CHAT_UNKNOWN_BODY_COPY_MAX_SEAT).toBe(160)
    expect(sharedChatUnknownBodyCopySeat("x")).toBe(20)
    expect(sharedChatUnknownBodyCopySeat("")).toBe(20)
    expect(sharedChatUnknownBodyCopySeat("x".repeat(20 * 8))).toBe(160)
    expect(sharedChatUnknownBodyCopySeat("x".repeat(20 * 9))).toBeNull()
    expect(sharedChatUnknownBodyCopySeat("x".repeat(1_000))).toBeNull()
    expect(sharedChatUnknownBodyCopySeat("界".repeat(400))).toBeNull()
  })

  it("mounts only in the unknown branch with strict props and confines the overlay to one paragraph", async () => {
    const { ApiError } = await import("../src/api/transport")
    const client = {
      sharedChat: vi.fn(async () => { throw new ApiError(404, "nope", "share_unknown") }),
    }
    renderShared(client)

    const frame = await screen.findByTestId("shared-chat-unavailable")
    expect(frame).toHaveClass("mx-auto", "w-full", "max-w-[768px]", "px-4", "py-10")
    const heading = screen.getByRole("heading", { name: "This link is not available", level: 1 })
    expect(heading).toHaveClass("text-xl", "font-semibold")
    await waitFor(() => expect(document.title).toBe("This link is not available"))
    expect(screen.queryByRole("button", { name: "Retry" })).not.toBeInTheDocument()

    const { body, wrapper } = bodyBox()
    expect(body).toHaveClass("text-sm", "text-secondary", "break-words")
    expect(wrapper.parentElement).toBe(frame)
    expect(heading.parentElement).toBe(frame)
    expect(wrapper).toHaveClass("relative", "mt-2", "min-h-[var(--shared-chat-unknown-body-copy-seat)]")
    expect(wrapper.style.getPropertyValue(SEAT_VAR)).toBe("80px")
    const overlay = bodyOverlay()
    expect(overlay).toHaveClass(
      "pointer-events-none", "absolute", "inset-x-0", "top-0",
      "h-[var(--shared-chat-unknown-body-copy-seat)]",
    )
    expect(overlay?.querySelector(`[data-rune-island="${ISLAND}"]`))
      .toHaveClass("h-[var(--shared-chat-unknown-body-copy-seat)]", "w-full")
    expect(overlay!.contains(heading)).toBe(false)
    expect(overlay!.contains(body)).toBe(false)

    expect(client.sharedChat).toHaveBeenCalledWith("token-1")
    expect(bodyIslands()).toHaveLength(1)
    expect(bodyIslands().at(0)!.island).toBe(ISLAND)
    expect(bodyIslands().at(0)!.props).toEqual({ bodyText: EN_BODY, seat: 80 })
    expect(Object.keys(bodyIslands().at(0)!.props)).toEqual(["bodyText", "seat"])
    expect(JSON.stringify(harness.seen)).not.toContain("token-1")
    expect(harness.seen.every((entry) => entry.island !== READONLY_ISLAND)).toBe(true)
  })

  it("passes German props with the exact 100 pt seat in the missing-token unknown branch", () => {
    renderMissingToken("de")
    expect(screen.getByText(DE_BODY, { selector: "p" }))
      .toHaveClass("text-sm", "text-secondary", "break-words")
    expect(bodyBox(DE_BODY).wrapper.style.getPropertyValue(SEAT_VAR)).toBe("100px")
    expect(bodyIslands().at(-1)!.props).toEqual({ bodyText: DE_BODY, seat: 100 })
    expect(Object.keys(bodyIslands().at(-1)!.props)).toEqual(["bodyText", "seat"])
    expect(JSON.stringify(harness.seen)).not.toContain("token-1")
  })

  it("updates the same island instance on a locale switch in the unknown branch", async () => {
    const user = userEvent.setup()
    const { ApiError } = await import("../src/api/transport")
    renderShared(
      { sharedChat: vi.fn(async () => { throw new ApiError(404, "nope", "share_unknown") }) },
      "en",
      true,
    )
    expect(await screen.findByTestId("shared-chat-unavailable")).toBeInTheDocument()
    const initial = bodyIslands().at(-1)
    expect(initial?.props).toEqual({ bodyText: EN_BODY, seat: 80 })

    await user.click(screen.getByTestId("switch-locale"))
    expect(screen.getByText(DE_BODY, { selector: "p" }))
      .toHaveClass("text-sm", "text-secondary", "break-words")
    expect(bodyBox(DE_BODY).wrapper.style.getPropertyValue(SEAT_VAR)).toBe("100px")
    expect(document.querySelector(`[data-rune-island="${ISLAND}"]`))
      .toHaveAttribute("data-rune-instance", String(initial!.instance))
    expect(bodyIslands().at(-1)).toEqual({
      instance: initial!.instance,
      island: ISLAND,
      props: { bodyText: DE_BODY, seat: 100 },
    })
    expect(Object.keys(bodyIslands().at(-1)!.props)).toEqual(["bodyText", "seat"])
  })

  it("mounts no island in loading, ready or failed branches and keeps retry outside any overlay", async () => {
    let fail!: (error: unknown) => void
    const { ApiError } = await import("../src/api/transport")
    const sharedChat = vi
      .fn()
      .mockImplementationOnce(() => new Promise<SharedChat>((_done, reject) => { fail = reject }))
      .mockResolvedValueOnce(CHAT)
    renderShared({ sharedChat })

    // Loading branch.
    expect(screen.getByTestId("shared-chat-loading")).toBeInTheDocument()
    expect(screen.queryByText(EN_BODY)).toBeNull()
    expect(bodyIslands()).toEqual([])

    // Failed branch: retry button stays host-owned and the island is absent.
    fail(new ApiError(503, "down"))
    const retry = await screen.findByRole("button", { name: "Retry" })
    expect(screen.getByTestId("shared-chat-unavailable"))
      .toHaveTextContent("The shared chat could not be loaded.")
    expect(bodyIslands()).toEqual([])
    expect(document.querySelector(`[data-rune-island="${ISLAND}"]`)).toBeNull()
    expect(retry.parentElement?.querySelector('[aria-hidden="true"]')).toBeNull()

    // Retry resolves to ready: W16 readonly-note island only.
    await userEvent.click(retry)
    expect(await screen.findByTestId("shared-chat")).toBeInTheDocument()
    expect(screen.queryByText(EN_BODY)).toBeNull()
    expect(bodyIslands()).toEqual([])
    expect(harness.seen.filter((entry) => entry.island === READONLY_ISLAND))
      .toHaveLength(1)
    expect(screen.getByText(EN_READONLY, { selector: "p" }))
      .toHaveClass("text-xs", "text-muted", "break-words")
  })

  it("missing token mounts the unknown island without calling the API", () => {
    renderMissingToken("en")
    expect(screen.getByTestId("shared-chat-unavailable"))
      .toHaveTextContent("This link is not available")
    expect(screen.getByText(EN_BODY, { selector: "p" }))
      .toHaveClass("text-sm", "text-secondary", "break-words")
    expect(bodyIslands()).toEqual([
      { instance: 1, island: ISLAND, props: { bodyText: EN_BODY, seat: 80 } },
    ])
  })

  it("omits the island above the cap and keeps the visible break-words DOM body in en and de", () => {
    const oversized = "x".repeat(20 * 9)
    expect(sharedChatUnknownBodyCopySeat(oversized)).toBeNull()
    const enI18n = getI18n("en")
    const deI18n = getI18n("de")

    for (const locale of ["en", "de"] as const) {
      const i18n = locale === "en" ? enI18n : deI18n
      const original = locale === "en" ? EN_BODY : DE_BODY
      i18n.load({ [locale]: { "share.unknownBody": oversized } })
      try {
        cleanup()
        harness.seen.length = 0
        harness.nextInstance = 0
        renderMissingToken(locale)
        expect(screen.getByTestId("shared-chat-unavailable")).toBeInTheDocument()
        const p = screen.getByText(oversized, { selector: "p" })
        expect(p).toHaveClass("text-sm", "text-secondary", "break-words")
        const wrapper = p.parentElement as HTMLElement
        expect(wrapper).toHaveClass("mt-2")
        expect(wrapper).not.toHaveClass("relative", "min-h-[var(--shared-chat-unknown-body-copy-seat)]")
        expect(wrapper.style.getPropertyValue(SEAT_VAR)).toBe("0px")
        expect(wrapper.querySelector('[aria-hidden="true"]')).toBeNull()
        expect(document.querySelector(`[data-rune-island="${ISLAND}"]`)).toBeNull()
        expect(bodyIslands()).toEqual([])
      } finally {
        i18n.load({ [locale]: { "share.unknownBody": original } })
      }
    }
  })
})
