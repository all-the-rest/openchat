# 50 — Draft persistence (#90)

Composer drafts persist in the current browser profile's `localStorage`, keyed
by session id (`openchat.draft.<sessionID>`). The landing composer uses the
separate `openchat.draft.new` key. A saved draft is restored after a full page
reload or when the app is opened again in a tab using the same browser profile.
This is local browser storage, not server synchronization.

The implementation is intentionally limited to persistence and session
isolation. **Live cross-tab synchronization is not supported.** An already-open
tab is not guaranteed to observe another tab's writes or clears. A newly loaded
tab reads the value currently in `localStorage`; tabs editing the same session
simultaneously may overwrite one another. A stale open tab may also write text
again after another tab cleared the draft. There is no write arbitration,
clear tombstone, or synchronized peer-clear guarantee.

## Storage and migration

- The local key is `openchat.draft.<sessionID>`; the landing key is
  `openchat.draft.new`. Session and landing drafts remain isolated.
- Values are stored and read as plain text. There is no JSON envelope parser;
  draft text that happens to look like JSON (including objects with a `v` key)
  round-trips verbatim.
- The previous build stored drafts in `sessionStorage` only. If no local entry
  exists, a default read checks the matching legacy `sessionStorage` value.
  - A non-empty legacy value is returned immediately and migrated by writing it
    to `localStorage`. The legacy copy is removed only after that write
    succeeds; if `localStorage` is unavailable or the write fails, the session
    copy is kept and the text still displays for the current tab.
  - A present empty legacy value is treated as no draft and removed
    best-effort.
  - A present local entry (even an empty string) wins and removes a stale
    legacy copy.
  - Reads never eagerly scan or migrate every key at startup.
- Non-empty writes go to `localStorage` and then remove the legacy session copy.
  If `localStorage` is unavailable or the write fails, the write falls back to
  `sessionStorage` so the draft survives a reload of the current tab, and a
  stale local entry is removed best-effort so it cannot shadow that fallback.
- Empty writes remove the key instead of storing an empty value. A default
  clear independently removes both local and legacy session copies (best-effort
  even when one store is unavailable or throws). Successful send and clear
  therefore leave no persisted draft entry. Failed sends keep their draft.
- Storage access is best-effort: unavailable or quota-limited storage does not
  prevent the composer from working in memory.
- Explicit injected-storage calls (`readDraft(sessionID, storage)` /
  `writeDraft(sessionID, text, storage)` / `clearDraft(sessionID, storage)`)
  touch only the supplied store and do not consult default browser stores.

### Rollback limitation

The pre-#90 build reads only `sessionStorage`. Rolling back after enabling this
build can make drafts written to `localStorage` invisible to the old build.
Edits made in the old build are written to `sessionStorage`; on re-upgrade a
present local entry still wins and removes that session copy, superseding those
rollback edits. Roll forward rather than relying on a downgrade path.

## Composer and route behavior

`Composer` reads the draft on mount and whenever its `draftKey` changes, such
as when React reuses the composer while navigating between sessions. Writes
are persisted through the same path for typing, dictation insertion, edit
prefill, and landing suggestion fills.

The landing draft remains under `openchat.draft.new` while switching routes.
When a landing prompt creates a session, the landing draft is cleared and the
prompt is handed to the new session as the pending message; it is not copied
into that session's draft. Session changes and landing drafts do not overwrite
each other.

## Tests

- Unit tests cover per-session isolation, empty-removes-entry, best-effort
  storage, remount and route-key changes, landing behavior, legacy
  `sessionStorage` migration/fallback (including write failures and
  unavailable storage), plain-text JSON-shaped values, and successful
  send/clear removal.
- The Tear model (`apps/web/test/drafts-clear.tear.ts`) exercises write,
  replacement, clear, and post-clear writes across independent session and
  landing keys; it makes no claim about concurrent tabs. It is an extra manual
  model suite, not part of `gates:fast`/CI: run
  `pnpm --filter @openchat/web run test:tear` (requires `bun` on `PATH`). The
  persistence property suite (`drafts-persistence.tear.test.ts`) runs in
  `pnpm test` and checks verbatim round-trips for arbitrary draft text,
  JSON-looking drafts, and clear removal.
- E2E coverage verifies reload persistence, first-load restoration in another
  tab sharing the browser profile, and clear/send removal after reload.
- The test-count baseline moved from the base value 2936 to 2949: #90 adds 13
  declared tests relative to `origin/main` (10 fallback unit, 1 draft-store
  unit, 2 E2E). The Tear model and `propTest` declarations are not counted by
  `scripts/count-tests.ts`; the reason is recorded in `ratchet.baseline.json`.
