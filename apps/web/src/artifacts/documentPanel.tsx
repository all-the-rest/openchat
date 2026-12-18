import type { DocumentKind } from "@openchat/contracts"
import { createContext, useContext, type ReactNode } from "react"

/**
 * The seam between a transcript document part and the session side panel.
 *
 * `DocumentPart` renders the Edit action only when this context exists, so a
 * standalone part (viewer, tests) stays read-only. The provider lives inside
 * `Transcript`; the panel itself is a sibling column rendered by `ChatPage`
 * from the same `useSessionSidePanel` instance, which is why the context only
 * carries the open callback and not the editor state.
 */

/** What a part hands the editor. Only the clicked version names its source. */
export interface DocumentOpenTarget {
  documentID: string
  /** The clicked version; the editor still opens the lineage head. */
  versionID: string
  /** Content id of the clicked version: the read-only fallback source. */
  contentID: string
  kind: DocumentKind
  title: string
}

export type OpenDocument = (target: DocumentOpenTarget) => void

const DocumentPanelContext = createContext<OpenDocument | null>(null)

export function DocumentPanelProvider({
  onOpen,
  children,
}: {
  onOpen: OpenDocument | null
  children: ReactNode
}) {
  return <DocumentPanelContext.Provider value={onOpen}>{children}</DocumentPanelContext.Provider>
}

/** Null outside a transcript that owns a side panel: no Edit action then. */
export function useDocumentPanel(): OpenDocument | null {
  return useContext(DocumentPanelContext)
}
