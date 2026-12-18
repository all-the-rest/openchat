# 58 — Document artifacts: read-only parts end to end (slice 2 of #96)

**Status:** 2026-12-17. Builds on the immutable document model and lineage from
[`57-document-artifacts.md`](57-document-artifacts.md). This slice adds the
agent authoring tool, live and durable transcript production, and read-only
inline/viewer rendering. It ships no editor, save-back, side panel, conflict
UI or chat revision loop. Owner and orchestrator decisions are recorded in
issue #96 and are not re-litigated here.

## What ships

| Piece | Where | What it does |
| --- | --- | --- |
| Part contract | `packages/contracts/src/transcript.ts` | `artifact` variant in `partSchema`; additive `ArtifactPart.document?: ArtifactDocumentSummary`. |
| Event contract | `packages/contracts/src/events.ts` | `EVENT.artifact = "session.artifact"`, `ArtifactEventData`; extracted from the package root so `index.ts` stays under 400 lines. |
| Receipt contract | `packages/contracts/src/artifacts/index.ts` | `ArtifactDocumentWriteReceipt`: lineage summary, no signed URL, no bytes. |
| Agent write route | `apps/server/src/artifacts-documents-internal.ts` | `POST /internal/artifacts/documents`, bearer token, separate throttle, one live event on success. |
| Durable reload | `apps/server/src/artifacts-documents.ts` | `GET /api/artifacts/documents?sessionID=...` filters the authoritative version list; each response now carries the blob's `mime`. |
| Event publication | `apps/server/src/principal-events.ts` | `emitForSession()` resolves the session owner and publishes BFF-authored events on that principal's browser stream without involving the fallback engine. |
| Web state | `apps/web/src/state/parts.ts`, `fold.ts`, `documentParts.ts` | Shared payload readers, the artifact fold case and a pure merge of durable versions into messages. |
| Web reads | `apps/web/src/api/documents.ts` | Typed session-scoped version read; `api/client.ts` is untouched. |
| Inline renderer | `apps/web/src/artifacts/DocumentPart.tsx` | Read-only framed html-email or escaped markdown/text source with a version/kind line. |
| Viewer | `apps/web/src/artifacts/ArtifactViewer.tsx`, `document.ts` | Version/kind in the chrome; the additive `document` summary marks static html-email bridge-free, skipping the grace and the recovery re-mint. |
| MCP tool | `packages/artifact-tool` | `openchat_document_write` reuses `validateDocumentContent`, posts to the internal route and returns a URL-free receipt. |
| Fake backend | `packages/opencode` | `PartWriter.addArtifact`, a seeded fixture chat and one narrow control route for the live event seam. |
| Docs/i18n | `docs/implementation/58-*`, `i18n/messages/artifacts.ts`, both locales | Every new user-visible string is extracted and translated. |

## Live and durable paths

The two producers converge on one part shape. `id` is `artifact-<versionID>`,
so a live receipt, a replayed event and the same version from a reload are one
card, not three:

1. **Live.** The tool posts a new version to `POST /internal/artifacts/documents`
   with `ARTIFACT_INTERNAL_TOKEN`, `sessionID` and `messageID`. After a
   successful store write the route emits one `session.artifact` envelope with
   the content id, title, MIME and the additive document summary. The browser
   fold appends the part to that message; an event that arrives before its
   message creates the message shell.
2. **Durable.** Reloading a chat also reads
   `GET /api/artifacts/documents?sessionID=...`. `mergeDocumentParts` derives
   parts from the stored version records and adds only the ones the transcript
   does not already know. A failed reload read is ignored: the live transcript
   stays usable.

