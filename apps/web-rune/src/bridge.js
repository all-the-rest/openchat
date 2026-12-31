/**
 * Minimal non-React browser bridge for the Rune app.
 *
 * This file owns browser APIs only. It does not render UI or write payloads to
 * the console. Rust owns request/state/error types; callers keep credentials
 * inside fetch request bodies and out of every event or user-facing label.
 */

// Request JSON mirrors the BFF's ARTIFACT_BODY_MAX_BYTES envelope for
// POST /api/artifacts and /api/artifacts/documents: 2 * ARTIFACT_MAX_BYTES
// (1 MiB) + 4 KiB. The response cap is a separate streaming limit. Both count
// UTF-8 bytes, not UTF-16 code units.
export const MAX_FETCH_REQUEST_BYTES = 2 * 1024 * 1024 + 4 * 1024
export const MAX_FETCH_RESPONSE_BYTES = 4 * 1024 * 1024
// Fetch normally emits chunks tens of KiB or larger. This permits 16K tiny
// fragments while keeping response-reader and string-array metadata bounded.
export const MAX_FETCH_RESPONSE_READS = 16 * 1024

// Decoding at most 16 KiB of input per call bounds even the temporary output
// from malformed UTF-8 (up to three UTF-8 bytes per replacement character).
const RESPONSE_DECODE_INPUT_BYTES = 16 * 1024
const FETCH_TIMEOUT_MS = 30_000

const HOST_KEY = Symbol.for("openchat.rune.bridge.host")

function cancelReader(reader) {
  if (!reader) return
  try {
    Promise.resolve(reader.cancel()).catch(() => {})
  } catch {
    // The public bridge replaces all response failures with one generic error.
  }
}

function cancelResponseBody(body) {
  if (!body) return
  try {
    Promise.resolve(body.cancel()).catch(() => {})
  } catch {
    // The public bridge replaces all response failures with one generic error.
  }
}

function utf8ByteLengthAtMost(value, limit) {
  let bytes = 0
  for (let index = 0; index < value.length; index += 1) {
    const unit = value.charCodeAt(index)
    if (unit <= 0x7f) bytes += 1
    else if (unit <= 0x7ff) bytes += 2
    else if (unit >= 0xd800 && unit <= 0xdbff) {
      const next = value.charCodeAt(index + 1)
      if (next >= 0xdc00 && next <= 0xdfff) {
        index += 1
        bytes += 4
      } else bytes += 3
    } else bytes += 3
    if (bytes > limit) return null
  }
  return bytes
}

async function readBoundedResponse(response, onReader) {
  const reader = response.body?.getReader()
  if (!reader) return ""
  onReader(reader)

  const decoder = new TextDecoder()
  const chunks = []
  let bytes = 0
  let decodedBytes = 0
  let reads = 0
  const cancelAndReject = async () => {
    try {
      await reader.cancel()
    } catch {
      // The public bridge replaces all response failures with one generic error.
    }
    throw new Error("response limit exceeded")
  }
  const appendDecoded = async (fragment) => {
    if (fragment.length === 0) return
    const fragmentBytes = utf8ByteLengthAtMost(
      fragment,
      MAX_FETCH_RESPONSE_BYTES - decodedBytes,
    )
    if (fragmentBytes === null || chunks.length >= MAX_FETCH_RESPONSE_READS) {
      await cancelAndReject()
    }
    decodedBytes += fragmentBytes
    chunks.push(fragment)
  }

  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      reads += 1
      if (reads > MAX_FETCH_RESPONSE_READS) await cancelAndReject()
      bytes += value.byteLength
      if (bytes > MAX_FETCH_RESPONSE_BYTES) await cancelAndReject()

      for (let offset = 0; offset < value.byteLength; offset += RESPONSE_DECODE_INPUT_BYTES) {
        const end = Math.min(offset + RESPONSE_DECODE_INPUT_BYTES, value.byteLength)
        await appendDecoded(decoder.decode(value.subarray(offset, end), { stream: true }))
      }
    }
    await appendDecoded(decoder.decode())
    return chunks.join("")
  } finally {
    onReader(null)
    try {
      reader.releaseLock()
    } catch {
      // A timed-out read can still be settling after cancellation.
    }
  }
}

export function openchatFetch(request, root = globalThis) {
  return boundedFetch(request, root)
}

