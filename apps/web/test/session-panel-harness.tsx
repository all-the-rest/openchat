import type { ChatFileInfo, ChatFilesResponse } from "@openchat/contracts"
import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useRef } from "react"
import { vi } from "vitest"
import {
  SessionSidePanelLoadError,
  SessionSidePanelToggle,
  SessionSidePanelView,
} from "../src/chat/SessionSidePanel"
import { useSessionSidePanel } from "../src/chat/useSessionSidePanel"
import { I18nProvider } from "../src/i18n/provider"

export const SESSION = "ses_panel"
export const RAIL_Q = "(min-width: 1024px)"
export const SHEET_Q = "(min-width: 640px)"
export const RAIL = { [RAIL_Q]: true, [SHEET_Q]: true }
export const SHEET = { [RAIL_Q]: false, [SHEET_Q]: true }
export const FULLSCREEN = { [RAIL_Q]: false, [SHEET_Q]: false }

export function panelFile(name: string): ChatFileInfo {
  return {
    name,
    displayName: name,
    size: 1536,
    mtime: "2026-11-18T12:00:00.000Z",
    mime: "application/pdf",
    origin: "upload",
    sha256: "a".repeat(64),
  }
}

export function panelResponse(files: ChatFileInfo[]): ChatFilesResponse {
  return {
    files,
    quota: { usedBytes: 1536, quotaBytes: 4096, totalUsedBytes: 1536, totalQuotaBytes: 1_000_000 },
  }
}

export function stubMatchMedia(queries: Record<string, boolean>) {
  return vi.spyOn(window, "matchMedia").mockImplementation(
    (query: string) =>
      ({
        matches: queries[query] ?? false,
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      }) as unknown as MediaQueryList,
  )
}

/** Live stub so a breakpoint crossing while open can be driven mid-test. */
export function stubMatchMediaLive(initial: Record<string, boolean>) {
  const state = { ...initial }
  const listeners = new Map<string, Set<() => void>>()
  const lists = new Map<string, MediaQueryList>()
  const listFor = (query: string) => {
    const existing = lists.get(query)
    if (existing) return existing
    const queryListeners = new Set<() => void>()
    listeners.set(query, queryListeners)
    const list = {
      get matches() {
        return state[query] ?? false
      },
      media: query,
      onchange: null,
      addListener: (cb: () => void) => {
        queryListeners.add(cb)
      },
      removeListener: (cb: () => void) => {
        queryListeners.delete(cb)
      },
      addEventListener: (_type: string, cb: () => void) => {
        queryListeners.add(cb)
      },
      removeEventListener: (_type: string, cb: () => void) => {
        queryListeners.delete(cb)
      },
      dispatchEvent: vi.fn(),
    } as unknown as MediaQueryList
    lists.set(query, list)
    return list
  }
  const spy = vi.spyOn(window, "matchMedia").mockImplementation((query: string) => listFor(query))
  return {
    spy,
    set(query: string, value: boolean) {
      state[query] = value
      listeners.get(query)?.forEach((cb) => cb())
    },
  }
}

/** Mirrors the ChatPage seats: heading fallback, header toggle, error
 * strip, main column stand-ins, then the panel view. The sessionID prop
 * lets a test switch chats mid-flight (`rerenderPanel`), as the router
 * would in ChatPage. */
function Harness({ sessionID = SESSION }: { sessionID?: string }) {
  const headingRef = useRef<HTMLHeadingElement>(null)
  const panel = useSessionSidePanel({ sessionID, fallbackRef: headingRef })
  return (
    <>
      <h1 ref={headingRef} tabIndex={-1} data-testid="chat-heading" className="outline-none">
        Chat title
      </h1>
      <SessionSidePanelToggle panel={panel} />
      <SessionSidePanelLoadError panel={panel} />
      <div data-testid="transcript-stub" tabIndex={-1}>
        Transcript
      </div>
      <button type="button" data-testid="after-panel">
        After
      </button>
      <textarea data-testid="composer-stub" aria-label="Composer" defaultValue="" />
      <SessionSidePanelView panel={panel} />
    </>
  )
}

export function panelTree(sessionID: string = SESSION, locale: "en" | "de" = "en") {
  return (
    <I18nProvider initialLocale={locale}>
      <Harness sessionID={sessionID} />
    </I18nProvider>
  )
}

export function renderPanel(locale: "en" | "de" = "en", sessionID: string = SESSION) {
  return render(panelTree(sessionID, locale))
}

/** Re-renders the harness under another session, the routed ChatPage switch. */
export function rerenderPanel(
  view: ReturnType<typeof renderPanel>,
  sessionID: string,
  locale: "en" | "de" = "en",
) {
  view.rerender(panelTree(sessionID, locale))
}

export async function openPanel(user: ReturnType<typeof userEvent.setup>) {
  const toggle = await screen.findByTestId("session-files-toggle")
  await user.click(toggle)
  return toggle
}
