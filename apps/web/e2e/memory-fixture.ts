/**
 * Shared constants for the memory E2E spec (issue #74). The token is a test
 * credential for the fake stack only: `playwright.config.ts` hands it to the
 * main BFF as `MEMORY_INTERNAL_TOKEN`, and the spec presents it to seed facts
 * through `POST /internal/memory` — there is no public create-fact route.
 */
export const E2E_MEMORY_TOKEN = "e2e-memory-internal-token-0123456789"
export const E2E_MEMORY_BFF_ORIGIN = "http://localhost:8787"
