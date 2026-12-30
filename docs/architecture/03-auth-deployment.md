# 03 — Auth and Deployment

> **Removed (2026-12-21):** the Code surface, `apps/code-host` and
> `packages/code-ticket` were deleted; the BFF is Hans-only. The Code-surface
> sections and the compose sketch below are historical.
> `packages/opencode` remains as the Hans adapter.

## Threat model

The app controls an agent that can run shell commands, read files and browse the
web. Anyone who reaches the API can therefore execute code on the host. Auth is
the primary security boundary, not a UX feature.

Assumptions:

- One trusted owner.
- The app is reachable from the public internet.
- OpenCode, the workspace and provider keys live on the same host.
- Agent output is untrusted.
- The browser is trusted but may be on an untrusted network.

## Network layout

```
Internet
  │ HTTPS
  ▼
Caddy (TLS, optional Basic Auth, rate limit, security headers)
  │ private network
  ├── app:3000            BFF + static UI
  ├── artifacts:3001      sandbox origin (separate hostname)
  └── hans                internal only, never published
        │
        ├── model providers
        ├── MCP servers (browse, rea, …)
        └── workspace volume
```

Rules:

- The backend (Hans) has **no public port** and no host port binding in
  production; the private network is the only control.
- The BFF is the only public application port.
- The artifact host is a separate hostname, cookie-less, and reachable only with
  signed, short-lived URLs and its own CSP.
- Docker networks isolate services; only Caddy publishes ports to the host.

## Auth modes

### Mode `basic` (prototype / rollback)

The BFF itself verifies the HTTP Basic header against `OPENCHAT_USER` and
`OPENCHAT_PASSWORD` on every request; Caddy may terminate an additional Basic
layer in front, but the BFF never trusts an unauthenticated request. Suitable
for a quick single-user prototype and as the documented rollback when the
account store is unavailable.

- Pros: minimal code, no login form, no session store.
- Cons: browser Basic Auth UX, no logout, credentials cached by the browser,
  every request carries the password.

### Mode `session` (recommended)

The BFF serves a login form and sets a signed session cookie. Caddy may add Basic
Auth as a second layer.

- Pros: logout, TTL, rate limiting, better UX, no password on every request.
- Cons: a little more code and a session secret.

### Mode `header` (production v3.0)

Caddy's `forward_auth` gate on the **chat origin only** authenticates the
browser against Authentik. The BFF accepts the copied identity header only from
its direct proxy peer and maps the stable hashed uid (`X-Authentik-Uid`) to an
`externalId` on a local account. No password form, no cookie, no Basic
fallback, no JIT account. Onboarding stays invite-only; sign-out navigates to
the IdP end-session URL. See
[`decisions/0011-bff-auth-sso-proxy.md`](../decisions/0011-bff-auth-sso-proxy.md)
and issue #112. OpenChat remains authoritative for Hans users; the separate
BFF→Hans SSO bridge (`HANS_SSO_HEADER`) stays inactive.

- Pros: one browser login, no password in the app, central session revocation.
- Cons: the BFF must be unreachable except through the gate; a gate outage
  blocks new logins. `/healthz`, `/internal/*` (refused with 404) and the
  public share routes are exempt from the gate.

### Recommendation

Start with `AUTH_MODE=basic` for a local prototype, then switch to `session`
before exposing it beyond a trusted network. Production v3.0 selects `header`
once the Authentik IdP and outpost are verified. Basic and session stay in the
code as rollback targets; switching back is an env flip plus a gate-only Caddy
reinstall (`caddy.sh --install --no-gate`, which keeps both site blocks), not a
data migration.

## Configuration

