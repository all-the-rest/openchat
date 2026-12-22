#!/usr/bin/env bash
#
# Deploy the Hans-backed OpenChat stack to the owner's VPS over SSH (#20/#66).
#
# The driver; only the helper scripts under deploy/remote/ and deploy/swap.sh
# run on the target, from the synced release source tree. One run: sync, install
# the boot unit and mount the size-capped ext4 images (2/4/1 GiB plus the Hans
# data disk), bootstrap .env once, build eight images, prove Landlock with
# `hans sandbox probe` in a throwaway candidate container (fail closed), verify
# the Hans MCP seed with Hans stopped for that short window, render the release
# from THREE compose files (`config --no-interpolate`, no secret in a file),
# validate and swap, and install the Caddy fragment. An EXIT trap restarts the
# previous Hans release if any step in the seed-to-swap window fails. In header
# mode the gate is installed BEFORE the swap (a header BFF must never run
# behind an ungated edge, and a Caddy failure
# aborts the deploy before the BFF changes); in session/basic mode the gate is
# removed after the swap. A failed deploy never takes the existing sites down.
#
# Hans replaces OpenCode on this path: COMPOSE_PROFILES=hans, the derived
# `openchat-hans` image is built over the pinned Hans release (HANS_IMAGE is
# only the base override). There is no --with-dind and no code. origin.
# Production access is owner-only: this driver is code, never run by an agent
# or CI.
#
# Every value in a remote command is validated and quoted (ssh-safe.sh). No
# secret is accepted as an argument or printed: secrets live only in the
# host-only .env, which compose reads through `--env-file`.

set -euo pipefail

PROG=$(basename "$0")
ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd -P)

HOST=root@reisinger.pictures
DOMAIN=reisinger.pictures
STACK_DIR=/opt/stacks/openchat
PREDECESSOR_ENV=/opt/stacks/dev-vm/.env
PROJECT=openchat
CADDY_CONTAINER=caddy
# Owner's stable gate identity; empty until the flag or environment supplies
# it. env-bootstrap refuses to write header mode without it.
ADMIN_EXTERNAL_ID=${OPENCHAT_ADMIN_EXTERNAL_ID:-}

TAG=""
ACTION=deploy
WITH_GUARDS=0
DRY_RUN=0
EXPECT_VERSION=""
# Set while Hans is stopped for the config seed; the EXIT trap runs it on any
# failure before the new release is running, then it is cleared.
HANS_RESTORE_CMD=""
ARTIFACTS_SIZE=2G
WORKSPACE_SIZE=4G
MEMORY_SIZE=1G
HANS_DATA_SIZE=2G
RESERVE=10G

REQUIRED_FILES=(
  compose.dev.yaml compose.hans.yaml deploy/swap.sh
  deploy/Dockerfile.documents deploy/Dockerfile.artifact-tool
  deploy/Dockerfile.memory-tool deploy/Dockerfile.documents-tool
  deploy/Dockerfile.stt
  deploy/hans/Dockerfile deploy/hans/constraints.txt deploy/hans/requirements.lock
  deploy/remote/compose.yaml deploy/remote/Caddyfile.openchat
  deploy/remote/mount-disks.sh deploy/remote/env-bootstrap.sh
  deploy/remote/env-value.sh deploy/remote/caddy.sh deploy/remote/render-caddy.sh
  deploy/remote/auth-mode.sh
  deploy/remote/backup.sh deploy/remote/status.sh
  deploy/hans/seed-hans-mcp.py
  deploy/remote/openchat-disks.service deploy/remote/openchat-guard.sh
  deploy/remote/openchat-guard.service deploy/remote/prune-releases.sh
  deploy/remote/ssh-safe.sh
  deploy/host/install.sh deploy/host/artifact-usage.sh
)

