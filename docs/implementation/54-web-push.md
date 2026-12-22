# 54 — Web Push notifications (#76)

Status: implemented on branch `feat/76-web-push` (uncommitted when this page was
written). Owner decisions: issue #76 comment of 2026-12-17; UX states in the
2026-12-16 comment. Spec: `docs/spec/07-settings-auth.md`, `09-accessibility.md`,
`12-i18n.md`; PWA shell: `docs/implementation/49-share-target.md`.

## What is delivered

An installed PWA (or a backgrounded tab) can receive a notification when a chat
turn finishes or fails, an automation run finishes or fails, or an agent asks
for permission. Opt-in lives at `/settings/notifications`. Push is off by
default, never prompts on page load, and the browser permission dialog appears
only after the master switch is clicked.

## Host setup (operator-owned, one time)

1. On the **host**, generate one VAPID pair and keep it across restarts:

   ```sh
   npx --yes web-push generate-vapid-keys
   ```

2. Set `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` and `VAPID_SUBJECT` in the host
   `.env` (`VAPID_SUBJECT` is a `mailto:` address or an `https:` URL). All three
   or none: a half-configured pair refuses boot in every mode, and no value is
   ever written to a log. There is no auto-generation — an ephemeral key would
   silently invalidate every subscription on each restart.
3. `compose.dev.yaml` forwards the trio to the BFF. The workspace `chats` volume is
   writable, so the subscription store survives container restarts.
4. The public key is returned by authenticated `GET /api/push/vapid-public-key`.
   The private key stays on the host and is used only by the BFF sender.

**Rotation:** replacing the pair invalidates every browser subscription.
Browsers must opt in again; announce a maintenance window rather than rotating
silently. Leaving all three empty disables the feature honestly — the settings
page explains that the host has no push configuration.

## Architecture

| Layer | File | Responsibility |
| --- | --- | --- |
| Contracts | `packages/contracts/src/push.ts` | `PushKind`, minimal payload, zod request shapes, preference defaults |
| Config | `apps/server/src/env-vapid.ts` | paired VAPID validation; no generation, no logging |
| Store | `apps/server/src/push-store.ts` | 0600 atomic `subscriptions.json` under `chats/.push`, per-user dedupe, cap 20, timestamps, preferences |
| Routes | `apps/server/src/push-routes.ts` | VAPID key, subscribe/unsubscribe, preference read/write; auth guard + JSON error vocabulary |
| Sender | `apps/server/src/push-sender.ts` | `web-push` wrapper, TTL 60 s, `topic` = collapse tag, fake/noop injectable senders |
| Notifier | `apps/server/src/push-notifier.ts` | maps the merged BFF event stream to triggers, gates by preferences, dedupes by id, prunes 404/410 |
| Service worker | `apps/web/public/sw.js` | `push` handler with localized generic titles, `notificationclick` focus/open, no push caching |
| Web | `apps/web/src/push/client.ts`, `apps/web/src/settings/NotificationsSettings.tsx` | injectable browser/BFF seams and the four switch states |

The notifier subscribes to the same server-owned stream the SSE route forwards,
so a turn that settles after the last tab closes still notifies. A dropped host
stream reconnects; event ids are deduped with a bounded set. Subscriptions are
owned by the authenticated principal (`c.get("user")`) and carry a `userId`
field now so account mapping in #94 needs no data migration.

## Privacy limits

The push payload has exactly three fields: `kind`, `url`, `tag`. It never
contains prompt text, assistant output, tool bodies, chat/automation titles,
permission details, secrets or account email. Titles are rendered inside the
service worker from the catalog (`push.title.*`, injected at build time) using
the worker's own locale. URLs are reduced to same-origin paths; any absolute or
unsafe path collapses to `/`. The `tag` is a bounded SHA-256-derived collapse
id, not a title. Push data is never written to the precache or any cache.

## Triggers and preferences

| Event | Kind | Path | Category |
| --- | --- | --- | --- |
| `session.execution.succeeded` | `turn.finished` | `/c/:sessionID` | turns |
| `session.execution.failed` (not retried) | `turn.failed` | `/c/:sessionID` | turns |
| `automation.run.finished` | `automation.finished` / `automation.failed` by outcome | `/tasks` | automations |
| `permission.asked` | `permission.requested` | `/c/:sessionID` | permissions |

The master toggle and the three category switches are stored server-side via
`GET`/`PUT /api/push/preferences`. A failed retry is suppressed by the existing
fallback observer, so a turn that is retried does not notify twice. Automation
runs are deduped by `automationId` + run number; permission requests by request
id.

## Settings states

No prompt on load. Clicking `off → on` requests permission, shows a disabled
`aria-busy` switch while pending, then subscribes. `denied` keeps the switch off
and explains how to change site settings. A subscribe/VAPID failure reverts to
the prior state and shows Retry (which repeats the failed action, not just a
reload). Unsupported browsers (no secure context, service worker, Push API or
Notification) show a plain explanation and no switch. All strings are in the
`en`/`de` catalogs; switch rows expose `role="switch"`, `aria-checked` and one
accessible name each.

## Tests

- Server: `test/env-vapid.test.ts`, `push-store.test.ts`, `push-sender.test.ts`,
  `push-notifier.test.ts`, `push-routes.test.ts` (auth, validation, idempotency,
  preferences, 404/410 pruning, dedupe, payload key assertions).
- Web: `test/notifications-settings.test.tsx`, `push-client.test.ts`,
  `service-worker.test.ts` (listener registration, generic titles, tag/path,
  focus/navigate, no cache writes).
- E2E: `e2e/notifications.spec.ts` stubs browser push APIs and checks the
  settings states at 390 px and 1280 px; `POST /api/__fake/push-trigger` plus
  `GET /api/__fake/push-sends` drive each kind through the fake sender without
  a network. The existing PWA spec (`pwa.spec.ts`) keeps its versioned-precache
  contract; the build injects catalog titles into `sw.js` alongside `VERSION`
  and `PRECACHE`.

## Owner-run remainder

A true closed-app delivery smoke (install the PWA on the HTTPS VPS, background
or close it, trigger a turn and confirm the OS notification and click-through)
is deliberately **not** automated. It needs #66's public HTTPS host and a real
push service; CI uses the fake sender and never touches the network. The
operator should also verify that VAPID keys survive a restart and that a
rotated pair is followed by an explicit resubscribe.
