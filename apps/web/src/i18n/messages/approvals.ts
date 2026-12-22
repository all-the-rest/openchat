/**
 * The cross-session approval queue (#73): pending permission requests and
 * handoffs outside their originating chat. Request and handoff text is
 * host-owned and rendered as plain text; only the surrounding chrome is
 * localised here.
 */
import { msg } from "@lingui/core/macro"

export const approvals = {
  "approvals.title": msg({ id: "approvals.title", message: "Approvals" }),
  "approvals.description": msg({
    id: "approvals.description",
    message: "Tool actions waiting for your decision, across your chats.",
  }),
  "approvals.loading": msg({ id: "approvals.loading", message: "Loading approvals…" }),
  "approvals.loadFailed": msg({
    id: "approvals.loadFailed",
    message: "Approvals could not be loaded.",
  }),
  "approvals.retry": msg({ id: "approvals.retry", message: "Retry" }),
  "approvals.emptyTitle": msg({ id: "approvals.emptyTitle", message: "Nothing is waiting" }),
  "approvals.emptyBody": msg({
    id: "approvals.emptyBody",
    message: "When a tool asks before acting, the request appears here and in its chat.",
  }),
  "approvals.waitingHeading": msg({
    id: "approvals.waitingHeading",
    message: "Waiting for approval",
  }),
  "approvals.openChatFor": msg({
    id: "approvals.openChatFor",
    message: "Open chat {title}",
  }),
  "approvals.requestAge": msg({ id: "approvals.requestAge", message: "Requested {age}" }),
  "approvals.requestExpires": msg({
    id: "approvals.requestExpires",
    message: "Expires {left}",
  }),
  "approvals.requestExpired": msg({ id: "approvals.requestExpired", message: "Expired" }),
  "approvals.standingRuleExact": msg({
    id: "approvals.standingRuleExact",
    message: "Always allow: {tool} on {resource}",
  }),
  "approvals.standingRuleExactTool": msg({
    id: "approvals.standingRuleExactTool",
    message: "Always allow: {tool} on any resource",
  }),
  "approvals.standingRuleNote": msg({
    id: "approvals.standingRuleNote",
    message:
      "On hosts that create standing rules from requests, Allow always also creates one: the host derives the pattern from this exact request (tool, server and resource), so matching actions may run without asking again. Where derivation is impossible there (code tools, empty or over-long resources, host failure), Allow always acts as allow once. When no resources are shown for this request, whether a rule was created is not visible here — review the created rules afterwards in Settings under Custom rules.",
  }),
  "approvals.standingRuleCode": msg({
    id: "approvals.standingRuleCode",
    message:
      "Allow always acts as allow once for this request — no standing rule is created for code tools.",
  }),
  "approvals.standingRuleResource": msg({
    id: "approvals.standingRuleResource",
    message:
      "Allow always acts as allow once for this request — the resource this rule would be derived from is empty or too long.",
  }),
  "approvals.partialFailed": msg({
    id: "approvals.partialFailed",
    message: "Some chats couldn't be checked — counts may be incomplete.",
  }),
  "approvals.stale": msg({
    id: "approvals.stale",
    message: "Couldn't refresh — showing the last known approvals.",
  }),
  "approvals.allowOnceFor": msg({
    id: "approvals.allowOnceFor",
    message: "Allow once, {tool}, in {session}",
  }),
  "approvals.allowAlwaysFor": msg({
    id: "approvals.allowAlwaysFor",
    message: "Allow always, {tool}, in {session}",
  }),
  "approvals.denyFor": msg({
    id: "approvals.denyFor",
    message: "Deny, {tool}, in {session}",
  }),
  "approvals.markHandledFor": msg({
    id: "approvals.markHandledFor",
    message: "Mark handled, {tool}, in {session}",
  }),
  "approvals.announcedAllowedOnce": msg({
    id: "approvals.announcedAllowedOnce",
    message: "Allowed once: {tool} in {session}.",
  }),
  "approvals.announcedAllowedAlways": msg({
    id: "approvals.announcedAllowedAlways",
    message: "Allowed always: {tool} in {session}.",
  }),
  "approvals.announcedDenied": msg({
    id: "approvals.announcedDenied",
    message: "Denied: {tool} in {session}. Nothing was executed.",
  }),
  "approvals.announcedHandled": msg({
    id: "approvals.announcedHandled",
    message: "Handoff marked handled: {tool} in {session}.",
  }),
  "approvals.denyNote": msg({
    id: "approvals.denyNote",
    message: "Denying a request executes nothing.",
  }),
  "approvals.decisionFailed": msg({
    id: "approvals.decisionFailed",
    message: "The decision could not be sent. Try again.",
  }),
  "approvals.truncated": msg({
    id: "approvals.truncated",
    message:
      "Only the {count} most recently updated chats were checked. Older chats may still have waiting requests.",
  }),
  "approvals.handoffsHeading": msg({
    id: "approvals.handoffsHeading",
    message: "Handed off to you",
  }),
  "approvals.handoffsBody": msg({
    id: "approvals.handoffsBody",
    message:
      "A rule can hand a matching action to you instead of running it. The action was not executed; mark the handoff handled once you have dealt with it.",
  }),
  "approvals.markHandled": msg({ id: "approvals.markHandled", message: "Mark handled" }),
  "approvals.handoffFailed": msg({
    id: "approvals.handoffFailed",
    message: "The handoff could not be marked handled. Try again.",
  }),
  "approvals.rulesLink": msg({ id: "approvals.rulesLink", message: "Custom rules live in Settings." }),
  "approvals.badge": msg({
    id: "approvals.badge",
    message:
      "{count, plural, one {# request waiting for approval} other {# requests waiting for approval}}",
  }),
  "approvals.badgeAtLeast": msg({
    id: "approvals.badgeAtLeast",
    message:
      "{count, plural, one {at least # request waiting for approval} other {at least # requests waiting for approval}}",
  }),
} as const
