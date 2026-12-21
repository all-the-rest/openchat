/**
 * The OpenCode UI version the Code surface supports: the major is pinned,
 * while minor and patch releases are adopted by hand together with the Code
 * host image (there is no client dependency any more). This is a compatibility
 * declaration for the embedded Code host, not an installed dependency of the
 * BFF. Keep it aligned with the Code host's upstream image;
 * `test/supported-major.test.ts` checks the derivation. Split
 * from `index.ts` so the port file stays within the file-length budget;
 * `index.ts` re-exports these names.
 */
export const OPENCODE_CLIENT_RANGE = "^2.3.0"

const OPENCODE_CLIENT_RANGE_RE = /^\^(\d+)\.(\d+)\.(\d+)$/

/** The one OpenCode UI major the Code surface supports. Derived from the range. */
export const SUPPORTED_OPENCODE_MAJOR = Number(
  OPENCODE_CLIENT_RANGE_RE.exec(OPENCODE_CLIENT_RANGE)?.[1],
)

/** The `expectedVersion` value the API reports: the major as a string, e.g. "2". */
export const SUPPORTED_OPENCODE_MAJOR_LABEL = String(SUPPORTED_OPENCODE_MAJOR)

const VERSION_RE = /^(\d+)\.(\d+)\.(\d+)/

/**
 * Whether an upstream version is on the supported major. The Code surface
 * warns on a major skew only: a 2.4.0 host next to a 2.3.0 pin is healthy.
 */
export function matchesSupportedMajor(version: string): boolean {
  const major = VERSION_RE.exec(version)?.[1]
  return major !== undefined && Number(major) === SUPPORTED_OPENCODE_MAJOR
}
