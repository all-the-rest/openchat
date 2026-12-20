#!/usr/bin/env bash
#
# Install or remove the OpenChat site blocks in the host's Caddy container
# (issue #20). The container already terminates TLS for the host's other sites;
# this script never edits their blocks.
#
# The mechanism is additive and reversible:
#   1. stage the rendered fragment as `.openchat-stage/openchat.caddy`, beside a
#      copy of the host Caddyfile that carries `import openchat.caddy`
#   2. `caddy validate` that exact pair in the staging directory: imports
#      resolve relative to the importing file, so validation sees the same
#      names and bytes the live directory will have
#   3. only after a successful validate, move the fragment and then the
#      Caddyfile into place and reload. A broken fragment leaves both live files
#      byte-identical, so the next Caddy start (a reboot) still finds a valid
#      import.
#
# `--no-gate` installs the same fragment with the marked gate block removed
# (forward_auth plus the forged-header strips), for the rollback from header
# mode to the app's own login form. The artifact origin and every handler stay.
# With `--env-file` it refuses when that file still selects AUTH_MODE=header:
# removing the gate while the BFF trusts the identity header would let anyone
# forge it. Roll back the BFF to session mode first (docs/implementation/19-login.md).
#
# The first install keeps the original host Caddyfile as
# /etc/caddy/Caddyfile.openchat.bak and prints that path; later runs leave an
# existing backup alone. If `caddy reload` fails, the move is rolled back to
# exactly the files this run replaced (the import line and fragment as they
# were) and the previous pair is reloaded, so disk and running config agree.
# Only this script's two files are touched; the host's other blocks never are.
#
# Only the `caddy` container is touched; the script refuses when it is missing
# or stopped. It prints file names and reload results, never file contents.

set -euo pipefail

PROG=$(basename "$0")
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)
CONTAINER=caddy
FRAGMENT=""
ENV_FILE=""
REMOVE=0
NO_GATE=0
DRY_RUN=0
CADDYFILE=/etc/caddy/Caddyfile
TARGET=/etc/caddy/openchat.caddy
BACKUP=/etc/caddy/Caddyfile.openchat.bak
STAGE=/etc/caddy/.openchat-stage
IMPORT_LINE="import openchat.caddy"

usage() {
  cat <<'EOF'
Install or remove the OpenChat fragment in the host Caddy container.

Usage:
  caddy.sh --install --fragment FILE [options]
  caddy.sh --remove [options]

Options:
  --container NAME   Caddy container (default: caddy)
  --fragment FILE    rendered fragment to install (required for --install)
  --no-gate          install the fragment without its OpenChat gate
                     (forward_auth + identity strips), for a rollback to the
                     app's own login form; the artifact origin is untouched
  --env-file FILE    stack .env; with --no-gate it refuses while AUTH_MODE=header
  --remove           remove the import line and the fragment
  --dry-run          print the plan; change nothing
  --help

The fragment is staged and validated as /etc/caddy/openchat.caddy before either
live file moves. `import openchat.caddy` is added to the existing Caddyfile
once; the first install keeps Caddyfile.openchat.bak. Validate precedes reload,
and a failed reload restores the previous live pair. `--no-gate` needs a
fragment carrying the `# openchat-gate:begin/end` markers.
EOF
}

die() {
  printf '%s: %s\n' "$PROG" "$*" >&2
  exit 1
}

note() {
  printf '%s\n' "$*"
}

plan() {
  printf 'would: %s\n' "$*"
}

