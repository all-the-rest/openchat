# 41 — Memory archive: provenance, supersession chain and agent notes

Status: wave F6 on issue #74 (Refs, not Closes — see Deferrals), plus the
follow-up #100 supersession reason and fact-level actor fields, the #102
full-store archive search, owner-confirmed prune apply and weekly reminder,
the #101 first-wave server-stamped memory scope (`shared`/`own`), and the
shared-memory master switch on `GET/PUT /api/memory/settings`.
Spec: `06-agents-tasks.md` (Memory).
Contracts: `packages/contracts/src/memory.ts` (optional `actor`/`reason`/`scope`
on facts, optional `reason` on updates, optional `scope` on archive queries;
`scope` is never a write/update input; `MemorySettings`/`memorySettingsUpdateSchema`
for the owner switch).

## Surface map (verified before building)

Memory is not part of the `packages/opencode` port at all: there is no memory
method on `ChatBackend` for any host. One BFF-owned file store
(`apps/server/src/memory-{model,store,files,route}.ts`) serves every host;
hosts differ only in index injection (below). The MCP thin client is
`packages/memory-tool/src/tool.ts`.

| Surface | Contract / port | BFF | MCP tool | Hosts (fake / live / Hans) |
| --- | --- | --- | --- | --- |
| Fact fields | `MemoryFact {id,kind,text,topic,tags,source{sessionID,messageID,at},trust,status,supersedes[],createdAt,lastConfirmedAt,expiresAt?,actor?,reason?,scope?,checksum}` (`memory.ts`) | same shape on disk (`facts.jsonl`, last row per id wins); legacy rows without `actor`/`reason`/`scope` stay valid with their old digests, new rows include present fields in the checksum | forwards entries verbatim | host-independent |
| Scope (#101) | `MemoryScope = "shared" \| "own"`, optional on facts and archive queries; absent from `MemoryWriteInput`/`MemoryUpdateInput` | stamped server-side from the trusted route: internal MCP write/update → `own`, owner PATCH → `shared`; request bodies and model arguments cannot set it; legacy rows stay unknown, never backfilled | no scope argument exposed; the internal route fixes `own` regardless of body | host-independent |
| Actor | optional fact-level `actor` stamped from the mutating op (write/update); `MemoryAuditEntry.actor` remains a free string | fact actor on written/superseding (and confirm-only rewritten) records; retired rows keep their earlier actor | public routes stamp the signed-in user or `owner`, the store stamps `system` for corruption notices; client-supplied input `actor` is ignored/rejected | forces `actor:"agent"` on every mutating op, unstoppable by args (`tool.ts:40,63-71`) | no host emits actor; the internal route accepts any actor ≤120 chars from the token holder |
| Supersession | `supersedes[]` forward links only; optional bounded `reason` on the superseding fact; no `supersededBy` | an edit creates a new id and retires the old row as `superseded`; the new row's `supersedes` unions caller links, the old row's links and the old id; changed updates store a trimmed/sanitized reason (≤500 chars), confirm-only updates ignore `reason` and keep any old one; delete appends a `deleted` tombstone, reason only in audit | `mem_update` exposes optional `reason` (MCP schema maxLength 500) and `mem_delete` stays audit-reason only | host-independent |
| Expiry | `expiresAt?` optional ISO string | explicit trust never expires unless the caller supplied one; observed/inferred get +90 days, recomputed on every changed update; `expired` is **derived at read time**, never stored (`memory-model.ts:87-93`) | — | host-independent |
| Filters/search | internal `find` only (active rows, queries/tags/since/limit); public archive search adds kind/trust/effective status/topic-or-tag/search/scope over every stored row | public `GET /api/memory` remains the loaded window (newest 20,000 rows, audit newest 200 lines), filters run client-side over it; explicit `GET /api/memory/search` scans the full `facts.jsonl` (bounded 16 MiB, reporting `scanTruncated` above it), last row per id wins, newest-first with bounded `limit` (default 100, max 200) / `offset` (max 100,000), returns `{facts,total,offset,limit,truncated,scanTruncated}`; existing `/api/memory` window is unchanged | `mem_find` stays active-only lexical search | host-independent |
| Prune | `prune {dryRun,maxAgeDays?,superseded?,maxBytes?,actor}` internal op; candidate reasons are computed strings (`expired`, `superseded`, `already deleted`, `aged`, `over-budget`) | dry-run preview `POST /api/memory/prune-preview` applies nothing; owner-confirmed `POST /api/memory/prune` requires literal `confirm: true`, rejects unknown fields including `dryRun`, fixes `dryRun:false`, accepts only `superseded`/`maxAgeDays`/`maxBytes`, runs the same store prune with the signed-in actor, invalidates the index and returns `{ok:true,removed}`; `/memory` shows a local weekly reminder until a preview runs | `mem_prune` forwards the op | host-independent |
| Export/audit | no export op; export is a public route only | `GET /api/memory/export` → `{facts,audit,index,exportedAt}`, attachment `openchat-memory.json`; facts were **all current rows unfiltered on read** — the secret-like filter ran only at write/update on topic+text and, since #100, `reason` (`memory-model.ts` `validateInput`/`prepareReason`); #101 `scope` is exported on facts (and redacted like any other string) but is **not duplicated into audit entries**, which keep only ids | — | host-independent |
| Shared externally | **no marker, no approval link field** | approvals are host permission requests (`/api/permissions`), never linked to facts | — | — |
| Settings toggle | `MemorySettings {sharedMemory}` on `GET/PUT /api/memory/settings` | per-owner `settings.json` beside the fact store; off empties the injected index and hides shared/unknown rows from the agent's `find`/`get` (own notes stay); the owner archive is never filtered | no setting argument; the tool sees the gated store | host-independent |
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
  the honest removal path: deleting a fact here removes that fact; the agent's
  own notes are removed by deleting the agent or all data (Settings → Data),
  and the delete-agent path is not available yet.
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
- **Full-archive search (#102).** `Search full archive` opts into the
  server-side `GET /api/memory/search` with the current filters encoded as
  query parameters; the existing loaded-window list stays intact until a
  result lands, and exiting returns to it. While active the count line says
  "Showing {shown} of {total} matching facts in the full archive", an empty
  result says "No facts in the full archive match these filters", `truncated`
  warns that more matches exist than are shown, and `scanTruncated` warns
  that the archive file exceeded the scan limit so only its newest rows were
  searched. Loading/failure announce in a polite status region; a failure
  keeps the loaded list and lets the same button retry. Filter changes while
  active re-query the server; stale responses are ignored; chain jumps wait
  for the full search before deciding that a fact is not found.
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
- **Prune preview is a public dry-run endpoint**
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
  status region (the single live surface for a preview error).
- **Owner-confirmed prune apply and weekly reminder (#102).** The preview
  section explains that preview never deletes and that applying cannot be
  undone here. When candidates exist, `Apply prune…` opens an inline warning
  plus `Confirm prune` / `Cancel`; confirming sends literal
  `{ confirm: true, superseded: true }` to `POST /api/memory/prune`,
  disables the controls while in flight, never fakes success, keeps the
  candidates and shows a retryable failure on error, and on success shows
  `Prune applied: N fact(s) removed.`, clears the candidate table, reloads
  facts/audit and refreshes an active full-archive search. The server rejects
  missing/false/non-boolean confirmation, unknown fields (including
  `dryRun`), and uses the signed-in actor for the audit row and index
  invalidation. The page keeps a browser-local `openchat.memory.prunePreviewAt`
  timestamp: until a preview runs, or once 7 days have passed since the last
  successful preview, it shows a weekly dry-run reminder line; a successful
  preview records the timestamp and hides it. No reminder state leaves the
  browser and no automatic prune runs.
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
- **Shared-memory master switch (#74).** The personalisation seat in
  Settings → Agents hosts a real switch backed by
  `GET/PUT /api/memory/settings` and a per-owner `settings.json` beside the
  fact store (the switch is not a fact: no fact or audit row is
  rewritten by a toggle; only the derived `INDEX.md` is re-rendered). `sharedMemory` defaults to on; a missing or
  malformed file reads as the default instead of failing the request. Turning
  it off empties the injected `memory.index` (a stale stored `INDEX.md` is
  masked by `readIndex`, never served) and hides shared **and unknown legacy**
  rows from the agent's `find`/`get`; own-scoped notes stay available, the
  owner archive/export keeps every row, and `mem_*` writes are unchanged. The
  PUT body is `.strict()` (`sharedMemory` boolean only, unknown fields are a
  400), and a successful change re-renders the index and invalidates the
  injected instructions. The UI states the honesty rule in both locales:
  toggling does not change or delete saved facts and does not touch the
  agent's own notes; deleting the agent or all data removes own notes. A
  server without the route shows the honest unsupported note, never a dead
  switch, and the archive link stays.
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
- **Full-store archive search (#102):** scans `facts.jsonl` through
  `readAllFacts()` (not the newest-20,000 window), last row per id wins,
  derived `expired` participates in the effective status filter, filters
  combine with AND, deterministic newest-first order (createdAt then id),
  and bounded limit/offset/total/truncated. A file above the 16 MiB scan
  ceiling scans only its newest bytes, drops a partial leading line and
  reports `scanTruncated`; corrupt lines are skipped and logged once per
  store directory like the ordinary read. Unknown query parameters or
  invalid values return 400; auth is required.
- **Owner prune apply (#102):** requires literal `confirm: true`; unknown
  fields including `dryRun` are rejected; `superseded`/`maxAgeDays`/
  `maxBytes` go through the same store prune path with the signed-in actor,
  invalidate injected instructions, and return removed ids. Without
  `maxBytes` removed rows become `deleted` tombstones; with `maxBytes` the
  file is compacted. The weekly reminder is local browser state only.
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

## #101 — memory scope (first wave)

Owner decision (2026-12-17): the Companion (the always-on agent) manages its
own memories; every other surface writes the user's shared memory. The
implementation assumption is therefore **internal = `own`, public = `shared`**:

- `POST /internal/memory` is the agent memory MCP tool, so its `write` and
  `update` ops stamp `scope: "own"` in `dispatch`, from the trusted token
  holder — never from a body field or model argument. The internal op schemas
  have no `scope`, and unknown fields are stripped, so a forged `scope` in an
  input or at the top level is ignored.
- `/api/memory` owner writes (currently the `PATCH /api/memory/:id` path) stamp
  `scope: "shared"` from the signed-in caller. `scope` is absent from
  `PATCH_FIELDS`, so a client-supplied `scope` is rejected as an unknown field.
- `buildFact` and the new row of a changed `update` receive the server scope
  as an argument; the retired old row, a confirm-only rewrite and a delete
  tombstone keep whatever scope they already had (spread, never re-stamped).
  Write dedupe treats scope as part of identity: identical kind/topic/text in
  the other scope (or on an unknown legacy row) creates a new fact instead of
  returning the existing one.
- Own notes are filtered out of `renderIndex`, so the global `memory.index`
  pushed into every session contains shared facts only. `mem_find` is
  deliberately unchanged and still returns own-scoped facts to the agent —
  the Companion-specific, isolated injection and tool boundary are #69. The
  `memory.ownNotes.body` copy states both facts.
- **Legacy rows are unknown, never backfilled.** `scope` is optional on
  `MemoryFact`. `digest` is a key-sorted digest over the fields actually
  present, so a row written before the key existed keeps its original checksum
  and still verifies; we do not guess a scope for it from actor, source or
  audit. The canonical digest includes `scope` only when the key is present.
- `MemoryArchiveQuery.scope` is optional; `GET /api/memory/search` accepts
  `scope=own|shared`, and `/memory` exposes an All/Own/Shared filter wired both
  to that query and to client-side filtering of the loaded window. An unknown
  (legacy) row matches only "All". Rows with a known scope render a localized
  badge (`Own note`/`Shared`, `Eigene Notiz`/`Gemeinsam`); unknown rows render
  no badge. An "Own notes" section appears only when own rows are in the shown
  view, using the same effective-status rule as the archive table. Own rows
  intentionally appear twice: in the archive table (with their badge, so the
  filter and edit/delete controls still work) and in the read-only own-notes
  section; these are two presentations of the same facts, never a copy into a
  second store.
- The JSON export carries `scope` on each fact and still runs the full
  recursive secret filter, so a planted secret-shaped `scope` is redacted and
  checksums are recomputed over the redacted row. Audit entries keep ids only:
  scope is a fact property, not duplicated into `audit.jsonl`.
- **Wave 2, deferred with #69:** `sharedUses` (linking a fact to an approved
  external use) and the Companion-owned automations overview are not built
  here. The delete-agent path that fully removes an agent's own notes also
  waits for #69; until then the card says so honestly. Nothing in this wave
  invents an approval link, an automations list or a delete-agent endpoint.

## Delete-all notice (data-deletion follow-up, #109)

`/memory` states next to the export button that deleting all data in
Settings → Data also erases memory (every fact, the audit log and the index),
that it affects the whole deployment rather than one account, and links to
`/settings/data`; the export is the mitigation and sits beside it. The
own-notes card no longer implies the delete-agent path is the only complete
removal: it names deleting the agent or all data and still says the
delete-agent path is not available.

## Deferrals (issue #74 stays open for these)

- **Own-notes listing:** now satisfied for rows the server actually stamped as
  `own` (#101). The older honesty card described a store with no marker; its
  copy now points at the own-notes section. Deleting those notes entirely
  still needs the #69 agent profile/delete-agent path (see the #101 section);
  deleting all data in Settings → Data also removes them.
- **Shared-externally marker (dropped by owner, 2026-12-19):** no trusted
  writer exists — permission requests/replies carry no fact ids, the approvals
  queue holds host permission requests rather than per-fact uses, and a
  model-supplied marker was excluded by the #101 decision. The owner reviewed
  that gap and dropped the concept (PR #164); no marker UI is built. The
  UI/spec copy keeps the honest rule: the absence of a marker does not mean a
  fact was never shared.
- **Settings shared-memory toggle:** satisfied by the master switch above
  (#74). Its copy states that toggling does not rewrite saved facts or the
  agent's own notes; reminder controls remain unshipped because no reminder
  setting exists.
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
  invalidation. Apply is a separate authenticated owner route that requires
  literal `confirm: true`, rejects unknown fields and non-boolean values,
  fixes `dryRun:false` server-side, stamps the signed-in owner actor and
  invalidates the injected index. The UI cannot fake success and exposes
  the irreversible warning before confirmation.
- Full-archive search is authenticated, read-only, bounded in response size
  (limit ≤ 200) and scan bytes (16 MiB ceiling with an honest
  `scanTruncated` flag), returns only facts the owner can already read via
  `/api/memory`, and rejects unknown query parameters.
- No fact text is logged: the memory modules contain no console logging, the
  preview and row errors are fixed i18n strings, and fact-level/audit actor
  strings plus chain reasons render as bounded plain text. Fact text and
  reasons stay plain React text everywhere (the markup pin in the web tests
  covers text, tags and the chain rendering).

## Files

- `apps/server/src/memory-model.ts` — export redaction helpers (`isSecretLike`, `redact*ForExport`), `prepareReason` validation/sanitize, checksum/digest, prune candidate reason (#100).
- `apps/server/src/memory-store.ts` — fact-level actor/reason stamping at write/update, legacy-row compatibility (#100); server-argument scope stamping on written/new rows, retired and confirm-only rows keep theirs (#101); owner shared-memory switch gating the injected index and the agent's `find`/`get` (#74). The prune pass moved to `apps/server/src/memory-prune.ts` to keep both files under the 400-line ratchet.
- `apps/server/src/memory-route.ts` — internal memory route, shared validators and owner PATCH/delete route helpers; `apps/server/src/memory-public-route.ts` — public browse/export/prune-preview/prune apply/search/settings routes; `apps/server/src/memory-archive.ts` — full-store archive search (#102).
- `apps/server/src/memory-files.ts` — `readAllFacts()` bounded full scan and `FACTS_FULL_SCAN_MAX_BYTES` (#102); `settings.json` read/write through the same atomic rename (malformed reads fall back to the defaults) and its reset on delete-all (#74).
- `packages/contracts/src/memory.ts` — optional `actor`/`reason` fields, update `reason` schema, `MEMORY_REASON_MAX_CHARS` (#100); archive query/result types and search bounds (#102); `MEMORY_SCOPES`/`MemoryScope`, optional fact and archive-query `scope`, absent from write/update inputs (#101); `MemorySettings`/`MEMORY_SETTINGS_DEFAULTS` and the strict `memorySettingsUpdateSchema` (#74).
- `packages/memory-tool/src/mcp.ts` — `mem_update` reason schema/description (#100).
- `apps/server/test/memory-route.test.ts` — pinned export filename (strengthened); `apps/server/test/memory-archive-route.test.ts` — superseded export, planted-secret redaction, prune preview (split out when the route test crossed 400 lines); `apps/server/test/memory-provenance.test.ts` — #100 store/route/export provenance pins.
- `apps/web/src/pages/MemoryPage.tsx` — cards, archive filters, full-archive search controls, prune section mount.
- `apps/web/src/pages/memory/MemoryPruneSection.tsx` — prune preview, confirmed apply and weekly reminder (#102); `apps/web/src/pages/memory/useMemoryArchiveSearch.ts` — full-archive search state/query (#102).
- `apps/web/src/pages/memory/MemoryFactRow.tsx` — row: actor, tags, expiry, source link, chain links + reason, edit reason input.
- `apps/web/src/pages/memory/memory-view.ts` — effective status, fact-level actor precedence with audit fallback, reverse chain, filtering.
- `apps/web/src/settings/MemorySettings.tsx` mounted in the personalization seat of `AgentsSettings.tsx`; `apps/web/src/i18n/messages/settings.ts` + `apps/web/src/locales/{en,de}/messages.po` (+ compiled) — the shared-memory master switch with the honesty copy (#74), 9 keys in en/de parity.
- `apps/web/src/i18n/messages/memory.ts`, `apps/web/src/locales/{en,de}/messages.po` (+ compiled) — 35 keys in the first wave, +28/−2 in the fix round, +4/#100 (chain reason/fallback + edit reason label/placeholder), +15/#102 new keys (search + prune apply/reminder) and updated prune-note copy, +3/#101 (scope filter label and Own note/Shared badges; ownNotes.body reworded for the index rule), en/de parity.
- Tests #102: `apps/server/test/memory-archive-search.test.ts` (4), `apps/server/test/memory-prune-apply.test.ts` (4), `apps/web/test/memory-archive-search-page.test.tsx` (3), `apps/web/test/memory-prune-apply-page.test.tsx` (5), and the `/memory` E2E flow in `apps/web/e2e/memory.spec.ts`. Ratchet baseline `test-count` rose 2996 → 3012 with these sixteen declared tests (see `ratchet.baseline.json`).
- Tests #74 shared-memory switch: `apps/server/test/memory-settings.test.ts` (6: auth + default, strict validation and persistence, no fact/audit rewrite, malformed-file fallback, index/find/get gating with the owner archive untouched, internal-route own-note access), `apps/web/test/memory-settings.test.tsx` (5: load + save + honesty copy, failed save keeps the position, retry, unsupported note, German copy), and the settings E2E switch flow in `apps/web/e2e/settings-subviews.spec.ts`.
- `apps/web/test/memory-page.test.tsx` — the #49 pins; `apps/web/test/memory-archive-page.test.tsx` — cards honesty, actor rendering, filters, chain both ways, prune preview; `apps/web/test/memory-accessibility-page.test.tsx` — fix-round pins (actor rotation probe, jump focus/announcements, settled count, clear-filters, delete/save focus, prune focus/truncation); `apps/web/test/memory-provenance-page.test.tsx` — #100 chain reason/actor pins — all split for the 400-line ratchet.
- `apps/web/src/pages/memory/MemorySections.tsx`, `MemoryFilters.tsx` — cards/audit and filter controls split out of the page in the fix round; `OwnNotesSection` and the All/Own/Shared filter control added in #101.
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
- **#101 scope:** `apps/server/test/memory-scope.test.ts` pins server-argument
  scope stamping and checksum inclusion, legacy-row digest compatibility,
  scope on superseding rows, input/body `scope` being ignored or rejected,
  archive scope filtering, internal=`own`/owner=`shared` routes, and export
  scope with secrets redacted and audit ids only; `memory-injection.test.ts`
  pins that own notes never reach the global index while shared facts do and
  `mem_find` still sees own notes. Review round adds pins for cross-scope
  dedupe in both directions, a forged `scope` on an internal `update`, a
  confirm-only owner PATCH keeping `own`, and the own-notes section's effective
  status. `apps/web/test/memory-scope-page.test.tsx` pins badges (and their
  absence on unknown rows), client-side and full-search scope filters, and
  the own-notes section. `apps/server/test/memory-checksum.pbt.test.ts` is a
  tear property test (pass 1) over generated fact-like rows: sentinel
  checksum overwrite, scope adding/removing the digest and legacy-row
  compatibility, and `buildFact` scope stamping. No model test is added:
  TypeScript model tests need Bun on PATH, which this environment lacks;
  property tests run in Vitest. Ratchet `test-count` rose 3062 → 3066 with
  these four declared tests. No `sharedUses`, automations overview or
  delete-agent path in this wave (deferred with #69).
- **#102 follow-up:** full-archive server search (`GET /api/memory/search`)
  scans the whole store beyond the loaded window, applies kind/trust/status
  incl. derived `expired`/topic-or-tag/search filters, returns deterministic
  newest-first bounded results with `total`/`truncated`/`scanTruncated`,
  rejects unknown/invalid query params and requires auth; owner prune apply
  requires literal `confirm: true`, rejects unknown fields including
  `dryRun`, removes every candidate even beyond the 200-row preview cap,
  stamps the owner actor, invalidates the index and compacts with
  `maxBytes` (bounded by the configured store byte cap). The `/memory` page
  exposes explicit full-archive search with loading/error/retry/exit,
  inline confirmed prune apply that never fakes success, and a
  browser-local weekly dry-run reminder.
- **E2E (fake):** `e2e/memory.spec.ts` — 2 passed: seeds via the internal
  route, then asserts the cards, the superseded archive filter, the chain
  jump to the superseding fact, full-archive search enter/exit, the prune
  preview candidate and owner-confirmed apply; plus a 390px case asserting
  the labelled, focusable archive scroll region and no page-level horizontal
  overflow.
- **Gates:** `pnpm run gates:fast` green for wave F6; #100 ran targeted
  server/web/memory-tool tests, typechecks and i18n/catalog/ratchet checks
  (orchestrator runs the full gate).
