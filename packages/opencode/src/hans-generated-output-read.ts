import { createHash } from "node:crypto"
import type { GeneratedOutput } from "@openchat/contracts"
import { BackendError } from "./errors"
import type { HansClient } from "./hans-client"
import { listHansMessagePage } from "./hans-message-page"

export type GeneratedOutputRead = {
  bytes: Uint8Array
  contentType: string
  ref: GeneratedOutput
}

/** A page cursor is only a locator. The trusted transcript supplies the ref. */
export async function readHansPublishedOutput(
  client: HansClient, sessionID: string, outputID: string,
  before: string | undefined, preview: boolean,
): Promise<GeneratedOutputRead> {
  const missing = () => new BackendError("not_found", "Published file unavailable; refresh history")
  if (!/^[0-9a-f]{32}$/.test(outputID)) throw missing()
  const page = await listHansMessagePage(client, sessionID, { limit: 100, ...(before === undefined ? {} : { before }) })
  const matches = page.messages.flatMap((message) => message.sessionID === sessionID
    ? message.parts.flatMap((part) => part.type === "tool" && part.status === "success" &&
      part.generatedOutput?.id === outputID ? [part.generatedOutput] : [])
    : [])
  if (matches.length !== 1) throw missing()
  const ref = matches[0]!
  const base = `/api/sessions/${encodeURIComponent(sessionID)}/assets/${ref.id}`
  if (preview) {
    if (ref.mime !== "image/png" && ref.mime !== "image/jpeg") throw missing()
    const result = await client.requestBytes("GET", `${base}/preview`, ref.mime, 3 * 1024 * 1024)
    const contentType = result.contentType.split(";")[0]?.trim().toLowerCase()
    const b = result.bytes
    const png = b.length >= 8 && [137, 80, 78, 71, 13, 10, 26, 10].every((v, i) => b[i] === v)
    const jpeg = b.length >= 3 && b[0] === 255 && b[1] === 216 && b[2] === 255
    if (contentType !== ref.mime || !(contentType === "image/png" ? png : jpeg)) throw missing()
    return { bytes: b, contentType, ref }
  }
  const result = await client.requestBytes("GET", `${base}/content`, "application/octet-stream", 16 * 1024 * 1024)
  if (result.contentType.split(";")[0]?.trim().toLowerCase() !== "application/octet-stream" ||
      result.bytes.length !== ref.byteLength ||
      createHash("sha256").update(result.bytes).digest("hex") !== ref.sha256) throw missing()
  return { bytes: result.bytes, contentType: "application/octet-stream", ref }
}
