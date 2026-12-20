# 49 — PWA share target and home-screen shortcuts

Status: wave F14 on issue #86 shipped the GET text leg and the home-screen
`shortcuts`. Issue #105 adds the POST/files leg: the installed PWA now
registers a POST `share_target` (`multipart/form-data`, `files` param) whose
`/share` action stashes the shared files in the BFF and returns through the
normal login round trip as pending attachment chips. Text-only shares still
compose into the same `/share?title=…` draft URL the GET form produced, and a
direct GET `/share?…` keeps working unchanged. Nothing is uploaded or sent
before the owner sends the prompt.
Spec: `01-product-scope.md` (input surface), `02-information-architecture.md`
(route table + deep links). Code: `scripts/pwa-manifest.ts`,
`apps/server/src/share-target-routes.ts`, `apps/server/src/share-target-store.ts`,
`apps/web/src/pwa/share.ts`, `apps/web/src/pwa/share-stash.ts`,
`apps/web/src/pages/SharePage.tsx`, `apps/web/src/pages/LandingPage.tsx`,
`apps/web/src/chat/PendingShareFiles.tsx`, `apps/web/src/App.tsx`.

## Map (state before this wave)

- **Manifest** is generated, not hand-maintained: `scripts/pwa-manifest.ts`
  `buildManifest()` is the single source (name/description/short name from
  the English `pwa.*` catalog entries), `scripts/icons.ts` renders the PNG
  set and writes `apps/web/public/manifest.webmanifest`; a unit test pins
  the committed file byte for byte against the generator. Fields before:
  name, short_name, description, start_url `/`, scope `/`, display
  `standalone`, colors `#0f1115`, categories, `lang: "en"`, seven icons
  (192, 512, maskable 512, apple-touch 180, favicons 16/32/48 — audited
  dimensions match declarations). **No `shortcuts`, no `share_target`.**
  `index.html` links the manifest; the hand-written service worker
  (`public/sw.js`, registration in `src/pwa/register.ts`) precaches the
  manifest and every PNG under `public/icons/` (the Vite build injects
  the list), so no SW change is needed for these additions.
- **Draft fill mechanism**: landing suggestions (MV-05) fill the landing
  composer through `Composer`'s `fillRequest` (`{text, nonce}`): it
  replaces the draft through the typed-input write path (persisted to
  `localStorage` under the `new` draft key — doc 50), focuses the field, and
  never creates a session or sends. A share fill reuses exactly this.
- **Attachment path**: files only enter a draft inside an existing
  session — `useAttachments(sessionID, …)` uploads immediately via
  `api.uploadChatFile` and the landing composer (no session yet) renders
  no add-menu at all. There is no pending-files-on-landing mechanism.
- **Auth round trip**: `ProtectedShell` (`App.tsx`) diverts any
  unauthenticated in-shell visit to `/login` with
  `state.from = pathname + search + hash` (`protectedFrom`), and
  `safeRedirectPath` (`LoginPage.tsx`) accepts only single-slash paths
  without backslash/space/control characters (hostile values fall back
  to `/`). Query strings therefore already survive the round trip —
  verified by the `#78` login tests and re-pinned for `/share` below.

## Platform constraints and the GET/POST adjudication

The Web Share Target API (Chromium) registers one of two forms:

| | GET | POST (built, #105) |
| --- | --- | --- |
| Delivery | `action?title=…&text=…&url=…` navigation | `multipart/form-data` submission to `action` |
| Files | **impossible** — no file channel exists in a URL | `files` param, **Chromium on Android only** |
| Unauthenticated sender | Works unchanged: the action URL is just a deep link; `ProtectedShell` + the `from` state return the owner to `/share?…` with content intact | The OS/browser posts **without** our session: the BFF stashes the share behind an unguessable one-time token, caps it, and answers a 303 back into the app; the login round trip then returns to `/share?stash=…` and the authenticated claim consumes it |
| Length | Bounded by URL limits upstream (browser/OS/BFF header caps); the app truncates the decoded fields (below) | Not URL-bound: text lives in the stash; the redirect carries only the token |

#86 adjudicated to ship GET text/title/url first and defer POST + files,
which needed two further mechanisms (an unauthenticated BFF stash and
pending files on the landing page). #105 built exactly those two; the
table above now describes both legs. The manifest still has one
`share_target`, so on Chromium the POST form also delivers text shares:
the ingest redirects a fileless share to the GET draft URL, which is why
the text leg's behaviour is unchanged. Direct GET links (other clients,
older installs, bookmarks) keep landing on the GET route.

