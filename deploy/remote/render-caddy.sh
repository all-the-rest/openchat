#!/usr/bin/env bash
#
# Render deploy/remote/Caddyfile.openchat for one host (#112).
#
# Header mode keeps the Authentik gate. Every other auth mode - including an
# absent AUTH_MODE, which the BFF reads as session - drops the marked gate
# block (forward_auth and the forged-header strips): the app's own login form
# must not hide behind the gate. Both site blocks and every handler stay; the
# artifact origin was never gated.
#
# Usage: render-caddy.sh --fragment FILE --domain DOMAIN [--env-file FILE]

set -euo pipefail

PROG=$(basename "$0")
FRAGMENT=""
DOMAIN=""
ENV_FILE=""
AUTH_MODE=session

die() {
  printf '%s: %s\n' "$PROG" "$*" >&2
  exit 1
}

while [ "$#" -gt 0 ]; do
  case "$1" in
    --fragment) [ "$#" -ge 2 ] || die "$1 needs a value"; FRAGMENT=$2; shift 2 ;;
    --domain) [ "$#" -ge 2 ] || die "$1 needs a value"; DOMAIN=$2; shift 2 ;;
    --env-file) [ "$#" -ge 2 ] || die "$1 needs a value"; ENV_FILE=$2; shift 2 ;;
    --help) sed -n '2,12p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) die "unknown argument: $1" ;;
  esac
done

[ -n "$FRAGMENT" ] || die "--fragment is required"
[ -f "$FRAGMENT" ] || die "fragment not found: $FRAGMENT"
[ -n "$DOMAIN" ] || die "--domain is required"

if [ -n "$ENV_FILE" ]; then
  [ -f "$ENV_FILE" ] || die "env file not found: $ENV_FILE"
  # Last assignment wins, like the BFF's dotenv read; a hand-quoted value is
  # accepted too.
  value=$(sed -n 's/^AUTH_MODE=//p' "$ENV_FILE" | tail -n 1)
  value=${value%\"}
  value=${value#\"}
  value=${value%\'}
  value=${value#\'}
  [ -z "$value" ] || AUTH_MODE=$value
fi

if [ "$AUTH_MODE" = "header" ]; then
  sed "s/__OPENCHAT_DOMAIN__/$DOMAIN/g" "$FRAGMENT"
else
  grep -q '# openchat-gate:begin' "$FRAGMENT" &&
    grep -q '# openchat-gate:end' "$FRAGMENT" ||
    die "fragment has no openchat-gate markers; refusing to guess: $FRAGMENT"
  sed "s/__OPENCHAT_DOMAIN__/$DOMAIN/g" "$FRAGMENT" |
    sed '/# openchat-gate:begin/,/# openchat-gate:end/d'
fi
