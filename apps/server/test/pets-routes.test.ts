import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { PetRecord } from "@openchat/contracts"
import { afterEach, describe, expect, it, vi } from "vitest"
import { createPetsStore } from "../src/pets-store"
import type { PetsStore } from "../src/pets-store"
import { json, login, makeServer } from "./helpers"
import type { TestServer } from "./helpers"

const dirs: string[] = []
afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true })
  vi.restoreAllMocks()
})

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

interface PngOptions {
  width?: number
  height?: number
  colourType?: number
  bitDepth?: number
  validSignature?: boolean
  size?: number
  truncate?: number
}

function png(options: PngOptions = {}): Buffer {
  const bytes = Buffer.alloc(options.size ?? 64, 0)
  if (options.validSignature === false) bytes.fill(0x41, 0, 8)
  else PNG_SIGNATURE.copy(bytes, 0)
  bytes.writeUInt32BE(13, 8)
  bytes.write("IHDR", 12, "ascii")
  bytes.writeUInt32BE(options.width ?? 1536, 16)
  bytes.writeUInt32BE(options.height ?? 2288, 20)
  bytes[24] = options.bitDepth ?? 8
  bytes[25] = options.colourType ?? 6
  return options.truncate === undefined ? bytes : bytes.subarray(0, options.truncate)
}

interface Fixture extends TestServer {
  store: PetsStore
  cookie: string
}

async function fixture(options: {
  user?: string
  maxPerUser?: number
  maxSheetBytes?: number
  maxBytesPerUser?: number
} = {}): Promise<Fixture> {
  const dir = await mkdtemp(join(tmpdir(), "openchat-pets-routes-"))
  dirs.push(dir)
  const store = createPetsStore({
    dir,
    maxPerUser: options.maxPerUser,
    maxSheetBytes: options.maxSheetBytes,
    maxBytesPerUser: options.maxBytesPerUser,
  })
  const server = makeServer({
    env: {
      ...(options.user ? { OPENCHAT_USER: options.user } : {}),
      ...(options.maxSheetBytes === undefined
        ? {}
        : { PETS_MAX_SHEET_BYTES: String(options.maxSheetBytes) }),
    },
    petsStore: store,
  })
  const cookie = await login(server, "secret-password", options.user ?? "owner")
  return { ...server, store, cookie }
}

function upload(
  server: Fixture,
  options: {
    name?: string
    description?: string
    bytes?: Buffer
    contentType?: string
    cookie?: string
    extra?: Record<string, string>
    headers?: Record<string, string>
  } = {},
) {
  const query = new URLSearchParams()
  if (options.name !== undefined) query.set("name", options.name)
  if (options.description !== undefined) query.set("description", options.description)
  for (const [key, value] of Object.entries(options.extra ?? {})) query.set(key, value)
  const suffix = query.size > 0 ? `?${query.toString()}` : ""
  return server.app.request(`/api/pets${suffix}`, {
    method: "POST",
    headers: {
      cookie: options.cookie ?? server.cookie,
      "content-type": options.contentType ?? "image/png",
      ...options.headers,
    },
    body: new Uint8Array(options.bytes ?? png()),
  })
}

async function create(server: Fixture, name = "Mochi"): Promise<PetRecord> {
  const response = await upload(server, { name })
  expect(response.status).toBe(201)
  return json<PetRecord>(response)
}

async function errorCode(response: Response): Promise<string> {
  return (await json<{ error: { code: string } }>(response)).error.code
}