usage() {
  cat <<'EOF'
Deploy the Hans-backed OpenChat to the owner's VPS over SSH.

Usage:
  deploy/remote/deploy.sh [options]
  deploy/remote/deploy.sh --dry-run | --unmount | --uninstall

Options:
  --host USER@HOST        SSH target (default: root@reisinger.pictures)
  --domain DOMAIN         base domain; origins become chat. and artifacts.
  --admin-external-id ID  owner's X-Authentik-Uid (default: $OPENCHAT_ADMIN_EXTERNAL_ID);
                          required once the stack runs AUTH_MODE=header
  --stack-dir DIR         stack root on the host (default: /opt/stacks/openchat)
  --predecessor-env FILE  where AUTH_USER and AUTH_HASH live
  --tag TAG               image tag (default: short commit sha)
  --with-guards           install and enable the host guard timer (legacy)
  --expect-version V      fail the swap unless /healthz reports V
  --artifacts-size SIZE   artifacts image (default: 2G)
  --workspace-size SIZE   workspace image (default: 4G)
  --memory-size SIZE      memory image (default: 1G)
  --hans-data-size SIZE   Hans config/DB/sandbox disk image (default: 2G)
  --reserve SIZE          free space that must remain (default: 10G)
  --dry-run               print every step ('would: …'), change nothing
  --unmount               unmount the disk images; refuses while the stack runs
  --uninstall             remove the Caddy fragment and stop the stack
  --help
EOF
}

die() {
  printf '%s: %s\n' "$PROG" "$*" >&2
  exit 1
}

usage_error() {
  printf '%s: %s\n' "$PROG" "$*" >&2
  printf 'Try %s --help\n' "$PROG" >&2
  exit 2
}

note() { printf '%s\n' "$*"; }

plan() { printf 'would: %s\n' "$*"; }

. "$ROOT/deploy/remote/ssh-safe.sh"

run() {
  if [ "$DRY_RUN" -eq 1 ]; then
    plan "$(quote_cmd "$@")"
    return 0
  fi
  "$@"
}

# `ssh` joins its argv with spaces and the remote shell parses the result, so a
# command is always built as one quoted string. `--` keeps a hostile --host
# value from being read as an option such as -oProxyCommand.
remote() {
  if [ "$DRY_RUN" -eq 1 ]; then
    plan "ssh -- $(shquote "$HOST") $1"
    return 0
  fi
  ssh -- "$HOST" "$1"
}

require_value() {
  [ "$#" -ge 2 ] || usage_error "$1 needs a value"
}

parse_args() {
  while [ "$#" -gt 0 ]; do
    case "$1" in
      --host) require_value "$@"; HOST=$2; shift 2 ;;
      --domain) require_value "$@"; DOMAIN=$2; shift 2 ;;
      --admin-external-id) require_value "$@"; ADMIN_EXTERNAL_ID=$2; shift 2 ;;
      --stack-dir) require_value "$@"; STACK_DIR=$2; shift 2 ;;
      --predecessor-env) require_value "$@"; PREDECESSOR_ENV=$2; shift 2 ;;
      --tag) require_value "$@"; TAG=$2; shift 2 ;;
      --expect-version) require_value "$@"; EXPECT_VERSION=$2; shift 2 ;;
      --artifacts-size) require_value "$@"; ARTIFACTS_SIZE=$2; shift 2 ;;
      --workspace-size) require_value "$@"; WORKSPACE_SIZE=$2; shift 2 ;;
      --memory-size) require_value "$@"; MEMORY_SIZE=$2; shift 2 ;;
      --hans-data-size) require_value "$@"; HANS_DATA_SIZE=$2; shift 2 ;;
      --reserve) require_value "$@"; RESERVE=$2; shift 2 ;;
      --with-guards) WITH_GUARDS=1; shift ;;
      --dry-run) DRY_RUN=1; shift ;;
      --unmount) ACTION=unmount; shift ;;
      --uninstall) ACTION=uninstall; shift ;;
      --help) usage; exit 0 ;;
      --with-dind) usage_error "--with-dind is not part of the Hans deploy" ;;
      *)
        case "$1" in
          *=*) usage_error "KEY=VALUE arguments are refused; secrets live in the host .env" ;;
        esac
        usage_error "unknown argument: $1"
        ;;
    esac
  done

  case "$DOMAIN" in
    ""|*[!a-z0-9.-]*) usage_error "--domain must be a bare DNS name (lowercase letters, digits, dots, dashes)" ;;
    -*|*.|*..*|*.-*) usage_error "--domain must be a bare DNS name: $DOMAIN" ;;
  esac
  if [ "$WITH_GUARDS" -eq 1 ] && [ "$ACTION" != "deploy" ]; then
    usage_error "--with-guards only applies to a deploy"
  fi
  validate_inputs
}

