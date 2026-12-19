/**
 * Account administration (#94). English source; the German text lives in
 * `src/locales/de/messages.po`.
 */
import { msg } from "@lingui/core/macro"

export const accounts = {
  "accounts.title": msg({ id: "accounts.title", message: "Accounts" }),
  "accounts.description": msg({
    id: "accounts.description",
    message: "Who can sign in to this deployment and what they may do.",
  }),
  "accounts.loading": msg({ id: "accounts.loading", message: "Loading accounts…" }),
  "accounts.loadFailed": msg({
    id: "accounts.loadFailed",
    message: "Accounts could not be loaded.",
  }),
  "accounts.retry": msg({ id: "accounts.retry", message: "Retry" }),
  "accounts.forbidden": msg({
    id: "accounts.forbidden",
    message: "Only admins can manage accounts.",
  }),
  "accounts.you": msg({ id: "accounts.you", message: "You" }),
  "accounts.active": msg({ id: "accounts.active", message: "Active" }),
  "accounts.disabled": msg({ id: "accounts.disabled", message: "Disabled" }),
  "accounts.role": msg({ id: "accounts.role", message: "Role" }),
  "accounts.roleUser": msg({ id: "accounts.roleUser", message: "User" }),
  "accounts.roleAdmin": msg({ id: "accounts.roleAdmin", message: "Admin" }),
  "accounts.roleSuperAdmin": msg({ id: "accounts.roleSuperAdmin", message: "Super admin" }),
  "accounts.disable": msg({ id: "accounts.disable", message: "Disable" }),
  "accounts.enable": msg({ id: "accounts.enable", message: "Enable" }),
  "accounts.confirmDisable": msg({
    id: "accounts.confirmDisable",
    message: "Disable {email}? The account is signed out immediately.",
  }),
  "accounts.cancel": msg({ id: "accounts.cancel", message: "Cancel" }),
  "accounts.actionFailed": msg({
    id: "accounts.actionFailed",
    message: "The change failed.",
  }),
}
