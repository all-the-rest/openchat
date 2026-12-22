#!/usr/bin/env bash
#
# The local half of the upgrade/rollback sequence (docs/implementation/
# 28-operations.md, "Upgrade test"). Against a temporary stack, a fake docker
# and a fake curl, it exercises the real deploy/swap.sh: release A -> release B
# -> rollback to A, and a candidate whose version does not match
# --expect-version, which must leave `current` on the release that ran before.
#
# deploy.sh itself needs SSH, so its --dry-run output is the only part checked
# here; the live run is marked owner-run in the runbook.

set -euo pipefail
# shellcheck source=lib.sh
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

ok() { printf 'ok - %s\n' "$*"; }

DOCKER_LOG=""

build_swap_fixture() {
  local root=$1 bin
  bin="$root/bin"
  DOCKER_LOG="$root/docker.log"
  mkdir -p "$bin" "$root/stack/releases/a" "$root/stack/releases/b" "$root/stack/releases/c"
  printf 'BACKEND_MODE=live\nSESSION_SECRET=fixture\n' > "$root/stack/.env"
  chmod 600 "$root/stack/.env"
  for release in a b c; do
    printf 'services: {}\n' > "$root/stack/releases/$release/compose.yaml"
    printf '%s\n' "$release" > "$root/stack/releases/$release/tag"
  done
  # Every release reports its own version, like a real release does.
  printf '2.2.0\n' > "$root/stack/releases/a/version"
  printf '3.2.0\n' > "$root/stack/releases/b/version"
  printf '4.0.0\n' > "$root/stack/releases/c/version"
  : > "$DOCKER_LOG"
  stub_bin "$bin" docker '
printf "%s\n" "$*" >> "$DOCKER_LOG"
exit 0'
  stub_bin "$bin" curl '
out=""
url=""
while [ $# -gt 0 ]; do
  case "$1" in
    --output) out=$2; shift 2 ;;
    --write-out|--max-time) shift 2 ;;
    --silent|--show-error|--fail) shift ;;
    *) url=$1; shift ;;
  esac
done
case "$url" in
  */healthz)
    version=""
    if [ -n "${FAKE_STACK:-}" ] && [ -f "$FAKE_STACK/current/version" ]; then
      version=$(cat "$FAKE_STACK/current/version")
    fi
    if [ -n "$version" ]; then
      body="{\"ok\":true,\"mode\":\"live\",\"version\":\"$version\"}"
    else
      body=${FAKE_HEALTHZ:-"{\"ok\":true,\"mode\":\"live\",\"version\":\"2.2.0\"}"}
    fi ;;
  *) body=${FAKE_API_INFO:-"{\"reachable\":true}"} ;;
esac
[ -n "$out" ] && printf "%s" "$body" > "$out"
printf "%s" "${FAKE_CODE:-200}"'
}

swap_in() {
  local root=$1
  shift
  env PATH="$root/bin:$PATH" DOCKER_LOG="$DOCKER_LOG" FAKE_STACK="$root/stack" \
    FAKE_HEALTHZ="${FAKE_HEALTHZ:-}" \
    bash "$SWAP" --stack-dir "$root/stack" --release "$root/stack/$1" --timeout 5 "${@:2}"
}

test_upgrade_and_rollback() {
  local root; root=$(new_dir)
  build_swap_fixture "$root"

  run_capture swap_in "$root" releases/a
  [ "$RUN_STATUS" -eq 0 ] || fail "first swap exited $RUN_STATUS: $OUTPUT"
  assert_eq "$(readlink "$root/stack/current")" "releases/a" "current after A"
  assert_missing "$root/stack/previous"

  run_capture swap_in "$root" releases/b
  [ "$RUN_STATUS" -eq 0 ] || fail "upgrade to B exited $RUN_STATUS: $OUTPUT"
  assert_eq "$(readlink "$root/stack/current")" "releases/b" "current after B"
  assert_eq "$(readlink "$root/stack/previous")" "releases/a" "previous after B"

  run_capture swap_in "$root" releases/a
  [ "$RUN_STATUS" -eq 0 ] || fail "rollback to A exited $RUN_STATUS: $OUTPUT"
  assert_eq "$(readlink "$root/stack/current")" "releases/a" "current after rollback"
  assert_eq "$(readlink "$root/stack/previous")" "releases/b" "previous after rollback"
  ok "upgrade A -> B -> rollback to A moves current and previous as documented"
}

test_version_mismatch_rolls_back() {
  local root ups; root=$(new_dir)
  build_swap_fixture "$root"
  run_capture swap_in "$root" releases/a
  [ "$RUN_STATUS" -eq 0 ] || fail "first swap exited $RUN_STATUS: $OUTPUT"

  run_capture env PATH="$root/bin:$PATH" DOCKER_LOG="$DOCKER_LOG" FAKE_HEALTHZ="" \
    bash "$SWAP" --stack-dir "$root/stack" --release "$root/stack/releases/b" \
    --timeout 5 --expect-version 9.9.9
  [ "$RUN_STATUS" -eq 1 ] || fail "version mismatch exited $RUN_STATUS: $OUTPUT"
  assert_contains "$OUTPUT" "does not report version 9.9.9" "swap output"
  assert_eq "$(readlink "$root/stack/current")" "releases/a" "current after failed upgrade"
  ups=$(grep -c 'compose .* up -d --wait' "$DOCKER_LOG" || true)
  [ "${ups:-0}" -ge 2 ] || fail "expected a candidate start and a rollback start, saw $ups"
  ok "--expect-version refuses a skewed candidate and restores the previous release"
}

