#!/usr/bin/env bash
set -euo pipefail

script_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
output_dir="$script_dir/target/rune-ui-review/chat"
mkdir -p -- "$output_dir"

count=0
for scene in loading ready load-error action-error queued streaming stopped; do
    for locale in en de; do
        for theme in light dark; do
            for size in 390x760 1280x800; do
                stem="$locale-$scene-$theme-$size"
                png="$output_dir/$stem.png"
                tree="$output_dir/$stem.json"
                printf 'capturing %s\n' "$stem"
                rm -f -- "$png" "$tree"
                cargo run --quiet --manifest-path "$script_dir/Cargo.toml" --bin chat-review -- \
                    --scene "$locale-$scene" --theme "$theme" --size "$size" --scale 2 \
                    --snap "$png" --tree "$tree"
                if [[ ! -s "$png" || ! -s "$tree" ]]; then
                    printf 'error: missing or empty capture for %s\n' "$stem" >&2
                    exit 1
                fi
                ((count += 1))
            done
        done
    done
done
printf 'captured %d PNG/tree pairs in %s\n' "$count" "$output_dir"
