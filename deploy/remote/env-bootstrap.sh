#!/usr/bin/env bash
#
# One-time bootstrap of the host-only stack environment (#20/#66).
#
# Runs on the VPS through `ssh … bash -s` from deploy/remote/deploy.sh and
# writes `/opt/stacks/openchat/.env` **only when it does not exist**. An
# existing file is never read into an argument, rewritten or replaced: rotation
# is an owner action (see docs/implementation/20-remote-deploy.md).
#
# What comes from where (all values generated on the host, none committed):
#   new -> OPENCHAT_PASSWORD          `openssl rand -base64 24` (owner reads it
#                                      from the 0600 file on the host)
#   new -> SESSION_SECRET, CODE_TICKET_SECRET, ARTIFACT_SIGNING_KEY,
#           HANS_PASSWORD             `openssl rand -base64 32|24`
#   new -> HANS_ADMIN_PASSWORD        `openssl rand -hex 16` (first boot only;
#                                      clear from .env afterwards per runbook)
#   new -> ARTIFACT_INTERNAL_TOKEN, MEMORY_INTERNAL_TOKEN, DOCUMENTS_TOKEN,
#           DOCUMENTS_INTERNAL_TOKEN, ARTIFACT_MCP_TOKEN, MEMORY_MCP_TOKEN,
#           DOCUMENTS_MCP_TOKEN, GMAIL_MCP_TOKEN, CALENDAR_MCP_TOKEN,
#           EMAIL_MCP_TOKEN, HANS_MCP_PRINCIPAL_SECRET
#                                      `openssl rand -hex 32`
#   new -> EMAIL_SECRET_KEY           `openssl rand -base64 32` (BFF-only
#                                      mailbox-store key; the sidecar never
#                                      receives it)
#   fixed -> origins, HANS_USERNAME, STT_THREADS/STT_CPUS
#   input -> OPENCHAT_ADMIN_EXTERNAL_ID   --admin-external-id (owner's uid)
#   input -> AUTH_HEADER_TRUSTED_PROXY    Caddy's webnet IP, resolved on the host
#
# There is deliberately NO predecessor bcrypt digest and no OpenCode carry-over
# on this path: the predecessor is the rollback stack, not a source of secrets.
# Compose interpolates `$` in env-file values, so a HAND-WRITTEN password or
# digest containing `$` must double it (`env-value.sh` does this, idempotently);
# the generated values below are base64/hex and contain no `$`.
#
# No value is printed by this script: it names the file, the mode and the keys,
# never a secret. `set -x` is deliberately absent and must stay absent.

set -euo pipefail

PROG=$(basename "$0")
# The deploy script runs this file from the synced source tree, so the sibling
# filter is reachable. If it were piped over stdin, BASH_SOURCE would be empty.
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)
. "$HERE/auth-mode.sh"
STACK_DIR=/opt/stacks/openchat
# Accepted for compatibility with the rollback driver; deliberately not read.
PREDECESSOR_ENV=/opt/stacks/dev-vm/.env
DOMAIN=""
DRY_RUN=0
# The owner's stable gate identity (X-Authentik-Uid). Required in header mode:
# flag first, environment as the default (deploy.sh threads the flag).
ADMIN_EXTERNAL_ID=${OPENCHAT_ADMIN_EXTERNAL_ID:-}
# Edge container whose webnet address the BFF must trust. Overridable for tests.
CADDY_CONTAINER=${OPENCHAT_CADDY_CONTAINER:-caddy}

usage() {
  cat <<'EOF'
Bootstrap /opt/stacks/openchat/.env once.

Usage:
  env-bootstrap.sh --domain example.com [options]

Options:
  --stack-dir DIR          stack root (default: /opt/stacks/openchat)
  --predecessor-env FILE   deprecated; accepted, never read on the Hans path
  --domain DOMAIN          base domain; origins become chat./artifacts.
  --admin-external-id ID   owner's X-Authentik-Uid; required in header mode
                           (default: $OPENCHAT_ADMIN_EXTERNAL_ID)
  --dry-run                print what would be written, write nothing
  --help

Refuses to overwrite an existing .env. Prints no value, only key names.
In header mode it also refuses to create one without the admin identity and a
resolvable Caddy webnet address, and it verifies both on an existing .env.
EOF
}

die() {
  printf '%s: %s\n' "$PROG" "$*" >&2
  exit 1
}

note() {
  printf '%s\n' "$*"
}

