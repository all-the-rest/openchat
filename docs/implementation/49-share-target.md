# 49 — PWA share target and home-screen shortcuts

Status: wave F14 on issue #86. The installed PWA now registers a GET
`share_target` (`/share?title=…&text=…&url=…`) that lands the shared
content as an editable landing-composer draft — never sent, never
navigated to — and two home-screen `shortcuts` ("New chat" → `/`,
"Search" → `/search`). The POST/files leg is adjudicated and deferred
below; the issue's acceptance list (text → draft, shortcuts land on the
right routes, unauthenticated return intact, E2E coverage) is met.
Spec: `01-product-scope.md` (input surface), `02-information-architecture.md`
(route table + deep links). Code: `scripts/pwa-manifest.ts`,
`apps/web/src/pwa/share.ts`, `apps/web/src/pages/SharePage.tsx`,
`apps/web/src/pages/LandingPage.tsx`, `apps/web/src/App.tsx`.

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
  `sessionStorage` under the `new` draft key), focuses the field, and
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

| | GET (built) | POST (deferred) |
| --- | --- | --- |
| Delivery | `action?title=…&text=…&url=…` navigation | `multipart/form-data` (or urlencoded) submission to `action` |
| Files | **impossible** — no file channel exists in a URL | `files` param, **Chromium on Android only** |
| Unauthenticated sender | Works unchanged: the action URL is just a deep link; `ProtectedShell` + the `from` state return the owner to `/share?…` with content intact | The OS/browser posts **without** our session: the BFF would need an unauthenticated stash endpoint (one-time token, expiry, size caps, cleanup) and a 303 back to the app — a new storage/abuse surface that needs its own security review |
| Length | Bounded by URL limits upstream (browser/OS/BFF header caps); the app truncates the decoded fields (below) | Not URL-bound |

Building the POST leg would additionally need a pending-files mechanism
on the landing page (hold `File` objects until the first send creates
the session, then upload through the existing path) — the attachments
path above cannot accept files before a session exists. That is two
features (unauthenticated BFF stash + landing pending files), each with
its own abuse/UX surface, to serve one platform (Chromium Android)
file-sharing case the acceptance list does not require. **Decision:
ship GET text/title/url now; defer POST + files**, with the design
sketch above as the entry point. No `files` param is registered, so
browsers never offer OpenChat as a file-share target they cannot serve.

Honest limits of the GET leg: the shared text travels in the URL of the
initial navigation (browser history / any request logging sees it — the
app then replaces the history entry, see below); very long shares are
truncated by the sender/OS before we ever see them, and by our caps
after. iOS Safari exposes neither share targets nor manifest shortcuts
for home-screen web apps; on such platforms the entries simply never
appear and the app is unaffected.

## What was built

- **Manifest** (`scripts/pwa-manifest.ts`, regenerated committed file):
  `share_target: { action: "/share", method: "GET", params: { title,
  text, url } }` and `shortcuts` — "New chat" → `/`, "Search" →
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
- **Route** `GET /share` inside `ProtectedShell` (`App.tsx` →
  `SharePage`): composes the draft and redirects (replace) to `/` with
  the draft in router state. Empty/whitespace-only shares redirect to
  bare `/` (plain new-chat page) — the honest state, no error theatre.
- **Landing consumption** (`LandingPage`): a valid `sharedDraft` state
  seeds the initial `fillRequest` (nonce 1) — the same never-sends path
  as a landing suggestion — then an effect scrubs the state
  (`navigate("/", { replace: true })`), so the share params leave the
  history entry and a later refresh keeps the persisted draft instead
  of re-filling the share over the owner's edits.

## Composition rule (pinned by unit tests)

Pure functions in `src/pwa/share.ts`; `parseShareTarget` reads the
first `title`/`text`/`url` query value (form decoding: `%XX`, `+` →
space), `composeSharedText` trims each field, then:

1. **Order**: title, text, url — joined by a blank line (`\n\n`).
2. **Title dedup**: a title identical to the text is dropped (the text
   carries it); a title merely contained in the text is kept.
3. **URL dedup**: a url already a substring of the title or the text is
   not repeated on its own line. Decided on the trimmed, uncapped
   values, so truncating a long url cannot resurrect a duplicate.
4. **Caps** (code points, `[...str]` — a cut never splits a surrogate
   pair, and because capping happens on decoded strings the raw URL's
   percent-encoding is never sliced): title 200, text 4000, url 2048,
   composed total 6000. All-empty input composes to `""`.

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
- No unauthenticated ingestion surface was added: `/share` sits behind
  the existing session gate exactly like every other route, and the
  BFF gained no endpoint.

## Tests and gates

- Unit: `test/pwa-manifest.test.ts` (+2: shortcut fields/icon-file
  audit, GET `share_target` shape, no `files`); `test/pwa-icons.test.ts`
  unchanged (regenerated PNGs byte-identical).
- Pure/component: `test/share-target.test.ts` (composition table —
  combos, both dedups, empty, opaque-url, per-field + total caps,
  surrogate-boundary cut, parsing, state validation, auth preservation)
  and `test/share-page.test.tsx` (`/share` → `/` fill with URL/state
  scrub, draft persisted, empty share, still editable, create never
  called). Neighbours re-run: landing-suggestions, login.
- E2E: `apps/web/e2e/pwa.spec.ts` extended — manifest-served
  `share_target`/`shortcuts` + shortcut icon fetch; authenticated share
  → composer draft, not sent; **unauthenticated share → login → return
  with the draft intact**; empty share → landing; both shortcut URLs
  resolve (`/` composer, `/search` heading). Full file run serially
  against the production build.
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

## Deferrals and deviations

- **POST + file sharing** — deferred with the adjudication above
  (unauthenticated BFF stash + landing pending-files; Android-Chromium
  only). Tracked as follow-up #105 with the design sketch and a
  security gate; build it there if file shares are wanted.
- **Distinct shortcut icons** — both shortcuts reuse the 192 px app
  icon. Generating plus/magnifier glyphs into the icon pipeline is a
  cosmetic follow-up, not a correctness gap.
- **Localized shortcut/manifest names** — platform limitation of the
  single-`lang` manifest (above), not a missing translation.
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
