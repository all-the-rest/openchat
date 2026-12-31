import type { ArtifactPart, DocumentVersionResponse, Message, Part } from "@openchat/contracts"

/**
 * Derives transcript parts from durable document versions. The BFF is the
 * source of truth: a page load that missed live events still shows every
 * version the agent wrote for this session. Part ids are the opaque version
 * ids, so the live event and the reload of the same version are one card.
 */

export function documentPartID(versionID: string): string {
  return `artifact-${versionID}`
}

export function documentPart(version: DocumentVersionResponse): ArtifactPart {
  return {
    type: "artifact",
    id: documentPartID(version.versionID),
    artifactID: version.contentID,
    title: version.title,
    mime: version.mime,
    document: {
      documentID: version.documentID,
      versionID: version.versionID,
      version: version.version,
      kind: version.kind,
    },
  }
}

/**
 * Adds missing document parts to their message. Existing parts (including a
 * live receipt of the same version) are never replaced; the input messages are
 * not mutated. Versions arrive newest first, so each message gets them in
 * lineage order, oldest first.
 */
export function mergeDocumentParts(
  messages: Message[],
  versions: readonly DocumentVersionResponse[],
): Message[] {
  if (versions.length === 0) return messages
  const byMessage = new Map<string, ArtifactPart[]>()
  for (const version of versions) {
    if (!version.sessionID || !version.messageID) continue
    const key = `${version.sessionID}\u0000${version.messageID}`
    const parts = byMessage.get(key) ?? []
    parts.push(documentPart(version))
    byMessage.set(key, parts)
  }
  if (byMessage.size === 0) return messages

  return messages.map((message) => {
    const parts = byMessage.get(`${message.sessionID}\u0000${message.id}`)
    if (!parts) return message
    const known = new Set(message.parts.map((part) => part.id))
    const fresh: Part[] = parts
      .slice()
      .reverse()
      .filter((part) => {
        if (known.has(part.id)) return false
        known.add(part.id)
        return true
      })
    if (fresh.length === 0) return message
    return { ...message, parts: [...message.parts, ...fresh] }
  })
}
