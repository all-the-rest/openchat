// Worker readiness is a separate, non-secret status channel. One poll at a
// time; stale responses and close events never acknowledge a new worker.
export function createStatusTracker({
  probe, publish, log, delay = setTimeout, cancel = clearTimeout, now = Date.now,
  interval = 5000,
}) {
  let current = null
  let failedWrite = false
  function report(state) {
    try {
      publish({ version: 1, revision: state.snapshot.revision, ready: state.ready, updatedAt: state.observedAt })
      failedWrite = false
    } catch {
      if (!failedWrite) log("email-mcp readiness status unavailable")
      failedWrite = true
    }
  }
  async function poll(state) {
    let ready = false
    try { ready = await probe() === true } catch {}
    if (current !== state) return
    state.ready = ready
    state.observedAt = now()
    report(state)
    state.timer = delay(() => {
      if (current !== state) return
      state.timer = null
      void poll(state)
    }, interval)
  }
  function launched(snapshot, child) {
    const state = { snapshot, ready: false, observedAt: now(), timer: null }
    current = state
    report(state)
    child.once("close", () => {
      if (current !== state) return
      if (state.timer !== null) cancel(state.timer)
      current = null
      state.ready = false
      state.observedAt = now()
      report(state)
    })
    void poll(state)
  }
  function unchanged(snapshot) {
    if (!current || current.snapshot.key !== snapshot.key ||
        current.snapshot.revision === snapshot.revision) return
    current.snapshot = snapshot
    // Do not extend the freshness of the last real health observation.
    report(current)
  }
  return { launched, unchanged }
}
