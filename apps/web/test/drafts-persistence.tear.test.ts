import { expect } from "vitest"
import { gen, property } from "@anomaly/tear/pbt"
import { propTest } from "@anomaly/tear/pbt/vitest"
import { clearDraft, draftStorageKey, readDraft, writeDraft } from "../src/chat/drafts"

function memoryStorage(): Storage {
  const map = new Map<string, string>()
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

const draftKey = "ses_prop"

propTest(
  "arbitrary draft text round-trips verbatim through injected storage",
  { maxRuns: 80 },
  property(
    gen.string({ minLength: 0, maxLength: 128 }),
    (text) => {
      const storage = memoryStorage()
      writeDraft(draftKey, text, storage)
      const raw = storage.getItem(draftStorageKey(draftKey))
      expect(raw).toBe(text.length === 0 ? null : text)
      expect(readDraft(draftKey, storage)).toBe(text)
    },
  ),
)

propTest(
  "JSON-looking drafts with a top-level v key are never decoded as envelopes",
  { maxRuns: 80 },
  property(
    gen.int({ min: -5, max: 5 }),
    gen.string({ minLength: 0, maxLength: 80 }),
    (version, text) => {
      const draft = JSON.stringify({
        v: version,
        text,
        updatedAt: 1,
        writerId: "prop",
        seq: 1,
      })
      const storage = memoryStorage()
      writeDraft(draftKey, draft, storage)
      expect(storage.getItem(draftStorageKey(draftKey))).toBe(draft)
      expect(readDraft(draftKey, storage)).toBe(draft)
    },
  ),
)

propTest(
  "clearing removes the stored entry for any draft text",
  { maxRuns: 80 },
  property(
    gen.string({ minLength: 0, maxLength: 64 }),
    (text) => {
      const storage = memoryStorage()
      writeDraft(draftKey, text, storage)
      clearDraft(draftKey, storage)
      expect(storage.getItem(draftStorageKey(draftKey))).toBeNull()
      expect(readDraft(draftKey, storage)).toBe("")
    },
  ),
)
