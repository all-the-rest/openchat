# 14 — Deployment: compose stack, tool runtime, cutover

> **Note (#67).** The BFF's chat backend is Hans; the Hans stack and its
> runbook are in [`38-hans-deployment.md`](38-hans-deployment.md). The Code
> surface and `apps/code-host` were removed on 2026-12-21: rows and sections
> about them below are historical. This page still documents the shared
> deployment pieces (artifact host, documents service, the artifact-disk guard
> and the atomic swap).

**Status:** 2026-11-18. Implements the deployment half of issue #20: images,
`compose.dev.yaml`, the agent tool runtime, resource guards, the atomic swap and the
cutover note. Architecture: [`../architecture/03-auth-deployment.md`](../architecture/03-auth-deployment.md).
Parity source: [`../research/opencode-web-gate-parity.md`](../research/opencode-web-gate-parity.md) gaps 3–7.

Nothing in this slice was executed against a Docker daemon: no image was built
and no container was started. Everything below is validated statically — by the
`deploy/` invariant tests, by bundling the three entry points with the same
esbuild command the Dockerfiles use, and by running the bundles directly with
`node`. The manual acceptance steps are listed at the end.

## What ships

| Piece | Path | What it is |
| --- | --- | --- |
| BFF image | `deploy/Dockerfile.bff` | BFF + built SPA on one origin; the only application port |
| Artifact host image | `deploy/Dockerfile.artifact-host` | read-only byte server on `artifacts.<domain>` |
| Documents image | `deploy/Dockerfile.documents` | Debian + LibreOffice for `.dotx` → DOCX/PDF; internal only, no published port (issue #46) |
| Stack | `compose.dev.yaml` | one project, three services (bff, artifact-host, documents) |
| Swap | `deploy/swap.sh` | candidate validation, link swap, rollback, `--dry-run` |
| Env template | `deploy/env.example` | host-only `.env` skeleton, every secret empty |
| Host guard | `deploy/host/` | artifact-disk alert; systemd unit + timer + installer |
| Static serving | `apps/server/src/static.ts` | the production entry point for `apps/web/dist` |

A bucket, in order of who may reach whom:

```
internet ──TLS──▶ edge proxy (owner's Caddy, not in this file)
                    ├── bff:8787            chat.<domain>          session cookie
                    └── artifact-host:4100  artifacts.<domain>     no cookie, signed URL
                          artifacts volume (ro)
bff ──backend──▶ hans                      never published, Basic auth
bff ──backend──▶ documents:8099            never published, bearer token
```

## Why the BFF serves the SPA

`apps/server/src/index.ts` never served static files before this slice: in
development Vite does. A single-origin deployment needs one process for both, so
`static.ts` adds the smallest production entry point that was missing:

- `WEB_DIST_DIR` names the build directory. Unset (development, tests) the
  module is inert and the request goes straight to the API app.
- `GET`/`HEAD` only. `/api/*` and `/healthz` are never resolved against the
  filesystem, so a file cannot shadow a route. The reserved check reads the
  first path segment case-insensitively and ignores repeated leading slashes
  (`/API/info`, `//api/info`, `/healthz/`); the filesystem lookup below still
  uses the exact decoded path.
- `/assets/*` is cached `public, max-age=31536000, immutable` (content-hashed
  names); the shell is `no-store`, so a deploy is visible on the next load.
- A missing path with an extension is a 404, not the shell: an absent
  `/assets/app.js` must not answer `index.html`. Routes without an extension get
  the shell.
- Traversal is normalised and prefix-checked against the build directory;
  percent-encoded `..`, NUL bytes and malformed escapes fall through to the app.

`apps/server/test/static.test.ts` pins all of it. The shell stays public on
purpose: the login page is part of the SPA and every `/api/*` route enforces the
session.

## Images

All three application images share one shape:

```dockerfile
ARG NODE_IMAGE=node:24-bookworm-slim@sha256:dc26ae92…   # pinned by digest
FROM ${NODE_IMAGE} AS build      # pnpm install --frozen-lockfile --filter <pkg>…
FROM ${NODE_IMAGE} AS runtime    # tini, USER node, HEALTHCHECK
```

- **Base pin.** The digest pins the multi-arch index of `node:24-bookworm-slim`
  as published on 2026-11-18. The tag stays in the `ARG` so a bump is one line;
  a rebuild without an intentional digest change is not possible.
- **Install subset.** `pnpm install --frozen-lockfile --filter @openchat/server...
  --filter @openchat/web...` (and the corresponding single filter for the other
  two) installs the package, its workspace dependencies and nothing else. A
  lockfile/manifest drift fails the build instead of resolving silently.
- **No dev dependencies in the runtime layer.** `build:image` bundles
  `src/index.ts` with esbuild into one ESM file, so the runtime stage contains no
  `node_modules` at all — not a pruned tree, none. The invariant test asserts the
  runtime stage contains no install command. The ESM bundle carries a
  `createRequire(import.meta.url)` banner so bundled CJS dependencies (for
  example `debug` under `web-push`) can still `require` Node builtins; without
  it they crash at boot with `Dynamic require of "tty" is not supported`.
- **Signals.** `tini` is PID 1 and the entry point is exec-form, so `docker stop`
  reaches Node as SIGTERM and the SSE streams close instead of the process being
  killed after the grace period.
- **Non-root.** `USER node` (uid 1000) in every image. The BFF's `/artifacts`
  directory is created with that owner, so Docker initialises a fresh named
  volume with the same ownership.
- **Healthchecks.** BFF `/healthz` (liveness only — it stays 200 while OpenCode
  is down, per [`10-host-status.md`](10-host-status.md)); Code host `/__sign-in`
  (the anonymous liveness reach; `/__health` needs the upstream and would flap);
  artifact host `/healthz`.

The BFF, the artifact host and the documents service are `read_only` with a
`/tmp` tmpfs. The BFF mounts the artifact volume read-write; that volume is its
only writable path.

## Compose stack

`compose.dev.yaml` is one project (`openchat`), one network per trust boundary:

| Network | Members | Property |
| --- | --- | --- |
| `edge` | bff, artifact-host, edge proxy | the proxy's network; nothing else publishes |
| `backend` | bff, documents | has egress to the model providers |
| `artifacts` | bff, artifact-host | `internal: true` — no default route |

- **Published ports: two.** `127.0.0.1:${BFF_PORT}:8787` and
  `127.0.0.1:${ARTIFACT_PORT}:4100`, both loopback so the edge proxy is the TLS
  terminus. The artifact origin is the second public origin on purpose: a
  cross-origin iframe cannot send credentials, so the document is authorized by
  the signed URL alone (`?exp=…&sig=…`), the host sets no cookie, has no CORS
  header, no redirect and no write path, and carries its own CSP with
  `frame-ancestors <chat origin>`. Making it credential-bearing would break the
  design; making it unreachable would remove artifacts.
- **`TRUST_PROXY` is off by default.** The BFF's published port is on host
  loopback, where any local process can send its own `X-Forwarded-For`; trusting
  that header would let it rotate its throttle bucket on every request
  ([`11-proxy-addressing.md`](11-proxy-addressing.md)). When the edge proxy is
  the only path to the port and appends (or overwrites) the header, set
  `TRUST_PROXY=1` in `.env`; `deploy/env.example` ships `0`.
- **No backend service has a `ports:` entry or `edge` membership.** Only the
  BFF and the artifact origin are published, both on host loopback.
- **Artifact volume.** `artifacts:/artifacts` read-write in the BFF only;
  `artifacts:/artifacts:ro` in the artifact host. An invariant test asserts the
  writer set is exactly `{bff}`.
- **No profiles.** A plain `docker compose -f compose.dev.yaml up -d` starts
  bff, artifact-host and documents; the Hans overlay adds the backend and its
  sidecars.

### Upper bounds

Every service carries `mem_limit`, `mem_reservation`, `cpus`, `pids_limit`,
`restart: unless-stopped` and a rotating `json-file` log (10–20 MiB × 3 files):

| Service | Memory | Pids | CPUs |
| --- | --- | --- | --- |
| bff | 768 MiB (reserve 256) | 256 | 1.5 |
| artifact-host | 256 MiB (reserve 64) | 128 | 0.5 |
| documents | 1500 MiB (reserve 256) | 256 | 1.0 |

These are Compose v2 service attributes (`docker compose up` honours them, no
Swarm needed). They cap a runaway process; they do not replace a host quota.

## Deploy safety

`deploy/swap.sh` implements the candidate→validate→swap→rollback pattern the
predecessor used, without its secret handling:

```bash
# on the host, from the stack root (/opt/stacks/openchat)
install -m 600 deploy/env.example .env        # once; fill in the secrets
deploy/swap.sh --release releases/2026-11-18 --prepare build --dry-run
deploy/swap.sh --release releases/2026-11-18 --prepare build --expect-version 0.1.0
```

Layout and behaviour:

```
$STACK_DIR/
  .env                          host-only, 0600, never committed
  releases/<name>/compose.yaml  one candidate
  current  -> releases/<name>   what compose runs
  previous -> releases/<name>   what ran before `current`
```

1. `docker compose … config -q` on the candidate — a malformed file fails before
   any link moves.
2. Optional `pull`/`build` of the candidate images.
3. `current` points at the candidate, then `up -d --wait` reconciles the stack.
4. Validation: `/healthz` must answer `200 {"ok":true}` within `--timeout`, then
   `/api/info` must answer `200` or `401`. The probe sends no credential: `401`
   proves the route exists and the session guard runs, which is what a deploy
   needs to know; `5xx`, `404` and a dead socket fail the candidate. With `200`
   a degraded host is allowed — OpenCode being unreachable yields `200` with
   `host.reachable: false` and is not a failed deploy
   ([`10-host-status.md`](10-host-status.md)). `--expect-version` adds a
   `/healthz` version check for a client/server skew check.
5. On any failure the script restores `current` to the previous release and
   recreates it, then re-validates; a failed rollback exits non-zero with a
   message that names the host, not a secret.
6. On success `previous` records the release that just stopped running.

Idempotent: a rerun against the release `current` already points at validates
once and changes nothing (no compose invocation, no link move).
`--dry-run` prints every step (`would: …`) and touches no file, no image and no
container. `.env` reaches compose only through `--env-file`; the script has no
secret argument and never prints a value.

Exit codes: `0` swapped or validated no-op, `1` validation/rollback failure,
`2` usage error.

## Resource guards

What the stack configures (all in `compose.dev.yaml`):

- **Memory.** `mem_limit` + `mem_reservation` per service (table above). Exceeding
  `mem_limit` OOM-kills the container and `restart: unless-stopped` brings it
  back; the reservation is the soft floor Compose/Swarm uses for placement.
- **Pids.** `pids_limit` per service caps fork bombs and runaway build jobs.
- **CPU.** `cpus` per service; no service can starve the BFF.
- **Disk (artifacts).** A named volume is **not** size-limited by Compose. The
  quota belongs to the host: an ext4/XFS project quota (`prjquota`) on the
  volume's directory, or a separate small LVM/XFS volume. Budget from the
  contract: 1 MiB per document, 20 creations per minute per client
  ([`09-artifacts.md`](09-artifacts.md)); a 2 GiB quota holds ~2000 maximal
  documents. Exceeding it fails the write with `500 internal_error` and the BFF
  keeps serving reads.
- **Logs.** `json-file` with `max-size` 10–20 MiB and `max-file: 3` per service,
  so a log flood costs at most ~60 MiB per container and cannot fill the disk.
- **Read-only filesystems.** bff, artifact-host and documents; tmpfs for `/tmp`.

What Compose **cannot** do — owner/host work, stated plainly:

| Concern | Inside compose | Owner must do on the host |
| --- | --- | --- |
| Total stack ceiling | Per-container only | `systemd` slice accounting for the docker service, or the VPS size. |
| Swap / overcommit | Not configured here | `vm.swappiness`, `vm.overcommit_memory`; decide whether the agent may swap. |
| Disk quota for the artifact volume | Not expressible for a named volume | XFS project quota, ext4 `prjquota`, or a dedicated volume; monitor free space. |
| Kernel OOM score | Not expressible | `oom_score_adj` via the systemd unit if the BFF must survive the agent. |
| Backups | Not in this file | `deploy/remote/backup.sh`: one timestamped archive of `.env`, `hans-data`, `artifacts`, `workspace`, `memory` and the BFF-only `accounts` volume, with manifest, checksums, retention and `--restore-check` ([`28-operations.md`](28-operations.md)). |

### Host guard (`deploy/host/`)

The script is POSIX `sh`, runs on the host and is installed by
`deploy/host/install.sh`; the unit is rendered with `@STACK_DIR@` replaced, so a
stack outside `/opt/stacks/openchat` gets a correct `ExecStart=` path.

| Piece | Input | Behaviour |
| --- | --- | --- |
| `artifact-usage.sh` | `df -P -k` on `$STACK_DIR/disks/artifacts`, `--warn-percent` (90) | prints one warning line at or above the threshold; deletes nothing |

The guard never restarts the Docker daemon and has no `OnFailure=` handler
(every plausible handler would stop or restart Docker). The unit carries no
`After=`/`Requires=` on `docker.service`. An unreadable `df` logs and exits `0`:
a guard that takes the host down when its input is missing is worse than no
guard.

**Install and remove** (on the host, from the synced source tree):

```
sudo deploy/host/install.sh --stack-dir /opt/stacks/openchat
# installs $STACK_DIR/bin/artifact-usage.sh, renders two units into
# /etc/systemd/system, daemon-reload, enables openchat-artifact-usage.timer

deploy/host/artifact-usage.sh --stack-dir /opt/stacks/openchat
systemctl list-timers 'openchat-*'
journalctl -u openchat-artifact-usage -n 20

sudo deploy/host/install.sh --uninstall
# disables the timer, removes the two units and the guard script.
# Keeps $STACK_DIR/bin (the deploy's own helpers), .env, the disk images and
# every container. Nothing is stopped and Docker is untouched.
```

The timer is `openchat-artifact-usage.timer` (hourly, persistent).
`deploy/remote/deploy.sh --with-guards` runs `deploy/host/install.sh` from the
synced source tree after the swap and the Caddy fragment, so a deploy can
install and enable it; without the flag nothing on the host changes.

**Unproven.** The guard was not run against a live host for this change: no
systemd unit was started and no VPS disk filled. Everything above is pinned by
`apps/server/test/host-guards.test.ts` against stubbed `systemctl`, `df` and
`install`; the units were rendered into a temp directory, not loaded by
systemd. The artifact check is alert-only; no `prjquota`/XFS quota exists on
`/`, and the 2 GiB loop is the only hard bound.


## Cutover

Domains (the only place hostnames are configured — `deploy/env.example`):

| Origin | Serves | Cookie |
| --- | --- | --- |
| `https://chat.<domain>` | BFF + SPA + `/api/*` | session |
| `https://artifacts.<domain>` | signed document bytes | none |

Cookie rules (they are the reason the three origins stay separate):

- **App session.** `__Host-oc_session` when `COOKIE_SECURE=1` (the `__Host-`
  prefix makes a `Domain` attribute invalid to the browser; development keeps
  `oc_session`), `HttpOnly`, `Secure` in production, `SameSite=Lax`, `Path=/`,
  **no `Domain` attribute** — host-only, so it is never sent to the code or
  artifact origin, and never to a sibling subdomain.
- **Code host session.** `__Host-oc_code` (the `__Host-` prefix makes a `Domain`
  attribute invalid to the browser) with the same `HttpOnly`/`Secure`/
  `SameSite=Lax` shape. It is minted only by the single-use ticket exchange
  (`/__auth?ticket=…`), never by the app.
- **Artifact origin.** No `Set-Cookie` at all, in any route — asserted in
  `apps/artifact-host/test/app.test.ts`. Authorization is the signature in the
  URL, which is why it may be public and cookie-less.

Order of operations (each step starts from the previous one working):

1. **DNS.** Point `chat` and `artifacts` at the host. Keep the old records
   until the new stack answers, so a rollback is a DNS TTL wait, not a rebuild.
2. **Artifact origin first.** It is independent: it needs the signing key and the
   volume, no session, no upstream. Deploy it, then read one document through a
   signed URL from a shell. If this fails, nothing else should be cut over.
3. **BFF.** Deploy the stack, then run the smoke check against the new origin
   (`pnpm --filter @openchat/server run smoke:remote`, see
   [`04-remote-host.md`](04-remote-host.md)) — login, `/api/info`, SSE, and the
   "no secret in the four bodies" scan.
**The two auth systems must never run in parallel.** The predecessor's
`forward_auth` sidecar and OpenChat's session/basic auth both terminate at the
edge, and a browser can end up holding both cookies while both stacks answer.
Run exactly one at a time:

- Cut over by DNS, not by running both stacks behind the same hostname.
- Do not point the new `chat` host at the old stack (or vice versa) "just for a
  test"; use a separate temporary hostname or `/etc/hosts`, with the new stack's
  own cookie names.
- The old gate cookie and the new session cookie have different names and paths,
  so a stray one is inert — but a stray **edge** Basic credential is not: if the
  new stack runs `AUTH_MODE=session`, remove the old `basic_auth` block (or
  accept it as a second layer deliberately, per architecture 03).
- Keep the old stack read-only (stop its writes, keep its volumes) until the
  checklist below passes; do not delete its volumes before the backup restore
  test.

Before the old stack is removed, all of these must be true:

1. `chat.<domain>` login works with the new credential; logout clears the cookie.
2. The smoke check exits `0` against the new origin and prints no secret.
3. `/api/info` reports `host.reachable: true`.
4. One artifact is created in the new stack and opens in the frame; its URL
   expires after 15 minutes.
5. `docker compose ps` shows every healthcheck healthy and no restart loop;
   `restart: unless-stopped` survived one manual `docker restart` of the BFF.
6. A `deploy/swap.sh` round trip was rehearsed (candidate → rollback → candidate).
7. `.env`, `hans-data`, `artifacts`, `workspace`, `memory` and the BFF-only
   `accounts` volume are backed up **from the new stack**, and a restore into a
   scratch directory was tested.
9. The old edge config no longer proxies to the old stack, and its containers are
   stopped.

Only then remove the old stack's containers and (after the retention window) its
volumes.

## Secrets

- `.env` lives beside `compose.dev.yaml`, mode `0600`, owned by the service user; it
  is git-ignored and never synced into an image (the invariant test asserts no
  Dockerfile copies `.env` or bakes an `ENV` secret).
- Required values use `${VAR:?message}`, so a missing secret is a start failure,
  not a default. `deploy/env.example` ships every secret empty.
- `SESSION_SECRET` and `ARTIFACT_SIGNING_KEY` are independent (different
  purposes, different rotations).
- Rotating `SESSION_SECRET` invalidates every session; rotating
  `ARTIFACT_SIGNING_KEY` invalidates every outstanding artifact URL (the next
  read re-signs).
- No secret is passed on a command line: swap.sh uses `--env-file` only, and the
  smoke check reads `OPENCHAT_PASSWORD` from the environment.

## Tests

| File | Covers |
| --- | --- |
| `apps/server/test/deployment.test.ts` | compose service set; no `privileged: true`; only bff + artifact-host publish, loopback only; `TRUST_PROXY` off by default in compose and the env template; artifact volume `:ro` in the host and read-write only in the BFF; `read_only` + tmpfs for the three app services; `mem_limit`/`cpus`/`pids_limit`/log rotation/`restart` per service; a healthcheck per service; no profiles; artifact origin off `backend`; every secret an interpolation; empty secrets in the template; digest-pinned multi-stage images; frozen-lockfile installs; non-root `USER node` + tini + healthcheck; no install in the runtime stage; no `.env` copied; swap-script shape |
| `apps/server/test/swap.test.ts` | dry run mutates nothing and calls no docker; successful swap writes `current`; `previous` records the prior release; rerun is a no-op; rollback on an unhealthy candidate and on a failing `up`; version mismatch; version accepted in a spaced JSON body; degraded host accepted; usage errors exit 2; missing `.env` and an out-of-tree release are refused; no secret on a compose command line |
| `apps/server/test/static.test.ts` | `WEB_DIST_DIR` parsing; shell/no-store; SPA fallback; immutable assets; missing asset is not the shell; reserved routes case- and slash-insensitive (`/API/info`, `//api/info`, `/healthz/`) and a build file named `api` unserved; assets and client routes still served; `/api`/`/healthz`/non-GET untouched; HEAD without body; traversal and malformed-escape refusal |
| `apps/server/test/host-guards.test.ts` | artifact usage: 91 % warning and 50 % silence; install/uninstall files and systemctl calls, dry run; the unit has no `docker.service` ordering and no `OnFailure=`; the doc states the guard and the unproven parts |

## Manual acceptance (not run here)

1. `docker build -f deploy/Dockerfile.bff .` for all three images, then
   `docker compose -f compose.dev.yaml config -q` with a filled `.env`.
2. The Hans stack per [`38-hans-deployment.md`](38-hans-deployment.md):
   `docker compose --profile hans -f compose.dev.yaml -f compose.hans.yaml up -d`,
   then
   `docker compose --profile hans -f compose.dev.yaml -f compose.hans.yaml ps`
   healthy, `/healthz` 200, login, SSE and one artifact.
3. `deploy/swap.sh --dry-run`, then a real swap with a deliberately broken
   candidate to watch the rollback on the host.
4. Install the host guard (`deploy/host/install.sh --stack-dir /opt/stacks/openchat`),
   run the script once, and check the timer fires.
