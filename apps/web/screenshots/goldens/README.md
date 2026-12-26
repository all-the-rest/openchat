# Screenshot goldens (UI baseline)

Committed screenshot baseline of the current UI (`react/`:
201 PNGs + 70 JSON state files, `empty/` and `filled/` seed states),
regenerated from CI artifact `ui-review-screenshots` of the `main`
tip at commit time (see git history for the exact run).

Refresh: run `pnpm --filter @openchat/web run test:screenshots`
(writes to gitignored `test-results/ui-review-run/`), copy the
refreshed set into `react/`, and commit.
