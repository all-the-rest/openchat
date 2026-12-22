/**
 * Hans browser pane (openchat#221): attach/detach, the frame viewer, the
 * controller input and the private sign-in handoff.
 *
 * Explicit ids keep the public `t("key")` API stable; the German text lives in
 * `src/locales/de/messages.po`.
 */
import { msg } from "@lingui/core/macro"

export const browser = {
  "browser.open": msg({ id: "browser.open", message: "Open browser" }),
  "browser.title": msg({ id: "browser.title", message: "Browser" }),
  "browser.close": msg({ id: "browser.close", message: "Close browser" }),
  "browser.attachViewer": msg({ id: "browser.attachViewer", message: "Watch" }),
  "browser.attachController": msg({ id: "browser.attachController", message: "Control" }),
  "browser.attaching": msg({ id: "browser.attaching", message: "Attaching…" }),
  "browser.attachedViewer": msg({ id: "browser.attachedViewer", message: "Watching as viewer" }),
  "browser.attachedController": msg({
    id: "browser.attachedController",
    message: "Attached as controller",
  }),
  "browser.detach": msg({ id: "browser.detach", message: "Detach" }),
  "browser.unavailable": msg({
    id: "browser.unavailable",
    message: "The browser is not available in this deployment.",
  }),
  "browser.waitingForFrame": msg({
    id: "browser.waitingForFrame",
    message: "Waiting for the first frame…",
  }),
  "browser.frameAlt": msg({ id: "browser.frameAlt", message: "Live browser frame" }),
  "browser.controlAgent": msg({ id: "browser.controlAgent", message: "The agent holds control." }),
  "browser.controlOwner": msg({ id: "browser.controlOwner", message: "You hold control." }),
  "browser.takeControl": msg({ id: "browser.takeControl", message: "Take control" }),
  "browser.releaseControl": msg({ id: "browser.releaseControl", message: "Release control" }),
  "browser.viewerHint": msg({
    id: "browser.viewerHint",
    message: "Viewers can watch but not send input.",
  }),
  "browser.fillPlaceholder": msg({
    id: "browser.fillPlaceholder",
    message: "Text to type into the page",
  }),
  "browser.fill": msg({ id: "browser.fill", message: "Fill" }),
  "browser.enter": msg({ id: "browser.enter", message: "Enter" }),
  "browser.scrollUp": msg({ id: "browser.scrollUp", message: "Scroll up" }),
  "browser.scrollDown": msg({ id: "browser.scrollDown", message: "Scroll down" }),
  "browser.scrollLeft": msg({ id: "browser.scrollLeft", message: "Scroll left" }),
  "browser.scrollRight": msg({ id: "browser.scrollRight", message: "Scroll right" }),
  "browser.signinTitle": msg({ id: "browser.signinTitle", message: "Sign in on the page" }),
  "browser.signinHint": msg({
    id: "browser.signinHint",
    message: "Focus the field on the page first. The values are sent once and never stored.",
  }),
  "browser.username": msg({ id: "browser.username", message: "Username" }),
  "browser.password": msg({ id: "browser.password", message: "Password" }),
  "browser.signinSubmit": msg({ id: "browser.signinSubmit", message: "Sign in and submit" }),
  "browser.conflict": msg({
    id: "browser.conflict",
    message: "The browser is controlled by another attachment.",
  }),
  "browser.actionFailed": msg({
    id: "browser.actionFailed",
    message: "The browser did not accept that.",
  }),
  "browser.attachFailed": msg({
    id: "browser.attachFailed",
    message: "The browser could not be attached.",
  }),
} as const
