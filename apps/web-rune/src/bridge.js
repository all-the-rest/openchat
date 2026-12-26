/**
 * Minimal non-React browser bridge for the Rune app.
 *
 * This file owns browser APIs only. It does not render UI or write payloads to
 * the console. Rust owns request/state/error types; callers keep credentials
 * inside fetch request bodies and out of every event or user-facing label.
 */

export function openchatFetch(request, root = globalThis) {
  const options = {
    method: request.method,
    credentials: "same-origin",
    redirect: "error",
  }
  if (request.body !== null && request.body !== undefined) options.body = request.body

  return Promise.resolve()
    .then(() => {
      const pageUrl = new URL(root.location.href)
      const resolvedUrl = new URL(request.url, pageUrl)
      if (resolvedUrl.origin === "null" || resolvedUrl.origin !== pageUrl.origin) {
        throw new Error("cross-origin request")
      }
      return root.fetch(resolvedUrl.href, options)
    })
    .then(async (response) => ({
      status: response.status,
      body: await response.text(),
    }))
    .catch(() => {
      throw new Error("bridge fetch failed")
    })
}

export function openchatStorageGet(key, root = globalThis) {
  try {
    const value = root.localStorage.getItem(key)
    return value === null ? null : JSON.parse(value)
  } catch {
    return null
  }
}

export function openchatStorageSet(key, value, root = globalThis) {
  try {
    const json = JSON.stringify(value)
    if (json === undefined) return false
    root.localStorage.setItem(key, json)
    return true
  } catch {
    return false
  }
}

export function openchatStorageRemove(key, root = globalThis) {
  try {
    root.localStorage.removeItem(key)
    return true
  } catch {
    return false
  }
}

// Mirror Rust's embedded en/de catalog allowlist; unsupported values do not
// change <html lang> or the title, even if a future JS caller bypasses Rust.
export function openchatSetDocument({ title, lang }, root = globalThis) {
  const locale = typeof lang === "string" ? lang.split(/[-_]/u, 1)[0].toLowerCase() : ""
  if (locale !== "en" && locale !== "de") return false
  root.document.title = title
  root.document.documentElement.lang = locale
  return true
}

export function openchatPushSubscribe(root = globalThis) {
  const host = root.__openchatPushSubscribeHost
  return typeof host === "function" ? host() : { supported: false }
}

export function openchatDictationStart(root = globalThis) {
  const dictation = root.__openchatDictation
  return typeof dictation?.start === "function"
    ? dictation.start()
    : { supported: false }
}

export function openchatDictationStop(root = globalThis) {
  const dictation = root.__openchatDictation
  return typeof dictation?.stop === "function"
    ? dictation.stop()
    : { supported: false }
}
