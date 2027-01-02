import { act, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { EventStreamProvider, useEventStream } from "../src/api/events"

class LifecycleSource extends EventTarget {
  static instances: LifecycleSource[] = []
  readyState = 0
  constructor() {
    super()
    LifecycleSource.instances.push(this)
  }
  open() { this.readyState = 1; this.dispatchEvent(new Event("open")) }
  fail(state: number) { this.readyState = state; this.dispatchEvent(new Event("error")) }
  close() { this.readyState = 2 }
}

function Probe() {
  const { connection, reconnect } = useEventStream()
  return <output data-testid="status">{connection}:{reconnect}</output>
}

function mount() {
  vi.stubGlobal("EventSource", LifecycleSource)
  const view = render(<EventStreamProvider><Probe /></EventStreamProvider>)
  const source = LifecycleSource.instances[0]!
  act(() => source.open())
  return { ...view, source }
}
const status = () => screen.getByTestId("status").textContent
const pageEvent = (type: string) => window.dispatchEvent(new Event(type))

afterEach(() => {
  LifecycleSource.instances = []
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe("foreground event reconciliation", () => {
  it("reconciles once after an open sleeping page returns", () => {
    mount()
    expect(status()).toBe("open:0")
    act(() => { pageEvent("pagehide"); pageEvent("pageshow"); pageEvent("online") })
    expect(status()).toBe("open:1")
    expect(LifecycleSource.instances).toHaveLength(1)
  })

  it("does not reconcile a connecting source before its real reconnect", () => {
    const { source } = mount()
    act(() => { source.fail(0); pageEvent("pagehide"); pageEvent("pageshow") })
    expect(status()).toBe("closed:0")
    expect(LifecycleSource.instances).toHaveLength(1)
    act(() => source.open())
    expect(status()).toBe("open:1")
  })

  it("replaces a terminal source on foreground return, then reconciles upon open", () => {
    const { source } = mount()
    act(() => { source.fail(2); pageEvent("pagehide"); pageEvent("pageshow") })
    expect(status()).toBe("connecting:0")
    expect(LifecycleSource.instances).toHaveLength(2)
    act(() => LifecycleSource.instances[1]!.open())
    expect(status()).toBe("open:1")
  })

  it("coalesces a hidden reconnect and foreground return into one reconciliation", () => {
    let visible = true
    vi.spyOn(document, "visibilityState", "get").mockImplementation(() => visible ? "visible" : "hidden")
    const { source } = mount()
    act(() => {
      visible = false
      document.dispatchEvent(new Event("visibilitychange"))
      source.fail(0)
      source.open()
    })
    expect(status()).toBe("open:0")
    act(() => {
      visible = true
      document.dispatchEvent(new Event("visibilitychange"))
      pageEvent("focus")
      pageEvent("pageshow")
    })
    expect(status()).toBe("open:1")
    act(() => {
      document.dispatchEvent(new Event("freeze"))
      document.dispatchEvent(new Event("resume"))
      pageEvent("focus")
    })
    expect(status()).toBe("open:2")
  })

  it("defers hidden/offline notifications and removes listeners on unmount", () => {
    let visible = true, online = true
    vi.spyOn(document, "visibilityState", "get").mockImplementation(() => visible ? "visible" : "hidden")
    vi.spyOn(navigator, "onLine", "get").mockImplementation(() => online)
    const { unmount } = mount()
    act(() => {
      visible = false; document.dispatchEvent(new Event("visibilitychange"))
      online = false; pageEvent("offline")
      visible = true; document.dispatchEvent(new Event("visibilitychange"))
    })
    expect(status()).toBe("open:0")
    act(() => { online = true; pageEvent("online") })
    expect(status()).toBe("open:1")
    unmount()
    pageEvent("pagehide"); pageEvent("pageshow")
    expect(LifecycleSource.instances).toHaveLength(1)
    expect(LifecycleSource.instances[0]?.readyState).toBe(2)
  })
})
