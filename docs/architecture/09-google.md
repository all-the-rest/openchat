# 09 — Google Service

**Status:** slices A, B and C implemented (#106, 2026-12-18): token store,
OAuth plumbing, the BFF service client, the deployment skeleton, the
Gmail/Calendar MCP tools and the CLI consent/import fallback. Operator
runbook and Google Cloud Console steps:
`docs/implementation/09-google.md`.

## Context

Google connect is the owner's own Google account behind Gmail and Calendar.
The browser never sees a token, the BFF never stores one, and the only
process that can read the refresh token is the `google-service`.

```
browser ──connect──▶ BFF /api/auth/google/*  (session, state-cookie binding)
                          │  GoogleConnectPort
                          │  (http when GOOGLE_SERVICE_URL is set,
                          │   else the backend's fake/Hans port)
                          ▼
                   google-service  /internal/google/{status,login-url,callback,disconnect}
                          │         /internal/google/import  ◀── google-cli (import --stdin)
                          │
                          ├──▶ Google OAuth (auth, token, revoke endpoints)
                          ├──▶ google-data volume  (AES-256-GCM token file, 0600)
                          └──▶ /gmail/mcp, /calendar/mcp  ◀── Hans
```

The BFF callback (`GET /api/auth/google/callback`) stays on the public
origin and forwards exactly `{code, state}` to the service. The service owns
`state`, the PKCE verifier, the code exchange and the token store; the
browser-facing redirect vocabulary is unchanged.

The CLI fallback covers an instance without a reachable public callback:
the owner-machine `google-consent` script (Desktop client, one-shot
`127.0.0.1` listener, PKCE, single-use state) writes a `0600` token file and
`google-cli import --stdin` inside the service container posts it to the
import route. The web callback stays the primary path.

## Trust boundaries

| Boundary | Who may cross | Enforced by |
| --- | --- | --- |
| Browser → BFF | session cookie; `code`/`state` on the callback | existing BFF auth, state-cookie hash binding, throttles |
| BFF → service | shared `GOOGLE_INTERNAL_TOKEN` | constant-time bearer compare on `/internal/google/*` |
| CLI → mint/import routes | `GOOGLE_INTERNAL_TOKEN` + single-use import token (for import) | mint returns no token; the CLI reads the private volume, claim by atomic rename before any Google call |
| Hans → MCP paths | `GMAIL_MCP_TOKEN` on `/gmail/mcp`, `CALENDAR_MCP_TOKEN` on `/calendar/mcp` | hash-then-constant-time bearer compare per path (shared transport) |
| Service → Google | the service's egress only | `google-egress` network (no other container joins it) |
| Service → token file | the single writer | `google-data` volume mounted only in the service, 0600 file |

No access-token HTTP route exists in v1 (decision 6): the token boundary is
the `TokenSource` module inside the service. It becomes a route only if the
service is ever split.

## Internal API

All routes require `Authorization: Bearer <GOOGLE_INTERNAL_TOKEN>` and answer
`Cache-Control: no-store`.

| Route | Body | Answer |
| --- | --- | --- |
| `GET /internal/google/status` | — | `{state, account, scopes}`; a missing OAuth client for the stored grant returns `not_configured` with `configuration:{missingClient:"web"|"desktop"}` and no account/scopes; a missing Web client also reports that typed detail for absent grants (#288) while a stored unmarked grant outranks it; a configured Desktop grant needing auth can return `recovery:"desktop_import"` when Web OAuth is absent |
| `POST /internal/google/login-url` | `{redirectUri}` | `{url}`; mints 256-bit `state` + PKCE S256 verifier (10 min, single use) |
| `POST /internal/google/callback` | `{code, state}` | `{ok:true}`; consumes the state **before** the exchange, stores the grant |
| `POST /internal/google/disconnect` | `{}` | `{ok:true}`; revokes at Google (body, not URL) and deletes locally even if revoking fails |
| `POST /internal/google/import-token` | `{}` | `{ok:true}`; service-local CLI asks the service to mint the pending file, never returns its token; rate-limited with login URL |
| `POST /internal/google/import` | `{refreshToken}` + `X-Import-Token` header | `{ok:true}`; consumes the pending import token **before** refreshing with the Desktop client, resolves the account and stores the grant. `400` for a missing import token header, `401` for an unknown/expired/replayed one, `501` without the Desktop client |

Errors are `{error:{code}}` with a fixed code (`invalid_request`,
`invalid_grant`, `needs_auth`, `unavailable`, `not_configured`, `throttled`);
upstream Google text never crosses.

## MCP endpoints (slice B)

One listener on `8806` in the same process, two paths with independent
bearers: `/gmail/mcp` and `/calendar/mcp`. The shared
`packages/mcp-http` transport gained a request-handler factory with a
`path` option (default `/mcp`, so the existing sidecars are unchanged);
each path keeps its own tool list, so a Gmail call can never dispatch a
Calendar tool or accept the Calendar bearer.

Tools (details and safety rules in `docs/implementation/09-google.md`):
Gmail `search_emails`, `get_email`, `create_draft`, `send_email`,
`modify_email_labels`, `trash_email`; Calendar `list_calendars`,
`list_events`, `create_event`, `update_event` (`events.patch` only),
`delete_event`.

- Every tool validates arguments before asking `TokenSource` for a token.
- Results are bounded: no token, no upstream body, no attachment bytes.
- `send_email` never sends while `GMAIL_ALLOW_DIRECT_SEND` is off (fixed
  `send_disabled` pointing at `create_draft`).
- `trash_email` and `delete_event` are the only deletion paths; Gmail
  permanent delete is not exposed.
- Reminders always carry `useDefault:false`; `sendUpdates` defaults to
  `none`; the approval gate is Hans-side.

## OAuth and state

- `GOOGLE_SCOPES` is exactly `gmail.modify`, `calendar.events`,
  `calendar.calendarlist.readonly`. The authorization URL sets
  `access_type=offline`, `prompt=consent`, `code_challenge_method=S256`, and no
  `nonce`/`openid`/`email`/`userinfo`.
- `redirectUri` comes from the BFF (request origin + `/api/auth/google/callback`)
  and must match an entry of `GOOGLE_ALLOWED_ORIGINS` exactly: same origin,
  exact callback path, no userinfo/query/fragment. Every allowed origin is
  also registered in Google Console. `http` is a local-dev exception only:
  production (`NODE_ENV=production`) refuses non-https allowed origins, so a
  deployed callback is always https.
- PKCE verifier and state live only in the service's memory; neither is
  logged. A replay (even parallel) finds the consumed entry gone.
- A stored grant records which OAuth client minted it (`web` for the browser
  callback, `desktop` for a CLI import). Refresh tokens are bound to that
  client, so `TokenSource` and the import route refresh with the matching
  client; without a configured Desktop pair an import answers
  `not_configured` instead of silently trying the Web client. `TokenSource`
  checks that the grant's bound client is configured before reusing a cached
  access token or refreshing; a Desktop grant never remains usable just
  because its optional client was later removed.
- When the Web client is wholly absent, status reports `not_configured` for
  a missing grant record. A stored grant without an explicit Desktop marker
  (Web-minted records store no marker; legacy CLI imports predate it)
  outranks the missing Web client (#288): status keeps its
  `connected`/`needs_auth` state and cached tokens stay usable; a refresh
  binds to the Web client and fails `not_configured` only when a refresh is
  actually needed without one.
  An explicitly Desktop-imported grant keeps its `connected`/`needs_auth`
  state only while its Desktop client is configured. If that client is absent,
  even a cached access token is refused and status returns
  `not_configured` with `configuration:{missingClient:"desktop"}` so the UI
  asks an administrator to restore the Desktop pair rather than showing the
  unrelated Web setup guide. If the Desktop client is configured, its grant
  needs auth and Web OAuth is absent, status adds the fixed
  `recovery:"desktop_import"` hint so the UI directs the owner to a fresh CLI
  consent/import instead of offering a browser reconnect that cannot work.

## CLI consent and import (slice C)

- `google-consent` runs on the owner's machine with the Desktop client: a
  one-shot HTTP listener on `127.0.0.1` (random port, `0.0.0.0`/`[::]`/`::1`
  and every non-loopback redirect refused), PKCE S256, `access_type=offline`,
  `prompt=consent`, 256-bit state compared constant-time and accepted once,
  then one code exchange with the same redirect URI and verifier. The
  refresh token goes into a `0600` file (atomic write); it is never printed,
  logged or put in argv. A timeout bounds the wait.
- `google-cli mint-import-token` asks the running service to write a
  256-bit single-use import token (10-minute TTL, `0600`) next to the token
  store. The internal bearer authenticates the mint, whose response is
  only `{ok:true}`; the token value stays in the service-private volume
  and is never printed. `google-cli import --stdin` reads the consent JSON from stdin and
  calls the import route of the running service (the service remains the
  only writer of the token store).
- The import route claims the pending token by atomic rename before the
  Google call, so a replay (even parallel) finds nothing, and compares
  constant-time. A failed refresh consumes the token too (mint again).

## Token store

- One file (`GOOGLE_TOKEN_FILE`, default `/data/google/tokens.json`) on the
  dedicated `google-data` volume, written only by the service.
- AES-256-GCM with a 32-byte key from `GOOGLE_TOKEN_KEY` (env) or a 0600
  `GOOGLE_TOKEN_KEY_FILE` (never both),
  random IV per write, AAD binding the format. A wrong key fails the tag check
  and refuses to boot into an empty-looking state.
- Atomic writes: 0600 temp file, fsync, rename, directory fsync. A crash
  leaves the old or the new file, never a torn mix.
- Writes are serialized on one queue; read-modify-write updates run inside it.
- The record holds the refresh token, a cached access token + expiry, granted
  scopes, the account label and the persisted `needsAuth` flag.

## Token source

`TokenSource.accessToken()` is what every future Google API call uses:

1. with Web OAuth absent and no record → `not_configured`; a stored
   unmarked (legacy/Web-minted) grant stays usable from cache and refreshes
   through the Web client (#288); an explicitly Desktop-bound grant remains
   eligible for the Desktop client and is refused when that client is
   absent;
2. no record or `needsAuth` → `needs_auth`;
3. a stored grant missing one of the three scopes is persisted as
   `needsAuth` and refused without a network call;
4. a cached access token outside a 60 s skew window is reused;
5. otherwise one refresh is shared by all concurrent callers
   (single flight);
6. `invalid_grant` → persisted `needsAuth`; network/5xx → `unavailable`
   without touching the stored grant.

## Account label

Gmail `users.getProfile` → `emailAddress`, else the Calendar primary id
(decision 10). Both probes are best-effort display data and never break
status; no `openid`/`email`/`userinfo` scope is added.

## Deployment

`compose.hans.yaml` (profile `google`, in addition to `hans`):

- `google-service`, one process, internal API on 8805 and the MCP paths on
  8806, no published port;
- `googlenet` (internal): hans, bff, google-service;
- `google-egress` (non-internal): google-service only;
- `google-data` volume mounted only in google-service;
- hardened: read-only rootfs, 16 MiB `/tmp` tmpfs, `no-new-privileges`,
  256 MiB / 0.5 CPU / 128 pids, unprivileged `node` user.

The BFF routes through the service only when both `GOOGLE_SERVICE_URL` and
`GOOGLE_INTERNAL_TOKEN` are set; otherwise it keeps the backend's own Google
port (fake in tests, Hans on the Hans backend).

## Slices

| Slice | Scope | State |
| --- | --- | --- |
| A | token store, OAuth/state/PKCE, internal API, BFF client, deployment skeleton | implemented |
| B | Gmail/Calendar MCP tools, `mcp-http` path option, second listener 8806 | implemented |
| C | CLI consent (Desktop client, loopback) + single-use import token | implemented |

### Grant generation and installation scope

The native Google connector remains an installation-level shared grant managed by the configured administrators, not a private per-user Google connection. A successful authorization stores the OAuth client kind and exact client id together with the grant. Legacy records without an exact id retain their existing use/refresh behavior, but never supply a refresh token to a newer authorization callback. The current scopes provide display account labels, not an immutable subject proof; a callback without a new refresh token therefore returns a reauthorization requirement and leaves the previous grant intact, even when its displayed account label would match. The login URL already requests fresh offline consent. Normal refresh responses may omit a replacement refresh token because they act on the proven current grant generation.

The single-writer service tracks in-process grant generations. Refresh result/reauth writes and completed callback/import writes compare the captured generation inside the token-store queue. Disconnect deletes locally, invalidates the generation even if the file was absent, and serializes subsequent login snapshots behind best-effort remote revocation. Already-issued Google API requests cannot be recalled; a stale refresh never returns credentials or persists `needs_auth` for a replacement grant. The Desktop mint and file claim are serialized in the same writer queue, and each pending token is tied to both the grant generation and a random service-boot epoch. A pre-disconnect/replacement/restart token cannot authorize a new grant even when unused. Discard legacy unbound pending files and mint again on the running service after upgrade/restart; a consumed but late provider response is still guarded by generation CAS. After restart there are no old in-process requests to race. This does not create per-user credential isolation; see the separate connector design decision.
