# 59 — Document artifacts: editor, save-back, versions and conflicts (slice 3 of #96)

**Status:** 2026-12-18. Builds on the immutable lineage from
[`57-document-artifacts.md`](57-document-artifacts.md) and the read-only parts
from [`58-document-artifacts-parts.md`](58-document-artifacts-parts.md). This
slice adds the side-panel editor for `markdown`/`text`, save-back, the version
list with restore-as-new-version and the stale-save conflict UI. It ships no
chat revision loop, no email form, no WYSIWYG, no autosave and no version
deletion or diff. Owner and orchestrator decisions are recorded in issue #96
and are not re-litigated here.

## Scope and invariants

- **One seat, two views.** The shipped `SessionSidePanel` gains a
  `files | document` view: the same rail/sheet/full-screen seat, the same focus
  trap, no second panel. The toggle stays one control; a document target keeps
  it alive even when the chat has no files, and names the document.
- **Edits target the lineage head.** Opening an old part lists the lineage and
  edits `versions[0]`; the clicked version is only the read-only fallback
  source when the lineage read fails.
- **Saves are owner saves.** The body carries `sessionID` and never
  `messageID`, so `mergeDocumentParts` cannot fabricate an agent receipt in the
  transcript. The submitted kind and title are the head's.
- **No silent overwrite.** A stale parent is a `409` with both sides; the draft
  is kept until the user chooses "Load current version" or "Keep my text and
  save on top".
- **Restore writes forward.** Restoring an old version saves its content as a
  new version on the head; history is never rewritten.
- **html-email is refused *in this slice*.** The email host card is a later
  slice: this panel shows a read-only notice for it, never a textarea or a save
  button, and the part offers no Edit action for it. Slice 5 shipped the host
  card and the Edit action; see
  [`61-document-artifacts-email.md`](61-document-artifacts-email.md).

## What ships

| Piece | Where | What it does |
| --- | --- | --- |
| Endpoints | `apps/web/src/api/documents.ts` | Adds `listDocumentVersions(documentID)` and `saveVersion(draft)`; the 409 body is read locally so it is not lost. `api/client.ts` and the transport are untouched. |
| Context | `apps/web/src/artifacts/documentPanel.tsx` | `DocumentOpenTarget` and the transcript-to-panel seam; no provider means no Edit action. |
| Editor state | `apps/web/src/artifacts/useDocumentEditor.ts` | Head/source load, dirty tracking, save, conflict state, load-current, save-on-top, restore, discard. Owned by `useSessionSidePanel` so the draft outlives the panel view. |
| Panel body | `apps/web/src/artifacts/DocumentEditorPanel.tsx` | Labelled textarea, Source/Preview tab, UTF-8 byte counter, save/status toolbar. |
| Versions | `apps/web/src/artifacts/DocumentVersions.tsx` | Keyboard list, current badge, two-step restore confirmation. |
| Conflict | `apps/web/src/artifacts/DocumentConflict.tsx` | Local draft next to the current head, with the two explicit actions. |
| Part action | `apps/web/src/artifacts/DocumentPart.tsx` | Edit for markdown/text only; html-email stays read-only. |
| Panel shell | `apps/web/src/chat/useSessionSidePanel.ts`, `SessionSidePanel.tsx` | View state, open target and trigger, draft lifetime, dirty-close confirmation, focus restore. |
| Wiring | `apps/web/src/chat/Transcript.tsx`, `apps/web/src/pages/ChatPage.tsx` | The provider inside the transcript; one prop from the panel hook (ChatPage grows by one line). |
| Fake/E2E | `packages/opencode/src/fake-seed.ts`, `apps/web/playwright.config.ts`, `apps/web/e2e/document-editor.spec.ts` | A separate seeded markdown chat plus its stored bytes and lineage record; save, conflict, save-on-top and restore through the real BFF. |
| i18n | `apps/web/src/i18n/messages/artifacts.ts`, both locales | Every new string extracted and translated; the compiled catalogues are generated. |

## Read and save flow

1. **Open.** `DocumentPart` hands `{ documentID, versionID, contentID, kind,
   title }` to the panel. The panel records the trigger element, switches to
   the document view and focuses its heading like the files view.
2. **Load.** `GET /api/artifacts/documents/:documentID/versions` (newest
   first) picks the head, then the head source is read through the existing
   `GET /api/artifacts/:id/download`. An untouched draft follows the head; an
   edited one is never replaced by a reload.
3. **Fallback.** An empty/failed lineage read shows the clicked version's
   source read-only, with no save. An unreadable clicked source (and an
   unreadable head source in the editor) shows the fixed source-error copy
   with a retry, never an empty editor or an endless loading line.
4. **Save.** `POST /api/artifacts/documents` with the head's `title`/`kind`,
   the head as `parentVersionID` and the session id. `201` prepends the new
   version and makes it the head; the draft becomes the saved text.