parse_args() {
  while [ "$#" -gt 0 ]; do
    case "$1" in
      --container) [ "$#" -ge 2 ] || die "$1 needs a value"; CONTAINER=$2; shift 2 ;;
      --fragment) [ "$#" -ge 2 ] || die "$1 needs a value"; FRAGMENT=$2; shift 2 ;;
      --env-file) [ "$#" -ge 2 ] || die "$1 needs a value"; ENV_FILE=$2; shift 2 ;;
      --no-gate) NO_GATE=1; shift ;;
      --install) REMOVE=0; shift ;;
      --remove) REMOVE=1; shift ;;
      --dry-run) DRY_RUN=1; shift ;;
      --help) usage; exit 0 ;;
      *) die "unknown argument: $1" ;;
    esac
  done
  if [ "$REMOVE" -eq 0 ]; then
    [ -n "$FRAGMENT" ] || die "--fragment is required for an install"
    [ -f "$FRAGMENT" ] || die "fragment not found: $FRAGMENT"
  fi
  if [ "$REMOVE" -eq 1 ] && [ "$NO_GATE" -eq 1 ]; then
    die "--no-gate is only meaningful with --install"
  fi
  if [ "$NO_GATE" -eq 1 ]; then
    grep -q '# openchat-gate:begin' "$FRAGMENT" &&
      grep -q '# openchat-gate:end' "$FRAGMENT" ||
      die "--no-gate needs a fragment with the openchat-gate markers: $FRAGMENT"
    if stack_runs_header; then
      die "--no-gate would remove the gate while $ENV_FILE selects AUTH_MODE=header; roll the BFF back to session mode and restart it first (docs/implementation/19-login.md)"
    fi
  fi
}

# Best effort: the env file is optional and the shared parser may not sit beside
# an installed copy. Unreadable input never blocks an explicit rollback.
stack_runs_header() {
  [ -n "$ENV_FILE" ] && [ -f "$ENV_FILE" ] && [ -f "$HERE/auth-mode.sh" ] || return 1
  . "$HERE/auth-mode.sh"
  [ "$(effective_auth_mode "$ENV_FILE")" = header ]
}

container_running() {
  command -v docker >/dev/null 2>&1 || return 1
  [ "$(docker inspect --format '{{.State.Running}}' "$CONTAINER" 2>/dev/null || true)" = "true" ]
}

