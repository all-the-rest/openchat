import type { EventEnvelope } from "@openchat/contracts"
import { act, fireEvent, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { BrowserPaneSlot } from "../src/browser/BrowserPane"
import { I18nProvider } from "../src/i18n/provider"
import { ApiError } from "../src/api/transport"

const mocks = vi.hoisted(() => ({
  attach: vi.fn(),
  detach: vi.fn(),
  control: vi.fn(),
  setControl: vi.fn(),
  action: vi.fn(),
  signin: vi.fn(),
  frameURL: vi.fn(
    (sessionID: string, frameID: string) =>
      `/api/sessions/${sessionID}/browser/frames/${encodeURIComponent(frameID)}`,
  ),
}))

vi.mock("../src/browser/api", () => ({ browserApi: mocks }))

/** Captured SSE subscriptions: the pane follows browser events from them. */
const listeners = vi.hoisted(() => new Set<(event: EventEnvelope) => void>())

vi.mock("../src/api/events", () => ({
  useEventStreamOrNull: () => ({
    connection: "open",
    reconnect: 0,
    subscribe: (listener: (event: EventEnvelope) => void) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }),
}))

const SESSION = "ses_browser"

function renderPane() {
  return render(
    <I18nProvider initialLocale="en">
      <BrowserPaneSlot sessionID={SESSION} />
    </I18nProvider>,
  )
}

function emit(event: Partial<EventEnvelope> & { type: string; data: Record<string, unknown> }) {
  act(() => {
    for (const listener of listeners) {
      listener({ id: "evt_1", created: 0, ...event })
    }
  })
}

function frameEvent() {
  emit({
    type: "browser.frame",
    data: { sessionID: SESSION, frameID: "frame_1", tabID: "tab_1", width: 1280, height: 720 },
  })
}

beforeEach(() => {
  for (const mock of Object.values(mocks)) mock.mockReset()
  mocks.frameURL.mockImplementation(
    (sessionID: string, frameID: string) =>
      `/api/sessions/${sessionID}/browser/frames/${encodeURIComponent(frameID)}`,
  )
  mocks.control.mockResolvedValue({ control: "agent", leaseExpiresAt: null })
  mocks.detach.mockResolvedValue(undefined)
  listeners.clear()
})

/** jsdom has no image decoding: the natural size is a plain readable property. */
function setNaturalSize(image: HTMLElement, width: number, height: number) {
  Object.defineProperty(image, "naturalWidth", { configurable: true, value: width })
  Object.defineProperty(image, "naturalHeight", { configurable: true, value: height })
}

describe("browser pane", () => {
  it("attaches as viewer, shows frames read-only and detaches", async () => {
    const user = userEvent.setup()
    mocks.attach.mockResolvedValue({ attachmentID: "att_1", role: "viewer", protocol: 1 })
    mocks.detach.mockResolvedValue(undefined)
    renderPane()

    await user.click(screen.getByTestId("browser-toggle"))
    await user.click(screen.getByTestId("browser-attach-viewer"))
    expect(mocks.attach).toHaveBeenCalledWith(SESSION, {
      surface: "browser",
      version: 1,
      capabilities: {},
      role: "viewer",
    })
    expect(await screen.findByTestId("browser-role")).toHaveTextContent("Watching as viewer")

    frameEvent()
    const frame = await screen.findByTestId("browser-frame")
    expect(frame).toHaveAttribute("src", `/api/sessions/${SESSION}/browser/frames/frame_1`)

    // A viewer has no input controls at all.
    expect(screen.queryByTestId("browser-control-toggle")).toBeNull()
    expect(screen.queryByTestId("browser-signin")).toBeNull()

    await user.click(screen.getByTestId("browser-detach"))
    expect(mocks.detach).toHaveBeenCalledWith(SESSION, "att_1")
    expect(await screen.findByTestId("browser-attach-viewer")).toBeInTheDocument()
  })

  it("shows controller input, takes the lease and maps clicks to page coordinates", async () => {
    const user = userEvent.setup()
    mocks.attach.mockResolvedValue({ attachmentID: "att_2", role: "controller", protocol: 1 })
    mocks.setControl.mockResolvedValue({ control: "owner", leaseExpiresAt: 123 })
    mocks.action.mockResolvedValue({ ok: true })
    renderPane()

    await user.click(screen.getByTestId("browser-toggle"))
    await user.click(screen.getByTestId("browser-attach-controller"))
    expect(await screen.findByTestId("browser-control-toggle")).toBeInTheDocument()
    frameEvent()

    await user.click(screen.getByTestId("browser-control-toggle"))
    expect(mocks.setControl).toHaveBeenCalledWith(SESSION, { control: "owner" })
    expect(await screen.findByTestId("browser-control")).toHaveTextContent("You hold control.")

    const image = await screen.findByTestId("browser-frame")
    image.getBoundingClientRect = () =>
      ({ left: 0, top: 0, width: 640, height: 360 }) as DOMRect
    setNaturalSize(image, 1280, 720)
    fireEvent.click(image, { clientX: 320, clientY: 180 })
    expect(mocks.action).toHaveBeenCalledWith(SESSION, {
      attachmentID: "att_2",
      action: "click",
      tabID: "tab_1",
      args: { x: 640, y: 360 },
    })
  })

  it("maps clicks to the image's natural size when the metadata disagrees", async () => {
    const user = userEvent.setup()
    mocks.attach.mockResolvedValue({ attachmentID: "att_5", role: "controller", protocol: 1 })
    mocks.control.mockResolvedValue({ control: "agent", leaseExpiresAt: null })
    mocks.action.mockResolvedValue({ ok: true })
    renderPane()

    await user.click(screen.getByTestId("browser-toggle"))
    await user.click(screen.getByTestId("browser-attach-controller"))
    // Metadata says 1280x720, the delivered JPEG is 800x600 (Hans #160).
    frameEvent()
    const image = await screen.findByTestId("browser-frame")
    image.getBoundingClientRect = () =>
      ({ left: 0, top: 0, width: 640, height: 320 }) as DOMRect
    setNaturalSize(image, 800, 600)

    fireEvent.click(image, { clientX: 320, clientY: 160 })
    expect(mocks.action).toHaveBeenCalledWith(SESSION, {
      attachmentID: "att_5",
      action: "click",
      tabID: "tab_1",
      args: { x: 400, y: 300 },
    })
  })

  it("ignores clicks while the image has no natural size yet", async () => {
    const user = userEvent.setup()
    mocks.attach.mockResolvedValue({ attachmentID: "att_6", role: "controller", protocol: 1 })
    mocks.action.mockResolvedValue({ ok: true })
    renderPane()

    await user.click(screen.getByTestId("browser-toggle"))
    await user.click(screen.getByTestId("browser-attach-controller"))
    frameEvent()
    const image = await screen.findByTestId("browser-frame")
    image.getBoundingClientRect = () =>
      ({ left: 0, top: 0, width: 640, height: 360 }) as DOMRect

    fireEvent.click(image, { clientX: 320, clientY: 180 })
    expect(mocks.action).not.toHaveBeenCalled()
  })

  it("clears the private sign-in fields before the request is sent", async () => {
    const user = userEvent.setup()
    mocks.attach.mockResolvedValue({ attachmentID: "att_3", role: "controller", protocol: 1 })
    let pending = true
    let release!: (value: { ok: true }) => void
    mocks.signin.mockImplementation(
      () =>
        new Promise<{ ok: true }>((resolve) => {
          release = (value) => {
            pending = false
            resolve(value)
          }
        }),
    )
    renderPane()

    await user.click(screen.getByTestId("browser-toggle"))
    await user.click(screen.getByTestId("browser-attach-controller"))
    frameEvent()
    await screen.findByTestId("browser-frame")

    await user.type(screen.getByLabelText("Username"), "alice")
    await user.type(screen.getByLabelText("Password"), "hunter2")
    await user.click(screen.getByTestId("browser-signin-submit"))
    expect(mocks.signin).toHaveBeenCalledWith(SESSION, {
      attachmentID: "att_3",
      tabID: "tab_1",
      username: "alice",
      password: "hunter2",
      submit: true,
    })
    // The request is still pending: the fields must already be empty.
    expect(pending).toBe(true)
    expect((screen.getByLabelText("Password") as HTMLInputElement).value).toBe("")
    expect((screen.getByLabelText("Username") as HTMLInputElement).value).toBe("")

    await act(async () => {
      release({ ok: true })
    })
  })

  it("reports a 409 as a fixed conflict instead of the upstream message", async () => {
    const user = userEvent.setup()
    mocks.attach.mockResolvedValue({ attachmentID: "att_4", role: "controller", protocol: 1 })
    mocks.setControl.mockRejectedValue(new ApiError(409, "Hans said secret-token", "conflict"))
    renderPane()

    await user.click(screen.getByTestId("browser-toggle"))
    await user.click(screen.getByTestId("browser-attach-controller"))
    await user.click(await screen.findByTestId("browser-control-toggle"))
    const notice = await screen.findByTestId("browser-notice")
    expect(notice).toHaveTextContent("The browser is controlled by another attachment.")
    expect(notice.textContent).not.toContain("secret-token")
  })
})