5. **Conflict.** `409` keeps the draft and renders both sides: the local draft
   and the current head source (downloaded by its content id). "Load current
   version" re-reads the lineage and replaces the editor only after the click;
   "Keep my text and save on top" re-reads the head and retries the same text
   against it. A second conflict simply shows again.
6. **Restore.** The version list's restore is a save whose content is the old
   version's source and whose parent is the head; the two-step inline
   confirmation names the version. `400` shows one generic localized message,
   never a `DOCUMENT_REASONS` phrase as primary text.

## Editor surface

- The textarea is labelled and bounded by `aria-describedby` to the byte
  counter. The counter is UTF-8 bytes against the shared 1 MiB cap; an over-cap
  draft disables Save instead of waiting for the server's `400`.
- Source/Preview: markdown renders through the existing `Markdown` renderer
  (lazy-mounted, see below), text as a `<pre>`; no raw HTML path exists.
- The Save button is disabled while clean, while saving, over the cap, while
  the draft is empty or whitespace-only (with a hint), or while a conflict is
  unresolved. The polite status line reports saved version, unsaved changes or
  the generic failure.
- The preview renderer is a dynamic import: importing it statically from this
  lazy panel chunk reshaped the bundle graph until `ChatPage` stopped being a
  direct dynamic entry of the entry chunk. The preview only mounts on its tab,
  so the split costs nothing.

## Draft lifetime and closing

The editor state lives in `useSessionSidePanel`, above the panel body, so the
files view or a folded panel does not lose the text. The toggle folds the panel
away without asking; Escape, the close button, the backdrop and the
full-screen back ask first when the draft is dirty: an inline
Discard/Keep-editing strip (spec 14 P-06, "Escape does not discard silently").
"Keep editing" returns focus to the source field, "Discard" drops the draft back
to the head source and closes. Opening another document's lineage with a dirty
draft asks the same question first; only "Discard" opens it. Switching chats drops the document view with the
session.

## Focus and seats

The trigger that opened the editor is the return target on close (the Edit
action in the transcript), then the toggle, then the chat heading. The three
seats keep the documented behaviour: the rail is non-modal, the sheet and
full-screen seats are modal dialogs with the existing Tab trap and heading
focus. At 390 px the panel is the full-screen seat and closing returns focus to
the Edit action (E2E-pinned).

## Test inventory

| File | Declared tests | Covers |
| --- | --- | --- |
| `apps/web/test/api-documents.test.ts` | +4 | Save request shape, 201 parse, structured 409 kept, 400/503/500/unknown-409 mapping, lineage read path and best-effort fallback. |
| `apps/web/test/document-editor.test.tsx` | 13 | Head over clicked version, draft survival on reopen, save fields (no message), stale save keeps the draft and both sides, load-current after click, save-on-top on the fresh head, restore confirmation, UTF-8 counter, markdown and text previews, html-email refusal, read-only fallback, rejected save. |
| `apps/web/test/document-editor-errors.test.tsx` | 6 | Unreadable head source is a fixed error with retry, read-only fallback shows it and retries, an empty draft disables save with a hint, a failed load-current keeps the conflict, an unreadable conflict head is not endless loading, tabs connect to their panels and move with arrow keys. |
| `apps/web/test/document-panel.test.tsx` | 4 | Target fields from a markdown part, Edit for text, no Edit for html-email, no Edit without a provider. |
| `apps/web/test/document-versions.test.tsx` | 5 | Newest-first list, current badge, restore only after confirmation, cancel, disabled while restoring, empty lineage. |
| `apps/web/test/document-part.test.tsx` | +1 | Edit inside the panel does not re-read the metadata. |
| `apps/web/test/session-side-panel-document.test.tsx` | 5 | Open from the part action and focus return, toggle alive without files and draft kept across folding, dirty Escape prompt with keep-editing, dirty draft prompt before another document opens, session switch drops the view. |
| `packages/opencode/test/fake-document-part.test.ts` | +1 | The editable markdown chat is seeded separately; the slice-2 chat keeps one part. |
| `apps/web/e2e/document-editor.spec.ts` | 2 | Stale save conflict, save-on-top, restore-as-new-version; html-email without Edit and full-screen focus return at 390 px. |

The ratchet test-count baseline is raised to 3473 (39 unit tests and 2
Playwright specs here), with the reason recorded in `ratchet.baseline.json`.

## Deliberately not in this slice

- The chat revision loop (quote/reference into the composer, agent reads the
  edited version) and inline receipts for owner saves: slice 4.
- The email host-card form, present/export polish: slice 5, shipped in
  [`61-document-artifacts-email.md`](61-document-artifacts-email.md).
- html-email editing, WYSIWYG, autosave, collaborative editing, version
  deletion and version diff.
- Bridge or artifact-host changes; the host stays read-only.
- Per-user ownership (#94) and the store's one-kind-per-lineage check (a
  follow-up).
