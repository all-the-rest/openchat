# 44 — Landing suggestions (MV-05)

Status: wave F9 on issue #81. Suggestion rows/chips below the landing
composer, sourced from recent local chat titles already loaded for the
sidebar. No new endpoint, no account-derived signal, no auto-send.
Spec: `02-information-architecture.md` (Landing surface),
`15-missing-views.md` MV-05, `04-composer.md`, `09-accessibility.md`.
Code: `apps/web/src/pages/LandingSuggestions.tsx` (new),
`apps/web/src/pages/LandingPage.tsx` (wiring + fill state),
`apps/web/src/chat/Composer.tsx` (`fillRequest` prop),
`apps/web/src/components/icons.tsx` (`MessageIcon`).

## Surface map (verified before building)

| Surface | Today (before F9) | Truth found |
| --- | --- | --- |
| Landing composition | `LandingPage`: `ChatHero` (h1 + pitch), optional create `ErrorBanner`, `ConnectionNotice`, `CompletionPickers`, then `FirstRunGate > Composer` (`draftKey=NEW_DRAFT_KEY`, `autoFocus`) inside a 768 px centred column. The page fetched nothing for itself; it called `useSessions()` only for `create` | No suggestions, no search-history surface, and no other suggestion-like component existed anywhere in `apps/web/src` (searched) |
| Session list on landing | `SessionsProvider` wraps the whole protected shell in `App.tsx`, so the landing route already sits inside it and the provider's initial `GET /api/sessions` refresh is in flight/loaded before the landing renders | The list LandingPage legitimately may use was already fetched for the sidebar — deriving suggestions from it needs **no new fetch and no new endpoint** |
| Composer draft state | Internal to `Composer`: `useState` seeded from `readDraft(draftKey)` (`sessionStorage`, key `openchat.draft.new`), every write through `updateValue` (state + `writeDraft`). No controlled value, no setter prop, no ref API; the only external prefill was the message-`edit` prop (shows an "editing" banner and restores the prior draft on cancel — wrong semantics here) | Filling from outside needed a new, explicit mechanism (below); writing `sessionStorage` alone would not be re-read (`Composer` reloads storage only when `draftKey` changes) |
| Focus on fill | `Composer` already re-parks focus + caret after a value change when `caretRef` is set (the dictation-insert path), and `autoFocus` focuses the field on mount | A fill that sets the caret reuses that path for focus; see the pinned semantics below |
| Ordering source truth | Host list order is not recency (the fake host sorts by `created` ascending; live order is host-defined). The sidebar derives recency itself: pinned/search hits sort by `updated` descending, and child chats are grouped under their parent via `groupSessions` | Suggestions reuse both precedents instead of trusting list order |
| Icon set | `components/icons.tsx` had no chat/message glyph (pause, pin, search, tasks/clock, brain, …) | One new decorative glyph (`MessageIcon`, speech bubble), semantically honest for "a recent chat title" |

## Source adjudication (spec 02)

Spec 02/15 allow exactly the local sources: a static suggestion, a recent
local chat, or nothing — never account-memory derivation unless the owner
enables it.

- **Account-derived personalisation: rejected.** No enable flag exists:
  searched `apps/web/src` for personalisation/suggestion toggles — the only
  hits are the Agents settings "Personalization" section (per-agent config
  overrides, unrelated to suggestions) and its description string. There is
  no owner setting that could gate account-derived suggestions, so that
  source is unavailable by construction, not merely unused.
- **Static catalogue: permitted, not chosen.** It is the only source that
  could fill a *fresh* profile, but spec 02 marks the suggestion block
  "absent in a fresh state" and MV-05 makes zero items the valid clean
  state. A static list would also need invented prompt copy in two locales
  for content no spec names. Deferred (below), not faked.
- **Recent-local titles: chosen.** `SessionsProvider` has already loaded
  the list for the sidebar, so this costs no request. Titles are the
  honest text a recent-chat suggestion can offer: tapping one puts that
  chat's title into a *new* draft the owner edits before sending.

Rules (`landingSuggestionTitles`): top-level chats only — the sidebar's
`groupSessions` roots, so subagent children never appear as their own
suggestion (orphan roots, whose parent is absent from the list, count as
top-level exactly as in the sidebar); archived chats excluded (they left
the active lists, MV-04); order by `updated` descending; titles trimmed,
empty/whitespace-only skipped; exact-title duplicates removed (first —
newest — occurrence wins); capped at **3**. Spec 15's singular "the most
recent local session" is generalised to this 0–3 list, which is the count
both spec 02 ("zero to three") and the MV-05 layout (three chips/rows)
already state; the spec wording was aligned in this wave.

## What was built