```env
AUTH_MODE=session            # session | basic | header (header = production v3.0)
HOST=127.0.0.1               # container: 0.0.0.0
PORT=8787
TRUST_PROXY=0                # 1 behind a proxy that sets X-Forwarded-For
OPENCHAT_USER=owner          # legacy principal; Basic-mode login name, migration source
OPENCHAT_ADMIN_EMAIL=        # empty: ${OPENCHAT_USER}@localhost; session login email
OPENCHAT_PASSWORD=...        # plaintext credential or OPENCHAT_PASSWORD_HASH
SESSION_SECRET=...           # 32+ random bytes, base64
SESSION_TTL_SECONDS=604800   # 7 days
COOKIE_SECURE=1              # session mode only; not required in header mode
# Header-mode trust boundary: lowercase identity header, direct proxy peer,
# and the Authentik invalidation-flow URL (the proxy provider has no OIDC
# end-session endpoint). All three are validated at boot.
AUTH_IDENTITY_HEADER=x-authentik-uid
AUTH_HEADER_TRUSTED_PROXY=172.18.0.7/32   # Caddy on webnet, not XFF
AUTHENTIK_END_SESSION_URL=https://auth.all-the.rest/flows/-/default/invalidation/
OPENCHAT_ADMIN_EXTERNAL_ID=  # owner's hashed uid; required in header mode
WORKSPACE_DIR=/workspace
ACCOUNT_STORE_DIR=/accounts  # BFF-only volume; default $WORKSPACE_DIR/.accounts
OPENCHAT_ACCOUNTS_IMPORT=on  # off: skip the one-time legacy import
ARTIFACT_HOST_URL=https://artifacts.example.com
ARTIFACT_SIGNING_KEY=...     # 32+ random bytes, HMAC for artifact URLs
ADMIN_PROXY=off              # config-only, not implemented (ADR-0005)
STT_URL=                     # empty: dictation hidden
STT_API_KEY=                 # optional bearer token; never logged
DICTATION_MAX_SECONDS=120    # recording limit advertised to the composer
DICTATION_MAX_BYTES=26214400 # 25 MiB upload cap; clamped to 100 MiB
BACKEND_MODE=hans           # fake | hans
HANS_URL=http://127.0.0.1:8787 # Hans base URL
HANS_USERNAME=hans           # Hans service user for Basic auth
HANS_PASSWORD=...            # Hans service password; BFF-side only
HANS_MODEL=                  # legacy model fallback/default preference (optional; prefer catalogue)
HANS_ADMIN_PASSWORD=...      # compose overlay only: Hans first-boot admin (never a BFF var)
ARTIFACT_MCP_TOKEN=...       # compose overlay only: Hans-to-artifact-sidecar bearer (#65)
MEMORY_MCP_TOKEN=...         # compose overlay only: Hans-to-memory-sidecar bearer (#65)
```

The backend is Hans: the BFF reaches it over the private network with Basic
auth (`HANS_USERNAME`/`HANS_PASSWORD`) or a trusted SSO header, and nothing
publishes its port. The former OpenCode host needed no HTTP auth of its own on
2.3.2 and relied on network isolation alone; that host is gone.

## Production pattern (owner's existing edge)

The owner already runs OpenCode behind Caddy. That is the target shape for this
project; it is documented here so the deployment does not reinvent it, and it is
**not** implemented in M1.

```
browser ──TLS──▶ Caddy ──forward_auth──▶ auth sidecar (HMAC cookie)
                    │                        │
                    │◀── 401 → /login.html ──┘
                    │
                    └── reverse_proxy ──▶ OpenCode (private, no HTTP auth on 2.3.2)
```

Properties worth keeping:

- A small auth sidecar validates the session cookie via `forward_auth`; the
  browser never reaches OpenCode without a valid cookie.
- The edge may inject an `Authorization: Basic …` header upstream; the browser
  never sees it. With the pinned OpenCode 2.3.2 this header is forwarded but
  authenticates nothing — it is retained for forward compatibility only.
- `/login`, `/logout` and `/api/me` are explicit handles above the catch-all.
- `health_uri /api/info` probes the upstream; only rate-limited calls fail on a
  dead upstream (the route reports `host.reachable: false`).
- SSE needs no special flush configuration in Caddy; long response times are
  covered by `stream_timeout`.

Difference for this app: the BFF, not the browser, talks to the backend. The
BFF authenticates to Hans with `HANS_USERNAME`/`HANS_PASSWORD` (or a trusted SSO
header); network isolation is the second control. The artifact origin stays
credential-free and is addressed only through signed URLs.

Generate:

```bash
openssl rand -base64 32                 # SESSION_SECRET
openssl rand -base64 32                 # ARTIFACT_SIGNING_KEY
caddy hash-password --plaintext '...'   # optional edge basic_auth credential
```

## Backend administration

Provider keys, custom models, MCP servers and OAuth are configured in Hans,
not reimplemented in our UI. The owner reaches that configuration on the host
(`hans.json`, seeded by `deploy/hans/seed-hans-mcp.py`) or through the
config-only admin proxy (`/admin/opencode/*`, `ADMIN_PROXY=on`), which stays
`off` by default and forwards only configuration endpoints. There is no
public backend subdomain: an unauthenticated host would expose a
shell-capable backend.

