import { choice, expect, host, test, type Choice } from "@anomaly/tear/mbt"
import {
  clearDraft,
  draftStorageKey,
  NEW_DRAFT_KEY,
  readDraft,
  writeDraft,
} from "../src/chat/drafts"

interface ModelState {
  expected: Record<DraftID, string>
}

const draftIDs = ["ses-first", "ses-second", NEW_DRAFT_KEY] as const
type DraftID = (typeof draftIDs)[number]

type Act = { op: "write"; key: DraftID; text: string } | { op: "clear"; key: DraftID }
type Snap = Record<DraftID, { visible: string; stored: string | null }>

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

const drafts = host<Storage, Act, undefined, Snap>({
  open: () => memoryStorage(),
  act: (storage, action) => {
    if (action.op === "clear") clearDraft(action.key, storage)
    else writeDraft(action.key, action.text, storage)
  },
  observe: (storage) =>
    Object.fromEntries(
      draftIDs.map((key) => [
        key,
        {
          visible: readDraft(key, storage),
          stored: storage.getItem(draftStorageKey(key)),
        },
      ]),
    ) as Snap,
})

export default test<Act, ModelState, { drafts: typeof drafts }>({
  id: "draft-persistence-multi-key-clear",
  maxSteps: 12,
  hosts: { drafts },
  state: () => ({ expected: { "ses-first": "", "ses-second": "", [NEW_DRAFT_KEY]: "" } }),
  choices(w): Choice<Act>[] {
    return draftIDs.flatMap((key) => [
      choice({ op: "write", key, text: `${key} first` }),
      choice({ op: "write", key, text: `${key} replacement` }),
      choice({ op: "clear", key }),
      choice({ op: "write", key, text: `${key} after clear` }),
    ])
  },
  act(w, action) {
    w.state.expected[action.key] = action.op === "clear" ? "" : action.text
    w.hosts.drafts.send(action)
  },
  check(w) {
    const snapshot = w.snapshots.drafts
    for (const key of draftIDs) {
      expect(snapshot[key].visible, `visible ${key}`).toEqual(w.state.expected[key])
      expect(snapshot[key].stored, `stored ${key}`).toEqual(w.state.expected[key] || null)
    }
  },
})
