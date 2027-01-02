# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [3.2.5] - 2027-01-02

### Added

- Let administrators set the installation-wide default model in Settings on supported Hans hosts (#428).
- Show published output cards from completed tool calls using authenticated output identity, without relying on assistant text (#428).
- Let authenticated conversation owners check a text message receipt without replaying the message (#428).
- Save capability presets for the configured workspace as account-scoped metadata without activating them in chats (#428).

### Changed

- Update Hans to 0.21.0 and remove obsolete OpenCode instructions from onboarding and status messages (#428).

### Fixed

- Prevent delayed model lookups from overwriting the updated default after an administrator saves a change (#428).
- Verify app shell integrity during precaching and remove only newly created candidate caches if installation fails (#428).

## [3.2.4] - 2027-01-01

### Changed

- Update the Hans backend to 0.20.4 (#414).
- Check Hans receipts in read-only mode without queuing or resending messages. Trim Unicode whitespace in linear time (#384, #385).

### Fixed

- Restore keyboard focus after pinning or unpinning a sidebar chat, even when the list updates later (#410).
- Keep visible transcript rows in place when loading older messages (#416).

### Tests

- Make the long-transcript end-to-end test wait for the new chat page’s message requests rather than responses from the previous page (#411).

## [3.2.3] - 2027-01-01

### Changed

- Reuse retained files within the same chat and download authored documents from their message cards.
- Load transcript PDF previews only when opened. Files published by Hans support verified downloads and raster image previews; published PDFs remain download-only.
- Update the Hans backend to 0.20.3 and BloodPDF to 1.8.0.

### Tests

- Check PDF rendering against visual references and exercise both provider formats with isolated synthetic fixtures through the real backend.
- Cover denied file access, unavailable ownership information, mismatched download hashes and sizes, and unsupported previews.

## [3.2.2] - 2027-01-01

### Added

- support self-contained vanilla JavaScript applets in the React frontend (#331)
- reconcile SSE foreground streams and acknowledge explicit PWA updates in React
- add Companion and History-Reopen follow-ups, plus the existing-session Capability-Picker (#325, #356)
- annotate file-only attachments and test that the original file remains available after the document store is reopened

### Changed

- pin Hans to v0.20.1 (`ghcr.io/all-the-rest/hans:0.20.1@sha256:10924ca2fcbaa63c8ceb131e3e0de8153ab0c81c487cd13050c7c6ed57bfab25`); the upstream patch fixes all-the-rest/hans#237 only. all-the-rest/hans#239 remains open.

### Fixed

- resolve the BloodPDF regression
- repair calendar test fixtures

## [3.2.1] - 2026-12-26

### Added

- in-app Google setup guide for administrators when no Google OAuth client
  is configured on the instance yet: a distinct `not_configured` state
  end-to-end (google-service boots degraded without the Web client pair,
  BFF synthesizes it only when no Google service is wired), with the
  Console steps, host env vars and Check again instead of a hidden card
  (#288)

### Fixed

- Gmail/Calendar sidecar rows no longer borrow the host transport's
  Connected badge while no Google account is signed in: Needs-auth badge,
  sign-in note, and no transport buttons or tools panel until connected —
  on `/apps` and `/settings/connectors` (#288)
- non-administrators no longer see a permanent retryable Google error
  card on `/apps`; the card hides like on unsupported hosts (#288)

### Changed

- Hans backend pinned to v0.17.2: runtime MCP auth failures (HTTP
  401/403 or the fixed `needs_auth:` tool code) now mark the server
  `needs_auth` and withdraw its tools until sign-in (hans#161)

## [3.2.0] - 2026-12-22

### Added

- composer summary for model, agent and effort, with the pickers beside the draft instead of the header (#211)
- searchable, grouped settings index with a mobile drawer and one command per sub-view (#214)
- segmented appearance choices with theme and motion previews, and a complete grouped shortcut reference (#215)
- exact standing-rule text before "Allow always" on the card, the approvals queue and the tool policy row (#216)
- Companion header activity from the shared jobs list, and Intl time separators in the transcript (#217)
- Diagnostics link beside Retry on the Chat, Tasks, Apps and Library error states (#219)
- collapsible desktop sidebar with the account identity in its footer (#207)
- per-row chat actions menu and a collapsible Recent section (#208)
- shared modal focus hook: Tab containment, focus restore and coarse-pointer targets (#218)
- an interrupted dictation download says that it resumes (#201)
- Hans browser pane: view and drive the server-side browser from a chat through the BFF proxy (#221)
- multi-user accounts: roles, per-account sessions with immediate revocation, account invites/disable/delete, password change and browser state scoped per person (#94)

### Changed

- sidebar history rows are one line: truncated title, trailing time (#209)
- one primary trailing composer action: send, or stop during a run (#212)
- the owner deploy probes the Hans sandbox first and aborts without switching the release when Landlock is unavailable (#66)

### Fixed

- Escape backs out one menu layer before it closes the menu (#213)
- assistant prose keeps the 72ch measure; wide tables scroll inside themselves (#210)
- the first-boot Hans admin password is optional once the config exists (#222)
- browser pointer input maps to the delivered JPEG size, not the frame metadata (#225)

### Documentation

- record the CPU baseline of the published images in the deploy runbook (#223)

## [3.1.2] - 2026-12-21

### Added

- provision forwarded users at runtime (#203)
- group-gated account signup from Authentik (#204)
- reconcile Hans users with the account store (#205)
- llm-proxy sidecar for the Hans provider (#206)

## [3.1.1] - 2026-12-21

### Added

- switch back to the on-device model (#201); make server STT opt-in (#201)

## [3.1.0] - 2026-12-21

### Removed

- the code host and the Code surface: `apps/code-host`, `packages/code-ticket`, the Code tab and its routes, the `CODE_*`/`OPENCODE_*` environment, the `opencode`/`toolbox`/`dind` compose services, their Dockerfiles/workflows and the predecessor deploy scripts (#67)

### Documentation

- drop the last code-host references (#67)
- record the Hans deployment that is live (#66)

## [3.0.2] - 2026-12-21

### Added

- status helper line, onboarding and E2E (#69)
- shared-memory settings toggle (#74)
- carry the user principal into the MCP sidecars (#97)
- POST share-target leg with a one-time stash (#105)
- email MCP sidecar with per-user mailboxes (#161)

### Changed

- adopt Hans v0.16.0 with no configuration change; provider identity and structured upstream error codes close (#145, #146, #147)

### Fixed

- trap focus and stop guessing the status (#69)
- gate agent ops when sharing is off (#74)
- scope memory injection to the principal's sessions (#97)
- bound the mailbox boundary (#161)
- address #105 review findings

### Documentation

- refresh the README status (#64)
- remove the leftover live-backend references (#67)

## [3.0.1] - 2026-12-20

### Added

- resume an interrupted dictation model download from the stored bytes with a Range request; the BFF answers 206/416 and advertises Accept-Ranges (#201)
- CODE_SURFACE_ENABLED turns the Code surface off by configuration; `/api/info` reports `offered` (#198)
- the sidebar shows the Authentik name as display metadata read from the trusted proxy (#197)

### Changed

- dictation auto-detects the spoken language instead of sending the UI locale (#196)
- download progress aggregates all model files instead of resetting per file (#196)
- a host with one agent hides the agent picker; its name stays as read-only context (#199)
- the base text scale is one pixel larger and the transcript one step below it (#200)
- ship the pinned dictation model set in the BFF image (#196)

### Fixed

- a11y polish for the login pending state and connection notices (#186)
- `/goal` is refused with a translated hint instead of setting an invisible backend goal (#194)
- the E2E upload tests expect the attachment preview, not the protocol block

## [3.0.0] - 2026-12-20

### Added

- expiring public chat links (#58)
- add the admin role to the account model (#176); gate app and policy management to admin roles (#177); super-admin role assignment API (#179); enforce session ownership on the chat-file routes (#180); scope delete-all to the caller and report skipped areas (#181); account administration API for listing and disabling (#182); per-account browser storage and role in session identity (#183); account administration UI on /settings/accounts (#184); add invite onboarding and Hans SSO provisioning (#94, #99)
- drop the shared-externally marker concept (#101) (#164) (#101)
- add Authentik header SSO mode (#112)
- preview attached images in the transcript (#192)

### Fixed

- close round-3 review findings (#58, #94, #99, #112)
- address round-2 review findings for header SSO; close round-4 review findings (#94, #99, #112)
- close round-5 security findings (#112, #188, #189, #193)
- address Astra round 1 findings (UI-9, UI-10, UI-11) (#167) (#151, #166)
- harden transcript merge edge cases (#154) (#162) (#154, #163)
- adopt v0.14.0 and set BFF auth rate budget (#185)
- adopt Hans v0.15.0 (plugin API; the goal mechanism is unchanged for clients)
- isolate accounts across stores, queues and sessions (#187)
- refuse a password on argv (#188)
- harden outbound requests, stores and boot logs (#189)
- contain artifact frames, scope drafts, clear push on sign-out (#190)
- accept inactive default sso block on 0.13
- export MCP tokens to the Hans seed check
- pin rollback tags and move BFF off Hans IP
- shim require for bundled CJS dependencies

### Documentation

- add the implementation handover and /goal command; make /goal self-contained; shorten /goal and drop the handover template (#191)

## [2.6.5] - 2026-12-19

### Added

- companion header cluster with honest action states (#69) (#147) (#69)
- delete-all notice and accurate archive copy (#74) (#152) (#74)
- dedicated hansedge network with a static BFF address (#99) (#148); forward and isolate the authenticated user per request (#99) (#149) (#99)
- provision per-user principals from the account store (#99) (#150)
- seed SSO header block with drift check (#99) (#146)

### Fixed

- keep local changes across an in-flight transcript load (#145) (#155) (#145)
- keep the sidebar usable on short viewports (#156) (#157) (#156)

### Documentation

- SSO activation, two-user acceptance and rollback runbook (#99) (#153)

## [2.6.4] - 2026-12-18

### Added

- account store and single-user bootstrap (#143); account-backed login, session records and revocation (#94 slice B) (#144) (#94, #145)
- derived sandbox image and MCP execution boundaries (#142) (#97)

### Documentation

- record the Authentik gate as the v3.0 login path (#141) (#98)

## [2.6.3] - 2026-12-18

### Added

- Hans compose/remote overlay and VPS reactivation runbook (#129) (#66)
- BFF pet asset store and routes (#89 slice A) (#130); pets settings management page (#89 slice B) (#132); pet selection dialog and per-Companion sheet (#89 slice C) (#134); pet-creation skill session and explicit import (#89 slice D) (#136) (#89)
- add document model and lineage (slice 1 of #96) (#128); read-only document parts end to end (#96 slice 2) (#131); document editor with versions and conflicts (#96 slice 3) (#133); chat revision loop and agent document read tool (#96 slice 4) (#138); email host card and a11y polish (#96 slice 5) (#140) (#96)
- Google service slice A - token store, OAuth plumbing, BFF client (#135); Gmail and Calendar MCP tools on the service MCP listener (#137); CLI consent and single-use import for the Google service (#106) (#139) (#106)

### Fixed

- remove flaky test races and macOS setup breaks

### Documentation

- drop the CodeGraph permission example

## [2.6.2] - 2026-12-17

### Added

- prefer the persisted tool ok flag over the error heuristic (#122); rely on the host managedBy field for server ownership (#123); map only the tagged AutomationsDisabled 403 to unsupported (#124); forward session.updated values and apply pushed pause state (#125) (#64)
- documents MCP sidecar over the BFF internal route (#126) (#107)

## [2.6.1] - 2026-12-17

### Added

- accept IANA timezone names for schedules (#117) (#66, #72)
- BFF-owned Companion records over long-lived Hans sessions (#118); sidebar entry, conversation route and profile menu (#119) (#69)
- web push notifications with VAPID, subscriptions and settings (#116) (#76)
- animated pet sprite engine with atlas validation (#114) (#89)
- stamp shared/own scope server-side and surface it (#115) (#101)
- owner-confirmed delete-all-data with an honest cascade (#120) (#109)
- show request age and expiry from host timestamps (#113) (#110)

### Documentation

- pin Hans 0.11.0 and record v3.0 auth ADR (#111) (#64, #66, #85, #94, #98, #99, #106)

## [2.6.0] - 2026-12-16

### Added

- store documents behind signed URLs on their own origin (#13)
- state a dead OpenCode host instead of failing the page (#20)
- preinstall markitdown and the document toolchain (#24)
- adopt bugfix and minor client releases, pin the major (#34)
- keep the Code frame across surface switches and plant memory in Code sessions (#49, #50)
- add Hans adapter behind ChatBackend (BACKEND_MODE=hans); wire landed Hans surfaces in the adapter (phase 2); wire Hans context, compaction, fork and prompt queue (phase 3); consume Hans global event stream in the adapter (phase 4); Hans compose overlay, MCP sidecars and VPS runbook (#64, #65, #66)
- MCP admin, per-tool policies, pause and policy port methods (#70, #71, #73); set up MCP servers from the UI — add, test, connect, reconnect, remove (#70, #71, #73)
- MCP tool inventory, per-tool permissions, and permission-gated tool runs; approval queue, custom instructions/rules editors, and session pause/resume (#71, #73)
- Activity view and Scheduled timing/event parity on /tasks (#72)
- memory archive parity — provenance, supersession chain, prune preview, redacted export (#74)
- session pin/archive flags and automation run history (#80, #77); pinned sidebar section, archive flow, and automation run history (#77, #80)
- models/agents/appearance/data/connectors sub-views with deep-link preservation (#78)
- add-menu panel and mobile attachments sheet (#79)
- recent-chat suggestion rows below the composer (#81)
- not-found view instead of silent redirect (#82)
- /library route and /images gallery view (#83)
- session side panel for chat files (#84)
- safe-area insets, uniform coarse 44px targets, mobile E2E (#85)
- share target (GET) and home-screen shortcuts (#86)
- Google connect card, BFF OAuth proxy, composer submit carry-ins (#87)
- CPU-only whisper.cpp STT sidecar for Hans compose (#88)
- ship cat pet sprite sheet as precached PNG (#89)
- persist drafts across reload and tab re-opening (#90)
- show delegated subagent runs and stop them from Status (#93)
- record supersession reason and fact actor (#100)
- full-archive search and owner-confirmed prune apply (#102)
- approved owner memory with an index and a /memory page (#49)
- DOCX from blocks or Markdown, embedded PDF fonts (#22)
- first-run onboarding to connect a provider (#50)

### Changed

- gate the Linux document smoke before release (#59)
- structural hardening — leaf records, central 403 policy, shared MCP transport, pinned Hans image (#70, #71, #73)
- window long transcripts with measured rows (#92)

### Fixed

- report corruption once, skip bookkeeping dirs and validate the seed merge (#18, #49, #54)
- guard the OpenCode state disk on swap and back up the right copy (#20, #43)
- key the throttles on the hop the proxy appended (#31)
- close the review gaps the Code surface carried (#32)
- hardening wave — fan-out leak, SSE parser, error/list caps, fail-closed env (#70, #71, #73)
- post-commit focus restore for Activity/Scheduled actions (#72 follow-up) (#72)
- post-commit focus restore for the instructions editor (#73 follow-up) (#73)
- do not park a stale fill caret when the text is unchanged (#81)
- do not swallow a second send during the in-flight POST; share-target follow-up minors and lows (#84, #86)
- full-navigate the post-login Google callback return (#87)
- preserve writer actor on retired facts (#100)
- fillRequest gate edges and artifact origin pin (#103, #104)
- authenticate before buffering bodies and bound concurrent uploads

### Documentation

- pin plain-prompt contract with regression test (#60)
- clarify project-specific agent instructions (#63) (#62)
- record always-on-agent and missing-views observations (OBS-051-062); specify always-on agent and UI-parity surfaces (#68)
- clarify windowing decision and measurement scope (#92)

## [2.5.0] - 2026-11-19

### Added

- issue 5 model/agent pickers, permission cards, settings and retry (Refs #5); edit and branch a message without destroying the old branch; rename and delete chats and answer question forms (#5, #16)
- accessibility and mobile polish, second slice (#8)
- upload files through the composer and type them by content (#21)
- DOCX from blocks or Markdown, embedded PDF fonts (#22)
- installable shell, offline state and generated icons; show and manage worktrees (#23)
- ship an offline Python runtime and four typed document tools; ship markitdown preinstalled in the agent image (#24)
- add per-chat working files with quotas and a boot audit (#25)
- artifact capacity guard and dry-run eviction CLI (#43)
- land agent-managed cross-session memory (slices 0-5); keep the Code frame across surface switches and plant memory in Code sessions (#49, #50)
- first-run onboarding to connect a provider (#50)
- wire one-shot model fallback into chat turns (#54); show the fallback chain, cap and today's usage in settings (#54)
- backup, status and the operations runbook (#9)
- command palette, chat search, Markdown export and usage panel (#8)
- compaction policy with a soft cap and a visible fill (#53)
- group subagent sessions under their parent (#55)
- list and extract ZIP archives with guards (#52)
- model variants, capabilities and per-browser favorites (#51)
- run dictation on-device with a pinned, cached model (#47)
- scheduled tasks and background jobs (#48)
- signed media, PDF preview and gallery (#6)
- turn policy, failure classification and usage ledger (#54)

### Changed

- issue 5 controls (#5)
- docs+test(#38): record update policy ADR and prove major pass-through (#38)
- split memory invalidator out of the memory route (#49)
- documents service, tool bridge, compose and docs
- keep routes and the fake backend under the 400-line ceiling
- move the transcript types into their own module
- split the dictation types and the transcribe step out

### Fixed

- arm the palette shortcut before first paint; arm surface chord listener before paint to stop CI flake (#8); recover model and memory state after failed reads (#8, #49, #51)
- report corruption once, skip bookkeeping dirs and validate the seed merge; close 2.5.0 architecture-review gaps (#18, #49, #54)
- guard the OpenCode state disk on swap and back up the right copy; refuse an unmounted state image and warn on a pre-migration rollback (#20, #43)
- surface an invalid fallback chain and keep the Code frame across a failed refresh (#26, #50, #54)
- bound the fact store and merge the MCP seed on upgrade (#43, #49)
- bound soft-cap bookkeeping and report a full usage ledger; bound memory reads, rotate bookkeeping and keep GET side-effect free (#49, #53, #54)
- make the soft-cap compaction id unique per attempt (#53)
- correct fallback model choice, paid-turn cap and turn tracking; own fallback outcomes and retries in the server, not the SSE pump (#54)
- close browser streams on a host drop so the outage banner recovers (#54)
- enforce the spec's 20 MiB per-attachment cap (#26)
- export the extracted event route
- give the BFF a writable chat-files subtree
- give the local STT stack its own port
- keep a new chat when an older session list lands late
- keep a subject's issue ref instead of repeating it
- link a schedule to its chat by title
- pin the memory cap to the new 8 MiB default (#49)
- send a host-valid id, one fill, live labels (#53)
- wire fallback knobs and correct the memory budget (#54, #43)

### Documentation

- close the remaining review follow-ups (#28, #43)
- add cross-session memory architecture (#49)
- add install and run instructions for local and compose (#18)
- compare existing agent-memory solutions
- count the files and images the release actually has (#18)
- document the browser path as the state, server as an escape hatch (#10)
- document the memory store cap for operators (#49)
- document the model selector and the fallback policy
- final 2.5.0 changelog (#18)
- give the tasks and voice documents their own numbers
- how the agent can keep approved memories
- map rename, delete and question-form routes (#5, #16)
- move the subagent note out of the owner-owned architecture page
- name the accepted queued-send delta race (#54)
- name the chat-only surfaces in the parity contract (#50)
- refresh the 2.5.0 changelog (#18)
- say when a Code-created session gets its memory index (#50)
- state the 2.5.0 limits instead of the M1 placeholder list (#5)
- the 2.5.0 changelog (#18)

## [2.2.0] - 2026-11-18

### Added

- wire the inbox and bound the fan-out (#28)

### Changed

- split the bundle by route and gate the budget (#26)
- migrate gates to v0.8.0 auto-baseline semantics (#45)

### Fixed

- close the six open findings from the first UI review; give the idle microphone a surface and close the last UI finding (#27)

## [2.1.0] - 2026-11-18

### Added

- guard the host with a watchdog, dind GC and an artifact warning; install the host guards with --with-guards (#36, #43)
- close the boot-gate hole and bound release retention (#43)

### Changed

- raise the test floor to the merged 1065 (#36, #37, #43)
- give the artifact contract one owner (#43)

### Fixed

- show the expired artifact state and the tunnel-down state honestly (#37, #43)
- bind the session key to the credential so a password change revokes; reject a parent segment or control character in --stack-dir (#43)

### Documentation

- write down the OpenCode upgrade policy and rollback path (#38)

## [2.0.0] - 2026-11-18

### Added

- implement the M1 walking skeleton and the M2 rendering core (#3, #4)
- serve the Code surface behind a ticket exchange; mint Code tickets and report the host status; add the Chat | Code surface switch and the /code page (#11)
- record speech into the composer (#12)
- store documents behind signed URLs on their own origin; list artifacts and open one in a sandboxed frame; carry Artifacts in the app-bar menu; write path from the model to the artifact store; bridge the sandboxed runtime back to the viewer; inline the bridge and name the reset control; land bridge results in an editable draft (#13, #33)
- proxy multi-source search on the BFF; add the grouped search page (#14)
- list MCP servers and skills, and switch a server on and off; show the workspace's MCP servers and skills at /apps (#15)
- run against a remote OpenCode host (#16)
- state a dead OpenCode host instead of failing the page; ship images, a guarded stack and a reversible swap (#20)
- migrate the UI catalogue to Lingui (#30)
- reach the surface switch through an app-bar overflow menu (#33)
- adopt bugfix and minor client releases, pin the major (#34)
- sign in with username and password (#39)
- ship the stack to the VPS behind the host Caddy (#40)

### Changed

- rename the project to OpenChat (#1)
- extend UI-review coverage and parallelize the slow suites (#3, #4, #27)
- cover the Code surface against a stub host; pin the draft clear and the loaded frame (#11)
- keep the BFF env under the length gate; raise the test floor to the merged 740; raise the test floor to 742; record the chat-pattern study and repair the merged lockfile; raise the test floor to 896 (#13, #17, #20, #33)
- cover the surface in a browser and capture it; pin the race guard and raise the ratchet floor (#15)
- drop the reviewer subagent; add version, changelog and image release machinery; drop the remaining role definitions; OpenChat 2.0.0; regenerate the 2.0.0 changelog and raise the test floor (#19, #44)
- toggle the tool card without user-event timing (#29)
- settle the outage banner on the wide bar (#33)
- compare a hostile version by major (#34)
- pin that a wrong username still pays the bcrypt round (#39)
- give the rollback cases room under a loaded workspace; do not build the toolbox image without the dind profile (#40, #44)
- give the bridge caps one owner (#41)
- cap the build cache and ship the artifact tool without dev deps (#44)
- add ratchet gates, GitHub Actions and the UI screenshot harness
- raise the test floor to 960

### Fixed

- address review findings on the analysis scaffold; apply the second re-review findings; align the artifact network prose and the Code host headers (#1)
- close the second review round (#3, #4, #26)
- refuse foreign writes at the Code host gate; tell the truth about the frame and the mobile bar (#11)
- close the review findings on the viewer and the stack; make the bridge notes true and pin the paths they describe (#13, #20)
- pin the client encoding, clear a stale notice, move the toggle; make the action guards load-bearing and the docs true (#15)
- make the 2.0 bump and publish set self-consistent; install the ratchet binary before the release gates run (#19)
- normalise reserved paths, police trust proxy, verify downloads (#20)
- key the throttles on the hop the proxy appended (#31)
- close the review gaps the Code surface carried (#32)
- close the review findings on the remote driver; keep the Code origin's event stream uncompressed too (#40, #41)
- stop an anonymous burst from burning the BFF, and harden the cookie (#42)

### Documentation

- record first desktop and mobile observation pass; record breakpoints and the composer add menu; cut settings down to a self-hosted single-user product; align the integration map with the published client types; verify the OpenCode 2.3 facts and record the V2 scope; correct deliverable status and observation numbering; point to the v1.0 and v2.0 milestones (#1)
- document the Code surface variables in .env.example (#11)
- design the interactive app runtime (#13)
- count the five images the workflow publishes (#19)
- decide the styling layer and record the gate successor (#20)
