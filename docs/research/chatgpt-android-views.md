# ChatGPT Android App — Views, Mobile Requirements, Completeness

**Status:** 2026-12-15. Owner-supplied `ChatGPT_1.2026.342_APKPure.xapk`.
Evidence: OBS-060 … OBS-062 (manifest metadata, E4), plus the authenticated
web observations OBS-010 … OBS-042 (E1/E2/E3) for rendered layout. The APK
was read at the `AndroidManifest.xml` level only (`aapt dump badging` /
`dump xmltree`): package, version, activities, intent filters, services,
providers and permission *names*. No DEX was decompiled, no string resource,
layout, asset or code was extracted or copied (see C-009). Internal
Compose/navigation destinations inside `MainActivity` are **not** in the
manifest; where a screen is named below only because a deep-link path exists
for it, that is marked E4-path, not E2. UI anatomy for those screens remains
`open` until observed in the running app, per `00-method.md`.

## 1. Which file is the right one?

| File | Verdict |
| --- | --- |
| `uptodown-com.openai.chatgpt.apk.zip` (15 MB) + extracted folder of the same name | **Wrong.** `aapt dump badging`: package `com.uptodown`, versionCode 748 / versionName 7.48, label "Uptodown App Store", permissions include `REQUEST_INSTALL_PACKAGES`, `QUERY_ALL_PACKAGES`, `INSTALL_PACKAGES`. It is the UptoDown store/downloader app itself — the file name means "UptoDown download *for* `com.openai.chatgpt`". Its `libuptodown-native.so` corroborates this. Nothing in it is a ChatGPT view. |
| `ChatGPT_1.2026.342_APKPure.xapk` (150 MB, XAPK v2, 22 entries) | **Right.** `manifest.json` and the base APK agree: package `com.openai.chatgpt`, name "ChatGPT", versionCode 2634224 / versionName 1.2026.342, minSdk 29, targetSdk/compileSdk 37. Split configs: `arm64_v8a` (21 MB), `xxhdpi`, and 17 language configs. Provenance is APKPure, not Google Play — treat the signature as unverified third-party repackaging until checked against Play (out of scope here; the manifest data is used as metadata, never installed or run). |

## 2. App shape (OBS-060, E4)

- **One host activity.** `com.openai.chatgpt.MainActivity` is the launcher
  (`MAIN`/`LAUNCHER`), `singleTop`, `exported`, supports picture-in-picture
  and embedded activities, `windowSoftInputMode=adjustResize` (the composer
  stays above the software keyboard), a broad `configChanges` mask
  (rotation/keyboard/etc. handled without recreation), and an app-shortcuts
  metadata resource. Nearly every screen is a destination inside this one
  activity, reached by in-app navigation or by the deep-link trampoline.
- **26 own activities/aliases, 49 third-party.** Of the 75 activity blocks in
  the manifest, 26 are `com.openai.*`; 49 belong to SDKs (33 Stripe payment
  activities, plus Plaid, Persona identity check, RevenueCat/billing,
  Google sign-in/credentials, Glance widgets). The SDK activities are payment
  and identity plumbing, not ChatGPT views, and are not requirements.
- **Deep-link trampoline.** `ChatGptDeeplinkActivity` (no UI of its own)
  accepts `https://chatgpt.com`, `chat.openai.com`, `chat.com` (+`www.`),
  `app.chatgpt.com`, tracking hosts (`link.`, `click.`, `s.`, `r.`,
  `u.email.openai.com` under `/uni/`), the custom schemes `chatgpt://`,
  `com.openai.chat://` and `codex://` — 112 distinct path patterns in total.
  `FilePreviewActivity` is an *alias* targeting this trampoline.
- **Aliases onto `MainActivity`:** `ImageEditActivity` (`EDIT` `image/*`),
  `TextProcessorActivity` (`PROCESS_TEXT` `text/*`),
  `NotificationTapActivity` (internal). `MainActivity` itself takes
  `SEND`/`SEND_MULTIPLE` for `image/*`, `text/*`, `application/*`, `audio/*`,
  `video/*` — i.e. "share to ChatGPT" from any other app lands in the
  composer. `FilePreviewActivity` handles `VIEW` for `content://`/`file://`
  images, text, JSON/XML/JavaScript/YAML/PDF.
- **Background services that imply screens:** conversation streaming and
  reasoning-progress notification foreground services (a run continues and
  notifies with the app closed), read-aloud playback + pause receiver, a
  voice-mode foreground service, Codex-remote session/agent-voice services,
  an `android.voice_interaction` service plus `ASSIST` proxy and unlock
  activity (the app can act as the system assistant), a device-notification
  listener, widget and pinned-shortcut receivers, and file providers for
  sharing chat files out.