No event is emitted for a 400, 409, 429, 503, a rejected body or a write
without both provenance ids. The route never reuses `/internal/documents`
(#107 office conversion) and never mints a signed URL.

## Transport and errors

The internal route is outside `/api/*`: no cookie or CSRF guard, bearer token
only, compared with SHA-256 plus `timingSafeEqual`. Its throttle is separate
from the browser document route and from the legacy artifact write route;
authentication runs before the budget and only an accepted write consumes a
slot. Fixed codes are `401 unauthorized`, `415 unsupported_media_type`,
`413 payload_too_large`, `400 artifacts_invalid`, `409 artifact_conflict`,
`429 too_many_requests` and `503 artifacts_unavailable`. A 409 carries the
same `DocumentConflictResponse` as the browser route: both lineage sides and
the submitted parent id, never document source, title or token. The tool maps
statuses to fixed phrases, adding only the opaque current version id so the
agent can retry, and refuses redirects.

## Rendering rules

- html-email is a full validated static document. The inline renderer frames
  the signed URL from the BFF through `ArtifactFrame` with the existing origin
  pin and `sandbox="allow-scripts"`; an unverifiable link is never mounted.
- The viewer reads the additive `document` summary on `ArtifactMeta`. An
  `html-email` version has no bridge shim, so `useArtifactDocument` accepts a
  loaded frame at once: no handshake grace, no one-shot recovery re-mint and no
  false "stale" panel. `bridge.ts` and the artifact host are unchanged.
- markdown and text render as React text inside a `pre` with a capped,
  scrollable region. There is no preview compilation in this slice; hostile
  source stays literal and creates no element.
- Loading, missing, untrusted-link and failed-source states are localised in
  both catalogues. No UI text is hard-coded.

## Fake path

A fake backend cannot run an out-of-process MCP tool. `PartWriter.addArtifact`
emits the same envelope from a narrow, session-guarded
`POST /api/__fake/artifact-part` control, so E2E can drive the live seam
without pretending a tool ran. The seeded fixture chat carries one
content-addressed HTML version in its transcript; only the Playwright stack sets
`FAKE_SEED_DOCUMENT_PARTS=on` and seeds the matching bytes and `document.json`
before the BFF and host start. A plain dev or screenshot fake server leaves the
chat out, so no part points at bytes that were never stored. The browser then
renders the seeded part on a cold load and after a full reload without
contacting any external host.

## Deliberately not in this slice

Editor and save-back, side-panel editor, version list/restore UI, conflict UI,
chat revision loop, email host-card form, markdown preview compilation, any
bridge or artifact-host change, and per-user ownership (#94).

## Test inventory

| File | Declared tests | Covers |
| --- | --- | --- |
| `packages/contracts/test/transcript-artifact-part.test.ts` | 6 | Part schema with and without a document summary, malformed summary, message parse, event name, root re-exports. |
| `apps/server/test/artifacts-documents-internal.test.ts` | 10 | Bearer table, unconfigured surface, content type/envelope, URL-free receipt, one event, silent write, no echo, conflict and retry, separate budget, no cookie auth. |
| `apps/server/test/artifacts-documents.test.ts` | +1 | Session-scoped durable list with the full list unchanged. |
| `apps/web/test/api-documents.test.ts` | 2 | Session-scoped read, refused/malformed/failed best-effort fallback. |
| `apps/web/test/fold-artifact.test.ts` | 5 | Append, message creation, replay dedupe, nested payload and malformed summary, snapshot merge. |
| `apps/web/test/document-parts.test.ts` | 6 | Derivation, merge without mutation, live/durable dedupe, lineage order, session/message keys, no-op. |
| `apps/web/test/document-part.test.tsx` | 8 | Version/kind line, escaped markdown/text, capped source, pinned frame, untrusted link, loading/missing/failed states, transcript branch. |
| `apps/web/test/artifact-static-document.test.tsx` | 2 | Viewer chrome metadata and a loaded static frame with no re-mint. |
| `packages/artifact-tool/test/document.test.ts` | 8 | URL-free receipt, local validation (per-label reasons, paired lineage ids), forwarded fields, silent write, fixed statuses, current head on conflict without content echo, redirects/malformed receipts, unreachable BFF. |
| `apps/server/test/env-seed-document-parts.test.ts` | 1 | The document-part chat is seeded only when the E2E flag is on. |
| `packages/artifact-tool/test/mcp.test.ts`, `test/http.test.ts` | +2 | Both tools listed and the dispatcher receives the tool name. |
| `packages/opencode/test/fake-document-part.test.ts` | 4 | Seeded chat, live event, refusal paths, opt-in seeding. |
| `apps/server/test/fake-artifact-part.test.ts` | 2 | Control guards and the live event through SSE. |
| `apps/web/e2e/document-parts.spec.ts` | 2 | Seeded part on reload, live version two through the internal route, no external requests. |

Counts are the tests added by this slice; the ratchet baseline is left for the
orchestrator to raise after review.
