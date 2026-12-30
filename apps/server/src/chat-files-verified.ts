/** Bounded, content-addressed asset read; no model-supplied path. */
import { createHash } from "node:crypto"
import { constants } from "node:fs"
import { lstat, open } from "node:fs/promises"
import type { ChatFileInfo, DocumentAssetRef } from "@openchat/contracts"
import { isSafeSessionID } from "./chat-files-paths"

type Locate = (name: string) => Promise<{ path: string; info: ChatFileInfo; entry: ChatFileInfo } | null>

export async function readVerifiedChatFile(sessionID: string, ref: DocumentAssetRef, maxBytes: number, locate: Locate): Promise<Buffer | null> {
  if (!isSafeSessionID(sessionID) || !Number.isSafeInteger(ref.size) || ref.size < 1 || ref.size > maxBytes) return null
  const matches = (file: ChatFileInfo) => file.name === ref.name && file.sha256 === ref.sha256 && file.size === ref.size && file.mime === ref.mime
  try {
    const found = await locate(ref.name)
    if (!found || (!matches(found.info) || !matches(found.entry))) return null
    const before = await lstat(found.path)
    const handle = await open(found.path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
    try {
      const opened = await handle.stat()
      if (!opened.isFile() || opened.nlink !== 1 || opened.size !== ref.size || opened.ino !== before.ino || opened.dev !== before.dev) return null
      const bytes = Buffer.alloc(ref.size + 1)
      let offset = 0
      while (offset < bytes.length) {
        const result = await handle.read(bytes, offset, bytes.length - offset, offset)
        if (result.bytesRead === 0) break
        offset += result.bytesRead
      }
      if (offset !== ref.size) return null
      const after = await handle.stat()
      const current = await locate(ref.name)
      if (!current || current.path !== found.path || (!matches(current.info) || !matches(current.entry))) return null
      const pathStat = await lstat(current.path)
      if (!pathStat.isFile() || pathStat.nlink !== 1 || pathStat.ino !== opened.ino || pathStat.dev !== opened.dev ||
          after.nlink !== 1 || after.size !== opened.size || after.mtimeMs !== opened.mtimeMs || after.ctimeMs !== opened.ctimeMs ||
          pathStat.mtimeMs !== after.mtimeMs || pathStat.ctimeMs !== after.ctimeMs) return null
      const data = bytes.subarray(0, ref.size)
      return createHash("sha256").update(data).digest("hex") === ref.sha256 ? data : null
    } finally { await handle.close() }
  } catch { return null }
}
