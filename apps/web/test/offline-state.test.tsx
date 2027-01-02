import { act, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { setStorageScope } from "../src/storage/scope"
import { useAuthOrNull } from "../src/auth/provider"
import { Composer } from "../src/chat/Composer"
import { OfflineBanner } from "../src/components/OfflineBanner"
import { I18nProvider } from "../src/i18n/provider"

vi.mock("../src/auth/provider", async (importOriginal) => {
  const original = await importOriginal<typeof import("../src/auth/provider")>()
  return { ...original, useAuthOrNull: vi.fn(() => null) }
})

function setAccount(user: string, role: "member" | null) {
  setStorageScope(user)
  vi.mocked(useAuthOrNull).mockReturnValue({
    user, role: role && "admin", status: "authenticated", displayName: null, authMode: null,
    signIn: vi.fn(), signOut: vi.fn(), retry: vi.fn(),
  })
}

function setOnline(online: boolean): void {
  act(() => {
    Object.defineProperty(navigator, "onLine", { configurable: true, value: online })
    window.dispatchEvent(new Event(online ? "online" : "offline"))
  })
}

function renderShell() {
  render(
    <I18nProvider initialLocale="en">
      <OfflineBanner />
      <Composer onSend={vi.fn()} onStop={vi.fn()} running={false} />
    </I18nProvider>,
  )
}

afterEach(() => { setOnline(true); vi.mocked(useAuthOrNull).mockReturnValue(null) })

describe("offline state", () => {
  it("shows a polite banner only while the browser is offline", () => {
    renderShell()
    expect(screen.queryByTestId("offline-banner")).toBeNull()

    setOnline(false)
    const banner = screen.getByTestId("offline-banner")
    expect(banner).toHaveAttribute("role", "status")
    expect(banner).toHaveAttribute("aria-live", "polite")
    expect(banner).toHaveTextContent("You are offline")
    expect(banner).toHaveTextContent("Reconnect to continue")

    setOnline(true)
    expect(screen.queryByTestId("offline-banner")).toBeNull()
  })

  it("disables the composer and explains why while offline", () => {
    renderShell()
    setOnline(false)

    const textarea = screen.getByTestId("composer")
    expect(textarea).toBeDisabled()
    expect(screen.getByTestId("send")).toBeDisabled()
    expect(screen.getByText("Sending is unavailable while offline. Reconnect to start a new prompt."))
      .toBeInTheDocument()
    expect(screen.getByTestId("send")).toHaveAttribute(
      "aria-describedby",
      "offline-banner offline-composer-hint",
    )

    setOnline(true)
    expect(textarea).toBeEnabled()
    expect(screen.queryByText("Sending is unavailable while offline. Reconnect to start a new prompt."))
      .toBeNull()
  })
})


describe("offline draft in an authenticated existing chat", () => {
  function mounted(onSend = vi.fn()) {
    return { onSend, ...render(<I18nProvider initialLocale="en">
      <Composer sessionID="session-a" draftKey="session-a" onSend={onSend} onStop={vi.fn()} running={false} />
    </I18nProvider>) }
  }
  it("retains edited text, no dispatch until explicit online send", () => {
    setAccount("owner", "member")
    const { onSend, unmount } = mounted()
    setOnline(false)
    const input = screen.getByTestId("composer")
    expect(input).toBeEnabled()
    fireEvent.change(input, { target: { value: "offline draft" } })
    fireEvent.keyDown(input, { key: "Enter" })
    expect(screen.getByTestId("send")).toBeDisabled()
    expect(screen.queryByTestId("attach-button")).toBeNull()
    expect(onSend).not.toHaveBeenCalled()
    expect(localStorage.getItem("openchat.user:owner:openchat.draft.session-a")).toBe("offline draft")
    unmount()
    mounted(onSend)
    expect(screen.getByTestId("composer")).toHaveValue("offline draft")
    setOnline(true)
    expect(onSend).not.toHaveBeenCalled()
    expect(screen.getByTestId("send")).toBeEnabled()
    fireEvent.click(screen.getByTestId("send"))
    expect(onSend).toHaveBeenCalledExactlyOnceWith("offline draft")
  })
  it("does not enable the offline field for a remembered account", () => {
    setAccount("owner", null)
    setOnline(false)
    mounted()
    expect(screen.getByTestId("composer")).toBeDisabled()
  })
  it("checks the account again before an old field writes", () => {
    setAccount("owner", "member")
    setOnline(false)
    mounted()
    const input = screen.getByTestId("composer")
    setStorageScope("other")
    fireEvent.change(input, { target: { value: "must not leak" } })
    expect(localStorage.getItem("openchat.user:other:openchat.draft.session-a")).toBeNull()
    expect(localStorage.getItem("openchat.user:owner:openchat.draft.session-a")).toBeNull()
  })
  it("warns when clearing a draft does not remove its stored copy", () => {
    setAccount("owner", "member")
    const key = "openchat.user:owner:openchat.draft.session-a"
    localStorage.setItem(key, "old text")
    setOnline(false)
    mounted()
    const spy = vi.spyOn(Storage.prototype, "removeItem").mockImplementation(() => { throw new Error("unavailable") })
    try {
      fireEvent.change(screen.getByTestId("composer"), { target: { value: "" } })
      expect(screen.getByText("The saved draft could not be removed. It may return on reload.")).toBeInTheDocument()
      expect(screen.getByTestId("composer")).toHaveValue("")
      expect(localStorage.getItem(key)).toBe("old text")
    } finally { spy.mockRestore() }
  })
  it("warns visibly when device storage cannot be confirmed", () => {
    setAccount("owner", "member")
    setOnline(false)
    mounted()
    const spy = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("unavailable") })
    try {
      fireEvent.change(screen.getByTestId("composer"), { target: { value: "unsaved text" } })
      expect(screen.getByText("This draft is not confirmed saved on this device. Keep this tab open.")).toBeInTheDocument()
      expect(screen.getByTestId("composer")).toHaveValue("unsaved text")
    } finally { spy.mockRestore() }
  })
  it("keeps a visible offline draft after reconnect and an online remount until explicitly discarded", () => {
    setAccount("owner", "member")
    const { onSend, unmount } = mounted()
    setOnline(false)
    fireEvent.change(screen.getByTestId("composer"), { target: { value: "pending local text" } })
    unmount()
    const second = mounted(onSend)
    setOnline(true)
    expect(localStorage.getItem("openchat.user:owner:openchat.offlineDraftPending.session-a")).toBe("1")
    second.unmount()
    mounted(onSend)
    expect(screen.getByTestId("local-draft-notice")).toHaveTextContent("Nothing is sent on reconnect")
    expect(screen.getByTestId("composer")).toHaveValue("pending local text")
    expect(onSend).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole("button", { name: "Discard local draft" }))
    expect(screen.getByTestId("composer")).toHaveValue("")
    expect(screen.queryByTestId("local-draft-notice")).toBeNull()
    expect(localStorage.getItem("openchat.user:owner:openchat.draft.session-a")).toBeNull()
    expect(localStorage.getItem("openchat.user:owner:openchat.offlineDraftPending.session-a")).toBeNull()
    expect(onSend).not.toHaveBeenCalled()
  })

  it("does not mark an ordinary online draft as offline pending", () => {
    setAccount("owner", "member")
    mounted()
    fireEvent.change(screen.getByTestId("composer"), { target: { value: "ordinary online text" } })
    expect(screen.queryByTestId("local-draft-notice")).toBeNull()
    expect(localStorage.getItem("openchat.user:owner:openchat.offlineDraftPending.session-a")).toBeNull()
  })

  it("keeps editor text when discard cannot remove the stored copy", () => {
    setAccount("owner", "member")
    setOnline(false)
    const { onSend } = mounted()
    const key = "openchat.user:owner:openchat.draft.session-a"
    fireEvent.change(screen.getByTestId("composer"), { target: { value: "keep this" } })
    const spy = vi.spyOn(Storage.prototype, "removeItem").mockImplementation(() => { throw new Error("unavailable") })
    try {
      fireEvent.click(screen.getByRole("button", { name: "Discard local draft" }))
      expect(screen.getByText("The draft could not be discarded. Your text remains in the editor.")).toBeInTheDocument()
      expect(screen.getByTestId("composer")).toHaveValue("keep this")
      expect(localStorage.getItem(key)).toBe("keep this")
      expect(onSend).not.toHaveBeenCalled()
    } finally { spy.mockRestore() }
  })

  it("refuses to discard a changed draft or another account's draft", () => {
    setAccount("owner", "member")
    setOnline(false)
    mounted()
    const key = "openchat.user:owner:openchat.draft.session-a"
    const other = "openchat.user:other:openchat.draft.session-a"
    fireEvent.change(screen.getByTestId("composer"), { target: { value: "visible text" } })
    localStorage.setItem(key, "newer tab text")
    fireEvent.click(screen.getByRole("button", { name: "Discard local draft" }))
    expect(localStorage.getItem(key)).toBe("newer tab text")
    expect(screen.getByTestId("composer")).toHaveValue("visible text")
    localStorage.setItem(other, "other account text")
    setStorageScope("other")
    fireEvent.click(screen.getByRole("button", { name: "Discard local draft" }))
    expect(localStorage.getItem(other)).toBe("other account text")
    expect(localStorage.getItem(key)).toBe("newer tab text")
  })

})
