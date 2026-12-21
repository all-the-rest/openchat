# 16 — Design principles

OpenChat should make it easy to start a thought, follow a long answer and
return to unfinished work. When deciding where a new feature belongs, start
with what the person is doing and what the feature affects. Give it the
smallest space that makes both its purpose and its consequences clear.

**Scope.** These principles cover the shell and navigation; conversation and
composition; menus, popovers and overlays; settings and administration;
agent surfaces; responsive behaviour across desktop and mobile; feedback,
states and affordances; content, density and typography; and accessibility
and motion. They guide
design reviews, not feature commitments, exact layouts or implementation.
The detailed specifications for [information architecture](02-information-architecture.md),
[composition](04-composer.md), [visual design](08-design-tokens.md),
[accessibility](09-accessibility.md) and [interactive content](14-interactive-patterns.md)
take precedence.

**Evidence basis.** Observations OBS-063 through OBS-076 cover the reference
on desktop and at 390 × 844. The 28 raw captures live in `references/raw/`
(gitignored). Evidence identifies the pattern behind each recommendation.
The rationale and proposed safeguards are OpenChat design decisions. Still
images do not establish focus behaviour, motion or the outcome of an action.

## 1. Shell and navigation

**Keep the work in the centre.** Give navigation a stable edge and the
current task the main column.

- **Why:** People can look for another conversation without losing their
  place in the one they are reading.
- **How it shows:** On desktop, keep search and creation near the top of a
  collapsible sidebar and the profile at its foot. Above the scrolling history,
  the reference groups an app identity and mode row with shortcuts to
  workspaces, integrations and further utilities. The desktop and mobile
  home captures show a temporary conversation control at the top right;
  OBS-064 separately records an entry at the foot of the sidebar.
  Centre the thread in the remaining space, not across the whole window.
- **Evidence:** OBS-063 (desktop home), OBS-064, OBS-066, OBS-071 (mobile home).

**Organise history by how people return.** Distinguish deliberate shortcuts,
work grouped by purpose and chronological recall.

- **Why:** A frequently used thread should not become harder to reach every
  time a new conversation starts.
- **How it shows:** Give saved favourites, project groups and recent activity
  collapsible sections. Put group actions on headings and item actions on
  rows. Mark just one current destination, even when a row also has focus.
- **Evidence:** OBS-063, OBS-064.

## 2. Conversation and composer

**Start with a place to write.** Treat the empty conversation as the first
step of the same exchange, not a separate dashboard.

- **Why:** Someone with a question can type immediately; someone without one
  can explore a small number of suggestions.
- **How it shows:** On a wide landing page, centre a short heading and the
  composer together. Keep optional suggestions visually secondary. Once
  turns exist, give that space to the transcript and keep input at the foot.
- **Evidence:** OBS-063, OBS-066, OBS-071.

**Give answers room to read.** Keep one chronological column and distinguish
the speakers without repeating a large heading at every turn.

- **Why:** A reader can find the question that prompted a long answer while
  still reading the answer as a continuous document.
