/**
 * The wire format that tells the agent where uploaded bytes live.
 *
 * `PromptInput` has only `text`, so the reference is a documented block
 * appended to the prompt. The bytes are never inlined: the agent reads the
 * file from the shared `/workspace` volume, where the BFF's `WORKSPACE_DIR`
 * is mounted at the same path. The block is a protocol constant, not UI copy,
 * so it stays identical in every locale.
 */
export const CHAT_FILE_CONTAINER_ROOT = "/workspace/chats"

export const ATTACHMENT_HEADER = "Attached files:"

/** One stored name -> its absolute path inside the agent container. */
export function attachmentFilePath(sessionID: string, storedName: string): string {
  return `${CHAT_FILE_CONTAINER_ROOT}/${sessionID}/files/${storedName}`
}

/**
 * Renders the reference block for the stored names the server returned.
 * Returns an empty string when nothing was attached, so callers can append it
 * to a prompt without special-casing the no-file path.
 */
export function formatAttachmentReferences(
  sessionID: string,
  storedNames: readonly string[],
): string {
  if (storedNames.length === 0) return ""
  const lines = storedNames.map(
    (name) => `- ${name} (${attachmentFilePath(sessionID, name)})`,
  )
  return `${ATTACHMENT_HEADER}\n${lines.join("\n")}`
}

/** Appends the block after a blank line, leaving the typed prompt untouched. */
export function withAttachmentReferences(
  text: string,
  sessionID: string,
  storedNames: readonly string[],
): string {
  const block = formatAttachmentReferences(sessionID, storedNames)
  return block.length === 0 ? text : `${text}\n\n${block}`
}

/** The extensions the BFF serves as an image (chat-files-paths MIME table). */
const IMAGE_EXTENSIONS = new Set([".gif", ".jpeg", ".jpg", ".png", ".svg", ".webp"])

/** True when the stored name would be answered as an image. */
export function isImageFileName(name: string): boolean {
  const dot = name.lastIndexOf(".")
  return dot > 0 && IMAGE_EXTENSIONS.has(name.slice(dot).toLowerCase())
}

export interface AttachmentBlock {
  /** The prompt as typed, without the protocol block. */
  prompt: string
  /** Stored names from the block, in order. */
  names: string[]
}

/**
 * Splits the protocol block off a user message and verifies every path
 * against this session. Returns null when there is no such trailing block, so
 * prose is never reinterpreted as files, and a forged or edited path is never
 * turned into a preview request.
 */
export function parseAttachmentReferences(
  text: string,
  sessionID: string,
): AttachmentBlock | null {
  const marker = `${ATTACHMENT_HEADER}\n`
  let start = 0
  let prompt = ""
  if (!text.startsWith(marker)) {
    // `withAttachmentReferences` separates an empty prompt with a blank line,
    // so the block may sit at offset 2.
    const at = text.lastIndexOf(`\n\n${marker}`)
    if (at < 0) return null
    prompt = text.slice(0, at)
    start = at + 2
  }
  const lines = text.slice(start).split("\n")
  if (lines[0] !== ATTACHMENT_HEADER) return null
  const names: string[] = []
  for (const line of lines.slice(1)) {
    const open = line.lastIndexOf(" (")
    if (!line.startsWith("- ") || open < 0 || !line.endsWith(")")) return null
    const name = line.slice(2, open)
    const path = line.slice(open + 2, -1)
    if (name.length === 0 || path !== attachmentFilePath(sessionID, name)) return null
    names.push(name)
  }
  return names.length > 0 ? { prompt, names } : null
}