function boundedFetch(request, root, file) {
  return Promise.resolve()
    .then(() => {
      if (
        request.body !== null &&
        request.body !== undefined &&
        (typeof request.body !== "string" ||
          utf8ByteLengthAtMost(request.body, MAX_FETCH_REQUEST_BYTES) === null)
      ) {
        throw new Error("request too large")
      }
      const pageUrl = new URL(root.location.href)
      const resolvedUrl = new URL(request.url, pageUrl)
      if (resolvedUrl.origin === "null" || resolvedUrl.origin !== pageUrl.origin) {
        throw new Error("cross-origin request")
      }
      const options = {
        method: request.method,
        credentials: "same-origin",
        redirect: "error",
      }
      if (request.body !== null && request.body !== undefined) {
        options.body = request.body
        options.headers = { "Content-Type": "application/json" }
      }
      if (file) {
        options.body = file
        options.headers = { "Content-Type": "application/octet-stream" }
      }
      const controller = new AbortController()
      let activeReader = null
      let timedOut = false
      let timeoutId
      const timerHost =
        typeof root.setTimeout === "function" && typeof root.clearTimeout === "function"
          ? root
          : globalThis
      const timeout = new Promise((_, reject) => {
        timeoutId = timerHost.setTimeout(() => {
          timedOut = true
          controller.abort()
          cancelReader(activeReader)
          reject(new Error("bridge fetch failed"))
        }, FETCH_TIMEOUT_MS)
      })
      const fetchAndRead = (async () => {
        const response = await root.fetch(resolvedUrl.href, {
          ...options,
          signal: controller.signal,
        })
        if (timedOut) {
          cancelResponseBody(response.body)
          throw new Error("bridge fetch failed")
        }
        const header = response.headers?.get("retry-after")?.trim()
        const seconds = header && /^\d+$/.test(header) ? Number(header) : undefined
        return {
          status: response.status,
          ...(Number.isSafeInteger(seconds) ? { retryAfter: seconds } : {}),
          body: await readBoundedResponse(response, (reader) => {
            activeReader = reader
          }),
        }
      })()
      return Promise.race([fetchAndRead, timeout]).finally(() => {
        timerHost.clearTimeout(timeoutId)
      })
    })
    .catch(() => {
      throw new Error("bridge fetch failed")
    })
}

let stream = null

function closeStream() {
  const previous = stream
  if (!previous) return
  stream = null
  previous.stopLifecycle?.()
  previous.queue.length = 0
  for (const resolve of previous.waiters.splice(0)) resolve({ kind: "closed" })
  try {
    previous.source.close()
  } catch {
    // Stale callbacks are ignored even if the host fails to close.
  }
}

function validEnvelope(raw) {
  if (typeof raw !== "string" || utf8ByteLengthAtMost(raw, 1024 * 1024) === null) return false
  try {
    const value = JSON.parse(raw)
    return typeof value?.type === "string" && typeof value.id === "string" &&
      Number.isFinite(value.created) && value.data !== null &&
      typeof value.data === "object" && !Array.isArray(value.data)
  } catch {
    return false
  }
}

export function openchatStreamStart(request, root = globalThis) {
  const subscription = request?.subscription
  if (typeof subscription !== "string" || !subscription) return { accepted: false }
  if (stream?.subscription === subscription) return { accepted: true }
  closeStream()
  try {
    const source = new root.EventSource("/api/events")
    const current = { subscription, source, queue: [], waiters: [] }
    stream = current
    const push = (frame) => {
      if (stream !== current) return
      const resolve = current.waiters.shift()
      if (resolve) resolve(frame)
      else if (current.queue.length >= 256) closeStream()
      else current.queue.push(frame)
    }
    let opened = false
    const foreground = () => root.document?.visibilityState !== "hidden" &&
      root.navigator?.onLine !== false
    let stale = !foreground()
    const suspend = () => { stale = true }
    const resume = () => {
      if (stream !== current || !stale || !foreground()) return
      // Wait for native open while connecting; reconcile an open sleeping page.
      if (source.readyState === 1 && opened) {
        stale = false
        push({ kind: "reconnected" })
      } else if (source.readyState === 2) {
        // Existing Closed recovery reconciles and restarts terminal sources.
        stale = false
        closeStream()
      }
    }
    const visibility = () => foreground() ? resume() : suspend()
    const lifecycle = [
      [root, "online", resume], [root, "offline", suspend],
      [root, "pagehide", suspend], [root, "pageshow", resume],
      [root.document, "visibilitychange", visibility],
    ]
    for (const [target, event, listener] of lifecycle) target?.addEventListener?.(event, listener)
    current.stopLifecycle = () => {
      for (const [target, event, listener] of lifecycle) target?.removeEventListener?.(event, listener)
    }
    source.addEventListener("open", () => {
      const reconnect = opened || stale
      if (foreground()) stale = false
      push({ kind: reconnect ? "reconnected" : "open" })
      opened = true
    })
    source.addEventListener("error", () => push({ kind: "error" }))
    // The BFF sends unnamed messages. Avoid duplicating the TS contract's
    // named-event registry in this standalone browser module.
    source.addEventListener("message", ({ data }) => {
      if (stream === current && validEnvelope(data)) push({ kind: "event", raw: data })
    })
    return { accepted: true }
  } catch {
    closeStream()
    return { accepted: false }
  }
}

