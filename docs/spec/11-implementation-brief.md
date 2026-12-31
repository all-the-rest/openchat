# 11 — Implementation Brief

Onboarding for the builder. Read this, then the specification.

## Read order

1. `docs/spec/01-product-scope.md`
2. `docs/spec/02-information-architecture.md`
3. `docs/spec/03-chat-lifecycle.md`
4. `docs/spec/04-composer.md`
5. `docs/spec/05-rendering.md`
6. `docs/spec/06-agents-tasks.md`
7. `docs/spec/07-settings-auth.md`
8. `docs/spec/08-design-tokens.md`
9. `docs/spec/09-accessibility.md`
10. `docs/spec/10-acceptance.md`
11. `docs/spec/12-i18n.md`
12. `docs/spec/13-code-surface.md` (V2)
13. `docs/architecture/01-system.md`, `02-opencode-integration.md`,
    `05-testing.md` and the relevant ADRs in `docs/decisions/**`.

## First milestone

Build M1 against the fake backend (`BACKEND_MODE=fake`) before touching a real
provider. The fake is a product surface, not a test hack (ADR-0004).

## Do not read

- `docs/reference/**`
- `docs/clean-room/**` (method, observation logs, tokens, contamination log)
- `references/**`
- The reference app, its bundles or assets.

If a detail is missing, stop and report the open question. Do not guess and do
not open the reference.

## First vertical slice (M1)

Build the smallest end-to-end path:

1. pnpm workspace with `apps/web`, `apps/server`, `packages/opencode`.
2. Auth (`basic` first); the BFF forwards `OPENCODE_USERNAME`/
   `OPENCODE_PASSWORD` (ignored by the pinned OpenCode 2.3.2; see ADR-0009).
3. `GET /healthz` and a typed OpenCode client, plus the fake `ChatBackend`.
4. Session list + new chat + prompt + SSE stream + stop, all created with an
   explicit `location.directory` from `WORKSPACE_DIR`.
5. A plain transcript: user text, assistant text, error.
6. The i18n catalogue (`en`, `de`), the translation hook and the literal lint
   gate from the first component.
7. Playwright smoke test against the fake backend, with no provider call.

Do not build the design system, artifacts or settings before this works.

## Non-negotiables

- No secrets in the client.
- OpenCode is authenticated and never public; the BFF sends Basic credentials.
- All UI strings through i18n (`en`, `de`).
- No `allow-same-origin` with `allow-scripts`.
- Tests for every change; default tests use the fake backend, never a provider.
- No commits or pushes; report back to the orchestrator.

## Definition of done for a slice

- Acceptance scenarios for the slice pass.
- For the React restoration, React routes and components keep their
  acceptance and regression suites green. The restored styling follows
  [ADR-0007](../decisions/0007-styling.md); [ADR-0012](../decisions/0012-rune-frontend.md)
  records the historical Rune migration.
- `pnpm run lint`, `pnpm run typecheck`, `pnpm run test`, `pnpm run build` pass.
- New UI has keyboard access and visible focus.
- New backend calls have timeouts, cancellation and user-visible errors.
- The issue is updated with what changed and what remains.

## Local build verification

For the React restoration, run frontend verification from the repository root:

- Type checking: `pnpm --filter @openchat/web run typecheck`.
- Focused frontend tests: `pnpm --filter @openchat/web exec vitest run <test-file>`.
- Frontend build: `pnpm --filter @openchat/web run build`.
- Run the full repository checks and the browser acceptance suites in CI.
  The restored React frontend does not require a Rune/WASM compilation step.

These verification instructions apply once the restoration pull request
merges; the original Rune validation procedure remains in its historical
migration record.
