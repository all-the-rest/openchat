/**
 * `/memory` owner-override page.
 *
 * Explicit ids keep the public `t("key")` API stable; the German text lives in
 * `src/locales/de/messages.po`.
 */
import { msg } from "@lingui/core/macro"

export const memory = {
  "nav.memory": msg({ id: "nav.memory", message: "Memory" }),
  "memory.title": msg({ id: "memory.title", message: "Memory" }),
  "memory.description": msg({
    id: "memory.description",
    message: "Facts the agent remembers about you. You have the final say.",
  }),
  "memory.loading": msg({ id: "memory.loading", message: "Loading memory…" }),
  "memory.loadFailed": msg({ id: "memory.loadFailed", message: "Memory could not be loaded." }),
  "memory.retry": msg({ id: "memory.retry", message: "Retry" }),
  "memory.empty": msg({ id: "memory.empty", message: "No memory facts yet." }),

  "memory.auditHeading": msg({ id: "memory.auditHeading", message: "Audit" }),
  "memory.export": msg({ id: "memory.export", message: "Export JSON" }),
  "memory.col.id": msg({ id: "memory.col.id", message: "ID" }),
  "memory.col.kind": msg({ id: "memory.col.kind", message: "Kind" }),
  "memory.col.topic": msg({ id: "memory.col.topic", message: "Topic" }),
  "memory.col.status": msg({ id: "memory.col.status", message: "Status" }),
  "memory.col.trust": msg({ id: "memory.col.trust", message: "Trust" }),
  "memory.col.text": msg({ id: "memory.col.text", message: "Text" }),
  "memory.col.source": msg({ id: "memory.col.source", message: "Source" }),
  "memory.col.created": msg({ id: "memory.col.created", message: "Created" }),
  "memory.col.confirmed": msg({ id: "memory.col.confirmed", message: "Confirmed" }),
  "memory.col.actions": msg({ id: "memory.col.actions", message: "Actions" }),
  "memory.edit": msg({ id: "memory.edit", message: "Edit" }),
  "memory.cancel": msg({ id: "memory.cancel", message: "Cancel" }),
  "memory.save": msg({ id: "memory.save", message: "Save" }),
  "memory.delete": msg({ id: "memory.delete", message: "Delete" }),
  "memory.deleteConfirm": msg({ id: "memory.deleteConfirm", message: "Delete fact" }),
  "memory.deleteReasonLabel": msg({
    id: "memory.deleteReasonLabel",
    message: "Reason for deletion",
  }),
  "memory.deleteReasonPlaceholder": msg({
    id: "memory.deleteReasonPlaceholder",
    message: "Why is this fact no longer valid?",
  }),
  "memory.textLabel": msg({ id: "memory.textLabel", message: "Fact text" }),
  "memory.topicLabel": msg({ id: "memory.topicLabel", message: "Topic" }),
  "memory.saveFailed": msg({ id: "memory.saveFailed", message: "The fact could not be saved." }),
  "memory.deleteFailed": msg({
    id: "memory.deleteFailed",
    message: "The fact could not be deleted.",
  }),
  "memory.status.active": msg({ id: "memory.status.active", message: "Active" }),
  "memory.status.superseded": msg({ id: "memory.status.superseded", message: "Superseded" }),
  "memory.status.expired": msg({ id: "memory.status.expired", message: "Expired" }),
  "memory.status.deleted": msg({ id: "memory.status.deleted", message: "Deleted" }),
  "memory.trust.explicit": msg({ id: "memory.trust.explicit", message: "Explicit" }),
  "memory.trust.observed": msg({ id: "memory.trust.observed", message: "Observed" }),
  "memory.trust.inferred": msg({ id: "memory.trust.inferred", message: "Inferred" }),
  "memory.audit.actor": msg({ id: "memory.audit.actor", message: "Actor" }),
  "memory.audit.action": msg({ id: "memory.audit.action", message: "Action" }),
  "memory.audit.reason": msg({ id: "memory.audit.reason", message: "Reason" }),
  "memory.audit.time": msg({ id: "memory.audit.time", message: "Time" }),
  "memory.audit.fact": msg({ id: "memory.audit.fact", message: "Fact" }),
  "memory.audit.empty": msg({ id: "memory.audit.empty", message: "No changes recorded yet." }),
  "memory.archiveHeading": msg({ id: "memory.archiveHeading", message: "Archive" }),
  "memory.col.actor": msg({ id: "memory.col.actor", message: "Actor" }),
  "memory.col.expires": msg({ id: "memory.col.expires", message: "Expires" }),
  "memory.col.tags": msg({ id: "memory.col.tags", message: "Tags" }),
  "memory.actor.agent": msg({ id: "memory.actor.agent", message: "Agent" }),
  "memory.actor.owner": msg({ id: "memory.actor.owner", message: "Owner" }),
  "memory.actor.system": msg({ id: "memory.actor.system", message: "System" }),
  "memory.actor.notRecorded": msg({ id: "memory.actor.notRecorded", message: "Not recorded" }),
  "memory.neverExpires": msg({ id: "memory.neverExpires", message: "Never" }),
  "memory.shared.heading": msg({ id: "memory.shared.heading", message: "Shared memory" }),
  "memory.shared.body": msg({
    id: "memory.shared.body",
    message:
      "Facts stored here are shared with the agent and can be included in new chats. Changing a setting does not rewrite facts that are already saved here.",
  }),
  "memory.ownNotes.heading": msg({
    id: "memory.ownNotes.heading",
    message: "Agent's own notes",
  }),
  "memory.ownNotes.body": msg({
    id: "memory.ownNotes.body",
    message:
      "Notes the agent keeps for itself are stamped as own notes and listed in their own section below. They are not injected into the chat memory index; full Companion isolation of the agent tool waits for #69.",
  }),
  "memory.ownNotes.deleteAgent": msg({
    id: "memory.ownNotes.deleteAgent",
    message:
      "Deleting a fact here removes that fact, not the agent's own notes. The agent's own notes are removed by deleting the agent or all data; the delete-agent path is not available yet.",
  }),
  "memory.context.heading": msg({
    id: "memory.context.heading",
    message: "Conversation context",
  }),
  "memory.context.body": msg({
    id: "memory.context.body",
    message:
      "Past chats can be looked up again, but they are context, not stored memory. They are not copied into the facts below.",
  }),
  "memory.context.searchLink": msg({
    id: "memory.context.searchLink",
    message: "Search past chats",
  }),
  "memory.filter.legend": msg({ id: "memory.filter.legend", message: "Filter facts" }),
  "memory.filter.searchLabel": msg({
    id: "memory.filter.searchLabel",
    message: "Search facts",
  }),
  "memory.filter.searchPlaceholder": msg({
    id: "memory.filter.searchPlaceholder",
    message: "Text, topic, tag or ID",
  }),
  "memory.filter.kindLabel": msg({ id: "memory.filter.kindLabel", message: "Kind" }),
  "memory.filter.trustLabel": msg({ id: "memory.filter.trustLabel", message: "Trust" }),
  "memory.filter.statusLabel": msg({ id: "memory.filter.statusLabel", message: "Status" }),
  "memory.filter.scopeLabel": msg({ id: "memory.filter.scopeLabel", message: "Scope" }),
  "memory.scope.own": msg({ id: "memory.scope.own", message: "Own note" }),
  "memory.scope.shared": msg({ id: "memory.scope.shared", message: "Shared" }),
  "memory.filter.topicLabel": msg({
    id: "memory.filter.topicLabel",
    message: "Topic or tag",
  }),
  "memory.filter.all": msg({ id: "memory.filter.all", message: "All" }),
  "memory.filter.noMatches": msg({
    id: "memory.filter.noMatches",
    message: "No loaded facts match these filters.",
  }),
  "memory.chain.supersedes": msg({ id: "memory.chain.supersedes", message: "Supersedes" }),
  "memory.chain.supersededBy": msg({
    id: "memory.chain.supersededBy",
    message: "Superseded by",
  }),
  "memory.chain.reason": msg({ id: "memory.chain.reason", message: "Reason" }),
  "memory.chain.reasonNotRecorded": msg({
    id: "memory.chain.reasonNotRecorded",
    message: "Not recorded",
  }),
  "memory.editReasonLabel": msg({
    id: "memory.editReasonLabel",
    message: "Reason for change",
  }),
  "memory.editReasonPlaceholder": msg({
    id: "memory.editReasonPlaceholder",
    message: "Why is this fact being changed? (optional)",
  }),
  "memory.source.openChat": msg({
    id: "memory.source.openChat",
    message: "Open conversation",
  }),
  "memory.prune.heading": msg({ id: "memory.prune.heading", message: "Prune preview" }),
  "memory.prune.preview": msg({
    id: "memory.prune.preview",
    message: "Preview prune candidates",
  }),
  "memory.prune.note": msg({
    id: "memory.prune.note",
    message: "Preview never deletes facts. Applying a prune asks for confirmation, removes the listed candidates and cannot be undone here.",
  }),
  "memory.prune.apply": msg({ id: "memory.prune.apply", message: "Apply prune…" }),
  "memory.prune.applyConfirm": msg({
    id: "memory.prune.applyConfirm",
    message: "Confirm prune",
  }),
  "memory.prune.applyCancel": msg({ id: "memory.prune.applyCancel", message: "Cancel" }),
  "memory.prune.applyWarning": msg({
    id: "memory.prune.applyWarning",
    message: "Applying removes every prune candidate ({count, plural, one {# fact} other {# facts}}), including any beyond the listed preview. Without a byte budget, rows become deleted tombstones; this action cannot be undone here.",
  }),
  "memory.prune.applyFailed": msg({
    id: "memory.prune.applyFailed",
    message: "The prune could not be applied.",
  }),
  "memory.prune.applied": msg({
    id: "memory.prune.applied",
    message: "Prune applied: {count, plural, one {# fact removed} other {# facts removed}}.",
  }),
  "memory.prune.reminder": msg({
    id: "memory.prune.reminder",
    message: "Weekly prune check: no prune preview has been run in the last 7 days. Preview candidates to see what can be pruned.",
  }),
  "memory.search.button": msg({
    id: "memory.search.button",
    message: "Search full archive",
  }),
  "memory.search.exit": msg({
    id: "memory.search.exit",
    message: "Back to loaded facts",
  }),
  "memory.search.loading": msg({
    id: "memory.search.loading",
    message: "Searching the full archive…",
  }),
  "memory.search.failed": msg({
    id: "memory.search.failed",
    message: "The full archive could not be searched.",
  }),
  "memory.search.showing": msg({
    id: "memory.search.showing",
    message: "Showing {shown} of {total} matching facts in the full archive.",
  }),
  "memory.search.truncated": msg({
    id: "memory.search.truncated",
    message: "More matching facts exist than are shown; narrow the filters or use a more specific search.",
  }),
  "memory.search.scanTruncated": msg({
    id: "memory.search.scanTruncated",
    message: "The archive file exceeds the scan limit; only its newest rows were searched.",
  }),
  "memory.search.noMatches": msg({
    id: "memory.search.noMatches",
    message: "No facts in the full archive match these filters.",
  }),
  "memory.prune.empty": msg({ id: "memory.prune.empty", message: "No prune candidates." }),
  "memory.prune.failed": msg({
    id: "memory.prune.failed",
    message: "Prune candidates could not be loaded.",
  }),
  "memory.shared.window": msg({
    id: "memory.shared.window",
    message: "The list below shows the newest loaded facts; older facts may not be loaded.",
  }),
  "memory.shared.externally": msg({
    id: "memory.shared.externally",
    message:
      "This store does not record when a fact was used outside your chats, so no fact is marked here for that. A missing marker does not mean a fact was never shared.",
  }),
  "memory.dataNotice": msg({
    id: "memory.dataNotice",
    message:
      "Deleting all data in Settings → Data also erases memory: every fact, the audit log and the index. It affects the whole deployment, not just this account, so export first if you want to keep a copy.",
  }),
  "memory.dataNoticeLink": msg({
    id: "memory.dataNoticeLink",
    message: "Open data settings",
  }),
  "memory.filter.showingWindow": msg({
    id: "memory.filter.showingWindow",
    message: "Showing {shown} of {total} loaded facts. Only the newest facts are loaded; older ones may not appear.",
  }),
  "memory.filter.clear": msg({ id: "memory.filter.clear", message: "Clear filters" }),
  "memory.chain.supersedesFact": msg({
    id: "memory.chain.supersedesFact",
    message: "Supersedes fact {id}: {excerpt}",
  }),
  "memory.chain.supersededByFact": msg({
    id: "memory.chain.supersededByFact",
    message: "Superseded by fact {id}: {excerpt}",
  }),
  "memory.jump.found": msg({
    id: "memory.jump.found",
    message: "Fact {id} is shown below: {excerpt}",
  }),
  "memory.jump.notFound": msg({
    id: "memory.jump.notFound",
    message: "That fact is not in the loaded facts.",
  }),
  "memory.prune.showing": msg({
    id: "memory.prune.showing",
    message: "Showing first {shown} of {total} candidates.",
  }),
  "memory.prune.announced": msg({
    id: "memory.prune.announced",
    message: "Prune preview finished: {count, plural, one {# candidate} other {# candidates}}.",
  }),
  "memory.prune.reason.expired": msg({ id: "memory.prune.reason.expired", message: "Expired" }),
  "memory.prune.reason.superseded": msg({ id: "memory.prune.reason.superseded", message: "Superseded" }),
  "memory.prune.reason.alreadyDeleted": msg({ id: "memory.prune.reason.alreadyDeleted", message: "Already deleted" }),
  "memory.prune.reason.aged": msg({ id: "memory.prune.reason.aged", message: "Aged" }),
  "memory.prune.reason.overBudget": msg({ id: "memory.prune.reason.overBudget", message: "Over budget" }),
  "memory.prune.reason.unknown": msg({ id: "memory.prune.reason.unknown", message: "Unknown" }),
  "memory.date.notRecorded": msg({ id: "memory.date.notRecorded", message: "Not recorded" }),
  "memory.kind.preference": msg({ id: "memory.kind.preference", message: "Preference" }),
  "memory.kind.profile": msg({ id: "memory.kind.profile", message: "Profile" }),
  "memory.kind.project": msg({ id: "memory.kind.project", message: "Project" }),
  "memory.kind.decision": msg({ id: "memory.kind.decision", message: "Decision" }),
  "memory.kind.episode": msg({ id: "memory.kind.episode", message: "Episode" }),
  "memory.kind.snippet": msg({ id: "memory.kind.snippet", message: "Snippet" }),
  "memory.source.notRecorded": msg({ id: "memory.source.notRecorded", message: "Not recorded" }),
  "memory.action.editFact": msg({ id: "memory.action.editFact", message: "Edit fact {id}" }),
  "memory.action.deleteFact": msg({ id: "memory.action.deleteFact", message: "Delete fact {id}" }),
  "memory.action.saveFact": msg({ id: "memory.action.saveFact", message: "Save fact {id}" }),
  "memory.action.cancelEdit": msg({ id: "memory.action.cancelEdit", message: "Cancel editing fact {id}" }),
  "memory.action.confirmDeleteFact": msg({ id: "memory.action.confirmDeleteFact", message: "Confirm deletion of fact {id}" }),
  "memory.action.cancelDelete": msg({ id: "memory.action.cancelDelete", message: "Cancel deletion of fact {id}" }),
} as const
