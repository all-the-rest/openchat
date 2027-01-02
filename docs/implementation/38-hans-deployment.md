# 38 — Hans deployment: compose overlay, MCP sidecars, VPS runbook (issues #65/#66/#97/#107)

**Status:** 2026-12-18. Artifacts for switching a deployment to
`BACKEND_MODE=hans` (the adapter is documented in
[`37-hans-backend.md`](37-hans-backend.md)): the `compose.hans.yaml` overlay,
HTTP MCP sidecars for the artifact, memory and documents tools, a Hans config
seed script, the derived `openchat-hans` deployment image (python3 for the
sandboxed shell, issue #97), and this owner-run runbook.

**Execution boundary.** No production access exists from agent or CI
environments, and none is needed: every command below is run by the owner
(`root@reisinger.pictures`) from a machine with SSH access. Secret values are
generated and entered only on the host; nothing secret is committed.
**Fresh start:** Hans state is new — there is no OpenCode data migration, and
the rollback path does not need one either.

## What ships

| Piece | Path | What it is |
| --- | --- | --- |
| Hans overlay | `compose.hans.yaml` | `hans` service + artifact/memory/documents sidecars + `stt` dictation sidecar (profile `hans`), `bff` switched to `BACKEND_MODE=hans`, hardened sidecars (issue #97) |
| Derived Hans image | `deploy/hans/Dockerfile`, `deploy/hans/requirements.lock`, `deploy/hans/constraints.txt` | `openchat-hans`: the pinned Hans release plus python3 and the locked document toolset for the *sandboxed* shell (issue #97; never an MCP server) |
| STT sidecar image | `deploy/Dockerfile.stt` | whisper.cpp server built from pinned source with the sha256-verified ggml model baked in (issue #88; contract and sizing in [`03-dictation.md`](03-dictation.md)) |
| LLM egress proxy | `deploy/llm-proxy/proxy.py` | small stdlib-only Python sidecar (profile `hans`) in front of the OpenCode Go endpoint: Hans' streaming client gives the public endpoint only 200 ms for response headers, so Hans talks to `http://llm-proxy:8899/v1` instead. It answers `200 text/event-stream` at once and streams the upstream body; a plain reverse proxy is not enough because it forwards the upstream headers only when they arrive (measured 0.37 s). Forwards the caller's key, stores none, writes no access log. |
| Artifact sidecar image | `deploy/Dockerfile.artifact-tool`, `packages/artifact-tool/src/http.ts` | the artifact MCP tool over stateless HTTP JSON-RPC (shared transport in `packages/mcp-http`) |
| Memory sidecar image | `deploy/Dockerfile.memory-tool`, `packages/memory-tool/src/http.ts` | the memory MCP tool over the same shared transport |
| Documents sidecar image | `deploy/Dockerfile.documents-tool`, `packages/documents-tool/src/http.ts` | the two chat-file documents tools over that transport, with a BFF-owned `/internal/documents` implementation (issue #107) |
| Hans MCP seed | `deploy/hans/seed-hans-mcp.py` | upserts five `url` servers (three sidecars, the Google service's Gmail/Calendar paths) + `openchat` role into `hans.json`, once/refresh, mode 0600, tokens never printed; `--check` verifies drift read-only |
| Stack env template | `deploy/env.example` (Hans section) | every overlay variable; the root `.env.example` only documents the BFF-read subset |

## The overlay in one page

- Apply on top of the base file, always with the profile:
  `docker compose --profile hans -f compose.dev.yaml -f compose.hans.yaml …`.
  Without `--profile hans` Compose refuses the merged project (`bff` depends
  on the profiled `hans` service) — deliberate fail-closed behaviour.
- `hans` has **no published port** and no `edge` membership: the BFF reaches
  it on `backend`, Hans' own outbound MCP calls reach the sidecars on the
  internal `sidecars` network, and Hans keeps provider egress on `backend`.
  The sidecars sit **only** on that internal network (no `backend`, no
  egress): Hans and the BFF are its other members, and the sidecars call
  only the BFF's `/internal/*` routes. Its healthcheck is the image's own
  probe (`GET /api/health`); the BFF waits for `service_healthy`.
- Tool code never runs inside the Hans process. The sidecars keep calling
  the BFF's `/internal/artifacts`, `/internal/memory` and `/internal/documents`
  routes with their own shared tokens, exactly as the in-OpenCode stdio tools
  did. Each sidecar has a **distinct** internal token; none carries a second
  service credential.
- The **python tool is not registered** on Hans (issue #65 decision): Hans
  MCP servers run outside the per-user sandbox with the server process
  environment, so a stdio python entry would execute model-supplied Python
  unsandboxed. The agent's own sandboxed `shell` is the only Python path on
  this backend, and the derived `openchat-hans` image (issue #97) supplies
  `python3` + `markitdown` to it. The `documents` service from the base file still
  runs on `backend` with its own `DOCUMENTS_TOKEN`; the BFF is its only
  caller. The documents sidecar has **no workspace mount and no service
  token**: it forwards a template path and placeholder values, and the BFF
  reads the bytes, calls `/fill` or `/convert`, writes the outputs into the
  chat folder and stores the artifact cards. No template byte enters the
  model context or the MCP sidecar (issue #107).
- **`deploy/remote/*` is reworked for Hans in #66** (see "Remote overlay" and
  the VPS reactivation runbook below). `deploy.sh` renders **three** compose
  files (`compose.dev.yaml`, `compose.hans.yaml`, `deploy/remote/compose.yaml`)
  under `--profile hans`, `env-bootstrap.sh` generates every `HANS_*` and
  `*_MCP_TOKEN` plus `DOCUMENTS_INTERNAL_TOKEN`, the `hans-data` loop disk
  replaces the legacy `opencode-data` volume, `backup.sh` archives that disk as `.env`-grade,
  and the Caddy fragment proxies `chat.`/`artifacts.` only. No secret is added
  by hand after bootstrap. The predecessor OpenCode scripts were removed with
  the Code surface (see "Predecessor removal" below).
- The memory caps follow the sibling pattern (`hans` 2g/512m reservation —
  owner-adjustable; the single binary plus its sandboxed commands share the
  container cgroup).
- Every sidecar is hardened (issue #97): `cap_drop: [ALL]`, no-new-privileges,
  Docker's default seccomp profile, read-only rootfs + bounded `/tmp` tmpfs,
  resource caps, and only the internal network it needs. See "Sidecar
  hardening" below; the `hans` service is deliberately exempt (the supervisor
  hands sandbox commands their per-user UIDs).

### Hans image: derived `openchat-hans` over the pinned release

The `hans` service runs the derived deployment image `openchat-hans` (issue
#97), built from `deploy/hans/Dockerfile`:

```dockerfile
ARG HANS_BASE_IMAGE=ghcr.io/all-the-rest/hans:0.21.1-backend@sha256:478421b9619f1c553e4fa2cee41557cee1143d2215dc834140a615947cf1c40a
FROM ${HANS_BASE_IMAGE}
# … python3 + pip, then the full locked closure with --no-deps --require-hashes …
```

- **Base pin.** `compose.hans.yaml` passes
  `HANS_BASE_IMAGE: ${HANS_IMAGE:-ghcr.io/all-the-rest/hans:0.21.1-backend@sha256:478421b9619f1c553e4fa2cee41557cee1143d2215dc834140a615947cf1c40a}` to the
  build, so `HANS_IMAGE` is only a base-image override (for example a local
  Hans checkout built as `<tag>`), never the service image. The pin is always
  raised to the latest release (owner decision 2026-12-17): review Hans'
  config migrations and re-run the adapter follow-ups in
  [`37-hans-backend.md`](37-hans-backend.md) before deploying a bump. Never
  point it at `latest` or an invented registry tag;
  `apps/server/test/hans-image.test.ts` keeps the compose pin, the
  Dockerfile default and this document equal.
- **Digest.** The pin carries the manifest digest next to the tag, so a
  re-pushed tag cannot change what is built. To bump: pick the release tag,
  read its digest (`docker manifest inspect --verbose <image>` or the
  `Docker-Content-Digest` header of the registry manifest) and replace the
  full `tag@sha256:…` string in every file that names it (the test lists
  them).
- **Toolset.** `deploy/hans/constraints.txt` is the direct intent:
  `markitdown` (docx/pptx/pdf extras), `python-docx`, `openpyxl`, `pypdf` and
  `Pillow`. `deploy/hans/requirements.lock` is the full pip closure, every
  distribution `==`, generated from the built image; the Dockerfile installs
  it with `--no-deps` into the system dist-packages, with no apt package
  beyond `python3`/`python3-pip`. The set can grow by editing the intent,
  regenerating the lock and rebuilding. xlsx is deliberately not an extra:
  `openpyxl` is installed directly, and markitdown's xlsx extra pulls pandas
  (markitdown core already brings magika → onnxruntime and numpy). Accepted
  gaps: apt packages are not pinned, and the base is a tag, not a digest.
- **Sandbox PATH.** The Hans sandbox clears the environment and fixes PATH to
  the image's system path (whose first entries are `/usr/local/sbin` and
  `/usr/local/bin`); `/opt` is readable but off PATH. pip's console scripts
  land in `/usr/local/bin`, and the image adds
  `/usr/local/bin/python3 -> /usr/bin/python3`, so both `python3` and
  `markitdown` resolve inside the sandbox. There is deliberately no venv.
- **Security.** No secrets, no ports, no `USER` change and no runtime
  network: the image only adds packages. Python stays out of MCP and runs
  only through the native sandboxed shell (Landlock/seccomp, per-user UID,
  workspace + tmp, no network by default).

The image is built with the stack and tagged
`openchat-hans:${OPENCHAT_TAG:-local}`; the service sets
`pull_policy: build` so Compose builds the local tag instead of pulling a
squattable registry name. A rollback reuses an already-built tag with
`docker compose up --no-build`:

```sh
docker compose --profile hans -f compose.dev.yaml -f compose.hans.yaml build hans
```

### Browser binary and updates

The Chromium-based browser binary is operator-supplied on the host: it is
neither bundled in the OpenChat/Hans image nor installed by Hans, and nothing
inside the sandbox updates it. Hans validates the pinned executable at start
(absolute, canonical, executable, not writable by the sandbox UID/GID class)
and `hans doctor` reports its sanitized status, including the detected version
read from `<binary> --version` (only the first dotted numeric token).

Updates therefore happen on the host, independently of an OpenChat deploy:
patch or replace the binary, keep the configured path stable, restart Hans so
it re-validates the pin, and re-run `hans doctor`. OpenChat only renders frames
and sends whitelisted input over the documented browser protocol, so a browser
update needs no OpenChat release, adapter change or configuration change. The
operator owns version pinning, CVE monitoring and the supply chain of that
binary; the per-user browser profile holds cookies and logins and is
credential-equivalent.

## Sidecar hardening (issue #97)

Every MCP sidecar (`artifact-tool`, `memory-tool`, `documents-tool`, the
Google service) and the `stt` sidecar runs with:

| Control | Value | Why |
| --- | --- | --- |
| Capabilities | `cap_drop: [ALL]`, no `cap_add` | none of them needs a Linux capability: they run as non-root, bind high ports and write only their own volume/tmpfs |
| Privilege escalation | `no-new-privileges:true` | setuid binaries cannot gain privileges |
| seccomp | Docker's default runtime profile (no `seccomp=` override anywhere) | the default blocks the dangerous syscall set; an override could only weaken it |
| Root filesystem | `read_only: true` + a bounded `/tmp` tmpfs (16 MiB; Google, `stt` and `llm-proxy` as documented at their service) | nothing writes to the image |
| Resources | `mem_limit`, `mem_reservation`, `pids_limit`, `cpus` | bounded blast radius |
| Network | only the network it needs: `sidecars`; `googlenet` + `google-egress` for the Google service; `sttnet` for `stt`; `backend` for `llm-proxy` (it is Hans' provider egress path). Never `edge`, never a published port | reachable only by its intended peers |

The `hans` service is deliberately **not** `cap_drop: [ALL]`: the supervisor
runs as root to hand every sandbox command its own per-user UID, so it needs
setuid/setgid/chown. Landlock and seccomp constrain what those commands may
do. `apps/server/test/hans-sidecar-hardening.test.ts` pins these static facts
and `apps/server/test/remote-compose-merge.test.ts` the merged render.

`llm-proxy` is the one sidecar on `backend`: it is Hans' provider egress path,
and the only sidecar that must answer before its upstream does. It runs as the
unprivileged user 10001 with no capabilities, a read-only rootfs and a small
`/tmp` tmpfs (it writes nothing else).

## Execution boundaries (issue #97)

Who may execute what. The "never" column is as load-bearing as the allowed
one.

| Executor | May run | Never | Enforced by |
| --- | --- | --- | --- |
| Sandboxed agent shell (Hans) | shell commands as the per-user UID, including `python3`/`markitdown` from the derived image; workspace + `/tmp`; no network by default | another user's tree, the host, or the sidecars; unsandboxed execution | Hans `sandbox` config, `HANS_SANDBOX_RUNTIME=landlock` (compose), `hans sandbox probe` (runbook step 3) |
| Hans supervisor / MCP client | outbound HTTP to the URL sidecars with their bearer tokens | any stdio MCP server; executing tool code in its own process | `hans.json` seeded URL-only (`deploy/hans/seed-hans-mcp.py`), `apps/server/test/hans-seed-config.test.ts` |
| Artifact MCP sidecar | `POST /internal/artifacts*` (artifact and document cards) on the BFF with `ARTIFACT_INTERNAL_TOKEN`, scoped to the Hans-verified principal's store and sessions | the memory/documents routes, the documents service, workspace files, another user's store | `artifacts-internal.test.ts`, `artifacts-documents-internal.test.ts`, `internal-token-scope.test.ts`, `internal-principal-isolation.test.ts` |
| Memory MCP sidecar | `POST /internal/memory` with `MEMORY_INTERNAL_TOKEN`, scoped to the principal's memory store | the artifact/documents routes, another user's memory | `memory-route.test.ts`, `internal-token-scope.test.ts`, `internal-principal-isolation.test.ts` |
| Documents MCP sidecar | `POST /internal/documents` with `DOCUMENTS_INTERNAL_TOKEN`, scoped to the principal's store and its own chat folder | the artifact/memory routes, `DOCUMENTS_TOKEN`, workspace bytes, another user's chat folder | `documents-internal.test.ts`, `internal-token-scope.test.ts`, `internal-principal-isolation.test.ts` |
| Headless documents service | fill/convert work for the BFF, on `backend` (a bridge shared with Hans and the BFF) | serving a caller without `DOCUMENTS_TOKEN`: any `backend` peer can reach the port, but only the BFF holds the token | `compose.dev.yaml` (`documents`, `DOCUMENTS_TOKEN`), `packages/python-tool/test/env-documents.test.ts`, `remote-compose-merge.test.ts` |
| Google service | HTTPS to Google on `google-egress`; Gmail/Calendar MCP paths with per-path bearers | any other network or peer | `compose.hans.yaml` (`google-service`), `hans-compose.test.ts` |
| Derived-image Python | only inside the sandboxed-shell row above | MCP registration, unsandboxed execution, network | `apps/server/test/hans-image.test.ts`, `hans-seed-config.test.ts` |

Cross-route token denial is pinned with four equal-length, distinct secrets in
`apps/server/test/internal-token-scope.test.ts`: the artifact, memory and
documents MCP tokens are refused on each other's routes, and the documents
service token opens none of the three MCP routes. The documents MCP token's
own-route acceptance lives in `documents-internal.test.ts`.

### The principal chain: Hans → sidecar → BFF (#97)

The bearer token says *which sidecar* is calling; it says nothing about *which
user* the tool call runs for. Two signed hops carry that, and neither trusts a
bare header:

1. **Hans → sidecar.** For an HTTP `tools/call`, Hans sends
   `x-hans-user`, optional `x-hans-session`, `x-hans-assertion-ts` and
   `x-hans-assertion`: HMAC-SHA256 (hex) over
   `hans-mcp-principal-v1\n<ts>\n<server>\n<tool>\n<user>\n<session>` with the
   server's `principalSecret` (`HANS_MCP_PRINCIPAL_SECRET` in the sidecar,
   `HANS_MCP_SERVER_NAME` for the server name). `packages/mcp-http/src/principal.ts`
   verifies it for `tools/call` only; a missing, stale or forged assertion is
   refused with JSON-RPC error `-32001` before any tool code runs.
2. **Sidecar → BFF.** After verifying, the sidecar re-signs the *verified*
   user/session with its existing internal token and sends
   `x-openchat-principal`, `x-openchat-principal-session`,
   `x-openchat-principal-ts` and `x-openchat-principal-assertion`: HMAC-SHA256
   over `openchat-internal-principal-v1\n<ts>\n<scope>\n<user>\n<session>`
   (`@openchat/contracts/internal-principal`, node-only subpath). The scope is
   pinned per route (`memory`, `artifacts`, `documents`), so an assertion
   minted for one surface cannot be replayed on another, and the ±60 s
   timestamp window bounds replay.

The BFF (`apps/server/src/internal-principal.ts`) checks that second envelope,
refuses an unknown or disabled account, and runs the store work inside
`runWithHansUser(principal)` so `createOwnedStore` selects *that account's*
directory (`owners/<hash>`) instead of the owner's legacy one. A named session
must also belong to the principal (`SessionOwners`): the memory route has no
session, the artifact-document write checks the body's `sessionID`, and the
documents route checks the session id inside `templatePath`. Without
`HANS_SSO_HEADER` the deployment is single-owner: the envelope is still
verified if present (a forged one is refused), but no principal is applied, so
the legacy owner path and directories are unchanged.

Pinned by `packages/contracts/src/internal-principal.test.ts`,
`packages/mcp-http/test/principal.test.ts`,
`apps/server/test/internal-principal-auth.test.ts` (missing/forged/stale/
foreign-scope/unknown/disabled refused, wrong bearer first),
`apps/server/test/internal-principal-isolation.test.ts` (A's write lands in A's
store and is unreadable to B; a foreign session is refused) and
`apps/server/test/hans-seed-principal.test.ts` (the seeded `principalSecret`).
The index re-put on a memory mutation is scoped too: `SessionOwners` filters
every put to sessions owned by the current principal, so A's rendered memory
never enters B's chat (`memory-injection.test.ts`).

Known limit of both envelopes: they sign the timestamp, server, tool, user and
session, but **not the tool arguments**. A captured header set can be replayed
with different arguments inside the ±60 s window by a party that also holds the
transport bearer token. That is accepted: the sidecars are reachable only on
the internal network (never published), the bearer is the transport
authentication, and the BFF validates every argument it receives. Closing it
would need Hans to sign the request body, which is a Hans change, not an
OpenChat one.

## Prerequisites (owner to confirm on the host)

- Docker with Compose v2 (`docker compose version`), network access to pull
  the pinned Hans base image and the pinned PyPI packages at build time, and
  enough RAM/disk for the stack (the derived Hans build additionally needs
  apt/pip headroom).
- This repo at the commit you intend to run. (A sibling Hans checkout is
  only needed for the local-build override above.)
- Landlock available to containers on the host kernel — verified by the
  probe in step 3, not assumed.
- The host facts measured for the previous deployment (48 GiB free,
  `MemAvailable` ≈ 3.6 GiB beside the predecessor stack) are history, not a
  promise: re-measure before sizing the `hans` caps or its disk.

## Runbook (owner-run, in order)

Paths below assume the stack directory is the OpenChat checkout with `.env`
beside `compose.dev.yaml`. Adjust once, then keep the commands verbatim.

### 1. Create the `.env` (host only, mode 0600) — before any Compose command

Every `docker compose` invocation interpolates the whole merged project and
refuses missing `:?` secrets, so the `.env` exists **before** the first
`config`/`build`/`up` below.

```sh
install -m 600 deploy/env.example .env
```

Fill every secret on the host — placeholders are empty on purpose and
Compose refuses to interpolate a missing one:

- BFF stack secrets as today (`SESSION_SECRET`, `ARTIFACT_SIGNING_KEY`,
  `ARTIFACT_INTERNAL_TOKEN`, `MEMORY_INTERNAL_TOKEN`, `DOCUMENTS_TOKEN`,
  `DOCUMENTS_INTERNAL_TOKEN`, origins, ports).
- `HANS_ADMIN_PASSWORD` — Hans `admin` password, first boot only (step 3;
  clear it from `.env` right after that first boot).
- `HANS_PASSWORD` — password of the dedicated Hans service user the BFF
  authenticates as (step 4 creates that user with the same value).
- `ARTIFACT_MCP_TOKEN`, `MEMORY_MCP_TOKEN`, `DOCUMENTS_MCP_TOKEN`,
  `GMAIL_MCP_TOKEN`, `CALENDAR_MCP_TOKEN`, `EMAIL_MCP_TOKEN` — bearer tokens
  Hans presents to the sidecars, the Google MCP paths and the email sidecar;
  generate with `openssl rand -hex 32`.
  **Six separate token pairs:** each `*_MCP_TOKEN` is Hans → sidecar (Gmail
  and Calendar are two paths of one `google-service`, and must differ from
  each other), each `*_INTERNAL_TOKEN` is sidecar → BFF, and
  `DOCUMENTS_TOKEN` is BFF → the headless documents service. A value must
  never be shared across those roles. The email sidecar additionally needs
  `EMAIL_SECRET_KEY` (32 bytes, base64, BFF only) for its mailbox store, see
  `docs/implementation/65-email.md`.
- `HANS_MCP_PRINCIPAL_SECRET` — HMAC secret for the per-call MCP principal
  (#97, `openssl rand -hex 32`, distinct from every token). Hans signs each
  `tools/call` with it, the three OpenChat sidecars verify it, and the BFF
  scopes the call to that user. **Required once `HANS_SSO_HEADER` is set**
  (the multi-user identity): the seed script refuses to write the config
  without it, and the BFF refuses every internal call that carries no
  principal in that mode. A single-user stack may leave it empty; compose then
  starts the sidecars without a verifier (fail closed is at the BFF, which in
  that mode keeps the owner path).
- `STT_URL` is opt-in for server dictation: leave it unset to keep the
  overlay default `http://stt:8090/v1` (the in-stack whisper.cpp sidecar,
  issue #88), or set it empty (`STT_URL=`) to run dictation browser-only on
  the on-device model. The owner's deployment runs browser-only, so the
  optional `stt` sidecar stays unused there. Set `STT_THREADS` to host cores
  minus one (minimum 1) only when the sidecar is used — run `nproc` yourself
  and write the number (compose does not expand shell formulas in `.env`;
  default 3 assumes a 4-core host, and no core count is recorded for the VPS
  in these docs — measure it here, keep `STT_THREADS` ≤ `STT_CPUS`, and
  re-check `MemAvailable` before first `up`).
- `OPENCHAT_PASSWORD` xor `OPENCHAT_PASSWORD_HASH` as today. Remember the
  `$$` escaping rule for values containing `$`
  ([`20-remote-deploy.md`](20-remote-deploy.md)): a generated password with
  `$` must be written doubled, or login silently never succeeds.

Provider/model for Hans are **not** env vars in this overlay (an empty
`HANS_PROVIDER` would override the config with an invalid empty type). They
live in `/data/hans.json` — step 4.

### 2. Pull and build

```sh
git pull            # record the HEAD you deploy
docker compose --profile hans -f compose.dev.yaml -f compose.hans.yaml build hans artifact-tool memory-tool documents-tool bff artifact-host stt
```

Building `hans` pulls the pinned base image and layers python3 + the pinned
toolset on it (`deploy/hans/Dockerfile`); building the sidecars builds only
their three tool packages plus the shared MCP transport package. The
documents wrapper also reuses the python tool's validation, template and
rendering modules — no sandboxed interpreter is installed in the sidecar.
Building `stt` additionally compiles the pinned whisper.cpp and downloads +
sha256-verifies the ggml model (a model-pin mismatch fails this build loudly
— by design).

### 3. First boot: create the Hans config, then prove the sandbox

```sh
docker compose --profile hans -f compose.dev.yaml -f compose.hans.yaml up -d hans
docker compose --profile hans -f compose.dev.yaml -f compose.hans.yaml exec hans hans sandbox probe
```

The entrypoint creates `/data/hans.json` (mode 0600) with the `admin`
account from `HANS_ADMIN_PASSWORD` when no config exists, then starts the
server with `sandbox.runtime = "landlock"` (the image default, fail-closed).

Expected: the probe prints JSON with `"ok": true` and `"abi" >= 1`. The deploy
driver repeats this probe in a throwaway candidate container before its swap
("Remote overlay" below); on the keyless deploy-agent path (issue #220) this
manual step remains the only probe.

**Clear the admin password now.** The entrypoint consumed
`HANS_ADMIN_PASSWORD` to create `/data/hans.json`; it is never read again
while that config exists. Remove the value from `.env` so the secret does not
sit in a second file. The compose interpolation is optional
(`${HANS_ADMIN_PASSWORD:-}`, #222), so every later compose command keeps
working with the empty value.

> **If the `hans-data` volume is ever recreated**, `/data/hans.json` is gone
> and a new first boot needs a real `HANS_ADMIN_PASSWORD` again: set one
> deliberately and clear it after the probe. The entrypoint refuses to start
> when the config is missing and no password is set - it never invents one.

**If the probe reports `ok: false`: stop.** Do not "fix" it by setting
`HANS_SANDBOX_RUNTIME=auto` or `local` in production — `local` is a
filesystem-only development mode with no kernel boundary, and `auto` falls
back silently-ish to it. The fallback decision is: fix the host/kernel/
Docker configuration (Landlock-capable kernel, no seccomp profile blocking
it), or do not deploy Hans on this host. Running unsandboxed is not an
option this overlay offers.

### 4. Service user, encryption key, provider — edit `hans.json` while stopped

```sh
export HANS_ADMIN_PASSWORD=$(openssl rand -hex 16)  # throwaway only, see step 3
docker compose --profile hans -f compose.dev.yaml -f compose.hans.yaml stop hans
docker volume inspect openchat_hans-data --format '{{.Mountpoint}}'   # <MP>
```

Edit `<MP>/hans.json` (keep mode 0600; Hans refuses a readable config):

- **Service user.** Create the hash with a one-off container (works while
  `hans` is stopped; the entrypoint passes through because the config now
  exists):

  ```sh
  export HANS_ADMIN_PASSWORD=$(openssl rand -hex 16)  # throwaway only, see step 3
  read -rs HANS_PW_INPUT
   docker compose --profile hans -f compose.dev.yaml -f compose.hans.yaml run --rm hans hans hash "$HANS_PW_INPUT"
  unset HANS_PW_INPUT
  ```

  Secret-handling tradeoff, verified against the Hans CLI source: `hans hash`
  takes the password **only as argv** — no stdin or environment form exists.
  The leading space keeps the compose line out of shell history, `read -rs`
  keeps the typed password off the terminal and out of history, and the
  variable is unset afterwards; the value is still briefly visible in the
  host/container process list for the one-off container's lifetime. If that
  is unacceptable on your host, generate the hash on a trusted workstation
  instead and paste only the printed hash (hashes are safe to copy). Owner
  to confirm which side they run it on.
  Add to `users[]`:
  `{"username": "hans", "passwordHash": "<printed hash>", "role": "openchat"}`
  (`HANS_USERNAME` in `.env` must match). The `openchat` role is created by
  the seed script in the next step; a user naming an undefined role will not
  start cleanly — run the seed before the next start.
- **Encryption key (recommended).** Same one-off form — `keys generate`
  takes no arguments and prints a fresh 32-byte key:
  `docker compose --profile hans -f compose.dev.yaml -f compose.hans.yaml run --rm hans hans keys generate`
  (same shell: the throwaway exported above satisfies interpolation)
  Put the printed base64 into `encryption.key`. Without it the master key
  derives from `config.secret`; rotating `secret` later makes existing rows
  unreadable.
- **Provider (OpenCode Go).** Set `provider` in `hans.json`:
  `"type": "openai"`, `"baseUrl": "http://llm-proxy:8899/v1"`, `"model"`
  to an id from `GET https://opencode.ai/inference/go/v1/models` and
  `"apiKey"` to an OpenCode console key. Hans' accepted types are `openai`,
  `anthropic`, `system-one`/`jev`, `none` and `fake` (plus `baseUrl`,
  `model`, `apiKey` as the type requires — see Hans'
  `docs/provider-formats.md`); a fresh config has `"type": "none"`: the UI
  works, no model replies.
  - Do **not** use `type: "opencode"`: that provider type talks to a running
    `opencode serve` instance's own API, not to the OpenCode Go model API.
  - `baseUrl` points at the `llm-proxy` sidecar, not at the public endpoint.
    Hans' streaming client gives the upstream only 200 ms to send response
    headers (`timeout_read(200ms)` in `src/provider_stream.rs`); the direct
    HTTPS request fails inside that window with a transport error and no HTTP
    status, while the same key works with curl/python from the same container.
    The proxy answers at once and streams the SSE body unbuffered
    (`deploy/llm-proxy/proxy.py`); the model list is reachable through it as
    `GET http://llm-proxy:8899/v1/models`.
  - The `apiKey` sits in this 0600 file only and is forwarded by the proxy,
    never stored there; admins can later rotate it live via
    `PUT /api/admin/providers/<modelId>/key` without a restart.
- **Sandbox network.** Hans 0.13 first boot writes an explicit
  `sandbox.allowNetwork: true` (its open default). Set it to `false` while
  editing `hans.json` unless outbound access is a deliberate, declared
  override (`HANS_ALLOW_NETWORK=1`, see below); the seed `--check` and deploy
  fail on an undeclared `true`. The default `sso` block (`mode: "off"`, empty
  `trustedProxies`) is inactive and passes for password deployments.
- **BFF authentication rate.** Hans charges every Basic-authenticated request
  against a per-peer-IP `limits.loginPerMinute` token bucket. The BFF uses
  Basic auth for each Hans API call while trusted-header SSO is disabled, so the seeder
  requires at least 600/minute to keep ordinary app traffic from receiving
  Hans 429 responses. This permits an initial burst of 600 requests per peer,
  then refills at 10/second; it is not a strict 10/second cap. Every peer that
  can reach Hans gets this budget (the BFF and the three MCP sidecars on the
  internal `sidecars` network). Hans is not host-published; the credential and
  API remain on internal Docker networks. Higher owner-selected values are
  preserved; Hans' explicit `0` sentinel (unlimited) is also preserved. In
  trusted-header SSO mode Basic auth is disabled, so this higher floor is not
  required and the configured rate limit is left unchanged.
- **Hans user provisioning.** With SSO active the seeder writes
  `sso.autoCreateUsers: true` (#203): an unknown principal forwarded over the
  trusted header is created on its first request, so accounts added or removed
  at runtime do not wait for a deployment. Without `HANS_SSO_TRUSTED_PROXY`
  the flag is kept `false`. The BFF account store stays the authority for
  roles and disabled state: invite acceptance, role changes and
  disable/enable are mirrored through Hans' live admin API
  (`packages/opencode/src/hans-user-admin.ts`).
  During the rollback window to Hans 0.13, do not disable Hans users through
  Hans' new v0.14 admin API: v0.13 does not enforce the `disabled` field.

Then seed the MCP entries (dry run first). Export **only** the six MCP
token variables and the principal secret out of `.env` — never source the
whole file into your shell (it would leave every stack secret in that shell's
environment):

```sh
python3 deploy/hans/seed-hans-mcp.py --config <MP>/hans.json --dry-run
export ARTIFACT_MCP_TOKEN=$(sed -n 's/^ARTIFACT_MCP_TOKEN=//p' .env)
export MEMORY_MCP_TOKEN=$(sed -n 's/^MEMORY_MCP_TOKEN=//p' .env)
export DOCUMENTS_MCP_TOKEN=$(sed -n 's/^DOCUMENTS_MCP_TOKEN=//p' .env)
export GMAIL_MCP_TOKEN=$(sed -n 's/^GMAIL_MCP_TOKEN=//p' .env)
export CALENDAR_MCP_TOKEN=$(sed -n 's/^CALENDAR_MCP_TOKEN=//p' .env)
export EMAIL_MCP_TOKEN=$(sed -n 's/^EMAIL_MCP_TOKEN=//p' .env)
export HANS_MCP_PRINCIPAL_SECRET=$(sed -n 's/^HANS_MCP_PRINCIPAL_SECRET=//p' .env)
python3 deploy/hans/seed-hans-mcp.py --config <MP>/hans.json
python3 deploy/hans/seed-hans-mcp.py --config <MP>/hans.json --check
unset ARTIFACT_MCP_TOKEN MEMORY_MCP_TOKEN DOCUMENTS_MCP_TOKEN GMAIL_MCP_TOKEN CALENDAR_MCP_TOKEN EMAIL_MCP_TOKEN HANS_MCP_PRINCIPAL_SECRET
```

The `--check` run is the post-seed verification step: read-only, it compares
the exported `.env` tokens and the seed expectations (all six `url` servers
with matching bearer `auth`, a matching `principalSecret` on the three
BFF-side sidecars, `general`/`build` allowlists with `plan` clean, the
`openchat` role's grants, **no** `sandbox.sharedFolders`,
`sandbox.allowNetwork: false` (Hans' own default is true; `true` passes only
with `HANS_ALLOW_NETWORK=1` exported, and then with a warning), no stdio MCP
entry, and config mode 0600) against `hans.json` and exits non-zero naming each
drift — the token values themselves are never printed. Re-run it after any
manual `hans.json` edit or token rotation in `.env` instead of trusting the
file by eye. Note `--check` is deliberately stricter than the seeder: extra
role grants, any shared-folder entry (which seeding strips with a warning), an
unset `allowNetwork` (Hans' open default), an explicit `true` without the
`HANS_ALLOW_NETWORK=1` declaration, a nonzero `limits.loginPerMinute` below
600, a `sso.autoCreateUsers` that is not `true` with a trusted proxy (or not
false/unset without one) and any stdio server (which seeding preserves) count
as drift here.

(The `sed` extraction is exact for the `openssl rand -hex 32` values step 1
tells you to generate — hex only, no quoting or `$` to unescape.)

### Per-user Hans principals from the account store (#99)

Hans authenticates a forwarded SSO header only for users that exist in
`hans.json` - unless `sso.autoCreateUsers` is on (it is, once the SSO block is
seeded, #203), in which case an unknown principal is created on its first
request. The seeder run below still bootstraps the users that exist today and
removes orphans; after it, account changes are handled at runtime and need no
deployment. Once the BFF forwards identities (and only then), provision them
from the BFF account store (`accounts.json` in the `accounts` volume, mode
0600) with the same seeder:

```sh
python3 deploy/hans/seed-hans-mcp.py --config <MP>/hans.json \
  --accounts <accounts-volume-mountpoint>/accounts.json --check   # read-only first
python3 deploy/hans/seed-hans-mcp.py --config <MP>/hans.json \
  --accounts <accounts-volume-mountpoint>/accounts.json
```

Every enabled account becomes a Hans user named by its opaque id (`u_...`,
reserved for this seeder): role `admin` for a super-admin, `openchat`
otherwise, with a scrypt hash of a random discarded password (SSO users never
log in with a password). Keep the `HANS_MCP_PRINCIPAL_SECRET` export from the
seed step above: under header SSO, `--check` also verifies the servers'
`principalSecret` against it. There is no separate observer user: the BFF keeps one
event hub per principal (#99), and each hub runs as its own user. Disabled or
deleted accounts are removed from the config on the next run; unmanaged users
(`hans`, `admin`) are never touched. The run is idempotent and `--check`
reports missing, role-drifted or orphaned managed users. `deploy.sh` runs the
same check with `--accounts` when the accounts volume is mounted, so a deploy
cannot enable the header trust while principals are missing; enabling
`HANS_SSO_TRUSTED_PROXY`/`HANS_SSO_HEADER` stays a separate owner decision.
The cutover, its two-user acceptance and the rollback are documented in
`63-hans-sso-activation.md`.

### Runtime account mirror (#205)

The account store is the authority; Hans is a mirror kept in step at runtime.
`HANS_SYNC_USER` (host `.env`, default `openchat-sync`) is the dedicated Hans
admin the BFF runs those admin calls as - never a super-admin's identity and
never the Basic service user. When `HANS_SSO_TRUSTED_PROXY` is set, the seeder
ensures that user exists in `hans.json` with role `admin`, an enabled state and
a discarded random password; it is infrastructure like `admin`/`hans`, never a
managed `u_...` principal, and `--accounts` never removes it. `--check`
reports a missing, disabled, demoted or hash-less sync user as drift.

The BFF starts the mirror when `BACKEND_MODE=hans`, the deployment uses
account identities and `HANS_SSO_HEADER` is set. Each run lists
`GET /api/admin/users`, creates/updates every account from the store (through
the same idempotent per-account mapping as invite acceptance), and sweeps
managed `u_...` users absent from the store: an enabled orphan is disabled;
an already disabled one is deleted only when it owns no sessions and Hans
accepts the delete. A refused delete or a session leaves it disabled and is
counted as kept. Unmanaged users (`hans`, `admin`, `HANS_SYNC_USER`) are never
touched, and one user's failure does not stop the others.

Cadence: hourly (`setInterval`, unref'd) plus one run shortly after boot, and
immediately after invite acceptance, role change and disable/enable. The log
line carries counts only (`created`, `updated`, `disabled`, `deleted`, `kept`,
`failed`), never usernames or secrets. Failure behaviour: a failed run is
logged and the next trigger retries; the pre-serve boot mapping still refuses
to start when Hans cannot be reached, while a later sweep never crashes the
BFF. Pre-cutover (no `HANS_SSO_HEADER`) the job is a no-op.

This upserts `openchat-artifacts`, `openchat-memory`, `openchat-documents`,
`openchat-gmail` and `openchat-calendar`
as `url` servers with bearer `auth` and `mcp:openchat-*` permissions, allows them for the
`general` and `build` agents (never `plan`), and keeps those permissions out of the
`openchat` role (it is created empty, and grants an earlier seed wrote there are
removed): the sidecar token identifies no user, so an internal route cannot yet
isolate accounts, and only Hans' built-in `admin` role (wildcard) may call them.
When `--accounts` shows more than one enabled account, the seeder also removes
the five servers from the `general`/`build` agent allowlists, because no user
boundary exists at the tool; a single enabled account keeps them. Once managed
`u_...` users exist, a run without `--accounts` refuses rather than guessing
how many accounts are enabled.
There is no python server entry, by design. If the config already carries a
`sandbox.sharedFolders` entry, the seeder removes it and says so: shared
folders are readable **and writable** by every Hans user with no per-user
mapping. The seeder also writes `sandbox.allowNetwork: false` when the key is
absent (Hans' code default is true); a fresh Hans 0.13 config already carries
an explicit `true`, so set it by hand in step 4. An explicit owner value is
preserved with a warning, and `--check` refuses an explicit `true` unless
`HANS_ALLOW_NETWORK=1` is exported (then it warns and passes) while an unset
key is always drift. For the `sso` block, `--check` accepts Hans' inactive
default (`mode: "off"`, no trusted proxies) when `HANS_SSO_TRUSTED_PROXY` is
unset and rejects any active block.

**Upgrade from a pre-#106 stack:** add `GMAIL_MCP_TOKEN` and
`CALENDAR_MCP_TOKEN` to `.env` (`openssl rand -hex 32` each, distinct), stop
Hans, re-run the seeder once, then run `--check` again. The two Google rows
only connect while the stack runs with `--profile google` (the
`google-service` lives in that profile); without it Hans shows them as
unreachable, which is expected, not drift.

**Upgrade from a pre-#161 stack:** add `EMAIL_MCP_TOKEN` and
`EMAIL_SECRET_KEY` to `.env` (hex and base64 respectively), re-seed as above
and start the `email` profile; the `openchat-email` row is unreachable until
then. `docs/implementation/65-email.md` is the email runbook.

**Workspace decision (owner, 2026-12-17): per-user, no shared folders.** Hans'
per-user workspace lives under `/data/sandboxes/<user>/workspace`. The agent
works there; a session directory is its default working directory, not its
only reachable path — a user may reach all of *their own* files, and isolation
is between users. Chat files live inside that per-user tree: the same host
source (`disks/workspace/chats`) is bound into BFF and Hans at
`/workspace/chats`, so a session's files stay addressable as
`/workspace/chats/<session>/files/...` on both sides. Multi-user layout is
#94/#99. Never set `sandbox.sharedFolders`, and never use `chmod 0777`: align
the BFF uid with the Hans per-user uid, or set POSIX ACLs that survive Hans'
chown of the per-user tree. **Operator override:** if a diagnosed need
requires sandbox network access, set `sandbox.allowNetwork: true` in
`hans.json` **and** export `HANS_ALLOW_NETWORK=1` for the `--check`/deploy
step. The seeder preserves the value with a warning; without the variable
`--check` fails, with it `--check` warns and passes: the override is always a
visible decision, never a silent default (an unset key is always drift).

**Account store (#94):** the account store, the principal-migration marker
and the import record live on a dedicated BFF-only volume (`/accounts`,
`ACCOUNT_STORE_DIR`). It is mounted into the BFF and nothing else: not Hans,
not the sandboxed agent shell or the MCP sidecars. The old
`chats/.accounts` directory inside the shared workspace is imported once on
first boot and then left as read-only history; a conflict stops the boot
instead of guessing. See
[`62-accounts.md`](62-accounts.md) for the rollback consequence.

**Live checks the owner must run (cannot be proven from source):**
1. **Nested mount:** whether the Landlock ruleset actually covers the nested
   `chat-files` bind at `/workspace/chats` inside the per-user workspace — a
   sandboxed agent command must traverse into it and read/write a BFF-written
   file. Create a chat, upload a file, and have the agent edit it in place.
2. **UID/ACL:** whether the BFF uid can write the chat directory after Hans
   has chowned the per-user tree to its session UID(s). Check from inside both
   containers; repair with an ACL, never `0777`.
3. **Fail closed:** if either check fails, stop and report. Do not disable
   Landlock (`HANS_SANDBOX_RUNTIME=local/auto`) or widen permissions to make a
   demo pass. The probe in step 3 must report `"ok": true` on this host.

### 5. Render the plan, then start the stack

```sh
export HANS_ADMIN_PASSWORD=$(openssl rand -hex 16)  # throwaway only, see step 3
docker compose --profile hans -f compose.dev.yaml -f compose.hans.yaml config --services
# expected: artifact-host, artifact-tool, bff, documents, documents-tool, hans, llm-proxy, memory-tool, stt
docker compose --profile hans -f compose.dev.yaml -f compose.hans.yaml up -d
docker compose --profile hans -f compose.dev.yaml -f compose.hans.yaml ps
```

Expected: `hans`, all three MCP sidecars, `stt`, `bff` and `artifact-host` healthy;
`documents` running; **no `opencode` and no `code-host`** container (both were
removed with the Code surface). `stt`
publishes no port (`docker compose ... port stt 8090` maps nothing) and the
BFF does not depend on it: dictation failing must degrade to a failed
dictation (`502 stt_failed` when `STT_URL` points at a broken sidecar; `503
stt_unavailable` when it is empty, i.e. browser-only dictation), never block
chat — see the troubleshooting row in
[`03-dictation.md`](03-dictation.md)'s owner smoke, which also carries the
latency acceptance check and the base-q8_0 fallback.

### 6. Smoke test and acceptance checks

The server smoke accepts a hans deployment (`mode: "hans"`):

```sh
OPENCHAT_SMOKE_URL=https://chat.example.com OPENCHAT_PASSWORD=... \
  pnpm --filter @openchat/server run smoke:remote -- --heartbeat-ms 20000
```

(Substitute the real chat origin; `OPENCHAT_PASSWORD` via environment only,
never the `--password` flag. Expected last line: `smoke: PASS`.)

Then, in order:

1. `curl -sI https://chat.example.com/healthz` → `200` (through your edge;
   locally, `curl http://127.0.0.1:8787/healthz` on the BFF loopback port).
2. Browser login at the chat origin with the OpenChat password.
3. One chat round-trip against the configured provider (a `none` provider
   answering with UI-only behaviour means step 4's provider block is wrong).
4. MCP sidecars: query the inventory as `admin` without ever putting the
   password in argv — build the Basic value from the `.env` variable in a
   shell variable, pass only the base64 header, then unset it:

   ```sh
   read -rs HANS_ADMIN_PASSWORD   # the admin password from step 1 (.env was cleared in step 3)
   ADMIN_B64=$(printf 'admin:%s' "$HANS_ADMIN_PASSWORD" | base64 -w0); unset HANS_ADMIN_PASSWORD
   export HANS_ADMIN_PASSWORD=$(openssl rand -hex 16)  # throwaway only, see step 3
   docker compose --profile hans -f compose.dev.yaml -f compose.hans.yaml exec hans \
     curl -s -H "Authorization: Basic $ADMIN_B64" http://127.0.0.1:8787/api/mcp/servers
   unset ADMIN_B64 HANS_ADMIN_PASSWORD
   ```

   Tradeoff: the base64 value is briefly visible in the host and container
   process lists while the command runs (it is not the plaintext password);
   rotate the admin password afterwards if that matters on your host.

   All MCP servers should show connected with their tools (the two Google
   rows only with `--profile google`); then ask the
   agent to write an artifact and a memory fact and confirm both land (artifact
   opens via its signed URL; the fact appears on the next memory read).
4a. **Documents (issue #107 acceptance):** upload a `.docx`/`.dotx` into a
   chat, then ask the agent to fill it through `documents_fill`. Confirm the
   filled DOCX and its PDF appear in that chat's files, both artifact cards
   open, and the model only ever saw the fixed file names and the compact
   receipt — never template bytes. `documents_convert` must do the same for
   the PDF-only path. The sidecar exposes no other tools.
5. Artifact signed-URL write/read verifies end to end (issue #66
   acceptance), including after
   `docker compose --profile hans -f compose.dev.yaml -f compose.hans.yaml restart artifact-tool`
   (with the throwaway exported in that shell; see step 3).
6. **Dictation (issue #88):** dictate one German sentence in the browser
   (mic button present ⇒ `/api/info` enabled). With server dictation enabled
   (`STT_URL` unset or set) run the latency gate in
   [`03-dictation.md`](03-dictation.md)'s owner smoke and treat it as not
   optional: acceptance is an intelligible transcript and wall time ≤ clip
   duration on *this* host; if it fails, apply the base-q8_0 fallback there
   before signing off. The owner's browser-only deployment (`STT_URL=` empty)
   uses the on-device model, so the whisper.cpp timing check does not apply
   there.
7. **Device smoke (moved from #85 into #66):** open the chat on the owner's
   notch/iOS hardware, check the safe-area insets and the keyboard-open
   composer, and record the observation on #66. The iOS Safari
   visualViewport dock offset is explicitly not planned.

## Caddy / TLS

Unchanged from [`20-remote-deploy.md`](20-remote-deploy.md): the host Caddy
container on the external `webnet` network terminates TLS and is the only
public listener; nothing in this stack publishes beyond loopback. The
existing fragment proxies `chat.` and `artifacts.` to the BFF/artifact-host
and refuses `/internal/*` at the edge — keep that refusal: the sidecars
call the BFF directly on the internal `sidecars` network, never through Caddy.

The committed Caddy fragment has no `code.` block: the Code surface was
removed on 2026-12-21. Do not add one back; there is no service behind it.

## Remote overlay (issue #66): what the driver now does

`deploy/remote/*` is reworked for the Hans stack. It is the same owner-run
driver as before, with these differences:

- `deploy.sh` exports `COMPOSE_PROFILES=hans` and renders **three** files —
  `compose.dev.yaml`, `compose.hans.yaml` and `deploy/remote/compose.yaml` — with
  `config --no-interpolate` (no secret baked into a release). It builds
  `bff artifact-host documents artifact-tool memory-tool documents-tool stt
  hans`; the Hans image is the derived `openchat-hans` build over the pinned
  release (issue #97). There is no `--with-dind`, no code-host, no `code.`
  origin. `--hans-data-size` is the only state-disk size.
- **Landlock is proven before the swap.** After the build, `deploy.sh` runs
  `hans sandbox probe` in a throwaway container of the candidate image
  (`run --rm --no-deps --entrypoint hans`, so nothing of the running stack is
  started and `hans.json` is not touched). The command exits non-zero unless it
  actually ran a command through the Landlock/seccomp helper (`"ok": true`), so a
  blocked kernel aborts the deploy with the running release untouched. Never
  make it pass by setting `HANS_SANDBOX_RUNTIME=auto`/`local`: `local` is a
  filesystem-only development mode with no kernel boundary. On the keyless
  deploy-agent path (issue #220) there is no driver hook, so the owner runs the
  same probe after `up` (step 3 below).
- `mount-disks.sh` creates four loopback disks — artifacts 2 GiB, workspace
  4 GiB, memory 1 GiB and **hans-data** (default 2 GiB) — with the
  `disks-ready` gate and `openchat-guard.sh` markers for all four. No
  `dind.img` or `opencode-data.img` is created. Sizes remain an owner
  decision re-measured before `up`.
- `env-bootstrap.sh` generates `HANS_ADMIN_PASSWORD`, `HANS_USERNAME`,
  `HANS_PASSWORD`, the six `*_MCP_TOKEN`, `DOCUMENTS_INTERNAL_TOKEN`, the
  three BFF internal tokens and the STT knobs. There is no predecessor bcrypt
  or OpenCode carry-over; the generated `OPENCHAT_PASSWORD` is read from the
  0600 `.env` on the host. Hand-written values with `$` still need doubling.
- `seed-config.sh` (OpenCode `opencode.json`) was removed with the Code
  surface. `deploy.sh` builds the candidate images and proves the Landlock
  probe before touching Hans. It then stops `hans`, applies the idempotent
  `deploy/hans/seed-hans-mcp.py` migration, and runs `--check` against the
  hans-data disk's `hans.json`, reading only the six MCP token lines out of
  `.env`. An EXIT trap restarts the release that ran before from its own tag
  and compose file if the seed or any later step before the swap fails, so
  Hans is down only for that short window. Manual first-boot seeding in step 4
  remains useful for initial setup, but is no longer a prerequisite to
  upgrading an existing deployment.
- `backup.sh` archives `.env` + hans-data + artifacts + workspace + memory +
  accounts; hans-data is `.env`-grade (0600, no secret in the manifest).
  `opencode-config` and `opencode-data` are not part of the active backup.
- `Caddyfile.openchat` has `chat.` and `artifacts.` blocks only, no `code.`,
  no basic/forward auth, `handle /internal/* { respond 404 }` retained.

## VPS reactivation runbook (owner-run, in order)

This is the single runbook for putting the Hans stack live on
`reisinger.pictures`. The manual fresh-stack validation above (steps 1–6) is
its first half: do it in a fresh stack directory, keep the current files for
rollback, and do not migrate any OpenCode state. Only then invoke the driver.
No agent or CI runs these commands; no SSH from this repository's tooling
outside the owner's laptop.

### 0. Dry run first; measure the host; fail closed

```sh
# on the owner's laptop, from the commit you intend to deploy
deploy/remote/deploy.sh --domain all.the.rest --dry-run --tag "$(git rev-parse --short HEAD)"
# on the VPS: confirm container root is not host root
docker info --format '{{json .SecurityOptions}}'   # expect a user-namespace/rootless mapping
nproc                                              # STT_THREADS = cores-1 (min 1)
awk '/^MemAvailable:/ { print $2 }' /proc/meminfo   # KiB; size hans caps beside the predecessor
df -h /                                            # free space for the four disks
docker exec caddy caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
```

**Always pass `--domain`:** the driver defaults to `reisinger.pictures`; the
examples use the live base domain `all.the.rest`. Omitting it rewrites the
Caddy fragment for the wrong vhost.

Rootless Docker or user-namespace remapping is a precondition: if container
root maps to host root, **stop** and fix the host before `up`. Never widen
permissions to work around it. The dry run prints `would: …` for sync, disks,
`.env`, the Hans seed `--check`, the eight builds, the Landlock probe, the
three-file render, `swap.sh`, Caddy and the cache trim, and ends with
`dry run: nothing was synced, built, started, mounted or reloaded`. Any secret
argument is a usage error; no value is printed. Record the planned sizes and
the deploy window.

### 1. Install the fragment and deploy

The driver's non-dry run does sync → install boot unit/disks → mount →
bootstrap `.env` **once** → build → Landlock probe → Hans seed `--check`
(Hans stopped) → three-file render → validate/swap → Caddy **last** → prune.
Caddy is last so a failed deploy never takes the host's other sites down and no
certificate is requested for a dead upstream. If any step between the Hans stop
and the swap fails, an EXIT trap restarts the release that ran before.
Confirm the render on the host before swapping by rendering the
three files yourself (`docker compose --profile hans -f compose.dev.yaml
-f compose.hans.yaml -f deploy/remote/compose.yaml config --services`):
expected services are `artifact-host, artifact-tool, bff, documents,
documents-tool, hans, llm-proxy, memory-tool, stt` plus `disks-ready`; **no**
`opencode` or `code-host` exists any more. The seed `--check` step fails the deploy loudly if
`hans.json` drifted (no token value printed).

**Secret handling.** All values are generated on the host into a 0600 `.env`;
nothing secret is in the repo, an argument, the rendered release
(`--no-interpolate`) or a log. `HANS_ADMIN_PASSWORD` is consumed on first boot
and must then be cleared from `.env`; `deploy.sh` supplies its own throwaway
(`openssl rand -hex 16`) for every interpolated compose call, so the owner
needs no retained value for later driver runs (a manual shell session uses a
fresh throwaway, see step 3). `OPENCHAT_PASSWORD` is read from the 0600 file on
the host for the first login. Rotating `*_MCP_TOKEN` in `.env` requires
re-running the seeder and `--check`; rotating `*_INTERNAL_TOKEN` requires a BFF
restart. Backups of `.env` and hans-data are 0600.

### 2. Expected outputs after the swap (owner eye)

```
GET https://chat.reisinger.pictures/healthz        -> 200 {"ok":true,"mode":"hans",...}
GET https://artifacts.reisinger.pictures/...        -> signed bytes, no code. block
docker exec caddy caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
                                                    -> Valid configuration
docker compose --profile hans -f compose.dev.yaml -f compose.hans.yaml \
  -f deploy/remote/compose.yaml -p openchat ps      -> hans + 3 sidecars + stt
                                                       + llm-proxy + bff
                                                       + artifact-host + documents up,
                                                       no opencode/code-host, no restarts
docker compose ... exec hans hans sandbox probe     -> {"ok":true,"abi":>=1} (fail closed)
bin/status.sh                                       -> exit 0, healthz mode hans
```

Then, in order: browser login, one chat round-trip with the configured
provider, an artifact signed-URL write/read, a memory write, the sidecar
handshake (`GET /api/mcp/servers` as admin, password never in argv), a
documents fill/convert smoke (issue #107), the dictation latency gate (doc03),
the per-user chat-file traversal/UID checks above, and the device smoke.
A `probe` with `"ok": false` is a **stop**: fix the kernel/Docker configuration
or do not deploy; never fall back to `local`/`auto`.

## Predecessor removal (issue #67)

The BFF has one live backend: `BACKEND_MODE` accepts only `fake` and `hans`,
the OpenCode live adapter (`packages/opencode/src/live*.ts`) and its
`@opencode/client` dependency are gone, and `compose.dev.yaml` now runs the BFF
with `BACKEND_MODE: hans`. `HANS_URL`/`HANS_USERNAME`/`HANS_PASSWORD`/
`HANS_MODEL`/`HANS_SSO_HEADER` replace the BFF's `OPENCODE_*` variables.

The **Code surface was removed** on 2026-12-21 (closing #67): `apps/code-host`,
`packages/code-ticket`, the BFF's `CODE_*` variables, the optional `opencode`
service and the `Chat | Code` switch are gone. `packages/opencode` remains as
the Hans adapter (`HansBackend`, the fake backend and the per-user helpers).

## Rollback

Hans state is fresh-start data; rolling back never needs a data migration.

On the deploy host the stack is a `releases/` tree with `current` and
`previous` symlinks, so roll back by release directory rather than by git:

```sh
ssh root@<host>
cd /opt/stacks/openchat
readlink current; readlink previous   # what runs now, what ran before
tag=$(cat previous/tag)
version=$(cat "src/$tag/VERSION")
env OPENCHAT_TAG="$tag" COMPOSE_PROFILES=hans \
  bash "src/$tag/deploy/swap.sh" --stack-dir /opt/stacks/openchat \
  --release "$(readlink previous)" --expect-version "$version"
```

`swap.sh` validates the candidate, repoints `current`, recreates the stack and
restores the previous link if the probe fails. To return to a pre-Hans release,
use that release directory with `COMPOSE_PROFILES=opencode` instead: it carries
its own compose files and BFF mode. On a developer machine (a git worktree with
no `releases/` tree), check out the release and run compose from there.

- The `hans-data` volume is left untouched by a rollback — delete it only when
  you are sure the Hans deployment is abandoned.
- The BFF's `artifacts`, `workspace` and `chat-files` disks are shared with
  the previous stack and were never written by Hans itself; only the
  sandboxed agent's own per-user workspace file writes could have added
  files there — inspect before resuming on OpenCode if that matters. There
  was no `sandbox.sharedFolders`, so one user's writes cannot spill into
  another's tree.
- If you installed a Caddy fragment for the Hans deployment, remove it the
  staged way (`deploy/remote/caddy.sh --remove` validates before moving) and
  restore the predecessor's own fragment from its backup.
- The `hans-data` disk and its secrets stay untouched: never delete it to
  "clean up" a rollback, and never point the predecessor OpenCode stack at it.

## Backup and upgrade

- **Backup:** the Hans disk (`hans.json` + `hans.db` + sandboxes) is the whole
  Hans state. `deploy/remote/backup.sh` archives it alongside `.env`,
  artifacts, workspace, memory and the BFF-only `accounts` volume; both
  secret-bearing sources stay 0600 and no value from either enters the
  manifest. Run `--dry-run` then the archive,
  and `--restore-check` before trusting it. The archive itself is 0600 and
  must live outside the stack (default `/var/backups/openchat`). Scheduling
  is owner-run; no timer is installed.
- **Upgrade:** pull this repo (record the HEAD). A Hans version bump is an
  edit to the base pin in `compose.hans.yaml` **and**
  `deploy/hans/Dockerfile` (plus this document), reviewed like code and
  always raising it to the latest release. Note that `HANS_IMAGE` now names
  the **base** image of the derived build, not the service image. Then
  rebuild the OpenChat images
  (`build hans artifact-tool memory-tool documents-tool bff artifact-host
  stt`), re-render (`config --services`), then `up -d`. Re-run the seed
  script after a Hans upgrade before starting (idempotent; refreshes entries
  if the URL/auth shape changed), followed by its `--check` verification.
  Re-run `hans sandbox probe` after any kernel/Docker upgrade.

## Troubleshooting

| Symptom | Likely cause → check |
| --- | --- |
| Compose: `service "bff" depends on undefined service "hans"` | `--profile hans` missing (deliberate fail-closed). |
| Chat/turns fail, BFF logs warn `Hans will answer 401` | `HANS_PASSWORD` ≠ the service user's password, or `HANS_USERNAME` mismatch. Re-check the `users[]` hash (step 4) and `.env`. |
| `hans` container exits on boot | `docker compose --profile hans -f compose.dev.yaml -f compose.hans.yaml logs hans` (throwaway exported, see step 3): config mode ≠ 0600, missing config without `HANS_ADMIN_PASSWORD`, service user naming the undefined `openchat` role (run the seed), or Landlock probe failure (step 3 — fix the host, do not downgrade the runtime). |
| `GET /api/mcp/servers` shows a sidecar disconnected/`needs_auth` | Sidecar unhealthy, or bearer mismatch: `ARTIFACT_MCP_TOKEN`/`MEMORY_MCP_TOKEN`/`DOCUMENTS_MCP_TOKEN`/`GMAIL_MCP_TOKEN`/`CALENDAR_MCP_TOKEN`/`EMAIL_MCP_TOKEN` in `.env` vs the `auth` values the seed wrote into `hans.json` (re-run the seed with the current `.env`). |
| Agent has no artifact/memory/documents tools | Server not allowlisted for the session's agent (`plan` never gets MCP), tools pending-review after a change (admin approves in the Hans inventory/`…/tools/:tool/approve`), or the account's Hans role lacks the `mcp:openchat-*` permissions: only Hans' built-in `admin` role (OpenChat super-admins) may call them until sidecar permissions are reopened for regular users (owner policy, #94/#99), and the seed removes any such grant from the `openchat` role. |
| Artifact write answers 401/403 from the BFF | 401: sidecar's `ARTIFACT_INTERNAL_TOKEN` ≠ BFF's. 403 `principal_invalid`: the sidecar's `HANS_MCP_PRINCIPAL_SECRET`/`HANS_MCP_SERVER_NAME` ≠ what Hans signs with (`principalSecret` in `hans.json`) or clocks differ by more than 60 s; 403 `principal_unknown`: the user has no enabled BFF account; 403 `principal_mismatch`: the call names another user's session. Memory twin: `MEMORY_INTERNAL_TOKEN`. Documents twin: `DOCUMENTS_INTERNAL_TOKEN`; its service-side credential is `DOCUMENTS_TOKEN` and is never in the sidecar. |
| MCP tool answers JSON-RPC `-32001 unauthorized principal` | Hans sent no assertion (server has no `principalSecret`; re-run the seed with `HANS_MCP_PRINCIPAL_SECRET` exported) or the sidecar's secret/server name differs from the seeded value. Never a bare-header fallback: fix the shared secret, do not bypass the check. |
| Documents tool answers 503 | BFF has neither documents token (surface off by design) or only one in production (boot refuses). Fill both `DOCUMENTS_TOKEN` and `DOCUMENTS_INTERNAL_TOKEN` in `.env` and restart the BFF. |
| `python3`/`markitdown` missing in the agent shell | The derived image was not rebuilt (or `HANS_IMAGE` overrides the base with a non-Debian Hans build): `docker compose … build hans` and check `image: openchat-hans` in `ps`. |
| Agent cannot write chat files in `/workspace/chats` | Per-user workspace live-check from step 4 first: does the Landlock ruleset cover the nested `chat-files` bind inside the per-user tree, and do the BFF/Hans UIDs (or surviving ACLs after Hans chown) agree? Do not add `sandbox.sharedFolders` or `chmod 777` to work around it. |
| Chat UI works, model never replies | Provider is `none` (fresh config) or `provider` block is wrong — check `GET /api/me` provider status as admin and the `provider` keys in `hans.json`. |
| Model call fails with a transport error and no HTTP status | `llm-proxy` not running or not reachable from Hans: `docker compose … ps llm-proxy`, `logs llm-proxy`, and `baseUrl` must be `http://llm-proxy:8899/v1` in `hans.json` (never the public endpoint: Hans allows it only 200 ms for response headers). |
| `hans sandbox probe` → `"ok": false` | Kernel/Docker profile blocks Landlock. Stop; fix the host. Production must not fall back to `local` (see step 3). |
| No mic button, or dictation answers "failed" | Browser-only deployment (`STT_URL=` empty) has no server dictation by design; with server dictation enabled, `stt` not healthy (`docker compose ... ps stt`, `logs stt`) or `STT_URL` not pointing at `http://stt:8090/v1` in `.env`. Chat otherwise works — the BFF deliberately does not depend on `stt`. Latency worse than realtime → the base-q8_0 fallback in [`03-dictation.md`](03-dictation.md). |
| Dictation dead but `stt` healthy | Failed-conversion residue filled the `/tmp` tmpfs (health reports model state only). `docker compose ... restart stt` clears it; see doc03 residual 4. |

## Known gaps (honest list)

1. **Documents on Hans — resolved (issue #107).** The two chat-file documents
   tools now have a hardened HTTP MCP sidecar backed by the BFF's
   `/internal/documents` route and the existing documents service. The
   python-runtime tools (`docx_from_text`, archives) remain unavailable on
   Hans by design; per-user ownership stays #97 and the editable-documents UI
   stays #96.
2. **Python tool.** Dropped as an MCP tool on Hans (above). The derived
   `openchat-hans` image now ships `python3` + the document toolset, so the
   sandboxed `shell` has Python (issue #97). The image build was checked by
   hand (imports + `markitdown` under a cleared environment); whether the
   deployed Landlock ruleset lets a sandbox command read those paths is an
   owner live check on the host, like the workspace checks in step 4.
3. **Remote overlay rework — resolved (issue #66).** The driver, disks, env
   bootstrap, backup and Caddy fragment now render the Hans stack: three
   compose files, `hans-data` disk, generated `HANS_*`/MCP tokens and a
   `seed-hans-mcp.py --check` verification step, a pre-swap Landlock probe,
   five-source `.env`-grade backup and a two-origin Caddy fragment. The
   predecessor scripts (`migrate-opencode-data.sh`,
   `opencode-data-preflight.sh`, `seed-config.sh`) were removed with the Code
   surface (#67); there is no rollback into it. No hand-edited token is needed
   after bootstrap.
4. **Hans image.** Resolved as the derived `openchat-hans` image over the
   pinned `ghcr.io/all-the-rest/hans:0.21.1-backend@sha256:478421b9619f1c553e4fa2cee41557cee1143d2215dc834140a615947cf1c40a` (see "Hans image" above). The
   base pin is always raised to the latest release deliberately, then the
   adapter pair is re-verified on the host. Raise it in every file that names
   it at once: `compose.hans.yaml`, `deploy/hans/Dockerfile`, docs 37/38,
   `deploy/env.example`, `.env.example`, `deploy/test/sso/{compose.yml,run.sh}`,
   `deploy/test/llm-fixture/run.sh`, and the test constants in
   `apps/server/test/hans-image.test.ts`, `hans-compose.test.ts` and
   `remote-compose-merge.test.ts` (those tests fail otherwise).
5. **Rootless Docker / user namespaces** (container-root ≠ host-root) are a
   documented precondition with a `docker info` check in the VPS runbook step
   0 — fail closed if container root maps to host root. It remains an owner
   host decision, not something this repository can enforce.
6. **Tests:** the shared MCP HTTP transport (incl. token-required
   construction and the fail-closed entrypoint guard) is unit-tested in
   `packages/mcp-http/test/http.test.ts`, with per-sidecar integration kept
   in `packages/artifact-tool/test/http.test.ts` and
   `packages/memory-tool/test/http.test.ts` and
   `packages/documents-tool/test/http.test.ts`; the documents route, its
   guards/token separation and the buffered body cap are pinned in
   `apps/server/test/documents-internal.test.ts` and
   `apps/server/test/env-documents.test.ts`; the seed script's shape and its
   `--check` drift detection are pinned by spawning it on fixtures
   (`apps/server/test/hans-seed-config.test.ts`: url-only entries, bearer
   auth, allowlists with `plan` stripped, role permissions, 0600 mode,
   idempotent rerun, unknown-key preservation, duplicate-name refusals,
   shared-folder stripping, token-free drift failures, and any stdio MCP
   server as drift); the derived image (`hans-image.test.ts`: base-pin
   equality with compose, the full pip lock, `/usr/local/bin` resolution,
   inherited runtime contract); the overlay's sidecar hardening (derived
   sidecar set) in `apps/server/test/hans-sidecar-hardening.test.ts`;
   internal networks and the `stt` sidecar's unpublished `sttnet`-only
   internal shape (members bff+stt) in `apps/server/test/hans-compose.test.ts`
   (which also pins the Dockerfile↔doc03 model sha256/commit match);
   cross-route token scoping in
   `apps/server/test/internal-token-scope.test.ts`; and the merged
   three-file render in `apps/server/test/remote-compose-merge.test.ts`. A
   live Hans handshake against the sidecars is an owner-run step-6 check,
   not CI. The `stt` latency acceptance on the target host is likewise an
   owner-run check ([`03-dictation.md`](03-dictation.md), "Owner smoke").
