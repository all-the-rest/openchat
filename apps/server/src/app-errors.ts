import type { ErrorHandler } from "hono"
import { BackendError } from "@openchat/opencode"
import { jsonError } from "./http"

export const appErrorHandler: ErrorHandler = (error, c) => {
  if (error instanceof BackendError) {
    // Status table: not_found 404, conflict 409, invalid 400,
    // unsupported 501, unavailable 502, payload_too_large 413.
    const status =
      error.code === "not_found"
        ? 404
        : error.code === "conflict"
          ? 409
          : error.code === "invalid"
            ? 400
            : error.code === "unsupported"
              ? 501
              : error.code === "unavailable"
                ? 502
                : error.code === "payload_too_large"
                  ? 413
                  : 400
    // 501 is a valid HTTP status but not in the shared `jsonError` union;
    // build the same body here so an unsupported capability stays a 501.
    if (status === 501) {
      return c.json({ error: { code: error.code, message: error.message } }, 501)
    }
    return jsonError(c, status, error.code, error.message)
  }
  return jsonError(c, 500, "internal_error", "Unexpected server error")
}
