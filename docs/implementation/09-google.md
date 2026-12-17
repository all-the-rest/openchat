# 09 — Google connect: Gmail + Calendar (operator runbook)

**Status:** OpenChat side implemented for issue #87 (port surface `unsupported`-gated,
BFF proxy + callback, `/apps` connect card, host-owned rows, this runbook).
The upstream half (Gmail/Calendar MCP sidecars, OAuth endpoints, token store,
CLI fallback) now also belongs to this OpenChat repo: it was migrated from
`hans#82`-`hans#86` to issue #106 (owner decision 2026-12-17). Until #106
answers the port, the connect card is absent and Gmail/Calendar tools do not
exist. The Hans-route-specific flow below is the earlier contract and is
rewritten by #106; the OpenChat UI and security rules stay.

**Owner rule.** All Google OAuth logic, token storage and sidecar code
belongs to this OpenChat repo (#106, migrated from the Hans repo). Hans
issues are only created for real Hans fixes. This repo ships the
`ChatBackend` port surface, the BFF proxy/callback, the `/apps` UI,
host-owned inventory rows, the Google service, and this operator
documentation. Tokens never touch the BFF or the browser at any point.

## What ships where

| Piece | Repo | State |
| --- | --- | --- |
| `googleStatus` / `googleLoginUrl` / `exchangeGoogleCallback` / `disconnectGoogle` port methods | OpenChat `packages/opencode` | yes — Hans adapter wired, live adapter `unsupported`, fake drives all states |
| BFF `GET /api/auth/google/status`, `POST .../login-url`, `POST .../disconnect` | OpenChat `apps/server/src/google.ts` | yes |
| BFF callback `GET /api/auth/google/callback` (code+state forward, state-cookie binding) | OpenChat | yes |
| Connect card in `/apps` (five states, confirm dialog, scope labels en/de) | OpenChat `apps/web/src/apps/GoogleConnectCard.tsx` | yes |
| Host-owned `gmail-mcp` / `calendar-mcp` rows when inventory reports them | OpenChat | yes (rows appear only when Hans reports them) |
| Gmail MCP sidecar (`gmail.modify`) | OpenChat #106 (migrated from `hans#82`) | **to build** |
| Calendar MCP sidecar (`calendar.events`, `calendar.calendarlist.readonly`) | OpenChat #106 (migrated from `hans#83`) | **to build** |
| Encrypted token store (AES-256-GCM, `0600`) + internal token route | OpenChat #106 (migrated from `hans#84`) | **to build** |
| OAuth endpoints (`login-url`, `callback`, `status`, `disconnect`) | OpenChat #106 (migrated from `hans#85`) | **to build** |
| CLI fallback consent script (Desktop client, loopback) | OpenChat #106 (migrated from `hans#86`) | **to build** |

Until the Hans rows land, a Hans deployment answers `501 unsupported` on
the Google routes and the card simply does not render — the same posture
as the `/apps` tools toggle on the live backend. Nothing here is a dead
button.

## Flow

> Historical contract: the Hans-side routes below move into the OpenChat
> Google service under #106. The browser-facing BFF routes, the state-cookie
> binding and the fixed error codes stay as documented.

```
browser ──connect──▶ BFF POST /api/auth/google/login-url
                       │  port.googleLoginUrl() ──▶ Hans POST /api/google/login-url
                       │  Hans builds the Google URL (state + PKCE, verifier
                       │  Hans-side, 10-min TTL, single-use); BFF allowlists
                       │  host + redirect_uri, sets oc_google_state=sha256(state)
browser ◀──redirect── {url} returned verbatim, browser leaves for Google
Google  ──code+state─▶ BFF GET /api/auth/google/callback   (session rides along; no session → 302 /login?from=<callback>, cookie kept)
                       │  BFF checks cookie binding (constant-time), clears cookie
                       │  port.exchangeGoogleCallback({code, state}) ──▶ Hans
browser ◀──302─────── /apps?google=connected | ?google=error&code=<fixed>
Google sidecars ──internal bearer──▶ Google service token route ──▶ short-lived access token
Google service ──refresh/revoke──▶ Google token endpoint   (refresh tokens never leave it)
```

Security shape, in short:

- The BFF callback accepts **only** `code`, `state` and Google's `error`
  parameter (bounded lengths), forwards exactly `{code, state}` to Hans,
  and redirects to a fixed `/apps` outcome. Upstream text never crosses;
  every failure is one fixed code (`denied`, `invalid`, `state_mismatch`,
  `unsupported`, `unavailable`).
- Login CSRF binding: login-url stores `sha256(state)` — never the state
  itself — in a path-scoped (`/api/auth/google/callback`), `HttpOnly`,
  `SameSite=Lax`, 10-minute cookie (`Secure` when `COOKIE_SECURE=1`). The
  callback compares hashes in constant time and clears the cookie on
  **every outcome it handles** (a throttled attempt included), so a
  callback replayed from another browser (or with a forged state) is
  refused before anything is forwarded. One pre-handler path deliberately
  does **not** clear it: in session mode an unauthenticated `GET` callback
  (session expired mid-flow) bounces `302` to
  `/login?from=<callback path+query>` before the handler runs. Signing
  back in then returns by **full document navigation** (`location.assign`)
  when — and only when — the validated `from` pathname is exactly
  `/api/auth/google/callback`: the callback is a BFF endpoint with no SPA
  route, so a client-side router navigate would land on the not-found
  view and the exchange would never fire. The full navigation reaches the
  handler, which exchanges while code/state and the hash-only cookie
  (600 s) are valid and clears the cookie; every other validated return
  target keeps the router navigate. The node adapter exempts that
  body-less GET from its pre-buffer gate so this middleware bounce is
  the single bounce site. In basic mode the `401` challenge is kept
  instead — the browser prompt re-presents the same URL with
  credentials. `SameSite=Lax` sends the session cookie on Google's
  top-level redirect.
- The login URL is allowlisted by the BFF before the browser is sent
  anywhere: `https://accounts.google.com/o/oauth2/v2/auth…` (Hans), with
  a `redirect_uri` present exactly once, no userinfo/query/fragment, and
  an origin equal to the request origin derived at the BFF
  (`X-Forwarded-Proto`/`-Host` honored only under `TRUST_PROXY=1`) with
  pathname exactly `/api/auth/google/callback`; or the same-origin
  callback path (**fake backend only** — `BACKEND_MODE=fake`; a relative
  URL under hans/live is rejected). `client_id` is not checked by the
  BFF (Hans env + Google's registry own it). Anything else is a fixed
  502 — a host bug cannot turn the BFF into an open redirect.
- Budgets: login-url/disconnect 10 per address per 60 s; callback
  attempts that reach the handler 20 per 60 s (every handled attempt
  counts, like the apps actions — the unauthenticated login bounce
  answers before the handler and is not counted here). A throttled
  callback answers `429` (not a redirect) and still clears the cookie.
- Audit: connect/disconnect and handled callback outcomes log one fixed
  line (`google oauth result=<word>`; a throttled callback logs
  `result=throttled`; the login bounce decides no outcome and logs
  nothing) — no code, state, account or content.
- The apps snapshot cache is invalidated on connect/disconnect so the
  `/apps` rows re-read the host's truth.

## Port and BFF contract

Port (`packages/opencode/src/index.ts`, types in `packages/contracts/src/apps.ts`):

| Port method | Host route (migrated from hans#85 to #106) | Notes |
| --- | --- | --- |
| `googleStatus()` | `GET /api/google/status` | `{state, account, scopes}`; scopes normalized to short names; unknown state word → `unavailable` |
| `googleLoginUrl()` | `POST /api/google/login-url` `{}` | `{url}` verbatim; shape-validated, never sanitized or logged |
| `exchangeGoogleCallback({code, state})` | `POST /api/google/callback` | Exactly those two keys are sent |
| `disconnectGoogle()` | `POST /api/google/disconnect` `{}` | Revoke + delete host-side |

Host login-url `state` requirement (migrated from the hans#85 contract):
`state` MUST be ≥128-bit CSPRNG output, single-use, with a ≤10-minute TTL.
The BFF only shape-checks the state it sees (8–256 chars, no controls) and
cookie-binds its hash — it cannot verify entropy, so a weak or reusable
state is a host-side defect.

Host `404`/`403`/`501` on any of these maps to `unsupported` citing #106;
other host failures are genericized (a Google error body could quote the
callback code). The live (OpenCode) adapter answers `unsupported` for all
four: the pinned client has no Google surface.

BFF routes (all behind the session guard; the callback's unauthenticated
bounce below is the one pre-handler response):

| Route | Behaviour |
| --- | --- |
| `GET /api/auth/google/status` | `GoogleStatus` JSON, `no-store`; `501` when unsupported (card hides) |
| `POST /api/auth/google/login-url` | `{url}` + state-binding cookie; foreign/state-less URL, bad/absent `redirect_uri`, or a relative URL outside fake mode → fixed `502 google_unavailable` |
| `GET /api/auth/google/callback` | `302` to `/apps?google=connected` or `?google=error&code=<fixed>`; `Referrer-Policy: no-referrer`; unauthenticated session-mode `GET` instead bounces `302` to `/login?from=<callback path+query>` with the binding cookie kept; basic mode keeps the `401` challenge |
| `POST /api/auth/google/disconnect` | `{ok:true}`; invalidates the apps snapshot |
| State envelope (login-url → callback) | The BFF requires the Hans `state` to be 8–256 chars with no whitespace/control chars; values outside → fixed `502 google_unavailable` at login-url (no cookie set, no redirect to Google) |

Card states (`GoogleConnectCard`): before the first status fetch settles the
card renders nothing (no shell/spinner, so unsupported hosts never flash it);
then `disconnected` (Connect) → `connecting`
(URL fetch in flight; the browser then leaves for Google) → `connected`
(account label + localized scope labels; unknown scopes render as their
bounded identifier) → `needs_auth` (Reconnect — Hans maps a dead refresh
token's `invalid_grant` here; reconnect re-runs consent with
`prompt=consent`) → `disconnected` after revoke (the confirm dialog says
what happens: revoke at Google **and** delete stored tokens).

"Open agent chat" deep link: **deliberately omitted.** Locked decision 1
wants the card to deep-link to the always-on agent conversation (#69), but
no dedicated agent-chat route exists yet, and linking the landing page
under that label would mislabel it. Add the link (and its i18n) when #69
lands its surface.

## Google Cloud Console — exact clicks

Do this once, with the owner's Google account, before first connect.
Everything is on the **host**; no value below is ever committed.

1. **Project.** console.cloud.google.com → project picker → New Project
   (e.g. `openchat-google`), or reuse an existing personal project.
2. **Enable the APIs.** APIs & Services → Library → search
   **Gmail API** → Enable; search **Google Calendar API** → Enable.
3. **OAuth consent screen.** APIs & Services → OAuth consent screen:
   - User type: **External** (personal account; no Workspace).
   - App name/user support email/developer contact: the owner address.
   - Scopes: add exactly the least-privilege three (paste instead of
     picking where Google offers paste):
     `https://www.googleapis.com/auth/gmail.modify`,
     `https://www.googleapis.com/auth/calendar.events`,
     `https://www.googleapis.com/auth/calendar.calendarlist.readonly`.
   - Test users: add the owner's own Google address.
   - **Publish app** (move from *Testing* to *In production*). This step
     matters: refresh tokens issued in Testing mode expire after **7 days**,
     which would force a reconnect every week. Published + owner-as-test-user
     keeps long-lived refresh tokens for this single-owner app. Google may
     show an "unverified app" warning at sign-in because the app is not
     verified for other users; for this single-owner deployment that
     warning is **accepted** — you sign in with the owner/test-user account
     only, never with other people's accounts.
4. **Web client (primary).** APIs & Services → Credentials → Create
   Credentials → OAuth client ID → Application type **Web application**.
   Authorized redirect URIs: add **exactly one**:
   `https://<your-chat-domain>/api/auth/google/callback`
   (the BFF path on the public origin; the same value goes into
   `GOOGLE_REDIRECT_URI`). Create, then copy Client ID and Client Secret
   into the OpenChat Google service environment on the host
   (`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` — server-side only, see the
   env table).
5. **Desktop client (CLI fallback).** Create Credentials → OAuth client ID
   → **Desktop app**. No redirect URI is configured for Desktop clients
   (the fallback script uses loopback). Copy its ID/secret into
   `GOOGLE_DESKTOP_CLIENT_ID` / `GOOGLE_DESKTOP_CLIENT_SECRET` on the host.
   Only needed when no public callback domain exists (see CLI fallback).

There is no app-verification step to complete for single-owner use, and no
other account may be signed in through this consent screen.

## Environment (Google service, #106)

The BFF reads none of these directly. They are documented in the root
`.env.example` as placeholders and take effect in the OpenChat Google service
once #106 lands:

| Variable | Meaning |
| --- | --- |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | Web OAuth client (step 4 above) |
| `GOOGLE_DESKTOP_CLIENT_ID` / `GOOGLE_DESKTOP_CLIENT_SECRET` | Desktop client for the CLI fallback (migrated from `hans#86`) |
| `GOOGLE_REDIRECT_URI` | `https://<domain>/api/auth/google/callback` — must match the Web client exactly |
| `GOOGLE_TOKEN_KEY` | Token-store encryption key: 32 random bytes, base64 (`openssl rand -base64 32` on the host). Never printed or committed |
| `GOOGLE_TOKEN_FILE` | Encrypted token file in the OpenChat data volume (mode `0600`, atomic write); empty = service default |
| `GMAIL_ALLOW_DIRECT_SEND` | Keep `false`: sends draft or asks approval (approval gates), never direct-send |
| `GOOGLE_DEFAULT_TIMEZONE` | Fallback for calendar inputs without an offset (default `Europe/Vienna`); explicit ISO offsets always win |

## Compose shape (documented, deliberately not added)

**Adjudication:** `gmail-mcp`/`calendar-mcp` services are **not** in
`compose.hans.yaml` yet. Their images do not exist (#106 owns them, migrated
from `hans#82`/`hans#83`); adding services with nonexistent images would
break every hans-profile deploy. When #106 builds the sidecars, the
definitions land in `compose.hans.yaml` (single source for ports) following
this shape (ports are the proposal: `8801` artifact-tool and `8802`
memory-tool are taken):

```yaml
  gmail-mcp:            # #106 (migrated from hans#82) — not yet in compose.hans.yaml
    profiles: [hans]
    image: <hans-published-gmail-sidecar-image>   # pinned by Hans, like HANS_IMAGE
    expose: ["8803"]                              # internal only, no published port
    environment:
      OPENCHAT_MCP_HTTP_TOKEN: ${GMAIL_MCP_TOKEN:?…}   # Hans→sidecar bearer
      HANS_INTERNAL_TOKEN: ${HANS_GOOGLE_INTERNAL_TOKEN:?…}  # sidecar→Hans token route
      GOOGLE_DEFAULT_TIMEZONE: ${GOOGLE_DEFAULT_TIMEZONE:-Europe/Vienna}
      GMAIL_ALLOW_DIRECT_SEND: "false"
    networks: [backend]   # see network note below

  calendar-mcp:         # #106 (migrated from hans#83) — same shape, expose ["8804"]
    …
    networks: [backend]
```

Network adjudication: unlike the artifact/memory sidecars (which sit only
on the egress-less internal `sidecars` network and call only the BFF), the
Google sidecars must reach `googleapis.com` **and** the Hans internal
token route. They therefore belong on the internal `backend` network (no
`edge` membership, no published ports) as locked decision 2 states, with
the Hans→sidecar bearer as their inbound protection. Hans reaches them at
`http://gmail-mcp:8803/mcp` and `http://calendar-mcp:8804/mcp`; the URLs
are seeded into `hans.json` by the seed-config pattern (`0600`, no secret
printed), after which the rows appear in `/apps` as host-owned (owner
note, no Remove/Edit) because Hans reports them without `managedBy: "api"`.
The `/apps` UI additionally reserves the two names by name, so they stay
host-owned even if a host ever reported `managedBy: "api"` for them.
Create refuses them too — the web form's
mirror validation (fixed `apps.add.nameReserved` en/de message), the BFF
contracts schema (`GOOGLE_SIDECAR_NAMES`), and the fake backend — so no
permanently non-removable user "zombie" row can be created under a reserved
name through those seams. (A row a host operator configures directly on
Hans under one of these names is simply the host-owned sidecar row itself.)
Fake-only corollary: the fake control `setGoogleSidecars(false)` drops only
the exact seeded row objects it inserted (tracked by identity), never a
same-named row of another origin.

## First connect (once #106 lands)

1. Open `/apps` on the chat origin — the Google card shows **Not connected**.
2. **Connect Google** → the browser leaves for Google (service-built URL) →
   sign in with the owner account added as test user → grant the three
   scopes → Google redirects to `https://<domain>/api/auth/google/callback`
   → you land back on `/apps` **connected**, with your account address and
   the three permission labels.
3. Ask the agent to search your mail (Gmail tools); writes (`send_email`,
   calendar creates with attendees) follow the permission gates.
4. **Disconnect Google** (confirmation dialog) revokes the grant at Google
   and deletes the stored tokens; the card returns to **Not connected**.
   If Google later reports the refresh token dead (`invalid_grant`), the
   card shows **Reconnect needed** instead — reconnect re-runs consent.

## CLI fallback (no public callback domain)

For a host reachable only over a private network/tunnel, the first consent
can run without the public callback: the Google service's CLI script
(migrated from `hans#86`, Desktop client, loopback redirect on the owner's
machine) completes
consent locally and transfers the refresh token to the server over the
internal channel — never through the BFF or a browser. The domain callback
above stays the primary path; the fallback exists so a tunnel-only setup
is not blocked. Exact commands ship with the script.

## Manual test checklist

With MCP Inspector or curl against the sidecars/Hans internal routes
(operator-run, host only — never through the public origin):

1. Connect (card) → status shows `connected`, your account, three scopes.
2. `search_emails` for a known subject → compact metadata only.
3. `create_draft` → draft exists in Gmail.
4. `send_email` with direct send off → approval asked / draft created,
   nothing sent without approval.
5. `create_event` with a popup reminder (`useDefault: false`) → event
   with reminder override; `send_updates` defaults to `none`.
6. `update_event` (patch) changing only the description → attendees and
   reminders survive untouched.
7. `delete_event` → event gone.
8. Disconnect in `/apps` → status `disconnected`; sidecar tool calls now
   fail closed with the fixed needs-auth signal, no token text anywhere.

## Troubleshooting

| Symptom | Likely cause → check |
| --- | --- |
| No Google card in `/apps` | Honest absence: live backend (always), or the Google service without OAuth routes yet (#106, 501). Check `GET /api/auth/google/status` as the owner. |
| Card says status could not be loaded + Retry | Transient host failure (502). Retry; the server list is unaffected. |
| Redirect lands with `code=denied` | Consent declined/cancelled at Google, or the `error` param was tampered — reconnect. |
| Redirect lands with `code=state_mismatch` | The binding cookie was cleared/expired (10 min), or a different browser finished the flow. Reconnect from `/apps` in the same browser. |
| Session bounces to `/login` on the callback (or raw `401` in basic mode) | The OpenChat session expired mid-flow. Session mode: the auth middleware answers the unauthenticated `GET` callback with a `302` to `/login?from=<callback path+query>` before the handler runs, and deliberately leaves the hash-only binding cookie (600 s) in place — after signing in, the app returns by full document navigation (`location.assign` — exact callback pathname only, since the SPA has no callback route) to the preserved `from`, so the handler exchange can still complete while code/state/cookie remain valid; past those windows the re-hit lands on the `state_mismatch`/`invalid` rows above, so reconnect from `/apps`. Basic mode: no bounce — the `401` challenge re-presents the same URL after credentials. Either way nothing is forwarded before authentication. |
| Redirect lands with `code=invalid` | Code/state rejected single-use (replay, expired login URL). Reconnect; never reuse a callback URL. |
| **Reconnect needed** soon after connecting | Consent still in *Testing* mode (7-day refresh-token expiry) — publish the app (Console step 3). Or the grant was revoked at Google; reconnect re-runs consent. |
| Sidecar rows absent in `/apps` | Hans inventory does not report them yet (sidecars not seeded/running); rows appear only from host inventory, never from a browser guess. |
| Connected but tools do nothing | Sidecars down or Google not connected — check the card state first, then the Hans inventory rows' status. |

## Known gaps (honest list)

1. **#106 pending.** Sidecars, token store, OAuth endpoints and the CLI
   script were migrated from `hans#82`–`hans#86` to #106; until they land the
   card is absent on Hans and this runbook's Console/env steps prepare a
   connection that cannot complete yet. The fake backend exercises every UI state and the
   full BFF callback round trip without a Google account.
2. **Live backend.** OpenCode has no Google surface; all four port methods
   answer `unsupported` there by design.
3. **No agent-chat deep link.** Omitted until an agent conversation route
   exists (#69); see the flow section.
4. **Single account.** One owner Google account per deployment (locked);
   multi-account/multi-user Google login is out of scope.
5. **Manual checklist is operator-run.** The connect→search→draft→
   approve/send→event→patch→delete walk needs the real sidecars; CI covers
   the OpenChat half against the fake (unit + `apps.spec.ts` E2E).
6. **Parallel-replay residual (host single-use is the wall).** Two parallel
   authenticated callbacks carrying the same code+state can both pass the
   BFF cookie check (the check is not atomic consumption); the residual
   relies entirely on the host consuming the pair **single-use** - a #106
   requirement, pinned in its tests. The second exchange is refused
   host-side (`invalid`).
7. **State entropy is host-side.** The BFF shape-checks `state`
   (length/characters) and cookie-binds its hash, but cannot verify
   entropy: the Google service (#106) must mint ≥128-bit CSPRNG state,
   single-use, ≤10-minute TTL (contract table above).
8. **Callback URL retention.** `code`+`state` ride the callback query (and
   the login bounce's `from` value): they persist in browser history and
   may appear in reverse-proxy access logs (owner-only in this
   deployment). Automatic single-use consumption bounds the *usable*
   exposure: the bounce flow's post-login full navigation re-hits the
   callback at once and the handler consumes the pair then (an abandoned
   flow's pair dies with the host-side expiry), and a replayed pair is
   refused `invalid` host-side — but the URLs themselves stay in history
   and any access log regardless. BFF audit lines never log them and
   redirects carry `Referrer-Policy: no-referrer`.

## Tests (OpenChat half)

- `packages/opencode`: Hans adapter mapping (status field-picking incl.
  host-side token extras dropped, scope normalization, needs_auth
  passthrough, 404/403/501→`unsupported` (#106), callback body keys exactly
  `{code, state}`, genericized failures), fake state machine
  (single-use exchange, disconnect), live `unsupported` (`hans-google.test.ts`).
- `apps/server`: status shapes + 501 vocabulary, login-url allowlist
  (host/path, `redirect_uri` origin incl. forwarded-proto derivation,
  fake-only relative URL) + cookie hash (never the state; SameSite/
  Max-Age/Secure-when-configured pins), callback forwards only
  `{code, state}` (spy-asserted key set), denied (incl. error+code)/
  invalid (incl. oversize code)/state_mismatch/replay redirects,
  unauthenticated bounce to `/login?from=…` with the cookie kept, its
  `Cache-Control: no-store`/`Referrer-Policy: no-referrer` headers and a
  successful post-login re-hit exchange (middleware and node-adapter
  pins; basic mode keeps its 401 challenge; an unauthenticated POST
  callback answers the JSON 401, never the bounce), `redirect_uri`
  duplicate/query/fragment/trailing-slash refusals, throttle, disconnect round
  trip, audit lines carry outcome words only (`google.test.ts`,
  `google-security.test.ts`, `node-adapter.test.ts`).
- `apps/web`: five card states incl. connecting and post-revoke
  disconnected, Hans URL used verbatim, disconnect confirm + focus,
  capability-off absence incl. no card DOM while the first status is
  pending, host-owned sidecar rows (owner note, no Remove,
  owner field ignored), callback outcome notices, login `from`
  return target (router state and query bounce forms; exact-callback
  full navigation via `location.assign` vs router navigate for every
  other target, at both the login submit and the authenticated
  `/login` return), German copy spot
  check (`apps-google.test.tsx`, `apps-google-pending.test.tsx`,
  `apps-setup.test.tsx` reserved-name create, `login.test.tsx`).
- E2E (`apps.spec.ts`, fake): connect → connected → disconnect walk
  through the real callback, needs_auth reconnect entry + sidecar rows
  via the fake-control seed, expired-session bounce → sign-in →
  full-navigation re-hit → connected with the pair scrubbed from the
  final URL, one-time pair absent from settled page/URL.
