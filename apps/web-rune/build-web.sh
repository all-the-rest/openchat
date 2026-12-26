#!/usr/bin/env bash
# Builds the Rune web bundle for apps/web-rune.
# Requires a Rune checkout at the pinned revision on RUNE_DIR.
set -euo pipefail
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
