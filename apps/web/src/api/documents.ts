import type { DocumentVersionResponse } from "@openchat/contracts"

/**
 * Durable document reads. A separate module keeps `api/client.ts` inside the
 * file-length gate. This read is additive and best-effort: a failed reload must
 * neither blank the transcript nor mark the app offline, so it uses a plain
 * same-origin fetch and returns an empty list instead of the shared transport
 * (whose failure hook feeds the offline banner).
 */
export interface DocumentEndpoints {
  listVersions(sessionID: string): Promise<DocumentVersionResponse[]>
}

export function documentEndpoints(fetchImpl: typeof fetch = globalThis.fetch): DocumentEndpoints {
  return {
    async listVersions(sessionID: string): Promise<DocumentVersionResponse[]> {
      const query = new URLSearchParams({ sessionID })
      try {
        const response = await fetchImpl(`/api/artifacts/documents?${query.toString()}`, {
          credentials: "same-origin",
          headers: { accept: "application/json" },
        })
        if (!response.ok) return []
        const body: unknown = await response.json()
        return Array.isArray(body) ? (body as DocumentVersionResponse[]) : []
      } catch {
        return []
      }
    },
  }
}

export const documents = documentEndpoints()
