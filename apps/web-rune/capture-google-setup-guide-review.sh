#!/usr/bin/env bash
set -euo pipefail

script_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
output_dir="${1:-$script_dir/target/rune-ui-review/google-setup-guide}"
cargo_bin="${CARGO:-$(command -v cargo || true)}"
if [[ -z "$cargo_bin" && -x "$HOME/.cargo/bin/cargo" ]]; then
    cargo_bin="$HOME/.cargo/bin/cargo"
fi

if (($# > 1)); then
    printf 'usage: %s [output-directory]\n' "$0" >&2
    exit 2
fi
if [[ -z "$cargo_bin" ]]; then
    printf 'error: cargo is required to capture the Google setup guide\n' >&2
    exit 127
fi
if ! mkdir -p -- "$output_dir"; then
    printf 'error: cannot create output directory: %s\n' "$output_dir" >&2
    exit 1
fi

scenes=(en-narrow en-desktop de-narrow de-desktop)
themes=(light dark)
sizes=(390x760 768x800)

for scene in "${scenes[@]}"; do
    if [[ "$scene" == *-narrow ]]; then
        size="${sizes[0]}"
    else
        size="${sizes[1]}"
    fi
    for theme in "${themes[@]}"; do
        locale="${scene%%-*}"
        viewport="${scene#*-}"
        stem="$locale-$theme-$viewport-$size"
        png="$output_dir/$stem.png"
        tree="$output_dir/$stem.json"
        printf 'capturing Google setup guide %s (%s, %s)\n' "$locale" "$theme" "$size"
        if ! "$cargo_bin" run --quiet \
            --manifest-path "$script_dir/Cargo.toml" \
            --bin google-setup-guide-review -- \
            --scene "$scene" \
            --theme "$theme" \
            --size "$size" \
            --scale 2 \
            --snap "$png" \
            --tree "$tree"; then
            printf 'error: Rune capture failed for %s (%s, %s)\n' \
                "$locale" "$theme" "$size" >&2
            exit 1
        fi
        if [[ ! -s "$png" || ! -s "$tree" ]]; then
            printf 'error: Rune did not write both capture files for %s (%s, %s)\n' \
                "$locale" "$theme" "$size" >&2
            exit 1
        fi
    done
done

printf 'captured %d PNGs and %d tree JSON files in %s\n' \
    "$(( ${#scenes[@]} * ${#themes[@]} ))" \
    "$(( ${#scenes[@]} * ${#themes[@]} ))" \
    "$output_dir"
