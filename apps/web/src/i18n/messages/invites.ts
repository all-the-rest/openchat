/**
 * Invitation-only onboarding (v3.0). English source; the German wording lives
 * in `src/locales/de/messages.po`.
 */
import { msg } from "@lingui/core/macro"

export const invites = {
  "invites.createTitle": msg({ id: "invites.createTitle", message: "Invite a user" }),
  "invites.createDescription": msg({
    id: "invites.createDescription",
    message: "Create a one-time link that lets someone join this deployment as a user.",
  }),
  "invites.create": msg({ id: "invites.create", message: "Create invite" }),
  "invites.createAnother": msg({
    id: "invites.createAnother",
    message: "Create another invite",
  }),
  "invites.creating": msg({ id: "invites.creating", message: "Creating…" }),
  "invites.revealTitle": msg({ id: "invites.revealTitle", message: "Invitation link" }),
  "invites.revealNotice": msg({
    id: "invites.revealNotice",
    message: "Copy this link now. It is shown only once. Creating another invite replaces this displayed link; the previous invite stays valid until it expires.",
  }),
  "invites.copy": msg({ id: "invites.copy", message: "Copy" }),
  "invites.copied": msg({ id: "invites.copied", message: "Copied" }),
  "invites.copyFailed": msg({
    id: "invites.copyFailed",
    message: "Copy failed. Focus the link to select it, then copy it manually.",
  }),
  "invites.createFailed": msg({
    id: "invites.createFailed",
    message: "The invitation could not be created.",
  }),
  "invites.hide": msg({ id: "invites.hide", message: "Hide" }),
  "invites.acceptTitle": msg({ id: "invites.acceptTitle", message: "Accept invitation" }),
  "invites.acceptDescription": msg({
    id: "invites.acceptDescription",
    message: "Choose your email and password to join this deployment.",
  }),
  "invites.headerAcceptDescription": msg({
    id: "invites.headerAcceptDescription",
    message: "Choose your email to join this deployment with your current sign-in.",
  }),
  "invites.headerIdentityHint": msg({
    id: "invites.headerIdentityHint",
    message: "No password needed: this account is linked to your current sign-in.",
  }),
  "invites.headerAccept": msg({ id: "invites.headerAccept", message: "Create account" }),
  "invites.headerAccepting": msg({
    id: "invites.headerAccepting",
    message: "Creating account…",
  }),
  "invites.identityRequired": msg({
    id: "invites.identityRequired",
    message: "Your sign-in could not be verified. Reload the page and sign in again.",
  }),
  "invites.emailLabel": msg({ id: "invites.emailLabel", message: "Email" }),
  "invites.passwordLabel": msg({ id: "invites.passwordLabel", message: "Password" }),
  "invites.passwordHint": msg({
    id: "invites.passwordHint",
    message: "Use at least 8 characters.",
  }),
  "invites.passwordTooShort": msg({
    id: "invites.passwordTooShort",
    message: "Use a password with at least 8 characters.",
  }),
  "invites.accept": msg({ id: "invites.accept", message: "Create account" }),
  "invites.accepting": msg({ id: "invites.accepting", message: "Creating account…" }),
  "invites.missingToken": msg({
    id: "invites.missingToken",
    message: "This invitation link is incomplete.",
  }),
  "invites.invalid": msg({
    id: "invites.invalid",
    message: "This invitation is invalid, expired or already used.",
  }),
  "invites.rateLimited": msg({
    id: "invites.rateLimited",
    message: "Too many attempts. Please try again later.",
  }),
  "invites.unavailable": msg({
    id: "invites.unavailable",
    message: "Account setup is temporarily unavailable. Please try again later.",
  }),
  "invites.failed": msg({ id: "invites.failed", message: "The account could not be created." }),
  "invites.backToLogin": msg({ id: "invites.backToLogin", message: "Back to sign in" }),
}
