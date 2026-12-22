import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { clearDraft, draftStorageKey, readDraft, writeDraft } from "../src/chat/drafts"
import { setStorageScope } from "../src/storage/scope"

function memoryStorage(initial: Record<string, string> = {}): Storage {
  const map = new Map(Object.entries(initial))
  return {
    get length() {
      return map.size
    },
    clear: () => map.clear(),
    getItem: (key) => map.get(key) ?? null,
    key: (index) => [...map.keys()][index] ?? null,
    removeItem: (key) => void map.delete(key),
    setItem: (key, value) => void map.set(key, value),
  }
}

function replaceLocalStorage(storage: Storage | null): () => void {
  const descriptor = Object.getOwnPropertyDescriptor(window, "localStorage")
  Object.defineProperty(window, "localStorage", {
    configurable: true,
    get: () => storage,
  })
  return () => {
    if (descriptor) Object.defineProperty(window, "localStorage", descriptor)
    else Reflect.deleteProperty(window, "localStorage")
  }
}

describe("draft persistence migration and fallback", () => {
  beforeEach(() => {
    window.localStorage.clear()
    window.sessionStorage.clear()
  })

  afterEach(() => setStorageScope(null))

  it("migrates a legacy session draft to localStorage on first read", () => {
    const key = draftStorageKey("ses_migrate")
    window.sessionStorage.setItem(key, "legacy text")

    expect(readDraft("ses_migrate")).toBe("legacy text")
    expect(window.localStorage.getItem(key)).toBe("legacy text")
    expect(window.sessionStorage.getItem(key)).toBeNull()

    writeDraft("ses_migrate", "edited text")
    expect(window.localStorage.getItem(key)).toBe("edited text")
    expect(window.sessionStorage.getItem(key)).toBeNull()
  })

  it("keeps the legacy session copy when migration cannot write localStorage", () => {
    const key = draftStorageKey("ses_migration_fails")
    window.sessionStorage.setItem(key, "legacy text")
    const quotaLocal = memoryStorage()
    quotaLocal.setItem = () => {
      throw new DOMException("quota", "QuotaExceededError")
    }
    const restore = replaceLocalStorage(quotaLocal)
    try {
      expect(readDraft("ses_migration_fails")).toBe("legacy text")
      expect(quotaLocal.getItem(key)).toBeNull()
      expect(window.sessionStorage.getItem(key)).toBe("legacy text")
      expect(readDraft("ses_migration_fails")).toBe("legacy text")
    } finally {
      restore()
    }
  })

  it("prefers localStorage and removes a stale legacy session copy", () => {
    const key = draftStorageKey("ses_local")
    writeDraft("ses_local", "local text")
    window.sessionStorage.setItem(key, "legacy text")

    expect(readDraft("ses_local")).toBe("local text")
    expect(window.sessionStorage.getItem(key)).toBeNull()
  })

  it("treats a present empty local entry as authoritative over a stale legacy copy", () => {
    const key = draftStorageKey("ses_empty_local")
    window.localStorage.setItem(key, "")
    window.sessionStorage.setItem(key, "stale legacy")

    expect(readDraft("ses_empty_local")).toBe("")
    expect(window.localStorage.getItem(key)).toBe("")
    expect(window.sessionStorage.getItem(key)).toBeNull()
  })

  it("round-trips JSON-looking draft text verbatim instead of decoding envelopes", () => {
    const key = draftStorageKey("ses_json")
    const envelopeLike = JSON.stringify({
      v: 1,
      text: "inner text",
      updatedAt: 1,
      writerId: "old",
      seq: 0,
    })
    writeDraft("ses_json", envelopeLike)
    expect(window.localStorage.getItem(key)).toBe(envelopeLike)
    expect(readDraft("ses_json")).toBe(envelopeLike)

    const legacyKey = draftStorageKey("ses_legacy_json")
    const futureLike = JSON.stringify({ v: 2, text: "future format" })
    window.sessionStorage.setItem(legacyKey, futureLike)
    expect(readDraft("ses_legacy_json")).toBe(futureLike)
    expect(window.localStorage.getItem(legacyKey)).toBe(futureLike)
    expect(window.sessionStorage.getItem(legacyKey)).toBeNull()
  })

  it("clears both current and legacy copies", () => {
    const key = draftStorageKey("ses_clear")
    writeDraft("ses_clear", "saved")
    window.sessionStorage.setItem(key, "legacy")

    clearDraft("ses_clear")

    expect(window.localStorage.getItem(key)).toBeNull()
    expect(window.sessionStorage.getItem(key)).toBeNull()
    expect(readDraft("ses_clear")).toBe("")
  })

  it("clears a legacy session copy when localStorage is unavailable", () => {
    const key = draftStorageKey("ses_clear_no_local")
    window.sessionStorage.setItem(key, "legacy")
    const restore = replaceLocalStorage(null)
    try {
      clearDraft("ses_clear_no_local")
      expect(window.sessionStorage.getItem(key)).toBeNull()
    } finally {
      restore()
    }
  })

  it("clears the legacy copy even when localStorage removal throws", () => {
    const key = draftStorageKey("ses_clear_throwing_local")
    window.sessionStorage.setItem(key, "legacy")
    const deniedLocal = {
      removeItem: () => {
        throw new Error("local removal denied")
      },
    } as unknown as Storage
    const restore = replaceLocalStorage(deniedLocal)
    try {
      expect(() => clearDraft("ses_clear_throwing_local")).not.toThrow()
      expect(window.sessionStorage.getItem(key)).toBeNull()
    } finally {
      restore()
    }
  })

  it("falls back to sessionStorage on local write failure and drops a stale local shadow", () => {
    const key = draftStorageKey("ses_quota")
    const quotaLocal = memoryStorage({ [key]: "stale local" })
    quotaLocal.setItem = () => {
      throw new DOMException("quota", "QuotaExceededError")
    }
    window.sessionStorage.setItem(key, "legacy")
    const restore = replaceLocalStorage(quotaLocal)
    try {
      writeDraft("ses_quota", "edited")
      expect(quotaLocal.getItem(key)).toBeNull()
      expect(window.sessionStorage.getItem(key)).toBe("edited")
      expect(readDraft("ses_quota")).toBe("edited")
    } finally {
      restore()
    }
  })

  it("falls back to sessionStorage for non-empty writes when localStorage is unavailable", () => {
    const key = draftStorageKey("ses_no_local")
    const restore = replaceLocalStorage(null)
    try {
      writeDraft("ses_no_local", "tab only")
      expect(window.sessionStorage.getItem(key)).toBe("tab only")
      expect(readDraft("ses_no_local")).toBe("tab only")

      clearDraft("ses_no_local")
      expect(window.sessionStorage.getItem(key)).toBeNull()
      expect(readDraft("ses_no_local")).toBe("")
    } finally {
      restore()
    }
  })

  it("scopes localStorage drafts per account", () => {
    setStorageScope("owner@example.com")
    writeDraft("ses_shared", "owner secret")
    setStorageScope("member@example.com")
    expect(readDraft("ses_shared")).toBe("")
    writeDraft("ses_shared", "member text")
    expect(readDraft("ses_shared")).toBe("member text")
    setStorageScope("owner@example.com")
    expect(readDraft("ses_shared")).toBe("owner secret")
    setStorageScope(null)
  })

  it("scopes the sessionStorage fallback per account", () => {
    const restore = replaceLocalStorage(null)
    try {
      setStorageScope("owner@example.com")
      writeDraft("ses_scoped", "owner secret")
      setStorageScope("member@example.com")
      expect(readDraft("ses_scoped")).toBe("")
      setStorageScope("owner@example.com")
      expect(readDraft("ses_scoped")).toBe("owner secret")
    } finally {
      setStorageScope(null)
      window.sessionStorage.clear()
      restore()
    }
  })
})
