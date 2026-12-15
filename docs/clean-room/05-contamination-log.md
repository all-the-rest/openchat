# 05 — Contamination Log

Every encounter with reference code or assets that could influence the
implementation.

## Entries

### C-001 — Public HTTP headers and CSP

- **Date:** 2026-11-17
- **Kind:** public metadata
- **Scope:** `curl -sI https://chatgpt.com`; CSP, server headers, content type.
- **Risk:** low. No code, no assets, no UI copy.
- **Countermeasure:** only used to form hypotheses (OBS-001–004); not treated
  as a specification.

### C-002 — General model knowledge

- **Date:** 2026-11-17
- **Kind:** prior knowledge
- **Scope:** the agent knows common ChatGPT UI patterns from training data.
- **Risk:** medium. Knowledge may be outdated or wrong and is not evidence.
- **Countermeasure:** every such claim is marked E0/hypothesis and must be
  verified before it becomes a requirement.

### C-003 — REA documentation and skill

- **Date:** 2026-11-17
- **Kind:** third-party tooling
- **Scope:** REA README, installation docs, bundled skill.
- **Risk:** none for the reference; REA is MIT-licensed tooling, not the target.
- **Countermeasure:** none.

### C-004 — Authenticated observation session (desktop, dark, mobile)

- **Date:** 2026-11-17
- **Kind:** live UI inspection with the owner's own account
- **Scope:** accessibility snapshots, `getComputedStyle` measurements, bounding
  boxes, screenshots (kept in `references/raw/` only), a synthetic prompt with
  Markdown/code/math/Mermaid, the model picker, the session title menu, the
  delete confirmation, a 390 px viewport, the breakpoint sweep, the composer
  add menu and the settings surface.
- **Risk:** medium. The DOM class names and CSS structure were visible in the
  inspector, even though only measurements were written down. A builder working
  in the same session could have seen them.
- **Countermeasure:** the observation was recorded as numeric facts and
  behaviour only (`OBS-010` … `OBS-037`); no markup, class name, stylesheet or
  asset was copied into the repository. The builder runs in a separate session
  without access to `docs/clean-room/**`. Screenshots are not committed.
- **Affected sections:** design tokens, surface inventory, rendering matrix,
  spec 02/03/04/05/07/08/09.

### C-005 — Owner's production Caddyfile

- **Date:** 2026-11-17
- **Kind:** owner-provided deployment configuration
- **Scope:** the owner's personal Caddyfile (outside this repository) — Caddy
  sites with `forward_auth`, Basic headers and health checks.
- **Risk:** none for the reference product. It is the owner's own infrastructure,
  not the reference UI.
- **Countermeasure:** only the authentication topology is used, described in
  [`docs/architecture/03-auth-deployment.md`](../architecture/03-auth-deployment.md);
  no site names, credentials or hostnames are copied into the repository.

### C-006 — Interactive elements, Codex run and the planning surface

- **Date:** 2026-11-17
- **Kind:** reference observations with screenshots and accessibility snapshots
- **Scope:** OBS-040 and OBS-041 (inline interactive cards, chart, map, draft
  email, Codex viewer) and OBS-042 (scheduled-tasks surface). Raw captures live
  in `references/raw/` (gitignored). Notes:
  [`../research/interactive-chat-elements.md`](../research/interactive-chat-elements.md),
  [`../research/codex-luna-low.md`](../research/codex-luna-low.md),
  [`../research/plan-mode.md`](../research/plan-mode.md).
- **Risk:** the screenshots show reference chrome and generated UI; the Codex
  viewer used `sandbox="allow-scripts allow-same-origin"`, which our design
  rejects. The card catalogue is derived from behaviour, not from the
  reference's markup.
- **Countermeasure:** the catalogue in
  [`../spec/14-interactive-patterns.md`](../spec/14-interactive-patterns.md)
  describes anatomy, states and payloads in our own words and components; no
  reference markup, CSS, icon or prompt text is reproduced. The builder reads
  only the spec, never `docs/research/**` or `docs/clean-room/**`. The
  `openchat_app_write` artifact contract is independent of the reference
  runner.

### C-007 — Observer material inside the implementation commit

- **Date:** 2026-11-17
- **Kind:** commit history, no new reference material
- **Scope:** commit `fad110d` adds `docs/research/*` and `docs/spec/14` next to
  the M1/M2 implementation.
