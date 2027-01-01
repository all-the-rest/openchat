import { afterEach, describe, expect, it, vi } from "vitest"
import { requestReload, subscribeWaiting } from "../src/pwa/register"
import { setStreamActive } from "../src/pwa/stream-guard"

class Worker extends EventTarget {
  state: ServiceWorkerState = "installed"
  postMessage = vi.fn()
  asWorker() { return this as unknown as ServiceWorker }
  setState(state: ServiceWorkerState) {
    this.state = state
    this.dispatchEvent(new Event("statechange"))
  }
}
class Registration extends EventTarget {
  waiting: ServiceWorker | null = null
  installing: ServiceWorker | null = null
}
class Container extends EventTarget {
  controller: ServiceWorker | null = null
  registration = new Registration()
  ready = Promise.resolve(this.registration)
  control(worker: Worker) {
    this.controller = worker.asWorker()
    this.registration.waiting = null
    this.dispatchEvent(new Event("controllerchange"))
  }
}

const stops: Array<(() => void) | undefined> = []
function setup() {
  const container = new Container()
  const descriptor = Object.getOwnPropertyDescriptor(navigator, "serviceWorker")
  Object.defineProperty(navigator, "serviceWorker", { value: container, configurable: true })
  stops.push(() => {
    if (descriptor) Object.defineProperty(navigator, "serviceWorker", descriptor)
    else Reflect.deleteProperty(navigator, "serviceWorker")
  })
  const worker = new Worker()
  const reload = vi.fn()
  return { container, worker, reload }
}

afterEach(() => {
  for (const stop of stops.reverse()) stop?.()
  stops.length = 0
  setStreamActive(false)
  vi.useRealTimers()
})

describe("explicit service worker update", () => {
  it("requires the selected controller and ignores duplicate clicks", () => {
    const { container, worker, reload } = setup()
    stops.push(requestReload(worker.asWorker(), reload))
    expect(worker.postMessage).toHaveBeenCalledTimes(1)
    expect(reload).not.toHaveBeenCalled()
    expect(requestReload(worker.asWorker(), reload)).toBeUndefined()
    const other = new Worker()
    container.control(other)
    expect(reload).not.toHaveBeenCalled()
    container.control(worker)
    expect(reload).toHaveBeenCalledTimes(1)
    container.control(worker)
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it("defers reload if a local turn begins after the explicit click", () => {
    const { container, worker, reload } = setup()
    stops.push(requestReload(worker.asWorker(), reload))
    setStreamActive(true)
    container.control(worker)
    expect(reload).not.toHaveBeenCalled()
    setStreamActive(false)
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it("Later cancels the pending reload rather than reloading on controller change", () => {
    const { container, worker, reload } = setup()
    const cancel = requestReload(worker.asWorker(), reload)
    expect(cancel).toBeTypeOf("function")
    expect(worker.postMessage).toHaveBeenCalledTimes(1)
    cancel?.()
    container.control(worker)
    expect(reload).not.toHaveBeenCalled()
  })

  it("allows explicit retry after a nonresponsive activation", () => {
    vi.useFakeTimers()
    const { worker, reload } = setup()
    stops.push(requestReload(worker.asWorker(), reload))
    vi.advanceTimersByTime(15_000)
    stops.push(requestReload(worker.asWorker(), reload))
    expect(worker.postMessage).toHaveBeenCalledTimes(2)
    expect(reload).not.toHaveBeenCalled()
  })

  it("stays blocked for an active turn and for a redundant worker", () => {
    const { worker, reload } = setup()
    setStreamActive(true)
    expect(requestReload(worker.asWorker(), reload)).toBeUndefined()
    setStreamActive(false)
    worker.setState("redundant")
    expect(requestReload(worker.asWorker(), reload)).toBeUndefined()
    expect(worker.postMessage).not.toHaveBeenCalled()
  })

  it("updates the waiting notice when another tab activates, without reloading", async () => {
    const { container, worker, reload } = setup()
    container.registration.waiting = worker.asWorker()
    const listener = vi.fn()
    const dispose = subscribeWaiting(listener)
    stops.push(dispose)
    await container.ready
    expect(listener).toHaveBeenLastCalledWith(worker.asWorker())
    container.control(worker)
    expect(listener).toHaveBeenLastCalledWith(null)
    expect(reload).not.toHaveBeenCalled()
    dispose()
    listener.mockClear()
    worker.setState("activated")
    container.control(worker)
    expect(listener).not.toHaveBeenCalled()
  })
})
