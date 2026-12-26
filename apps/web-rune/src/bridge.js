/**
 * Minimal non-React browser bridge for the Rune app.
 *
 * This file owns browser APIs only. It does not render UI or write payloads to
 * the console. Rust owns request/state/error types; callers keep credentials
 * inside fetch request bodies and out of every event or user-facing label.
 */
;(function installOpenchatBridge(root) {
  "use strict"

  root.__openchatFetch = function openchatFetch(request) {
    const options = {
      method: request.method,
      credentials: "same-origin",
    }
    if (request.body !== null && request.body !== undefined) options.body = request.body
    return Promise.resolve()
      .then(() => root.fetch(request.url, options))
      .then(async (response) => ({
        status: response.status,
        body: await response.text(),
      }))
      .catch(() => {
        throw new Error("bridge fetch failed")
      })
  }

  root.__openchatStorageGet = function openchatStorageGet(key) {
    try {
      const value = root.localStorage.getItem(key)
      return value === null ? null : JSON.parse(value)
    } catch {
      return null
    }
  }

  root.__openchatStorageSet = function openchatStorageSet(key, value) {
    try {
      const json = JSON.stringify(value)
      if (json === undefined) return false
      root.localStorage.setItem(key, json)
      return true
    } catch {
      return false
    }
  }

  root.__openchatStorageRemove = function openchatStorageRemove(key) {
    try {
      root.localStorage.removeItem(key)
      return true
    } catch {
      return false
    }
  }

  // Mirror Rust's embedded en/de catalog allowlist; unsupported values do not
  // change <html lang> or the title, even if a future JS caller bypasses Rust.
  root.__openchatSetDocument = function openchatSetDocument({ title, lang }) {
    const locale = typeof lang === "string" ? lang.split(/[-_]/u, 1)[0].toLowerCase() : ""
    if (locale !== "en" && locale !== "de") return false
    root.document.title = title
    root.document.documentElement.lang = locale
    return true
  }

  root.__openchatPushSubscribe = function openchatPushSubscribe() {
    const host = root.__openchatPushSubscribeHost
    return typeof host === "function" ? host() : { supported: false }
  }

  root.__openchatDictationStart = function openchatDictationStart() {
    const dictation = root.__openchatDictation
    return typeof dictation?.start === "function"
      ? dictation.start()
      : { supported: false }
  }

  root.__openchatDictationStop = function openchatDictationStop() {
    const dictation = root.__openchatDictation
    return typeof dictation?.stop === "function"
      ? dictation.stop()
      : { supported: false }
  }
})(globalThis)
