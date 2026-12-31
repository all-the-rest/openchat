import type { PetRecord } from "@openchat/contracts"
import { describe, expect, it, vi } from "vitest"
import { petEndpoints } from "../src/api/pets"

type Request = <T>(path: string, init?: RequestInit) => Promise<T>

const pet: PetRecord = {
  id: "pet_1",
  name: "Mia",
  description: "A small cat",
  atlas: { width: 1536, height: 2288, version: 2 },
  createdAt: "2026-12-17T00:00:00.000Z",
  updatedAt: "2026-12-17T00:00:00.000Z",
}

function setup() {
  const request = vi.fn()
  const pets = petEndpoints(request as unknown as Request)
  return { request, pets }
}

describe("pets API client", () => {
  it("unwraps the list response", async () => {
    const { request, pets } = setup()
    request.mockResolvedValue({ pets: [pet] })
    await expect(pets.listPets()).resolves.toEqual([pet])
    expect(request).toHaveBeenCalledWith("/api/pets")
  })

  it("accepts a bare list and degrades a malformed body to empty", async () => {
    const { request, pets } = setup()
    request.mockResolvedValueOnce([pet])
    await expect(pets.listPets()).resolves.toEqual([pet])
    request.mockResolvedValueOnce({ nope: true })
    await expect(pets.listPets()).resolves.toEqual([])
  })

  it("uploads raw PNG bytes with metadata in the query", async () => {
    const { request, pets } = setup()
    request.mockResolvedValue(pet)
    const file = new Blob(["png"], { type: "image/png" })
    await expect(pets.uploadPet(file, { name: "Mia", description: "cat" })).resolves.toEqual(pet)
    const [url, init] = request.mock.calls[0] ?? []
    expect(url).toBe("/api/pets?name=Mia&description=cat")
    expect(init.method).toBe("POST")
    expect(init.body).toBe(file)
    expect(init.headers).toEqual({ "content-type": "image/png" })
  })

  it("omits an absent description from the upload query", async () => {
    const { request, pets } = setup()
    request.mockResolvedValue(pet)
    await pets.uploadPet(new Blob(["png"]), { name: "Mia" })
    expect(request.mock.calls[0]?.[0]).toBe("/api/pets?name=Mia")
  })

  it("builds the sheet URL on the BFF path and encodes the id", () => {
    const { pets } = setup()
    expect(pets.petSheetUrl("pet_1")).toBe("/api/pets/pet_1/sheet")
    expect(pets.petSheetUrl("a/b c")).toBe("/api/pets/a%2Fb%20c/sheet")
  })

  it("patches metadata as JSON and returns the refreshed record", async () => {
    const { request, pets } = setup()
    const updated = { ...pet, name: "Mia 2" }
    request.mockResolvedValue(updated)
    await expect(pets.updatePet("pet_1", { name: "Mia 2" })).resolves.toEqual(updated)
    const [url, init] = request.mock.calls[0] ?? []
    expect(url).toBe("/api/pets/pet_1")
    expect(init.method).toBe("PATCH")
    expect(JSON.parse(String(init.body))).toEqual({ name: "Mia 2" })
  })

  it("starts a creation session with an empty JSON body", async () => {
    const { request, pets } = setup()
    request.mockResolvedValue({ sessionID: "ses_7", creationID: "cre_7" })
    await expect(pets.startCreationSession()).resolves.toEqual({
      sessionID: "ses_7",
      creationID: "cre_7",
    })
    const [url, init] = request.mock.calls[0] ?? []
    expect(url).toBe("/api/pets/creation-sessions")
    expect(init.method).toBe("POST")
    expect(JSON.parse(String(init.body))).toEqual({})
  })

  it("imports a generated sheet as JSON", async () => {
    const { request, pets } = setup()
    request.mockResolvedValue(pet)
    await expect(pets.importPet({ creationID: "cre_7", name: "Mia" })).resolves.toEqual(pet)
    const [url, init] = request.mock.calls[0] ?? []
    expect(url).toBe("/api/pets/import")
    expect(init.method).toBe("POST")
    expect(JSON.parse(String(init.body))).toEqual({ creationID: "cre_7", name: "Mia" })
  })

  it("deletes with the JSON content type the BFF requires", async () => {
    const { request, pets } = setup()
    request.mockResolvedValue({ ok: true })
    await expect(pets.deletePet("pet_1")).resolves.toEqual({ ok: true })
    const [url, init] = request.mock.calls[0] ?? []
    expect(url).toBe("/api/pets/pet_1")
    expect(init.method).toBe("DELETE")
    expect(JSON.parse(String(init.body))).toEqual({})
  })

  it("dismisses a creation session with an encoded id", async () => {
    const { request, pets } = setup()
    request.mockResolvedValue({ ok: true })
    await expect(pets.dismissCreationSession("cre/1")).resolves.toEqual({ ok: true })
    const [url, init] = request.mock.calls[0] ?? []
    expect(url).toBe("/api/pets/creation-sessions/cre%2F1")
    expect(init.method).toBe("DELETE")
    expect(JSON.parse(String(init.body))).toEqual({})
  })
})
