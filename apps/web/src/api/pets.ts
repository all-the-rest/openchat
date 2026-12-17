import type { PetCreate, PetRecord, PetUpdate } from "@openchat/contracts"
import { request } from "./transport"

/**
 * Pet transport (#89, slice B). Deliberately its own module: the shared
 * `client.ts` is at the file-length limit, and the settings bundle that needs
 * these calls is lazy anyway. Ids are opaque BFF ids, encoded like any path
 * segment.
 */
type Request = <T>(path: string, init?: RequestInit) => Promise<T>

const petPath = (id: string) => `/api/pets/${encodeURIComponent(id)}`

export function petEndpoints(request: Request) {
  return {
    async listPets(): Promise<PetRecord[]> {
      return unwrapPets(await request<unknown>("/api/pets"))
    },

    /**
     * Raw PNG bytes with the metadata in the query, exactly like the BFF
     * route: no multipart envelope, no client-supplied geometry.
     */
    uploadPet(file: Blob, input: PetCreate): Promise<PetRecord> {
      const params = new URLSearchParams({ name: input.name })
      if (input.description !== undefined) params.set("description", input.description)
      return request<PetRecord>(`/api/pets?${params.toString()}`, {
        method: "POST",
        body: file,
        headers: { "content-type": "image/png" },
      })
    },

    /** Same-origin BFF sheet URL; never a path into the client bundle. */
    petSheetUrl(id: string): string {
      return `${petPath(id)}/sheet`
    },

    updatePet(id: string, input: PetUpdate): Promise<PetRecord> {
      return request<PetRecord>(petPath(id), {
        method: "PATCH",
        body: JSON.stringify(input),
      })
    },

    deletePet(id: string): Promise<{ ok: true }> {
      return request<{ ok: true }>(petPath(id), {
        method: "DELETE",
        // The BFF requires a JSON content type on state-changing requests.
        body: JSON.stringify({}),
      })
    },
  }
}

/** The BFF answers `{ pets: [...] }`; a bare array is accepted for parity. */
function unwrapPets(value: unknown): PetRecord[] {
  if (Array.isArray(value)) return value as PetRecord[]
  if (value !== null && typeof value === "object") {
    const candidate = (value as Record<string, unknown>).pets
    if (Array.isArray(candidate)) return candidate as PetRecord[]
  }
  return []
}

export const petsApi = petEndpoints(request)