parse_args() {
  while [ "$#" -gt 0 ]; do
    case "$1" in
      --stack-dir) [ "$#" -ge 2 ] || die "$1 needs a value"; STACK_DIR=$2; shift 2 ;;
      --predecessor-env) [ "$#" -ge 2 ] || die "$1 needs a value"; PREDECESSOR_ENV=$2; shift 2 ;;
      --admin-external-id) [ "$#" -ge 2 ] || die "$1 needs a value"; ADMIN_EXTERNAL_ID=$2; shift 2 ;;
      --domain) [ "$#" -ge 2 ] || die "$1 needs a value"; DOMAIN=$2; shift 2 ;;
      --dry-run) DRY_RUN=1; shift ;;
      --help) usage; exit 0 ;;
      *) die "unknown argument: $1" ;;
    esac
  done
  [ -n "$DOMAIN" ] || die "--domain is required"
  case "$DOMAIN" in
    *[!a-z0-9.-]*) die "--domain must be a bare DNS name (lowercase letters, digits, dots, dashes)" ;;
  esac
}

# Escape filter for HAND-WRITTEN values containing `$` (idempotent). Kept for
# the owner who sets a password by hand; generated values below need no escape.
escape_env_value() {
  bash "$HERE/env-value.sh"
}

# Caddy's DIRECT address on `webnet`, resolved from the host daemon. The BFF
# trusts the identity header only from this peer, so a guessed or stale CIDR
# either locks everyone out or trusts the wrong container.
caddy_webnet_ip() {
  command -v docker >/dev/null 2>&1 || return 0
  docker inspect "$CADDY_CONTAINER" \
    --format '{{(index .NetworkSettings.Networks "webnet").IPAddress}}' 2>/dev/null || true
}

env_value() { # key file
  sed -n "s/^$1=//p" "$2" | tail -n 1
}

# Header mode without these two values cannot authenticate anyone.
require_header_values() { # caddy_ip
  local caddy_ip=$1
  [ -n "$caddy_ip" ] || die "AUTH_MODE=header: cannot resolve $CADDY_CONTAINER's webnet IP (docker inspect); refusing to guess AUTH_HEADER_TRUSTED_PROXY"
  [ -n "$ADMIN_EXTERNAL_ID" ] || die "AUTH_MODE=header needs OPENCHAT_ADMIN_EXTERNAL_ID (--admin-external-id or the env var): the owner's X-Authentik-Uid, else nobody can sign in"
}

# An existing .env is never rewritten; in header mode it must still be usable.
verify_existing_env() { # file caddy_ip
  local file=$1 caddy_ip=$2 mode id proxy
  # Same normalization as the Caddy renderer: `header `, `header # x`, a quoted
  # value or CRLF are still header mode and must not skip verification.
  mode=$(effective_auth_mode "$file")
  [ "$mode" = header ] || return 0 # session/basic rollback stays usable as-is
  [ -n "$caddy_ip" ] || die "AUTH_MODE=header: cannot resolve $CADDY_CONTAINER's webnet IP (docker inspect); refusing to guess AUTH_HEADER_TRUSTED_PROXY"
  id=$(env_value OPENCHAT_ADMIN_EXTERNAL_ID "$file")
  [ -n "$id" ] || die "$file: AUTH_MODE=header but OPENCHAT_ADMIN_EXTERNAL_ID is empty; set it to the owner's X-Authentik-Uid (or set AUTH_MODE=session)"
  proxy=$(env_value AUTH_HEADER_TRUSTED_PROXY "$file")
  [ "$proxy" = "$caddy_ip/32" ] || die "$file: AUTH_HEADER_TRUSTED_PROXY='$proxy' does not match $CADDY_CONTAINER's webnet IP; set AUTH_HEADER_TRUSTED_PROXY=$caddy_ip/32 (or set AUTH_MODE=session)"
}

