import { assert, choice, host, test, type Choice } from "@anomaly/tear/mbt"
import { EventEmitter } from "node:events"
import { supervise } from "../../../deploy/email-mcp/email-supervisor.mjs"

type Action = { op: "changed" } | { op: "retry" } | { op: "lateRetry" } | { op: "close" } | { op: "shutdown" }
type Child = EventEmitter & { closed: boolean; kill: () => boolean }
type App = {
  supervisor: ReturnType<typeof supervise>
  children: Child[]
  timers: Set<() => void>
  timerHistory: (() => void)[]
  stopping: boolean
  finishes: number
  revision: number
  launchesAtShutdown: number | null
}
type Snapshot = { live: number; launches: number; timers: number; callbacks: number; finishes: number; stopping: boolean; launchesAtShutdown: number | null }

const emailSupervisor = host<App, Action, void, Snapshot>({
  open() {
    const app = {
      children: [] as Child[],
      timers: new Set<() => void>(),
      timerHistory: [] as (() => void)[],
      stopping: false,
      finishes: 0,
      revision: 1,
      launchesAtShutdown: null,
      supervisor: undefined as unknown as ReturnType<typeof supervise>,
    }
    app.supervisor = supervise({
      readSnapshot: () => ({ key: String(app.revision) }),
      launch() {
        const child = Object.assign(new EventEmitter(), {
          closed: false,
          kill() { return true },
        }) as Child
        app.children.push(child)
        return child
      },
      delay(fn) {
        const timer = () => {
          app.timers.delete(timer)
          fn()
        }
        app.timers.add(timer)
        app.timerHistory.push(timer)
        return timer
      },
      cancel(timer) {
        if (typeof timer === "function") app.timers.delete(timer as () => void)
      },
      finish() { app.finishes++ },
      log() {},
    })
    app.supervisor.start()
    return app
  },
  act(app, action) {
    if (action.op === "changed") {
      app.revision++
      app.supervisor.changed()
    } else if (action.op === "retry") {
      const callback = app.timers.values().next().value
      if (callback) callback()
    } else if (action.op === "lateRetry") {
      app.timerHistory[0]?.()
    } else if (action.op === "close") {
      const child = [...app.children].reverse().find(candidate => !candidate.closed)
      if (child) {
        child.closed = true
        child.emit("close")
      }
    } else {
      app.stopping = true
      app.launchesAtShutdown = app.children.length
      app.supervisor.shutdown("SIGTERM")
    }
  },
  observe(app) {
    return {
      live: app.children.filter(child => !child.closed).length,
      launches: app.children.length,
      timers: app.timers.size,
      callbacks: app.timerHistory.length,
      finishes: app.finishes,
      stopping: app.stopping,
      launchesAtShutdown: app.launchesAtShutdown,
    }
  },
})

export default test<Action, {}, { emailSupervisor: typeof emailSupervisor }>({
  id: "email-supervisor-lifecycle",
  maxSteps: 10,
  hosts: { emailSupervisor },
  state: () => ({}),
  choices(w): Choice<Action>[] {
    const snapshot = w.snapshots.emailSupervisor
    const actions: Choice<Action>[] = []
    if (!snapshot.stopping) {
      actions.push(choice({ op: "changed" }), choice({ op: "shutdown" }))
    }
    if (snapshot.timers > 0) actions.push(choice({ op: "retry" }))
    if (snapshot.callbacks > 0) actions.push(choice({ op: "lateRetry" }))
    if (snapshot.live > 0) actions.push(choice({ op: "changed" }), choice({ op: "close" }))
    return actions
  },
  act(w, action) {
    w.hosts.emailSupervisor.send(action)
  },
  check(w) {
    const snapshot = w.snapshots.emailSupervisor
    assert(snapshot.live <= 1, "no-overlapping-live-children")
    assert(!snapshot.stopping || snapshot.timers === 0, "shutdown-cancels-retries")
    assert(!snapshot.stopping || snapshot.launches === snapshot.launchesAtShutdown, "shutdown-prevents-relaunch")
    assert(snapshot.finishes <= 1, "shutdown-finishes-once")
  },
})
