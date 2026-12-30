#!/usr/bin/env bash
# Builds the Rune web bundle for apps/web-rune.
# Requires a Rune checkout at the pinned revision on RUNE_DIR.
set -euo pipefail
for arg in "$@"; do
  case "$arg" in
    -h|--help)
      cat <<'USAGE'
Usage: build-web.sh [RUNE web-build options]

Build the Rune web bundle for apps/web-rune. Requires RUNE_DIR to point to the
pinned Rune checkout and pnpm install (for the speech worker's Vite graph).
A one-shot build stages the local bridge and dictation client afterward.
USAGE
      exit 0
      ;;
  esac
done
for arg in "$@"; do
  case "$arg" in
    --watch|--watch=*)
      echo "build-web.sh does not support --watch; bridge.js is staged after a one-shot build" >&2
      exit 2
      ;;
  esac
done
RUNE_DIR=${RUNE_DIR:?set RUNE_DIR to the Rune checkout}
cd -- "$(dirname -- "$0")"

out_dir="target/web"
args=("$@")
for index in "${!args[@]}"; do
  case "${args[$index]}" in
    --out)
      next_index=$((index + 1))
      if ((next_index < ${#args[@]})); then
        out_dir=${args[$next_index]}
      fi
      ;;
    --out=*)
      out_dir=${args[$index]#--out=}
      ;;
  esac
done

"$RUNE_DIR/scripts/web-build.sh" openchat-rune "$@"
cp -- src/bridge.js "$out_dir/bridge.js"
cp -- src/dictation.js "$out_dir/dictation.js"
../web/node_modules/.bin/vite build --config dictation.vite.mjs --outDir "$out_dir"
