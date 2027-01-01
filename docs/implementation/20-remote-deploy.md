# 20 — Remote deployment: SSH driver, host storage, edge wiring

**Status:** 2026-11-18; Hans overlay rework 2026-12-17 (#66). Implements the
remote half of issue #20: the deploy driver, the host-only `.env` bootstrap,
the size-capped loopback disks and the Caddy fragment for the owner's VPS. It
builds on [`14-deployment.md`](14-deployment.md) (the committed stack,
`deploy/swap.sh`, the env template) and does not change it. The driver now
deploys the Hans backend (three compose files, `--profile hans`, `hans-data`
disk, generated `HANS_*`/MCP secrets, two Caddy origins); the OpenCode image
and state-migration sections below are historical: the Code surface and its
host were removed on 2026-12-21, so they are not a rollback path. The owner-run
reactivation sequence is the single runbook in
[`38-hans-deployment.md`](38-hans-deployment.md).

**Live (Hans).** As of 2026-12-21 the stack on `root@reisinger.pictures` runs
release `20261221T015951Z` (tag `7f91ff1`, OpenChat 3.0.2 with Hans 0.16.0) at
`https://chat.all-the.rest` behind Authentik header SSO; `previous` points at
`20261220T215310Z` for rollback. Verified after the swap: `/healthz` returns
`200 {"ok":true,"mode":"hans","version":"3.0.2"}`, `/` redirects to the
Authentik authorize endpoint, the Hans-stack containers are healthy,
`caddy validate` reports a valid configuration and `hans sandbox probe`
returns `{"ok":true,"abi":6,"runtime":"landlock"}`. Owner-only remains the
browser acceptance (chat round-trip, artifact signed-URL, memory write,
sidecar handshake, documents and dictation smoke); those steps are marked in
the runbook. The predecessor paragraph below and the OpenCode sections
describe the removed Code surface and are kept as a historical record.

Earlier, 2026-11-18: release `20261118T141759Z` served
`https://chat.reisinger.pictures` with BFF 2.0.0 and OpenCode 2.3.2, the four
application containers were healthy, and the artifact write plus persistence
across a container restart were verified. The host Caddy's other sites stayed
up (13 site blocks in total on the box). Locally: the derived image build, the
helper scripts against temp fixtures, and `caddy validate`/`caddy adapt` plus
routing probes against `caddy:2-alpine`.

## What ships

| Piece | Path | What it is |
| --- | --- | --- |
| OpenCode image | `deploy/Dockerfile.opencode` | official `opencode:2.3.2` + git, ripgrep, Docker CLI, Node, artifact tool |
| Documents image | `deploy/Dockerfile.documents` | Debian + LibreOffice; built and published like the other five, internal only (issue #46) |
| Remote overlay | `deploy/remote/compose.yaml` | `webnet` edge network, memory caps, loopback disks |
| Edge fragment | `deploy/remote/Caddyfile.openchat` | two site blocks on Hans (`chat.`, `artifacts.`), imported by the host Caddy; `/internal/*` refused; the predecessor path had a third `code.` block |
| Driver | `deploy/remote/deploy.sh` | sync, disks, `.env`, build, swap, Caddy; `--dry-run` |
| Driver safety | `deploy/remote/ssh-safe.sh` | quoting and validation for every remote command value |
| Disks | `deploy/remote/mount-disks.sh` | create/mount/unmount the four ext4 images, chown, marker |
| ~~State migration (deprecated, Code surface/rollback only)~~ | ~~`deploy/remote/migrate-opencode-data.sh`~~ | Removed 2026-12-21 with the Code surface; was a one-time copy of the `opencode-data` volume onto its disk (dry run by default, `--apply`, `--rollback`) |
| ~~State preflight (deprecated, Code surface/rollback only)~~ | ~~`deploy/remote/opencode-data-preflight.sh`~~ | Removed 2026-12-21 with the Code surface; was `swap.sh`'s precondition for a predecessor OpenCode release |
| Env bootstrap | `deploy/remote/env-bootstrap.sh` | writes `.env` once, escaped, `0600`, never printed |
| Escape filter | `deploy/remote/env-value.sh` | doubles `$` for Compose, idempotent |
| ~~MCP seed (deprecated, Code surface/rollback only)~~ | ~~`deploy/remote/seed-config.sh`~~ | Removed 2026-12-21 with the Code surface; wrote OpenCode's three `local` entries in `opencode.json`. The Hans path uses `deploy/hans/seed-hans-mcp.py --check` against the hans-data disk's `hans.json` |
| Caddy install | `deploy/remote/caddy.sh` | staged validate, import line, reload, backup, remove |
| Boot unit | `deploy/remote/openchat-disks.service` | mounts the images before Docker |
| Boot guard | `deploy/remote/openchat-guard.sh` + `.service` | stops only this stack if a mount failed |
| Retention | `deploy/remote/prune-releases.sh` | keeps `current`/`previous`, drops older releases, `src` and images |
| Backup | `deploy/remote/backup.sh` | one 0600 archive of `.env`, the `.env`-grade `hans-data` disk, artifacts, workspace, memory and the BFF-only `accounts` volume; secret-free manifest, checksums, retention, `--restore-check`; no `opencode-config`/`opencode-data` on the Hans path |
| Status | `deploy/remote/status.sh` | read-only probes: release, containers, uptime, `/healthz`, restarts, disk, RAM; non-zero when down |
| Runbook | [`28-operations.md`](28-operations.md) | signals, backup/restore, upgrade and rollback, secret rotation, common failures |
| Disk gate | `deploy/remote/compose.yaml` (`disks-ready`) | refuses to start services on an unmounted disk |
| Runbook | this file | facts, arithmetic, commands, boundaries |

## Host facts that shaped this

Measured on `root@reisinger.pictures` before this layer was written:

- `/` is **XFS with `noquota`**; Docker 29 uses the **containerd snapshotter**.
  Per-container `storage_opt.size` is therefore unavailable. A loopback ext4
  image mounted at a host directory is the only hard size cap that works.
- **48 GiB free**, **`MemAvailable` ≈ 3.6 GiB**. The predecessor stack still runs
  beside OpenChat, and it is the box's largest tenant.
- The edge is an existing **`caddy` container** on the external `webnet`
  network; it owns 80/443 and the certificates for the host's other sites.

## Hans backend: the shared facts (#66)

The driver deploys the Hans backend, not OpenCode. These are the facts shared
with the runbook in [`38-hans-deployment.md`](38-hans-deployment.md); the
owner executes the deploy there, never an agent or CI.

- **Three compose files, one profile.** Every remote compose call uses
  `--profile hans -f compose.dev.yaml -f compose.hans.yaml
  -f deploy/remote/compose.yaml`. `COMPOSE_PROFILES=hans` starts Hans, the BFF,
  the artifact host, the documents service, the three MCP sidecars and `stt`.
  The predecessor `code-host`/`toolbox`/`dind`/`opencode` services were removed
  with the Code surface on 2026-12-21; there is no rollback into it. Render
  with `config --no-interpolate`, so no secret is baked into
  `releases/<utc>/compose.yaml` (mode 0600). `docker compose ... config
  --services` lists `artifact-host, artifact-tool, bff, documents,
  documents-tool, hans, memory-tool, stt` plus `disks-ready`.
- **CPU baseline of the published images.** Only `linux/amd64` is published.
  `deploy/Dockerfile.stt` compiles whisper.cpp with `GGML_NATIVE=OFF`, so the
  stt image targets the generic x86-64 baseline instead of the CI runner's CPU
  and must start on AMD EPYC-Milan/Zen 3 (no AVX-512). Image `3.1.2` predated
  that flag and crashed there with SIGILL (#223); verify a fresh image with
  `docker compose up --wait` before trusting it.
- **Four size-capped disks, four markers.** `disks/{artifacts,workspace,memory,hans-data}`
  replace the predecessor five: `hans-data` holds `hans.json` (0600, provider
  keys and MCP bearer tokens), `hans.db` and sandboxes, so it is backed up at
  `.env` grade. `disks-ready` checks four `.openchat-disk` markers and
  `openchat-guard.sh` checks the same four after boot. `--hans-data-size`
  (default 2G) is the only size flag: `--opencode-data-size` and its
  `opencode-data.img`/dind disk went with the Code surface.
- **Caddy: two origins.** `Caddyfile.openchat` proxies `chat.` and `artifacts.`
  only. The `code.` block is absent (leave it dark) and there is no
  `basic_auth`. The chat origin carries the Authentik `forward_auth` gate (#112);
  the artifact origin does not. `handle /internal/* { respond 404 }` stays so
  the MCP sidecars' BFF-direct routes are never published. Only `openchat-bff`
  and `openchat-artifact-host` are edge aliases. `caddy validate` must print
  `Valid configuration` before a fragment moves into place.

### Header-mode cutover (#112)

Production selects `AUTH_MODE=header`: Caddy's `forward_auth` gate at
`authentik:9000` (`/outpost.goauthentik.io/auth/caddy`) is the only browser
login, and the BFF maps the copied, stable hashed `X-Authentik-Uid` to an
account's `externalId`. `env-bootstrap.sh` writes the header keys with
`AUTH_MODE=header` onto a fresh stack and verifies them on an existing one
(`deploy.sh --admin-external-id`, or `$OPENCHAT_ADMIN_EXTERNAL_ID`, supplies the
owner's uid; it is required in header mode). Without it a brand-new store has no
reachable account (there is no JIT creation and login is disabled).
`HANS_SSO_HEADER` and
`HANS_SSO_TRUSTED_PROXY` stay empty — the BFF→Hans bridge is independent and
inactive; see `docs/implementation/63-hans-sso-activation.md` for that blocker.

Cutover order:

1. Confirm `AUTH_HEADER_TRUSTED_PROXY` is Caddy's direct address on `webnet`
   (the BFF reads the socket peer, never `X-Forwarded-For`) and that
   `AUTHENTIK_END_SESSION_URL` is the Authentik invalidation flow
   (`https://auth.all-the.rest/flows/-/default/invalidation/`): the proxy
   provider has no OIDC end-session endpoint.
2. Keep `OPENCHAT_PASSWORD`/hash, `SESSION_SECRET` and `COOKIE_SECURE` in the
   host-only `.env` even though header mode does not use them — they are the
   rollback values.
3. `deploy/remote/caddy.sh` stages the rendered fragment, runs `caddy validate`,
   and only then moves it and reloads Caddy. This activates the chat gate.
4. Set `AUTH_MODE=header` (and the external-id bootstrap on a fresh store) in
   `.env` and restart `bff`. The password form disappears and sign-out goes to
   the IdP end-session URL.

`deploy.sh` follows the same order on its own: in header mode it installs the
gate **before** the release swap (a header-mode BFF never answers behind an
ungated edge, and a Caddy failure aborts the deploy before the BFF changes); in
session/basic mode it removes the gate only after the swapped BFF runs. The
decision is made on the rendered fragment (`# openchat-gate:begin`), not on a
second read of `.env`.

Rollback keeps the artifact origin and follows one safe order. **Never remove
the gate while `AUTH_MODE=header`**: the BFF would still trust the identity
header from the direct peer, but the strips that delete forged values would be
gone - an impersonation window for anyone who can reach the BFF.

1. Set `AUTH_MODE=session` in the host `.env` (keep the password/session
   values) and restart `bff`.
2. Verify the session login works through the gate. A double login (Authentik,
   then the app form) is expected and acceptable here.
3. Only then reinstall the rendered fragment with
   `caddy.sh --install --fragment … --no-gate` (the marked gate block is
   dropped, both site blocks stay). With `--env-file /opt/stacks/openchat/.env`
   the script refuses `--no-gate` while that file still selects header mode, so
   this order is enforced and not just written.

The password form and cookie return with no data migration. `caddy.sh --remove`
is not the rollback: it removes the whole fragment. `code.`/`artifacts.` are
untouched in both directions. The stage-validate-move-reload property of
`caddy.sh` is pinned by tests and must stay intact. A later `deploy.sh` renders
the gate-less fragment on its own while `.env` is not `AUTH_MODE=header`:
`deploy/remote/render-caddy.sh` reads `AUTH_MODE` from the stack `.env` and
drops the marked gate block for session/basic/absent (the BFF default is
session), so a deploy cannot silently re-hide the password form behind the
gate. Header mode keeps it.
- **Secrets are generated, never carried over.** `env-bootstrap.sh` writes a
  0600 `.env` once with `HANS_ADMIN_PASSWORD` (first boot only, then cleared;
  see 38), `HANS_PASSWORD`, three
  `*_MCP_TOKEN`, `DOCUMENTS_INTERNAL_TOKEN`, the BFF internal tokens and the
  STT knobs. It also writes the header-mode auth keys (`AUTH_MODE=header`,
  `AUTH_IDENTITY_HEADER`, `AUTH_HEADER_TRUSTED_PROXY`,
  `AUTHENTIK_END_SESSION_URL`, `OPENCHAT_ADMIN_EXTERNAL_ID` (required in header
  mode) while keeping the session-mode password/secret values for rollback; see
  "Header-mode cutover" below. Hand-written values containing `$` still need
  `$$` escaping in the deploy driver.

## One deploy, step by step

> **Everything from here to the end of this page describes the predecessor
> OpenCode release, kept as a historical record** (including the numbered
> deploy steps, the memory budget, the three-origin Caddy description and the
> dind size gate). The Code surface was removed on 2026-12-21, so there is no
> rollback into it. It does not describe the Hans deployment. On the Hans path
> the driver still syncs → installs units → mounts disks → bootstraps `.env` →
> renders → validates/swaps → installs Caddy last, but the compose files,
> profile, disks, seed step, build set and Caddy origins are the Hans ones listed
> in "Hans backend: the shared facts" above. The authoritative owner sequence is
> [`38-hans-deployment.md`](38-hans-deployment.md).

`deploy/remote/deploy.sh` does, in order:

1. `rsync` the build context to `/opt/stacks/openchat/src/<short-sha>`.
   `node_modules`, `.git`, `dist`, `references`, coverage and `.env*` are
   excluded; the source tree is the build context on the host, not a registry.
2. Install `mount-disks.sh`, `caddy.sh` and `openchat-guard.sh` as
   `/opt/stacks/openchat/bin/*`, the two systemd units
   (`openchat-disks.service`, `openchat-guard.service`), enable both, and
   record `disks/layout` (sizes and reserve).
3. Create and mount the ext4 images (2 GiB artifacts, 4 GiB workspace, 4 GiB
   dind, 1 GiB memory) after the free-space check, chown each mount root to
   `1000:1000` and write its `.openchat-disk` marker. The memory mount is also
   set to `0700`: like the base image's named-volume bootstrap, it is private
   to the BFF's uid (issue #49).
4. Bootstrap `/opt/stacks/openchat/.env` **once**. An existing file is kept
   byte-for-byte; a deploy never rotates a secret.
5. Seed `/opt/stacks/openchat/opencode-config/opencode.json` **once** with the
   artifact, Python and memory MCP entries. Later runs keep its bytes and
   repair its mode to `0600`.
6. With `--with-dind`, read `/proc/meminfo` and refuse below the headroom.
7. Build the five images on the host: `bff`, `code-host`, `artifact-host`,
   `opencode`, `tools`. The image cache lives beside the predecessor's; nothing
   is pulled from a registry.
8. Render the release: `docker compose … config --no-interpolate` into
   `releases/<utc>/compose.yaml` (mode `0600`), write the image tag to
   `releases/<utc>/tag` (`0644`) and the Caddy fragment with the
   domain substituted. `--no-interpolate` keeps `${…}` references, so **no
   secret is baked into a release file**.
9. Install the Caddy fragment and reload: in header mode **before** the swap
   (a header BFF must never run behind an ungated edge); in session/basic
   after it, so the gate is only removed once the BFF no longer needs it.
10. `deploy/swap.sh` validates and swaps `current`, with rollback. A Caddy
    failure in header mode aborts here, before the BFF changes.
11. Prune old releases (`prune-releases.sh`, below), then trim the shared build
    cache. Both are non-fatal: the deploy already swapped.

Rerunning is idempotent: the same tag maps to the same source tree, existing
images are reused, `.env` and `opencode.json` are kept, mounted disks are a
no-op, and `swap.sh` validates a `current` that already points at the candidate
without moving links.

### The exact compose command line

Every remote compose call has this shape (`$SRC` is the synced source tree,
`$TAG` the short commit sha). The driver assembles it as one shell string with
every word single-quoted:

```
env OPENCHAT_TAG=$TAG COMPOSE_PROFILES=opencode \
  docker compose --project-name openchat \
    --env-file /opt/stacks/openchat/.env \
    --file $SRC/compose.dev.yaml \
    --file $SRC/deploy/remote/compose.yaml \
    <subcommand>
```

`COMPOSE_PROFILES=opencode` starts the application services plus the derived
OpenCode service. `--with-dind` extends it to `opencode,tools,dind`; the render
step always uses all three so profiled services are present in the release file,
while the running profile is what decides whether they start. Shell environment
beats `--env-file`, so a stale `OPENCODE_URL` in `.env` cannot point the stack
at the predecessor (the overlay pins it too).

### Remote command safety

`ssh` joins its argv with spaces and the remote shell parses the result, so a
value with a space would arrive as two words unless the whole command is quoted.
`deploy/remote/ssh-safe.sh` provides one POSIX `shquote` (`'` becomes `'\''`)
and every remote command is built as a single quoted string; the driver passes
`ssh -- "$HOST" "$command"`, and `--host` is validated to `USER@HOST` first so
`-oProxyCommand=…` cannot be an ssh option.

The inputs are also validated before anything runs (usage error, exit 2):
`--stack-dir` and `--predecessor-env` must be absolute, control-byte-free and
free of `..` segments; `--expect-version` must be `major.minor.patch` (optional
`-suffix`); the five sizes must be positive with a K/M/G/T suffix; `--tag` and
`--domain` keep their existing character sets. A path may still contain a space
or a `;` — quoting, not rejection, is what makes it inert.

### Flags

| Flag | Default | Meaning |
| --- | --- | --- |
| `--host` | `root@reisinger.pictures` | SSH target |
| `--domain` | `reisinger.pictures` | base domain; origins become `chat.`/`code.`/`artifacts.` |
| `--stack-dir` | `/opt/stacks/openchat` | stack root on the host |
| `--predecessor-env` | `/opt/stacks/dev-vm/.env` | source of `AUTH_USER`/`AUTH_HASH` |
| `--tag` | short commit sha | image tag |
| `--with-dind` | off | start `toolbox` + `dind`, after the memory check |
| `--with-guards` | off | install and enable the host guard timers (`deploy/host/install.sh`) after the swap |
| `--expect-version` | none | fail the swap unless `/healthz` reports it |
| `--artifacts-size` / `--workspace-size` / `--dind-size` / `--memory-size` | `2G`/`4G`/`4G`/`1G` | image sizes (create only; positive, K/M/G/T suffix) |
| `--reserve` | `10G` | free space that must remain (same shape) |
| `--dry-run` | off | print `would: …`, change nothing |
| `--unmount` | — | unmount the images; refuses while the stack runs |
| `--uninstall` | — | remove the fragment, stop the stack, remove both units, the three guard timers and `bin` |

No secret is accepted as an argument: a `KEY=VALUE` or `--password …` argument is
a usage error. Nothing in the driver prints a value.

## The host-only `.env`

`env-bootstrap.sh` creates `/opt/stacks/openchat/.env` with mode `0600` and
never overwrites it. Keys, and where their values come from:

| Keys | Source |
| --- | --- |
| `APP_ORIGIN`, `CODE_HOST_ORIGIN`, `ARTIFACT_HOST_URL` | `--domain` |
| `AUTH_MODE=session`, `OPENCHAT_USER` | fixed / predecessor `AUTH_USER` |
| `OPENCHAT_PASSWORD_HASH` | predecessor `AUTH_HASH`, `$` escaped (below) |
| `SESSION_SECRET`, `CODE_TICKET_SECRET`, `ARTIFACT_SIGNING_KEY` | `openssl rand -base64 32` |
| `OPENCODE_PASSWORD` | `openssl rand -base64 24` |
| `ARTIFACT_INTERNAL_TOKEN` | `openssl rand -hex 32` |
| `TRUST_PROXY=1`, `COOKIE_SECURE=1` | fixed (Caddy overwrites `X-Forwarded-For`) |
| `OPENCODE_URL=http://opencode:4096` | fixed for the in-stack service |
| `OPENCODE_USERNAME=opencode` | fixed |
| `BFF_PORT`, `ARTIFACT_PORT`, TTLs, `ALLOW_INSECURE_COOKIE=0` | fixed defaults |
| `STT_URL`, `STT_API_KEY`, dictation and toolbox keys | empty/omitted; compose defaults apply |

`OPENCHAT_PASSWORD` stays empty: the digest wins, so the plaintext never reaches
the host. `ARTIFACT_INTERNAL_TOKEN` is one value read by two processes — the
BFF's `/internal/artifacts` route and the artifact tool in the OpenCode
container — and is distinct from `ARTIFACT_SIGNING_KEY` (that signs URLs, this
authorizes writes).

Rotation is an owner action: edit the file in place (`chmod 600`), then
`docker compose … up -d` for the affected services. A deploy will not do it.

### Dollar signs in `.env`

Compose interpolates `$…` inside env-file values. Measured with the pinned
Compose and a `.env` containing:

```
OPENCHAT_PASSWORD_HASH=$2b$12$abc…
```

the rendered container value is **`$2b$12`**: `$2b` and `$12` are literal
because a variable name cannot start with a digit, but `$abc…` is an unset
variable and expands to nothing. Login can then never succeed — silently.

The rule: write every `$` as `$$`. `deploy/remote/env-value.sh` does it for the
copied digest, is idempotent (an already escaped value passes through), and
`env-bootstrap.sh` writes:

```
OPENCHAT_PASSWORD_HASH=$$2b$$12$$abc…
```

The same applies to a hand-written plaintext password containing `$`. `docker
compose config` is the way to check: the value in the rendered service must be
the full digest, not a prefix.

## Disk budget and mounts

```
disks/artifacts.img  2 GiB  ->  disks/artifacts   bff (rw), artifact-host (ro)
disks/workspace.img  4 GiB  ->  disks/workspace   opencode, toolbox (rw), bff (ro)
disks/dind.img       4 GiB  ->  disks/dind        rootless dockerd storage
disks/memory.img     1 GiB  ->  disks/memory      bff (rw) — agent memory store
disks/opencode-data.img 512 MiB -> disks/opencode-data  opencode (rw) — sessions, auth store
```

The memory image is the single-writer store (issue #49): a bind mounted into
the BFF only at `/workspace/.memory`, mode `0700`, owned by uid 1000. The
OpenCode container has no memory mount; its MCP tool writes through
`POST /internal/memory` with the shared `MEMORY_INTERNAL_TOKEN`. A plain named
volume would not be size-capped, so this disk is the production equivalent of
the base file's `memory-data` volume. The workspace bind is read-only
(`/workspace:ro`) and this bind nests inside it, so Docker cannot create the
mountpoint: `mount-disks.sh` makes `disks/workspace/.memory` on the workspace
disk, owned `1000:1000` with mode `0700` like the directory the BFF image bakes.
Without it the start fails with `mkdirat … /workspace/.memory: read-only file
system`.

Arithmetic against the 48 GiB free: 11.5 GiB loopback images + roughly 4 GiB for
the five images and the build cache + the 10 GiB reserve = **25.5 GiB**, leaving
half the volume for the predecessor and future releases. The reserve is checked
before anything is created: if `free − missing images < reserve`, the script
refuses and names all three numbers. Existing images are never shrunk; changing
a size is an owner decision.

The images are created with `truncate -s` + `mkfs.ext4 -F -q` **only when the
file is absent**, then mounted with `mount -o loop`. `truncate` and `mkfs` run on
`<name>.img.tmp` and the file is moved into place only after `mkfs` succeeds: a
failure removes the temp file and stops before any mount, so a 0-byte `.img`
never becomes state the next run trusts. A bad size dies before any arithmetic
with the flag named:
`--artifacts-size must be a number with a K/M/G/T suffix: 2X`. Sizes are
recorded in `disks/layout`, which a boot-time run reads, so a unit start cannot
drift from the images that exist; an explicit flag wins over the file.
`--umount` syncs and detaches, and refuses while a container of project
`openchat` is running.

**Ownership.** A named volume inherits the mode of the directory baked into the
image; a bind mount from the root of a fresh ext4 image is `root:root 0755`.
The BFF, the artifact host and the tools image run as uid/gid 1000, and the
rootless dind daemon is uid 1000 in its container, so `mount-disks.sh` chowns
each mount root to `1000:1000` after mounting — and again when the target is
already mounted, so a rerun repairs an older image. The OpenCode state disk is
the exception: that service runs as root, so its mount root stays `root:root`
(the mkfs default, repaired explicitly). The chown is not recursive; only
the mount root needs to be writable. Without it `docker exec openchat-bff-1
touch /artifacts/.probe` answers `Permission denied` and a write fails with
`the BFF answered 500`. A failed `chown` stops the script before Docker starts.

**Mount gate.** `Before=docker.service` only orders; a failed mount would still
let Compose start containers on the empty bind directories and put artifact and
workspace data on the root filesystem. `mount-disks.sh` therefore writes
`.openchat-disk` inside each mounted image, and the overlay's `disks-ready`
service (stock `alpine:3` pinned by index digest, 64 MiB cap, five `test -f`;
pulled once by `docker compose up`) must complete successfully before `bff`,
`artifact-host`, `opencode`, `toolbox` and `dind` start. The marker cannot exist
on an unmounted directory, so the failure is a refused start, not silent data
loss. A failed unit is visible in `systemctl --failed`.

The gate only covers a compose run. Docker's `restart: unless-stopped` policy
does **not** re-evaluate `depends_on`, so a failed mount followed by a daemon
start would restart this stack on the empty directories. `openchat-guard.service`
(`After=docker.service`, `Wants=docker.service`) closes that hole: it runs
`openchat-guard.sh`, which checks the three original markers (artifacts,
workspace, dind) and, if one is missing, runs
`docker compose --project-name openchat --env-file … --file
"$STACK_DIR/current/compose.yaml" --profile "*" stop`. That stops this stack's
four (or six, with dind) containers and **nothing else on the daemon**. The
guard always exits 0 and logs a missing `.env` or compose file instead of
failing the boot; the stopped stack is the signal.

The boot guard still checks only the three original markers: a failed
`memory.img` mount is caught by the compose `disks-ready` gate but not by the
guard. Extending the guard to the memory marker is a follow-up.

**No `docker.service` drop-in, on purpose.** A reviewer will suggest
`Requires=openchat-disks.service` in `/etc/systemd/system/docker.service.d/`.
That makes a failed mount stop Docker itself, taking the host's other sites with
it — the failure mode is worse than the one it fixes. The gate and the guard are
scoped to this stack: a failed mount refuses or stops these services and leaves
everything else running, while `systemctl --failed` still reports the unit.
`deploy.sh` installs no drop-in and must not start doing so.

Boot persistence is the installed `openchat-disks.service` (`Before=docker.service`)
plus `openchat-guard.service` (`After=docker.service`), not `/etc/fstab`: the
images are deployment state and an fstab entry would be a host-wide change this
stack does not make implicitly.

## Bounded OpenCode state (issue #43, finding 7)

OpenCode's sessions, auth store and storage used to live in
`<project>_opencode-data`: ~26 MiB, on the root filesystem, with no cap. It is
the fifth loopback disk now — `disks/opencode-data.img`, 512 MiB, ext4, mounted
at `disks/opencode-data` and bound over `/root/.local/share/opencode`, the same
target the base file's named volume uses (compose merges by target, so the bind
wins on the host). The disk is root-owned and writable, like the volume it
replaces: the official image runs as root with `HOME=/root`.

`mount-disks.sh` creates, mounts and marks the image like the other four, and
`deploy.sh` records its size in `disks/layout` (`--opencode-data-size`, default
`512M`). Creating the disk cannot move the data, so the one-time copy is its own
script:

```
sudo deploy/remote/migrate-opencode-data.sh --stack-dir /opt/stacks/openchat          # plan
sudo deploy/remote/migrate-opencode-data.sh --stack-dir /opt/stacks/openchat --apply
```

`--apply` stops **only** the `opencode` service (`docker compose … stop opencode`,
never the stack), creates and formats the image (sparse, 512 MiB), mounts it on
`disks/opencode-data`, copies the volume with a throwaway container
(`docker run --rm -v openchat_opencode-data:/src:ro -v <mount>:/dst`, BusyBox
`cp -a`) so the data is never read through a host path, verifies the file count,
writes `.openchat-migrated` inside the image, unmounts and keeps the image. The
named volume is only ever read; it keeps the original bytes. `backup.sh` reads
the mounted disk only when the migration stamp is there
(`disks/opencode-data/.openchat-migrated`). Because the stamp lives inside the
image, an image that exists but is not mounted hides it: the run refuses, naming
`openchat-disks.service` (or `mount-disks.sh`) and the migration command, rather
than archiving the pre-migration volume that may still be the named volume. An
image that is mounted but not yet stamped is refused too. Only a host with no
state image at all (a pre-migration host) backs up the named volume; an
unresolvable volume there is a refusal, never an empty archive.

`deploy/swap.sh` runs `deploy/remote/opencode-data-preflight.sh` before it moves
`current`, so a deploy and a manual swap both refuse — changing nothing, naming
the exact command — when the named volume `<project>_opencode-data` holds files
and the disk carries no stamp. An empty or never-used volume (compose creates it
on the first start), a host without the volume and a stamped disk all pass; the
volume's content is counted with the same throwaway container the migration uses,
so no host path is read. A release that still binds the named volume is not
gated, which keeps a rollback to a pre-migration release possible; `swap.sh`
still warns that such a release reads the pre-migration snapshot and not the
sessions written after the migration. A dry run performs the same read-only
checks and prints `would refuse: …` instead of failing, so the plan does not look
green when the live check would refuse.

Reasons it is safe to rerun and safe to get wrong: a second `--apply` refuses
because the image carries the migration stamp; an image with foreign data and no
stamp is refused *before* the service stops; a disk that `mount-disks.sh` created
and nobody wrote to is adopted instead of refused (the "deployed first" case,
recoverable without a rollback); a failed copy leaves the image in place, the
volume untouched and prints no file name. Output is counts, sizes, the volume id
and the image path only — the copy's own output is discarded, so neither a file
name nor a file's content can reach the terminal. `--image-mib N` sizes a
different disk; a volume larger than the image is refused up front.

Rollback never deletes data:

```
sudo deploy/remote/migrate-opencode-data.sh --stack-dir /opt/stacks/openchat --rollback
```

It detaches the mount, renames the image to
`opencode-data.img.rollback-<utc>` and prints the compose command that starts
OpenCode again on the named volume. Running it twice is a no-op ("nothing to
move"). Bring the previous release back before starting the service, because the
new overlay binds the disk path. A previous release that predates the migration
binds the named volume; `swap.sh` performs that rollback but warns that session
data written after the migration is not in that copy.

**Owner window.** Running the migration on the live host restarts the OpenCode
service: the Code frame reconnects, and a request in flight during the stop
fails. It is an owner action at a quiet moment, with the plan run first
(`--dry-run` is the default; the plan prints the exact commands), and the
migration must run **before** the first deploy whose overlay carries the
`disks/opencode-data` bind — otherwise OpenCode would start on an empty data
directory. `swap.sh` refuses that start while the volume holds files and the disk
is unstamped, so the failure is a stopped deploy with the command to run, not a
silently empty state that the migration then rejects.

### Pinned `disks-ready` image

The gate is the one image in the start path that comes from a registry, so it is
pinned by the multi-arch index digest:

```
disks-ready:
  image: alpine:3@sha256:f59abe656b692d901e184be3445e084786602108599d2a51d229c0f5a48c71bf
```

Resolve a bump with `docker buildx imagetools inspect alpine:3` (the `Digest:`
line is the index digest), replace the digest in `deploy/remote/compose.yaml`,
and update `ALPINE_INDEX_DIGEST` in `apps/server/test/remote-deploy-limits.test.ts`.
The test fails when the digest is not 64 lowercase hex digits or when `latest`
appears anywhere in the overlay. `alpine:3` moves; the digest does not, which is
why the tag stays for the bump policy and the digest decides the bytes.

## Release retention

Every deploy used to leave its `releases/<utc>`, `src/<tag>` and
`openchat-*:<tag>` images behind; a rollback only needs `current` and
`previous`. `deploy/remote/prune-releases.sh` (called after the swap and the
Caddy install, before the build-cache trim) keeps the newest `--keep` releases
(default 2, always `current` and `previous`) and deletes:

- `releases/<name>` directories outside the kept set;
- `src/<tag>` trees whose name is not a kept release's tag;
- `openchat-<service>:<tag>` images whose tag is not kept.

Each release now records its tag in `releases/<name>/tag` (`0644`); the rendered
`releases/<name>/compose.yaml` still carries `${OPENCHAT_TAG}`, so no value is baked
into it.
If `current`, `previous`, or any kept release's `tag` file is missing, the script
deletes **nothing** and says why: releases written before the tag file existed
are not guessed at. Only refs matching `^openchat-[a-z-]+:[A-Za-z0-9._-]+$` are
touched, `latest` and other repositories never are, and a failed `docker rmi` is
a warning. A prune failure warns and leaves the deploy intact.

## Memory budget

The overlay's limits: `disks-ready` 64m, `bff` 512m, `artifact-host` 128m,
`documents` 1024m, `hans` 2g. The Hans sidecars and `stt` keep their caps in
`compose.hans.yaml`.

- The BFF keeps 512 MiB. The base file gives it 768m, so the overlay does lower
  it. It owns the login, the SSE stream and every API route, and is the
  availability-critical process.
- `mem_reservation` is `memory.low`, a reclaim hint, not RAM set aside. Measured
  working sets (#44): bff 16 MiB, artifact-host 13 MiB. The overlay reserves
  roughly 2× those values plus headroom for the larger services: `disks-ready`
  `16m`, bff `32m`, artifact-host `32m`, documents `384m`, hans `512m`.

## Caddy: stage, validate, move, reload

The fragment has two site blocks (`chat.` and `artifacts.`; `code.` is parked,
see #66), each proxying to the overlay's DNS alias. It is additive and
reversible:

1. `caddy.sh` writes the rendered fragment to
   `/etc/caddy/.openchat-stage/openchat.caddy` inside the existing `caddy`
   container (a mounted volume).
2. It copies the host `Caddyfile` beside it — keeping the untouched original as
   `/etc/caddy/Caddyfile.openchat.bak` on the first install and printing that
   path — appends `import openchat.caddy` once (exact-line match), and runs
   `caddy validate --config /etc/caddy/.openchat-stage/Caddyfile --adapter caddyfile`.
   Imports resolve relative to the importing file, so the staged pair has the
   same names and bytes the live pair will have.
3. Only after a successful validation are both files moved into place — the
   fragment first, then the `Caddyfile` — and
   `caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile` runs.
   A failed validation deletes the staging directory and leaves the live
   fragment and Caddyfile byte-identical, so a reboot cannot start Caddy on a
   broken import.
4. `--remove` stages an import-less `Caddyfile`, validates it, moves it, then
   removes the fragment and reloads. The same rule holds: a failed validation
   changes nothing.
5. The backup is never rewritten: later installs keep the file from the first
   one. It is the file to restore by hand if a reload succeeds but the running
   config must be rolled back.

The host's own blocks are never edited. The import line is the only host-file
change, matched exactly, so a second run adds nothing.

**Validation is a required step, not a formality.** Two rejected forms were
measured against `caddy:2-alpine`; both failed before any reload:

- `encode zstd gzip { match { not header Content-Type … } }` → `parsing caddyfile
  tokens for 'encode': unrecognized response matcher not`;
- the older `@compressible not header Content-Type text/event-stream*` +
  `encode @compressible` form validates, but `caddy adapt` places the matcher at
  route level (a *request* matcher), and an SSE probe then answers
  `Content-Encoding: gzip`.

The working form is structural: `/api/events` gets its own `handle`, the
catch-all `handle` carries `encode`:

```
handle /api/events* {
	reverse_proxy openchat-bff:8787 { flush_interval -1 … }
}
handle {
	encode zstd gzip
	reverse_proxy openchat-bff:8787 { flush_interval -1 … }
}
```

Measured on `caddy:2-alpine` with a 700-byte `text/event-stream` body and a
700-byte `text/html` body (`Accept-Encoding: gzip, zstd`): `/api/events` →
`Content-Type: text/event-stream`, **no** `Content-Encoding`; `/` →
`Content-Encoding: zstd`. `handle` blocks are ordered and exclusive, so the
split is structural rather than a matcher subtlety. The `code` origin proxies
OpenCode's event stream on the same `/api/events` path, so it carries the same
split; `artifacts` has no `encode` at all.

To check the installed file on the host before a reload:

```
docker exec caddy caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
```

The last line must be **`Valid configuration`**; anything else means the
candidate must not be installed. The same command against the repository copy
(with the domain substituted and `import openchat.caddy` wired into a test
Caddyfile) printed exactly:

```
Valid configuration
```

SSE safety: `flush_interval -1` on `chat` and `code` flushes every write, and
`/api/events` is served by a handle without `encode`. The `artifacts`
block has no `encode` and no cache header: the upstream's
`Cache-Control: no-store` and CSP stay authoritative, and a signed document must
not be kept past its signature's expiry. `header_up X-Forwarded-For
{remote_host}` overwrites, never appends, because the BFF runs `TRUST_PROXY=1`.
There is no `basic_auth`. In the predecessor/session deployment described in
this section the app's own login is the gate; in production `#112` the chat
block adds the Authentik `forward_auth` gate described in "Header-mode cutover"
above, while the artifact origin stays ungated.

**The internal write route is not published.** `POST /internal/artifacts`
accepts artifact writes and checks only the bearer token, so the internet must
not reach it: the chat block has `handle /internal/* { respond 404 }` before the
catch-all. 404 rather than 403, because the edge should not confirm that an
internal route exists. The guard is Caddy-only by design — the MCP tool posts to
`http://bff:8787` on the compose `backend` network and never passes through
Caddy, so container-to-container writes keep working. Measured on
`caddy:2-alpine` with the fragment adapted (`/internal/*` becomes
`static_response` 404, with no `encode` and no `reverse_proxy`): through the edge
`POST /internal/artifacts` → **404**, while `POST /api/events` → 200 and
`POST /other` → 200; the same POST sent directly between containers → 200.

`--uninstall` removes the fragment and its import, stops the stack, then
`systemctl disable --now`s both stack units and the three guard timers
(`openchat-{ram-watchdog,dind-gc,artifact-usage}.timer`, so a deleted `bin` is
never left behind a firing timer), deletes their eight unit files, reloads
systemd and removes `/opt/stacks/openchat/bin`. It deliberately keeps `.env`,
the disk images (the data inside them), `ram-watchdog.state` and
`/etc/caddy/Caddyfile.openchat.bak`; delete those only after a restore test. A
later deploy reinstalls the units and
`bin`, and the repo's `deploy/remote/mount-disks.sh --umount` detaches a kept
image.

## Security boundary: OpenCode 2.3.2 has **no HTTP auth**

Measured by running the pinned image and curling it: `serve --hostname 0.0.0.0
--port 4096` answers `200` on `/session`, `/config`, `/app`, `/event` and
`/global/health` without credentials, with `OPENCODE_SERVER_PASSWORD`, with
`OPENCODE_PASSWORD`, and with both. The 1.x server password is gone in 2.x.

Consequences, and they are deliberate:

- The only protection for the OpenCode API is **network isolation**. `opencode`
  is attached to `backend` only; `backend` is not published; the browser reaches
  it exclusively through the BFF's ticket-protected Code routes.
- `OPENCODE_USERNAME`/`OPENCODE_PASSWORD` are still forwarded because the BFF
  sends them, but they do **not** authenticate anything on 2.3.2 and must not be
  relied on. A future OpenCode that restores auth is tracked in issue #38.
- Do not "fix" this by binding OpenCode to `127.0.0.1` (the BFF could not reach
  it) or by publishing a port (that would expose an unauthenticated API).
- `POST /internal/artifacts` is a container-to-container route: bearer-only, and
  refused at the edge (`handle /internal/*` answers `404`). The token lives in
  the root-only `opencode.json` and is never a browser credential.
- Any other container attached to `backend`, or root on the host, can call the
  API. That is the same trust level as the BFF itself, and the reason `backend`
  must never be shared with an untrusted stack.

## OpenCode version policy

`compose.dev.yaml` defaults to `ghcr.io/anomalyco/opencode:2.3.2` (interpolated as
`${OPENCODE_IMAGE:-…}`) for the optional Code-surface upstream. The tag is
versioned and must match the OpenCode major the Code surface supports
(`OPENCODE_CLIENT_RANGE` in `packages/opencode/src/version.ts`, `^2.3.0`).
The `latest` tag is **1.19.6**, the stale 1.x line — never use it. 2.3.3+ do not
exist yet; the upgrade path is issue #38.

## The derived image

`deploy/Dockerfile.opencode` is `FROM ghcr.io/anomalyco/opencode:2.3.2` plus
what upstream does not ship:

- `git`, `ripgrep`, `curl`/`ca-certificates` — agent tools and the CLI download;
- **Node.js** (`apk add nodejs`): the official image has no `node` and no `bun`,
  so the artifact tool's `tsx` runtime cannot run without it. The entrypoint
  (`opencode`), the user (root, unset) and the working directory stay upstream's;
  no `ENTRYPOINT`, `CMD` or `USER` line overrides them. Compose supplies
  `serve --hostname 0.0.0.0 --port 4096` as arguments to that entrypoint.
- the static Docker **CLI** (no daemon) from `download.docker.com`, verified
  against the sidecar `.sha256` before unpacking, with `TARGETARCH` mapped to
  `x86_64` (the release publishes `linux/amd64` only);
- the artifact tool at `/opt/artifact-tool` (outside `HOME`, so a writable config
  volume cannot shadow it). `tsx` is installed next to its package by pnpm; the
  image pins `/opt/artifact-tool/node_modules/.bin/tsx` as a symlink so the MCP
  command has one stable path. The entries are
  `/opt/artifact-tool/packages/artifact-tool/src/index.ts` and
  `/opt/artifact-tool/packages/python-tool/src/index.ts`; the latter runs with
  `OPENCHAT_PYTHON=/usr/bin/python3` against the 3.14 toolchain described in
  [`14-deployment.md`](14-deployment.md).

Build proof (worktree, amd64):

```
docker build -f deploy/Dockerfile.opencode -t openchat-opencode:probe .
# … exporting to image … naming to docker.io/library/openchat-opencode:probe done
```

Result: **797 MB**, `User` unset, `Entrypoint ["opencode"]`, `Cmd null`. Inside
that image: `opencode --version` → `opencode v2.3.2`; `node v24.22.3`,
`tsx v4.23.15`, `git 2.54.1`, `ripgrep 15.1.0`, `Docker version 29.10.0`; and
`tsx …/src/index.ts` with an empty stdin and a token exits `0` (without the token
it refuses by name). The config seed carries both variables the tool reads:
`OPENCHAT_BFF_URL=http://bff:8787` and `ARTIFACT_INTERNAL_TOKEN`.

If a future OpenCode release changes the config schema, `seed-config.sh` is the
one place to adjust; it creates the file once, repairs its mode to `0600` on
later runs, and leaves an agent-edited file's bytes alone. The one exception is
the upgrade path: when `mcp.openchat-memory` is missing, the script merges just
that entry into `mcp` (string- and comment-aware, every present key kept) and
prints that it added it. A file that already has the entry is not rewritten.

## What the tests pin

`apps/server/test/remote-deploy*.test.ts` (the fixture module is
`remote-deploy-fixtures.ts`):

- the Dockerfile's base tag, the absence of `latest`, and that entrypoint, CMD
  and user are inherited; every `COPY` source in every `deploy/` Dockerfile
  exists (the check that catches a `packages/` vs `apps/` typo);
- overlay network, aliases, memory limits, the pinned `OPENCODE_URL`, and the
  `disks-ready` gate with its `service_completed_successfully` dependants;
- a full `deploy.sh --dry-run`, refusal of secret arguments, the dind headroom,
  and a hostile-value replay: each rendered remote command is executed under a
  real `sh -c` and must not create a marker file;
- the `$` escape through the real filter, idempotency, the measured corruption
  and its repair;
- `.env` bootstrap: 0600, escaped digest, generated secrets, keep-existing,
  nothing printed; MCP config: 0600, exact command paths, one-time creation;
- disks: dry-run arithmetic, layout reuse, busy-unmount refusal, size
  validation for all five flags, temp-image creation, chown order after mount
  (also on the already-mounted branch) and the marker;
- Caddy: the `/api/events` handle without `encode` and `encode` only in the
  catch-all; the `/internal/*` guard answers `404` with no `encode` and no
  `reverse_proxy`, and the in-network MCP path is BFF-direct; three origins, SSE
  and header rules, staged validate-before-move (live files byte-identical on
  failure), backup path, remove path;
- `--uninstall` stops the stack, disables and removes both units and the three
  guard timers, removes `bin`, and prints what it keeps;
- `--with-guards` runs `deploy/host/install.sh` after the Caddy fragment, is
  off by default, is refused for `--uninstall`/`--unmount` and cannot fail the
  deploy once the swap succeeded;
- the boot guard stops only the compose project when a marker is missing, exits
  0 on a missing compose file or `.env`, and appears in no `docker.service.d`
  drop-in (also true of every OpenChat unit);
- retention keeps `current`/`previous`, deletes older releases, `src` trees and
  tags, refuses to delete when a kept release has no tag file, and never touches
  `latest` or another repository;
- the runbook states the interpolation rule, `Valid configuration`, the live
  state and the no-HTTP-auth boundary.

`remote-compose-merge.test.ts` merges `compose.dev.yaml` with the overlay through
`docker compose config --no-interpolate` and asserts that **every** service has a
`mem_limit`, that `/artifacts`, `/workspace` and the dind storage path are binds
under `disks/` (never named volumes), and that every image except the pinned
`dind` and the stock `disks-ready` gate is `openchat-*:${OPENCHAT_TAG}`. That is
the guard against the additive overlay: a seventh base service without an
overlay entry fails here instead of shipping uncapped.

`deployment.test.ts` keeps the static stack invariants (published ports,
read-only artifact mount, writer set, no secrets in compose) and
`release-workflow.test.ts` pins that every compose Dockerfile is in the release
matrix and that no matrix entry points at a missing file.

## Keyless deploy-agent stack (#220)

The SSH driver above stays the rollback path, but production is rolled out
automatically by the deploy-agent on the VPS: GitHub Actions requests a
short-lived OIDC token and calls the agent, which writes the compose file and
runs `docker compose pull && up -d --wait`. No SSH key and no long-lived secret
sits on the runner.

**Mandatory serial order.** Every automatic rollout runs
`CI` green on `main` → `images.yml` publishes one immutable `:<sha>` tag for
all 11 services → `auto-deploy.yml` reads that exact tag from the images run
name and skips it if `main` advanced → `deploy.yml` (`workflow_dispatch` only,
because the agent forbids `event_name=workflow_run`) mints the OIDC token and
POSTs `{stack: all-the-rest_openchat, image_tag: <sha>}`. `deploy.yml` also
re-checks `expected_sha` against current `main` before calling the agent. A
push-triggered deploy or an implicit `latest` is not allowed: either can roll
out untested code or a missing image. `apps/server/test/auto-deploy.test.ts`
and `apps/server/test/deploy-agent.test.ts` pin this chain.

| Piece | Path | What it is |
| --- | --- | --- |
| Production stack | `deploy/compose.yaml` | The merged single file (base + Hans overlay + remote overlay). Every OpenChat image is `ghcr.io/all-the-rest/openchat/<service>:${DEPLOY_IMAGE_TAG:-latest}`; no `build:`, no published port, `webnet` as the external edge, the four disk binds and the `disks-ready` gate. Hans services carry no profile (production always runs Hans); `google` and `email` stay optional. |
| CI-green image publish | `.github/workflows/images.yml` | `workflow_run` on successful `CI` push on `main`; checks out `github.event.workflow_run.head_sha` and builds/pushes all 11 `linux/amd64` images with one immutable `:<sha>` tag. Run name `images:<sha>` carries the tag for the next hop. No `latest` here. |
| Auto-deploy trigger | `.github/workflows/auto-deploy.yml` | `workflow_run` on successful `images.yml`; reads `display_title`, verifies the tag is still current `main`, and dispatches `deploy.yml` via `gh workflow run` with `image_tag` and `expected_sha`. No OIDC token or `/v1/deploy` call. |
| Deploy workflow | `.github/workflows/deploy.yml` | `workflow_dispatch` only (required exact `image_tag`, optional `expected_sha`), `environment: production`; OIDC audience `deploy-vps`, `POST $DEPLOY_URL/v1/deploy` with `{stack: all-the-rest_openchat, image_tag}`. Runs only on `main` of this repository and only when the `DEPLOY_URL` repository variable is set. |
| Versioned releases | `.github/workflows/release.yml` | Tag-triggered (`v<version>`) release builds with their own fast gates; pushes the 11 images tagged with the version and `latest`, and creates the GitHub Release. Not part of the automatic `main` rollout. |

**No new release for an image fix.** The release workflow has two dispatch
inputs for that: `source_tag` checks out an existing tag, `image_only` skips
the GitHub release. Both together rebuild and push the images of a release
that already exists, without moving its tag:

```sh
gh workflow run release.yml --ref main \
  -f dry_run=false -f source_tag=v3.1.2 -f image_only=true
```

The images job runs `mkdir -p apps/web/public/models` before the build, so a
tag whose `Dockerfile.bff` predates the build-stage `mkdir` still builds;
without the fetched models the web app falls back to server dictation. A
`source_tag` rebuild also re-tags `latest`, so pass `image_tag` when deploying
after rebuilding an older release.

**Public packages.** The VPS pulls anonymously, so each GHCR package must be
public. That is a package setting on GitHub (package page -> settings ->
danger zone), not something a workflow can decide; the `GITHUB_TOKEN` of a run
can push, but visibility changes need an admin. A private package shows up as
`403` on an anonymous manifest request. Check one with:

```sh
docker manifest inspect ghcr.io/all-the-rest/openchat/hans:3.1.2
```

**Host prerequisites** (operator-managed, after `deploy/compose.yaml` exists):

- `/opt/stacks/openchat/.env`, `0600`, from `deploy/env.example`; the agent
  never writes it.
- A deploy-agent allowlist entry `all-the-rest/openchat deploy/compose.yaml
  env-required`. The stack name is always `<owner>_<repo>`
  (`all-the-rest_openchat`). The dev stack now lives in `compose.dev.yaml`, so
  the agent's candidate detection finds `deploy/compose.yaml` even under a
  broader `all-the-rest/*` wildcard. The exact entry is still recommended
  belt-and-braces: `env-required` fails early on a missing `.env`.
- The `DEPLOY_URL` repository variable (`https://deploy.reisinger.pictures`).
- Required Reviewers on the `production` GitHub Actions environment (owner
  admin step) as the human approval gate for rollouts.

Automatic deploys always carry the exact `:<sha>` tag built from the CI-green
commit. For a deliberate rollback, dispatch `Deploy` by hand with an older
published tag (`image_tag: 3.2.2`), omitting `expected_sha`; restore the
deploy-agent's compose backup if the rollback also needs the earlier
`deploy/compose.yaml`.

## Acceptance on the host

Verified during the live deploy (release `20261118T141759Z`):

1. `deploy/remote/deploy.sh --dry-run` then `deploy/remote/deploy.sh` — disks,
   `.env` (values never printed), five builds, swap, Caddy last.
2. `docker exec caddy caddy validate --config /etc/caddy/Caddyfile --adapter
   caddyfile` — `Valid configuration`; the other site blocks kept serving.
3. `curl -sI https://chat.<domain>/healthz` — `200`; `/api/info` answers `200`
   or `401` for an unauthenticated probe; `POST /internal/artifacts` through the
   edge answers `404`.
4. `docker compose -p openchat ps` — four application containers up, no restart
   loop; one artifact written through a signed URL and read back, including
   after a container restart.

Owner-only, because they need the real password or a human eye:

5. Browser login at `https://chat.<domain>` with the real password, and one Code
   ticket exchange in the embedded frame.
6. Rehearse a rollback (`swap.sh` with the previous release) on the live box.

## Assumptions

- The predecessor `.env` still exists at `/opt/stacks/dev-vm/.env` with
  `AUTH_USER` and a bcrypt `AUTH_HASH`. If it does not, write
  `OPENCHAT_PASSWORD_HASH` by hand (with `$$`) before the first deploy.
- The host Caddy keeps its config at `/etc/caddy/Caddyfile` inside a container
  named `caddy`, and that file's directory is writable by the container.
- `webnet` exists and the `caddy` container is attached to it.
- Docker on the host can mount loopback filesystems (root, no user namespace
  restriction on `mount`).
- The SSH driver still builds images on the host; the deploy-agent path pulls
  them from GHCR instead (see the #220 section above).
