# Hans SSO activation (#99)

Owner-run cutover on the VPS from Hans' Basic service credential to the
forwarded per-user header. Nothing here runs from an agent or CI; the BFF,
Hans and the deploy driver are already shipped.

## Switches

| Switch | Location | Effect |
|---|---|---|
| `HANS_SSO_HEADER` | BFF env (host `.env`, renders into compose) | The BFF sends the authenticated principal in this header instead of Basic. A Hans call without a principal context fails closed. Must equal the header seeded into Hans (`X-OpenChat-User`). |
| `HANS_SSO_TRUSTED_PROXY` | host `.env`, read by `deploy.sh` for the seed check | Hans accepts the header only from this `/32`. The seeder writes `sso.mode=header`, `sso.headers=[X-OpenChat-User]`, `trustedProxies=[<value>]`, `allowBasicAuth=false` and `autoCreateUsers=true` (a forwarded principal unknown to Hans is created on its first request, #203). |
| `HANS_BFF_IP` | host `.env`, read by compose and the seeder | Static BFF address on `hansedge` (default `172.31.0.3`). Must be the IP inside `HANS_SSO_TRUSTED_PROXY`: the seeder refuses a wildcard, a subnet or a foreign address, and `--check` reports it as drift. |
| `HANS_EDGE_SUBNET` | host `.env`, read by compose | Optional override (default `172.31.0.0/24`) only on a Docker network collision. Keep `HANS_BFF_IP` inside it. |
| `--accounts <file>` | owner-run seeder; `deploy.sh` passes it automatically | One Hans user per OpenChat account (`u_...`), disabled state mirrored from the account. |

Couplings that make the order mandatory:

- Without `HANS_SSO_HEADER` the BFF refuses a second enabled account (at
  boot, on invite acceptance and on re-enable): every account would share the
  one Hans service identity. Keep exactly one enabled account until the
  cutover.
- `HANS_SSO_TRUSTED_PROXY` in `.env` makes the next `deploy.sh` seed
  verification require a matching `sso` block in `hans.json` (`check_sso`).
  Seed the block first, or in the same maintenance window.
- With `allowBasicAuth=false`, a BFF that does not forward the header cannot
  log in. The BFF must get `HANS_SSO_HEADER` and restart in the same window.
- The deploy check reads the account store (`--accounts`) when its volume is
  mounted and fails if `HANS_SSO_TRUSTED_PROXY` is set without an
  `accounts.json`. With `autoCreateUsers=true` Hans provisions unknown
  forwarded principals on their first request (#203), but each enabled
  account still warms an event hub at boot (one Hans stream per account):
  run the seeder once for the existing accounts or those hubs get 401 and
  retry until the first request provisions them.

## Preconditions

- All #99 PRs merged and a release deployed with SSO still off.
- The `accounts` volume has the real accounts (including a super-admin).
- `$STACK_DIR=/opt/stacks/openchat`, `CONFIG=$STACK_DIR/disks/hans-data/hans.json`,
  `ACCOUNTS=$(docker volume inspect openchat_accounts --format '{{.Mountpoint}}')/accounts.json`.
- Decision taken what happens to sessions owned by the old service user
  `hans` (see "Existing sessions" below).

## 0. Deploy the code with SSO off

`HANS_SSO_HEADER` and `HANS_SSO_TRUSTED_PROXY` stay empty. Deploy, then log in
with the password as before. Verify the network segment:

```sh
docker network inspect openchat_hansedge \
  --format '{{range .Containers}}{{.Name}} {{.IPv4Address}}{{"\n"}}{{end}}'
```

Exactly `bff` (172.31.0.3/24) and `hans`; Hans publishes no port. The BFF's
Hans URL is the hansedge-scoped alias `hans-sso`, so its source address is
always the trusted static IP.

## 1. Back up and provision Hans users

Stop Hans while its config is edited:

```sh
docker compose --profile hans stop hans
cp -p "$CONFIG" "$CONFIG.bak-$(date +%Y%m%d-%H%M%S)"
# only the five MCP tokens + GOOGLE_MCP_PORT out of .env, never source it:
export ARTIFACT_MCP_TOKEN=$(sed -n 's/^ARTIFACT_MCP_TOKEN=//p' .env)
# … MEMORY, DOCUMENTS, GMAIL, CALENDAR, GOOGLE_MCP_PORT the same way
python3 deploy/hans/seed-hans-mcp.py --config "$CONFIG" --accounts "$ACCOUNTS" --check
python3 deploy/hans/seed-hans-mcp.py --config "$CONFIG" --accounts "$ACCOUNTS"
```

## 2. Seed the SSO block (Hans still stopped)

```sh
HANS_SSO_TRUSTED_PROXY=172.31.0.3/32 \
  python3 deploy/hans/seed-hans-mcp.py --config "$CONFIG" --accounts "$ACCOUNTS"
HANS_SSO_TRUSTED_PROXY=172.31.0.3/32 \
  python3 deploy/hans/seed-hans-mcp.py --config "$CONFIG" --accounts "$ACCOUNTS" --check
```

The second command must exit 0. It verifies both blocks, the trusted proxy,
`allowBasicAuth=false`, every enabled account and the scrypt hashes.

## 3. Put the switches into the host `.env`

```sh
HANS_BFF_IP=172.31.0.3
HANS_SSO_TRUSTED_PROXY=172.31.0.3/32
HANS_SSO_HEADER=X-OpenChat-User
```

No secrets in these values; `.env` stays 0600 on the host.

## 4. Deploy = activate

Run the normal deploy. It stops Hans, runs the seed `--check` with the account
store (must pass now) and recreates BFF and Hans with the new environment.
Watch `docker compose logs -f bff hans` for 401s or identity errors.

## 5. Two-user E2E (acceptance)

The identity, chat, file and schedule half of this list runs automatically
against a real Authentik and a real Hans with `bash deploy/test/sso/run.sh`
(locally and in CI, see [66-sso-acceptance.md](66-sso-acceptance.md)). The
browser-only steps (push on A's devices, a turn surviving a closed tab) still
need two browser profiles:

With two browser profiles A and B:

- A creates a chat; note `/c/<id>`.
- B opens A's URL: 404, and A's chat is absent from B's sidebar.
- B cannot resume A's session (404).
- While A prompts, no A event appears in B's stream (each has its own hub).
- A tool call from each session is attributed to that user's `u_...` id in
  the Hans logs.
- A starts a long turn, closes the tab: the turn still completes and its push
  arrives on A's devices only (A's hub keeps running server-side).
- A failed turn retries as A (no 403), and B receives no notice.

Only after this passes is the Basic fallback considered retired, and #99 can
be closed.

## Existing sessions — migration is not supported yet

Before SSO, every session belongs to the Hans service user `hans`. After the
cutover, `listSessions(u_...)` returns only that account's sessions, so the old
history is not shown in OpenChat. Hans encrypts owner-scoped session fields
(including titles, prompts and messages) using the username as part of the
encryption context. Updating `sessions.username` in SQLite is therefore
**not** a migration: it makes encrypted data unreadable and leaves other
owner-scoped records and filesystem workspaces inconsistent.

There is currently no supported Hans API/CLI to migrate a user's full history
and data to another principal. Do not edit `hans.db` directly, even with a
backup. For a cutover that preserves history, stop here until a migration
procedure is implemented and tested against a copy of the production database.
Otherwise, keep the old `hans` data intact and understand that it remains
unavailable to the new account. The selected owner decision is to migrate, so
the SSO cutover is blocked until that safe procedure exists.

## Rollback

1. Remove `HANS_SSO_HEADER` and `HANS_SSO_TRUSTED_PROXY` from `.env`.
2. Remove the `sso` block from `hans.json` (or set `allowBasicAuth=true`) —
   otherwise Hans keeps rejecting Basic and the next seed check reports
   drift.
3. Redeploy and log in with the password.
4. Keep the pre-cutover `hans.json` backup until the SSO path is accepted.

## Routine drift check

```sh
HANS_SSO_TRUSTED_PROXY=172.31.0.3/32 \
  python3 deploy/hans/seed-hans-mcp.py --config "$CONFIG" --accounts "$ACCOUNTS" --check
```

## Troubleshooting

| Symptom | Cause / fix |
|---|---|
| deploy fails: `config has an 'sso' block but HANS_SSO_TRUSTED_PROXY is not set` | `.env` lost the value, or seed/remove the block. |
| deploy fails: `sso.trustedProxies does not match` | `HANS_BFF_IP` and `HANS_SSO_TRUSTED_PROXY` disagree. |
| deploy fails: `HANS_SSO_TRUSTED_PROXY is set but the BFF account store has no accounts.json` | The accounts volume is missing or empty; provision it before enabling SSO. |
| login 401 right after the cutover | BFF not restarted with `HANS_SSO_HEADER`, or `sso.autoCreateUsers` is not `true` and Hans has no user for the principal (`--accounts`). |
| one user sees no events | Their hub was not warmed, or the Hans user is missing; check the BFF log and `hans.json`. |
| password login still works although SSO is on | The `sso` block is missing or `allowBasicAuth` is true; rerun the seed. |
| document artifact update missing in the UI | The session owner was unknown to the BFF (dropped receipt, one warning); the artifact appears on the next transcript load. |
