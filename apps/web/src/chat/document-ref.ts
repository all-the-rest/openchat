/**
 * The composer reference for a document revision request (#96 slice 4).
 *
 * One stable token, `@doc:<documentID>@v<version>`, is the whole protocol: the
 * user sees exactly the text the agent receives, and `openchat_document_read`
 * takes both ids from it. Everything around the token is ordinary prompt text
 * the owner can edit before sending; nothing is carried in hidden state.
 */

export interface DocumentReference {
  documentID: string
  version: number
}

/**
 * The opaque ids are UUIDs and the version is 1-based. The token is a protocol
 * constant, not UI copy, so it is identical in every locale.
 */
const TOKEN =
  /@doc:([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})@v(\d+)(?!\.\d)/g

export function documentReference(reference: DocumentReference): string {
  return `@doc:${reference.documentID}@v${reference.version}`
}

/** Every distinct reference in the text, in reading order; malformed ones are skipped. */
export function parseDocumentReferences(text: string): DocumentReference[] {
  const found: DocumentReference[] = []
  const seen = new Set<string>()
  for (const match of text.matchAll(TOKEN)) {
    const documentID = match[1] ?? ""
    const version = Number(match[2])
    if (!Number.isSafeInteger(version) || version < 1) continue
    const key = `${documentID}@${version}`
    if (seen.has(key)) continue
    seen.add(key)
    found.push({ documentID, version })
  }
  return found
}

export function hasDocumentReference(text: string, reference: DocumentReference): boolean {
  return parseDocumentReferences(text).some(
    (found) => found.documentID === reference.documentID && found.version === reference.version,
  )
}

/**
 * Appends one revision block below the existing draft unless its reference is
 * already present. Returns the input unchanged when it is, so a repeated click
 * cannot duplicate the request; an empty draft becomes exactly the block. The
 * inserted block always carries the token: a custom block without it gets the
 * reference appended, so the agent never receives a request it cannot resolve.
 */
export function insertDocumentReference(
  text: string,
  reference: DocumentReference,
  block: string = documentReference(reference),
): string {
  if (hasDocumentReference(text, reference)) return text
  const token = documentReference(reference)
  const body = hasDocumentReference(block, reference) ? block : `${block} ${token}`
  return text.length === 0 ? body : `${text}\n\n${body}`
}