test_rollback_ignores_the_candidates_version() {
  local root; root=$(new_dir)
  build_swap_fixture "$root"
  run_capture swap_in "$root" releases/a
  [ "$RUN_STATUS" -eq 0 ] || fail "first swap exited $RUN_STATUS: $OUTPUT"

  # A reports 2.2.0 and B reports 3.2.0; the operator expects 9.9.9, so B
  # fails. The rollback must validate A on its own health, not against the
  # candidate's EXPECT_VERSION, and report the rollback as a success.
  run_capture swap_in "$root" releases/b --expect-version 9.9.9
  [ "$RUN_STATUS" -eq 1 ] || fail "version mismatch exited $RUN_STATUS: $OUTPUT"
  assert_eq "$(cat "$root/stack/releases/a/version")" "2.2.0" "previous version"
  assert_eq "$(cat "$root/stack/releases/b/version")" "3.2.0" "candidate version"
  assert_contains "$OUTPUT" "does not report version 9.9.9" "swap output"
  assert_contains "$OUTPUT" "rolled back to releases/a" "swap output"
  assert_not_contains "$OUTPUT" "rollback release does not validate either" "swap output"
  assert_eq "$(readlink "$root/stack/current")" "releases/a" "current after rollback"
  ok "a rollback validates the previous release's own version and reports success"
}

test_deploy_dry_run_names_the_upgrade() {
  local root; root=$(new_dir)
  build_swap_fixture "$root"
  run_capture env PATH="$root/bin:$PATH" bash "$DEPLOY" --dry-run \
    --tag 20261118T120000Z --expect-version 2.2.0
  [ "$RUN_STATUS" -eq 0 ] || fail "deploy --dry-run exited $RUN_STATUS: $OUTPUT"
  assert_contains "$OUTPUT" "would: ssh --" "deploy dry run"
  assert_contains "$OUTPUT" "would: 'rsync'" "deploy dry run"
  assert_contains "$OUTPUT" "'--expect-version' '2.2.0'" "deploy dry run"
  assert_contains "$OUTPUT" "'--entrypoint' 'hans' 'hans' 'sandbox' 'probe'" "deploy dry run proves Landlock before the swap"
  assert_contains "$OUTPUT" "dry run: nothing was synced, built, started, mounted or reloaded" "deploy dry run"
  ok "deploy.sh --dry-run plans the tag and version check without touching a host"
}

SSH_LOG=""

# A stack with one current release and stubbed ssh/rsync: every remote command
# is logged, and FAKE_FAIL_MATCH makes the ssh stub fail on a matching step.
build_deploy_fixture() {
  local root=$1 bin release
  bin="$root/bin"
  SSH_LOG="$root/ssh.log"
  release="$root/stack/releases/20261118T120000Z"
  mkdir -p "$bin" "$release"
  printf 'BACKEND_MODE=hans\nSESSION_SECRET=fixture\n' > "$root/stack/.env"
  chmod 600 "$root/stack/.env"
  printf 'services: {}\n' > "$release/compose.yaml"
  printf 'previous-tag\n' > "$release/tag"
  ln -sfn releases/20261118T120000Z "$root/stack/current"
  : > "$SSH_LOG"
  stub_bin "$bin" ssh '
printf "%s\n" "$*" >> "$SSH_LOG"
case "$*" in
  *"${FAKE_FAIL_MATCH:-__never__}"*) exit 1 ;;
esac
exit 0'
  stub_bin "$bin" rsync 'exit 0'
}

deploy_in() {
  local root=$1
  shift
  env PATH="$root/bin:$PATH" SSH_LOG="$SSH_LOG" FAKE_FAIL_MATCH="${FAKE_FAIL_MATCH:-}" \
    bash "$DEPLOY" --host root@example.test --stack-dir "$root/stack" --tag test-tag "$@"
}

test_failed_deploy_restarts_hans() {
  local root log; root=$(new_dir)
  build_deploy_fixture "$root"

  # Fail after Hans was stopped (the render step) and check that the EXIT trap
  # restarts the release that ran before, not the half-deployed candidate.
  FAKE_FAIL_MATCH='--no-interpolate'
  run_capture deploy_in "$root"
  FAKE_FAIL_MATCH=""
  [ "$RUN_STATUS" -eq 1 ] || fail "failed deploy exited $RUN_STATUS: $OUTPUT"
  assert_contains "$OUTPUT" "restarting the previous release" "deploy output"
  log=$(cat "$SSH_LOG")
  assert_contains "$log" "up -d --no-build" "ssh log"
  assert_contains "$log" "20261118T120000Z/compose.yaml" "ssh log"
  assert_contains "$log" "'hans'" "ssh log"

  : > "$SSH_LOG"
  run_capture deploy_in "$root"
  [ "$RUN_STATUS" -eq 0 ] || fail "successful deploy exited $RUN_STATUS: $OUTPUT"
  log=$(cat "$SSH_LOG")
  assert_contains "$log" "swap.sh" "ssh log"
  assert_not_contains "$log" "--no-build" "ssh log"
  assert_not_contains "$OUTPUT" "restarting the previous release" "deploy output"
  ok "a failure after the Hans stop restarts the previous release; a success clears the trap"
}

test_upgrade_and_rollback
test_version_mismatch_rolls_back
test_rollback_ignores_the_candidates_version
test_deploy_dry_run_names_the_upgrade
test_failed_deploy_restarts_hans
