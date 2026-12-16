# 45 — Not-found view (MV-06)

Status: wave F10 on issue #82. Unknown in-shell paths render a not-found
view at their own URL instead of silently redirecting to `/`.
Spec: `02-information-architecture.md` (routes, empty/error states),
`15-missing-views.md` MV-06, `08-design-tokens.md`, `09-accessibility.md`.
Code: `apps/web/src/pages/NotFoundPage.tsx` (new),
`apps/web/src/App.tsx` (catch-all moved inside `ProtectedShell`),
`apps/web/src/i18n/messages/shell.ts` (four `notFound.*` keys).

## Surface map (verified before building)

| Surface | Today (before F10) | Truth found |
| --- | --- | --- |
| (a) Authenticated unknown path | The top-level catch-all in `App.tsx` was a sibling **outside** `ProtectedShell`: `<Route path="*" element={<Navigate to="/" replace />} />`. An authenticated visit to e.g. `/no-such-page` matched it and was replaced by `/` | Silent redirect, no trace of the requested path; the landing page rendered as if nothing had happened |
| (b) Unauthenticated unknown path | The same outside catch-all fired first: navigate to `/`, where `ProtectedShell` then diverted to `/login` with `from: protectedFrom("/", …)` = `/` | The originally requested path was **lost before** the login gate ever saw it; after login the owner landed on `/`. The F7 mechanism itself (`protectedFrom` preserving pathname+search+hash, `safeRedirectPath` on submit) was capable of returning the path — routing placement destroyed it |
| (c) Unknown `/settings/*` | Nested catch-all inside the `/settings` layout route: `<Route path="*" element={<Navigate to="/settings" replace />} />` (F7), pinned by `settings-subviews.test.tsx` | Redirect to the settings overview, shell and settings layout mounted. This behaviour is a deliberate product rule (spec 15 MV-01 seat), not a missing view — preserved unchanged |
| (d) `document.title` | No handling anywhere in `apps/web/src` (searched): the only title is the static `<title>OpenChat</title>` in `index.html` | No precedent to reuse; the smallest correct mechanism (set on mount, restore previous on unmount) is used and pinned |
| (e) Shell mounting for `*` | The catch-all sat outside the `ProtectedShell` element-route, so `AppShell` did **not** render for it; the shell appeared only after the redirect landed on a protected route | Moving `*` inside `ProtectedShell` (as its last child route) makes the auth gate run first and `AppShell` mount around the view via its `Outlet` — the same mounting every other in-shell page gets |
| Secondary target `/search` | Lazy route in `App.tsx` → `SearchPage` (chat search by default, `?scope=all` multi-source) | Exists and is the right target for "search chats" from a dead end |

## What was built

- **Routing** (`App.tsx`): the catch-all moved from outside
  `ProtectedShell` to its last child route,
  `<Route path="*" element={<NotFoundPage />} />`, and the old outer
  `<Navigate to="/" replace />` route deleted. Nothing else in `App.tsx`
  changed: the nested `/settings/*` catch-all and the login redirect
  logic are untouched code. `NotFoundPage` is a static import, so it
  rides the entry/router chunk and renders synchronously — no
  `Suspense` spinner flash on a dead-end navigation (below for size).
- **View** (`NotFoundPage`, own small module; no `<main>` of its own —
  `AppShell` already provides `<main id="main-content">`): a centred
  column (`mx-auto w-full max-w-[768px] px-4 py-10`, the `content-max`
  token with 16 px mobile insets, vertically centred like the landing
  column), a single `h1` (24 px semibold), one muted explanation line,
  and the actions row (`flex flex-wrap justify-center gap-3`): primary
  `btn-primary` link "Start a new chat" → `/`, secondary `btn-ghost`
  link "Search chats" → `/search`, both `min-h-[44px]` (≥44 px target
  rule). The labels deliberately differ from the sidebar's "New chat"
  button (which *creates* a session) and "Search" link: this primary
  lands on the landing composer at `/`, it does not create anything.
- **Requested path in the explanation — included, bounded.** The copy is
  "The page {path} does not exist or has moved." ({path} = pathname
  only). Showing it turns a dead end into a visible typo. The path is
  user input, so it is rendered as a plain React text node through the
  i18n interpolation (never markup — pinned by a
  `/<script>alert(1)</script>` test asserting no `script` element is
  created and the literal text shows), truncated to 80 code points
  with an `…` cut (`boundedNotFoundPath`, code-point slicing so astral
  characters never split), and wrapped with `break-all` so a long
  path cannot overflow. Search and hash are excluded: the explanation
  stays about the path and cannot echo a query typed elsewhere.
