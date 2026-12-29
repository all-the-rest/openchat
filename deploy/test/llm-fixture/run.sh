#!/usr/bin/env bash
set -euo pipefail

# Exact unpublished source references, no released service dependency.
fixture_source=.llm-fixture-source
hans_source=.hans-fixture-source
test "$(git -C "$fixture_source" rev-parse HEAD)" = 7fd72dedf1d77dccf078c827e3dccdcb3fcf7417
test "$(git -C "$hans_source" rev-parse HEAD)" = 94172dc3348500edff5a8dd6ab3460d1824f7d98

# Go and Ubuntu digests independently observed in actual runner pulls;
# Node pin is the existing Rune BFF Dockerfile's own image.
builder=golang@sha256:ac09a5f469f307e5da71e766b0bd59c9c49ea460a528cc3e6686513d64a6f1fb
hans_runtime=ubuntu@sha256:541f4bc68ba6724c7bbf055e3f8e9fd1be134f690a5521a22e7904249ed82f09
node_runtime=node:24-bookworm-slim@sha256:dc26ae92c9fb15cf6b1d63e20f0944b2efe0f115b20e00be48fb23fceb061c54
docker pull "$builder"
docker tag "$builder" golang:1.25.5-alpine
docker pull "$hans_runtime"
docker pull "$node_runtime"
docker build --network=none --pull=false -t bff-model-fixture:local "$fixture_source"
fixture_id=$(docker image inspect --format '{{.Id}}' bff-model-fixture:local)
(cd "$hans_source" && cargo +1.100.1 build --locked)
hans="$PWD/$hans_source/target/debug/hans"
pnpm --filter @openchat/server run build:image
bff="$PWD/apps/server/dist/index.mjs"
test -x "$hans"
test -s "$bff"

net=openchat-llm-fixture-lan
runtime=$(mktemp -d)
cleanup() {
  local status=$?
  if (( status != 0 )); then
    for name in fixture-openai fixture-anthropic fixture-hans openchat-bff; do
      docker logs "$name" 2>/dev/null || true
    done
  fi
  docker rm -f fixture-openai fixture-anthropic fixture-hans openchat-bff >/dev/null 2>&1 || true
  docker network rm "$net" >/dev/null 2>&1 || true
  rm -rf "$runtime"
}
trap cleanup EXIT
common=(--pull=never --read-only --cap-drop=ALL --security-opt=no-new-privileges)
# All credentials below are deliberately synthetic, used only inside a
# throwaway, non-production network. No production config is read or mounted.
hash=$(docker run --rm --network none "${common[@]}" --user 65532:65532 \
  -v "$hans:/hans:ro" "$hans_runtime" /hans hash fixture-password | tail -1)
[[ "$hash" == scrypt\$* ]]
python3 - "$runtime/hans.json" "$hash" <<'PY'
import json, sys
config = {
    "secret": "0123456789abcdef0123456789abcdef",
    "host": "0.0.0.0", "port": 8787,
    "db": "/tmp/hans.db",
    "users": [{"username":"fixture-user","passwordHash":sys.argv[2],"role":"admin"}],
    "sandbox":{"runtime":"local","dataDir":"/tmp/sandboxes","allowNetwork":False},
    "providers": {
        "fixture-openai":{"type":"openai","baseUrl":"http://fixture-openai:8080/v1","apiKey":"fixture-only","model":"fixture","timeoutMs":5000},
        "fixture-anthropic":{"type":"anthropic","baseUrl":"http://fixture-anthropic:8080","apiKey":"fixture-only","model":"fixture","timeoutMs":5000},
    },
    "models":[{"id":"fixture-"+kind,"provider":"fixture-"+kind,"label":"Synthetic "+kind} for kind in ("openai","anthropic")],
    "agent":{"maxSteps":3},
    "update":{"enabled":False}
}
with open(sys.argv[1],"w",encoding="utf-8") as file:
    json.dump(config,file)
PY
chmod 644 "$runtime/hans.json"
docker network create --internal "$net"
test "$(docker network inspect --format '{{.Internal}}' "$net")" = true
for kind in openai anthropic; do
  docker run -d --name "fixture-$kind" --network "$net" "${common[@]}" \
    -v "$PWD/deploy/test/llm-fixture/$kind.json:/fixture/scenario.json:ro" "$fixture_id"
done
docker run -d --name fixture-hans --network "$net" "${common[@]}" \
  --user 65532:65532 --tmpfs /tmp:exec,mode=1777 -e HOME=/tmp -e HANS_CONFIG=/hans.json \
  -v "$hans:/hans:ro" -v "$runtime/hans.json:/hans.json:ro" "$hans_runtime" /hans serve

# Real Rune BFF bundle, not FakeBackend or a route mock. Single synthetic
# Basic account exercises only the model path, not multi-tenant SSO.
docker run -d --name openchat-bff --network "$net" "${common[@]}" \
  --user 1000:1000 --tmpfs /tmp:exec,mode=1777 -e HOME=/tmp -e NODE_ENV=test \
  -e HOST=0.0.0.0 -e PORT=8787 -e BACKEND_MODE=hans -e AUTH_MODE=basic \
  -e HANS_URL=http://fixture-hans:8787 -e HANS_USERNAME=fixture-user -e HANS_PASSWORD=fixture-password \
  -e OPENCHAT_USER=fixture-user -e OPENCHAT_PASSWORD=fixture-password \
  -e WORKSPACE_DIR=/tmp/workspace -e ACCOUNT_STORE_DIR=/tmp/accounts \
  -e ARTIFACTS_DIR=/tmp/artifacts -e MEMORY_DATA_DIR=/tmp/memory \
  -e FALLBACK_USAGE_DIR=/tmp/usage -e CHAT_CONTEXT_SOFT_CAP=0 \
  -v "$bff:/bff.mjs:ro" "$node_runtime" node /bff.mjs

docker run --rm --network "$net" "${common[@]}" \
  --user 1000:1000 --tmpfs /tmp:exec,mode=1777 \
  -v "$PWD/deploy/test/llm-fixture/acceptance.mjs:/acceptance.mjs:ro" \
  "$node_runtime" node /acceptance.mjs