## 3. Views (OBS-061, E4-paths + OBS-010…042 where rendered)

Grouped by deep-link path clusters. "Rendered" = seen in the web UI at a
390 px or desktop viewport (the native app shares the route vocabulary);
"path only" = the destination exists, its layout was not observed — do not
specify layout from the path alone.

| View cluster | Entry points (paths) | Evidence |
| --- | --- | --- |
| Landing / new chat | `/`, `/open-app`, `/c` | rendered (OBS-012/013/019/035) |
| Conversation thread | `/c/…`, `/c2/…`, `/uc/…`, `/gg/v/…`, `/m/…` | rendered (OBS-015…018/028) |
| Shared conversation (read-only) | `/share/…`, `/share/e/…`, `/s/c_…`, `/s/i_…`, `/s/m_…`, `/s/p_…`, `/s/w_…`, `/start/…`, `/cairn/m/invite` | E4-path |
| Voice conversation | `/voice`, `/.*/voice`, `/tooltip`, `AssistantActivity`, `DotsVoiceCallActivity`, `OrbitVoiceCallActivity`, `ASSIST` proxy, voice-interaction service | path + green voice button rendered (OBS-012); call screens not observed |
| Dictation | composer mic button | rendered (OBS-012); depth open |
| Image generation & editing | `/image-gen`, `/images`, `/ask/images/…`, `EDIT`-image alias | path only (OBS-021 open) |
| Drawing / stickers | `/sketch`, `/stickers` | path only |
| Library (generated media/files/apps) | `/library`, `/library/…` | sidebar rendered (OBS-011); page open |
| Canvas-like spaces & presentations | `/space/…`, `/spaces/…`, `/app/spaces/…`, `/presentation/…`, `SpacesShare` activity | path only |
| Custom GPTs | `/g/…`, `/b/…` | path only |
| App/GPT catalogues & skills | `/apps`, `/plugins`, `/skills`, `/discovery-hub`, `/aip/…`, `/gg/v/…` | sidebar rows rendered (OBS-011); pages open (OBS-025) |
| Scheduled tasks & automations | `/scheduled`, `/tasks`, `/scheduled/automation/…`, `/task_onboarding`, `/s/task_…`, `/s/shareauto_…` | rendered (OBS-042) |
| Codex (remote coding agent) | `/codex`, `/codex/pair`, `/codex/remote-next`, `/codex/remote/thread/…`, `codex://threads/…`, `com.openai.chat://codex/open`, `/browser/handoff`, widget + bubble activities | path only; pairing + bubble are distinct mobile surfaces |
| Settings & data controls | `/settings`, `/data-controls` | rendered (OBS-037, subset applies) |
| Account / billing / family | `/subscription`, `/up/…`, `/announcements`, `/trusted-contact/…`, `/parentalcontrols`, `/u18-graduation/…`, `/auth-challenge`, `/feature-interstitial` | path only; not applicable (single-user, spec 01) |
| Auth & onboarding callbacks | `/verification-code` (OTP activity), `/continue-registration`, `…/auth/logout`, `…/ext_callback`, `…/email_verification`, `/qr-login`, `/onepassword/callback`, `/conversation/oauth_redirect`, `WebAuthenticationActivity`, Auth0 callback scheme | path only |
| Approvals / elicitation | `/elicitation`, `/o/approve`, `/dots/approve`, `LinkedElicitationActivity` (own task, auto-removed from recents) | path only; OBS-040/041 show inline equivalents on web |
| Health | `/health`, `HealthConnectRationaleActivity`, `HealthConnectPermissionUsageActivity`, ~40 `health.READ_*` permissions | path only; rationale-before-permission pattern |
| Wallet / Dots assistant | `/dots`, `/wallet/bank/callback`, `WalletVgsCardScanActivity`; ~46 permissions group around health, calendar, contacts, SMS, call log, phone, location, NFC, biometric, billing | path only |
| Verticals | `/finances`, `/football`, `/shopping`, `/products/…`, `/college-plan…`, `/maps/lbe1_…`, `/persimmon/reward` | path only |
| File preview (system VIEW) | alias → trampoline → in-app preview | E4; preview UI not observed (OBS-022 open) |
| Widgets / shortcuts / notifications | widget activities + receivers, app-shortcuts metadata, notification-tap alias, streaming/reasoning notification services | E4 |

What the manifest does **not** prove: the internal back stack, tab bar (if
any), drawer contents on Android, or any layout. The web observations remain
the layout source of truth (OBS-028/035/036). The Android app and the mobile
web app need not be pixel-identical; treat the path list as the *route
vocabulary* and the OBS notes as the *interaction model*.

