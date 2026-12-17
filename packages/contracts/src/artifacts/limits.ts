/**
 * Artifact byte and title limits. Owned here so the document validator and the
 * BFF route import the same numbers without a cycle through `artifacts/index`.
 * The package root re-exports both names for existing callers.
 */

/** Largest stored artifact or document: 1 MiB. The route caps the JSON body. */
export const ARTIFACT_MAX_BYTES = 1_048_576

/** Longest stored title, after trimming and control-character removal. */
export const ARTIFACT_TITLE_MAX = 120
