import { dirname, join } from "node:path"

/**
 * Files of the Google service on the `google-data` volume (#106).
 *
 * The encrypted token store and the pending import token share one directory,
 * so `GOOGLE_TOKEN_FILE` alone decides where both live unless
 * `GOOGLE_IMPORT_TOKEN_FILE` overrides the latter. The CLI and the service
 * compute the same paths from the same environment.
 */
export const DEFAULT_TOKEN_FILE = "/data/google/tokens.json"

export function resolveTokenFile(source: Record<string, string | undefined>): string {
  return source.GOOGLE_TOKEN_FILE?.trim() || DEFAULT_TOKEN_FILE
}

export function resolveImportTokenFile(source: Record<string, string | undefined>): string {
  const explicit = source.GOOGLE_IMPORT_TOKEN_FILE?.trim() ?? ""
  if (explicit.length > 0) return explicit
  return join(dirname(resolveTokenFile(source)), "import-token.json")
}
