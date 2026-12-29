// Only opaque recording handles live here. Rune owns every choice to start,
// load, retry or upload. Never forward a browser exception or server message.
export function client(root, engine) {
  let active, config, pending, account
  let maintenance = Promise.resolve()
  let down
  const primary = (e) => {
    if (e.button === 0 && e.isPrimary) down = { id: e.pointerId, time: Date.now() }
  }
  const release = (e) => {
    if (down?.id !== e.pointerId) return
    const press = down
    down = undefined
    if (press.visit === active && active && active.seq === press.seq) {
      active.emit(e.type === "pointercancel" ? "cancel" : "release", { ms: Date.now() - press.time })
    }
  }
  function dispose(visit) {
    if (!active || active.visit !== visit) return
    const old = active
    active = down = undefined
    old.clear()
    root.removeEventListener("pointerdown", primary, true)
    root.removeEventListener("pointerup", release, true)
    root.removeEventListener("pointercancel", release, true)
  }
  async function info(owner) {
    if (owner !== account) {
      account = owner
      pending = config = undefined
    }
    if (config) return config
    if (!pending) {
      const request = root.fetch("/api/info", { credentials: "same-origin", headers: { accept: "application/json" } })
        .then(async (r) => r.ok ? (await r.json())?.dictation : null)
        .then((value) => typeof value?.enabled === "boolean" ? value : null)
        .catch(() => null)
        .then((value) => {
          if (request === pending) {
            config = value
            pending = undefined
          }
          return value
        })
      pending = request
    }
    return pending
  }
  function mount(visit, owner, callback) {
    if (active) dispose(active.visit)
    let e, session, worker, blob, upload, ready = false, server = false
    const v = active = { visit, seq: 0, emit, clear }
    root.addEventListener("pointerdown", primary, true)
    root.addEventListener("pointerup", release, true)
    root.addEventListener("pointercancel", release, true)
    function current(seq) { return active === v && seq === v.seq }
    function emit(type, payload = {}, seq = v.seq) {
      if (!current(seq)) return
      const data = JSON.stringify({ ...payload, type, seq })
      queueMicrotask(() => { if (current(seq)) callback(data) })
    }
    function clear() {
      const old = session
      session = blob = undefined
      if (old) e.teardownSession(old)
      worker?.cancel()
      worker = undefined
      upload?.abort()
      upload = undefined
    }
    // The engine graph has its own scope. Only synchronous consent calls may
    // run under it: a cache await must never carry an old write into a new me.
    function consent(value) {
      try {
        e.setStorageScope(owner)
        if (value === "clear") e.clearConsent()
        else if (value) e.writeConsent(value)
        else return e.readConsent()
      } catch { /* blocked storage: session-only choice */ }
    }
    function caches(all) {
      maintenance = maintenance.then(async () => {
        const store = root.caches
        if (!store) return
        const names = await store.keys()
        await Promise.all(names.filter((n) => n.startsWith("openchat-stt-") &&
          (all || n !== e.currentCacheName())).map((n) => store.delete(n).catch(() => false)))
      }).catch(() => {})
      return maintenance
    }
    async function init() {
      const config = await info(owner)
      if (!config?.enabled || active !== v) return
      try {
        e = await engine()
        if (!e.pickMimeType() || typeof root.MediaRecorder !== "function" ||
            typeof root.navigator?.mediaDevices?.getUserMedia !== "function") {
          return emit("config", { config, unsupported: true })
        }
      }
      catch {
        // A missing engine asset is distinct from disabled configuration.
        // Never invite a model download or request the mic without a recorder.
        return emit("config", { config, unsupported: true })
      }
      if (active !== v) return
      const local = config.local?.available
      server = config.server?.available ?? !local
      if (local) await caches(false)
      const cached = local && await e.isLocalModelCached().catch(() => false)
      if (active !== v) return
      ready = true
      emit("config", {
        config, cached, consent: local ? consent() : null,
        version: e.STT_MODEL_VERSION, total: e.STT_MODEL_TOTAL_BYTES,
      })
    }
    function local() {
      if (!worker) {
        const instance = e.createLocalSession(e.currentCacheName(), {
          onProgress: (progress) => { if (worker === instance) emit("progress", progress) },
          onReady: () => { if (worker === instance) emit("ready") },
        })
        worker = instance
      }
      return worker
    }
    function stop(limit) {
      if (!session || session.recorder.state === "inactive") return
      e.clearTimer(session)
      emit("stopping", { limit })
      try { session.recorder.stop() }
      catch (err) { failure(err) }
    }
    function failure(err) {
      const old = session
      session = undefined
      if (old) e.teardownSession(old)
      const names = ["NotAllowedError", "PermissionDeniedError", "SecurityError", "NotFoundError",
        "DevicesNotFoundError", "OverconstrainedError", "NotSupportedError"]
      emit("captureError", { code: names.includes(err?.name) ? err.name : "failed" })
    }
    async function start(seq, maxSeconds, maxBytes) {
      blob = undefined
      if (down) Object.assign(down, { visit: v, seq })
      const mimeType = e.pickMimeType()
      const devices = root.navigator.mediaDevices
      if (!mimeType || !devices?.getUserMedia) return failure({ name: "NotSupportedError" })
      let stream
      try { stream = await devices.getUserMedia({ audio: true }) }
      catch (err) { if (current(seq)) failure(err); return }
      if (!current(seq)) return e.stopTracks(stream)
      let recorder
      try { recorder = new root.MediaRecorder(stream, { mimeType }) }
      catch {
        e.stopTracks(stream)
        return failure({ name: "NotSupportedError" })
      }
      const s = session = { recorder, mimeType, stream, chunks: [], bytes: 0, timer: null, analyser: null, audioContext: null }
      recorder.ondataavailable = ({ data }) => {
        if (s !== session || !data?.size) return
        if (s.bytes + data.size > maxBytes) return stop("size")
        s.chunks.push(data)
        s.bytes += data.size
      }
      recorder.onerror = (event) => { if (s === session) failure(event.error) }
      recorder.onstop = () => {
        if (s !== session) return
        session = undefined
        e.teardownSession(s)
        blob = e.recordedBlob(s)
        emit("captured", { bytes: blob.size }, seq)
      }
      try { recorder.start(500) }
      catch (err) { return failure(err) }
      const at = Date.now()
      e.attachMeter(s)
      s.timer = root.setInterval(() => {
        if (s !== session) return
        const ms = Date.now() - at
        emit("tick", { ms, level: s.analyser ? e.readLevel(s.analyser) : 0 }, seq)
        if (ms >= maxSeconds * 1000) stop("time")
      }, 100)
      emit("recording")
    }
    async function run(seq, path, language) {
      try {
        let result
        if (path === "local") {
          // cancel() is terminal even during decode (dictation.vite.mjs).
          // Only local Whisper needs the UI locale: installed Transformers.js
          // defaults empty language to English instead of autodetecting.
          result = await local().transcribe(blob, language)
        } else {
          if (!server) {
            blob = undefined
            return emit("serverError", { code: "stt_unavailable", status: 503 }, seq)
          }
          upload = new AbortController()
          const response = await root.fetch("/api/transcribe", {
            method: "POST", credentials: "same-origin", signal: upload.signal,
            body: blob, headers: { "content-type": blob.type, accept: "application/json" },
          })
          if (!response.ok) {
            const body = await response.json().catch(() => null)
            const code = body?.error?.code
            const known = ["unsupported_media_type", "payload_too_large", "stt_unavailable", "stt_timeout", "empty_transcript", "stt_failed"]
            return emit("serverError", { status: response.status, code: known.includes(code) ? code : "" }, seq)
          }
          const raw = await response.text()
          result = raw ? JSON.parse(raw) : null
        }
        emit("result", { text: typeof result?.text === "string" ? result.text.trim() : "" }, seq)
      } catch (err) {
        if (!current(seq)) return
        if (path === "local") {
          worker?.cancel()
          worker = undefined
          const known = ["model_unavailable", "model_download_failed", "out_of_memory", "empty_transcript", "unsupported"]
          emit("localError", { code: known.includes(err?.code) ? err.code : "failed" })
        } else emit("serverError", { code: err instanceof TypeError ? "network" : "failed" })
      }
    }
    v.command = (seq, op, seconds, bytes, language = "en") => {
      if (!ready || seq < v.seq) return
      v.seq = seq
      switch (op) {
        case "accepted": case "declined": case "server": case "clear": return consent(op)
        case "load": {
          const instance = local()
          instance.load().catch(() => {
            if (worker !== instance) return
            instance.cancel()
            worker = undefined
            emit("loadFailed")
          })
          break
        }
        case "forget":
          clear()
          consent("clear")
          void caches(true).then(() => emit("forgot", {}, seq))
          break
        case "cancel": clear(); break
        case "discard": blob = undefined; break
        case "start": void start(seq, seconds, bytes).catch(() => { if (current(seq)) failure() }); break
        case "stop": stop(); break
        case "local": void run(seq, op, language); break
        case "upload": void run(seq, op); break
      }
    }
    void init().catch(() => {}) // Missing capability is off, never a permission prompt.
  }
  return {
    mount, dispose,
    command(visit, ...args) { if (active?.visit === visit) active.command(...args) },
  }
}

const browser = client(globalThis, () => import("./dictation-engine.js"))
export const { mount, dispose, command } = browser
