// Browser-only capabilities. The Rune state owns each mount and disposes it on
// reset, navigation and identity changes. No artifact markup enters this DOM.
export function protocol(id, theme, locale, nonce, emit, now = Date.now) {
  let loads = 0
  let ready = false
  let last = -Infinity
  return {
    load() {
      loads++
      return loads === 1
    },
    init() {
      if (loads === 1 && !ready) return { type: "artifact:init", id, nonce, theme, locale }
    },
    message(event, target) {
      if (!target || event.source !== target || loads !== 1) return
      const m = event.data
      if (!m || typeof m !== "object" || Array.isArray(m) || m.nonce !== nonce) return
      if (m.type === "artifact:ready") {
        ready = true
        emit("ready")
      } else if (m.type === "artifact:resize" && Number.isFinite(m.height)) {
        emit("resize", Math.max(80, Math.min(4000, Math.round(m.height))))
      } else if (m.type === "artifact:result") {
        const result = {}
        if ("title" in m) {
          if (typeof m.title !== "string") return
          result.title = [...m.title].slice(0, 200).join("")
        }
        if ("text" in m) {
          if (typeof m.text !== "string") return
          result.text = m.text
        }
        if ("data" in m) result.data = m.data
        try {
          const json = JSON.stringify(result)
          if (new TextEncoder().encode(json).length > 65536) return
          const time = now()
          if (time - last < 500) return
          last = time
          emit("result", json, JSON.stringify(result.data, null, 2) ?? "")
        } catch {
          // Structured clones can contain cycles or bigint.
        }
      }
    },
  }
}

export function pinOrigin(value) {
  try {
    const url = new URL(value)
    if (/^https?:$/.test(url.protocol) && url.origin !== location.origin) return url.origin
  } catch { /* fail closed */ }
  return ""
}

