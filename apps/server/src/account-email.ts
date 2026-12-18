/**
 * Canonical login identity (#94).
 *
 * Email is the account identifier, so the store and the configuration loader
 * must agree on one form. Normalization is trim + lower-case; validation only
 * rejects what can never be a single address. A dot in the domain is not
 * required because the documented admin default is `<OPENCHAT_USER>@localhost`.
 */

export const MAX_EMAIL_LENGTH = 254

export function normalizeEmail(value: string): string {
  return value.trim().toLowerCase()
}

export function isValidEmail(value: string): boolean {
  if (value.length === 0 || value.length > MAX_EMAIL_LENGTH) return false
  // No whitespace or control characters anywhere: a header or log line must
  // never be able to smuggle a second value through the identity.
  if (/[\s\u0000-\u001f\u007f]/.test(value)) return false
  const at = value.indexOf("@")
  return at > 0 && at === value.lastIndexOf("@") && at < value.length - 1
}
