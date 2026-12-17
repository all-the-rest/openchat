import type { Companion, CompanionCreate, CompanionUpdate } from "@openchat/contracts"

/** The shared JSON transport from `client.ts`; injected like the other splits. */
type Request = <T>(path: string, init?: RequestInit) => Promise<T>

/** Companion ids are opaque BFF ids, encoded like any other path segment. */
const companionPath = (id: string) => `/api/companions/${encodeURIComponent(id)}`

/**
 * Companion CRUD and lifecycle (#69 wave 1). The BFF owns the records; each
 * one pins a long-lived host session. No state is inferred client-side.
 */
export function companionEndpoints(request: Request) {
  return {
    async listCompanions(): Promise<Companion[]> {
      const body = await request<unknown>("/api/companions")
      return unwrapList<Companion>(body, "companions")
    },

    getCompanion(id: string): Promise<Companion> {
      return request<Companion>(companionPath(id))
    },

    createCompanion(input: CompanionCreate): Promise<Companion> {
      return request<Companion>("/api/companions", {
        method: "POST",
        body: JSON.stringify(input),
      })
    },

    updateCompanion(id: string, input: CompanionUpdate): Promise<Companion> {
      return request<Companion>(companionPath(id), {
        method: "PATCH",
        body: JSON.stringify(input),
      })
    },

    deleteCompanion(id: string): Promise<{ ok: true }> {
      return request<{ ok: true }>(companionPath(id), {
        method: "DELETE",
        // The BFF requires a JSON content type on state-changing requests.
        body: JSON.stringify({}),
      })
    },

    pauseCompanion(id: string): Promise<{ ok: true }> {
      return request<{ ok: true }>(`${companionPath(id)}/pause`, {
        method: "POST",
        body: JSON.stringify({}),
      })
    },

    resumeCompanion(id: string): Promise<{ ok: true }> {
      return request<{ ok: true }>(`${companionPath(id)}/resume`, {
        method: "POST",
        body: JSON.stringify({}),
      })
    },

    /** Freeze pauses the session and its active schedules; the row is returned. */
    freezeCompanion(id: string): Promise<Companion> {
      return request<Companion>(`${companionPath(id)}/freeze`, {
        method: "POST",
        body: JSON.stringify({}),
      })
    },

    /** Unfreeze resumes exactly the recorded schedules, then the session. */
    unfreezeCompanion(id: string): Promise<Companion> {
      return request<Companion>(`${companionPath(id)}/unfreeze`, {
        method: "POST",
        body: JSON.stringify({}),
      })
    },
  }
}

/** The BFF returns bare arrays for list endpoints (see `client.ts`). */
function unwrapList<T>(value: unknown, key: string): T[] {
  if (Array.isArray(value)) return value as T[]
  if (value !== null && typeof value === "object") {
    const candidate = (value as Record<string, unknown>)[key]
    if (Array.isArray(candidate)) return candidate as T[]
  }
  return []
}
