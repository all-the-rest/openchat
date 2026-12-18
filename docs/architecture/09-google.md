# 09 — Google Service

**Status:** slice A implemented (#106, 2026-12-18): token store, OAuth
plumbing, the BFF service client and the deployment skeleton. The Gmail and
Calendar MCP tools (slice B) and the CLI consent/import fallback (slice C)
are not built yet. Operator runbook and Google Cloud Console steps:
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
                          │
                          ├──▶ Google OAuth (auth, token, revoke endpoints)
                          ├──▶ google-data volume  (AES-256-GCM token file, 0600)
                          └──▶ (slice B) /gmail/mcp, /calendar/mcp  ◀── Hans
```

The BFF callback (`GET /api/auth/google/callback`) stays on the public
origin and forwards exactly `{code, state}` to the service. The service owns
`state`, the PKCE verifier, the code exchange and the token store; the
browser-facing redirect vocabulary is unchanged.

## Trust boundaries

| Boundary | Who may cross | Enforced by |
| --- | --- | --- |
| Browser → BFF | session cookie; `code`/`state` on the callback | existing BFF auth, state-cookie hash binding, throttles |
| BFF → service | shared `GOOGLE_INTERNAL_TOKEN` | constant-time bearer compare on `/internal/google/*` |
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
| `GET /internal/google/status` | — | `{state, account, scopes}` (`disconnected` / `connected` / `needs_auth`), short scope names, no token fields |
| `POST /internal/google/login-url` | `{redirectUri}` | `{url}`; mints 256-bit `state` + PKCE S256 verifier (10 min, single use) |
| `POST /internal/google/callback` | `{code, state}` | `{ok:true}`; consumes the state **before** the exchange, stores the grant |
| `POST /internal/google/disconnect` | `{}` | `{ok:true}`; revokes at Google (body, not URL) and deletes locally even if revoking fails |

Errors are `{error:{code}}` with a fixed code (`invalid_request`,
`invalid_grant`, `needs_auth`, `unavailable`, `not_configured`, `throttled`);
upstream Google text never crosses.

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

1. no record or `needsAuth` → `needs_auth`;
2. a stored grant missing one of the three scopes is persisted as
   `needsAuth` and refused without a network call;
3. a cached access token outside a 60 s skew window is reused;
4. otherwise one refresh is shared by all concurrent callers
   (single flight);
5. `invalid_grant` → persisted `needsAuth`; network/5xx → `unavailable`
   without touching the stored grant.

## Account label

Gmail `users.getProfile` → `emailAddress`, else the Calendar primary id
(decision 10). Both probes are best-effort display data and never break
status; no `openid`/`email`/`userinfo` scope is added.

## Deployment

`compose.hans.yaml` (profile `google`, in addition to `hans`):

- `google-service`, one process, internal API on 8805, no published port;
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
| B | Gmail/Calendar MCP tools, `mcp-http` path option, second listener 8806 | pending |
| C | CLI consent (Desktop client, loopback) + single-use import token | pending |
