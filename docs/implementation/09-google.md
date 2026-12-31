# 09 — Google connect: Gmail + Calendar (operator runbook)

**Status:** OpenChat side implemented for issue #87 (port surface
`unsupported`-gated, BFF proxy + callback, `/apps` connect card, host-owned
rows, this runbook). The Google half now also belongs to this OpenChat repo:
it was migrated from `hans#82`-`hans#86` to issue #106 (owner decision
2026-12-17). Slice A (#106) ships the `google-service` connect plumbing:
the encrypted token store, OAuth state/PKCE endpoints, the BFF service
client and the deployment skeleton. Slice B (#106) ships the Gmail and
Calendar MCP tools on the service's second listener (8806). Slice C (#106)
ships the CLI consent/import fallback: the owner-machine consent script,
the single-use import token and `POST /internal/google/import`.
Architecture: `docs/architecture/09-google.md`.

**Owner rule.** All Google OAuth logic, token storage and sidecar code
belongs to this OpenChat repo (#106, migrated from the Hans repo). Hans
issues are only created for real Hans fixes. This repo ships the
`ChatBackend` port surface, the BFF proxy/callback, the `/apps` UI,
host-owned inventory rows, the Google service, and this operator
documentation. Tokens never touch the BFF or the browser at any point.

## What ships where

| Piece | Repo | State |
| --- | --- | --- |
| `googleStatus` / `googleLoginUrl({redirectUri?})` / `exchangeGoogleCallback` / `disconnectGoogle` port methods | OpenChat `packages/opencode` | yes — Hans adapter wired, fake drives all states; the BFF prefers the Google service client when configured |
| BFF `GET /api/auth/google/status`, `POST .../login-url`, `POST .../disconnect` | OpenChat `apps/server/src/google.ts` | yes |
| BFF callback `GET /api/auth/google/callback` (code+state forward, state-cookie binding) | OpenChat | yes |
| Connect card in `/apps` (six states incl. the `not_configured` admin setup guide (#288), confirm dialog, scope labels en/de) | OpenChat `apps/web/src/apps/GoogleConnectCard.tsx` | yes |
| Host-owned `gmail-mcp` / `calendar-mcp` (seeded as `openchat-gmail` / `openchat-calendar`) rows when inventory reports them | OpenChat | yes (rows appear only when Hans reports them) |
| Gmail MCP tools (`gmail.modify`) | OpenChat #106 (migrated from `hans#82`) | yes (slice B) |
| Calendar MCP tools (`calendar.events`, `calendar.calendarlist.readonly`) | OpenChat #106 (migrated from `hans#83`) | yes (slice B) |
| Encrypted token store (AES-256-GCM, `0600`) | OpenChat `apps/google-service` | **yes (slice A)**; no access-token HTTP route in v1 (the `TokenSource` module is the boundary) |
| OAuth endpoints (`login-url`, `callback`, `status`, `disconnect`) | OpenChat `apps/google-service` | **yes (slice A, `/internal/google/*`)** |
| CLI fallback consent script (Desktop client, loopback) | OpenChat `apps/google-service/src/cli` (migrated from `hans#86`) | **yes (slice C)** |
| Import endpoint (`POST /internal/google/import`, single-use token) | OpenChat `apps/google-service` | **yes (slice C)** |

A host without any Google port answers `501 unsupported` and the card simply
does not render — the same posture as the `/apps` tools toggle on the live
backend; non-admins never see the card either (the routes are admin-only).
Nothing here is a dead button. With the Google service configured the card
renders and the connect/disconnect flow works; the Gmail and Calendar tools
are served by the same process on its MCP listener (8806) once Hans is
seeded with their URLs.

**Not configured yet (#288).** When the instance has no Web OAuth client —
the service boots degraded with status `not_configured` (a half client pair
still refuses to boot), or the Hans backend has no Google surface and no
service is wired (`GOOGLE_SERVICE_URL` unset) — the BFF answers
`not_configured` and `/apps` shows the admin setup guide (the Console steps
below, condensed, plus a Check-again action) instead of no card at all.
The Gmail/Calendar rows then read as needing auth, because Hans reports
their MCP *transport*, not the Google grant; their tools are withheld in
the UI until Google is signed in.

## Flow

```
browser ──connect──▶ BFF POST /api/auth/google/login-url
                       │  port.googleLoginUrl({redirectUri}) ──▶ google-service POST /internal/google/login-url
                       │  service builds the Google URL (state + PKCE, verifier
                       │  service-side, 10-min TTL, single-use); BFF allowlists
                       │  host + redirect_uri, sets oc_google_state=sha256(state)
browser ◀──redirect── {url} returned verbatim, browser leaves for Google
Google  ──code+state─▶ BFF GET /api/auth/google/callback   (session rides along; no session → 302 /login?from=<callback>, cookie kept)
                       │  BFF checks cookie binding (constant-time), clears cookie
                       │  port.exchangeGoogleCallback({code, state}) ──▶ google-service
browser ◀──302─────── /apps?google=connected | ?google=error&code=<fixed>
google-service ──refresh/revoke──▶ Google token endpoint   (refresh tokens never leave it)
```

Security shape, in short:

- The BFF callback accepts **only** `code`, `state` and Google's `error`
  parameter (bounded lengths), forwards exactly `{code, state}` to the
  Google service (or the backend's own Google port when unconfigured),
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
  anywhere: `https://accounts.google.com/o/oauth2/v2/auth…` (service), with
  a `redirect_uri` present exactly once, no userinfo/query/fragment, and
  an origin equal to the request origin derived at the BFF
  (`X-Forwarded-Proto`/`-Host` honored only under `TRUST_PROXY=1`) with
  pathname exactly `/api/auth/google/callback`; or the same-origin
  callback path (**fake backend only** — `BACKEND_MODE=fake`; a relative
  URL under hans/live is rejected). `client_id` is not checked by the
  BFF (service env + Google's registry own it). Anything else is a fixed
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

Port (`packages/opencode/src/index.ts`, types in `packages/contracts/src/google.ts`):

| Port method | Google service route (#106) | Notes |
| --- | --- | --- |
| `googleStatus()` | `GET /internal/google/status` | `{state, account, scopes, recovery?, configuration?}`; scopes normalized to short names; `configuration.missingClient` is `web` or `desktop`; unknown state word → `unavailable` |
| `googleLoginUrl({redirectUri?})` | `POST /internal/google/login-url` | `{url}` verbatim; the BFF passes `origin + /api/auth/google/callback`; shape-validated, never sanitized or logged |
| `exchangeGoogleCallback({code, state})` | `POST /internal/google/callback` | Exactly those two keys are sent |
| `disconnectGoogle()` | `POST /internal/google/disconnect` | Revoke + delete service-side |

The Hans adapter keeps its own `/api/google/*` routes and accepts/ignores the
`redirectUri` option (Hans builds the URL itself); the fake ignores it too.
When `GOOGLE_SERVICE_URL` + `GOOGLE_INTERNAL_TOKEN` are set, the BFF routes
through `GoogleServiceClient` instead of the backend.

Host login-url `state` requirement (unchanged contract, now service-side):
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
| `GET /api/auth/google/status` | `GoogleStatus` JSON, `no-store`; `501` when unsupported (card hides); on the Hans backend an `unsupported` port answer synthesizes `not_configured` (#288) |
| `POST /api/auth/google/login-url` | `{url}` + state-binding cookie; foreign/state-less URL, bad/absent `redirect_uri`, or a relative URL outside fake mode → fixed `502 google_unavailable` |
| `GET /api/auth/google/callback` | `302` to `/apps?google=connected` or `?google=error&code=<fixed>`; `Referrer-Policy: no-referrer`; unauthenticated session-mode `GET` instead bounces `302` to `/login?from=<callback path+query>` with the binding cookie kept; basic mode keeps the `401` challenge |
| `POST /api/auth/google/disconnect` | `{ok:true}`; invalidates the apps snapshot |
| State envelope (login-url → callback) | The BFF requires the service `state` to be 8–256 chars with no whitespace/control chars; values outside → fixed `502 google_unavailable` at login-url (no cookie set, no redirect to Google) |

Card states (`GoogleConnectCard`): before the first status fetch settles the
card renders nothing (no shell/spinner, so unsupported hosts never flash it);
then `not_configured` (the Web client shows the admin setup guide; a missing
Desktop client instead shows a targeted host-configuration message and
Check-again action, never the unrelated Web guide) →
`disconnected` (Connect) → `connecting`
(URL fetch in flight; the browser then leaves for Google) → `connected`
(account label + localized scope labels; unknown scopes render as their
bounded identifier) → `needs_auth` (Reconnect — the service maps a dead refresh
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
   Authorized redirect URIs: add **exactly one**,
   `https://<your-chat-domain>/api/auth/google/callback`, and list that
   origin in `GOOGLE_ALLOWED_ORIGINS`. Create, then copy Client ID and
   Client Secret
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

The Google service reads these; the BFF reads only `GOOGLE_SERVICE_URL` and
`GOOGLE_INTERNAL_TOKEN` to reach it. They are documented in the root
`.env.example` and in `deploy/env.example`:

| Variable | Meaning |
| --- | --- |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | Web OAuth client (step 4 above); both empty = service boots `not_configured` and `/apps` shows the setup guide (#288), a half pair still refuses to boot |
| `GOOGLE_CLIENT_FILE` | Optional 0600 JSON client file on `google-data` instead of the pair above (never both) |
| `GOOGLE_DESKTOP_CLIENT_ID` / `GOOGLE_DESKTOP_CLIENT_SECRET` | Desktop client (step 5). Used twice: by `google-consent` on the owner machine to mint the grant, and by the service to refresh it (a refresh token only works with the client that minted it). Without the pair an import answers `not_configured` |
| `GOOGLE_IMPORT_TOKEN_FILE` | Pending single-use import token (0600 on `google-data`; empty = `import-token.json` next to the token file). Written by the running service on `google-cli mint-import-token`, consumed by the import route; invalidated on grant change or service restart |
| `GOOGLE_ALLOWED_ORIGINS` | Comma-separated exact callback origins; each must be registered in Google Console. Replaces the old single `GOOGLE_REDIRECT_URI`: the BFF derives `origin + /api/auth/google/callback` per request |
| `GOOGLE_SERVICE_URL` | BFF → service base URL (`http://google-service:8805` with the google profile); set together with the token below or neither |
| `GOOGLE_INTERNAL_TOKEN` | Shared BFF ↔ service bearer, 32+ characters |
| `GOOGLE_TOKEN_KEY` | Token-store encryption key: 32 random bytes, base64 (`openssl rand -base64 32`). Never printed or committed. `GOOGLE_TOKEN_KEY_FILE` is the 0600 file alternative (never both) |
| `GOOGLE_TOKEN_FILE` | Encrypted token file on `google-data` (mode `0600`, atomic write); empty = service default `/data/google/tokens.json` |
| `GMAIL_ALLOW_DIRECT_SEND` | Direct sending for `send_email`. Keep `false` (default): the tool then answers a fixed `send_disabled` error that points at `create_draft` and performs no Google call. Approval gates live in the host, never in the sidecar |
| `GMAIL_MCP_TOKEN` / `CALENDAR_MCP_TOKEN` | Per-path MCP bearers Hans presents to `/gmail/mcp` and `/calendar/mcp` (must differ from each other); `deploy/hans/seed-hans-mcp.py` writes the same values into `hans.json` |
| `GOOGLE_MCP_PORT` | MCP listener port of the Google service (default `8806`) |
| `GOOGLE_DEFAULT_TIMEZONE` | Fallback for calendar inputs without an offset (default `Europe/Vienna`) |

## Compose shape (implemented)

`compose.hans.yaml` runs the service with `--profile google` (in addition to
`hans`; it needs real OAuth credentials, so the plain Hans stack must not
start it):

- `google-service` joins the internal `googlenet` (members: hans, bff,
  google-service) and the non-internal `google-egress` (members:
  google-service only). No published port; egress to Google exists only on
  this one service.
- One process, two listeners: `8805` for `/internal/google/*` and
  `/healthz`, `8806` for `/gmail/mcp` and `/calendar/mcp` with per-path
  bearers `GMAIL_MCP_TOKEN`/`CALENDAR_MCP_TOKEN`.
- The dedicated `google-data` volume is mounted only in `google-service`
  (`GOOGLE_TOKEN_FILE`, `GOOGLE_CLIENT_FILE` at 0600). The BFF, Hans and the
  other sidecars never mount it; `GOOGLE_TOKEN_KEY` stays env or a 0600 file.
- Hardened like its siblings: `read_only`, `/tmp` tmpfs, `no-new-privileges`,
  memory/CPU/pids caps, unprivileged `node` user.

Hans registers the MCP paths by URL in `hans.json` (seed), not as per-user
processes inside Hans (owner decision 2026-12-17; per-user principal
assertion remains #97). After seeding, the rows appear in `/apps` as
host-owned (owner note, no Remove/Edit) because Hans reports them without
`managedBy: "api"`.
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

## MCP tools (slice B)

One listener on `8806`, two JSON-RPC paths, each with its own bearer:
`/gmail/mcp` (`GMAIL_MCP_TOKEN`) and `/calendar/mcp` (`CALENDAR_MCP_TOKEN`).
A bearer of one path is rejected on the other; `/healthz` is unauthenticated
like the other sidecars. Both speak the same stateless subset as the
artifact/memory/documents sidecars (`initialize`, `ping`, `tools/list`,
`tools/call`) over the shared `packages/mcp-http` transport with a per-path
`path` option.

Gmail (`gmail.modify`):

| Tool | Behaviour |
| --- | --- |
| `search_emails` | Gmail query syntax; compact metadata (id, threadId, from, to, subject, date), 1–50 results, never a body |
| `get_email` | One message as Markdown; text preferred, HTML reduced to text, 20000-char truncation, attachments by name/type/size only (never data) |
| `create_draft` | RFC 2822 plain-text draft; no send |
| `send_email` | Direct send only with `GMAIL_ALLOW_DIRECT_SEND=true`; otherwise a fixed `send_disabled` pointing at `create_draft`, no Google call |
| `modify_email_labels` | Add/remove labels; TRASH/DRAFT/SENT refused |
| `trash_email` | Gmail trash only; permanent delete is never exposed |

Calendar (`calendar.events`, `calendar.calendarlist.readonly`):

| Tool | Behaviour |
| --- | --- |
| `list_calendars` | Bounded display fields (id, summary, primary, timeZone, accessRole) |
| `list_events` | Required RFC 3339 range (explicit offset, at most 366 days, maxResults ≤ 100), `singleEvents=true`, `orderBy=startTime` |
| `create_event` | All-day date, offset date-time or naive date-time (default zone); reminders `useDefault:false`; `sendUpdates` default `none`; attendees validated |
| `update_event` | `events.patch` only, with the provided keys; unspecified fields survive |
| `delete_event` | Exactly one event; `sendUpdates` default `none` |

Every tool validates its arguments completely before it asks the token
source, so a bad call never reaches Google. Results never carry a token,
upstream error text or attachment bytes; failures are fixed codes
(`invalid_request`, `needs_auth`, `not_found`, `unavailable`, `throttled`).
MCP annotations mark send/trash/delete as destructive; the approval gate is
Hans-side and the server never claims one.

## First connect

1. Open `/apps` on the chat origin — the Google card shows **Not connected**.
2. **Connect Google** → the browser leaves for Google (service-built URL) →
   sign in with the owner account added as test user → grant the three
   scopes → Google redirects to `https://<domain>/api/auth/google/callback`
   → you land back on `/apps` **connected**, with your account address and
   the three permission labels.
3. Ask the agent to search your mail or list your calendar (Gmail/Calendar
   tools). Writes (`send_email`, calendar creates with attendees) follow the
   permission gates; direct mail sending stays off unless the owner enables
   `GMAIL_ALLOW_DIRECT_SEND`.
4. **Disconnect Google** (confirmation dialog) revokes the grant at Google
   and deletes the stored tokens; the card returns to **Not connected**.
   If Google later reports the refresh token dead (`invalid_grant`), the
   card shows **Reconnect needed** instead — reconnect re-runs consent.

## CLI fallback (no public callback domain, slice C)

For a host reachable only over a private network/tunnel, the first consent can
run without the public callback. The web callback above stays the primary
path; the fallback exists so a tunnel-only setup is not blocked.

1. **Owner machine (needs a browser):**
   `GOOGLE_DESKTOP_CLIENT_ID=… GOOGLE_DESKTOP_CLIENT_SECRET=… pnpm --filter
   @openchat/google-service consent --out google-refresh-token.json`
   (or `--client-file client_secret_*.json` with the downloaded Desktop
   client). The script listens once on a random `127.0.0.1` port (PKCE S256,
   `access_type=offline`, `prompt=consent`, constant-time single-use state),
   opens Google's consent page, exchanges the code and writes
   `google-refresh-token.json` (`0600`). It prints no token and accepts no
   token argument; `0.0.0.0`, `[::]`, `::1` and any non-loopback redirect are
   refused.
2. **Copy that file to the server** (it is a secret: `scp` over the private
   channel, then remove it locally). Both `google-refresh-token.json` and
   `client_secret_*.json` are gitignored, excluded from the deploy `rsync` and
   from the Docker build context: they stay on the owner machine until this
   manual copy, never in a release source tree or image.
3. **Inside the service container, mint the import token:**
   `docker compose --profile hans --profile google exec -T google-service
   pnpm --dir apps/google-service cli mint-import-token`
   This writes the single-use token (10-minute TTL, 0600) next to the token
   store. It prints no value.
4. **Import:**
   `docker compose --profile hans --profile google exec -T google-service
   pnpm --dir apps/google-service cli import --stdin < google-refresh-token.json`
   The CLI reads the consent JSON from stdin, posts exactly `{refreshToken}`
   to `POST /internal/google/import` with the internal bearer and the import
   token, and prints one fixed result line. The service consumes the import
   token before any Google call, refreshes the grant with the Desktop client,
   checks the three scopes, resolves the account label and stores the grant
   (single writer). A replay or an expired token answers `401`; a failed
   refresh burns the token - mint a new one.

The mint command now requires the running service and its existing internal bearer. A pending token is bound to the current grant generation and service boot, so mint again after disconnect, reconnect, service restart or upgrade from an older unbound token format. The mint route does not return the token. The import token lives only in its 0600 file on `google-data`; it is never
printed to stdout/stderr or passed in argv. `/apps` then shows the imported
account as connected (the card reads the same status route).

## Manual test checklist

Connect/disconnect and the MCP tools can be walked today. Use MCP Inspector
or curl against the MCP listener (operator-run, host only — never through
the public origin) for the tool steps:

1. Connect (card) → status shows `connected`, your account, three scopes.
2. `search_emails` for a known subject → compact metadata only.
3. `create_draft` → draft exists in Gmail.
4. `send_email` with direct send off → the fixed `send_disabled` error names
   `create_draft`; nothing is sent.
5. `create_event` with a popup reminder (`useDefault: false`) → event
   with reminder override; `send_updates` defaults to `none`.
6. `update_event` (patch) changing only the description → attendees and
   reminders survive untouched.
7. `delete_event` → event gone.
8. Disconnect in `/apps` → status `disconnected`; tool calls then fail
   closed with the fixed needs-auth signal, no token text anywhere.

## Troubleshooting

| Symptom | Likely cause → check |
| --- | --- |
| No Google card in `/apps` | Honest absence: live backend (always), or you are not an administrator (the card is admin-only). On Hans, a missing Google setup renders the `not_configured` guide instead (#288). With `GOOGLE_SERVICE_URL` + `GOOGLE_INTERNAL_TOKEN` set the card renders. Check `GET /api/auth/google/status` as the owner. |
| Card says Google is not set up on this instance | The Google OAuth client is not configured yet (#288): finish "Google Cloud Console — exact clicks" + the env table below, restart with the `google` profile, then Check again in the card. |
| Card says status could not be loaded + Retry | Transient host failure (502): the Google service is down, the token file cannot be decrypted, or the pair is misconfigured. Check the service log (fixed audit words only) and `GOOGLE_TOKEN_KEY`. |
| Redirect lands with `code=denied` | Consent declined/cancelled at Google, or the `error` param was tampered — reconnect. |
| Redirect lands with `code=state_mismatch` | The binding cookie was cleared/expired (10 min), or a different browser finished the flow. Reconnect from `/apps` in the same browser. |
| Session bounces to `/login` on the callback (or raw `401` in basic mode) | The OpenChat session expired mid-flow. Session mode: the auth middleware answers the unauthenticated `GET` callback with a `302` to `/login?from=<callback path+query>` before the handler runs, and deliberately leaves the hash-only binding cookie (600 s) in place — after signing in, the app returns by full document navigation (`location.assign` — exact callback pathname only, since the SPA has no callback route) to the preserved `from`, so the handler exchange can still complete while code/state/cookie remain valid; past those windows the re-hit lands on the `state_mismatch`/`invalid` rows above, so reconnect from `/apps`. Basic mode: no bounce — the `401` challenge re-presents the same URL after credentials. Either way nothing is forwarded before authentication. |
| Redirect lands with `code=invalid` | Code/state rejected single-use (replay, expired login URL). Reconnect; never reuse a callback URL. |
| **Reconnect needed** soon after connecting | Consent still in *Testing* mode (7-day refresh-token expiry) — publish the app (Console step 3). Or the grant was revoked at Google; reconnect re-runs consent. |
| Sidecar rows absent in `/apps` | Hans inventory does not report them yet (sidecars not seeded/running); rows appear only from host inventory, never from a browser guess. |
| Connected but tools do nothing | Sidecars down or Google not connected — check the card state first, then the Hans inventory rows' status. |

## Known gaps (honest list)

1. **Live backend.** OpenCode has no Google surface; all four port methods
   answer `unsupported` there by design.
2. **No agent-chat deep link.** Omitted until an agent conversation route
   exists (#69); see the flow section.
3. **Single account.** One owner Google account per deployment (locked);
   multi-account/multi-user Google login is out of scope.
4. **Manual checklist is operator-run.** The connect→search→draft→
   approve/send→event→patch→delete walk is a host-only check; CI covers the
   OpenChat half against the fake (unit + `apps.spec.ts` E2E) and the Google
   service against stubbed Google endpoints.
5. **Parallel-replay residual (service single-use is the wall).** Two
   parallel authenticated callbacks carrying the same code+state can both
   pass the BFF cookie check (the check is not atomic consumption); the
   residual relies entirely on the Google service consuming the pair
   **single-use** before the exchange - pinned in its tests. The second
   exchange is refused service-side (`invalid`).
6. **State entropy is service-side.** The BFF shape-checks `state`
   (length/characters) and cookie-binds its hash, but cannot verify
   entropy: the Google service mints 256-bit CSPRNG state, single-use,
   10-minute TTL (contract table above).
7. **Callback URL retention.** `code`+`state` ride the callback query (and
   the login bounce's `from` value): they persist in browser history and
   may appear in reverse-proxy access logs (owner-only in this
   deployment). Automatic single-use consumption bounds the *usable*
   exposure: the bounce flow's post-login full navigation re-hits the
   callback at once and the handler consumes the pair then (an abandoned
   flow's pair dies with the host-side expiry), and a replayed pair is
   refused `invalid` host-side - but the URLs themselves stay in history
   and any access log regardless. BFF audit lines never log them and
   redirects carry `Referrer-Policy: no-referrer`.
8. **CLI import is a manual copy step.** The consent file is a secret that the
   operator moves to the host by hand (no automatic transfer); it is written
   `0600` and must be deleted after the import.

## Tests (OpenChat half)

- `apps/google-service`: env fail-closed boot (key length, half client pair; a wholly absent client pair boots `not_configured` (#288): status + login-url refusal pinned),
  pair, origins, 0600 client file), token store (round trip, wrong key,
  0600, atomic concurrent writes, no plaintext, malformed/tampered file,
  serialized update), state/PKCE (256-bit state, single use, expiry,
  RFC 7636 vector), OAuth (exact scopes, offline/consent, no nonce/openid,
  redirect validation, form exchange, invalid_grant/5xx mapping, revoke in
  the body), token source (skew, single flight, invalid_grant persistence,
  network stays unavailable, missing scope), internal API (constant-time
  bearer, status shapes without token fields, login-url validation,
  callback single use before exchange, replay, fixed errors, disconnect
  deletes even on revoke failure, account fallback), secret redaction.
- `apps/google-service` CLI fallback (slice C): import token (mint into
  0600, single use, replay, expiry, parallel redemption exactly once,
  replacement on re-mint, malformed file, no content in refusals); import
  route (internal bearer, bounded token header, stores with the Desktop
  client and resolves the account, status follows, replay/expiry, consumed
  before a failed refresh, scope refusal, omitted scopes stay least
  privilege, `not_configured` without the Desktop pair, never echoes a
  token); consent script (loopback-only redirect refusals incl. `0.0.0.0`
  and `[::]`, one request, constant-time single-use state, PKCE S256 at the
  exchange, offline/consent URL, declined consent, missing refresh token,
  timeout, 0600 file, no token in logs, no token argument); CLI (`import
  --stdin` posts exactly the refresh token with both bearers, malformed
  stdin refused, missing pending token, fixed service refusal, mint prints
  no value, help without secrets).
- `apps/google-service` MCP (slice B): per-path bearer on one listener,
  tool-list isolation, unknown tool, isError envelope; Gmail tools
  (validation before Google, metadata-only search, Markdown/HTML
  reduction/truncation/attachments, RFC 2822 draft, send gate, label
  refusals, trash only, fixed upstream errors); Calendar tools (range
  bounds, `singleEvents`/`orderBy`, all-day/offset/naive across DST,
  reminders `useDefault:false`, `sendUpdates`, attendees, patch-only
  update, single-event delete); time helper DST cases; env MCP tokens.
- `apps/server`: the Google service client (forwarding, timeout, fixed
  upstream errors, no upstream body), `redirectUri` forwarding to the port,
  compose/Dockerfile pins.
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
