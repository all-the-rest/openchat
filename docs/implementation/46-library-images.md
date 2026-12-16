# 46 — Library route and images view (MV-07)

Status: wave F11 on issue #83. `/library` is the unified list in the 768 px
column and `/images` is the gallery as its own page; everything reuses the
existing artifacts read, gallery component and viewer route.
Spec: `01-product-scope.md` FR-27, `02-information-architecture.md` (routes),
`15-missing-views.md` MV-07, `08-design-tokens.md`, `09-accessibility.md`.
Code: `apps/web/src/artifacts/` (`LibraryPage`, `ImagesPage`, `LibraryRoutes`,
`LibraryStates`, `libraryGroups`, `scrollRestore`, `useArtifacts`,
`ImageGallery`), `apps/web/src/App.tsx` (routes), sidebar/app-bar/palette
entries, `scripts/check-bundle.ts` (lazy-route list).

## Surface map (verified before building)

| Surface | Today (before F11) | Truth found |
| --- | --- | --- |
| (a) `/artifacts` page anatomy | `ArtifactsPage` (110 lines): header (`artifacts.title`/description), the embedded `ImageGallery` above one flat metadata list, then spinner / error+retry / empty card. One data call: `GET /api/artifacts` → `ArtifactResponse[]` (id, title, bytes, createdAt, sniffed `mime?`, freshly signed `url`, `expiresAt`), newest first, `Cache-Control: no-store` | The list is metadata only; every row links to `/artifacts/:id`, and the viewer re-reads `GET /api/artifacts/:id` to mint a fresh URL |
| (b) Embedded gallery | `ImageGallery` filters the list through `isImageArtifact` (one of the four sniffed image MIMEs **and** a trusted signed URL for the same id) and renders `null` when empty. Thumbnails are plain `<Link>`s wrapping a lazy `<img src={artifact.url}>` with `h-24 object-cover` (fixed height, not a fixed aspect) | No thumbnail endpoint, no client-side URL assembly, no signed-URL parameters invented in the browser: the list read's signed URL *is* the thumbnail source, `referrerPolicy="no-referrer"` |
| (c) Viewer route and params | `/artifacts/:id` (`ArtifactViewer`, gated by the same `ArtifactsRoute` availability check) — image kind renders `ArtifactCard`, PDF the sandboxed frame, HTML the sandboxed frame; its back affordances were hardcoded `<Link to="/artifacts">` labelled "Back to artifacts" | Opening a viewer and returning lost the list scroll position twice over: the page remounted at scroll 0, and the back link always went to the list, never back to a gallery seat |
| (d) Grouping signals in the data | `ArtifactResponse.mime` is sniffed server-side from the bytes; `artifactKind` (§ contracts/mime) classifies `html` (incl. legacy absent mime) / `image` / `pdf` / `file`. Chat files (`ChatFileInfo`) are a different surface: `GET /api/sessions/:id/files` is **per-session only** — there is no global files endpoint | A truthful library grouping exists in the single artifacts read; a global chat-files section does not (see Deferrals) |
| (e) Loading / error / empty patterns | Artifacts page: spinner row (`role=status`) / `ErrorBanner` + retry button (focus lost to `<body>` when the button unmounts) / empty card with no action. Skeleton blocks exist in search/transcript (`className="skeleton …"`); retry focus settling is the settings `useSettleFocus` pattern (park on an always-mounted status region, settle displaced-only) | Reuse both: skeleton blocks for loading, `useSettleFocus` for retry focus — the old artifacts retry focus loss is fixed on both new seats |
| (f) Offline | `OfflineBanner` is mounted shell-wide in `AppShell` (already covers every protected route): `navigator.onLine` plus API-fetch-failure signals. The service worker precaches only the app shell; `/api/*` is network-first and never cached, and the artifacts routes answer `no-store` | No new offline mechanism is needed or invented: offline on either seat shows the shell banner and the page's structured error+retry; gallery data is never served from a cache. (`ConnectionNotice` is the chat SSE notice and stays chat-only.) |
| (g) Route registration | Lazy routes are declared in `App.tsx` (365 lines at F11 start; settings precedent extracts lazy definitions into `SettingsRoutes.tsx` to stay inside the 400-line gate). `scripts/check-bundle.ts` pins lazy entry modules by path, including `src/artifacts/ArtifactsPage.tsx` | New seats follow the precedent: lazy definitions in `artifacts/LibraryRoutes.tsx`, `<Route>` literals stay in `App.tsx` (386 lines after), bundle list updated to the two new page modules |
| (h) Navigation entries | Sidebar (`nav-artifacts` → `/artifacts`, "Artifacts"), app-bar menu (`menu-artifacts`), command palette ("Go to artifacts" → `/artifacts`); all gated on `artifactsAvailable`; viewer back → `/artifacts` | Spec 02's target vocabulary is `/library`; entries relabel to Library and point at `/library` directly (no redirect hop), while `/artifacts` itself becomes a redirect alias (below) |

