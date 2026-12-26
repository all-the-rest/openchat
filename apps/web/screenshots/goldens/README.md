# Screenshot goldens (React baseline)

Committed before/after baseline for the Rune migration (see
`docs/decisions/0014-rune-migration-handover.md` §6.7).

- `react/` — the React UI as of rune tip `89cb4a9`, taken from CI run
  `51918107643` artifact `ui-review-screenshots`
  (201 PNGs + 70 JSON state files, `empty/` and `filled/` seed states).
- The identical goldens commit is cherry-picked onto `main` so the
  baseline exists on both branches (no merge conflict at PR #285).

Refresh before the M1 migration wave: run
`pnpm --filter @openchat/web run test:screenshots` (writes to
gitignored `test-results/ui-review-run/`), copy the refreshed set into
`react/`, and commit. Compare post-migration captures against this set.