export function media(kind, url, id, pin, title, locale, expiry, dark, notify) {
  const host = globalThis[Symbol.for("openchat.rune.bridge.host")]
  const controller = new AbortController()
  const options = { signal: controller.signal }
  const timers = new Set()
  function later(fn, ms) {
    const timer = setTimeout(() => {
      timers.delete(timer)
      fn()
    }, ms)
    timers.add(timer)
    return timer
  }
  const slot = document.createElement("div")
  slot.style.cssText = "position:fixed;overflow:auto;visibility:hidden;z-index:2"
  let unregister
  let animation
  function dispose() {
    controller.abort()
    for (const timer of timers) clearTimeout(timer)
    cancelAnimationFrame(animation)
    unregister?.()
    slot.remove()
  }
  function emit(type, value = "", data = "") {
    if (type === "resize") {
      slot.firstElementChild.style.height = `${value}px`
    } else {
      notify(type, value, data)
    }
  }
  // Follow the layout bounds in Rune's semantic mirror, never the canvas
  // viewport as a whole. A collapsed seat or modal must not expose the frame.
  function place() {
    const rect = document.querySelector('[data-testid="artifact-media-seat"]')?.getBoundingClientRect()
    if (!rect?.width || !rect.height) slot.style.visibility = "hidden"
    else {
      // Give a lazy frame in-viewport bounds even under the handshake cover.
      // Otherwise the browser can defer the load we are waiting to verify.
      const covered = document.querySelector('[role="dialog"],[role="alertdialog"],[data-testid="artifact-handshake-cover"]')
      Object.assign(slot.style, {
        left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`,
        height: `${rect.height}px`, visibility: covered ? "hidden" : "visible",
      })
    }
    animation = requestAnimationFrame(place)
  }
  try {
    window.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && document.querySelector('[data-testid="artifact-present-layer"]')) {
        e.preventDefault()
        emit("exit")
      }
    }, options)
    const delay = Date.parse(expiry) - Date.now() - 60000
    if (delay > 0) later(() => emit("refresh"), Math.min(2147000000, delay))
    if (kind === "source" || kind === "card") return dispose
    if (!host?.trustedViewerUrl?.(url, id, pin)) throw new Error("untrusted media")
    document.body.append(slot)
    place()
    if (kind === "image") {
      const img = document.createElement("img")
      img.alt = title
      img.dataset.testid = "artifact-image"
      img.loading = "lazy"
      img.referrerPolicy = "no-referrer"
      img.style.cssText = "width:100%;height:100%;object-fit:contain"
      img.src = url
      slot.append(img)
      return dispose
    }
    unregister = host.registerViewerSlot(slot)
    // Rust calls mount_iframe synchronously immediately after registration.
    // Capture on the slot so even a fast cached load cannot race registration.
    const bytes = crypto.getRandomValues(new Uint8Array(16))
    const nonce = Array.from(bytes, (n) => n.toString(16).padStart(2, "0")).join("")
    const theme = (dark ?? matchMedia("(prefers-color-scheme: dark)").matches) ? "dark" : "light"
    const bridge = protocol(id, theme, locale, nonce, emit)
    const timeout = kind === "app" ? later(() => emit("error"), 10000) : undefined
    function post() {
      const init = bridge.init()
      if (init) slot.firstElementChild?.contentWindow?.postMessage(init, "*")
    }
    slot.addEventListener("load", (e) => {
      if (e.target !== slot.firstElementChild) return
      clearTimeout(timeout)
      if (!bridge.load()) return emit("error")
      if (kind !== "app") return emit("ready")
      post()
      later(post, 1000)
      later(post, 2000)
      if (Date.parse(expiry) <= Date.now()) emit("expired")
      else later(() => { if (bridge.init()) emit("silent") }, 1500)
    }, { ...options, capture: true })
    slot.addEventListener("error", () => emit("error"), { ...options, capture: true })
    if (kind === "app") {
      window.addEventListener("message", (e) => bridge.message(e, slot.firstElementChild?.contentWindow), options)
    }
    queueMicrotask(() => {
      const frame = slot.firstElementChild
      if (!frame) return
      frame.dataset.testid = kind === "pdf" ? "artifact-pdf-frame" : "artifact-frame"
      frame.style.cssText = "display:block;width:100%;height:100%;border:0"
    })
    return dispose
  } catch (error) {
    dispose()
    throw error
  }
}

export async function blob(path) {
  if (!/^\/api\/artifacts\/[0-9a-f]{64}\/download$/.test(path)) throw new Error("invalid path")
  const response = await fetch(path, { credentials: "same-origin", redirect: "error", signal: AbortSignal.timeout(30000) })
  if (!response.ok) throw new Error("download failed")
  return response.blob()
}
export function save(blob, title, extension) {
  const base = title.replace(/[\x00-\x1f\x7f/\\:*?"<>|]/g, " ").replace(/\s+/g, " ").replace(/^[\s.]+/, "")
  const name = [...base].slice(0, 120).join("").trim() || "artifact"
  const link = document.createElement("a")
  link.download = name.toLowerCase().endsWith(extension) ? name : name + extension
  link.rel = "noopener"
  link.href = URL.createObjectURL(blob)
  document.body.append(link)
  try { link.click() } finally {
    link.remove()
    setTimeout(() => URL.revokeObjectURL(link.href), 0)
  }
}
export function copy(value) { return navigator.clipboard.writeText(value) }
export function delay() { return new Promise((resolve) => setTimeout(resolve, 2000)) }
export function metaLine(bytes, created, locale) {
  const size = new Intl.NumberFormat(locale, {
    style: "unit", unit: bytes < 1024 ? "byte" : "kilobyte", unitDisplay: "narrow",
    maximumFractionDigits: bytes < 1024 ? 0 : 1,
  }).format(bytes < 1024 ? bytes : bytes / 1024)
  const date = new Date(created)
  const label = Number.isNaN(date.getTime()) ? created : new Intl.DateTimeFormat(locale, {
    dateStyle: "medium", timeStyle: "short",
  }).format(date)
  return `${size} · ${label}`
}
