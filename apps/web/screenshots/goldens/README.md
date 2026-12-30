# Screenshot goldens (React baseline)

Committed before/after baseline for the Rune migration (see
`docs/decisions/0014-rune-migration-handover.md` §6.7).

- `react/` — the React UI on the `rune` branch, regenerated from CI
  run `51921861260` (tip `d3060e3`) artifact `ui-review-screenshots`
  (201 PNGs + 70 JSON state files, `empty/` and `filled/` seed states).
- `main` carries its own separately regenerated set from its own CI
  runs (its screenshot harness captures full pages instead of
  sections); after PR #285 the `rune` set is the surviving baseline —
  refresh it before the M1 migration wave.

Refresh: run `pnpm --filter @openchat/web run test:screenshots`
(writes to gitignored `test-results/ui-review-run/`), copy the
refreshed set into `react/`, and commit. Compare post-migration
captures against this set.