# NOTE: `validate_inputs` comes from ssh-safe.sh (sourced above). It validates
# the host, both paths, the version, all five size flags and the tag before any
# ssh/rsync runs — do not shadow it here.

preflight_local() {
  local missing=0 file
  for file in "${REQUIRED_FILES[@]}"; do
    if [ ! -f "$ROOT/$file" ]; then
      printf '%s: missing %s\n' "$PROG" "$file" >&2
      missing=1
    fi
  done
  [ "$missing" -eq 0 ] || die "the deploy layer is incomplete; fix the files above first"

  if [ "$DRY_RUN" -eq 0 ]; then
    local tool
    for tool in ssh rsync; do
      command -v "$tool" >/dev/null 2>&1 || die "$tool is required on this machine"
    done
  fi
}

resolve_tag() {
  if [ -z "$TAG" ]; then
    command -v git >/dev/null 2>&1 || die "git is required to resolve the image tag (or pass --tag)"
    TAG=$(git -C "$ROOT" rev-parse --short HEAD 2>/dev/null) || die "not a git checkout; pass --tag"
  fi
  case "$TAG" in
    ""|*[!A-Za-z0-9._-]*) die "invalid image tag: $TAG" ;;
  esac
}

profiles() {
  printf 'hans'
}

# The one compose invocation shape every step uses. `config --no-interpolate`
# keeps `${…}` references instead of baking .env values into a release file.
# Three files: committed base, Hans overlay, remote production overlay.
compose_remote() {
  local sub=$1
  shift
  quote_cmd env "OPENCHAT_TAG=$TAG" "COMPOSE_PROFILES=$(profiles)" docker compose \
    --project-name "$PROJECT" --env-file "$STACK_DIR/.env" \
    --file "$SRC/compose.dev.yaml" --file "$SRC/compose.hans.yaml" \
    --file "$SRC/deploy/remote/compose.yaml" "$sub" "$@"
}

remote_compose() {
  local command
  command=$(compose_remote "$@")
  remote "cd $(shquote "$SRC") && $command"
}

remote_script() {
  local path=$1
  shift
  local command
  command=$(quote_cmd bash "$path" "$@")
  remote "$command"
}

step() {
  printf '\n== %s\n' "$*"
}

sync_source() {
  step "source -> $SRC"
  remote "$(quote_cmd mkdir -p \
    "$STACK_DIR/src" "$STACK_DIR/releases" "$STACK_DIR/bin" \
    "$STACK_DIR/disks")"
  run rsync -az --delete \
    --exclude .git \
    --exclude node_modules \
    --exclude '*/node_modules' \
    --exclude '*/dist' \
    --exclude references \
    --exclude 'apps/web/ui-review' \
    --exclude test-results \
    --exclude playwright-report \
    --exclude coverage \
    --exclude .env \
    --exclude '.env.*' \
    --exclude google-refresh-token.json \
    --exclude 'client_secret_*.json' \
    "$ROOT/" "$HOST:$SRC/"
}

install_boot_unit() {
  step "boot unit and disk layout"
  remote "$(quote_cmd install -m 755 "$SRC/deploy/remote/mount-disks.sh" "$STACK_DIR/bin/mount-disks.sh")"
  remote "$(quote_cmd install -m 755 "$SRC/deploy/remote/caddy.sh" "$STACK_DIR/bin/caddy.sh")"
  remote "$(quote_cmd install -m 644 "$SRC/deploy/remote/auth-mode.sh" "$STACK_DIR/bin/auth-mode.sh")"
  remote "$(quote_cmd install -m 755 "$SRC/deploy/remote/openchat-guard.sh" "$STACK_DIR/bin/openchat-guard.sh")"
  remote "$(quote_cmd install -m 755 "$SRC/deploy/remote/backup.sh" "$STACK_DIR/bin/backup.sh")"
  remote "$(quote_cmd install -m 755 "$SRC/deploy/remote/status.sh" "$STACK_DIR/bin/status.sh")"
  remote "$(quote_cmd install -m 644 "$SRC/deploy/remote/openchat-disks.service" /etc/systemd/system/openchat-disks.service)"
  remote "$(quote_cmd install -m 644 "$SRC/deploy/remote/openchat-guard.service" /etc/systemd/system/openchat-guard.service)"
  remote "systemctl daemon-reload && systemctl enable openchat-disks.service openchat-guard.service"
  remote "printf 'artifacts=%s\nworkspace=%s\nmemory=%s\nhans-data=%s\nreserve=%s\n' $(shquote "$ARTIFACTS_SIZE") $(shquote "$WORKSPACE_SIZE") $(shquote "$MEMORY_SIZE") $(shquote "$HANS_DATA_SIZE") $(shquote "$RESERVE") > $(shquote "$STACK_DIR/disks/layout")"
}

