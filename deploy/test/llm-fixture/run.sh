#!/usr/bin/env bash
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
root=$(cd "$here/../../.." && pwd)
kind=${1:?openai or anthropic}
case "$kind" in openai|anthropic) ;; *) exit 2;; esac
fixture=ghcr.io/all-the-rest/llm-fixture:v0.1.0@sha256:a5314b970658b90c84c477268ed421920ac2a8ca8ef56c9149a2e5458a3b4b69
hans=ghcr.io/all-the-rest/hans:0.21.0-backend@sha256:097ba6b22451e4c65ca85c465ea501be5fb70fdfabc13763fbd4c3938ee6232b
node_image=node:24-bookworm-slim@sha256:dc26ae92c9fb15cf6b1d63e20f0944b2efe0f115b20e00be48fb23fceb061c54
work=$(mktemp -d)
export DOCKER_CONFIG="$work/docker"
mkdir -p "$DOCKER_CONFIG"
net="openchat-llm-fixture-$$-$RANDOM"
fixture_name="$net-fixture"
hans_name="$net-hans"
bff_name="$net-bff"
cleanup() {
  local status=$?
  if (( status != 0 )); then
    docker logs "$fixture_name" 2>/dev/null || true
    docker logs "$hans_name" 2>/dev/null || true
    docker logs "$bff_name" 2>/dev/null || true
  fi
  docker rm -f -v "$bff_name" "$hans_name" "$fixture_name" >/dev/null 2>&1 || true
  docker network rm "$net" >/dev/null 2>&1 || true
  rm -rf "$work"
}
trap cleanup EXIT
for image in "$fixture" "$hans" "$node_image"; do docker pull "$image"; done
common=(--pull=never --read-only --cap-drop=ALL --security-opt=no-new-privileges)
# Synthetic fixture password only; no runner credentials or host state.
hash=$(docker run --rm --network=none "${common[@]}" --entrypoint hans "$hans" hash fixture-password | tail -1)
test -n "$hash"
python3 - "$work" "$hash" "$kind" <<'PY'
import json,sys
from pathlib import Path
work,hashed,kind=sys.argv[1:]
text='OpenChat cross-process fixture request'
match={'/stream':True}
match['/messages/1/content' if kind=='openai' else '/messages/0/content/0/text']=text
scenario={'version':1,'model':'fixture','instance':kind,'steps':[{'api':'chat' if kind=='openai' else 'anthropic','name':'openchat-turn','match':match,'reply':{'text':['OpenChat fixture ','answer'],'usage':{'prompt':4,'completion':3}}}]}
config={'secret':'0123456789abcdef0123456789abcdef','host':'0.0.0.0','port':8787,'db':'/data/hans.db','users':[{'username':'fixture-user','passwordHash':hashed,'role':'admin'}], 'sandbox':{'runtime':'local','dataDir':'/data/sandbox'},'providers':{'fixture':{'type':kind,'baseUrl':'http://fixture:8080'+('/v1' if kind=='openai' else ''),'apiKey':'fixture-only','model':'fixture','timeoutMs':5000}},'models':[{'id':'fixture-model','provider':'fixture','label':'Synthetic only'}],'limits':{'loginPerMinute':80},'agent':{'maxSteps':3,'promptProfile':{'base':{'mode':'replace','text':'You are FixtureChat.'}}}}
for name,body in [('scenario.json',scenario),('hans.json',config)]:
 p=Path(work)/name; p.write_text(json.dumps(body));p.chmod(0o644)
PY
(cd "$root" && pnpm --filter @openchat/server run build:image)
test -f "$root/apps/server/dist/index.mjs"
docker network create --internal "$net"
test "$(docker network inspect --format '{{.Internal}}' "$net")" = true
docker run -d --name "$fixture_name" --network "$net" --network-alias fixture "${common[@]}" --user 65532:65532 -v "$work/scenario.json:/fixture/scenario.json:ro" "$fixture"
docker run -d --name "$hans_name" --network "$net" --network-alias hans "${common[@]}" --user 1000:1000 --tmpfs /data:uid=1000,gid=1000,mode=0700 --tmpfs /tmp:uid=1000,gid=1000,mode=0700 -e HANS_CONFIG=/data/hans.json -e HANS_DB=/data/hans.db -e HANS_SANDBOX_RUNTIME=local -v "$work/hans.json:/fixture/hans.json:ro" --entrypoint /bin/sh "$hans" -c 'umask 077; cp /fixture/hans.json /data/hans.json; chmod 600 /data/hans.json; exec /usr/local/bin/hans-entrypoint hans serve'
docker run -d --name "$bff_name" --network "$net" --network-alias bff "${common[@]}" --user 1000:1000 --tmpfs /workspace:uid=1000,gid=1000,mode=0700 --tmpfs /tmp:uid=1000,gid=1000,mode=0700 -e HOME=/tmp -e NODE_ENV=production -e HOST=0.0.0.0 -e PORT=8787 -e BACKEND_MODE=hans -e HANS_URL=http://hans:8787 -e HANS_USERNAME=fixture-user -e HANS_PASSWORD=fixture-password -e HANS_MODEL=fixture-model -e AUTH_MODE=basic -e OPENCHAT_USER=fixture -e OPENCHAT_PASSWORD=fixture-bff-password -e SESSION_SECRET=fixture-only-0123456789abcdef0123456789abcdef -e MEMORY_INTERNAL_TOKEN=fixture-memory-0123456789abcdef0123456789abcdef -e WORKSPACE_DIR=/workspace -v "$root/apps/server/dist/index.mjs:/app/index.mjs:ro" "$node_image" node /app/index.mjs
docker run --rm --network "$net" "${common[@]}" --user 1000:1000 -v "$here/acceptance.mjs:/acceptance.mjs:ro" "$node_image" node /acceptance.mjs