describe("pet routes", () => {
  it("requires authentication on every route", async () => {
    const server = await fixture()
    const pet = await create(server)
    const paths: Array<[string, string]> = [
      ["/api/pets", "GET"],
      ["/api/pets", "POST"],
      [`/api/pets/${pet.id}`, "GET"],
      [`/api/pets/${pet.id}`, "PATCH"],
      [`/api/pets/${pet.id}`, "DELETE"],
      [`/api/pets/${pet.id}/sheet`, "GET"],
    ]
    for (const [path, method] of paths) {
      const response = await server.app.request(path, {
        method,
        headers: { "content-type": method === "POST" ? "image/png" : "application/json" },
        body: method === "POST" ? new Uint8Array(png()) : method === "PATCH" ? "{}" : undefined,
      })
      expect(response.status).toBe(401)
      expect(await errorCode(response)).toBe("unauthorized")
    }
  })

  it("uploads a v2 sheet with IHDR-derived metadata and lists/gets the record", async () => {
    const server = await fixture()
    const response = await upload(server, { name: "Mochi", description: "Quiet cat." })
    expect(response.status).toBe(201)
    const record = await json<PetRecord>(response)
    expect(record).toMatchObject({
      name: "Mochi",
      description: "Quiet cat.",
      atlas: { width: 1536, height: 2288, version: 2 },
      id: expect.any(String),
      createdAt: expect.any(String),
      updatedAt: expect.any(String),
    })
    expect(await json<{ pets: PetRecord[] }>(
      await server.app.request("/api/pets", { headers: { cookie: server.cookie } }),
    )).toEqual({ pets: [record] })
    expect(await json<PetRecord>(
      await server.app.request(`/api/pets/${record.id}`, { headers: { cookie: server.cookie } }),
    )).toEqual(record)
  })

  it("accepts a >128 KiB sheet when the client declares its content-length", async () => {
    // Regression: the pre-auth declared-length guard must not apply the
    // generic JSON cap to the raw pet upload path.
    const server = await fixture()
    const bytes = png({ size: 200 * 1024 })
    const response = await upload(server, {
      name: "Big",
      bytes,
      headers: { "content-length": String(bytes.byteLength) },
    })
    expect(response.status).toBe(201)
    expect((await json<PetRecord>(response)).atlas.version).toBe(2)
  })

  it("rejects a declared sheet above the configured cap with the sheet 413", async () => {
    const server = await fixture({ maxSheetBytes: 1024 })
    const bytes = png({ size: 2048 })
    const response = await upload(server, {
      name: "Too big",
      bytes,
      headers: { "content-length": String(bytes.byteLength) },
    })
    expect(response.status).toBe(413)
    expect(await errorCode(response)).toBe("payload_too_large")
  })

  it("accepts a v1 sheet and records version 1", async () => {
    const server = await fixture()
    const response = await upload(server, {
      name: "Old",
      bytes: png({ height: 1872 }),
    })
    expect(response.status).toBe(201)
    expect((await json<PetRecord>(response)).atlas).toEqual({
      width: 1536, height: 1872, version: 1,
    })
  })

  it("serves the sheet as image/png with sandbox headers", async () => {
    const server = await fixture()
    const bytes = png({ height: 1872 })
    const pet = await json<PetRecord>(await upload(server, { name: "Mochi", bytes }))
    const response = await server.app.request(`/api/pets/${pet.id}/sheet`, {
      headers: { cookie: server.cookie },
    })
    expect(response.status).toBe(200)
    expect(response.headers.get("content-type")).toContain("image/png")
    expect(response.headers.get("x-content-type-options")).toBe("nosniff")
    expect(response.headers.get("content-security-policy")).toBe("sandbox")
    expect(response.headers.get("cache-control")).toBe("no-store")
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(new Uint8Array(bytes))
  })

  it("patches metadata strictly and rejects an empty or unknown patch", async () => {
    const server = await fixture()
    const pet = await create(server)
    const patch = (body: unknown) => server.app.request(`/api/pets/${pet.id}`, {
      method: "PATCH",
      headers: { cookie: server.cookie, "content-type": "application/json" },
      body: JSON.stringify(body),
    })
    const response = await patch({ name: "New", description: "Text" })
    expect(response.status).toBe(200)
    expect(await json<PetRecord>(response)).toMatchObject({ name: "New", description: "Text" })
    for (const body of [{}, { atlas: {} }, { name: "" }, { name: "x".repeat(81) }, []]) {
      expect((await patch(body)).status).toBe(400)
    }
    const malformed = await server.app.request(`/api/pets/${pet.id}`, {
      method: "PATCH",
      headers: { cookie: server.cookie, "content-type": "application/json" },
      body: "not json",
    })
    expect(malformed.status).toBe(400)
    expect(await errorCode(malformed)).toBe("invalid_request")
  })

  it("deletes the record and its sheet", async () => {
    const server = await fixture()
    const pet = await create(server)
    const response = await server.app.request(`/api/pets/${pet.id}`, {
      method: "DELETE",
      headers: { cookie: server.cookie, "content-type": "application/json" },
    })
    expect(response.status).toBe(200)
    expect(await json<{ ok: true }>(response)).toEqual({ ok: true })
    expect(storeHas(server, pet.id)).toBe(false)
    expect((await server.app.request(`/api/pets/${pet.id}/sheet`, {
      headers: { cookie: server.cookie },
    })).status).toBe(404)
    expect((await server.app.request(`/api/pets/${pet.id}`, {
      method: "DELETE",
      headers: { cookie: server.cookie, "content-type": "application/json" },
    })).status).toBe(404)
  })

  it("scopes every record and sheet to its owner with a fixed 404", async () => {
    const owner = await fixture()
    const pet = await create(owner)
    const other = makeServer({ env: { OPENCHAT_USER: "other" }, petsStore: owner.store })
    const otherCookie = await login(other, "secret-password", "other")
    expect(await json<{ pets: PetRecord[] }>(
      await other.app.request("/api/pets", { headers: { cookie: otherCookie } }),
    )).toEqual({ pets: [] })
    for (const [path, method] of [
      [`/api/pets/${pet.id}`, "GET"],
      [`/api/pets/${pet.id}`, "PATCH"],
      [`/api/pets/${pet.id}`, "DELETE"],
      [`/api/pets/${pet.id}/sheet`, "GET"],
    ] as const) {
      const response = await other.app.request(path, {
        method,
        headers: { cookie: otherCookie, "content-type": "application/json" },
        body: method === "PATCH" ? "{}" : undefined,
      })
      expect(response.status).toBe(404)
      expect(await errorCode(response)).toBe("not_found")
    }
    expect(owner.store.get("owner", pet.id)).toEqual(pet)
  })

  it("answers 413 for a sheet above the configured cap", async () => {
    const server = await fixture({ maxSheetBytes: 1024 })
    const response = await upload(server, { name: "Big", bytes: png({ size: 1025 }) })
    expect(response.status).toBe(413)
    expect(await errorCode(response)).toBe("payload_too_large")
    expect(server.store.list("owner")).toEqual([])
  })

  it("answers 400 for an empty body", async () => {
    const server = await fixture()
    const response = await upload(server, { name: "Mochi", bytes: Buffer.alloc(0) })
    expect(response.status).toBe(400)
    expect(await errorCode(response)).toBe("invalid_request")
  })

  it("answers 415 for non-PNG bytes even with an image/png type", async () => {
    const server = await fixture()
    const response = await upload(server, { name: "Mochi", bytes: png({ validSignature: false }) })
    expect(response.status).toBe(415)
    expect(await errorCode(response)).toBe("unsupported_media_type")
  })

  it("answers 415 for a PNG sent as text/plain (a renamed .txt)", async () => {
    const server = await fixture()
    const response = await upload(server, { name: "Mochi", contentType: "text/plain" })
    expect(response.status).toBe(415)
    expect(await errorCode(response)).toBe("unsupported_media_type")
  })

  it("answers 400 for a truncated PNG", async () => {
    const server = await fixture()
    const response = await upload(server, { name: "Mochi", bytes: png({ truncate: 20 }) })
    expect(response.status).toBe(400)
    expect(await errorCode(response)).toBe("invalid_request")
  })

  it("answers 400 for a malformed IHDR chunk", async () => {
    const server = await fixture()
    const badLength = png()
    badLength.writeUInt32BE(12, 8)
    expect((await upload(server, { name: "Mochi", bytes: badLength })).status).toBe(400)
    const badTag = png()
    badTag.write("JUNK", 12, "ascii")
    expect((await upload(server, { name: "Mochi", bytes: badTag })).status).toBe(400)
  })

  it("answers 400 for a non-RGBA or non-8-bit sheet", async () => {
    const server = await fixture()
    expect((await upload(server, { name: "M", bytes: png({ colourType: 2 }) })).status).toBe(400)
    expect((await upload(server, { name: "M", bytes: png({ bitDepth: 16 }) })).status).toBe(400)
  })

  it("answers 400 for unsupported atlas dimensions", async () => {
    const server = await fixture()
    for (const dimensions of [{ width: 1535 }, { height: 2287 }, { height: 1871 }]) {
      const response = await upload(server, { name: "Mochi", bytes: png(dimensions) })
      expect(response.status).toBe(400)
      const body = await json<{ error: { code: string; message: string } }>(response)
      expect(body.error.code).toBe("invalid_request")
      expect(body.error.message).toBe("Unsupported pet atlas dimensions")
    }
  })

  it("rejects invalid create metadata before storing a sheet", async () => {
    const server = await fixture()
    for (const options of [
      {}, { name: "" }, { name: "x".repeat(81) },
      { name: "Mochi", description: "x".repeat(501) },
      { name: "Mochi", extra: { atlas: "not-a-field" } },
    ]) {
      const response = await upload(server, options)
      expect(response.status).toBe(400)
    }
    expect(server.store.list("owner")).toEqual([])
  })

  it("answers 409 when the per-user count cap is reached", async () => {
    const server = await fixture({ maxPerUser: 1 })
    await create(server, "First")
    const response = await upload(server, { name: "Second" })
    expect(response.status).toBe(409)
    expect(await errorCode(response)).toBe("pet_limit")
    expect(server.store.list("owner")).toHaveLength(1)
  })

  it("answers 409 when the per-user byte cap is reached", async () => {
    const server = await fixture({ maxBytesPerUser: 100 })
    expect((await upload(server, { name: "First", bytes: png({ size: 60 }) })).status).toBe(201)
    const response = await upload(server, { name: "Second", bytes: png({ size: 60 }) })
    expect(response.status).toBe(409)
    expect(await errorCode(response)).toBe("pet_storage_full")
  })

  it("answers 500 when the store write fails", async () => {
    const server = await fixture()
    vi.spyOn(server.store, "create").mockImplementation(() => {
      throw new Error("disk full")
    })
    const response = await upload(server, { name: "Mochi" })
    expect(response.status).toBe(500)
    expect(await errorCode(response)).toBe("internal_error")
  })

  it("uses fixed error codes without echoing bytes or paths", async () => {
    const server = await fixture()
    const response = await upload(server, { name: "Mochi", bytes: png({ width: 7 }) })
    expect(response.status).toBe(400)
    expect(await errorCode(response)).toBe("invalid_request")
    expect(JSON.stringify(server.store.list("owner"))).not.toContain("tmp")
  })
})

function storeHas(server: Fixture, id: string): boolean {
  return server.store.get("owner", id) !== undefined
}
