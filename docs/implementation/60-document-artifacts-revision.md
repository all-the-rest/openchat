# 60 — Document artifacts: the chat revision loop (slice 4 of #96)

**Status:** 2026-12-18. Builds on the immutable lineage from
[`57-document-artifacts.md`](57-document-artifacts.md), the read-only parts
from [`58-document-artifacts-parts.md`](58-document-artifacts-parts.md) and
the side-panel editor from
[`59-document-artifacts-editor.md`](59-document-artifacts-editor.md). This
slice adds the explicit revision loop between the panel and the composer and
the agent's read-back tool. It ships no email form, no present/export polish
and no automatic sync. Owner and orchestrator decisions are recorded in issue
#96 and are not re-litigated here.

## Scope and invariants

- **The reference is the message.** One visible token,
  `@doc:<documentID>@v<version>`, carries the whole request; the agent parses
  it from the same text the owner sees. There is no hidden payload, no
  automatic send and no artifact-result bridge involved.
- **A reference creates no version.** Asking for a revision only drafts the
  composer. The next version exists when the agent writes it.
- **Writes target the head.** The agent reads the referenced document (or the
  head) and bases its write on `head.versionID`. If the owner edited the
  document in between, the write is the existing `409 artifact_conflict`,
  never a silent overwrite.
- **`onArtifactResult` stays as is.** Interactive-app bridge results keep
  their own path; the document loop does not invent a production caller for
  it.
- **The host stays read-only.** No bridge or `apps/artifact-host` change.

## What ships

| Piece | Where | What it does |
| --- | --- | --- |
| Reference format | `apps/web/src/chat/document-ref.ts` | Formats the token, parses distinct references in reading order, and appends one revision block idempotently (an existing token is never duplicated; a custom block without the token gets it appended). |
| Composer fill | `apps/web/src/chat/composerFill.ts` | Adds `requestComposerText` (replace with already-merged text); `requestComposerFill` keeps its append semantics on top of it. |
| Panel action | `apps/web/src/artifacts/DocumentEditorPanel.tsx` | "Ask for a revision" plus an optional instruction field. The block names the title and the head version, is inserted into the session draft, is never sent, and is only shown for an editable `markdown`/`text` head. |
| Read contract | `packages/contracts/src/artifacts/document.ts` | `ArtifactDocumentSourceResponse`: the version record plus title, bytes, MIME, source and the head pointer. |
| Agent read route | `apps/server/src/artifacts-documents-internal.ts` | `GET /internal/artifacts/documents/:documentID[?version=N]`, bearer-only, no throttle (reads do not consume the write budget), fixed 404s. |
| Read tool | `packages/artifact-tool` | `openchat_document_read` next to `openchat_document_write`: input validation, redirect refusal, fixed error mapping and the shared 1 MiB cap. |
| Fake/E2E | `packages/opencode/src/fake-seed.ts`, `apps/web/e2e/artifact-store.ts`, `apps/web/e2e/document-revision.spec.ts` | A third seeded document chat with its own lineage, and the revision loop spec. |
| i18n | `apps/web/src/i18n/messages/artifacts.ts`, both locales | Action, instruction label and the request wrapper; the token itself is a protocol constant. |

## The reference

```
Revise "<title>" (@doc:<documentID>@v<version>).
<optional instruction>
```

The wrapper is localised; the token is not. `parseDocumentReferences` returns
each distinct `{ documentID, version }` once, in reading order, and ignores
malformed tokens (`@v0`, `@v1.5`, a non-UUID id). `insertDocumentReference`
appends the block below an existing draft with one blank line, returns the
text unchanged when the same document *and* version are already present, and
appends again after the head moved on. The panel reads the stored draft,
merges, and publishes the exact result through `requestComposerText`; the
composer focuses the field and shows it, so a gated or unmounted composer
still finds the text on open.

## The read tool

`openchat_document_read` takes `documentID` (required) and `version`
(optional, 1-based). Without a version it reads the head. The answer is the
source plus the lineage position, including the current head:

- fixed input errors: `documentID must be a valid id`,
  `version must be a positive integer`;
- fixed BFF errors: `not_found: the document does not exist`,
  `not_found: the version does not exist`, the shared token/busy/unavailable
  phrases, a redirect refusal and an unexpected-body phrase;
- no BFF phrase, title, token or source fragment is ever echoed through an
  error, and a source above `ARTIFACT_MAX_BYTES` is refused rather than
  returned.

The route answers `document_unknown`/`version_unknown` (404), `artifacts_invalid`
(400 for a malformed `version`), `unauthorized` (401), `artifacts_unavailable`
(503) and `payload_too_large` (413) for a stored blob above the cap. It returns
no signed URL: the source is the payload.

## Fake path and E2E

The fake stack runs no agent process, so the revision spec plays the agent's
two calls against the real internal routes: it inserts the reference through
the panel, sends it, reads the referenced lineage, writes the next version
with the head named by that read, reloads and asserts both versions in the
panel. The seeded chat and lineage (`FAKE_REVISION_*`) are separate from the
slice-2 html-email and slice-3 editor fixtures, whose specs mutate their heads
serially.

## Test inventory

| File | Declared tests | Covers |
| --- | --- | --- |
| `packages/artifact-tool/test/document-read.test.ts` | 8 | Head read with the bearer token, named version, input validation before network, fixed 404 phrases, status mapping without echo, redirect/malformed body, cap, unreachable BFF. |
| `packages/artifact-tool/test/mcp.test.ts`, `test/http.test.ts` | updated | Three tools listed; the dispatcher still receives the tool name. |
| `apps/server/test/artifacts-documents-internal.test.ts` | +4 | Head and named version with the head pointer, fixed 404s, bad version/token/unconfigured, stored blob above the cap. |
| `apps/web/test/document-ref.test.ts` | 10 | Token format, parse round trip, order and dedupe, malformed tokens, same-document check, append/empty, idempotence, a moved version. |
| `apps/web/test/document-revision.test.tsx` | 3 | Insert with instruction, existing prompt kept above, repeated click is a no-op. |
| `packages/opencode/test/fake-document-part.test.ts` | +1 | The revision chat is seeded with its own lineage. |
| `apps/web/e2e/document-revision.spec.ts` | 1 | Insert, send, agent read, next version, both versions listed, no external request. |

The ratchet baseline bump is owned by the orchestrator and is included in this commit.

## Deliberately not in this slice

- Email host-card form, present/export polish, a11y/mobile pass: slice 5.
- Inline receipts for owner saves; automatic revision or any auto-send.
- A bridge or artifact-host change; `onArtifactResult` keeps its current
  production path.
- Per-user ownership (#94).
