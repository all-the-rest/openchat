export type Listener = (event: FakeEvent) => void

export interface FakeEvent {
  request?: Request
  mode?: string
  data?: unknown
  source?: { id: string }
  notification?: { close(): void; data?: unknown }
  respondWith?: (result: Promise<Response> | Response) => void
  waitUntil?: (promise: Promise<unknown>) => void
}

export interface WorkerApi {
  VERSION: string
  SHELL_CACHE: string
  PRECACHE: string[]
  isApi(url: URL): boolean
  isCacheable(request: Request, url: URL): boolean
  offlineApiResponse(): Response
  install(): Promise<void>
  activate(): Promise<void>
  handleFetch(event: FakeEvent): void
  titleFor(kind: string): string
  safeSameOriginPath(value: unknown): string
  readPushData(event: FakeEvent): unknown
  handlePush(event: FakeEvent): void
  focusOrOpen(path: string): Promise<unknown>
  handleNotificationClick(event: FakeEvent): void
  PUSH_TITLES: Record<string, Record<string, string>>
}