Honest limits of the GET leg: the shared text travels in the URL of the
initial navigation (browser history / any request logging sees it — the
app then replaces the history entry, see below); very long shares are
truncated by the sender/OS before we ever see them, and by our caps
after. The composed draft also persists in `localStorage` under the
landing draft key (`openchat.draft.new`) until it is sent or cleared
(doc 50 — since #90 drafts are origin-wide, not tab-scoped, and
sign-out does not clear them, the pre-existing decision), so shared
text lives in origin storage for that span even though the URL/state
copies are scrubbed. Malformed
percent-encoding never throws: `URLSearchParams` decoding leaves a
non-hex escape such as `%ZZ` literal and replaces invalid UTF-8 bytes
(`%FF`, a truncated sequence, `%ED%A0%80`) with U+FFFD, and the caps
apply to that decoded text (unit-pinned, including a long invalid run
and a lone surrogate in the decoded input). Two cosmetic edges have
**no behaviour change this wave**: JavaScript `trim()` does not strip
zero-width space (U+200B) or NUL (U+0000), so a share consisting only
of those composes to an invisible/NUL-containing draft. That text is
draft-only in an editable textarea — visible for editing or deletion
exactly like any other shared text, never navigated to or executed —
so there is no security impact; a selective sanitizer for just these
two code points was adjudicated against keeping the single `trim()`
definition shared by parse/compose/state (a partial control-char rule
would need its own adjudication for the remaining controls), and the
edge is documented here instead. iOS Safari
exposes neither share targets nor manifest shortcuts for home-screen
web apps; on such platforms the entries simply never appear and the
app is unaffected.

## What was built

- **Manifest** (`scripts/pwa-manifest.ts`, regenerated committed file):
  `share_target: { action: "/share", method: "POST", enctype:
  "multipart/form-data", params: { title, text, url, files: [{ name:
  "files", accept }] } }` (the POST/files leg is detailed in its own
  section below) and `shortcuts` — "New chat" → `/`, "Search" →
  `/search`, each with the committed `icons/icon-192.png` (192×192;
  audited against the file on disk). Both shortcuts reuse the app icon:
  distinct shortcut glyphs would need new generated assets, and the
  label carries the meaning; revisit if the icon set grows them.
  Labels are sourced from the English catalog (`pwa.shortcutNewChat`,
  `pwa.shortcutSearch`, German `Neuer Chat`/`Suche` for parity).
  **Localization limit:** a manifest is one document with one `lang`
  (`en`); there is no per-locale shortcut name, so installed shortcuts
  stay English whatever the in-app language is — same limitation as the
  existing manifest `name`/`description`.
  **Stored-Code cohort:** the "New chat" shortcut URL is `/`, opened as
  a fresh document load. `/` is wrapped by the pre-existing
  `SurfaceHome` (`SurfaceProvider.tsx`): on a boot arrival, when a Code
  host is configured and the stored surface is `code`, it replaces to
  `/code`. Owners whose last surface was Code therefore land on the
  Code surface from the shortcut — exactly the policy the manifest
  `start_url: "/"` already had (parity, not a shortcut regression).
  The route table was checked for an existing chat-forcing route: `/`
  is the only new-chat route and it is the `SurfaceHome`-wrapped one,
  so no route already forces the chat surface for a fresh `/` load
  without inventing an alias; adjudicated **no behaviour change**
  this wave. The share path is unaffected: `SharePage` reaches `/` by
  client-side `Navigate` (a non-default location key), so the
  `SurfaceHome` boot check does not fire and a shared draft lands on
  the chat landing page even for the stored-Code cohort.