## What was built

- **Routes** (`App.tsx`, all inside `ProtectedShell` + the existing
  `ArtifactsRoute` availability gate, so an unconfigured deployment behaves
  exactly as before — redirect to `/`, no list read):
  `/library` → `LibraryPage`, `/images` → `ImagesPage`,
  `/artifacts` → `ArtifactsAlias` (redirect replace to `/library`, query
  preserved — see Vocabulary), `/artifacts/:id` unchanged.
- **One read, two seats.** `useArtifacts` is the former page's load logic
  extracted verbatim (status/items/load); `LibraryStates` holds the shared
  skeleton (rows seat / grid seat), error+retry and empty-card blocks. The
  skeleton is `aria-hidden`: the single polite loading announcement is the
  page's park status region, which carries the loading text while the
  skeleton shows, and the scroll container carries `aria-busy` meanwhile.
  Both
  pages settle retry focus with `useSettleFocus`: park on the always-mounted
  status region, then settle displaced-only back to the restored Retry
  button when the read fails again, else to the page `h1` (connectors
  precedent; pinned in unit tests for both outcomes).
- **Grouping signal** (`libraryGroups.partitionLibraryArtifacts`, pure):
  *documents* = `artifactKind` html or pdf; *images* = `isImageArtifact`
  (image MIME **and** trusted signed URL — the gallery's existing filter);
  *files* = everything else (opaque `file` artifacts, plus an image-kind
  artifact whose URL fails the trust check, which stays reachable as a row
  instead of vanishing). The partition is exhaustive and disjoint and keeps
  the BFF's newest-first order. A section with zero items is omitted
  (`ImageGallery`/`ChatFiles` precedent) — no placeholder headings; the
  page-level empty state appears only when the whole list is empty.
- **Thumbnails** (`ImageGallery`, one component, two seats): the tile image
  is now `aspect-[4/3] w-full object-cover` instead of a fixed height, so a
  late, failed or 404ing image load cannot change the tile size (pinned by
  bounding-box ratio in E2E). Still a plain lazy `<img>` inside a plain
  link — right-click/long-press behaviour is the browser's, unchanged. The
  library seat shows the gallery section plus a "View all images" link to
  `/images` (settings standalone-link treatment — inherited text colour,
  underline on hover — after the accessibility review found `link-primary`
  at text-sm fails light-theme contrast; no global token change); the
  `/images` seat passes `showHeading={false}` (its `h1` already says
  Images). Each region has one naming source — the visible heading — so
  neither the gallery `<section>`, the library sections nor their lists
  carry a duplicate `aria-label`. Document/file row names include the
  size/date metadata (`artifacts.openMeta`), with the visible title still
  contained in the name.
- **Viewer return seat.** Gallery and row links carry router state
  `{ from: "/library" | "/images" }`; `ArtifactViewer` resolves it
  (anything else, incl. a bare deep link or a chat card, falls back to
  `/library`) and its chrome and error panels link back there with the
  matching label ("Back to library" / "Back to images").
- **Scroll restoration** (`scrollRestore.ts`): the shell `<main>` never
  scrolls — each page owns its container — so restoration persists the
  *container's* `scrollTop` in `sessionStorage` (`openchat.scroll.library` /
  `openchat.scroll.images`) using the same guarded, best-effort pattern as
  draft persistence (doc 50; drafts moved to `localStorage` in #90). Every scroll event saves; on remount, once the data status
  is `ready` (full height exists), the saved value is applied once. Browser
  Back and the viewer's back link both remount the seat and land here.
  Saving lives only in the scroll handler: an unmount-time save was tried
  first and the E2E pin caught it — under StrictMode's double effects a
  fresh mount's cleanup overwrote the saved position with its initial 0
  before the data arrived (kept as a comment at the site).
- **Deep links** need no new mechanism: both seats sit inside
  `ProtectedShell`, so an unauthenticated visit diverts to `/login` with
  `from = protectedFrom(pathname, search, hash)` (F7) and returns to the
  requested route after login — pinned end-to-end for both routes in unit
  tests (real `App`) and for `/images` in E2E.
- **Arrival/return focus** (`useRestoreFocus` + conditional
  `useHeadingFocus`, accessibility fix round): row/thumbnail activation
  records the opener artifact id under a per-page focus key
  (`openchat.focus.library` / `.images`, beside the scroll keys). A fresh
  arrival (no stored scroll, no opener) focuses the `h1` via
  `useHeadingFocus` — disabled whenever a restore is pending, so its
  scroll-into-view can never fight the restoration. On a viewer return,
  once ready, the opener key is consumed once and that row/tile is focused
  displaced-only (focus is `<body>` after the viewer unmounts; a user who
  already tabbed is never stolen from); with restored scroll but no opener
  (list changed, or already consumed) the heading takes focus with
  `preventScroll`, leaving the restored position intact. Retry settling
  still lands on the `h1` when it succeeds.

## Vocabulary adjudication

- **`/library` is canonical; `/artifacts` is a redirect alias.** A bare
  `/artifacts` visit (bookmark, old link, the viewer's former back target)
  `<Navigate replace>`s to `/library` inside the same availability gate,
  preserving the query string (`/artifacts?x=1` → `/library?x=1`) and
  dropping the hash — mirroring the settings precedent, which carries
  `location.search` across its redirects — so deep links never break and
  never 404-as-not-found. The viewer keeps its
  `/artifacts/:id` address, so every existing document/image link — chat
  cards, the gallery, external bookmarks to a document — is unchanged.
- **Navigation relabels to spec 02's target**: sidebar and app-bar entries
  become Library → `/library` (`nav.library`, testids `nav-library` /
  `menu-library`), the palette action becomes "Go to library" → `/library`.
  The eight retired `artifacts.*` list keys (title/description/loading/
  loadFailed/empty×2/listLabel/back) are replaced by `library.*` / `images.*`
  keys; the German catalogue was filled for all 20 new ids (1126 messages,
  parity, lint-clean).
- **Empty primaries:** `/library` empty → primary "Start a new chat" → `/`
  (spec 15 MV-07). `/images` empty → primary "Back to library" → `/library`
  (deviation from the generic MV-07 line, adjudicated in `ImagesPage`): the
  library may hold documents while no image exists, and when it is empty
  too its own empty state carries the `/` action — one step further, never
  a dead end.

## Bundle

Entry chunk 329,257 → ~329,670 bytes (**+~0.4 kB**, limit 500,000; the growth
is the `/library`+`/images` route table, the return-seat resolution in the
viewer, and nav relabels; the fix round's alias/focus code sits in the lazy
chunks). Two new lazy chunks pass `check-bundle`:
`LibraryPage` 3,362 B and `ImagesPage` 2,068 B at ship (3,650 B / 2,261 B
after the fix round; plus the shared `useArtifacts` chunk, 4,041 B → 4,760 B,
holding the hook, states, grouping and scroll modules). The former `ArtifactsPage` chunk is gone with the file.
ChatPage chunk unchanged in kind (495 kB lazy, under the 500 kB ceiling on
its own merits, untouched by this wave). File-length gate: `App.tsx` 386
lines (lazy definitions extracted to `LibraryRoutes.tsx` per the settings
precedent); every new module is under 200 lines.

## Deferrals

- **Image generation stays out** (FR-27 `OPEN`, spec 01 open question: no
  image provider is configured). There is no `/image-gen` route, nav entry
  or placeholder; `/images` shows images the agent *wrote* as artifacts.
  Existing generation hints elsewhere in the UI are untouched (out of scope).
- **Global chat-files aggregation is not built.** `ChatFileInfo` is only
  readable per session (`GET /api/sessions/:id/files`); there is no global
  endpoint, and inventing one (contract + BFF + fake + auth surface) or
  issuing one request per session from the browser (partial failures would
  silently drop files) is neither the smallest nor a truthful step. The
  library's Files section therefore lists artifact-kind files from the same
  single read, and per-chat files remain where they live today — in the
  chat's `ChatFiles` block, reachable by opening the chat. A future global
  endpoint can extend this section without changing its seat.
- **No thumbnail endpoint**: the list read's signed URL already serves the
  bytes; the fixed aspect box makes its loading cost layout-free. If a
  future store grows large images, a server thumbnail can slot behind the
  same `<img src>` without touching either seat.
- **Offline** is exactly the shell mechanism in (f): precached shell +
  `OfflineBanner` + per-page structured error/retry. Gallery data is never
  cached (`no-store` + SW API network-first), so an offline reload of
  `/images` shows the cached shell, the banner, and the error state — the
  accurate offline state for this data.

## Tests

- Unit (`test/library-pages.test.tsx` + `test/library-groups.test.tsx` +
  `test/library-routing.test.tsx`, replacing `artifacts-page.test.tsx`'s 6;
  split only to hold the 400-line gate): pure partition
  (exhaustive/disjoint/order/untrusted-image-to-files); scroll + opener
  storage guards incl. poison clamping; library sections render from one
  read (documents=html+pdf, gallery=trusted image, files=file + untrusted
  image, "View all images" href + 44px/contrast classes, row names carrying
  title/size/date with visible title+meta restored); zero-item sections
  omitted; loading skeletons (rows and grid) with exactly one polite status
  text and `aria-busy`; error+retry focus settling (repeated failure →
  back to Retry with `min-h-11`, success → heading, on both seats); empty
  states with pinned primary hrefs; container scroll save + remount restore;
  arrival focus (fresh → heading; viewer return → opener refocused +
  scroll restored, both seats; restore-without-opener → heading fallback);
  German images copy. Real-`App` routing: authenticated `/library` and
  `/images` inside the mounted shell (768 px column pinned); `/artifacts`
  alias lands on Library and preserves `?search` (hash dropped);
  unauthenticated `/library` and `/images` round-trip through login;
  unconfigured surface sends `/library`, `/images`, the alias and the
  viewer route to chat without ever calling `api.artifacts`/`api.artifact`.
- Neighbour suites updated and passing: `artifact-media` (aspect classes on
  the gallery tile), `artifact-viewer` (back link href/label =
  `/library`, plus forged router-state pins — https/protocol-relative/
  javascript/non-string `from` values all map to `/library`, the exact
  `/images` seat maps there), `app-shell` + `app-bar-menu` (Library
  entries), plus `command-palette`, `artifact-draft`, `artifact-handshake`
  unmodified. Fix-round targeted batch: 75 tests across these suites.
- E2E (`e2e/library-images.spec.ts`, 3 tests, fake backend; plus updated
  `artifacts.spec.ts` / `artifacts-media.spec.ts`): `/library` at 390 px
  and 1280 px with no horizontal overflow and the `/artifacts` alias landing
  on `/library`; `/images` at 390 px over a 25-image intercepted list —
  thumbnail bounding-box ratio ≈ 4/3, scroll the container to the real
  seeded image, open the viewer, back link returns to `/images` with the
  container `scrollTop` restored within 80 px of the recorded position;
  unauthenticated `/images` → login → returns to `/images`.
- Gates run: web typecheck, `lint-i18n` (2 catalogs in parity —
  1126 messages at ship, 1127 after the fix round's `artifacts.openMeta`;
  no literal UI strings), full web build + bundle check (deltas above),
  long-file count 0. Ratchet test-count baseline moves with each wave
  (+19 unit −6 removed, +3 E2E at ship; the fix round adds its pins on top).