## 4. Mobile requirements for OpenChat (OBS-028/035/036)

Derived from OBS-028/035/036 (E1/E2, 390×844 + breakpoint sweep), spec 02/09,
FR-33. OpenChat is a PWA, not a native app ("Native mobile apps" are out of
scope, spec 01), so each native capability maps to its web/PWA equivalent —
or is recorded as a deliberate gap in §5.

| ID | Requirement | Acceptance |
| --- | --- | --- |
| R-MOB-01 | ≥1024 px: fixed 340 px sidebar, thread capped at 768 px. 768–1023 px: drawer overlay (OpenChat diverges from the reference here by spec 02). <768 px: sidebar hidden behind a toggle. | No layout jump of the thread column when the drawer opens. |
| R-MOB-02 | <640 px: one column, 16 px side insets, 52 px header (menu, new-chat, centred title menu, overflow), full-width suggestion rows instead of chips. | Header title stays reachable; secondary controls collapse into a labelled overflow (already: `ChatHeaderActions`). |
| R-MOB-03 | <640 px: two-row composer (field, then actions row); multiline composer grows then offers an expanded editor; attachment/tool panel opens above the composer without moving it. | OBS-018/028/035/036 anatomy; send/stop always visible. |
| R-MOB-04 | `adjustResize` analogue: the composer must sit above the on-screen keyboard and the thread must not lose the last message (`h-dvh` + visual-viewport handling). | Manual/device check at 390 px with keyboard open — **not yet asserted in E2E**. |
| R-MOB-05 | Display cutouts: `viewport-fit=cover` + `env(safe-area-inset-*)` padding on header, composer and drawer. | **Missing today** (see §5). |
| R-MOB-06 | Touch targets ≥44×44 px on coarse pointers for *all* primary controls, not only the composer. | **Partially missing** (sidebar/menu rows, §5). |
| R-MOB-07 | No horizontal scroll at 360 px (FR-33); 390 px asserted today, 320 px is a design target only. | Add a 360 px E2E assertion. |
| R-MOB-08 | Reduced motion honoured globally; streaming announced once, not per token; focus restored after overlays (spec 09). | E2E `mobile-reduced-motion.spec.ts` (390×844, reduce) — passes by construction; real-device pass open (OBS-038). |
| R-MOB-09 | Offline: cached shell loads, API fails structured, composer inert with an explanation, drafts survive (local per-session drafts). | SW precache + `OfflineBanner`; `/api/*` never cached (by design — no chat content offline). |
| R-MOB-10 | Installable PWA: standalone display, maskable icons, install hint only after a real `beforeinstallprompt`; deep links `/c/:sessionId/:messageId` highlight the message. | `manifest.webmanifest`, `InstallHint`, `ChatPage` `highlightMessageID`. |
| R-MOB-11 | System integration equivalents: `share_target`, manifest `shortcuts`, Web Push for finished runs/task results, `wakeLock` during a stream. | **All missing today** (§5). |
| R-MOB-12 | Permission rationale pattern (from the HealthConnect activities): explain *why* before any sensor/mic permission prompt; mic is per-use for dictation (FR-34). | Dictation permission errors exist; no generic rationale screen. |

## 5. Feature completeness — OpenChat vs. the reference app

Legend: ✅ implemented · ◐ partial/equivalent · — missing · n/a deliberately
out of scope (spec 01). "Reference" = native app (§3) + web observations.

