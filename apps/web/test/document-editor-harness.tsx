import type { DocumentConflictResponse, DocumentVersionResponse } from "@openchat/contracts"
import { fireEvent, render, screen } from "@testing-library/react"
import { useEffect } from "react"
import { vi } from "vitest"
import { DocumentEditorPanel } from "../src/artifacts/DocumentEditorPanel"
import type { DocumentOpenTarget } from "../src/artifacts/documentPanel"
import { useDocumentEditor } from "../src/artifacts/useDocumentEditor"
import type { DocumentEndpoints } from "../src/api/documents"
import { I18nProvider } from "../src/i18n/provider"

export const DOCUMENT_ID = "123e4567-e89b-12d3-a456-426614174000"
export const HEAD_ID = "123e4567-e89b-12d3-a456-426614174001"
export const OLD_ID = "123e4567-e89b-12d3-a456-426614174002"
export const NEXT_ID = "123e4567-e89b-12d3-a456-426614174003"
export const CURRENT_ID = "123e4567-e89b-12d3-a456-426614174004"
export const OLD_CONTENT = "a".repeat(64)
export const HEAD_CONTENT = "b".repeat(64)
export const NEXT_CONTENT = "c".repeat(64)
export const CURRENT_CONTENT = "d".repeat(64)

export const HEAD_SOURCE = "# Head\n"
export const OLD_SOURCE = "# Clicked old version\n"
export const CURRENT_SOURCE = "# Current head\n"

export function version(overrides: Partial<DocumentVersionResponse> = {}): DocumentVersionResponse {
  return {
    versionID: HEAD_ID,
    documentID: DOCUMENT_ID,
    contentID: HEAD_CONTENT,
    version: 1,
    kind: "markdown",
    createdAt: "2026-12-17T12:00:00.000Z",
    title: "Quarterly notes",
    bytes: 7,
    mime: "text/markdown; charset=utf-8",
    url: `https://artifacts.example.test/a/${HEAD_CONTENT}?exp=4070908800&sig=${"s".repeat(43)}`,
    expiresAt: "2099-01-01T00:00:00.000Z",
    ...overrides,
  }
}

export const HEAD = version()
export const SECOND = version({
  versionID: NEXT_ID,
  contentID: NEXT_CONTENT,
  version: 2,
  parentVersionID: HEAD_ID,
  createdAt: "2026-12-17T12:05:00.000Z",
})
export const CURRENT = version({
  versionID: CURRENT_ID,
  contentID: CURRENT_CONTENT,
  version: 3,
  parentVersionID: NEXT_ID,
  createdAt: "2026-12-17T12:10:00.000Z",
})

export const TARGET: DocumentOpenTarget = {
  documentID: DOCUMENT_ID,
  versionID: OLD_ID,
  contentID: OLD_CONTENT,
  kind: "markdown",
  title: "Quarterly notes",
}

export function sources(map: Record<string, string> = {}) {
  const all: Record<string, string> = {
    [HEAD_CONTENT]: HEAD_SOURCE,
    [OLD_CONTENT]: OLD_SOURCE,
    [NEXT_CONTENT]: "## Next\n",
    [CURRENT_CONTENT]: CURRENT_SOURCE,
    ...map,
  }
  return vi.fn(async (contentID: string) => all[contentID] ?? null)
}

export function endpoints(overrides: Partial<DocumentEndpoints> = {}): DocumentEndpoints {
  return {
    listVersions: vi.fn(async () => []),
    listDocumentVersions: vi.fn(async () => [HEAD]),
    saveVersion: vi.fn(async () => ({ ok: true as const, version: SECOND })),
    ...overrides,
  }
}

export function conflict(overrides: Partial<DocumentConflictResponse> = {}): DocumentConflictResponse {
  return {
    error: { code: "artifact_conflict", message: "Document version is stale" },
    current: CURRENT,
    parent: HEAD,
    parentVersionID: HEAD_ID,
    ...overrides,
  }
}

export function EditorHarness({
  target = TARGET,
  api = endpoints(),
  read = sources(),
}: {
  target?: DocumentOpenTarget
  api?: DocumentEndpoints
  read?: (contentID: string) => Promise<string | null>
}) {
  const editor = useDocumentEditor({ sessionID: "ses_1", endpoints: api, readSource: read })
  // Opening the same lineage again must keep the draft; only a new target
  // object is delivered here, exactly like a second Edit click.
  useEffect(() => {
    editor.open(target)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target])
  return <DocumentEditorPanel editor={editor} sessionID="ses_1" />
}

export function renderEditor(props: Parameters<typeof EditorHarness>[0] = {}) {
  return render(
    <I18nProvider initialLocale="en">
      <EditorHarness {...props} />
    </I18nProvider>,
  )
}

export function textarea(): HTMLTextAreaElement {
  return screen.getByTestId("document-editor-source") as HTMLTextAreaElement
}

export async function type(value: string) {
  fireEvent.change(textarea(), { target: { value } })
}
