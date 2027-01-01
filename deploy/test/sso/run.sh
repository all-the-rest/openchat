#!/usr/bin/env bash
# Two-user SSO acceptance (issue #94): brings up a real Authentik and a real
# Hans, seeds both, starts the real BFF and runs acceptance.mjs against it.
#
#   bash deploy/test/sso/run.sh            # full run, tears everything down
#   KEEP=1 bash deploy/test/sso/run.sh     # keep the stack for debugging
#
# It is the same path locally and in CI: only Docker and a pnpm checkout are
# needed. Nothing is written outside deploy/test/sso/runtime and the Docker
# volumes the compose file names.
set -euo pipefail

HERE=$(cd "$(dirname "$0")" && pwd)
ROOT=$(cd "$HERE/../../.." && pwd)
RUNTIME="$HERE/runtime"
COMPOSE=(docker compose -f "$HERE/compose.yml")
BFF_PID=""

say() { printf '\n== %s\n' "$*" >&2; }
random() { openssl rand -hex 20; }
wait_for() { # url, seconds
  local url=$1 limit=$2 started=$SECONDS
  until curl -fsS -o /dev/null "$url" 2>/dev/null; do
    if (( SECONDS - started > limit )); then
      echo "timed out waiting for $url" >&2
      return 1
    fi
    sleep 2
  done
}

cleanup() {
  local status=$?
  if [ -n "$BFF_PID" ]; then kill "$BFF_PID" 2>/dev/null || true; wait "$BFF_PID" 2>/dev/null || true; fi
  if [ "${KEEP:-0}" = "1" ]; then
    echo "kept: ${COMPOSE[*]} (runtime in $RUNTIME, BFF log $RUNTIME/bff.log)" >&2
  else
    "${COMPOSE[@]}" down -v --remove-orphans >/dev/null 2>&1 || true
    rm -rf "$RUNTIME"
  fi
  exit "$status"
}
trap cleanup EXIT

AUTHENTIK_SECRET_KEY=$(random)
AUTHENTIK_PG_PASS=$(random)
AUTHENTIK_BOOTSTRAP_TOKEN=$(random)
AUTHENTIK_BOOTSTRAP_PASSWORD=$(random)
HANS_ADMIN_PASSWORD=$(random)
export AUTHENTIK_SECRET_KEY AUTHENTIK_PG_PASS AUTHENTIK_BOOTSTRAP_TOKEN
export AUTHENTIK_BOOTSTRAP_PASSWORD HANS_ADMIN_PASSWORD
export AUTHENTIK_BOOTSTRAP_EMAIL=admin@example.invalid
export HANS_SANDBOX_RUNTIME=${HANS_SANDBOX_RUNTIME:-local}
export HANS_IMAGE=${HANS_IMAGE:-ghcr.io/all-the-rest/hans:0.20.3-backend@sha256:9bdd8d63356382ebfcccd68d7f8f9bfb542e40477b77c4071a68103865333b6e}
export AUTHENTIK_TAG=${AUTHENTIK_TAG:-2026.11.1}
# Hans runs as the caller so the 0600 config it writes stays editable here.
HANS_UID=$(id -u)
HANS_GID=$(id -g)
export HANS_UID HANS_GID
DOCS_ORIGIN=https://127.0.0.1:19000

rm -rf "$RUNTIME"
mkdir -p "$RUNTIME/hans" "$RUNTIME/bff/workspace"

say "start Authentik"
"${COMPOSE[@]}" up -d postgresql redis authentik-server authentik-worker
# A fresh database runs every Authentik migration before it answers; on an
# emulated or loaded machine that is minutes, not seconds.
wait_for http://127.0.0.1:19000/-/health/ready/ 900

AUTHENTIK=http://127.0.0.1:19000
auth=(-H "Authorization: Bearer $AUTHENTIK_BOOTSTRAP_TOKEN" -H "content-type: application/json")
# The readiness endpoint answers before the API accepts the bootstrap token
# (the token is loaded with the server's migrations), so a first POST can
# still be refused with 403. Wait until an authenticated read succeeds.
say "wait for the Authentik API to accept the bootstrap token"
started=$SECONDS
until curl -fsS --connect-timeout 5 --max-time 20 "${auth[@]}" -o /dev/null \
  "$AUTHENTIK/api/v3/core/users/?page_size=1" 2>/dev/null; do
  if (( SECONDS - started > 300 )); then
    echo "Authentik never accepted the bootstrap token" >&2
    exit 1
  fi
  sleep 2
done