export async function openchatStreamNext(request) {
  if (!stream || request?.subscription !== stream.subscription) return { kind: "closed" }
  if (stream.queue.length) return stream.queue.shift()
  return new Promise((resolve) => stream.waiters.push(resolve))
}

export function openchatStreamStop(request) {
  if (!stream || request?.subscription !== stream.subscription) return { accepted: false }
  closeStream()
  return { accepted: true }
}

function segment(id) {
  if (typeof id !== "string" || !id || id.length > 256 || id === "." || id === "..") {
    throw new Error("invalid path segment")
  }
  return encodeURIComponent(id)
}

async function chatRequest(root, sessionID, action, body, method = "POST") {
  const url = `/api/sessions/${segment(sessionID)}/${action}`
  const response = await boundedFetch({ url, method, body: JSON.stringify(body) }, root)
  const { status } = response
  if (!Number.isInteger(status) || status < 200 || status > 599) throw new Error("invalid status")
  return { ok: status < 300, status, body: response.body }
}

const notices = new Set(["contextCompacted", "contextCompactionFailed", "fallbackUsed"])
// Prompt route, request/auth guards and the BFF's BackendError mapping.
const promptErrorCodes = new Set([
  "invalid_request", "too_many_requests", "paid_turn_cap_reached", "payload_too_large",
  "cross_origin", "unsupported_media_type", "unauthorized", "no_account_for_identity",
  "not_found", "conflict", "invalid", "unsupported", "unavailable", "internal_error",
])

export async function openchatChatPrompt(request, root = globalThis) {
  const failed = { ok: false, status: 0, code: null, pausedLike: false }
  try {
    const { sessionID, text, delivery, model, variant, agent } = request
    if (typeof text !== "string" || text.length > 32_000) return failed
    if (delivery !== undefined && delivery !== "queue") return failed
    for (const value of [model, variant, agent]) {
      if (value !== undefined && (typeof value !== "string" || value.length > 200)) return failed
    }
    const body = { text, delivery, model, variant, agent }
    const response = await chatRequest(root, sessionID, "prompt", body)
    if (!response.ok) failed.status = response.status
    const result = JSON.parse(response.body)
    if (!response.ok) {
      const { code, message } = result?.error ?? {}
      if (promptErrorCodes.has(code)) failed.code = code
      failed.pausedLike = typeof message === "string" && /paused/i.test(message)
      return failed
    }
    if (result?.ok !== true) return failed
    return {
      ok: true,
      queued: result.queued === true,
      notices: Array.isArray(result.notices) ? result.notices.filter((key) => notices.has(key)) : [],
    }
  } catch {
    return failed
  }
}

const compactStatuses = new Set(["accepted", "ended", "failed", "timeout"])

async function chatAction(send, compact = false) {
  try {
    const { ok, body } = await send()
    const result = JSON.parse(body)
    const valid = compact
      ? Object.keys(result).length === 2 && compactStatuses.has(result.status)
      : Object.keys(result).length === 1
    return { ok: ok && result?.ok === true && valid }
  } catch {
    return { ok: false }
  }
}

