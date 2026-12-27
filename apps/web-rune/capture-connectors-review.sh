#!/usr/bin/env bash
set -euo pipefail

script_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
output_dir="${1:-$script_dir/target/rune-ui-review/connectors}"

if (($# > 1)); then
    printf 'usage: %s [output-directory]\n' "$0" >&2
    exit 2
fi
if ! command -v cargo >/dev/null 2>&1; then
    printf 'error: cargo is required to capture the Connectors review scenes\n' >&2
    exit 127
fi
if ! mkdir -p -- "$output_dir"; then
    printf 'error: cannot create output directory: %s\n' "$output_dir" >&2
    exit 1
fi

scenes=(unknown connected disconnected needs-auth not-configured google-status-error
        google-status-forbidden google-status-unsupported)
themes=(light dark)
# Sizes are `name:outer viewport:canvas`, measured through SettingsLayout:
# 390x760 outer -> 326x760 canvas; 1280x800 outer -> 588x800 canvas.
viewports=(narrow:390x760:326x760 desktop:1280x800:588x800)

for scene in "${scenes[@]}"; do
    for theme in "${themes[@]}"; do
        for viewport in "${viewports[@]}"; do
            IFS=: read -r viewport_name outer_size canvas_size <<< "$viewport"
            stem="$scene-$theme-outer-$outer_size-canvas-$canvas_size"
            png="$output_dir/$stem.png"
            tree="$output_dir/$stem.json"
            printf 'capturing %s (%s, %s outer, %s canvas)\n' \
                "$scene" "$theme" "$outer_size" "$canvas_size"
            if ! cargo run --quiet \
                --manifest-path "$script_dir/Cargo.toml" \
                --bin connectors-review -- \
                --scene "$scene" \
                --theme "$theme" \
                --size "$canvas_size" \
                --scale 2 \
                --snap "$png" \
                --tree "$tree"; then
                printf 'error: Rune capture failed for %s (%s, %s outer, %s canvas)\n' \
                    "$scene" "$theme" "$outer_size" "$canvas_size" >&2
                exit 1
            fi
            if [[ ! -s "$png" || ! -s "$tree" ]]; then
                printf 'error: Rune did not write both capture files for %s (%s, %s outer, %s canvas)\n' \
                    "$scene" "$theme" "$outer_size" "$canvas_size" >&2
                exit 1
            fi
        done
    done
done

printf 'captured %d PNGs and %d tree JSON files in %s\n' \
    "$(( ${#scenes[@]} * ${#themes[@]} * ${#viewports[@]} ))" \
    "$(( ${#scenes[@]} * ${#themes[@]} * ${#viewports[@]} ))" \
    "$output_dir"
