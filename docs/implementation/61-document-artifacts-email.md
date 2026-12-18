# 61 — Document artifacts: the email host card (slice 5 of #96)

**Status:** 2026-12-18. Builds on the immutable lineage from
[`57-document-artifacts.md`](57-document-artifacts.md), the read-only parts
from [`58-document-artifacts-parts.md`](58-document-artifacts-parts.md), the
side-panel editor from [`59-document-artifacts-editor.md`](59-document-artifacts-editor.md)
and the revision loop from [`60-document-artifacts-revision.md`](60-document-artifacts-revision.md).
This slice adds the `html-email` host-card form over a sandboxed preview and the
a11y/mobile polish pass. It ships no WYSIWYG, no recipient persistence and no
bridge or artifact-host change. Owner and orchestrator decisions are recorded
in issue #96 and are not re-litigated here.

## Scope and invariants

- **The document stays the mail.** An `html-email` version is one complete
  static HTML document. The form edits two regions of it and nothing else:
  the `<title>` text (the subject) and the `<body>` inner HTML. The head/style
  shell, the doctype and everything after `</body>` are kept byte for byte.
- **Recipients are panel state.** To/Cc/Bcc exist only for the Copy and
  Open-in-mail-app actions. They never enter the draft, so they can never reach
  a stored version; the save body carries the document only.
- **One save path.** The host card calls `editor.setDraft` with the rebuilt
  document, so the slice-3 save (`parentVersionID = head`, `sessionID`, never a
  `messageID`), the 409 conflict card, "load current", "save on top" and the
  version list are reused unchanged.
- **Server validation stays authoritative.** The card does not validate; a
  rejected save is the existing generic localized message. The panel's byte
  counter and the save disable rules are hints, not trust.
- **The preview is bridge-free.** Draft markup is rendered in an `iframe`
  with an empty `sandbox` attribute and `srcdoc`, never on the artifact host,
  never with `allow-scripts` or `allow-same-origin`, and never with the bridge
  shim. Stored documents keep their validated read-only path on the host.
- **Edit is offered for every document kind now.** The part action used to be
  markdown/text only; `html-email` opens the host card in the same panel seat.

## What ships

| Piece | Where | What it does |
| --- | --- | --- |
| Field model | `apps/web/src/artifacts/emailDocument.ts` | Parse subject/body, rebuild the document, header/copy/mailto strings and the plain-text body. Pure, no DOM. |
| Host card | `apps/web/src/artifacts/EmailDocumentFields.tsx` | To/Cc/Bcc, subject, body textarea, Copy and Open-in-mail-app actions, Preview (default) / Source tabs. |
| Panel | `apps/web/src/artifacts/DocumentEditorPanel.tsx` | Swaps the editing surface for `html-email`; the counter, save toolbar, conflict card and version list stay shared. |
| Part action | `apps/web/src/artifacts/DocumentPart.tsx` | Edit for `html-email` too; the target carries the clicked version and the panel opens the head. |
| Fake/E2E | `packages/opencode/src/fake-seed.ts`, `apps/web/e2e/artifact-store.ts`, `apps/web/e2e/document-email.spec.ts` | A fourth seeded document chat with a head/style email shell and its own lineage. |
| i18n | `apps/web/src/i18n/messages/artifacts.ts`, both locales | Field labels, action names and the fixed unreadable-source note. |

## Parsing and rebuilding

`parseEmailDocument(source)` finds the first `<body …>` and the last
`</body>`; the text between them is the body. A literal `</body>` inside the
body text therefore survives a round trip, because the rebuild re-inserts it
and the next parse takes the last close again. The subject is the first
`<title>` inner text, with the common named/numeric references decoded; a
document without a title parses an empty subject, and one without a body
returns `null` so the card never pretends to edit what it cannot rebuild.

`rebuildEmailDocument(source, fields)` adds `<!doctype html>` when the source
has none (a bare `<html>` document is accepted by the server), writes the
subject escaped into the existing title (or inserts a title into the head, or a
head before the body, when the shell has none), and replaces the body inner
HTML. The stored bytes stay one complete document the unchanged read-only host
can serve.

## Handover actions

- **Copy** writes the header lines the owner filled in (`To:`, `Cc:`, `Bcc:`,
  `Subject:`; empty fields are omitted) and then a blank line and the complete
  rebuilt document. Paste it into a mail client's source view or a file.
- **Open in mail app** is a `mailto:` link built from the same recipients,
  the subject and a plain-text rendering of the body (tags flattened,
  references decoded), because mail clients take text, not markup.
- The acknowledgement ("Copied" / "Copy failed") is a polite status line. The
  recipients never leave the browser.

## Preview and source

Preview is the default tab; the full source is the second tab and is never the
default. Preview renders the live draft in a sandboxed frame with an empty
`sandbox` attribute: no scripts, no forms, no same-origin access, no bridge.
The source tab is a read-only `<pre>` of the same draft. An unreadable document
shows the fixed note plus its source instead of the form.

## A11y and mobile pass

- Every field is a `<label>`-bound control; the body textarea is described by
  the shared byte counter (`aria-describedby`).
- The tab pair follows the WAI-ARIA tabs pattern (roving tabindex, arrow
  keys), and the preview frame has a localized title.
- Save/status and copy acknowledgements are `role="status"` with
  `aria-live="polite"`; the conflict card stays `role="alert"`.
- The panel keeps its documented focus behaviour: heading focus on open, the
  Edit action as the return target on close, and the existing inline
  Discard/Keep-editing strip for a dirty draft (`document.keepEditing` returns
  focus to the first textarea, which is the body for email).
- At 390 px the panel is the full-screen seat; every recipient field is full
  width and the action row wraps.
- Present/export were checked: the viewer's existing Present and Download
  actions already cover stored email documents (bridge-free frame included),
  so this slice adds no second set to the editing panel.

## Test inventory

| File | Declared tests | Covers |
| --- | --- | --- |
| `apps/web/test/email-document.test.ts` | 16 | Subject/body parse, missing title, missing body, literal closing tag, shell-preserving rebuild, round trip, escaped subject, doctype and title insertion, reference symmetry, recipient split, header lines, copy text, mailto encoding, plain-text body. |
| `apps/web/test/email-editor.test.tsx` | 11 | Form instead of the refusal, bridge-free preview default with the source behind a tab, subject/body round trip into the draft, save with parent=head, recipients absent from the stored bytes, shared conflict UI, Copy acknowledgement, live mailto target, unreadable body, read-only lineage fallback, no revision action. |
| `apps/web/test/document-editor.test.tsx` | -1 | The old html-email refusal test is gone; the host card owns that surface. |
| `apps/web/test/document-panel.test.tsx` | 0 | The html-email part now opens the panel (same test count, new assertion). |
| `packages/opencode/test/fake-document-part.test.ts` | +1 | The email chat is seeded with its own html-email lineage. |
| `apps/web/e2e/document-email.spec.ts` | 2 | Inline part opens the host card on the preview; a save stores a new version containing the rebuilt shell and no recipient. |

The ratchet test-count bump is owned by the orchestrator.

## Deliberately not in this slice

- WYSIWYG or a rich-text body editor; the body stays an HTML textarea over a
  sandboxed preview.
- Recipient persistence (needs a contract field and a #94 ownership story).
- A bridge or artifact-host change; the read-only host keeps its CSP and
  sandbox.
- Revision references for email documents (the slice-4 action stays on
  markdown/text).
- Per-user ownership (#94).
