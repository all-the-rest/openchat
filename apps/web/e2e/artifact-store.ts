import { mkdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import {
  E2E_ARTIFACT_CREATED_AT,
  E2E_ARTIFACT_HTML,
  E2E_ARTIFACT_ID,
  E2E_ARTIFACT_TITLE,
  E2E_VANILLA_HTML,
  E2E_VANILLA_ID,
  E2E_VANILLA_TITLE,
  E2E_IMAGE_CREATED_AT,
  E2E_IMAGE_ID,
  E2E_IMAGE_PNG,
  E2E_IMAGE_TITLE,
  E2E_PDF,
  E2E_PDF_CREATED_AT,
  E2E_PDF_ID,
  E2E_PDF_TITLE,
  FAKE_DOCUMENT_ARTIFACT_ID,
  FAKE_DOCUMENT_HTML,
  FAKE_DOCUMENT_ID,
  FAKE_DOCUMENT_MESSAGE_ID,
  FAKE_DOCUMENT_SESSION_ID,
  FAKE_DOCUMENT_TITLE,
  FAKE_DOCUMENT_VERSION_ID,
  FAKE_EDITOR_ARTIFACT_ID,
  FAKE_EDITOR_DOCUMENT_ID,
  FAKE_EDITOR_MARKDOWN,
  FAKE_EDITOR_MESSAGE_ID,
  FAKE_EDITOR_SESSION_ID,
  FAKE_EDITOR_TITLE,
  FAKE_EDITOR_VERSION_ID,
  FAKE_EMAIL_ARTIFACT_ID,
  FAKE_EMAIL_DOCUMENT_ID,
  FAKE_EMAIL_HTML,
  FAKE_EMAIL_MESSAGE_ID,
  FAKE_EMAIL_SESSION_ID,
  FAKE_EMAIL_TITLE,
  FAKE_EMAIL_VERSION_ID,
  FAKE_REVISION_ARTIFACT_ID,
  FAKE_REVISION_DOCUMENT_ID,
  FAKE_REVISION_MARKDOWN,
  FAKE_REVISION_MESSAGE_ID,
  FAKE_REVISION_SESSION_ID,
  FAKE_REVISION_TITLE,
  FAKE_REVISION_VERSION_ID,
} from "./artifact-fixture"

/**
 * Seeds the artifact store before the BFF and the artifact host start:
 * content-addressed like the real store, so the library lists deterministic
 * documents and the host serves them over signed URLs without any network.
 * The document chats' bytes and lineage records must match the fake backend's
 * transcript parts, or the side panel would open a dangling head.
 */
function seedArtifact(
  dir: string,
  options: {
    id: string
    title: string
    createdAt: string
    file: string
    bytes: string | Buffer
    mime?: string
  },
): void {
  const directory = join(dir, options.id)
  mkdirSync(directory, { recursive: true })
  writeFileSync(join(directory, options.file), options.bytes)
  writeFileSync(
    join(directory, "meta.json"),
    JSON.stringify({
      title: options.title,
      bytes: Buffer.byteLength(options.bytes),
      createdAt: options.createdAt,
      ...(options.mime ? { mime: options.mime } : {}),
    }),
  )
}

function seedLineage(
  dir: string,
  contentID: string,
  records: Array<Record<string, unknown>>,
): void {
  writeFileSync(join(dir, contentID, "document.json"), JSON.stringify(records))
}

export function seedArtifactStore(dir: string): void {
  seedArtifact(dir, {
    id: E2E_ARTIFACT_ID,
    title: E2E_ARTIFACT_TITLE,
    createdAt: E2E_ARTIFACT_CREATED_AT,
    file: "index.html",
    bytes: E2E_ARTIFACT_HTML,
  })
  seedArtifact(dir, {
    id: E2E_VANILLA_ID,
    title: E2E_VANILLA_TITLE,
    createdAt: "2026-11-18T12:00:30.000Z",
    file: "index.html",
    bytes: E2E_VANILLA_HTML,
  })
  // One image and one PDF, seeded the same way: id-named directory, exact
  // bytes and a sidecar carrying the sniffed MIME.
  for (const media of [
    {
      id: E2E_IMAGE_ID,
      bytes: E2E_IMAGE_PNG,
      title: E2E_IMAGE_TITLE,
      mime: "image/png",
      createdAt: E2E_IMAGE_CREATED_AT,
    },
    {
      id: E2E_PDF_ID,
      bytes: E2E_PDF,
      title: E2E_PDF_TITLE,
      mime: "application/pdf",
      createdAt: E2E_PDF_CREATED_AT,
    },
  ]) {
    seedArtifact(dir, { ...media, file: "artifact.bin" })
  }

  // Read-only html-email fixture (#96 slice 2): the fake chat carries the
  // part and this lineage record makes it durable across a page reload.
  seedArtifact(dir, {
    id: FAKE_DOCUMENT_ARTIFACT_ID,
    title: FAKE_DOCUMENT_TITLE,
    createdAt: "2026-12-17T12:00:00.000Z",
    file: "index.html",
    bytes: FAKE_DOCUMENT_HTML,
    mime: "text/html; charset=utf-8",
  })
  seedLineage(dir, FAKE_DOCUMENT_ARTIFACT_ID, [
    {
      versionID: FAKE_DOCUMENT_VERSION_ID,
      documentID: FAKE_DOCUMENT_ID,
      contentID: FAKE_DOCUMENT_ARTIFACT_ID,
      version: 1,
      kind: "html-email",
      sessionID: FAKE_DOCUMENT_SESSION_ID,
      messageID: FAKE_DOCUMENT_MESSAGE_ID,
      createdAt: "2026-12-17T12:00:00.000Z",
    },
  ])

  // One editable markdown fixture (#96 slice 3) in its own chat: source bytes
  // in `artifact.bin`, one lineage record. The side panel reads and saves
  // against this store, so the editor E2E needs no second stack.
  seedArtifact(dir, {
    id: FAKE_EDITOR_ARTIFACT_ID,
    title: FAKE_EDITOR_TITLE,
    createdAt: "2026-12-17T12:01:00.000Z",
    file: "artifact.bin",
    bytes: FAKE_EDITOR_MARKDOWN,
    mime: "text/markdown; charset=utf-8",
  })
  seedLineage(dir, FAKE_EDITOR_ARTIFACT_ID, [
    {
      versionID: FAKE_EDITOR_VERSION_ID,
      documentID: FAKE_EDITOR_DOCUMENT_ID,
      contentID: FAKE_EDITOR_ARTIFACT_ID,
      version: 1,
      kind: "markdown",
      sessionID: FAKE_EDITOR_SESSION_ID,
      messageID: FAKE_EDITOR_MESSAGE_ID,
      createdAt: "2026-12-17T12:01:00.000Z",
    },
  ])

  // The slice-4 revision loop gets its own lineage: the editor spec mutates
  // its head serially, and the revision spec must start from a known version.
  seedArtifact(dir, {
    id: FAKE_REVISION_ARTIFACT_ID,
    title: FAKE_REVISION_TITLE,
    createdAt: "2026-12-17T12:02:00.000Z",
    file: "artifact.bin",
    bytes: FAKE_REVISION_MARKDOWN,
    mime: "text/markdown; charset=utf-8",
  })
  seedLineage(dir, FAKE_REVISION_ARTIFACT_ID, [
    {
      versionID: FAKE_REVISION_VERSION_ID,
      documentID: FAKE_REVISION_DOCUMENT_ID,
      contentID: FAKE_REVISION_ARTIFACT_ID,
      version: 1,
      kind: "markdown",
      sessionID: FAKE_REVISION_SESSION_ID,
      messageID: FAKE_REVISION_MESSAGE_ID,
      createdAt: "2026-12-17T12:02:00.000Z",
    },
  ])

  // The slice-5 email host card gets its own html-email lineage: the email
  // spec edits and saves its head, so it must never share bytes with the
  // inline slice-2 part chat or the markdown edits.
  seedArtifact(dir, {
    id: FAKE_EMAIL_ARTIFACT_ID,
    title: FAKE_EMAIL_TITLE,
    createdAt: "2026-12-17T12:03:00.000Z",
    file: "index.html",
    bytes: FAKE_EMAIL_HTML,
    mime: "text/html; charset=utf-8",
  })
  seedLineage(dir, FAKE_EMAIL_ARTIFACT_ID, [
    {
      versionID: FAKE_EMAIL_VERSION_ID,
      documentID: FAKE_EMAIL_DOCUMENT_ID,
      contentID: FAKE_EMAIL_ARTIFACT_ID,
      version: 1,
      kind: "html-email",
      sessionID: FAKE_EMAIL_SESSION_ID,
      messageID: FAKE_EMAIL_MESSAGE_ID,
      createdAt: "2026-12-17T12:03:00.000Z",
    },
  ])
}
