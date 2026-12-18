import type { ChatFileInfo, ChatFilesResponse } from "@openchat/contracts"
import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useRef } from "react"
import { vi } from "vitest"
import type { DocumentOpenTarget } from "../src/artifacts/documentPanel"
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

/** The part a panel test opens; ids are opaque like the BFF's. */
export const DOCUMENT_TARGET: DocumentOpenTarget = {
  documentID: "123e4567-e89b-12d3-a456-426614174000",
  versionID: "123e4567-e89b-12d3-a456-426614174001",
  contentID: "a".repeat(64),
  kind: "markdown",
  title: "Quarterly notes",
}

/** A second lineage, for the "never drop a dirty draft silently" case. */
export const OTHER_DOCUMENT_TARGET: DocumentOpenTarget = {
  documentID: "123e4567-e89b-12d3-a456-426614174010",
  versionID: "123e4567-e89b-12d3-a456-426614174011",
  contentID: "b".repeat(64),
  kind: "markdown",
  title: "Roadmap",
}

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
 * would in ChatPage; `withDocument` renders the Edit-action stand-in a
 * transcript document part would be. */
function Harness({
  sessionID = SESSION,
  withDocument = false,
}: {
  sessionID?: string
  withDocument?: boolean
}) {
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
      {withDocument ? (
        <>
          <button
            type="button"
            data-testid="open-document"
            onClick={() => panel.openDocument(DOCUMENT_TARGET)}
          >
            Open document
          </button>
          <button
            type="button"
            data-testid="open-document-other"
            onClick={() => panel.openDocument(OTHER_DOCUMENT_TARGET)}
          >
            Open other document
          </button>
        </>
      ) : null}
      <SessionSidePanelView panel={panel} />
    </>
  )
}

export function panelTree(
  sessionID: string = SESSION,
  locale: "en" | "de" = "en",
  withDocument = false,
) {
  return (
    <I18nProvider initialLocale={locale}>
      <Harness sessionID={sessionID} withDocument={withDocument} />
    </I18nProvider>
  )
}

export function renderPanel(
  locale: "en" | "de" = "en",
  sessionID: string = SESSION,
  withDocument = false,
) {
  return render(panelTree(sessionID, locale, withDocument))
}

/** Re-renders the harness under another session, the routed ChatPage switch. */
export function rerenderPanel(
  view: ReturnType<typeof renderPanel>,
  sessionID: string,
  locale: "en" | "de" = "en",
  withDocument = false,
) {
  view.rerender(panelTree(sessionID, locale, withDocument))
}

export async function openPanel(user: ReturnType<typeof userEvent.setup>) {
  const toggle = await screen.findByTestId("session-files-toggle")
  await user.click(toggle)
  return toggle
}