| Reference surface | OpenChat | Notes |
| --- | --- | --- |
| Landing/new chat, thread, streaming, stop, edit, branch, retry | ✅ | FR-01…06; branch + compaction shipped |
| Two-row mobile composer, add menu, dictation | ✅ / ◐ | Composer + attachments (picker/drag/paste) ✅; add-menu capability rows are OpenCode tools, not the reference catalogue; no in-app camera capture (`accept` only, no `capture`) |
| Sidebar drawer, session list, search | ✅ | Drawer <1024 px; `/search?scope=all` multi-source ✅ |
| Pinned chats, projects, archive | ◐ / — | Model *favourites* exist (different feature). Chat pin/archive **not shipped** (`ChatMenu` ships rename/delete/export/compact only); projects deferred (no API, spec 02), no `/projects` or `/g/…` route |
| Temporary (non-persisted) chat | — | Open question in spec 01; no control rendered (honest absence) |
| Tasks/scheduled (`/tasks`, `/scheduled`) | ✅ | `/tasks` schedules + background jobs; natural-language creation is a form here, not a prompt (deviation, recorded) |
| Library / generated images / files | ◐ | `/artifacts` + image gallery + per-chat files + PDF preview ≈ `/library`; named differently, no `/images` route |
| Image generation, sketch, stickers, image edit (`EDIT`) | ◐ / — | Generated images can appear via the harness and gallery; no image-gen/sketch/sticker surfaces, no edit flow |
| Voice mode (live duplex), voice-call activities, read-aloud | — n/a | Explicitly out of scope (FR-34 note, spec 01). Dictation ✅ (record → transcript → draft, never auto-sent). No read-aloud, no `speechSynthesis`, no wake lock |
| System assistant (`ASSIST`, voice-interaction service), widgets, pinned shortcuts, notification tap | — | No PWA equivalents yet: no manifest `shortcuts`, no `share_target`, no Web Push (SW has no `push` handler), no notification routing |
| Share-to-app (`SEND`/`SEND_MULTIPLE`/`PROCESS_TEXT`), system file `VIEW` | — | Browser file picker covers upload; nothing receives text/images shared *into* OpenChat |
| Deep links (`chatgpt.com` paths, custom schemes) | ◐ | Own routes cover `/c/…`, `/search`, `/settings`, `/tasks`, `/apps`, `/code/…`; unknown paths redirect to `/`. No landing for `/share/…`, `/s/…`, `/g/…` (no public sharing by design) |
| Codex remote (pairing, remote threads, bubble/widget) | ◐ | `/code` embeds this server's OpenCode UI and `/worktrees` exists; no pairing flow, no overlay bubble, no remote-thread concept |
| Apps/plugins/skills catalogue | ◐ | `/apps` = this workspace's MCP servers + skills with status/actions (FR-45); no store/discovery hub (nothing to buy, single user) |
| Settings | ◐ | Language/theme, model/agent defaults, fallback, dictation, server status (`/settings`, `/memory`, `/documents`); no appearance editor, billing, parental controls, trusted contacts (n/a) |
| Health, wallet/Dots, finances, football, shopping, college-plan, spaces/presentations | — n/a | Consumer verticals of the reference; no equivalent need for a single-user OpenCode workspace. The permission *surface* (≈90 permissions incl. health, SMS, NFC, location) must not be copied — OpenChat requests mic (dictation) and files only |
| Auth/onboarding deep links (OTP, QR login, continuations) | ◐ | Own session login + first-run provider gate; no email/OTP links by design |
| Approvals (elicitation, `/o/approve`) | ✅ (own form) | `PermissionCard` (`alertdialog`, focus restore) + `FormCard` round-trip to OpenCode; shape is ours, not the reference's |
| Offline app shell | ✅ (beyond reference evidence) | Precached shell, structured offline API errors; chat content deliberately not cached |
| Mobile polish details | ◐ | **Gaps:** (1) no `viewport-fit=cover`/safe-area insets anywhere; (2) 44 px targets enforced only in the composer — sidebar rows (`py-1.5`, ≈32 px) and app-bar menu items stay below 44 px on coarse pointers; (3) only 390 px is E2E-asserted, FR-33's 360 px is not; (4) keyboard-above-composer (R-MOB-04) unverified on a device; (5) no axe scans and OBS-038 still open, so no WCAG 2.2 AA claim (doc 36) |

The view-by-view Soll/Ist gap analysis with layout descriptions is in
[`../clean-room/06-missing-views.md`](../clean-room/06-missing-views.md);
buildable requirements for the gaps are MV-01 … MV-09 in
[`../spec/15-missing-views.md`](../spec/15-missing-views.md).

**Bottom line.** For the v1 scope OpenChat itself defines (chat core,
streaming, tools/permissions, artifacts, tasks, search, settings, dictation,
PWA install/offline), mobile is functionally complete at the 390 px form
factor with tests. The honest mobile debt is concentrated in *system
integration* (share target, shortcuts, push, safe areas, uniform 44 px
targets, 360 px/keyboard device passes) — none of which the web reference
observations (OBS-028/035) could have specified, because they are native-app
capabilities. The reference's consumer verticals and permission surface are
out of scope, not missing features.

## 6. Open questions

- `OPEN:` Layout/back-stack of the native app's internal destinations
  (voice call, image generation, library, catalogues, Codex pairing) —
  needs an observer pass in the running Android app (OBS-020…026 remain open
  for the web equivalents).
- `OPEN:` Is a `/library`-named route wanted, or is `/artifacts` the final
  vocabulary? (Cosmetic; affects deep-link expectations only.)
- `OPEN:` Pin/archive for sessions (spec 02 lists them for v1) — currently
  not shipped; decide API support before building UI.
- `OPEN:` Web Push + `share_target` priority — the two PWA features that
  close the largest native-parity gaps for a phone-first owner.
