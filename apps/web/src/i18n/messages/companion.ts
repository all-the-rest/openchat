/**
 * Companion surface (#69). Explicit ids match the flat `t("key")` API; German
 * text lives in `src/locales/de/messages.po`. Wave-2 copy names only effects
 * the wave-1 backend actually performs — see docs/implementation/55.
 */
import { msg } from "@lingui/core/macro"

export const companion = {
  "companion.name": msg({ id: "companion.name", message: "Companion" }),
  "companion.entry.label": msg({ id: "companion.entry.label", message: "Open Companion" }),
  "companion.entry.listLabel": msg({ id: "companion.entry.listLabel", message: "Companions" }),
  "companion.entry.navLabel": msg({
    id: "companion.entry.navLabel",
    message: "Companion navigation",
  }),
  "companion.entry.loading": msg({
    id: "companion.entry.loading",
    message: "Loading Companions…",
  }),
  "companion.entry.loadFailed": msg({
    id: "companion.entry.loadFailed",
    message: "Companions could not be loaded.",
  }),
  "companion.entry.retry": msg({ id: "companion.entry.retry", message: "Retry" }),
  "companion.entry.new": msg({ id: "companion.entry.new", message: "New Companion" }),
  "companion.entry.capHint": msg({
    id: "companion.entry.capHint",
    message: "Companion limit reached. Remove one to create another.",
  }),
  "companion.entry.profile": msg({
    id: "companion.entry.profile",
    message: "Companion options for {name}",
  }),

  "companion.status.active": msg({ id: "companion.status.active", message: "Active" }),
  "companion.status.paused": msg({ id: "companion.status.paused", message: "Paused" }),
  "companion.status.waiting": msg({
    id: "companion.status.waiting",
    message: "Waiting for you",
  }),

  "companion.create.title": msg({ id: "companion.create.title", message: "New Companion" }),
  "companion.create.nameLabel": msg({ id: "companion.create.nameLabel", message: "Name" }),
  "companion.create.namePlaceholder": msg({
    id: "companion.create.namePlaceholder",
    message: "Companion name",
  }),
  "companion.create.nameRequired": msg({
    id: "companion.create.nameRequired",
    message: "Enter a name.",
  }),
  "companion.create.nameTooLong": msg({
    id: "companion.create.nameTooLong",
    message: "The name is too long (max. 80 characters).",
  }),
  "companion.create.agentLabel": msg({
    id: "companion.create.agentLabel",
    message: "Agent (optional)",
  }),
  "companion.create.agentDefault": msg({
    id: "companion.create.agentDefault",
    message: "Host default",
  }),
  "companion.create.agentLoading": msg({
    id: "companion.create.agentLoading",
    message: "Loading agents…",
  }),
  "companion.create.agentFailed": msg({
    id: "companion.create.agentFailed",
    message: "Agents could not be loaded; the host default will be used.",
  }),
  "companion.create.submit": msg({
    id: "companion.create.submit",
    message: "Create Companion",
  }),
  "companion.create.submitting": msg({
    id: "companion.create.submitting",
    message: "Creating…",
  }),
  "companion.create.cancel": msg({ id: "companion.create.cancel", message: "Cancel" }),
  "companion.create.failed": msg({
    id: "companion.create.failed",
    message: "The Companion could not be created. Nothing was added.",
  }),
  "companion.create.limitReached": msg({
    id: "companion.create.limitReached",
    message: "Companion limit reached. Remove one before creating another.",
  }),

  "companion.onboarding.cardTitle": msg({
    id: "companion.onboarding.cardTitle",
    message: "Meet your Companion",
  }),
  "companion.onboarding.cardBody": msg({
    id: "companion.onboarding.cardBody",
    message: "An always-on helper with one long-lived conversation. Set it up in a few skippable steps.",
  }),
  "companion.onboarding.start": msg({
    id: "companion.onboarding.start",
    message: "Get started",
  }),
  "companion.onboarding.title": msg({
    id: "companion.onboarding.title",
    message: "Set up your Companion",
  }),
  "companion.onboarding.step": msg({
    id: "companion.onboarding.step",
    message: "Step {current} of {total}",
  }),
  "companion.onboarding.intro.title": msg({
    id: "companion.onboarding.intro.title",
    message: "An always-on helper",
  }),
  "companion.onboarding.intro.body": msg({
    id: "companion.onboarding.intro.body",
    message: "Your Companion keeps one conversation across visits and works between chats. Nothing is sent until you write to it.",
  }),
  "companion.onboarding.name.title": msg({
    id: "companion.onboarding.name.title",
    message: "Name your Companion",
  }),
  "companion.onboarding.name.body": msg({
    id: "companion.onboarding.name.body",
    message: "This name appears in the sidebar, the header and Activity.",
  }),
  "companion.onboarding.name.placeholder": msg({
    id: "companion.onboarding.name.placeholder",
    message: "Companion",
  }),
  "companion.onboarding.appearance.note": msg({
    id: "companion.onboarding.appearance.note",
    message: "The default pet is kept. You can change it later from the profile.",
  }),
  "companion.onboarding.apps.title": msg({
    id: "companion.onboarding.apps.title",
    message: "Connect apps (optional)",
  }),
  "companion.onboarding.apps.body": msg({
    id: "companion.onboarding.apps.body",
    message: "Apps and MCP servers extend what your Companion can do. You can connect them any time on the Apps page.",
  }),
  "companion.onboarding.apps.open": msg({
    id: "companion.onboarding.apps.open",
    message: "Open Apps",
  }),
  "companion.onboarding.finish.title": msg({
    id: "companion.onboarding.finish.title",
    message: "Ready to chat",
  }),
  "companion.onboarding.finish.body": msg({
    id: "companion.onboarding.finish.body",
    message: "Your Companion starts with one long-lived conversation. You can change its pet later from the profile.",
  }),
  "companion.onboarding.finish.named": msg({
    id: "companion.onboarding.finish.named",
    message: "Your Companion will be called {name}.",
  }),
  "companion.onboarding.create": msg({
    id: "companion.onboarding.create",
    message: "Start chatting",
  }),
  "companion.onboarding.creating": msg({
    id: "companion.onboarding.creating",
    message: "Starting…",
  }),
  "companion.onboarding.createFailed": msg({
    id: "companion.onboarding.createFailed",
    message: "The Companion could not be created. Nothing was added.",
  }),
  "companion.onboarding.skip": msg({ id: "companion.onboarding.skip", message: "Skip" }),
  "companion.onboarding.skipSetup": msg({
    id: "companion.onboarding.skipSetup",
    message: "Skip setup",
  }),
  "companion.onboarding.next": msg({ id: "companion.onboarding.next", message: "Continue" }),
  "companion.onboarding.back": msg({ id: "companion.onboarding.back", message: "Back" }),
  "companion.onboarding.close": msg({ id: "companion.onboarding.close", message: "Close" }),

  "companion.profile.title": msg({
    id: "companion.profile.title",
    message: "Companion profile",
  }),
  "companion.profile.conversation": msg({
    id: "companion.profile.conversation",
    message: "Conversation: {name}",
  }),
  "companion.profile.petTile": msg({
    id: "companion.profile.petTile",
    message: "Change pet",
  }),
  "companion.profile.paused": msg({ id: "companion.profile.paused", message: "Paused" }),
  "companion.profile.frozen": msg({ id: "companion.profile.frozen", message: "Frozen" }),
  "companion.profile.pause": msg({ id: "companion.profile.pause", message: "Pause {name}" }),
  "companion.profile.resume": msg({ id: "companion.profile.resume", message: "Resume {name}" }),
  "companion.profile.freeze": msg({ id: "companion.profile.freeze", message: "Freeze {name}" }),
  "companion.profile.unfreeze": msg({
    id: "companion.profile.unfreeze",
    message: "Unfreeze {name}",
  }),
  "companion.profile.delete": msg({ id: "companion.profile.delete", message: "Delete {name}" }),
  "companion.profile.working": msg({ id: "companion.profile.working", message: "Working…" }),
  "companion.profile.actionFailed": msg({
    id: "companion.profile.actionFailed",
    message: "The action failed. Nothing changed.",
  }),
  "companion.profile.close": msg({ id: "companion.profile.close", message: "Close" }),

  "companion.header.profile": msg({
    id: "companion.header.profile",
    message: "Open Companion profile",
  }),
  "companion.customise.title": msg({
    id: "companion.customise.title",
    message: "Customise companion",
  }),
  "companion.header.call": msg({ id: "companion.header.call", message: "Call Companion" }),
  "companion.header.activity": msg({
    id: "companion.header.activity",
    message: "Companion activity",
  }),
  "companion.header.more": msg({
    id: "companion.header.more",
    message: "More Companion actions",
  }),
  "companion.header.menuLabel": msg({
    id: "companion.header.menuLabel",
    message: "Companion actions",
  }),
  "companion.header.callUnavailable": msg({
    id: "companion.header.callUnavailable",
    message: "Calling is not available yet: the host offers no call backend.",
  }),
  "companion.header.activityUnavailable": msg({
    id: "companion.header.activityUnavailable",
    message: "Activity is unavailable: the host did not provide activity data.",
  }),
  "companion.header.activityLoading": msg({
    id: "companion.header.activityLoading",
    message: "Activity is loading…",
  }),
  "companion.activity.title": msg({
    id: "companion.activity.title",
    message: "Activity",
  }),
  "companion.activity.scoped": msg({
    id: "companion.activity.scoped",
    message: "Activity for {name}.",
  }),
  "companion.activity.workspace": msg({
    id: "companion.activity.workspace",
    message: "No activity belongs to {name}; showing all workspace activity.",
  }),
  "companion.activity.close": msg({
    id: "companion.activity.close",
    message: "Close activity",
  }),
  "companion.header.browser": msg({
    id: "companion.header.browser",
    message: "{name}'s browser",
  }),
  "companion.header.browserUnavailable": msg({
    id: "companion.header.browserUnavailable",
    message: "The browser view is not available yet: the host offers no browser pane.",
  }),
  "companion.header.channel": msg({
    id: "companion.header.channel",
    message: "Contact through a channel",
  }),
  "companion.header.channelUnavailable": msg({
    id: "companion.header.channelUnavailable",
    message: "Channel contact is not available in this version.",
  }),

  "companion.delete.title": msg({
    id: "companion.delete.title",
    message: "Delete companion?",
  }),
  "companion.delete.body": msg({
    id: "companion.delete.body",
    message: "This deletes the Companion conversation and its record. Own notes are not deleted yet. External changes already made are not undone.",
  }),
  "companion.delete.automations": msg({
    id: "companion.delete.automations",
    message: "{count, plural, one {# frozen automation stays in place.} other {# frozen automations stay in place.}}",
  }),
  "companion.delete.cancel": msg({ id: "companion.delete.cancel", message: "Cancel" }),
  "companion.delete.confirm": msg({
    id: "companion.delete.confirm",
    message: "Delete Companion",
  }),
  "companion.delete.failed": msg({
    id: "companion.delete.failed",
    message: "The Companion could not be deleted. Nothing changed.",
  }),

  "companion.page.loading": msg({
    id: "companion.page.loading",
    message: "Loading Companion…",
  }),
  "companion.page.loadFailed": msg({
    id: "companion.page.loadFailed",
    message: "The Companion could not be loaded.",
  }),
  "companion.page.notFound": msg({
    id: "companion.page.notFound",
    message: "Companion not found",
  }),
  "companion.page.notFoundBody": msg({
    id: "companion.page.notFoundBody",
    message: "This Companion does not exist or was deleted.",
  }),
  "companion.page.backHome": msg({
    id: "companion.page.backHome",
    message: "Start a new chat",
  }),
} as const
