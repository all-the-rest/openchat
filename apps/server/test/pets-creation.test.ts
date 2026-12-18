import { existsSync } from "node:fs"
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  isPetCreationID,
  isPetSessionID,
  type PetCreationSessionResponse,
  type PetRecord,
  type SessionInfo,
} from "@openchat/contracts"
import { afterEach, describe, expect, it, vi } from "vitest"
import {
  petCreationSessionDir,
  petCreationUserRoot,
} from "../src/pets-creation"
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

function png(options: { height?: number; size?: number } = {}): Buffer {
  const bytes = Buffer.alloc(options.size ?? 64, 0)
  PNG_SIGNATURE.copy(bytes, 0)
  bytes.writeUInt32BE(13, 8)
  bytes.write("IHDR", 12, "ascii")
  bytes.writeUInt32BE(1536, 16)
  bytes.writeUInt32BE(options.height ?? 2288, 20)
  bytes[24] = 8
  bytes[25] = 6
  return bytes
}

interface Fixture extends TestServer {
  store: PetsStore
  dir: string
  cookie: string
}

async function fixture(
  options: { maxSheetBytes?: number; maxBytesPerUser?: number } = {},
): Promise<Fixture> {
  const dir = await mkdtemp(join(tmpdir(), "openchat-pets-creation-"))
  dirs.push(dir)
  const store = createPetsStore({
    dir,
    maxSheetBytes: options.maxSheetBytes,
    maxBytesPerUser: options.maxBytesPerUser,
  })
  const server = makeServer({
    env:
      options.maxSheetBytes === undefined
        ? {}
        : { PETS_MAX_SHEET_BYTES: String(options.maxSheetBytes) },
    petsStore: store,
  })
  const cookie = await login(server, "secret-password")
  return { ...server, store, dir, cookie }
}

function start(server: Fixture, cookie = server.cookie) {
  return server.app.request("/api/pets/creation-sessions", {
    method: "POST",
    headers: { cookie, "content-type": "application/json" },
    body: "{}",
  })
}

function importSheet(
  server: Pick<TestServer, "app"> & { cookie?: string },
  body: unknown,
  cookie = server.cookie ?? "",
) {
  return server.app.request("/api/pets/import", {
    method: "POST",
    headers: { cookie, "content-type": "application/json" },
    body: JSON.stringify(body),
  })
}

async function started(server: Fixture): Promise<PetCreationSessionResponse> {
  const response = await start(server)
  expect(response.status).toBe(201)
  return json<PetCreationSessionResponse>(response)
}

async function errorCode(response: Response): Promise<string> {
  return (await json<{ error: { code: string } }>(response)).error.code
}