- **Risk:** the commit mixes observer output with builder output.
- **Countermeasure:** the observer material was authored in a separate
  role/session and committed together so the prototype milestone stayed a
  single pushable commit; the builder session read only `docs/spec/**`,
  `docs/architecture/**`, `docs/decisions/**` and `features/**`, never
  `docs/research/**` or the raw logs. History is not rewritten.

### C-008 — Live always-on-agent ("dots") observation session

- **Date:** 2026-12-15
- **Kind:** authenticated live UI inspection with the owner's own account,
  in a dedicated browser tab group
- **Scope:** OBS-051 … OBS-059 — the persistent-agent entry and conversation,
  profile popover, pet selection dialog and pet management page, activity
  drawer, plugins catalogue and custom-MCP dialog, plugin permission menus,
  personalisation/memory-summary/storage/browser/cloud-computer settings,
  the agent browser pane with control takeover, and the scheduled-tasks
  page and create form. All findings are recorded paraphrased in
  [`../reference/dots-always-on-agent.md`](../reference/dots-always-on-agent.md);
  no chat or task titles, plugin or pet names/descriptions, message content,
  storage figures, markup, class names or assets were written down. One tool
  error during the session surfaced DOM class names in the error text; they
  were not recorded and must not be used.
- **Actions taken in the account:** none persisted. Dialogs were cancelled,
  a pet-selection change was discarded by closing unsaved, the seeded
  pet-creation prompt in the composer was cleared unsent and verified empty,
  the custom-MCP dialog was cancelled without entering a server, the
  scheduled-task dialog was cancelled without creating a task, and browser
  control was taken over briefly and returned before the pane was closed.
  No message was sent, nothing was installed, connected, scheduled or
  deleted.
- **Risk:** medium — the same exposure class as C-004 (visible DOM structure
  and generated account-personalised content), plus personalised surfaces
  (memory summary, recommendations, own-pet artwork) that must not leak
  names, artwork or generated text into the repository.
- **Countermeasure:** only paraphrased anatomy, states and measurements are
  recorded (OBS-051–OBS-059); screenshots were viewed inline and not saved
  into the repository; the builder reads only `docs/spec/**` after the
  observer-authored spec slice (#68), never `docs/reference/**`,
  `docs/clean-room/**` or raw logs. Pet artwork, preset characters and seed
  prompt copy must be re-derived in our own assets/strings.
- **Affected sections:** spec 02 (entry/profile/pets), 04 (composer seeding
  and attach menu), 06 (activity, scheduled, browser takeover, memory
  summary), 07 (plugins/MCP, personalisation, storage, computer grants),
  08 (tile/drawer geometry), 09 (accessible names), 12 (i18n).

### C-009 — Android APK manifest metadata (owner-supplied XAPK)

- **Date:** 2026-12-15
- **Kind:** public metadata, owner-requested inspection
- **Scope:** `ChatGPT_1.2026.342_APKPure.xapk` and the misnamed UptoDown
  store APK (OBS-062) in the owner's Downloads folder.
  Read only: XAPK `manifest.json` (package/version/permissions names) and
  `aapt dump badging` / `dump xmltree` on the base APK (activity, service,
  receiver, provider *names* and intent-filter scheme/host/path/mime data).
  OBS-060 … OBS-062; notes in
  [`../research/chatgpt-android-views.md`](../research/chatgpt-android-views.md).
- **Not done:** no DEX decompilation, no string/layout/resource dumping, no
  asset, icon, font or code extraction; the APK was never installed, run or
  copied into the repository. The earlier misnamed UptoDown store APK
  (OBS-062) was identified by the same badging dump and discarded.
- **Risk:** low–medium. Class names (e.g. feature-module names) and the
  deep-link path list were visible; they name *capabilities*, not
  implementation. The path list could tempt route-for-route copying.
- **Countermeasure:** manifest identifiers (activity, service and
  permission names) and the route vocabulary were recorded as E4 metadata
  only; no class hierarchy, code structure, UI text or assets entered the
  repo. Route vocabulary is treated as E4 metadata, not
  as a specification — layout requirements still need E2/E3 observation
  (00-method). The extracted temp copy outside the repo was deleted after
  the notes were written; reproduction is the owner's file plus the `aapt`
  commands in OBS-060.
- **Affected sections:** research/chatgpt-android-views.md; spec 02/09 inputs
  via R-MOB-01…12 (existing requirements, no new layout copied).

## Rules for new entries

Record:

- date and author/agent,
- what was seen (file, URL, screenshot),
- whether code or assets were involved,
- the affected specification sections,
- the countermeasure (delete, re-derive, restart builder session).

A contamination entry does not automatically invalidate the work; it makes the
risk visible and forces a decision.