main() {
  parse_args "$@"
  local env_file="$STACK_DIR/.env" caddy_ip
  caddy_ip=$(caddy_webnet_ip)

  if [ -e "$env_file" ]; then
    verify_existing_env "$env_file" "$caddy_ip"
    note "env: kept $env_file (it exists; a deploy never overwrites it)"
    note "env: rotate by editing the file in place and recreating the stack; keys:"
    note "env:   SESSION_SECRET, CODE_TICKET_SECRET, ARTIFACT_SIGNING_KEY,"
    note "env:   OPENCHAT_PASSWORD, HANS_ADMIN_PASSWORD, HANS_PASSWORD,"
    note "env:   ARTIFACT_INTERNAL_TOKEN, MEMORY_INTERNAL_TOKEN, DOCUMENTS_TOKEN,"
    note "env:   DOCUMENTS_INTERNAL_TOKEN, ARTIFACT_MCP_TOKEN, MEMORY_MCP_TOKEN,"
    note "env:   DOCUMENTS_MCP_TOKEN, GMAIL_MCP_TOKEN, CALENDAR_MCP_TOKEN,"
    note "env:   EMAIL_MCP_TOKEN, EMAIL_SECRET_KEY, HANS_MCP_PRINCIPAL_SECRET"
    note "env: an older file may lack GMAIL_MCP_TOKEN/CALENDAR_MCP_TOKEN/EMAIL_MCP_TOKEN/EMAIL_SECRET_KEY/HANS_MCP_PRINCIPAL_SECRET: add them"
    note "env: by hand, then re-seed hans.json once (docs/implementation/38-hans-deployment.md)"
    note "env: an older file also lacks the AUTH_IDENTITY_HEADER /"
    note "env: AUTH_HEADER_TRUSTED_PROXY / AUTHENTIK_END_SESSION_URL /"
    note "env: OPENCHAT_ADMIN_EXTERNAL_ID keys; add them before switching to header mode"
    return 0
  fi

  # This script writes header mode: both values are mandatory before anything
  # is created, including in a dry run. Failing here writes nothing.
  require_header_values "$caddy_ip"

  if [ "$DRY_RUN" -eq 1 ]; then
    note "would: write $env_file (0600) with APP_ORIGIN=https://chat.$DOMAIN and generated secrets"
    note "would: generate Hans service/admin passwords, five MCP bearer tokens,"
    note "would: generate the four BFF internal/service tokens and STT knobs"
    note "would: NOT read $PREDECESSOR_ENV (deprecated on the Hans path)"
    return 0
  fi

  command -v openssl >/dev/null 2>&1 || die "openssl is required to generate the secrets"

  mkdir -p "$STACK_DIR"
  umask 077
  local tmp="$env_file.tmp"
  {
    printf '# Generated by deploy/remote/deploy.sh on %s. Mode 0600; never commit.\n' "$(date -u +%FT%TZ)"
    printf '# Hans backend. No predecessor bcrypt digest and no OpenCode secrets.\n'
    printf '# Hand-written values containing $ must double it (deploy/remote/env-value.sh).\n'
    printf 'APP_ORIGIN=https://chat.%s\n' "$DOMAIN"
    printf 'ARTIFACT_HOST_URL=https://artifacts.%s\n' "$DOMAIN"
    printf 'BFF_PORT=8787\n'
    printf 'ARTIFACT_PORT=4100\n'
    # Browser login is the Authentik gate on the chat origin (#112). The BFF
    # accepts the stable hashed uid only from Caddy's direct address on webnet.
    # Session-mode values below are kept so rollback is a one-line env flip.
    printf '# Browser login: Authentik gate. OPENCHAT_ADMIN_EXTERNAL_ID is the\n'
    printf '# owner'\''s X-Authentik-Uid; the trusted proxy is Caddy'\''s measured\n'
    printf '# webnet address. Rollback: AUTH_MODE=session (keep the values below).\n'
    printf 'AUTH_MODE=header\n'
    printf 'AUTH_IDENTITY_HEADER=x-authentik-uid\n'
    printf 'AUTH_HEADER_TRUSTED_PROXY=%s/32\n' "$caddy_ip"
    # The Authentik proxy provider has no OIDC end-session endpoint; this URL
    # is the invalidation flow that clears the Authentik session (measured on
    # the VPS: /application/o/logout/ is not a logout endpoint).
    printf 'AUTHENTIK_END_SESSION_URL=https://auth.all-the.rest/flows/-/default/invalidation/\n'
    printf 'OPENCHAT_ADMIN_EXTERNAL_ID=%s\n' "$ADMIN_EXTERNAL_ID"
    printf 'OPENCHAT_USER=owner\n'
    # Optional: the boot derives <OPENCHAT_USER>@localhost when it stays empty.
    printf 'OPENCHAT_ADMIN_EMAIL=\n'
    # A fresh plaintext credential: the digest path is gone. The owner reads
    # the generated value from this 0600 file on the host (never from output).
    printf 'OPENCHAT_PASSWORD=%s\n' "$(openssl rand -base64 24)"
    printf 'OPENCHAT_PASSWORD_HASH=\n'
    printf 'SESSION_SECRET=%s\n' "$(openssl rand -base64 32)"
    printf 'SESSION_TTL_SECONDS=604800\n'
    printf 'COOKIE_SECURE=1\n'
    printf 'ALLOW_INSECURE_COOKIE=0\n'
    # Caddy overwrites X-Forwarded-For with the client address it observed.
    printf 'TRUST_PROXY=1\n'
    printf 'CODE_TICKET_SECRET=%s\n' "$(openssl rand -base64 32)"
    printf 'CODE_TICKET_TTL_SECONDS=60\n'
    printf 'CODE_SESSION_TTL_SECONDS=43200\n'
    printf 'ARTIFACT_SIGNING_KEY=%s\n' "$(openssl rand -base64 32)"
    printf 'ARTIFACT_INTERNAL_TOKEN=%s\n' "$(openssl rand -hex 32)"
    printf 'MEMORY_INTERNAL_TOKEN=%s\n' "$(openssl rand -hex 32)"
    printf 'DOCUMENTS_TOKEN=%s\n' "$(openssl rand -hex 32)"
    printf 'DOCUMENTS_INTERNAL_TOKEN=%s\n' "$(openssl rand -hex 32)"
    printf 'HANS_ADMIN_PASSWORD=%s\n' "$(openssl rand -hex 16)"
    printf 'HANS_USERNAME=hans\n'
    printf 'HANS_PASSWORD=%s\n' "$(openssl rand -base64 24)"
    printf 'HANS_MODEL=\n'
    printf 'HANS_IMAGE=\n'
    printf 'ARTIFACT_MCP_TOKEN=%s\n' "$(openssl rand -hex 32)"
    printf 'MEMORY_MCP_TOKEN=%s\n' "$(openssl rand -hex 32)"
    printf 'DOCUMENTS_MCP_TOKEN=%s\n' "$(openssl rand -hex 32)"
    printf 'GMAIL_MCP_TOKEN=%s\n' "$(openssl rand -hex 32)"
    printf 'CALENDAR_MCP_TOKEN=%s\n' "$(openssl rand -hex 32)"
    printf 'EMAIL_MCP_TOKEN=%s\n' "$(openssl rand -hex 32)"
    # BFF-only AES key for the mailbox store; never given to the sidecar.
    printf 'EMAIL_SECRET_KEY=%s\n' "$(openssl rand -base64 32)"
    # Hans signs each MCP tools/call with this (#97); the three sidecars verify
    # it and forward the user principal to the BFF. Never the same as a token.
    printf 'HANS_MCP_PRINCIPAL_SECRET=%s\n' "$(openssl rand -hex 32)"
    printf 'STT_URL=\n'
    printf 'STT_API_KEY=\n'
    # Owner re-measures nproc/MemAvailable before first up (runbook step 0);
    # these are the 4-core defaults, not a host-specific measurement.
    printf 'STT_THREADS=3\n'
    printf 'STT_CPUS=3.0\n'
  } > "$tmp"
  chmod 600 "$tmp"
  mv "$tmp" "$env_file"

  note "env: wrote $env_file (0600); values were not printed"
  note "env: read OPENCHAT_PASSWORD from the 0600 file on the host for the first login"
  note "env: clear HANS_ADMIN_PASSWORD from .env after the first boot proves the sandbox"
  note "env: keys: APP_ORIGIN ARTIFACT_HOST_URL BFF_PORT ARTIFACT_PORT AUTH_MODE"
  note "env:       AUTH_IDENTITY_HEADER AUTH_HEADER_TRUSTED_PROXY AUTHENTIK_END_SESSION_URL"
  note "env:       OPENCHAT_ADMIN_EXTERNAL_ID (set to the owner's uid before first boot)"
  note "env:       OPENCHAT_USER OPENCHAT_ADMIN_EMAIL OPENCHAT_PASSWORD OPENCHAT_PASSWORD_HASH SESSION_SECRET"
  note "env:       SESSION_TTL_SECONDS COOKIE_SECURE ALLOW_INSECURE_COOKIE TRUST_PROXY"
  note "env:       CODE_TICKET_SECRET CODE_TICKET_TTL_SECONDS CODE_SESSION_TTL_SECONDS"
  note "env:       ARTIFACT_SIGNING_KEY ARTIFACT_INTERNAL_TOKEN MEMORY_INTERNAL_TOKEN"
  note "env:       DOCUMENTS_TOKEN DOCUMENTS_INTERNAL_TOKEN HANS_ADMIN_PASSWORD"
  note "env:       HANS_USERNAME HANS_PASSWORD HANS_MODEL HANS_IMAGE"
  note "env:       ARTIFACT_MCP_TOKEN MEMORY_MCP_TOKEN DOCUMENTS_MCP_TOKEN"
  note "env:       GMAIL_MCP_TOKEN CALENDAR_MCP_TOKEN EMAIL_MCP_TOKEN EMAIL_SECRET_KEY HANS_MCP_PRINCIPAL_SECRET"
  note "env:       STT_URL STT_API_KEY STT_THREADS STT_CPUS"
}

main "$@"
