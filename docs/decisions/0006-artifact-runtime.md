# ADR 0006 — Compile Interactive Apps at Write Time

**Status:** accepted; updated for the pre-alpha vanilla-only authoring choice
(2026-12-31). The original framework-specific authoring choice is superseded.
**Deciders:** owner, orchestrator

## Context

FR-37 … FR-40 require interactive apps such as calculators, charts,
simulations and small tools. The app should be portable, responsive and small.
Users should not need a separate framework runtime to read the generated app.

## Decision

1. New interactive apps are authored through the existing `openchat_app_write`
   tool, using plain JavaScript with a synchronous `function App(root)` and
   optional CSS. HTML or code fences in ordinary chat are not app creation.
2. The repository-pinned esbuild compiler validates syntax and bundles a
   minified self-contained ES2020 script at write time. The existing document
   shell mounts the app on its supplied root.
3. The compiled document records `vanilla-js-v1` and the actual compiler
   version. Preview and download consume the stored document; no new
   renderer or runtime-loading mechanism is introduced.
4. No JSX, framework dependencies or framework hooks are supported for new
   app authoring. Local DOM APIs, state and event handlers are sufficient for
   the intended interactive tools.

## Consequences

- New apps ship only their own logic instead of a framework runtime.
- Identical app source and toolchain produce deterministic output.
- Existing viewer and storage remain unchanged. The authoring entry point
  changes; other validation rules are retained. There is no migration or
  compatibility commitment for obsolete pre-alpha authoring formats.
- A future authoring format requires its own explicit design decision and
  verification rather than being inferred from a code snippet in chat.

Current implementation: [Artifact runtime](../architecture/07-artifact-runtime.md)
and [Artifact implementation](../implementation/09-artifacts.md).