describe("pet-creation session routes", () => {
  it("requires authentication on start, import and dismiss", async () => {
    const server = await fixture()
    for (const response of [
      await server.app.request("/api/pets/creation-sessions", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      }),
      await server.app.request("/api/pets/import", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ creationID: "x", name: "Mochi" }),
      }),
      await server.app.request("/api/pets/creation-sessions/x", {
        method: "DELETE",
        headers: { "content-type": "application/json" },
        body: "{}",
      }),
    ]) {
      expect(response.status).toBe(401)
      expect(await errorCode(response)).toBe("unauthorized")
    }
  })

  it("gates the skill to one dedicated session directory", async () => {
    const server = await fixture()
    const creation = await started(server)
    expect(isPetSessionID(creation.sessionID)).toBe(true)
    expect(isPetCreationID(creation.creationID)).toBe(true)

    const sessions = await server.backend.listSessions()
    const session = sessions.find((entry) => entry.id === creation.sessionID)
    const directory = petCreationSessionDir(server.dir, server.principal, creation.creationID)
    expect(session?.directory).toBe(directory)

    // The session directory contains only this project skill and no other
    // skill source of ours (ancestor/global skills are the host's inheritance).
    expect((await readdir(directory)).sort()).toEqual([".opencode"])
    const skillsDir = join(directory, ".opencode", "skills")
    expect(await readdir(skillsDir)).toEqual(["pet-creation"])
    const skillPath = join(skillsDir, "pet-creation", "SKILL.md")
    const skill = await readFile(skillPath, "utf8")
    expect(skill).toContain("name: Pet Creation")
    expect(skill).toContain("1536")
    expect(skill).toContain("2288")
    expect(skill).toContain("pet.png")

    // Modes: the session tree is owner-only, the skill and the BFF marker 0600.
    expect((await stat(directory)).mode & 0o777).toBe(0o700)
    expect((await stat(skillPath)).mode & 0o777).toBe(0o600)
    const marker = join(petCreationUserRoot(server.dir, server.principal), `${creation.creationID}.json`)
    expect((await stat(marker)).mode & 0o777).toBe(0o600)
    expect(JSON.parse(await readFile(marker, "utf8"))).toEqual({
      version: 1,
      sessionID: creation.sessionID,
    })
    // The marker write is atomic: no temp file survives beside the record.
    expect((await readdir(petCreationUserRoot(server.dir, server.principal))).sort()).toEqual(
      [creation.creationID, `${creation.creationID}.json`].sort(),
    )

    // Starting a session never creates a pet.
    expect(server.store.list(server.principal)).toEqual([])
  })

  it("keeps ordinary sessions in the shared workspace", async () => {
    const server = await fixture()
    const creation = await started(server)
    const response = await server.app.request("/api/sessions", {
      method: "POST",
      headers: { cookie: server.cookie, "content-type": "application/json" },
      body: "{}",
    })
    expect(response.status).toBe(200)
    const normal = await json<SessionInfo>(response)
    expect(normal.directory).toBe(server.config.WORKSPACE_DIR)
    expect(normal.directory).not.toBe(
      petCreationSessionDir(server.dir, server.principal, creation.creationID),
    )
    // The pet skill is not planted into any other session's workspace.
    expect(existsSync(join(normal.directory, ".opencode", "skills", "pet-creation"))).toBe(false)
  })

  it("imports the generated sheet and records the creation session", async () => {
    const server = await fixture()
    const creation = await started(server)
    const directory = petCreationSessionDir(server.dir, server.principal, creation.creationID)

    // Nothing to import until the skill wrote the file.
    const missing = await importSheet(server, { creationID: creation.creationID, name: "Mochi" })
    expect(missing.status).toBe(404)
    expect(await errorCode(missing)).toBe("not_found")

    const bytes = png()
    await writeFile(join(directory, "pet.png"), bytes)
    const response = await importSheet(server, {
      creationID: creation.creationID,
      name: "Mochi",
      description: "Quiet cat.",
    })
    expect(response.status).toBe(201)
    const record = await json<PetRecord>(response)
    expect(record).toMatchObject({
      name: "Mochi",
      description: "Quiet cat.",
      creationSessionID: creation.sessionID,
      atlas: { width: 1536, height: 2288, version: 2 },
    })
    expect(server.store.list(server.principal)).toEqual([record])
    // The provenance is persisted, not only returned.
    const persisted = JSON.parse(await readFile(join(server.dir, "pets.json"), "utf8"))
    expect(persisted.pets[server.principal][0].creationSessionID).toBe(creation.sessionID)
    // The imported sheet is served like an uploaded one.
    const sheet = await server.app.request(`/api/pets/${record.id}/sheet`, {
      headers: { cookie: server.cookie },
    })
    expect(new Uint8Array(await sheet.arrayBuffer())).toEqual(new Uint8Array(bytes))
  })

  it("accepts a v1 sheet from the session", async () => {
    const server = await fixture()
    const creation = await started(server)
    await writeFile(
      join(petCreationSessionDir(server.dir, server.principal, creation.creationID), "pet.png"),
      png({ height: 1872 }),
    )
    const record = await json<PetRecord>(
      await importSheet(server, { creationID: creation.creationID, name: "Old" }),
    )
    expect(record.atlas.version).toBe(1)
  })

  it("rejects a missing, malformed or oversized generated sheet", async () => {
    const server = await fixture({ maxSheetBytes: 1024 })
    const creation = await started(server)
    const path = join(
      petCreationSessionDir(server.dir, server.principal, creation.creationID),
      "pet.png",
    )

    await writeFile(path, Buffer.from("not a png"))
    const malformed = await importSheet(server, { creationID: creation.creationID, name: "M" })
    expect(malformed.status).toBe(400)
    // Same fixed signature check as the upload path, not a client-side guess.
    expect(
      (await json<{ error: { code: string; message: string } }>(malformed)).error,
    ).toEqual({ code: "invalid_request", message: "Not a PNG image" })

    await writeFile(path, png({ size: 2048 }))
    const oversized = await importSheet(server, { creationID: creation.creationID, name: "M" })
    expect(oversized.status).toBe(413)
    expect(await errorCode(oversized)).toBe("payload_too_large")
    expect(server.store.list(server.principal)).toEqual([])
  })

  it("scopes creation sessions to their owner", async () => {
    const owner = await fixture()
    const creation = await started(owner)
    await writeFile(
      join(petCreationSessionDir(owner.dir, owner.principal, creation.creationID), "pet.png"),
      png(),
    )
    const other = makeServer({
      env: { OPENCHAT_USER: "other" },
      petsStore: owner.store,
    })
    const otherCookie = await login(other)
    const response = await importSheet(
      other,
      { creationID: creation.creationID, name: "Stolen" },
      otherCookie,
    )
    expect(response.status).toBe(404)
    expect(await errorCode(response)).toBe("not_found")
    expect(owner.store.list(other.principal)).toEqual([])
  })

  it("rejects unknown and malformed creation ids", async () => {
    const server = await fixture()
    for (const body of [
      { creationID: "missing", name: "Mochi" },
      { creationID: "../pets", name: "Mochi" },
      { creationID: "x".repeat(65), name: "Mochi" },
      { creationID: "ok", name: "" },
      { creationID: "ok", name: "Mochi", sessionID: "ses_claimed" },
      {},
    ]) {
      const response = await importSheet(server, body)
      expect([400, 404]).toContain(response.status)
    }
    expect(server.store.list(server.principal)).toEqual([])
  })

  it("ignores a tampered marker", async () => {
    const server = await fixture()
    const creation = await started(server)
    const marker = join(petCreationUserRoot(server.dir, server.principal), `${creation.creationID}.json`)
    await writeFile(marker, JSON.stringify({ version: 1, sessionID: "../../escape" }))
    const response = await importSheet(server, { creationID: creation.creationID, name: "M" })
    expect(response.status).toBe(404)
  })

  it("answers unsupported when the host owns one shared workspace", async () => {
    const server = await fixture()
    vi.spyOn(server.backend, "info").mockResolvedValue({
      version: "1.0.0",
      mode: "hans",
      workspace: server.config.WORKSPACE_DIR,
    })
    const response = await start(server)
    expect(response.status).toBe(501)
    expect(await errorCode(response)).toBe("unsupported")
  })

  it("reclaims the creation directory, marker and session after an import", async () => {
    const server = await fixture()
    const creation = await started(server)
    const directory = petCreationSessionDir(server.dir, server.principal, creation.creationID)
    const marker = join(petCreationUserRoot(server.dir, server.principal), `${creation.creationID}.json`)
    await writeFile(join(directory, "pet.png"), png())

    expect((await importSheet(server, { creationID: creation.creationID, name: "Mochi" })).status).toBe(201)

    expect(existsSync(directory)).toBe(false)
    expect(existsSync(marker)).toBe(false)
    expect((await server.backend.listSessions()).some((row) => row.id === creation.sessionID)).toBe(false)
  })

  it("dismisses a pending creation and its session, owner-scoped", async () => {
    const server = await fixture()
    const creation = await started(server)
    const directory = petCreationSessionDir(server.dir, server.principal, creation.creationID)
    const marker = join(petCreationUserRoot(server.dir, server.principal), `${creation.creationID}.json`)
    const dismiss = (target: TestServer, cookie: string) =>
      target.app.request(`/api/pets/creation-sessions/${creation.creationID}`, {
        method: "DELETE",
        headers: { cookie, "content-type": "application/json" },
        body: "{}",
      })

    const other = makeServer({ env: { OPENCHAT_USER: "other" }, petsStore: server.store })
    const otherCookie = await login(other)
    expect((await dismiss(other, otherCookie)).status).toBe(404)
    expect(existsSync(directory)).toBe(true)

    const response = await dismiss(server, server.cookie)
    expect(response.status).toBe(200)
    expect(await json(response)).toEqual({ ok: true })
    expect(existsSync(directory)).toBe(false)
    expect(existsSync(marker)).toBe(false)
    expect((await server.backend.listSessions()).some((row) => row.id === creation.sessionID)).toBe(false)
    expect((await dismiss(server, server.cookie)).status).toBe(404)
  })

  it("bounds the pending creation area by the per-user byte cap", async () => {
    const server = await fixture({ maxBytesPerUser: 8192 })
    const creation = await started(server)
    // The skill alone fits; a large generated sheet in the pending area does
    // not, so another session is refused until it is imported or dismissed.
    await writeFile(
      join(petCreationSessionDir(server.dir, server.principal, creation.creationID), "pet.png"),
      Buffer.alloc(8192),
    )
    const response = await start(server)
    expect(response.status).toBe(409)
    expect(await errorCode(response)).toBe("pet_storage_full")
  })
})