say "create two users, one group and one outsider in Authentik"
group=$(curl -fsS "${auth[@]}" -X POST "$AUTHENTIK/api/v3/core/groups/" \
  -d '{"name":"e2e-users"}' | python3 -c 'import json,sys; print(json.load(sys.stdin)["pk"])')
user() { # username, in group (yes/no) -> prints "username uid"
  local created pk uid
  created=$(curl -fsS "${auth[@]}" -X POST "$AUTHENTIK/api/v3/core/users/" \
    -d "{\"username\":\"$1\",\"name\":\"E2E $1\",\"email\":\"$1@example.invalid\",\"is_active\":true}")
  pk=$(echo "$created" | python3 -c 'import json,sys; print(json.load(sys.stdin)["pk"])')
  uid=$(echo "$created" | python3 -c 'import json,sys; print(json.load(sys.stdin)["uid"])')
  if [ "$2" = "yes" ]; then
    curl -fsS "${auth[@]}" -X POST "$AUTHENTIK/api/v3/core/groups/$group/add_user/" -d "{\"pk\":$pk}" >/dev/null
  fi
  printf '%s %s\n' "$1" "$uid"
}
{
  user e2e-alpha yes
  user e2e-beta yes
  user e2e-outsider no
  user e2e-admin no
} >"$RUNTIME/identities.txt"
# The BFF refuses to boot in header mode without a gate identity bound to the
# admin account. Caddy hashes the uid before forwarding it, so the external id
# is sha256(uid) - same formula here, from the real Authentik uid.
ADMIN_UID=$(awk '$1 == "e2e-admin" { print $2 }' "$RUNTIME/identities.txt")
OPENCHAT_ADMIN_EXTERNAL_ID=$(printf %s "$ADMIN_UID" | openssl dgst -sha256 -hex | awk '{ print $NF }')
export OPENCHAT_ADMIN_EXTERNAL_ID

say "boot Hans once so it writes its config"
"${COMPOSE[@]}" up -d hans
wait_for http://127.0.0.1:18787/api/health 300

say "seed the header-SSO block (the proxy is the host's docker gateway)"
GATEWAY=$(docker network inspect openchat-sso-test_default \
  -f '{{(index .IPAM.Config 0).Gateway}}')
"${COMPOSE[@]}" stop hans >/dev/null
# The BFF reconciles the account store into Hans as HANS_SYNC_USER (default
# openchat-sync): a dedicated admin with a discarded password, never a
# super-admin. The production seeder creates it; this seeds the same shape.
# Hans only accepts its own scrypt hash (`hans hash`), so the CLI makes it.
SYNC_HASH=$(docker run --rm --entrypoint hans "$HANS_IMAGE" \
  hash discarded-sync-password 2>/dev/null | tail -1)
python3 - "$RUNTIME/hans/hans.json" "$GATEWAY" "$SYNC_HASH" <<'PY'
import json, sys
path, gateway, sync_hash = sys.argv[1], sys.argv[2], sys.argv[3]
with open(path) as handle:
    config = json.load(handle)
config["sso"] = {
    "mode": "header",
    "headers": ["X-OpenChat-User"],
    "trustedProxies": [f"{gateway}/32"],
    "allowBasicAuth": False,
    "autoCreateUsers": True,
}
users = config.setdefault("users", [])
if not any(user["username"] == "openchat-sync" for user in users):
    users.append({"username": "openchat-sync", "passwordHash": sync_hash, "role": "admin"})
with open(path, "w") as handle:
    json.dump(config, handle, indent=2)
print(f"hans sso trusted proxy: {gateway}")
PY
"${COMPOSE[@]}" start hans >/dev/null
wait_for http://127.0.0.1:18787/api/health 300

say "start the BFF in header mode"
(
  cd "$ROOT"
  PORT=8787 \
  AUTH_MODE=header \
  AUTH_HEADER_TRUSTED_PROXY=127.0.0.1/32 \
  AUTHENTIK_END_SESSION_URL="$DOCS_ORIGIN/" \
  AUTH_SIGNUP_GROUP=e2e-users \
  BACKEND_MODE=hans \
  HANS_URL=http://127.0.0.1:18787 \
  HANS_SSO_HEADER=X-OpenChat-User \
  SESSION_SECRET=$(random) \
  OPENCHAT_PASSWORD=test-password \
  WORKSPACE_DIR="$RUNTIME/bff/workspace" \
  exec pnpm --filter @openchat/server start
) >"$RUNTIME/bff.log" 2>&1 &
BFF_PID=$!
wait_for http://127.0.0.1:8787/healthz 120 || { tail -40 "$RUNTIME/bff.log" >&2; exit 1; }

say "run the acceptance"
IDENTITIES="$RUNTIME/identities.txt" node "$HERE/acceptance.mjs"