## Remote backend host

The BFF can run next to the UI while Hans runs on another machine. The
browser still talks only to the BFF; the BFF is the only client of the remote
host. The private address/network is the control.

1. **Private network (preferred).** Give the BFF host a WireGuard or Tailscale
   address and set `HANS_URL=http://100.x.y.z:<port>`. Bind Hans to that
   interface and allow only the BFF's address.
2. **SSH tunnel.** When there is no private network:

   ```bash
   ssh -N -L 4096:127.0.0.1:4096 owner@backend.example.com
   ```

   and set `HANS_URL=http://127.0.0.1:4096`. Supervise the tunnel (systemd
   unit, `autossh`, Tailscale). A dead tunnel does **not** fail `/api/info`:
   it still answers `200` with `host.reachable: false` (pinned in
   `apps/server/test/host-status.test.ts`); only the rate-limited upstream calls
   fail. `/healthz` is liveness-only and stays `200`, so probe the `host`
   field of `/api/info` for upstream health. It never falls back to a local
   default.
3. **Never publish port 4096.** No public DNS name, no port forwarding and no
   unauthenticated reverse proxy in front of it.

`HANS_URL` is validated at boot: a malformed value, a non-http scheme or
embedded credentials (`http://user:pass@host`) stop the boot instead of
silently pointing at localhost. The browser never opens a connection to the
remote host and the remote credential never enters a page.

**Stream and latency.** The event route is an unbuffered SSE response
(`Content-Type: text/event-stream`, `Cache-Control: no-cache, no-transform`,
`X-Accel-Buffering: no`), starts with `retry: 2000` and sends a
`: heartbeat` comment every 15 seconds. The browser's `EventSource` reconnects
on its own; the UI counts reconnects and resynchronizes from scratch. Latency
is dominated by the tunnel round trip per request and per event, not by
throughput: a 20–50 ms tunnel is unnoticeable for chat, while 100 ms and more
adds to every delta. A reverse proxy in front of the BFF must keep response
buffering off for `text/event-stream`.

**Backups and upgrades** (run on the remote host):

- Back up the `hans-data` disk, `workspace`, the artifact/chat-files disks and
  the deployment `.env` (see [`28-operations.md`](../implementation/28-operations.md)).
  Snapshot before every upgrade and test a restore into a scratch directory.
- Upgrade: pin the Hans image, back up, pull, restart, run the smoke check and
  keep the previous release for rollback.

**Smoke check.** The BFF ships a CLI that behaves like a browser:

```bash
OPENCHAT_SMOKE_URL=https://chat.example.com \
OPENCHAT_PASSWORD=... \
pnpm --filter @openchat/server run smoke:remote -- --heartbeat-ms 20000
```

It logs in (session cookie with `HttpOnly`, `SameSite` and — over https —
`Secure`; or `Authorization: Basic` when the deployment runs `AUTH_MODE=basic`;
in Basic mode `--user` defaults to `OPENCHAT_USER`, else `owner`; in session
mode to `OPENCHAT_ADMIN_EMAIL`, else `${OPENCHAT_USER}@localhost`), checks
`/healthz`, `/api/info` and the event stream (retry frame, keepalive and
headers), prints the measured time for each step, and fails if `mode` is not
`hans`. It scans the four response bodies it reads for
`HANS_PASSWORD` and `HANS_URL`; add more with `--forbid <string>`. It warns when the URL is
plain `http` to a non-loopback host. Exit codes: `0` pass, `1` a check failed,
`2` a usage error. Against a local deployment the same command takes
`--url http://127.0.0.1:8787`; `--allow-fake` skips the live-mode requirement.
Every non-stream request has a 10 s deadline; the stream's headers are bounded
by the same deadline and its body by `--stream-ms`/`--heartbeat-ms`, so a
half-open tunnel fails instead of hanging.

**Header mode.** With `AUTH_MODE=header` the CLI has no password form: it skips
the login request, reports `authMode` and `user` from `/api/auth/me`, and then
runs the same health, info and stream checks. It can never mint an identity, so
that check is only green when the request already arrives behind the gate (or
from a trusted peer that supplies the identity header); otherwise it prints
`no gate identity on this request (run behind the Authentik gate)` and fails
that one check.