- **Route** `GET /share` inside `ProtectedShell` (`App.tsx` →
  `SharePage`): composes the draft and redirects (replace) to `/` with
  the draft in router state; with a `stash` token it claims the POST share
  once and forwards the draft plus files instead (see the #105 section).
  Empty/whitespace-only shares redirect to bare `/` (plain new-chat
  page) — the honest state, no error theatre.
- **Landing consumption** (`LandingPage`): a valid `sharedDraft` state
  seeds the initial `fillRequest` (nonce 1) — the same never-sends path
  as a landing suggestion — then an effect scrubs the state
  (`navigate("/", { replace: true })`), so the share params leave the
  history entry and a later refresh keeps the persisted draft instead
  of re-filling the share over the owner's edits.
  The same effect also **clears the seed** (nonce-1 guarded only, so a
  suggestion fill that replaced it first is untouched): passive
  effects run child-before-parent, so the composer's fill effect has
  already applied and persisted the seed when this parent effect
  clears it, and the `sharedDraftRef` guard makes the StrictMode
  double-effect a no-op the second time. The fill nonce source is an
  independent ref (seed = 1, suggestions count on from there), so
  clearing the seed to `null` cannot make the next suggestion reuse
  nonce 1 and collide with the composer's applied guard. Later
  remounts — e.g. the `FirstRunGate` cycling children → card →
  children — therefore receive `null` and keep the persisted, possibly
  edited, draft (unit-pinned gated-remount test). **Residuals, tracked
  under #103** (the same `fillRequest` mechanism's original issue):
  the suggestion producer still retains its last `fillRequest` across
  a gate remount (unchanged here — this fix covers the share seed,
  the second producer), and a reload while the first-run card shows
  can still lose a share: if the card is already up at the seed's
  first commit the composer is unmounted and never consumed or
  persisted it, yet the parent effect scrubs and clears the seed
  anyway, so the reload finds neither router state nor a persisted
  draft. No unmounted-composer persistence mechanism was invented
  this wave for that edge; it stays with #103.

## POST/files leg (#105)

Built on the #86 adjudication above, with the security gate the sketch asked
for expressed as caps and tests rather than an unbounded surface:

- **Manifest** (`scripts/pwa-manifest.ts`, regenerated committed file):
  `share_target: { action: "/share", method: "POST", enctype:
  "multipart/form-data", params: { title, text, url, files: [{ name:
  "files", accept: [...] }] } }`. The accept list is exactly the types the
  chat-file upload sniffs and stores (PNG/JPEG/GIF/WebP, PDF, text,
  Markdown, CSV, JSON, ZIP, DOCX/XLSX/PPTX) — no SVG or other type the upload
  would reject later. One share target only, so text shares now arrive by
  POST too; the ingest converts them back into the GET draft URL.
- **Public ingest** `POST /share` (`share-target-routes.ts`): parses
  multipart or urlencoded form data through Hono's `parseBody` (no second
  parser), reads `title`/`text`/`url` as capped strings (200/4000/2048 code
  points, mirroring the composer) and files only from the declared `files`
  field. File names are repaired into one safe segment (`sharedFileName`:
  last path segment, control characters stripped, leading dots removed,
  200-char cap, `shared-file` fallback) so the later chat-file upload never
  rejects a name the share accepted. A fileless share answers
  `303 /share?title=…&text=…&url=…` while that URL stays under 8 KiB; a
  longer text share (or any file share) is stashed and answers
  `303 /share?stash=<token>`. A malformed multipart body (no boundary,
  truncated part) is caught and answered like any unreadable share, never as
  a 500. Refusals answer `303 /share?shareError=…`
  (`too_large`, `too_many`, `busy`, `invalid`) so the app can explain them in
  the owner's language instead of a dead JSON page.
- **Stash** (`share-target-store.ts`): in-memory, one-time, keyed by a
  32-byte base64url token. Caps: 20 MiB per file and 20 MiB per share (the
  FR-26 attachment bound), 10 files, 4 stashes and 80 MiB resident across
  them (oldest evicted), 10 min TTL with lazy pruning. A restart drops
  pending shares and the claim answers the same honest 404 as an expired
  one. Nothing is written to disk.
