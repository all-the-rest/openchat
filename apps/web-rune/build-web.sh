#!/usr/bin/env bash
# Builds the Rune web bundle for apps/web-rune.
# Requires a Rune checkout at the pinned revision on RUNE_DIR.
set -euo pipefail
RUNE_DIR=${RUNE_DIR:?set RUNE_DIR to the Rune checkout}
cd -- "$(dirname -- "$0")"
"$RUNE_DIR/scripts/web-build.sh" openchat-rune "$@"