## Code surface

Removed on 2026-12-21. The Chat | Code switch, the `/code` route, the ticket
flow and the separate Code host no longer exist; the app is the chat surface.

## Caddy sketch

```caddyfile
chat.example.com {
  encode zstd gzip
  basic_auth {
    owner $2a$14$...
  }
  header {
    Strict-Transport-Security "max-age=31536000; includeSubDomains"
    X-Content-Type-Options "nosniff"
    Referrer-Policy "no-referrer"
    Permissions-Policy "camera=(), geolocation=(), microphone=(self)"
    X-Frame-Options "DENY"
    Content-Security-Policy "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; frame-src https://artifacts.example.com https://code.example.com; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'"
  }
  reverse_proxy app:8787
}

artifacts.example.com {
  header {
    Content-Security-Policy "default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; connect-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors https://chat.example.com"
    X-Content-Type-Options "nosniff"
    Referrer-Policy "no-referrer"
    Cache-Control "no-store"
  }
  reverse_proxy artifacts:3001
}

code.example.com {
  header {
    # `+` appends a second policy; a bare header would replace OpenCode's own
    # CSP and drop its default-src/script-src protection. Multiple CSP headers
    # are enforced as an intersection.
    +Content-Security-Policy "frame-ancestors https://chat.example.com"
    # Remove an upstream X-Frame-Options; frame-ancestors is the control here.
    -X-Frame-Options
    X-Content-Type-Options "nosniff"
    Referrer-Policy "no-referrer"
    Cache-Control "no-store"
  }
  reverse_proxy code:3002
}
```

The artifact origin has **no authentication**: it serves only signed, short-lived
URLs (`?exp=…&sig=…`, HMAC with `ARTIFACT_SIGNING_KEY`). Adding Basic Auth would
break the cross-origin iframe and contradict the "no credentials" rule. The
artifact container joins only the internal `artifacts` network, so it has no
default route and no path to the backend.

Caddy only terminates TLS and adds headers.

`img-src` deliberately omits `https:`. With any remote image source an artifact
can exfiltrate data through `new Image().src`. Remote images are proxied by the
artifact host if a use case requires them.

## Session cookie

- `HttpOnly`, `Secure`, `SameSite=Lax`, `Path=/`, **no `Domain` attribute**
  (host-only). Host-only is what keeps `chat.example.com` cookies off
  `artifacts.example.com`; never set a registrable-domain cookie.
- The value names the account (`u_…`), its session epoch and the expiry, and
  is signed with a per-account key derived from `SESSION_SECRET`. The cookie
  never contains the email or a password.
- Every request reloads the account: a cookie for a deleted or disabled
  account, or one minted before the current epoch, is rejected.
- Revocation is per account: changing that account's password or disabling it
  bumps its epoch, which invalidates only that account's cookies. Rotating
  `SESSION_SECRET` invalidates every session.
- TTL from `SESSION_TTL_SECONDS`; the lifetime is fixed, with no sliding
  renewal (deferred to the M7 deployment work in
  [`../spec/07-settings-auth.md`](../spec/07-settings-auth.md)).
- Logout clears the cookie. There is no server-side session record, so a
  copied cookie stays valid until its expiry or the next epoch bump.

### Rotating the bootstrap credential

The environment credential is the bootstrap credential: it creates the first
super-admin on a fresh store and is then no longer checked in session mode.
To rotate it:

1. Change `OPENCHAT_PASSWORD` (or `OPENCHAT_PASSWORD_HASH`) in the deployment
   environment and restart. An existing account is not rewritten by boot.
2. Sign in with the admin email and change the account password through the
   account route (slice C). Only the store's `changePassword`, `disable` or
   `bumpSessionEpoch` bump the epoch; editing the hash in
   `$ACCOUNT_STORE_DIR/accounts.json` by hand does **not**. If you must edit
   by hand, stop the BFF, raise `sessionEpoch` by one in the same edit, and
   restart.
3. Keep `SESSION_SECRET` unless you also want to invalidate every session.

`OPENCHAT_ADMIN_EMAIL` names the login identity; changing it after the first
boot does not rename the existing account.

## CSRF and abuse

