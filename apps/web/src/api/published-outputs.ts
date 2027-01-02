import { requestBlob } from "./transport"

export function publishedOutputPath(
  sessionID: string, outputID: string, kind: "download" | "preview", before?: string,
): string {
  const base = `/api/sessions/${encodeURIComponent(sessionID)}/published-outputs/${encodeURIComponent(outputID)}/${kind}`
  return before === undefined ? base : `${base}?${new URLSearchParams({ before })}`
}

export function downloadPublishedOutput(sessionID: string, outputID: string, before?: string, signal?: AbortSignal): Promise<Blob> {
  return requestBlob(publishedOutputPath(sessionID, outputID, "download", before), signal)
}
