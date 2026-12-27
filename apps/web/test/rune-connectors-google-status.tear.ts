import { choice, expect, host, test, type Choice } from "@anomaly/tear/mbt"
import { LatestRequestGuard } from "../src/requests/LatestRequestGuard"

type Action =
  | { op: "start" }
  | { op: "settle"; requestId: number }
  | { op: "mount" }
  | { op: "unmount" }

interface Publish {
  requestId: number
  latestAtSettle: number
  mountedAtSettle: boolean
}

interface App {
  guard: LatestRequestGuard
  latest: number
  mounted: boolean
  issued: number[]
  settled: number[]
  published: Publish[]
}

interface Snapshot {
  latest: number
  mounted: boolean
  issued: number[]
  settled: number[]
  published: Publish[]
}

const requests = host<App, Action, unknown, Snapshot>({
  open: () => ({
    guard: new LatestRequestGuard(),
    latest: 0,
    mounted: true,
    issued: [],
    settled: [],
    published: [],
  }),
  act(app, action) {
    if (action.op === "start") {
      if (!app.mounted) return
      app.latest = app.guard.begin()
      app.issued.push(app.latest)
    } else if (action.op === "settle") {
      if (app.settled.includes(action.requestId)) return
      app.settled.push(action.requestId)
      const publish = {
        requestId: action.requestId,
        latestAtSettle: app.latest,
        mountedAtSettle: app.mounted,
      }
      if (app.guard.isCurrent(action.requestId)) app.published.push(publish)
    } else if (action.op === "mount") {
      app.guard.mount()
      app.mounted = true
    } else {
      app.guard.unmount()
      app.mounted = false
    }
  },
  observe: (app) => ({
    latest: app.latest,
    mounted: app.mounted,
    issued: [...app.issued],
    settled: [...app.settled],
    published: [...app.published],
  }),
})

export default test<Action, undefined, { requests: typeof requests }>({
  id: "rune-connectors-google-latest-request-wins",
  maxSteps: 10,
  concurrency: 2,
  hosts: { requests },
  choices(w): Choice<Action>[] {
    const snapshot = w.snapshots.requests
    const choices: Choice<Action>[] = []
    if (snapshot.mounted) choices.push(choice({ op: "start" }), choice({ op: "unmount" }))
    else choices.push(choice({ op: "mount" }))
    for (const requestId of snapshot.issued) {
      if (!snapshot.settled.includes(requestId)) {
        choices.push(choice({ op: "settle", requestId }))
      }
    }
    return choices
  },
  act(w, action) {
    w.hosts.requests.send(action)
  },
  check(w) {
    const { published } = w.snapshots.requests
    expect(
      published.every((event) => event.requestId === event.latestAtSettle),
      "latest-request-wins",
    ).toEqual(true)
    expect(
      published.every((event) => event.mountedAtSettle),
      "unmount-suppresses",
    ).toEqual(true)
  },
})