export function openchatChatInterrupt(request, root = globalThis) {
  return chatAction(() => chatRequest(root, request.sessionID, "interrupt", {}))
}

export function openchatChatCancelQueued(request, root = globalThis) {
  return chatAction(() =>
    chatRequest(root, request.sessionID, `inbox/${segment(request.messageID)}`, {}, "DELETE"))
}

export function openchatChatCompact(request, root = globalThis) {
  return chatAction(() => {
    const uuid = (root.crypto ?? globalThis.crypto).randomUUID().replaceAll("-", "")
    if (!/^[a-f0-9]{32}$/i.test(uuid)) throw new Error("invalid UUID")
    return chatRequest(root, request.sessionID, "compact", { id: `msg_compact_${uuid}` })
  }, true)
}

export function openchatStorageGet(key, root = globalThis) {
  try {
    const value = root[HOST_KEY]?.storage?.getItem(key)
    if (value === null || typeof value === "string") return value
  } catch {
    // Do not expose host details. wasm-bindgen catches the sanitized failure.
  }
  throw new Error("storage unavailable")
}

export function openchatStorageSet(key, value, root = globalThis) {
  try {
    if (typeof value !== "string") return false
    const storage = root[HOST_KEY]?.storage
    if (!storage) return false
    storage.setItem(key, value)
    return true
  } catch {
    return false
  }
}

export function openchatStorageRemove(key, root = globalThis) {
  try {
    const storage = root[HOST_KEY]?.storage
    if (!storage) return false
    storage.removeItem(key)
    return true
  } catch {
    return false
  }
}

// Rust supplies the canonical language tag. This bridge deliberately does not
// keep a second supported-locale allowlist.
export function openchatSetDocument({ title, lang }, root = globalThis) {
  if (
    typeof title !== "string" ||
    typeof lang !== "string" ||
    !/^[a-z]{2,8}(?:-[a-z0-9]{1,8})*$/u.test(lang)
  ) return false
  root.document.title = title
  root.document.documentElement.lang = lang
  return true
}

export async function call_openchat_export_data(sessionID, locale, root = globalThis) {
  try {
    if (locale !== "en" && locale !== "de") return "error"
    if (sessionID !== undefined &&
        (typeof sessionID !== "string" || !/^[A-Za-z0-9_-]+$/.test(sessionID))) return "error"
    const intent = sessionID === undefined ? { scope: "all" } : { scope: "session", sessionID }
    // Do not race a timer: the host may still be preparing a download.
    const result = await root[HOST_KEY].exportData(intent, locale)
    return result === "done" ? "done" : "error"
  } catch {
    return "error"
  }
}

// Invite intents carry only a generation (and the locale on create); the
// revealed credential stays in the host service and never crosses back.
// Generation 0 is valid, matching the service's safe-integer >= 0 rule.
function validInviteGeneration(generation) {
  return (
    typeof generation === "number" &&
    Number.isSafeInteger(generation) &&
    generation >= 0
  )
}

export async function call_openchat_invite_create(generation, locale, root = globalThis) {
  try {
    if (!validInviteGeneration(generation)) return "create-failed"
    if (locale !== "en" && locale !== "de") return "create-failed"
    const inviteCreate = root[HOST_KEY]?.inviteCreate
    if (typeof inviteCreate !== "function") return "create-failed"
    const result = await inviteCreate(generation, locale)
    return result === "created" || result === "no-invite" ? result : "create-failed"
  } catch {
    return "create-failed"
  }
}

export async function call_openchat_invite_copy(generation, root = globalThis) {
  try {
    if (!validInviteGeneration(generation)) return "copy-failed"
    const inviteCopy = root[HOST_KEY]?.inviteCopy
    if (typeof inviteCopy !== "function") return "copy-failed"
    const result = await inviteCopy(generation)
    return result === "copied" || result === "no-invite" || result === "copy-failed"
      ? result
      : "copy-failed"
  } catch {
    return "copy-failed"
  }
}

export async function call_openchat_invite_dismiss(generation, root = globalThis) {
  try {
    if (!validInviteGeneration(generation)) return "no-invite"
    const inviteDismiss = root[HOST_KEY]?.inviteDismiss
    if (typeof inviteDismiss !== "function") return "no-invite"
    await inviteDismiss(generation)
    return "no-invite"
  } catch {
    return "no-invite"
  }
}