mount_disks() {
  step "size-capped disks"
  remote_script "$SRC/deploy/remote/mount-disks.sh" \
    --stack-dir "$STACK_DIR" \
    --artifacts-size "$ARTIFACTS_SIZE" \
    --workspace-size "$WORKSPACE_SIZE" \
    --memory-size "$MEMORY_SIZE" \
    --hans-data-size "$HANS_DATA_SIZE" \
    --reserve "$RESERVE"
}

bootstrap_env() {
  step "host-only .env (create once, never overwrite)"
  # The flag must be explicit: the remote shell does not inherit local env.
  if [ -n "$ADMIN_EXTERNAL_ID" ]; then
    remote_script "$SRC/deploy/remote/env-bootstrap.sh" \
      --stack-dir "$STACK_DIR" \
      --predecessor-env "$PREDECESSOR_ENV" \
      --domain "$DOMAIN" \
      --admin-external-id "$ADMIN_EXTERNAL_ID"
  else
    remote_script "$SRC/deploy/remote/env-bootstrap.sh" \
      --stack-dir "$STACK_DIR" \
      --predecessor-env "$PREDECESSOR_ENV" \
      --domain "$DOMAIN"
  fi
}

# Arms the EXIT trap with a restart of the release that ran before Hans was
# stopped. The command pins that release's own tag and compose file (not
# `current`, which a swap may move), so a failure in the seed, render, Caddy or
# swap window never leaves Hans down. The trap is cleared after a successful
# swap, when the new release is already running.
arm_hans_restore() {
  local running
  # A dry run changes nothing, and its stack directory is the remote path:
  # there is nothing to restore and no local `current` to read.
  [ "$DRY_RUN" -eq 0 ] || return 0
  running=$(readlink "$STACK_DIR/current" 2>/dev/null || true)
  if [ -z "$running" ]; then
    note "warning: no current release; Hans cannot be restarted automatically"
    return 0
  fi
  case "$running" in
    /*) ;;
    *) running="$STACK_DIR/$running" ;;
  esac
  HANS_RESTORE_CMD="OPENCHAT_TAG=\$(cat $(shquote "$running/tag")) COMPOSE_PROFILES=hans docker compose \
    --project-name $(shquote "$PROJECT") --env-file $(shquote "$STACK_DIR/.env") \
    --file $(shquote "$running/compose.yaml") up -d --no-build --wait --wait-timeout 120 hans"
}

restore_hans_on_exit() {
  local status=$? command
  command=${HANS_RESTORE_CMD:-}
  if [ -n "$command" ]; then
    HANS_RESTORE_CMD=""
    printf '%s: deploy failed after stopping Hans; restarting the previous release\n' "$PROG" >&2
    if ! remote "$command"; then
      printf 'WARNING: Hans could not be restarted; manual recovery required\n' >&2
    fi
  fi
  exit "$status"
}

# The python seeder is the only config path on Hans (no opencode.json). It must
# see the finished hans.json. Stop Hans first (the config is edited with Hans
# stopped), check the current config, and only on drift run the idempotent seed
# migration followed by `--check` again: an invalid value (a wildcard or foreign
# trusted proxy) is refused before anything is written. The MCP token and
# principal-secret lines are read out of .env - never the whole file. Drain the seeder's exit
# code so a drifted config fails the deploy loudly and prints no token.
# The BFF account store is passed too when its volume exists: enabling the
# header trust without a Hans user per account would lock users out, so a
# missing accounts.json with HANS_SSO_TRUSTED_PROXY set is a hard error.
# Hans is started again by the swap on success, or by the EXIT trap on failure.
seed_hans_config() {
  step "Hans MCP config migration and verification (hans stopped)"
  local envfile="$STACK_DIR/.env" config="$STACK_DIR/disks/hans-data/hans.json"
  local stop_command seed_command seed_script
  stop_command=$(compose_remote stop hans)
  seed_script=$(shquote "$SRC/deploy/hans/seed-hans-mcp.py")
  seed_command="export ARTIFACT_MCP_TOKEN=\$(sed -n 's/^ARTIFACT_MCP_TOKEN=//p' $(shquote "$envfile")) \
MEMORY_MCP_TOKEN=\$(sed -n 's/^MEMORY_MCP_TOKEN=//p' $(shquote "$envfile")) \
DOCUMENTS_MCP_TOKEN=\$(sed -n 's/^DOCUMENTS_MCP_TOKEN=//p' $(shquote "$envfile")) \
GMAIL_MCP_TOKEN=\$(sed -n 's/^GMAIL_MCP_TOKEN=//p' $(shquote "$envfile")) \
CALENDAR_MCP_TOKEN=\$(sed -n 's/^CALENDAR_MCP_TOKEN=//p' $(shquote "$envfile")) \
EMAIL_MCP_TOKEN=\$(sed -n 's/^EMAIL_MCP_TOKEN=//p' $(shquote "$envfile")) \
GOOGLE_MCP_PORT=\$(sed -n 's/^GOOGLE_MCP_PORT=//p' $(shquote "$envfile")) \
EMAIL_MCP_PORT=\$(sed -n 's/^EMAIL_MCP_PORT=//p' $(shquote "$envfile")) \
HANS_SSO_TRUSTED_PROXY=\$(sed -n 's/^HANS_SSO_TRUSTED_PROXY=//p' $(shquote "$envfile")) \
HANS_BFF_IP=\$(sed -n 's/^HANS_BFF_IP=//p' $(shquote "$envfile")) \
HANS_ALLOW_NETWORK=\$(sed -n 's/^HANS_ALLOW_NETWORK=//p' $(shquote "$envfile")) \
HANS_SYNC_USER=\$(sed -n 's/^HANS_SYNC_USER=//p' $(shquote "$envfile")) \
HANS_MCP_PRINCIPAL_SECRET=\$(sed -n 's/^HANS_MCP_PRINCIPAL_SECRET=//p' $(shquote "$envfile")) \
accounts=\$(docker volume inspect $(shquote "${PROJECT}_accounts") --format '{{.Mountpoint}}' 2>/dev/null || true); \
if [ -n \"\$accounts\" ] && [ -f \"\$accounts/accounts.json\" ]; then set -- --accounts \"\$accounts/accounts.json\"; \
elif [ -n \"\$HANS_SSO_TRUSTED_PROXY\" ]; then echo 'HANS_SSO_TRUSTED_PROXY is set but the BFF account store has no accounts.json to verify the Hans users against' >&2; exit 1; \
else set --; fi; \
  python3 $seed_script --config $(shquote "$config") --check \"\$@\" || \
  { python3 $seed_script --config $(shquote "$config") \"\$@\" && \
    python3 $seed_script --config $(shquote "$config") --check \"\$@\"; }"
  # No `HANS_ADMIN_PASSWORD` prefix: the compose interpolation is optional
  # (`:-`, #222) and the Hans entrypoint only needs the value on first boot,
  # when no /data/hans.json exists yet.
  arm_hans_restore
  remote "set -eu; cd $(shquote "$SRC"); $stop_command; \
    if ! { $seed_command; }; then \
      echo 'Hans config verification failed' >&2; \
      exit 1; \
    fi"
}

build_images() {
  step "build images on the host"
  # Hans is the derived deployment image (issue #97): built here from
  # deploy/hans/Dockerfile over the pinned base, like every openchat-* image.
  local services="bff artifact-host documents artifact-tool memory-tool documents-tool stt hans"
  remote_compose build $services
}

# Landlock is the only sandbox runtime production accepts, and whether the VPS
# kernel really grants it is a host property no compose file can prove. Probe
# in a throwaway container of the freshly built candidate image BEFORE the
# swap: `hans sandbox probe` exits non-zero unless it actually ran a command
# through the Landlock/seccomp helper ("ok": true). A failed probe aborts with
# the running release untouched - never fall back to `auto`/`local`, which is a
# filesystem-only development mode with no kernel boundary.
# --no-deps: start nothing of the running stack; --entrypoint hans: skip the
# first-boot bootstrap, the probe must not create or edit hans.json.
hans_sandbox_probe() {
  step "Hans sandbox probe (Landlock, fail closed)"
  if ! remote_compose run --rm --no-deps -T --entrypoint hans hans sandbox probe; then
    die "hans sandbox probe failed or could not run: fix Landlock/Docker on this host or do not deploy; never set HANS_SANDBOX_RUNTIME=local/auto (docs/implementation/38-hans-deployment.md)"
  fi
}

# The gate follows the stack's AUTH_MODE: header keeps it, anything else
# (session/basic, the BFF default) renders it out so the app's own password
# form is not hidden behind the gate. install_caddy then installs that file
# as-is - never `--no-gate` on top, the markers are already gone.
render_release() {
  step "render $RELEASE"
  local compose_file="$RELEASE/compose.yaml"
  local render
  render="set -eu; mkdir -p $(shquote "$RELEASE"); \
cd $(shquote "$SRC"); \
$(quote_cmd env "OPENCHAT_TAG=$TAG" COMPOSE_PROFILES=hans docker compose \
  --project-name "$PROJECT" --env-file "$STACK_DIR/.env" \
  --file "$SRC/compose.dev.yaml" --file "$SRC/compose.hans.yaml" \
  --file "$SRC/deploy/remote/compose.yaml" \
  config --no-interpolate) > $(shquote "$compose_file"); \
chmod 600 $(shquote "$compose_file"); \
$(quote_cmd bash "$SRC/deploy/remote/render-caddy.sh" --fragment "$SRC/deploy/remote/Caddyfile.openchat" --domain "$DOMAIN" --env-file "$STACK_DIR/.env") > $(shquote "$RELEASE/caddy.openchat"); \
chmod 644 $(shquote "$RELEASE/caddy.openchat"); \
printf '%s\n' $(shquote "$TAG") > $(shquote "$RELEASE/tag"); chmod 644 $(shquote "$RELEASE/tag")"
  remote "$render"
}

swap_release() {
  step "validate and swap"
  local args
  args=$(quote_cmd bash "$SRC/deploy/swap.sh" --stack-dir "$STACK_DIR" --release "$RELEASE")
  if [ -n "$EXPECT_VERSION" ]; then
    args="$args $(quote_cmd --expect-version "$EXPECT_VERSION")"
  fi
  remote "cd $(shquote "$STACK_DIR") && env $(shquote "OPENCHAT_TAG=$TAG") $(shquote "COMPOSE_PROFILES=$(profiles)") $args"
}

install_caddy() { # before-swap | after-swap
  local fragment="$RELEASE/caddy.openchat"
  local install
  install=$(quote_cmd bash "$SRC/deploy/remote/caddy.sh" \
    --container "$CADDY_CONTAINER" \
    --fragment "$fragment" \
    --env-file "$STACK_DIR/.env")
  case "$1" in
    before-swap)
      step "Caddy gate before the swap (header mode only)"
      # A header-mode BFF trusts the identity header, so it must never answer
      # behind an ungated edge (anyone could forge it) - and a Caddy failure
      # must abort before the release swap. The rendered fragment decides:
      # only header mode (or an unknown value) keeps the gate.
      remote "if grep -q '# openchat-gate:begin' $(shquote "$fragment"); then $install; fi"
      ;;
    after-swap)
      step "Caddy fragment"
      # Session/basic: the renderer already removed the gate; drop the old one
      # only once the BFF that no longer needs it is running.
      remote "if ! grep -q '# openchat-gate:begin' $(shquote "$fragment"); then $install; fi"
      ;;
  esac
}

# Host guards (issue #36) are opt-in and legacy on this path: they prune the
# artifact store on its timer, and a failure is a warning because the swap and
# the Caddy fragment already happened.
install_guards() {
  [ "$WITH_GUARDS" -eq 1 ] || return 0
  step "host guard timer"
  if [ "$DRY_RUN" -eq 1 ]; then
    remote "sh $(shquote "$SRC/deploy/host/install.sh") --stack-dir $(shquote "$STACK_DIR")"
    return 0
  fi
  if remote "sh $(shquote "$SRC/deploy/host/install.sh") --stack-dir $(shquote "$STACK_DIR")"; then
    note "host guards installed and their timers enabled"
  else
    note "warning: host guard install failed; the deploy is unaffected"
  fi
}

# Bounded retention: keep current and previous; non-fatal, the swap already succeeded.
prune_releases() {
  step "bounded release retention"
  remote_script "$SRC/deploy/remote/prune-releases.sh" --stack-dir "$STACK_DIR" || note "warning: release prune failed; the deploy is unaffected"
}

# BuildKit grew ~5.4 GiB per deploy on this host (#44) and the builder is shared
# with the other stacks, so keep a 4 GiB working set instead of wiping it.
prune_build_cache() {
  step "trim the shared build cache"
  if ! remote "docker builder prune -f --keep-storage 4GB"; then
    note "warning: build cache prune failed; the deploy is unaffected"
  fi
}

summarize() {
  note ""
  note "deployed: tag $TAG, release ${RELEASE#"$STACK_DIR"/}, profile $(profiles)"
  note "origins:  https://chat.$DOMAIN  https://artifacts.$DOMAIN"
  note "rollback: rerun swap.sh with the release named by readlink $STACK_DIR/previous"
  note "logs:     ssh $HOST 'docker compose -p $PROJECT logs --tail 100'"
}

do_deploy() {
  preflight_local
  resolve_tag
  SRC=$STACK_DIR/src/$TAG
  RELEASE=$STACK_DIR/releases/$(date -u +%Y%m%dT%H%M%SZ)

  note "host:     $HOST"
  note "source:   $SRC"
  note "release:  ${RELEASE#"$STACK_DIR"/}"
  note "tag:      $TAG"
  note "profiles: $(profiles)"

  sync_source
  install_boot_unit
  mount_disks
  bootstrap_env
  build_images
  hans_sandbox_probe
  # From here Hans is stopped only for the seed and stays down until the swap;
  # the EXIT trap restarts the previous release if any later step fails.
  trap restore_hans_on_exit EXIT
  seed_hans_config
  render_release
  install_caddy before-swap
  swap_release
  trap - EXIT
  install_caddy after-swap
  install_guards
  prune_releases
  prune_build_cache
  summarize

  [ "$DRY_RUN" -eq 1 ] && note "dry run: nothing was synced, built, started, mounted or reloaded"
  return 0
}

do_unmount() {
  preflight_local
  step "unmount disks"
  remote_script "$STACK_DIR/bin/mount-disks.sh" --stack-dir "$STACK_DIR" --umount
  [ "$DRY_RUN" -eq 1 ] && note "dry run: nothing was unmounted"
  return 0
}

do_uninstall() {
  preflight_local
  step "remove the Caddy fragment"
  remote_script "$STACK_DIR/bin/caddy.sh" --container "$CADDY_CONTAINER" --remove
  step "stop the stack"
  remote "if [ -f $(shquote "$STACK_DIR/current/compose.yaml") ]; then cd $(shquote "$STACK_DIR") && env COMPOSE_PROFILES=$(profiles) docker compose --project-name $(shquote "$PROJECT") --env-file $(shquote "$STACK_DIR/.env") --file current/compose.yaml down; fi"
  step "remove the boot unit, the guard timer and installed helpers"
  remote "systemctl disable --now openchat-disks.service openchat-guard.service openchat-artifact-usage.timer 2>/dev/null || true; rm -f /etc/systemd/system/openchat-disks.service /etc/systemd/system/openchat-guard.service /etc/systemd/system/openchat-artifact-usage.service /etc/systemd/system/openchat-artifact-usage.timer; systemctl daemon-reload; rm -rf $(shquote "$STACK_DIR/bin")"
  note ""
  note "removed: the Caddy fragment and its import, the containers, openchat-disks.service, openchat-guard.service, the guard timer and $STACK_DIR/bin."
  note "kept on purpose: $STACK_DIR/.env, $STACK_DIR/disks/*.img and the Caddy backup - they hold data."
  note "a deploy reinstalls the unit and bin; unmount a kept image with the repo's mount-disks.sh --umount."
  [ "$DRY_RUN" -eq 1 ] && note "dry run: nothing was removed or stopped"
  return 0
}

main() {
  parse_args "$@"
  case "$ACTION" in
    deploy) do_deploy ;;
    unmount) do_unmount ;;
    uninstall) do_uninstall ;;
  esac
}

main "$@"
