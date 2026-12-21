/**
 * Shared fixtures for the Hans MCP seed tests: the six bearer tokens and the
 * url-only servers `deploy/hans/seed-hans-mcp.py` must register. Kept out of
 * `hans-seed-config.test.ts` so that suite stays under the file-length ceiling.
 */

export const ARTIFACT_TOKEN = "artifact-token-0123456789abcdef0123456789ab"
export const MEMORY_TOKEN = "memory-token-fedcba9876543210fedcba98765432"
export const DOCUMENTS_TOKEN = "documents-token-89abcdef0123456789abcdef01"
export const GMAIL_TOKEN = "gmail-token-0123456789abcdef0123456789abcd"
export const CALENDAR_TOKEN = "calendar-token-0123456789abcdef01234567"
export const EMAIL_TOKEN = "email-token-0123456789abcdef0123456789ab"

export const TOKENS = {
  ARTIFACT_MCP_TOKEN: ARTIFACT_TOKEN,
  MEMORY_MCP_TOKEN: MEMORY_TOKEN,
  DOCUMENTS_MCP_TOKEN: DOCUMENTS_TOKEN,
  GMAIL_MCP_TOKEN: GMAIL_TOKEN,
  CALENDAR_MCP_TOKEN: CALENDAR_TOKEN,
  EMAIL_MCP_TOKEN: EMAIL_TOKEN,
}

export const SERVERS = [
  ["openchat-artifacts", "http://artifact-tool:8801/mcp", "mcp:openchat-artifacts", ARTIFACT_TOKEN],
  ["openchat-memory", "http://memory-tool:8802/mcp", "mcp:openchat-memory", MEMORY_TOKEN],
  ["openchat-documents", "http://documents-tool:8803/mcp", "mcp:openchat-documents", DOCUMENTS_TOKEN],
  ["openchat-gmail", "http://google-service:8806/gmail/mcp", "mcp:openchat-gmail", GMAIL_TOKEN],
  ["openchat-calendar", "http://google-service:8806/calendar/mcp", "mcp:openchat-calendar", CALENDAR_TOKEN],
  ["openchat-email", "http://email-mcp:8807/mcp", "mcp:openchat-email", EMAIL_TOKEN],
] as const

export const NAMES = SERVERS.map(([name]) => name)
export const GRANTS = SERVERS.map(([, , permission]) => permission as string)
