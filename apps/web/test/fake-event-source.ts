/**
 * Minimal EventSource double for the event-stream tests: instances are
 * recorded so a test can emit envelopes into the listeners the app
 * registered, exactly like the browser would deliver them.
 */
type Listener = (event: MessageEvent) => void

export class FakeEventSource {
  static instances: FakeEventSource[] = []
  private listeners = new Map<string, Set<Listener>>()

  constructor() {
    FakeEventSource.instances.push(this)
  }
  addEventListener(type: string, listener: Listener): void {
    const set = this.listeners.get(type) ?? new Set<Listener>()
    set.add(listener)
    this.listeners.set(type, set)
  }
  removeEventListener(type: string, listener: Listener): void {
    this.listeners.get(type)?.delete(listener)
  }
  close(): void {}
  emit(type: string, data: Record<string, unknown>, id = `evt_${type}`): void {
    const envelope = { id, created: 1, type, data }
    for (const listener of this.listeners.get(type) ?? []) {
      listener({ data: JSON.stringify(envelope) } as MessageEvent)
    }
  }
}

/** The most recently created instance; throws when the app made none. */
export function latestEventSource(): FakeEventSource {
  const found = FakeEventSource.instances.at(-1)
  if (!found) throw new Error("EventSource was not created")
  return found
}