- **How it shows:** Offset the owner's text on a distinct surface. Let a
  standard answer use the thread width, with prose capped at the measure
  in [spec 08](08-design-tokens.md#typography). Keep lists and tables in
  sequence with the prose and place response actions after the answer.
- **Evidence:** OBS-066, OBS-072.

**Keep the next turn configurable in place.** Put choices that affect the
next submission beside the draft.

- **Why:** Changing the effort for one question should not require a detour
  through preferences or suggest that previous answers will change.
- **How it shows:** Summarise the current choice in the composer. Reveal
  supported models and discrete effort choices on demand. Keep the text
  visible and editable after dismissal; selection alone never submits it.
- **Evidence:** OBS-065, OBS-071.

**Make sending unmistakable.** Give the draft one primary send action.

- **Why:** The owner should know at a glance whether the draft is ready
  and which action will submit it rather than add to it.
- **How it shows:** While idle, OpenChat enables Send only when the draft
  can be sent. During a run, the same trailing slot holds an enabled Stop
  button even with an empty draft ([spec 04](04-composer.md#elements)).
  Use icon-only buttons with
  accessible names for secondary inputs such as attachments.
- **Evidence:** OBS-066, OBS-071, OBS-075, OBS-076.

## 3. Menus, popovers and overlays

**Let placement explain scope.** Attach an action to the smallest object it
affects.

- **Why:** Copying one block and copying a whole answer are different tasks.
  Proximity makes that distinction clear before a person acts.
- **How it shows:** Give each code block a header with the language, a line
  wrapping toggle and a control to copy just that block. Put common response
  actions below the turn and thread actions in the page header. Reserve the
  turn menu for metadata and less frequent paths such as branching.
- **Evidence:** OBS-066, OBS-067, OBS-072.

**Match the interruption to the decision.** Use an anchored popover for a
quick choice and a dedicated view for a collection worth exploring.

- **Why:** A small adjustment needs its original context; browsing and
  comparing many items needs space.
- **How it shows:** Keep a picker beside its trigger without moving the
  transcript. Allow outside dismissal. Give a catalogue its own search,
  categories and results. Escape should back out one layer, not abandon
  the conversation or the settings task that led there.
- **Evidence:** OBS-065, OBS-067, OBS-070.

## 4. Settings and administration

**Give administration its own map.** Provide a searchable index of related
decisions and a clear way back to the app.

- **Why:** Someone who knows a setting by name and someone who only knows
  its subject need different ways to find the same destination.
- **How it shows:** Group destinations by concern, such as identity, app
  behaviour, privacy and integrations. Use plain group headings, highlight
  the active entry and give each detail page a self-contained title.
- **Evidence:** OBS-068, OBS-073, OBS-074.

**Fit the control to the question.** Keep a predictable reading order while
varying the layout to suit the decision.

- **Why:** People can scan routine preferences quickly and still compare
  choices whose appearance or exact value matters.
- **How it shows:** Lead with a label and brief explanation, then show the
  current value. Use switches for binary choices. For a few mutually exclusive
  options, use segmented filter chips or radio buttons; for many, use a
  dropdown select. Use a secondary button to open management details. Show
  appearance previews, illustrated companion choices and shortcut keys
  grouped by task.
- **Evidence:** OBS-074, OBS-076.

**Separate discovery from management.** Distinguish what could be added
from what already has access.

- **Why:** Browsing available integrations should never be mistaken for
  reviewing or granting permissions.
- **How it shows:** Give connected items a searchable list with a short
  purpose and current access level. In the separate catalogue, keep tabs
  and filters above grouped results. Match each row's action to its state:
  offer to add an available integration or manage a connected one.
  When setup is a prerequisite, explain it before offering the first step.
- **Evidence:** OBS-069, OBS-070, OBS-074.

**Make consequences readable before commitment.** Explain the reach of a
permission or data operation at the point of choice.

- **Why:** A default can affect many future actions. A permanent removal
  can look deceptively similar to moving something out of sight.
- **How it shows:** Separate general rules from individual exceptions.
  Describe what will change, distinguish reversible actions from deletion
  in words and appearance, and confirm irreversible changes explicitly.
- **Evidence:** OBS-069, OBS-074.

## 5. Agent surfaces

**Give an ongoing agent a stable destination.** In OpenChat, returning to
the Companion is distinct from selecting an agent for an ordinary chat.

- **Why:** The owner needs to know which conversation will retain context
  and which agent a control will affect.
- **How it shows:** When available, give the Companion a persistent sidebar
  entry and repeat its identity in the header. Group agent-wide controls
  in that header. Retain the familiar transcript and bottom composer.
- **Evidence:** OBS-063, OBS-075, OBS-076.

**Keep outcomes tied to the exchange.** Make it possible to inspect what
the agent produced and respond to the specific turn.

- **Why:** A long-running exchange can contain several tasks. A detached
  result leaves the owner guessing which request it answers.
- **How it shows:** Keep both speakers identifiable in a sequence of
  bubbles. Use time separators to mark when groups of messages occurred.
  Place replies and reactions beside their turns. Link sources
  and drafts from the relevant response. In OpenChat, distinguish preparation
  from completed external action.
- **Evidence:** OBS-075, OBS-076.

## 6. Responsive and mobile

**Change the container, keep the map.** On narrow screens, show one main
task at a time without inventing a second navigation hierarchy.

- **Why:** Familiar groupings let people move between devices without
  relearning where a conversation or preference lives.
- **How it shows:** At 390 × 844, the reference defaults to a single full-width
  column for settings detail. The index is available only as a drawer.
  Both it and the app sidebar cover part of the screen, leaving a dimmed
  strip of the current view visible. Dismiss the drawer on navigation.
- **Decision:** Below 640 px, use overlay drawers for the app
  sidebar and settings index, and a full-screen sheet for the right rail.
  Leave a 48 px dimmed strip unless that would leave less than 288 px of
  drawer content width after padding; then use the full viewport width.
  Trap focus in the open drawer or sheet. Back or Escape dismisses it
  without leaving the underlying page and returns focus to the opener.
  A dimmed strip keeps the current page in view during navigation, but
  would take space away from reading or editing in the right rail.
- **Evidence:** OBS-071, OBS-073, OBS-076.

**Reflow before shrinking.** Protect writing space, legible text and touch
targets when width runs out.

- **Why:** A long title or wide table should not push the primary action
  off screen or force the reader to pan through every paragraph.
- **How it shows:** Shorten the header title before crowding its controls.
  Put composer actions below the field. Wrap setting descriptions beneath
  their labels. Confine sideways scrolling to the wide object itself.
- **Evidence:** OBS-071, OBS-072, OBS-076.

## 7. Feedback, states and affordances

**Distinguish waiting, absence and failure.** Describe the state of the
affected region and give the person a useful next step.

- **Why:** An empty collection, an unfinished request and a failed lookup
  call for different responses. Confusing them can suggest data loss.
- **How it shows:** Reserve row space while history loads. Offer creation
  for an empty collection where useful. In OpenChat, also explain what
  belongs there. Following [spec 02](02-information-architecture.md#empty-and-error-states),
  keep navigation intact on failure and place a retry beside a diagnostics
  link. When offline, identify the state and show cached content if available.
- **Evidence:** OBS-069, OBS-071, OBS-074.

**Show the current choice at rest.** Make selection persistent and distinct
from transient feedback.

- **Why:** People should not have to reopen a picker or move the pointer
  away to check what is active.
- **How it shows:** Repeat a selected value on its trigger. Mark an active
  preview with an outline or check and a selected destination with a row
  highlight. Keep keyboard focus distinguishable from either.
- **Evidence:** OBS-065, OBS-068, OBS-074.

## 8. Content, density and typography

**Use density to distinguish finding from reading.** Spend vertical space
where people interpret content and conserve it where they scan.

- **Why:** A compact history helps recognition, but the same rhythm makes
  a long response or privacy explanation hard to follow.
- **How it shows:** Use short single-line history rows, wider gaps between
  groups and generous line spacing for prose. Let essential explanations
  wrap rather than fade. OpenChat caps long-form assistant prose at 72
  characters per line ([spec 08](08-design-tokens.md#typography)), a narrower
  measure than the reference's desktop answers.
- **Evidence:** OBS-064, OBS-066, OBS-074, OBS-076.

**Use emphasis sparingly.** Establish hierarchy with alignment, spacing
and type weight before introducing another container.

- **Why:** When every section has a border and a strong accent, genuine
  actions and warnings become harder to spot.
- **How it shows:** Set a clear page title above smaller section headings.
  Pair readable secondary text with stronger labels. Use fine dividers
  between repeated rows and a distinct surface for self-contained content.
- **Evidence:** OBS-066, OBS-068, OBS-074.

## 9. Accessibility and motion

**Provide a path without hover.** Make compact controls discoverable and
operable by keyboard, touch and assistive technology.

- **Why:** A contextual action saves space only if everyone can reach it.
- **How it shows:** Give each icon action a meaningful name, reveal row
  actions on focus as well as hover and provide a touch alternative. Keep
  focus visible, contain it in modal drawers and return it to the trigger
  on keyboard dismissal. Keep primary touch targets at least 44 × 44 px.
- **Evidence:** OBS-064, OBS-067, OBS-071, OBS-075.

**Keep the reading position under user control.** Make every change of
state understandable without animation.

- **Why:** Movement can disorient someone comparing earlier turns or
  following a long answer. A transition should never carry the only cue.
- **How it shows:** Keep the selected entry marked in the drawer and the
  detail heading visible in the pane behind it. Respect reduced motion
  with instant transitions and scrolling.
  Pause automatic following when the reader moves up the transcript.
- **Evidence:** OBS-066, OBS-071, OBS-073 (layout context; motion policy
  follows OpenChat's accessibility specification).

## Design checklist

- **Do** identify the primary task and point to the way back.
- **Do** check which object each action affects before placing it.
- **Do** compare empty, loading, populated, failed and offline states side by side.
- **Do** test at 390 × 844 with longer translations, zoom and touch input.
- **Do** complete the task by keyboard with reduced motion enabled.
- **Don't** give a one-turn choice the appearance of a permanent preference.
- **Don't** let a menu dismissal erase a draft or lose the reading position.
- **Don't** imply that an available integration is connected or a draft was sent.
- **Don't** hide consequences behind colour, hover or truncated text.
- **Don't** shrink the entire screen to accommodate one oversized object.
