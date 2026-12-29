// One owner of the child and its retry timer. The entrypoint supplies real
// timers/processes; the lifecycle tests drive the same transitions in memory.
export function supervise({ ready, launch, log, finish, delay = setTimeout, cancel = clearTimeout }) {
  let child = null
  let retry = null
  let restarting = false
  let stopping = false

  function clearRetry() {
    if (retry !== null) cancel(retry)
    retry = null
  }

  function retryLater() {
    if (retry !== null || stopping) return
    const handle = delay(() => {
      // Ignore a superseded callback even if it was already queued.
      if (retry !== handle) return
      retry = null
      start()
    }, 1000)
    retry = handle
  }

  function start() {
    if (stopping || child !== null) return
    clearRetry()
    if (!ready()) {
      log("waiting for mcp/config.json from the BFF")
      retryLater()
      return
    }
    let next
    try {
      next = launch()
    } catch {
      log("email-mcp could not be started")
      retryLater()
      return
    }
    child = next
    next.on("error", () => log("email-mcp process error"))
    // 'close' also follows an asynchronous spawn error; signaling a live
    // process can emit 'error' without ending the child, so do not clear there.
    next.once("close", () => {
      if (child !== next) return
      child = null
      if (stopping) {
        finish()
      } else if (restarting) {
        restarting = false
        start()
      } else {
        log("email-mcp exited; restarting in 1s")
        retryLater()
      }
    })
  }

  function changed() {
    if (stopping || restarting) return
    if (child === null) {
      start()
      return
    }
    restarting = true
    child.kill("SIGTERM")
  }

  function shutdown(signal) {
    if (stopping) return
    stopping = true
    clearRetry()
    if (child === null) finish()
    else child.kill(signal)
  }

  return { start, changed, shutdown }
}