- State-changing requests require `Origin`/`Sec-Fetch-Site` checks.
- SameSite=Lax plus a CSRF token for forms is defense in depth.
- Rate limit login attempts and prompt submission per IP.
- Cap request body size (attachments handled separately).
- Reject unknown content types.
- Do not expose stack traces.

## Secrets

- Provider keys and MCP credentials live in OpenCode configuration or its
  credential store, never in the browser.
- `.env` is `0600`, owned by the service user.
- Docker secrets or a secret manager for production.
- No secrets in images, git history or logs.
- Rotate `SESSION_SECRET` and the password after any suspected exposure.

## Feature flags

Some capabilities sit behind `experimental.*` configuration keys. The 2.3.0
config schema documents, among others: `todo`, `artifacts`, `schedules`,
`image_generate`, `mcp_events`, `background_compaction`, `media_blob`,
`part_rows`, `subagent_depth`, `location_idle_timeout`, `policies`,
`portable_shell_scanner`, `codemode_vm`, `console_watches` and `all_flags`.
The event is `experimental.mcp.event`; the config key is `mcp_events`.

Verified behavior: with `experimental.artifacts` unset, the artifact API returns
`403 ForbiddenError: Artifacts are disabled; set experimental.artifacts in
config`. With it enabled, provider `local` (`capabilities: ["static"]`) serves
`create/list/get/update/view/delete`.

Before a feature ships:

1. Check the pinned Hans config schema for the exact flag name.
2. Enable it in `hans.json` on the `hans-data` disk, never in the browser.
3. Record the flag in this document and in the feasibility matrix row.

No flag is enabled by default. A feature whose flag is absent hides its UI
instead of failing at runtime.

## Speech-to-text

Dictation is an optional local service, not an OpenCode feature.

- `STT_URL` points at a Whisper-compatible endpoint. The BFF posts to
  `${STT_URL}/audio/transcriptions` (so include `/v1` in the URL when the
  service expects it), typically `whisper.cpp` or `faster-whisper` on the same
  host or a GPU box.
- The browser records and posts the raw audio to `POST /api/transcribe` with an
  `audio/*` content type; the BFF forwards it as `multipart/form-data` with
  `model=whisper-1` and an optional `?language=` hint, and adds `STT_API_KEY`
  server-side.
- Audio is buffered in memory only, with a size and duration cap; the BFF does
  not write it to disk and does not log it.
- A local model uses no provider quota. If the owner points `STT_URL` at a
  hosted service, that is an explicit choice and must be documented.
- With `STT_URL` empty, the microphone button is not rendered.

### Dictation API

`POST /api/transcribe` is behind the same session/basic auth and the same
same-origin guard as every other state-changing route. It accepts only
`audio/*` and answers with one of:

| Status | Condition |
| --- | --- |
| `200` | `{ text, durationMs }`; `durationMs` is the upstream call time |
| `400` | the audio body is empty |
| `401` | no valid session or Basic credential |
| `403` | cross-origin `Origin` or `Sec-Fetch-Site` (the shared guard applies here too) |
| `413` | declared or streamed body exceeds `DICTATION_MAX_BYTES` |
| `415` | `Content-Type` is missing or not `audio/*` |
| `422` | the service returned no non-empty `text` |
| `502` | upstream status other than 2xx, network error, or invalid JSON |
| `503` | `STT_URL` is unset |
| `504` | the upstream call exceeded 30 s |

`/api/info` advertises `dictation: { enabled, maxSeconds, maxBytes }`; the UI
hides the control when `enabled` is false but a direct call still fails with
`503`.

Privacy properties: the audio arrives on the same origin as the app, is read
incrementally with the byte cap enforced while the upload is still in flight,
is forwarded from memory inside the same request, and is never persisted. The
BFF does not log the body, the transcript, the `STT_API_KEY` or the upstream
response; only `{ text, durationMs }` leaves the route. Avoiding a temporary
file means a crash or a full disk cannot leave a recording behind.

## Testing without quota

`BACKEND_MODE=fake` swaps the `ChatBackend` port for a deterministic in-process
fake: scripted event sequences, fixed text, no OpenCode and no provider. It is
how the E2E suite runs and how the owner can exercise the UI without spending
quota. See [`05-testing.md`](05-testing.md). `BACKEND_MODE=hans` uses
`HansBackend` against `HANS_URL` (see
[`37-hans-backend.md`](../implementation/37-hans-backend.md)).

## Deployment sketch

