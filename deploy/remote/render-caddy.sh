#!/usr/bin/env bash
#
# Render deploy/remote/Caddyfile.openchat for one host (#112).
#
# Header mode keeps the Authentik gate. An unambiguous session/basic mode -
# including an absent or empty AUTH_MODE, which the BFF reads as session -
# drops the marked gate block (forward_auth and the forged-header strips): the
# app's own login form must not hide behind the gate. Any other value keeps
# the gate (fail closed: a gated login form is recoverable, an ungated header
# deployment lets anyone forge the identity header). Both site blocks and
# every handler stay; the artifact origin was never gated.
#
# Usage: render-caddy.sh --fragment FILE --domain DOMAIN [--env-file FILE]

set -euo pipefail

HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)
. "$HERE/auth-mode.sh"

PROG=$(basename "$0")
FRAGMENT=""
DOMAIN=""
ENV_FILE=""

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
fi

# Same parser as env-bootstrap.sh, matching the BFF/Compose read. Only an
# unambiguous session/basic drops the gate; header, unknown values and an
# unreadable file keep it.
case "$(effective_auth_mode "${ENV_FILE:-/dev/null}")" in
  session|basic)
    grep -q '# openchat-gate:begin' "$FRAGMENT" &&
      grep -q '# openchat-gate:end' "$FRAGMENT" ||
      die "fragment has no openchat-gate markers; refusing to guess: $FRAGMENT"
    sed "s/__OPENCHAT_DOMAIN__/$DOMAIN/g" "$FRAGMENT" |
      sed '/# openchat-gate:begin/,/# openchat-gate:end/d'
    ;;
  *)
    sed "s/__OPENCHAT_DOMAIN__/$DOMAIN/g" "$FRAGMENT"
    ;;
esac
