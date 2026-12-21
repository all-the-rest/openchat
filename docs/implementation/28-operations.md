# 28 — Operations: signals, backups, upgrade and rollback

**Status:** 2026-11-18; Hans backup/status update 2026-12-17 (#66). The
monitoring and backup half of issue #9 (M7). It adds two host scripts,
`deploy/remote/status.sh` (read-only probes) and `deploy/remote/backup.sh`
(archive, retention, restore-check), installs both as
`/opt/stacks/openchat/bin/*` on the next deploy, and documents the recovery
sequences. It does not change the stack: no new container, no new port, no
external monitoring service. On the Hans backend `backup.sh` archives the
`.env`-grade `hans-data` disk instead of the OpenCode config/state, and
`status.sh` expects the Hans services and `mode:hans` healthz. The owner-run
reactivation sequence stays in
[`38-hans-deployment.md`](38-hans-deployment.md); this page only carries the
shared backup/status facts.

This page is the runbook. It builds on
[`14-deployment.md`](14-deployment.md) (compose stack, `deploy/swap.sh`,
secrets) and [`20-remote-deploy.md`](20-remote-deploy.md) (SSH driver, disks,
Caddy). Every command below exists in this repository or in the host's standard
tool set; nothing here is a proposed flag.

## What runs where

| Script | Runs on | Needs | Writes |
| --- | --- | --- | --- |
| `deploy/remote/deploy.sh` | owner's laptop | `ssh`, `rsync` | everything on the host |
| `deploy/remote/status.sh` | the host | `docker`, `curl`, `df` | nothing |
| `deploy/remote/backup.sh` | the host | `tar`, `sha256sum` or `shasum` | one 0600 archive + two sidecars in `--out-dir` |
| `deploy/remote/mount-disks.sh` | the host | `mount`, `mkfs.ext4` | mounts, chown, four `.openchat-disk` markers (incl. `hans-data`) |
| `deploy/swap.sh` | the host | `docker`, `curl` | `current`/`previous` links, containers |

Host paths used below: stack `/opt/stacks/openchat`, secrets
`/opt/stacks/openchat/.env`, compose project `openchat`, host
`root@reisinger.pictures`.

## Signals

`status.sh` prints one line per signal and exits `0` when every signal is `ok`
or `warn`, `1` when one is `FAIL`, and `2` on a usage error. It starts no
container, touches no file and needs no credential.

```bash
# on the host
/opt/stacks/openchat/bin/status.sh

# from the laptop (the exit code crosses SSH unchanged)
ssh root@reisinger.pictures /opt/stacks/openchat/bin/status.sh
```

Example of a healthy stack:

```
release    ok   current -> releases/20261217T120000Z (tag 20261217T120000Z)
containers ok   8/8 running, 8 healthy
uptime     ok   Up 3 days (healthy); restarts 0
healthz    ok   200 ok:true, mode hans, BFF version 2.6.5 (Hans backend 0.16.0)
restarts   ok    artifact-host=0 artifact-tool=0 bff=0 documents=0 documents-tool=0 hans=0 memory-tool=0 stt=0
disk       ok   warn 85%, crit 95%: / 41% (26.0/48.0 GiB free), stack 41% ...
ram        ok   2740 MiB of 3900 MiB available (70%)
```

| Signal | Probe | `warn` | `FAIL` | What it means |
| --- | --- | --- | --- | --- |
| `release` | `current` is a link into `releases/` and carries a `tag` file | — | link missing, target missing | The stack is not pointing at a release a rollback can name. |
| `containers` | compose label `com.docker.compose.project=openchat`, state and `.State.Health` per container | `starting` health | expected service missing, not `running`, or `unhealthy` | A compose health check is failing or a container stopped. Expected services default to `bff,hans,artifact-host,documents,artifact-tool,memory-tool,documents-tool,stt` (`--expect`); no `opencode`/`code-host`. |
| `uptime` | BFF `Status` and `RestartCount` | — | BFF not up | Informational: how long the BFF has run. A reset with restarts `0` was a deploy or manual restart, not a crash. |
| `healthz` | `GET http://127.0.0.1:8787/healthz` (`BFF_PORT` from `.env`) | `mode:fake` on a Hans stack | not `200`, or no `{"ok":true}` | The BFF process answers. **Liveness only**: Hans reachability and the sandbox probe are not part of it — those are owner steps in [`38-hans-deployment.md`](38-hans-deployment.md). |
| `restarts` | `.RestartCount` per container | — | any container above `--restart-max` (default 3) | A restart loop. Look at that container's logs (`--logs`). |
| `disk` | `df -P -k` on `/`, the stack root and `disks/{artifacts,workspace,memory,hans-data}` | ≥ `--disk-warn` (85%) | ≥ `--disk-crit` (95%) | The loop images fill quietly; a full artifacts image turns writes into `500 internal_error`, and a full `hans-data` image blocks Hans' SQLite writes. |
| `ram` | `MemAvailable`/`MemTotal` from `/proc/meminfo` (or `--meminfo FILE`) | below `--ram-warn` (10%) | below `--ram-crit` (5%) | Host pressure. The legacy opt-in RAM watchdog stops the predecessor `opencode` service; it is not part of the Hans first-deploy set. A missing `/proc/meminfo` is `skip`, not a failure. |
| `logs` | `docker logs --tail N` for containers the probes flagged | any failing container | — | Only with `--logs N` (default `0`). It tails what is already broken; it is not a second check. |

Off-host uptime is a client-side check, not a service: from any other machine,
`curl -fsS https://chat.reisinger.pictures/healthz`. An external pinger is a
hosting decision and is deliberately not part of this stack.

`/healthz` says nothing about OpenCode. Use the login page or
`/api/info` behind the session for the upstream; the deploy's own validation in
`deploy/swap.sh` is the unauthenticated version of that probe.

## Backup

`backup.sh` archives six sources into **one** timestamped 0600 file outside
the stack:

| Source | Host path | Why |
| --- | --- | --- |
| `.env` | `/opt/stacks/openchat/.env` | the credentials that make the restored stack the same stack |
| `hans-data/` | `/opt/stacks/openchat/disks/hans-data` (marker `.openchat-disk` inside the image) | Hans state: `hans.json` (provider keys + MCP bearer tokens), `hans.db`, per-user sandboxes — `.env`-grade, 0600 |
| `artifacts/` | `/opt/stacks/openchat/disks/artifacts` | user documents |
| `workspace/` | `/opt/stacks/openchat/disks/workspace` | workspace and `chats/` working files (per-user chat tree) |
| `memory/` | `/opt/stacks/openchat/disks/memory` | agent memory store (facts, notes) |
| `accounts/` | the `${PROJECT}_accounts` Docker volume (BFF-only; `--accounts-dir` overrides) | account store, admin digest and principal-migration marker |

The predecessor `opencode-config/`/`opencode-data/` sources are out of the
active backup; they stay on the host for the parked Code surface and rollback
(#67 keeps their scripts). The archive contains `manifest.txt` (kind, bytes,
file count and source per entry), `checksums.sha256` (one sha256 per payload
file) and the six sources with their modes, so `.env` and `hans.json` stay
`0600`. Beside the
archive sit `<name>.sha256` (the archive's own digest) and
`<name>.manifest.txt`. No value from `.env` or `hans.json` is read into the
manifest or printed.

```bash
# plan only: prints the six sources, sizes, free-space need and retention
/opt/stacks/openchat/bin/backup.sh --stack-dir /opt/stacks/openchat --dry-run

# the real run (default --out-dir /var/backups/openchat, default --keep 14)
/opt/stacks/openchat/bin/backup.sh --stack-dir /opt/stacks/openchat

# verify the newest archive without touching live data
/opt/stacks/openchat/bin/backup.sh --stack-dir /opt/stacks/openchat --restore-check
```

Behaviour that matters during an incident:

- **Refuses instead of guessing.** A missing, unreadable or symlinked source
  stops the run before anything is written. The archive target itself must not
  be inside the stack.
- **Free space is a precondition.** The script compares the payload size with
  `df` on `--out-dir` and refuses when the archive would not fit. A backup that
  fills the disk is an outage, not a backup.
- **Symlinks are archived as symlinks.** A link inside the workspace that
  points at `/etc` is stored as a link and never read; only the five named
  sources are read.
- **The Hans disk must be mounted.** `hans-data` is read only when its marker
  `disks/hans-data/.openchat-disk` is present. The marker lives inside the
  image, so an unmounted image shows an empty host directory: the run refuses,
  naming `openchat-disks.service` (or `mount-disks.sh`) instead of archiving
  an empty state directory. A `hans.json` that is not `0600` is warned about
  (the value is never printed). Unlike the predecessor path, there is no
  migration stamp and no named-volume fallback: Hans state is fresh-start
  data on its own disk.
- **Retention deletes only its own files.** `openchat-backup-YYYYMMDDTHHMMSSZ.tar.gz`
  plus its exact sidecars; anything else in `--out-dir` is left alone. The
  newest `--keep` archives stay.
- **A live backup can be inconsistent.** The workspace and the state sources are
  read while the stack runs. If a file changes mid-tar, the run fails, removes the
  partial archive and tells you to use a quiet window. Prefer a time with no
  agent job (the cron example below is 03:15 UTC).
- **It costs one read of every byte.** Four loop images (artifacts, workspace,
  memory, hans-data) are hashed and tarred in one run; on this host that is
  several GiB of I/O.

Capacity check on this host: `/` had 48 GiB free; the sources are capped at
about 4 GiB (workspace) + 2 GiB (artifacts) + 1 GiB (memory) + the chosen
`--hans-data-size` (default 2 GiB).
Fourteen copies do **not** fit if the disks are full. Start with `--keep 7` and
watch `df`, or point `--out-dir` at a larger mounted volume. Storage planning is
an owner decision; the script only refuses to make it worse.

Scheduling is owner-run. No timer is installed by this change; a root crontab
entry with the stable path:

```cron
15 3 * * * /opt/stacks/openchat/bin/backup.sh --stack-dir /opt/stacks/openchat --keep 7 >> /var/log/openchat-backup.log 2>&1
```

## Restore

1. **Verify first.** `--restore-check` extracts into a fresh temporary
   directory, checks the archive digest (when the sidecar exists), refuses
   absolute paths, `..` segments and unexpected top-level entries, and verifies
   every payload checksum:

   ```bash
   /opt/stacks/openchat/bin/backup.sh --stack-dir /opt/stacks/openchat --restore-check
   ```

   A failing checksum means the archive or the snapshot is not trustworthy; take
   a new backup and do not restore this one.

2. **Stop only this stack.** The data stays where it is:

   ```bash
   cd /opt/stacks/openchat
   docker compose --project-name openchat --env-file .env \
     --file current/compose.yaml --profile "*" stop
   ```

3. **Extract into a scratch directory** (never over live data):

   ```bash
   archive=/var/backups/openchat/$(ls -1t /var/backups/openchat | grep -E '^openchat-backup-[0-9]{8}T[0-9]{6}Z\.tar\.gz$' | head -n 1)
   scratch=$(mktemp -d)
   tar -xzf "$archive" -C "$scratch"
   ls -la "$scratch"
   ```

4. **Put the six sources back.** `rsync --delete` makes the target match the
   archive. The Hans state lives on its own disk, so mount the disks first and
   restore its 0600 config exactly (never widen a mode to make a restore pass):

   ```bash
   bash /opt/stacks/openchat/bin/mount-disks.sh --stack-dir /opt/stacks/openchat
   install -m 600 "$scratch/.env" /opt/stacks/openchat/.env
   rsync -a --delete "$scratch/hans-data/" /opt/stacks/openchat/disks/hans-data/
   chmod 600 /opt/stacks/openchat/disks/hans-data/hans.json
   rsync -a --delete "$scratch/artifacts/" /opt/stacks/openchat/disks/artifacts/
   rsync -a --delete "$scratch/workspace/" /opt/stacks/openchat/disks/workspace/
   rsync -a --delete "$scratch/memory/" /opt/stacks/openchat/disks/memory/
   # accounts is a BFF-only Docker volume, not a host directory: stop the stack
   # first, then restore into the volume mountpoint.
   accounts=$(docker volume inspect openchat_accounts --format '{{ .Mountpoint }}')
   rsync -a --delete "$scratch/accounts/" "$accounts/"
   rm -rf "$scratch"
   ```

   The hand-tended per-user chat-tree ACLs are not in the archive: re-apply them
   after restore, and re-run the Landlock traversal check in the runbook before
   trusting agent writes. There is no `sandbox.sharedFolders` to restore.

5. **Repair ownership and start the Hans release that was current.** A stopped
   stack is not started by `swap.sh` (it validates a running one), so use the
   release's own three compose files with the same environment the deploy uses:

   ```bash
   bash /opt/stacks/openchat/bin/mount-disks.sh --stack-dir /opt/stacks/openchat
   cd /opt/stacks/openchat
   # The release's compose.yaml is already the three-file render (flattened),
   # so a single --file is correct here.
   OPENCHAT_TAG=$(cat current/tag) COMPOSE_PROFILES=hans \
     docker compose --project-name openchat --env-file .env \
     --file current/compose.yaml up -d --wait --wait-timeout 120
   ```

6. **Verify.** `/opt/stacks/openchat/bin/status.sh` must exit `0`, and the login
   plus one artifact read must work. If the image of that release was pruned,
   check out its tag and redeploy from that checkout
   (`deploy/remote/deploy.sh --tag <tag> --expect-version "$(cat VERSION)"`):
   the driver syncs the source tree it runs in, not the tag's.

Restoring an old `.env` also restores the secrets of that day. If secrets were
rotated since, rotate again after the restore (next section).

## Upgrade

This stack has no registry: an upgrade is a git checkout plus a host-side
rebuild. `deploy.sh --tag` selects the image tag, `--expect-version` makes the
swap fail unless `/healthz` reports that version, and `deploy.sh` rolls back to
`previous` by itself when validation fails. Before swapping, the driver stops
Hans, applies the current idempotent config seeder (including migrations such
as `limits.loginPerMinute`), and runs its read-only check. If this phase fails,
it restarts Hans from the current release without rebuilding. Do not manually
run the check-only command before the driver; use the driver's seed-and-check
step so older configurations are migrated safely.

```bash
# on the laptop, from a clean checkout
git fetch --tags
git checkout <release-tag>
cat VERSION                                  # the value for --expect-version
deploy/remote/deploy.sh --dry-run --tag <release-tag> --expect-version "$(cat VERSION)"
deploy/remote/deploy.sh --tag <release-tag> --expect-version "$(cat VERSION)"
```

Then on the host:

```bash
/opt/stacks/openchat/bin/status.sh
```

The deploy's own validation already probed `/healthz` and `/api/info`; `status.sh`
confirms the container set, restart counts, disk and RAM afterwards.

### Rollback

In header mode the gate sits in front of the app, so order matters. **Never
remove the gate while `AUTH_MODE=header`**: the BFF still trusts the identity
header from the direct peer, and without the gate's strips a forged
`X-Authentik-Uid` would be accepted. Safe sequence:

1. Set `AUTH_MODE=session` in the stack `.env` and restart `bff`.
2. Verify the password login works through the gate (double login is fine).
3. Then remove only the gate, keeping both site blocks, including the artifact
   origin:

```bash
ssh root@reisinger.pictures
cd /opt/stacks/openchat
cur=$(cat current/tag)
sed "s/__OPENCHAT_DOMAIN__/reisinger.pictures/g" \
  "src/$cur/deploy/remote/Caddyfile.openchat" > /tmp/openchat.caddy
bash "src/$cur/deploy/remote/caddy.sh" --install \
  --fragment /tmp/openchat.caddy --no-gate
```

`caddy.sh --remove` is not the rollback: it also removes the artifact site. A
later `deploy.sh` renders the gate-less fragment by itself while `.env` is not
`AUTH_MODE=header`.

Fast path, no rebuild: point `swap.sh` at the release `previous` names, with the
tag that release recorded.

```bash
ssh root@reisinger.pictures
cd /opt/stacks/openchat
tag=$(cat previous/tag)
version=$(cat "src/$tag/VERSION")
env OPENCHAT_TAG="$tag" COMPOSE_PROFILES=opencode \
  bash "src/$tag/deploy/swap.sh" --stack-dir /opt/stacks/openchat \
  --release "$(readlink previous)" --expect-version "$version"
```

From the laptop, the same result through the driver (it rebuilds the old tag's
images from the synced source):

```bash
git checkout <previous-tag>
deploy/remote/deploy.sh --tag <previous-tag> --expect-version "$(cat VERSION)"
```

`swap.sh` moves `current` to the candidate and, on a failed probe, back to the
release that ran before; a failed rollback exits non-zero and leaves the links
for a human, never a half-swapped stack.

A release from before the migration binds the named volume instead of
`disks/opencode-data`. The rollback still runs, but `swap.sh` prints a warning
that the volume holds only the pre-migration snapshot: sessions written after
the migration are **not** in that copy.

## Rotate secrets

The keys live only in `/opt/stacks/openchat/.env` (mode `0600`). Rotation is an
owner action; `env-bootstrap.sh` deliberately refuses to overwrite the file.

| Key | Read by | Effect |
| --- | --- | --- |
| `SESSION_SECRET` | bff | every login session is invalidated |
| `CODE_TICKET_SECRET` | bff | legacy Code cookies; code-host is parked on Hans |
| `ARTIFACT_SIGNING_KEY` | bff, artifact-host | outstanding signed artifact URLs stop working |
| `ARTIFACT_INTERNAL_TOKEN` | bff, artifact-tool sidecar | the agent's artifact tool fails until both sides carry the new value |
| `DOCUMENTS_TOKEN` | documents service, bff | document jobs fail until both sides carry the new value |
| `DOCUMENTS_INTERNAL_TOKEN` | bff, documents-tool sidecar | the documents tool fails with `401` until both sides carry the new value |
| `MEMORY_INTERNAL_TOKEN` | bff, memory-tool sidecar | the agent's memory tool fails with `401` until both sides carry the new value |
| `ARTIFACT_MCP_TOKEN` / `MEMORY_MCP_TOKEN` / `DOCUMENTS_MCP_TOKEN` / `GMAIL_MCP_TOKEN` / `CALENDAR_MCP_TOKEN` / `EMAIL_MCP_TOKEN` | Hans (`hans.json`), the MCP sidecars, the Google service's two MCP paths and the email sidecar | rotate in `.env`, then re-seed `hans.json` and pass `--check` with Hans stopped |
| `HANS_PASSWORD` | bff, Hans service user | Basic credential used by the BFF; update the `users[]` hash in `hans.json` too |
| `HANS_ADMIN_PASSWORD` | Hans `admin` account | first boot only; already cleared from `.env` after step 3 of the runbook |
| `OPENCHAT_PASSWORD` / `OPENCHAT_PASSWORD_HASH` | bff | bootstrap credential only: seeds the first super-admin on a fresh store, never rewrites an existing account; exactly one shape must be set; the Hans path generates a plaintext password |
| `OPENCHAT_ADMIN_EMAIL` | bff | login email of the bootstrap super-admin (default `${OPENCHAT_USER}@localhost`); renaming it later does not rename the stored account |

To rotate an existing account's password, change it through the app rather
than the environment: the store bumps that account's session epoch, so only
its cookies are invalidated. The account route ships in slice C; until then,
edit `accounts.json` by hand: replace the bcrypt hash and raise
`sessionEpoch` by one in the same edit, then restart. A manual hash edit alone
does not bump the epoch. Rotating `SESSION_SECRET` logs everyone out instead.
`OPENCHAT_USER` is the legacy principal: Basic-mode login name and the source
key of the one-time principal merge.

After an upgrade, the legacy `OPENCHAT_USER` rows stay in `.push`,
`.companions` and `.pets`; the first session-mode boot copies them into the
first admin's id and records each completed merge in
`$ACCOUNT_STORE_DIR/principal-migration.json` (default
`/workspace/.accounts`, the BFF-only `/accounts` volume in Compose), so later
boots do not merge again. A rollback to the previous image (or
`AUTH_MODE=basic`) still sees them; rows written under the legacy key in that
window are not merged automatically afterwards. Push preferences already
stored for the admin id win; the legacy record stays readable under its own
key.

The account store itself moved out of the agent-shared `chats/.accounts`
tree into that BFF-only volume. The first boot imports an existing legacy
store once (a conflict stops the boot); a rollback image reads the old
directory again and does not see accounts created after the move.

```bash
cd /opt/stacks/openchat
umask 077
cp -p .env ".env.$(date -u +%Y%m%dT%H%M%SZ).bak"
key=SESSION_SECRET
value=$(openssl rand -hex 32)
awk -v k="$key" -v v="$value" 'BEGIN { FS = OFS = "=" } $1 == k { print k "=" v; next } { print }' \
  .env > .env.new
chmod 600 .env.new
mv .env.new .env
unset value
```

Restart the services that read the key (the release's `compose.yaml` is the
three-file render; the whole stack is also fine, but `hans` is the expensive
one):

```bash
cd /opt/stacks/openchat
OPENCHAT_TAG=$(cat current/tag) COMPOSE_PROFILES=hans \
  docker compose --project-name openchat --env-file .env \
  --file current/compose.yaml up -d --force-recreate bff artifact-host
```

The five `*_MCP_TOKEN` values are baked into the seeded `hans.json`. Rotate
them in `.env`, then stop Hans and re-run the seeder and its `--check` against
the mounted `disks/hans-data/hans.json` (the driver's seed step does exactly
this during a deploy). Export only those five token lines — never source the
whole `.env`. `*_INTERNAL_TOKEN` values need no config edit: they are read by
the BFF and their sidecar from `.env` at container start.

Then restart `bff artifact-host documents hans artifact-tool memory-tool
documents-tool stt` and run `bin/status.sh`. Re-run `hans sandbox probe` after
any Docker/kernel change. Take a backup after a rotation: the new `.env` and
`hans.json` are what a restore must keep.

## Common failures

| Symptom | First commands | What to do |
| --- | --- | --- |
| SSH times out | `ssh -o ConnectTimeout=5 root@reisinger.pictures true` | The site may still be up; use the provider console. Nothing on the laptop can fix an unreachable host. |
| `disk FAIL` | `df -h / /opt/stacks/openchat/disks/*`; `docker system df` | Trim the shared build cache with `docker builder prune -f --keep-storage 4GB` (the deploy does this too). Artifact eviction is an owner decision; never delete `disks/*.img` or a mounted image's contents. |
| Certificate expired or ACME failing | `docker logs --tail 50 caddy`; `docker exec caddy caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile` | Fix DNS or port 80/443 reachability (owner/provider), then `docker exec caddy caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile`. The stack's own blocks are unaffected by the deploy. |
| `containers FAIL` | `bin/status.sh --logs 100`; `docker logs --tail 200 openchat-bff-1` | Read the flagged container's logs. `restart: unless-stopped` brings it back; a repeated `restarts` failure is a crash loop, not a transient. |
| `healthz FAIL`, container up | `curl -fsS http://127.0.0.1:8787/healthz`; `docker logs --tail 100 openchat-bff-1` | The BFF is alive but not answering; check its log for a failed boot (missing secret is a start failure, not a default). |
| `release FAIL` | `readlink /opt/stacks/openchat/current`, `ls releases` | A half-finished swap. Roll back with the `previous` release or redeploy the recorded tag. |
| Mounts missing after a reboot | `systemctl status openchat-disks.service`; `bash /opt/stacks/openchat/bin/mount-disks.sh --stack-dir /opt/stacks/openchat` | `disks-ready` refuses to start the stack and the boot guard stops it. Mount first, then start with the compose command from "Restore" step 5. |
| Only a Hans sidecar is down | `bin/status.sh --logs 100`; `docker logs --tail 100 openchat-<sidecar>-1`; re-run `seed-hans-mcp.py --check` | `/healthz` stays `200` by design — dictation and MCP sidecars are optional/direct routes. Check memory (`ram` line), the sidecar log and token drift in that order; never publish an internal port to "fix" it. |
| Version skew after an upgrade | `swap.sh` output, `bin/status.sh` | The deploy should have rolled back. If it did not, use "Rollback" above; never leave `current` on a release that does not report the expected version. |

## Upgrade and restore test

Locally scriptable and network-free (part of `pnpm run deploy:test`, called by
CI's fast job):

```bash
pnpm run deploy:test
```

`deploy/remote/test/upgrade.test.sh` runs the real `deploy/swap.sh` against a
temporary stack with a fake `docker` and a fake `curl`: release A → release B →
rollback to A, and a candidate whose `/healthz` does not report
`--expect-version`, which must leave `current` on A. It also checks that
`deploy/remote/deploy.sh --dry-run` plans the tag and the version check. This is
the whole upgrade/rollback state machine; only the SSH and container runtime
are stubbed.

Owner-run, because they need the live host, real images and a browser:

1. `deploy/remote/deploy.sh --dry-run --tag <tag> --expect-version "$(cat VERSION)"`
2. `deploy/remote/deploy.sh --tag <tag> --expect-version "$(cat VERSION)"`, then
   `bin/status.sh` exits `0`.
3. `bin/backup.sh --restore-check` passes for the backup taken before the
   upgrade.
4. Rollback via `previous`, then forward again: both directions end with
   `status.sh` exit `0` and one successful login.
5. Restore drill into a scratch directory on the host (step 3 of "Restore"),
   then a full restore in a quiet window when a real rollback is acceptable.

## Tests and deliberate omissions

| File | Pins |
| --- | --- |
| `deploy/remote/test/backup.test.sh` | dry-run writes nothing; six-source archive (`.env`, `hans-data`, artifacts, workspace, memory, accounts) with 0600 secrets and a secret-free manifest; accounts volume resolved by name; sidecar digest; checksum mismatch detected; retention keeps N and spares foreign files; missing/symlinked source refused; inner symlink not followed; an unmounted hans-data image is refused instead of archiving an empty directory; a readable `hans.json` is warned about; restore-check leaves live data alone; `--out-dir` inside the stack refused |
| `deploy/remote/test/status.test.sh` | one line per signal; the eight Hans services; healthz `mode:hans` and a 500, unhealthy/exited container, restart threshold, disk and RAM thresholds exit `1`; `--logs` tails only failing containers; no write under the stack |
| `deploy/remote/test/upgrade.test.sh` | A → B → rollback; `--expect-version` rollback; a rollback to a volume-bound predecessor release warns about the pre-migration snapshot; deploy dry run plans tag and version |
| `deploy/remote/test/opencode-data-preflight.test.sh` | deprecated predecessor script: refusal with the exact migration command; empty, missing and stamped volumes pass; a dry run performs the read-only checks and prints `would refuse: …` with exit 0 |
| `deploy/remote/test/seed-config.test.sh` | deprecated predecessor script: fresh seed; pre-memory upgrade; root-level insert; invalid merge leaves the file; a fully seeded file is kept; a rotated token refreshes only the memory entry |

Not automated, on purpose:

- **No backup timer.** Scheduling is an owner choice (cron example above); a
  timer unit would need install/uninstall plumbing in a deploy that is already
  live.
- **No external uptime service.** It would add a third party and a credential.
  Off-host `curl https://chat.<domain>/healthz` from the owner's machine covers
  the same question.
- **`status.sh` does not probe `/api/info`.** An unauthenticated probe can only
  prove the auth guard (see `swap.sh`); the login page and the deploy validation
  are the real upstream checks.
- **No live restore in CI.** The archive format and the restore path are tested
  against fixtures; a real restore needs the host's volume mountpoint and a stop
  window.
- **No artifact eviction.** `bin/status.sh` warns; deleting user documents is an
  owner decision, never a timer's.