- **Title and heading.** `document.title` effect: capture the previous
  title, set the localised `notFound.title`, restore on unmount
  (keyed on the translated string, so a locale switch re-applies).
  Heading focus follows the settings route-change precedent
  (`useHeadingFocus` from `settings/useSettleFocus.ts`, reused not
  copied): the sole `h1` is `tabIndex={-1}` + `outline-none` and
  receives focus on mount. The closer-precedent call, pinned: the
  landing `h1` (`ChatHero`) is non-focusable only because the
  composer's `autoFocus` owns arrival there; this view has no
  autofocus control, so heading focus is the route-change pattern
  that applies — exactly as settings sub-view `h2`s behave.
- **Auth round-trip, pinned end to end.** Unauthenticated unknown path:
  `ProtectedShell` now sees the catch-all route, diverts to `/login`
  with `from = protectedFrom(pathname, search, hash)` (F7 mechanism,
  unchanged), and after login `safeRedirectPath` returns the original
  unknown path, which now matches the in-shell catch-all and renders
  the view at its URL (with search+hash intact in the final URL after
  login — pinned by the unauthenticated E2E below; only the pathname
  is echoed). The one residual edge is F7's security rule,
  deliberately not weakened: a preserved `from` containing a literal
  space/control/backslash character is rejected by
  `safeRedirectPath` and lands on `/` instead.
- **States:** the view is static — no fetch (the module imports only
  the router, i18n and the heading-focus hook; no `api` import), no
  loading or error state of its own. Works without JS is not claimed:
  the app is an SPA and this is an in-app route state.

## Bundle

Entry chunk: 327,608 → 329,257 bytes (**+1,649**) after the full web
build; `check-bundle` passes (limit 500,000). The growth is the
not-found module, the shared heading-focus hook now also statically
reachable from the entry, and four catalogue strings per locale — no
new dependency, no lazy chunk (a synchronous dead-end render is worth
more than the ~1.6 KB saved).

## Deferrals

- **HTTP status code:** the SPA shell is served for deep links as
  before; the not-found state is in-app (client-side) per MV-06's
  acceptance. Changing static-hosting status semantics is a hosting
  concern, not this view.
- **"Did you mean" route suggestions:** no near-match logic exists in
  spec; a mistyped `/settings/modles` continues to the settings
  overview by F7's rule (pinned unchanged), and other near-misses show
  the generic view with the echoed path.
- **Illustration / status-code artwork:** MV-06 specifies a text-only
  product-owned layout (no reference layout exists); none added.

## Tests

- Unit (`test/not-found.test.tsx`, 9 tests): component renders the
  single `h1`, path explanation and both actions with hrefs `/` and
  `/search` and the pinned geometry classes (`max-w-[768px]`, `px-4`,
  `btn-primary min-h-[44px]`); heading `tabIndex={-1}` receives focus
  on mount; `document.title` set on mount and restored on unmount
  (both by navigating away via each action); German copy/title;
  `boundedNotFoundPath` at/under/over the 80-code-point limit
  including astral characters; markup-shaped path renders as inert
  text and a 200-char path is bounded in the view. Real-`App` routing:
  authenticated unknown path renders the view **inside the mounted
  shell** (`app-bar`/`app-drawer` present) with the requested pathname
  in the explanation (URL unchanged, no redirect);
  `/settings/bogus` still lands on the settings overview with no
  not-found view (F7 pin intact through the real route tree);
  unauthenticated `/no-such-page?from=roundtrip#part` diverts to
  login and returns to the not-found view at the original path after
  submit. Neighbour suites pass unmodified
  (`settings-subviews`, `login`, `landing-suggestions`, `app-shell`,
  `i18n.test`: 53 tests).
- E2E (`e2e/not-found.spec.ts`, 4 tests, fake backend): at 390 px the
  unknown deep link shows the view at its unchanged URL, heading
  focused, `document.title` "Page not found", shell visible, no
  horizontal overflow, and the primary lands on `/` (composer visible,
  title restored to "OpenChat"); at 1280 px the same with the
  secondary landing on `/search`; logged-out deep link
  (`/no-such-page?from=roundtrip#part`) diverts to `/login` and returns
  to the not-found view after login with pathname+search+hash intact
  in the final URL; a 200-character unknown path at 390 px shows the
  bounded echo (ellipsis, no 81st character) with no horizontal
  overflow and no redirect.
- Gates run: web typecheck (`tsc --noEmit`), `lint-i18n` ("2 catalogs
  in parity (1116 messages)", "no literal UI strings" — was 1112,
  +4 keys), full web build + bundle check (entry delta above),
  long-file count 0. Ratchet test-count baseline 2690 → 2703
  (+9 unit, +4 E2E; the 2690 base already included a one-test sync
  the tool applied for F9's last fix, whose committed baseline had
  lagged at 2689).