- **Body bound**: `bodyCapForPath("/share")` raises the node adapter's
  buffer cap to 22 MiB (20 MiB of files plus the multipart envelope and text
  fields); the route also rejects a larger declared `Content-Length` before
  parsing. The adapter's exempt buffered-body pool (8 concurrent) and idle
  and total timeouts apply unchanged, so an unauthenticated flood cannot
  hold memory or a slot indefinitely.
- **Throttle**: 30 ingests per client address per minute (`FixedWindowThrottle`,
  the address rule of the rest of the BFF); over budget is `shareError=busy`.
- **Authenticated claim** `POST /api/share/stash/:token`: a session route
  (the public share prefix is GET-only, so the OS's unauthenticated POST can
  never claim), one-time consume, and the response is the share itself as
  multipart form data (`title`/`text`/`url` plus the files) so
  `response.formData()` reconstructs real `File` objects in one round trip.
  Unknown, expired and already-claimed tokens all answer
  `404 share_unknown`.
- **Web handoff**: `SharePage` claims the token once (a ref guard makes the
  StrictMode double effect a no-op), scrubs it from the address bar with a
  synchronous `history.replaceState` before the claim starts (so no
  same-origin request can leak the bearer token via `Referer`, and a failed
  claim does not put it back), and forwards the composed draft plus the
  `File` objects to `/` as router state; a failed claim or BFF error code is
  forwarded as an honest banner instead. `LandingPage` holds the files as
  pending chips (`PendingShareFiles`) and keeps them in memory: the send
  action creates the chat, uploads each file through the ordinary
  `POST /api/sessions/:id/files` path, appends the usual attachment
  reference block and navigates with `pendingPrompt`. If an upload fails the
  throwaway chat is deleted best effort and the draft plus files stay for a
  retry, with the failed chip marked. A file-only share can be sent (the
  composer's `canSendEmpty`); the prompt is then just the reference block.
- **Honest limits**: the stash token is a bearer capability in the URL for
  at most 10 minutes (the app replaces the URL after claiming, and the POST
  redirect carries only the token, never the text); pending files are held
  in memory, so a reload after the claim loses them (the stash is consumed);
  the claim is not bound to the account that will receive the files (there is
  no identity at share time) — the token itself is the capability; file
  sharing reaches the installed PWA on Chromium/Android only.
- **Known exposure (reviewed, not redesigned)**: `/share` is the largest
  unauthenticated body surface in the BFF (22 MiB cap, 8 buffered-body
  slots), and the stash is a shared resource: anyone who keeps posting new
  shares evicts older unclaimed ones (oldest first), so a legitimate pending
  share can be lost before its owner claims it. Both stay bounded (caps,
  TTL, throttle, slot timeouts) and fail honestly (`shareError=…`, or the
  claim's 404 "no longer available"); tightening them further is a separate
  design decision.

## Composition rule (pinned by unit tests)

Pure functions in `src/pwa/share.ts`; `parseShareTarget` reads the
first `title`/`text`/`url` query value (form decoding: `%XX`, `+` →
space), `composeSharedText` trims each field, then:

1. **Order**: title, text, url — joined by a blank line (`\n\n`).
2. **Title dedup**: a title identical to the text is dropped (the text
   carries it); a title merely contained in the text is kept.
3. **URL dedup**: a url already a substring of the **capped** kept
   title or text is not repeated on its own line. Dedup is decided on
   the capped parts — before joining, and before the truncation
   marker is placed at the very end — so a url that only sat beyond
   a field cap, or straddled it, is appended as its own block
   instead of vanishing with the truncated tail (the earlier
   uncapped decision silently dropped exactly that case). Short
   shares are unchanged; the trade-off is bounded repetition (a
   straddling url's visible prefix may repeat), never loss. The
   6000 total cap can still cut the tail of an appended block when
   the joined draft exceeds it.
4. **Caps** (code points, `[...str]` — a cut never splits a surrogate
   pair, and because capping happens on decoded strings the raw URL's
   percent-encoding is never sliced): title 200, text 4000, url 2048,
   composed total 6000. All-empty input composes to `""`. Truncation
   is never silent: when any cap cuts a kept field or the total, the
   draft ends with a single trailing `…` marker (the bounded-echo
   style of the not-found page) — once, at the end of the whole draft,
   not per field. The marker counts toward the 6000 total bound (a
   total-cut draft is 5999 points + `…`); a composition cut by a field
   cap alone, still under the total, reaches that field cap + 1 for
   the marker. Untruncated compositions carry no marker; the marker
   is appended only after the capped-parts dedup (rule 3), so its
   placement at the end cannot break that re-check, and a field
   dropped by dedup never counts as truncated.

## Auth proof

`protectedFrom("/share", search, hash)` returns the full
`pathname + search + hash`; the share values reach it percent-encoded
(`%20`, `%2F`, `%26`…), so no literal space/control/backslash ever
appears for `safeRedirectPath` to reject, and the query survives the
login state byte for byte (unit-pinned in `test/share-target.test.ts`,
E2E-pinned against the production build in `pwa.spec.ts`). There is no
length bound in `safeRedirectPath`/`protectedFrom` today and none was
added: the bound that matters for content lives at parse time (the
field/total caps above apply identically whether or not login
intervened), and truncating the raw `from` string would risk splitting
a percent-encoded sequence — the one cut explicitly avoided.

## Security pins

- Shared content is **draft text only**: it is composed as a plain
  string and rendered by React in a textarea; markup-looking shares
  (`<script>…`) stay inert text (unit-pinned).
- A shared `url` is **never navigated to** and never fetched — it is an
  opaque line of draft text, deduped when already present (unit-pinned,
  including a `javascript:` value).
- **Never auto-sent**: the fill goes through `fillRequest`; no session
  is created and no prompt sent (component test pins the create call
  uninvoked; E2E pins the landing route and enabled-but-unclicked send).
- **POST/files ingestion is bounded and one-time** (#105): the public
  `POST /share` is capped by body size, file/share/entry bytes, count,
  expiry and a per-address throttle; a stash is claimed only by an
  authenticated POST and only once; the token is unguessable (32 random
  bytes) and never carries the text in the redirect. Shared files are
  never uploaded before the owner sends, and the claim response is
  `no-store`/`nosniff`. The claim is a bearer capability: whoever holds
  the token can claim it after signing in, and it dies after 10 minutes.

## Tests and gates

- Unit: `test/pwa-manifest.test.ts` (shortcut fields/icon-file audit,
  share_target shape, committed manifest byte-for-byte); now POST with
  `enctype` and the `files` param, accept list pinned to the sniffable
  upload types (#105). `test/pwa-icons.test.ts` unchanged (regenerated
  PNGs byte-identical).
- BFF: `apps/server/test/share-target.test.ts` (#105) — stash unit pins
  (one-time claim, expiry by injected clock and lazy prune, file/share/
  count caps, oldest eviction at the entry and byte caps, FR-26 default,
  safe-name repair) plus route pins: text-only POST → GET draft URL,
  multipart file → 303 stash → 401 unauthenticated claim → authenticated
  multipart claim with byte-exact file → one-time 404; unknown token 404;
  invalid content type → in-app error; per-address throttle; oversize and
  over-count shares → in-app error and nothing stashed; `bodyCapForPath`
  bound.
- Pure/component: `test/share-target.test.ts` (composition table —
  combos, both dedups, empty, opaque-url, per-field + total caps,
  surrogate-boundary cut, parsing, state validation, auth preservation)
  and `test/share-page.test.tsx` (`/share` → `/` fill with URL/state
  scrub, draft persisted, empty share, still editable, create never
  called). Neighbours re-run: landing-suggestions, login.
  Carry-in pins (Step-4 Lows, same tree): capped-parts url dedup —
  url beyond the text cap appended as its own block, url straddling
  the text cap appended, title>cap variant (plus within-cap dedup
  unchanged and the still-contained over-cap url dropped without a
  marker); malformed-input no-throw pins (`%ZZ` literal, `%FF` /
  truncated / `%ED%A0%80` → U+FFFD, caps hold on a long invalid run,
  lone surrogate); share-page consume-once gated-remount pin
  (edited persisted draft survives a `FirstRunGate` cycle — with an
  explicit effect-settle before asserting, since the remounted
  composer's fill effect is passive/post-paint), existing-sessions
  fill pin, and a post-share suggestion tap pinning nonce
  monotonicity after the seed clears.
- E2E: `apps/web/e2e/pwa.spec.ts` extended — manifest-served
  `share_target`/`shortcuts` + shortcut icon fetch; authenticated share
  → composer draft, not sent; **unauthenticated share → login → return
  with the draft intact**; empty share → landing; both shortcut URLs
  resolve (`/` composer, `/search` heading); and the #105 file share:
  multipart POST → 303 stash → login → return → pending chip (nothing
  uploaded) → send uploads and references it in the chat. Full file run
  serially against the production build.
- Gates (this wave, sequential): `lint-i18n` clean (1132 messages in
  parity, 0 literals); `pnpm run typecheck` clean across all workspaces;
  unit batch 91/91 across 9 files (share-target, share-page,
  pwa-manifest, pwa-icons earlier in the same run, landing-suggestions,
  login, settings-subviews, service-worker, install-hint, update-notice);
  E2E `pwa.spec.ts` 7/7 serial (22.4 s, production build via its own
  webServer); web build + bundle check pass — entry 333,733 bytes,
  ChatPage 495,982 bytes, both under the 500,000 gate; long-file count
  0 (`App.tsx` 392/400 is the closest); ratchet 4/4 PASS with the
  test-count baseline justified upward 2780 → 2805 (+25 declared: +21
  unit/component, +4 E2E). The fresh verifier pass also ran the
  pwa.spec.ts file green (7/7) and this doc's POST/files deferral is
  filed as #105.
- Carry-in verification (same uncommitted tree, sequential):
  targeted suites 78/78 (share-target, share-page, pwa-manifest,
  landing-suggestions, login) plus composer 9/9; `lint-i18n` clean
  (1133 messages in parity, 0 literals); `typecheck` clean across all
  workspaces run sequentially; `git diff --check` clean; long-file
  count 0; ratchet 4/4 PASS with the test-count baseline at 2820
  (2805 → 2820 across the stacked rounds in this tree; this
  carry-in contributes +8 declarations — capped-dedup/malformed in
  share-target, sessions-existing + gated-remount in share-page).
  E2E `pwa.spec.ts` re-run serially (workers=1) 8/8 against the
  production build. The sessions-existing pin is unit-only by
  adjudication: `LandingPage` renders `Composer` unconditionally
  (modulo the `FirstRunGate`, which the session list cannot
  influence — it feeds only `LandingSuggestions`), so the unit pin
  plus that code trace covers the case an E2E extension would
  duplicate.

## Deferrals and deviations

- **Distinct shortcut icons** — both shortcuts reuse the 192 px app
  icon. Generating plus/magnifier glyphs into the icon pipeline is a
  cosmetic follow-up, not a correctness gap.
- **Localized shortcut/manifest names** — platform limitation of the
  single-`lang` manifest (above), not a missing translation.
- **Share-seed reload-while-gated edge** — if the first-run card is
  already showing when the share seed's first commit runs, the
  composer never consumed/persisted it and a reload loses the share
  (scrubbed before persist, § Landing consumption). No
  unmounted-composer persistence mechanism this wave; the edge class
  stays tracked under #103, which also keeps the suggestion
  producer's stale-refill edge.
- **Manual device check still owed** (Chromium/Android): install the
  PWA, share text from another app into OpenChat (draft appears, not
  sent), long-press the home-screen icon (both shortcuts appear and
  land correctly), repeat once logged out (login first, draft intact).
  Automated equivalents above cover the logic; the OS sheet itself
  cannot be driven from Playwright.
- No deviation from the acceptance list: text → draft, shortcuts land
  right, unauthenticated return intact, `pwa.spec.ts` covers both
  entries — hence `Closes #86` for the commit that lands this wave,
  with the deferred POST/files leg filed as #105, not silently dropped.
