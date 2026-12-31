export interface Snapshot {
  key: string
}

export interface Child {
  on(event: "error", listener: (error: Error) => void): this
  once(event: "close", listener: () => void): this
  kill(signal: string): boolean
}

export interface SupervisorOptions {
  readSnapshot: () => Snapshot | null
  launch: (snapshot: Snapshot) => Child | null
  log: (line: string) => void
  finish: () => void
  acceptUnchanged?: (snapshot: Snapshot) => void
  delay?: (callback: () => void, milliseconds: number) => unknown
  cancel?: (handle: unknown) => void
}

export function supervise(options: SupervisorOptions): {
  start(): void
  changed(): void
  shutdown(signal: string): void
}