- **Component** (`LandingSuggestions`, own module beside `LandingPage` so
  the watched entry files stay lean): props are the already-loaded
  `sessions`, an `unavailable` flag (loading **or** failed — rendering
  nothing in both cases: omission-until-known, no skeleton, no empty box,
  no error UI, no console claim beyond the provider's existing handling),
  and `onSelect`. Zero titles → `null`: no container, no landmark, no
  buttons. Real `<button type="button">` items; accessible name from the
  new i18n key `landing.suggestionUse` ("Use suggested message: {title}" /
  "Vorgeschlagene Nachricht verwenden: {title}") contains the visible
  title (label-in-name). `MessageIcon` is decorative (`aria-hidden` via the
  shared `Icon` wrapper). Enter/Space activate natively.
- **Geometry** (spec 15 MV-05, Tailwind `sm` = 640 px): container
  `flex flex-col` below `sm`, `sm:flex-row sm:flex-wrap` above; items
  `h-[52px]` (the `chip-height` token value, same arbitrary-value precedent
  as the 52 px chat header), `rounded-card` (radius-md, 16 px), `px-4`
  (16 px insets), `text-[16px]` muted single-line truncated label
  (`min-w-0 truncate` + `max-w-full`, so a long title can never widen the
  page). Below 640 px items are `w-full` rows with the leading icon;
  at `sm`+ they are auto-width chips in the 768 px landing column. 52 px
  satisfies the ≥44 px target rule on every pointer.
- **Seat**: inside `FirstRunGate`, directly below `Composer`. While the
  first-run card replaces the composer (no selectable model), the
  suggestions are hidden with it — there is no draft to fill.
- **Draft fill** (`Composer` `fillRequest?: { text; nonce } | null`):
  a new nonce replaces the whole draft through the existing `updateValue`
  write path (so `sessionStorage` draft persistence, auto-grow and the
  send-ready state all behave as if typed), sets the caret to the end, and
  focuses the textarea. The post-value caret effect re-parks focus and
  selection after render; the effect also focuses immediately, which
  covers filling with the text the field already holds (no value change,
  no caret effect). Re-rendering with the same nonce is a no-op, so the
  same suggestion can be re-activated after the owner edits the draft.
  **Focus semantics, pinned:** the click/keypress on the suggestion is the
  invoker and moving focus to the textarea is the action's purpose — this
  is deliberate focus placement, not the displaced-only close pattern
  (which governs overlays closing, not an explicit "put this in the
  composer" activation). It never sends: `fillRequest` touches no submit
  path, creates no session, and navigates nowhere.
- **Replace vs append, pinned:** activation *replaces* the current landing
  draft (explicit choice of that text; the draft stays normally editable
  and submittable, and the stored draft is the same one typing would
  write). Appending at the caret was rejected: it would silently splice a
  title into unrelated typed text.
- **i18n**: one new key (`landing.suggestionUse`), en source in
  `i18n/messages/chat.ts`, de translation in the PO catalogue, extracted
  and compiled (1112 messages, parity clean). Session titles themselves
  are user/host data and are never translated (spec 12 non-goal).

## Bundle

Entry chunk (LandingPage is eager first paint): 326,234 → 327,608 bytes
(**+1,374**, including the verifier-round caret fix) after the full web
build; `check-bundle` passes (limit 500,000). The growth is the
suggestions module, the fill effect and one catalogue string in each
locale — no new dependency. (`Composer.tsx` grew 364 → 396 lines, under
the 400-line ratchet ceiling; long-file count unchanged at 0, no ratchet
rule needed.)

## States

| State | Render |
| --- | --- |
| Sessions loading | nothing (omission until known; no layout flash of an empty box) |
| Session list failed | nothing (suggestions are decorative; the sidebar/banner surfaces already own the failure) |
| Fresh profile / no sessions | nothing — no container, landmark or buttons, no error |
| Sessions exist, all titles empty/whitespace | nothing |
| 1–3 usable titles | that many rows/chips, newest first |

## Deferrals

- **Static suggestion catalogue** (fresh-profile starter prompts): needs
  owner-approved prompt copy in en+de; spec 02's fresh-state rule means it
  would also need a deliberate spec change to show items when no local
  chat exists. Until then a fresh profile correctly shows nothing.
- **Account-derived suggestions**: blocked on an owner enable flag/setting
  that does not exist (above); adding one is a settings-surface change,
  not a landing tweak.
- **"Continue in that chat" affordance**: tapping fills a *new* draft by
  design (MV-05); navigating into the existing session remains the
  sidebar's job.
- **Case-insensitive dedup / title-length clamping for the draft**: titles
  are stored trimmed and ≤120 chars by the rename contract on our hosts;
  display truncation is visual only.

## Tests

- Unit (`test/landing-suggestions.test.tsx`, 7 tests): derivation
  (recency order, empty/whitespace skip, archived skip, subagent-child
  skip, dedup, cap-3 with the 4th never rendered); fresh profile renders
  no container/buttons/region; loading and failed lists render nothing;
  1–3 items render in order with the pinned geometry classes
  (`h-[52px]`, `w-full sm:w-auto`, `rounded-card`, `px-4`, column→row
  container); tap fills the textarea **and** the stored landing draft,
  focus lands in the textarea, and the create/send path is never called;
  Enter activates natively, fills, focuses, and the filled draft stays
  editable without sending; refilling with the text the draft already
  holds leaves no stale caret pending (typing stays in order — regression
  test from the wave verifier's M1); accessible names in en and de contain
  the visible title. Existing `drafts` + `composer` suites pass unmodified.
- E2E (`e2e/landing-suggestions.spec.ts`, 2 tests, fake backend):
  at 390 px with touch emulation, rows appear (≤3), the first measures
  ≥52 px high and full-width inside the 16 px insets, no horizontal
  overflow, and a tap fills the composer + focuses it while the URL stays
  on `/` (nothing created/sent); the fresh-profile variant serves
  `GET /api/sessions` as `[]` (the shared fake always seeds chats, so the
  empty list is routed — that response *is* the new-account state) and
  asserts no suggestions container/buttons, no alert, no overflow.
- Gates run: web typecheck via `pnpm run lint` (incl. `lint-i18n`:
  "2 catalogs in parity (1112 messages)", "no literal UI strings"),
  full web build + bundle check (entry delta above), long-file count 0.