install_fragment() {
  if [ "$DRY_RUN" -eq 1 ]; then
    plan "docker exec -i $CONTAINER sh -c 'rm -rf $STAGE && mkdir -p $STAGE && cat > $STAGE/openchat.caddy' < $FRAGMENT"
    if [ "$NO_GATE" -eq 1 ]; then
      plan "strip the openchat gate (forward_auth + identity strips) from the fragment"
    fi
    plan "docker exec $CONTAINER sh -c '<keep $BACKUP once, copy Caddyfile to $STAGE, add $IMPORT_LINE, caddy validate the staged pair>'"
    plan "docker exec $CONTAINER sh -c '<snapshot the live Caddyfile + fragment, move the staged pair in, caddy reload; on a failed reload restore the snapshot and reload it>'"
    return 0
  fi

  if [ "$NO_GATE" -eq 1 ]; then
    # Gate-only rollback: drop the marked gate block (forward_auth and the
    # identity strips) but keep both site blocks and every handler.
    sed '/# openchat-gate:begin/,/# openchat-gate:end/d' "$FRAGMENT" |
      docker exec -i "$CONTAINER" sh -c \
        "rm -rf $STAGE && mkdir -p $STAGE && cat > $STAGE/openchat.caddy"
  else
    docker exec -i "$CONTAINER" sh -c \
      "rm -rf $STAGE && mkdir -p $STAGE && cat > $STAGE/openchat.caddy" < "$FRAGMENT"
  fi

  # One shell, one staged pair. `import openchat.caddy` resolves beside the
  # staged Caddyfile, exactly as it will beside the live one. The previous live
  # files are snapshotted so a failed reload can be rolled back precisely.
  local script="
set -eu
cd /etc/caddy
stage=$STAGE
cleanup() { rm -rf \"\$stage\"; }
trap cleanup EXIT
if [ ! -f Caddyfile.openchat.bak ]; then
  cp Caddyfile Caddyfile.openchat.bak
  printf 'caddy: pre-install Caddyfile kept at /etc/caddy/Caddyfile.openchat.bak\n'
fi
cp Caddyfile \"\$stage/Caddyfile\"
grep -qxF '$IMPORT_LINE' \"\$stage/Caddyfile\" || printf '\n%s\n' '$IMPORT_LINE' >> \"\$stage/Caddyfile\"
caddy validate --config \"\$stage/Caddyfile\" --adapter caddyfile
cp Caddyfile \"\$stage/Caddyfile.prev\"
if [ -f openchat.caddy ]; then cp openchat.caddy \"\$stage/openchat.caddy.prev\"; fi
mv \"\$stage/openchat.caddy\" openchat.caddy
mv \"\$stage/Caddyfile\" Caddyfile
if ! caddy reload --config Caddyfile --adapter caddyfile; then
  mv \"\$stage/Caddyfile.prev\" Caddyfile
  if [ -f \"\$stage/openchat.caddy.prev\" ]; then
    mv \"\$stage/openchat.caddy.prev\" openchat.caddy
  else
    rm -f openchat.caddy
  fi
  caddy reload --config Caddyfile --adapter caddyfile \
    || printf 'caddy: rollback reload failed; the previous validated files are on disk\n' >&2
  printf 'caddy: reload failed; restored the previous Caddyfile and fragment\n' >&2
  exit 1
fi
"
  docker exec "$CONTAINER" sh -c "$script"
  note "caddy: imported $TARGET and reloaded"
}

remove_fragment() {
  if [ "$DRY_RUN" -eq 1 ]; then
    plan "docker exec $CONTAINER sh -c '<copy Caddyfile to $STAGE, drop $IMPORT_LINE, caddy validate>'"
    plan "docker exec $CONTAINER sh -c '<snapshot the live pair, move the Caddyfile in, rm $TARGET, caddy reload; on a failed reload restore the snapshot and reload it>'"
    return 0
  fi

  local script="
set -eu
cd /etc/caddy
stage=$STAGE
cleanup() { rm -rf \"\$stage\"; }
trap cleanup EXIT
mkdir -p \"\$stage\"
cp Caddyfile \"\$stage/Caddyfile.prev\"
if [ -f openchat.caddy ]; then cp openchat.caddy \"\$stage/openchat.caddy.prev\"; fi
grep -vxF '$IMPORT_LINE' Caddyfile > \"\$stage/Caddyfile\" || true
caddy validate --config \"\$stage/Caddyfile\" --adapter caddyfile
mv \"\$stage/Caddyfile\" Caddyfile
rm -f openchat.caddy
if ! caddy reload --config Caddyfile --adapter caddyfile; then
  mv \"\$stage/Caddyfile.prev\" Caddyfile
  if [ -f \"\$stage/openchat.caddy.prev\" ]; then mv \"\$stage/openchat.caddy.prev\" openchat.caddy; fi
  caddy reload --config Caddyfile --adapter caddyfile \
    || printf 'caddy: rollback reload failed; the previous validated files are on disk\n' >&2
  printf 'caddy: reload failed; restored the previous Caddyfile and fragment\n' >&2
  exit 1
fi
"
  docker exec "$CONTAINER" sh -c "$script"
  note "caddy: removed $TARGET and its import, reloaded"
}

main() {
  parse_args "$@"
  if [ "$DRY_RUN" -eq 0 ]; then
    container_running || die "container $CONTAINER is not running; the host Caddy must be up"
    docker exec "$CONTAINER" sh -c "test -f $CADDYFILE" \
      || die "$CONTAINER has no $CADDYFILE; refusing to guess another path"
  else
    note "would: check container $CONTAINER and $CADDYFILE"
  fi

  if [ "$REMOVE" -eq 1 ]; then
    remove_fragment
  else
    install_fragment
  fi
  if [ "$DRY_RUN" -eq 1 ]; then note "dry run: Caddy was not touched"; fi
}

main "$@"
