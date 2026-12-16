# 41 — Memory archive: provenance, supersession chain and agent notes

Status: wave F6 on issue #74 (Refs, not Closes — see Deferrals), plus the
follow-up #100 supersession reason and fact-level actor fields.
Spec: `06-agents-tasks.md` (Memory).
Contracts: `packages/contracts/src/memory.ts` (optional `actor`/`reason` on
facts and optional `reason` on updates, #100).

## Surface map (verified before building)

Memory is not part of the `packages/opencode` port at all: there is no memory
method on `ChatBackend` for any host. One BFF-owned file store
(`apps/server/src/memory-{model,store,files,route}.ts`) serves every host;
hosts differ only in index injection (below). The MCP thin client is
`packages/memory-tool/src/tool.ts`.

| Surface | Contract / port | BFF | MCP tool | Hosts (fake / live / Hans) |
| --- | --- | --- | --- | --- |
| Fact fields | `MemoryFact {id,kind,text,topic,tags,source{sessionID,messageID,at},trust,status,supersedes[],createdAt,lastConfirmedAt,expiresAt?,actor?,reason?,checksum}` (`memory.ts`) | same shape on disk (`facts.jsonl`, last row per id wins); legacy rows without `actor`/`reason` stay valid with their old digests, new rows include present fields in the checksum | forwards entries verbatim | host-independent |
| Actor | optional fact-level `actor` stamped from the mutating op (write/update); `MemoryAuditEntry.actor` remains a free string | fact actor on written/superseding (and confirm-only rewritten) records; retired rows keep their earlier actor | public routes stamp the signed-in user or `owner`, the store stamps `system` for corruption notices; client-supplied input `actor` is ignored/rejected | forces `actor:"agent"` on every mutating op, unstoppable by args (`tool.ts:40,63-71`) | no host emits actor; the internal route accepts any actor ≤120 chars from the token holder |
| Supersession | `supersedes[]` forward links only; optional bounded `reason` on the superseding fact; no `supersededBy` | an edit creates a new id and retires the old row as `superseded`; the new row's `supersedes` unions caller links, the old row's links and the old id; changed updates store a trimmed/sanitized reason (≤500 chars), confirm-only updates ignore `reason` and keep any old one; delete appends a `deleted` tombstone, reason only in audit | `mem_update` exposes optional `reason` (MCP schema maxLength 500) and `mem_delete` stays audit-reason only | host-independent |
| Expiry | `expiresAt?` optional ISO string | explicit trust never expires unless the caller supplied one; observed/inferred get +90 days, recomputed on every changed update; `expired` is **derived at read time**, never stored (`memory-model.ts:87-93`) | — | host-independent |
| Filters/search | internal `find` only (active rows, queries/tags/since/limit); no kind/trust/status/topic/actor filter anywhere | public `GET /api/memory` returned every current row unfiltered; reads capped at the newest 20,000 rows, audit at the newest 200 lines | `mem_find` is the active-only lexical search | host-independent |
| Prune | `prune {dryRun,maxAgeDays?,superseded?,maxBytes?,actor}` internal op; candidate reasons are computed strings (`expired`, `superseded`, `already deleted`, `aged`, `over-budget`) | dry-run returns ranked candidates and applies nothing; no public prune route existed; the spec's weekly reminder has no code anywhere | `mem_prune` forwards the op | host-independent |
| Export/audit | no export op; export is a public route only | `GET /api/memory/export` → `{facts,audit,index,exportedAt}`, attachment `openchat-memory.json`; facts were **all current rows unfiltered on read** — the secret-like filter ran only at write/update on topic+text and, since #100, `reason` (`memory-model.ts` `validateInput`/`prepareReason`) | — | host-independent |
| Shared externally | **no marker, no approval link field** | approvals are host permission requests (`/api/permissions`), never linked to facts | — | — |
| Settings toggle | none | no shared-memory setting exists; the settings personalization editor writes per-agent instructions and never touches the store | — | — |
| Conversation context | `source` is caller-supplied only (the BFF and the tool never stamp it; usually `{}`) | `/search` (chats/workspace/web/apps) is a different surface; memory is not a search source | — | — |
| Index injection | `putInstruction(sessionID,"memory.index",…)` is the only memory-adjacent port method | planted on session create/discovery, re-put on mutation | seeding registers the memory MCP server for Hans profiles | fake stores and probes it; live forwards it; **Hans always throws `unsupported` (hans#64, pre-existing)**, so Hans sessions never receive the index — the BFF marks them terminally injected and sessions still work |

## Seats

- **Three labelled cards, one fact list.** The issue asks for *Shared memory*,
  *Agent's own notes* and a *Conversation context* explainer. Only the first
  and third can be rendered truthfully today: the shared store is this list,
  and past chats are searchable context (linked to `/search?scope=all`). The
  backend marks no fact as the always-on agent's own note — the always-on
  agent does not exist yet (#69) and the chat agent's `mem_*` writes are
  shared, injected facts, not private notes. So the own-notes card says
  exactly that, the facts stay one archive list with per-row actors, and
  nothing is classified by kind or by guessing an actor. The card also states
  the honest removal path: deleting a fact here removes it from shared
  memory; the agent's own notes are fully removed only by deleting the agent,
  and that path is not available yet.
- **Archive filters are client-side** over the `GET /api/memory` rows (all
  statuses already come back together): kind, trust, effective status
  (time-expired actives count as `expired`, the store's own read-time rule),
  a topic-or-tag substring box, and a search box over id/kind/topic/tags/
  text/source. The bounds ride along honestly: the loaded window is the
  newest 20,000 fact rows, and the page says so — the count line reads
  "Showing {shown} of {total} loaded facts. Only the newest facts are
  loaded; older ones may not appear." (settled-guarded, in an always-mounted
  `role=status` region), the shared-memory card repeats the window line, and
  the no-matches state says "No loaded facts match these filters."
- **Provenance per row (#100).** Source session ids link to the existing
  `/c/:sessionId` chat route (a blank source reads `Not recorded`). Actor
  prefers the fact-level `actor` (stamped at write/update from the op actor),
  so provenance survives audit-tail rotation. Legacy rows without `actor`
  fall back to the exact-pair audit-tail rule (fix round): a `write` entry
  attributes its ids; an `update` entry attributes only the new id of a
  changed update when the reason gate (`applied 1 update(s)`), the exact
  `[oldId, newId]` shape, and the new fact's `supersedes` naming the old id
  all hold — never the retired old id, never a confirm-only update, and
  never from a legacy aggregated entry (`applied N update(s)`, N>=2), in
  either id order. To make that shape exact, the store logs one audit
  entry per applied update (confirm → `[id]`, changed → `[oldId, newId]`)
  instead of one aggregated batch entry; the tradeoff is that a batch of
  N updates consumes N lines of the 200-line audit tail rather than one.
  Legacy aggregated batch entries under-attribute to `Not recorded` rather
  than risk crediting a confirmer. First authorship entry in the tail wins
  (audit arrives oldest-first), so a legacy fact whose creating entry rotated
  out reads `Not recorded` instead of borrowing a later editor's name. Only
  the vocabularies the backend actually emits get labels (`agent`, `owner`,
  `system`); every other recorded string — a user name today, a curator
  tomorrow — renders raw, bounded to 48 characters, and facts with no
  surviving fact/audit actor read `Not recorded`. Tags and expiry render per
  row (`Never` when no expiry is set).
- **Supersession chain both directions.** Forward links are the fact's own
  `supersedes[]`; reverse links are derived in the page (facts in the loaded
  set whose `supersedes` names this id). Chain ids are buttons that jump the
  archive filter to the linked fact. A superseding fact's optional stored
  `reason` renders in the chain area as plain text with localized label
  (`Reason`/`Grund`) and localized fallback (`Not recorded`/`Nicht erfasst`)
  when absent; legacy rows without a reason show the fallback rather than
  guessing from audit tail count strings. The owner edit form accepts an
  optional change reason (localized label/placeholder) sent as PATCH
  `reason`; legacy edit flow is unchanged when left empty.
- **Prune preview is a new public dry-run endpoint**
  (`POST /api/memory/prune-preview`, optional `{superseded, maxAgeDays}`,
  unknown fields rejected, `dryRun` fixed server-side). It returns the same
  ranked candidates with reasons the agent sees internally and applies
  nothing itself — no prune audit row, no invalidation (the shared store
  read may still log its pre-existing corrupt-line notice, exactly like
  every other read). Responses are capped at 200 candidates with additive
  `candidatesTotal`/`truncated` fields; the UI localizes the fixed reason
  vocabulary (`expired`, `superseded`, `already deleted`, `aged`,
  `over-budget`; a missing reason reads `Unknown`, other unknown reasons
  render raw and bounded) and announces the outcome in an always-mounted
  status region (the single live surface for a preview error). Applying a prune stays with
  the agent's internal `mem_prune` op; the page says so.
- **Export redaction, not exclusion.** The export is windowed like every
  other read: the loaded current rows (newest 20,000; superseded and deleted
  included) plus the 200-line audit tail and the index, pinned filename
  `openchat-memory.json`. Because the write-time filter ran only on
  topic+text (and never on tags, source, audit reasons or planted/legacy
  rows), export-time detection is deliberately broader (fix round; the
  write boundary is unchanged): loose keywords (`password`, `passphrase`,
  `api[_-]?key`, `access[_-]?token`, `client[_-]?secret`, `private[_-]?key`,
  `bearer`, `token`, `credential`, `secret`, with NO leading word boundary
  and optional trailing word chars — so underscore-joined env names match
  (`REFRESH_TOKEN=…`, `AWS_SECRET_ACCESS_KEY=…`, `my_api_key=…`,
  `db_password=…`, `_password=…`), as do `api_key=…`, `access_token=…` and
  `password123`) plus canonical shapes (`sk-…`, `ghp_/gho_/ghs_/
  github_pat_…`, `AKIA[0-9A-Z]{16}`, `xox[baprs]-…`, `AIza…{35}`, JWTs, PEM
  private-key headers in any case, including `PGP PRIVATE KEY BLOCK`).
  Detection is pattern-bound, with explicit residual limits: bare
  base64/high-entropy blobs indistinguishable from hashes or ids are not
  redacted; unicode homoglyph or zero-width insertions inside a keyword
  evade matching; canonical shapes below the minimum lengths (`sk-` < 8,
  `ghp_` < 20, `xox[baprs]-` < 10; an `AIza` key with fewer than 35 trailing
  chars is not matched, while longer suffixes still match — the first-35
  substring anchors and the whole field redacts, fail-safe). Detection
  walks each exported fact/audit object recursively —
  every string value and object key (text, topic, tags, source,
  supersedes, expiry, fact-level `actor`/`reason` (#100), ids and vocab
  fields included; `id`/`kind`/`status`/`trust`/timestamps are
  server-generated over the API and scanned anyway, so planted rows are
  covered), non-string elements coerced safely so a malformed row cannot
  500 the export. Old rows without `actor`/`reason` still export unchanged
  (no added keys, same checksum). Index lines are scanned per line,
  and a PEM block is redacted across its whole BEGIN..END span
  (case-insensitive, including `PGP … BLOCK` suffixes). A match
  becomes the fixed placeholder `[redacted]`; the row is kept. When any
  field of a fact was redacted the exported `checksum` is recomputed over
  the redacted row (always recomputed), so the original checksum cannot
  serve as an offline oracle for a guessed secret and the exported row
  verifies against its own text. Rows are never silently dropped — an
  owner exporting their own store sees the row shape and what was withheld.
  The authenticated browse view is unchanged (the write boundary normally
  keeps secret-like text out; a row planted directly in the file is already
  outside that boundary by construction).
- **Settings honesty without inventing a setting.** No shared-memory toggle
  exists in settings or the backend, so none was built. The shared-memory
  card carries the honesty sentence the issue requires — changing a setting
  does not rewrite facts already saved here.
- **Bundle:** `MemoryPage` joined `LAZY_ROUTES` in `scripts/check-bundle.ts`,
  pinning `/memory` as its own lazy chunk. The row and the pure view helpers
  were split into `pages/memory/` so no file crosses the 400-line ratchet.

## Verified semantics

- **Supersession (#100):** a changed update appends two lines — the old row
  retired as `superseded` and a new id whose `supersedes` is the deduped
  union of caller links, the old row's links and the old id; the retired row
  keeps its earlier actor, the new row carries the update actor and the
  optional trimmed/sanitized `reason` (≤500 chars, clean-room filtered,
  index delimiters stripped), and both carry recomputed checksums. Confirm-only updates keep the id, renew
  `lastConfirmedAt`/`expiresAt`, preserve any existing `reason`, ignore a
  supplied reason, and stamp the confirming actor. Retrieval (`find`/`get`)
  never renews anything. Legacy rows without `actor`/`reason` stay readable
  and digest-compatible; new rows include present fields in the digest.
  Owner edits go through the same store path with the signed-in user as
  actor (unknown fields such as `actor` rejected), so the UI cannot silently
  rewrite history.
- **Actor vocabulary per host: none.** The host never emits an actor. The
  MCP tool stamps `agent` for every host; the public routes stamp the
  signed-in user (fallback `owner`); the store stamps `system` only for
  corruption/read-cap notices; tests additionally use `test`/`curator` as
  arbitrary internal-route actors. Fact-level `actor` is stamped from the op
  actor at write/update (entry/update `actor` fields are ignored/rejected);
  the UI prefers it over audit attribution, labels exactly `agent`, `owner`,
  `system`, and passes everything else through raw bounded. Legacy rows
  without fact-level `actor` still use the exact-pair audit fallback.
- **Export filter coverage:** write/update reject secret-like (and brand,
  reference-path, instruction-like) topic+text before anything is stored;
  update `reason` is trimmed, bounded to 500 chars and filtered with the same
  patterns. The export additionally redacts secret-like text on **all**
  stored rows regardless of status, on tags/source/supersedes/expiry and
  fact-level actor/reason values (#100), on audit actor/reason/ids (delete
  reasons were stored verbatim), and on rendered index lines. Pinned by
  tests with planted secret rows in active, superseded and deleted positions
  and secret-shaped values in tags, source, expiry, supersedes, fact
  actor/reason, audit actor and reason: the seeded strings matching the
  export patterns (including underscore-joined env names, an `AIza…` key,
  and lowercase/PGP PEM blocks in fact text and spans in the stored index)
  appear nowhere in the export body, redacted rows are still present, and
  exported checksums verify over the redacted row. Strings outside the
  patterns — bare high-entropy blobs, homoglyph/zero-width keyword evasions,
  sub-threshold token lengths — are a documented residual limit, not a
  guarantee.
- **Expiry:** explicit trust → no `expiresAt` (renders `Never`) unless the
  writer supplied one; observed/inferred → +90 days at write, recomputed on
  changed updates. `expired` rows keep stored status `active`; the archive
  filter and status cell apply the same time rule the store uses for
  `find`/`stats`.

## Deferrals (issue #74 stays open for these)

- **Own-notes listing:** needs a backend marking that distinguishes the
  always-on agent's private notes (a dedicated own-notes marker/source, or a
  separate store) plus the #69 agent profile/delete-agent path. The
  fact-level `actor` now survives audit rotation, but it does not classify a
  fact as the agent's own note; until then the honest card + single list is
  the shipped shape.
- **Shared-externally marker:** nothing records an approved external use of
  a fact, and the approvals queue holds host permission requests, not per-fact
  uses. No marker was inferred from queue heuristics; this needs a backend
  record linking fact → approval before the UI can show one.
- **Prune application and the weekly reminder:** the owner surface is
  preview-only. Applying a prune remains the agent's internal op, and the
  weekly dry-run reminder from spec 06 / ADR-0008 has no implementation.
- **Server-side archive search:** the page filter is substring matching over
  the loaded window (newest 20,000 rows; audit newest 200 lines). A
  status-spanning server search (the `mem_find` semantics over the whole
  archive) is not exposed; L3 stage 1 territory (FTS5 over a redacted
  export, docs/architecture/08-memory.md §6.5).
- **Settings shared-memory toggle:** does not exist; when a backend setting
  lands, its copy must state it does not rewrite already-saved notes (the
  sentence now lives on the shared-memory card).
- **Curator (option D):** when the curator lands it needs no UI change — its
  fact-level/audit actor renders raw-bounded (or labelled once the backend
  emits a known vocabulary). The #100 fact-level `actor` already makes its
  provenance survive audit-tail rotation because the internal op actor is
  stamped onto written/updated facts.
- **Hans index injection:** pre-existing hans#64 — Hans sessions never
  receive the `memory.index` entry. Memory ops themselves are BFF-side and
  work on Hans via the seeded `openchat-memory` MCP server; no new Hans
  issue is needed for #74.

## Security

- The export is a secret surface: it is the only download of the store, so
  export-time detection (broadened pattern set above) walks every exported
  fact/audit object recursively plus whole index lines and PEM spans
  (above). The placeholder is a server constant, never derived from stored
  text, and checksums are recomputed over redacted rows so the original
  digest cannot be used as a guessing oracle.
- The prune preview is dry-run by construction (`dryRun` is not accepted
  from the client), returns only what the authenticated owner already sees
  in the fact list (capped at 200 candidates plus the total), uses fixed
  error codes, and writes nothing itself — no prune audit row, no index
  invalidation.
- No fact text is logged: the memory modules contain no console logging, the
  preview and row errors are fixed i18n strings, and fact-level/audit actor
  strings plus chain reasons render as bounded plain text. Fact text and
  reasons stay plain React text everywhere (the markup pin in the web tests
  covers text, tags and the chain rendering).

## Files

- `apps/server/src/memory-model.ts` — export redaction helpers (`isSecretLike`, `redact*ForExport`), `prepareReason` validation/sanitize, checksum/digest, prune candidate reason (#100).
- `apps/server/src/memory-store.ts` — fact-level actor/reason stamping at write/update, legacy-row compatibility (#100).
- `apps/server/src/memory-route.ts` — redacted export; `POST /api/memory/prune-preview`; owner PATCH reason acceptance and 400 validation mapping (#100).
- `packages/contracts/src/memory.ts` — optional `actor`/`reason` fields, update `reason` schema, `MEMORY_REASON_MAX_CHARS` (#100).
- `packages/memory-tool/src/mcp.ts` — `mem_update` reason schema/description (#100).
- `apps/server/test/memory-route.test.ts` — pinned export filename (strengthened); `apps/server/test/memory-archive-route.test.ts` — superseded export, planted-secret redaction, prune preview (split out when the route test crossed 400 lines); `apps/server/test/memory-provenance.test.ts` — #100 store/route/export provenance pins.
- `apps/web/src/pages/MemoryPage.tsx` — cards, archive filters, prune preview panel.
- `apps/web/src/pages/memory/MemoryFactRow.tsx` — row: actor, tags, expiry, source link, chain links + reason, edit reason input.
- `apps/web/src/pages/memory/memory-view.ts` — effective status, fact-level actor precedence with audit fallback, reverse chain, filtering.
- `apps/web/src/i18n/messages/memory.ts`, `apps/web/src/locales/{en,de}/messages.po` (+ compiled) — 35 keys in the first wave, +28/−2 in the fix round, +4/#100 (chain reason/fallback + edit reason label/placeholder), en/de parity.
- `apps/web/test/memory-page.test.tsx` — the #49 pins; `apps/web/test/memory-archive-page.test.tsx` — cards honesty, actor rendering, filters, chain both ways, prune preview; `apps/web/test/memory-accessibility-page.test.tsx` — fix-round pins (actor rotation probe, jump focus/announcements, settled count, clear-filters, delete/save focus, prune focus/truncation); `apps/web/test/memory-provenance-page.test.tsx` — #100 chain reason/actor pins — all split for the 400-line ratchet.
- `apps/web/src/pages/memory/MemorySections.tsx`, `MemoryFilters.tsx` — cards/audit and filter controls split out of the page in the fix round.
- `apps/web/e2e/memory.spec.ts`, `apps/web/e2e/memory-fixture.ts`, `apps/web/playwright.config.ts` — fake-stack E2E with a fixed test token + throwaway memory dir.
- `scripts/check-bundle.ts` — `MemoryPage` joins `LAZY_ROUTES`.
- `docs/spec/06-agents-tasks.md` — Memory section updated to the shipped archive shape.

## Tests

Ratchet: the test-count floor rose 2594 → 2605 with the eleven new declared
tests below (ratchet's own baseline update, `ratchet.baseline.json`);
i18n-literals stays zero (all new copy through `t(...)`; gate output
`i18n: no literal UI strings`), and the file-length ceiling is untouched at
0 (both grown test files were split, not compressed — `count-long-files`
counts zero again).

- **Backend:** `memory-route.test.ts` + `memory-archive-route.test.ts` — 40 passed, including: export keeps
  superseded rows with the pinned `openchat-memory.json` filename and
  rejects anonymous readers; planted bare formats (`sk-`/`ghp_` shapes,
  `AKIA…`, `api_key=`/`access_token=`, `password123`, a JWT, a PEM block in
  a fact and in a stored multi-line index) across text/topic/tags/source/
  expiry/supersedes/audit actor+reason are wholly absent from the export
  body on active, superseded and deleted rows, non-string tags export
  without a 500, and the exported checksum verifies over the redacted row
  (not the planted one); prune preview returns the superseded candidate
  with reason `superseded`, leaves the store and audit unchanged, caps at
  200 with `candidatesTotal`/`truncated`, and rejects unknown fields
  (including a client-supplied `dryRun`) and anonymous callers.
- **Web unit:** `memory-page.test.tsx` + `memory-archive-page.test.tsx` +
  `memory-accessibility-page.test.tsx` — 23 passed, including the three
  cards (own-notes card holds no rows), recorded/raw-bounded/not-recorded
  actors, the rotated-tail attribution probe (update-only tail attributes
  neither the old id nor a confirm-only fact), status+kind filters with
  derived expiry, text/tag search with tags and expiry per row (markup
  stays text), chain links both directions with accessible names and jump
  navigation (focus lands on the target row, or on search with a
  not-loaded announcement), the settled loaded-count region, clear-filters
  focus, delete/save focus flow with fact-named actions, and the prune
  preview (localized reasons, focus restore, truncated announcement).
- **#100 provenance:** `memory-provenance.test.ts` (11 server tests) pins
  write/update actor stamping, reason trim/sanitize/bounds/rejection and
  confirm-only ignore, legacy-row checksums, internal/owner route reasons and
  actor rejection/ignore, and export redaction + checksum recomputation for
  secret-shaped actor/reason with legacy rows intact; `memory-tool` tests pin
  the `mem_update` reason schema and forwarding; `memory-provenance-page.test.tsx`
  (4 web tests) pins chain reason plain-text/fallback, fact-level actor
  precedence surviving audit rotation, legacy exact-pair fallback, raw-actor
  bounding, owner edit reason input and German labels. Ratchet baseline
  `test-count` rose 2949 → 2965 with these sixteen declared tests; i18n
  literals and long-file count remain 0.
- **E2E (fake):** `e2e/memory.spec.ts` — 2 passed: seeds via the internal
  route, then asserts the cards, the superseded archive filter, the chain
  jump to the superseding fact, and the prune preview candidate; plus a
  390px case asserting the labelled, focusable archive scroll region and
  no page-level horizontal overflow.
- **Gates:** `pnpm run gates:fast` green for wave F6; #100 ran targeted
  server/web/memory-tool tests, typechecks and i18n/catalog/ratchet checks
  (orchestrator runs the full gate).
