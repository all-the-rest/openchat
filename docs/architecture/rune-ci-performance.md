# Rune CI critical-path benchmark

Refs #346 and #343. Do not equate the native Rust test binary with the browser
WASM artifact. The native suite and the web build have different targets. The
current browser suite already uses four Playwright shards and one shared WASM
bundle, with a separate screenshot job (one seed project). Do not increase the
shard count or introduce native test-archive transfer without measurements.

## Observed pre-Purge reference

GitHub Actions [run 52835805610](https://github.com/all-the-rest/openchat/actions/runs/52835805610)
completed on the Rune branch. Job log timestamps (first runner line to final
cleanup, excluding any initial queue) give:

| Job | Seconds |
| --- | ---: |
| fast | 179.8 |
| combined rune | 305.7 |
| sso | 180.5 |
| browser shards 1 / 2 / 3 / 4 | 153.0 / 131.2 / 146.4 / 118.8 |
| screenshots | 196.8 |

First fast runner line through last screenshot cleanup: 711.4 s, including the
observable inter-job gaps. Four shards passed 40/40/40/39 tests respectively;
screenshots ran once (67 passed, 198 intentional viewport skips). The combined
Rune job restored a 1,186,996,050-byte warm Rust cache (~29 s from action start);
installed mold (~22 s); compiled the native test profile in 77 s and ran
1,645 library tests in 75.23 s plus two additional tests. Native Cargo test step
153.4 s. The dev WASM build took 49.1 s; upload ~4 s; ZIP 28,581,047 bytes.
The downstream shard downloads took ~1–3 s each. These are CI artifact and
runner-cache sizes, not production network transfer sizes. Pre-Purge data is
not a same-source before/after comparison. Results may change on merged Main.

## Candidate

Keep `fast` as the prerequisite, then run `rune-native` and `rune-wasm` in
parallel. Both preserve their original commands and require their own successful
runner. Use distinct Rust cache job IDs and `key` values to avoid cross-target
cache races or restoring the full combined cache every time. Keep mold in both:
WASM builds still compile host build scripts/proc macros under the checked-in
Cargo linker configuration. Keep the stable `rune` status as an always-run
fail-closed aggregate: success iff both jobs succeed. Missing, skipped,
cancelled and failed dependencies must not produce a successful Rune gate.

Browser E2E and screenshots consume the canonical bundle from the same run and
can start as soon as `fast` and `rune-wasm` succeed; they need not wait for Rust
native tests. Keep all four shard names/commands, environment, independent
runners, timeouts, failure artifacts and screenshot atomicity unchanged. SSO,
ratchet and Hans-image checks are unaffected. No changes to branch protection,
production deployments, or privilege/checkout boundaries.

## Validation / bounded same-source experiment

Use a temporary, separately reviewed Draft PR targeting the exact post-migration
Main. On an explicitly named owner-repository benchmark branch only, add one
serial comparison job running the original combined Rune commands with an
independent cache key and distinct artifact name; no extra comparison job runs
on normal branches. Run the exact same candidate SHA twice (initial isolated
key miss vs warmed caches), verify actual cache hit/miss and all required jobs,
and compare serial completion vs candidate WASM completion and aggregate.
Include checkout, setup, Rust cache save/restore, WASM build/upload, queue and
largest downstream completion; record total runner seconds as well as wall time.
Compare full native and E2E test inventories/results, intentional skips, and
screenshots. The comparison job is for measurement, not a replacement gate.
A same-SHA serial comparison gives an observed difference in bundle-ready times;
reductions in downstream start/completion are projected unless the baseline
also ran the downstream stages. Remove the serial comparison before final PR
review and rerun required actual CI on the production candidate. If the measured
net benefit is marginal, leave the original pipeline intact. Retain all security,
visual, lint, test, build and deployment-contract validation. Do not force faster
CI by reducing test coverage or hiding failures. Future larger suites can be
re-evaluated with real durations; native archive splitting and other runner
changes are outside this first experiment.