export async function call_openchat_push_state(root = globalThis) {
  return root[HOST_KEY]?.pushEnv?.state() ?? { supported: false, permission: "denied" }
}

export async function call_openchat_push_request_permission(root = globalThis) {
  // No fallback: a missing host or a rejected request stays a rejection so
  // the caller routes it through the update-failure path, not denial.
  return root[HOST_KEY]?.pushEnv?.requestPermission()
}

export async function call_openchat_push_subscribe_key(key, root = globalThis) {
  return root[HOST_KEY]?.pushEnv?.subscribe(key) ?? { supported: false, accepted: false }
}

export async function call_openchat_push_unsubscribe_current(root = globalThis) {
  return root[HOST_KEY]?.pushEnv?.unsubscribeCurrent() ?? { supported: false, accepted: false }
}

export function openchatPushSubscribe(root = globalThis) {
  const subscribe = root[HOST_KEY]?.pushSubscribe
  return typeof subscribe === "function" ? subscribe() : { supported: false, accepted: false }
}

export function openchatDictationStart(root = globalThis) {
  const start = root[HOST_KEY]?.dictationStart
  return typeof start === "function" ? start() : { supported: false, accepted: false }
}

export function openchatDictationStop(root = globalThis) {
  const stop = root[HOST_KEY]?.dictationStop
  return typeof stop === "function" ? stop() : { supported: false, accepted: false }
}

export function openchatMountIframe(request, root = globalThis) {
  const mount = root[HOST_KEY]?.mountIframe
  if (typeof mount !== "function") throw new Error("iframe host unavailable")
  mount(request)
  return true
}

// Keep File objects in the browser: only chip metadata crosses into Rune.
export function openchatPickFiles(root = globalThis) {
  return new Promise((resolve) => {
    const input = root.document.createElement("input")
    input.type = "file"
    input.multiple = true
    input.dataset.testid = "attachment-input"
    input.onchange = () => resolve(Array.from(input.files ?? []))
    input.oncancel = () => resolve([])
    input.click()
  })
}

export async function openchatUploadFile(sessionID, file, root = globalThis) {
  const query = new URLSearchParams({ name: file.name })
  const url = `/api/sessions/${segment(sessionID)}/files?${query}`
  const response = await boundedFetch({ url, method: "POST" }, root, file)
  const result = JSON.parse(response.body)
  if (response.status >= 200 && response.status < 300 && typeof result?.name === "string") {
    return JSON.stringify({ name: result.name })
  }
  return JSON.stringify({ code: result?.error?.code ?? result?.code })
}

// Rust pushes shell-wide answer-in-progress transitions so the native PWA
// guard can withhold an explicit update reload without polling.
export function openchatSetStreamActive(active, root = globalThis) {
  try {
    const callback = root[HOST_KEY]?.setStreamActive
    if (typeof callback === "function") callback(active === true)
  } catch {
    // A host guard failure must never disturb the running app.
  }
}

// One listener pair per mounted chat; removing the watch also releases the
// pending wasm continuation on navigation or identity change.
let stopWatch
export function openchatWatchNetwork(callback) {
  stopWatch?.()
  stopWatch = undefined
  if (!callback) return
  const notify = () => callback(navigator.onLine === false)
  addEventListener("online", notify)
  addEventListener("offline", notify)
  stopWatch = () => {
    removeEventListener("online", notify)
    removeEventListener("offline", notify)
  }
  notify()
}

// Authenticated #105 claim. Return actual File objects, never JSON/base64.
export async function openchatClaimShare(token, root = globalThis) {
  const response = await root.fetch(`/api/share/stash/${encodeURIComponent(token)}`, {
    method: "POST",
    credentials: "same-origin",
    headers: { "content-type": "application/json", accept: "multipart/form-data" },
    body: "{}",
  })
  if (!response.ok) return response.status === 404 ? "expired" : "failed"
  const form = await response.formData()
  const field = (key) => typeof form.get(key) === "string" ? form.get(key) : ""
  const files = form.getAll("files").filter((file) => typeof file !== "string")
  if (files.length > 10) return "too_many"
  if (files.reduce((sum, file) => sum + file.size, 0) > 20 * 1024 * 1024) return "too_large"
  return [field("title"), field("text"), field("url"), files]
}