```yaml
services:
  caddy:
    image: caddy:2
    ports: ["80:80", "443:443"]
    volumes: ["./Caddyfile:/etc/caddy/Caddyfile:ro", "caddy-data:/data"]
    networks: [frontend, artifacts]
    depends_on: [app, artifacts]

  app:
    build: ./apps/server
    environment:
      AUTH_MODE: session
      HOST: 0.0.0.0
      PORT: 8787
      TRUST_PROXY: "1"
      OPENCHAT_USER: ${OPENCHAT_USER}
      OPENCHAT_ADMIN_EMAIL: ${OPENCHAT_ADMIN_EMAIL:-}
      OPENCHAT_PASSWORD: ${OPENCHAT_PASSWORD:?set a non-default password}
      SESSION_SECRET: ${SESSION_SECRET:?set 32+ random bytes}
      SESSION_TTL_SECONDS: ${SESSION_TTL_SECONDS:-604800}
      COOKIE_SECURE: "1"
      WORKSPACE_DIR: /workspace
      # Account store and principal-migration marker (#94): a BFF-only volume,
      # outside the agent-shared chats tree.
      ACCOUNT_STORE_DIR: /accounts
      OPENCHAT_ACCOUNTS_IMPORT: ${OPENCHAT_ACCOUNTS_IMPORT:-on}
      ARTIFACT_HOST_URL: https://artifacts.example.com
      ARTIFACT_SIGNING_KEY: ${ARTIFACT_SIGNING_KEY}
      ADMIN_PROXY: "off"
      STT_URL: ${STT_URL:-}
      STT_API_KEY: ${STT_API_KEY:-}
      DICTATION_MAX_SECONDS: ${DICTATION_MAX_SECONDS:-120}
      DICTATION_MAX_BYTES: ${DICTATION_MAX_BYTES:-26214400}
      BACKEND_MODE: ${BACKEND_MODE:-hans}
      HANS_URL: ${HANS_URL:-http://127.0.0.1:8787}
      HANS_USERNAME: ${HANS_USERNAME:-hans}
      HANS_PASSWORD: ${HANS_PASSWORD:-}
      HANS_MODEL: ${HANS_MODEL:-}
    volumes:
      # BFF-only: the account store, migration marker and import record.
      # Never mounted into a backend or agent container.
      - accounts:/accounts
    networks: [frontend, backend, artifacts]

  artifacts:
    build: ./apps/artifact-host
    environment:
      ARTIFACT_SIGNING_KEY: ${ARTIFACT_SIGNING_KEY}
    read_only: true
    # No egress: `internal: true` removes the default route, so an artifact
    # that navigates its frame to an external host dies at the network. This is
    # the only control for self-navigation; CSP cannot stop it. Only Caddy and
    # the BFF join this network.
    networks: [artifacts]
    deploy:
      resources:
        limits:
          cpus: "0.50"
          memory: 256M


networks:
  frontend:
  backend:
  artifacts:
    # No route to the internet and no route to the backend.
    internal: true

volumes:
  caddy-data:
  workspace:
  accounts:
```

The BFF reaches Hans only over the private `backend` network; `ADMIN_PROXY`
(same-origin `/admin/opencode`) stays `off` unless the owner enables it.

The artifact host shares the internal `artifacts` network with Caddy and the app
but has no route to the internet or the backend; it holds no provider keys and
no session secret.

## Operations

- **Health:** `/healthz` checks the BFF; `/api/info` reports the backend host.
- **Backups:** `.env`, `hans-data`, artifacts, workspace, memory and accounts.
  Test a restore.
- **Updates:** pin versions, back up, update, run the smoke suite, keep the
  previous release directory.
- **Logs:** structured JSON, no prompt content, retention bounded.
- **Monitoring:** uptime, disk, error rate, stream disconnects.
- **Kill switch:** stop the `hans` service to disable all agent execution
  without taking the UI down.
- **Incident:** rotate `SESSION_SECRET`, change the affected account's
  password (that bumps its epoch and revokes its cookies), inspect audit
  logs, check for unexpected shell/network activity.

## Out of scope

Multi-user ownership of chats and per-user data isolation, roles and invite
routes/UI (slices C–F of #94), OAuth sign-in providers and public sharing. The
account store and session model are documented in
[`../implementation/62-accounts.md`](../implementation/62-accounts.md).
