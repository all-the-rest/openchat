/**
 * Fixed error vocabulary of the Google service (#106). Every failure the
 * internal API or a token consumer can observe is one of these codes with a
 * constant message: upstream Google text (which can quote codes, addresses or
 * scope names) never crosses this boundary, and no constructor argument is
 * ever interpolated from a response.
 */
export type GoogleErrorCode =
  | "invalid_request"
  | "invalid_grant"
  | "needs_auth"
  | "unavailable"
  | "not_configured"
  | "throttled"
  | "not_found"

export class GoogleError extends Error {
  constructor(
    readonly code: GoogleErrorCode,
    message: string,
  ) {
    super(message)
    this.name = "GoogleError"
  }
}

export function googleErrorStatus(code: GoogleErrorCode): number {
  switch (code) {
    case "invalid_request":
    case "invalid_grant":
      return 400
    case "needs_auth":
      return 409
    case "throttled":
      return 429
    case "not_found":
      return 404
    case "not_configured":
      return 501
    default:
      return 503
  }
}

/** Fixed messages; add a new constant instead of interpolating a value. */
export const GOOGLE_MESSAGES = {
  invalidRequest: "The Google request was rejected",
  invalidGrant: "Google rejected the stored grant; reconnect",
  // Fixed prefix contract: `needs_auth: ` opens every such tool result, so
  // Hans can mark the server `needs_auth` and stop offering its tools (#288).
  needsAuth: "Google authorization is required; connect Google in /apps first",
  unavailable: "The Google service is unavailable",
  notConfigured: "Google OAuth is not configured",
  throttled: "Too many Google requests",
  badCallback: "The Google callback was rejected",
  tokenStoreKey: "The Google token store cannot be decrypted (check GOOGLE_TOKEN_KEY)",
  tokenStoreMalformed: "The Google token store is malformed",
  notFound: "The Google resource was not found",
} as const
