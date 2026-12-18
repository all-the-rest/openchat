/**
 * Pet routes (#89, slice A). Every handler sits behind the shared `/api/*`
 * auth guard and refuses a missing principal. Records and sheets are scoped to
 * the authenticated principal: another user's id answers a fixed 404, whether
 * or not that id exists anywhere. The BFF derives atlas geometry from IHDR;
 * no request byte or path fragment reaches the filesystem unchecked.
 */
import type { Context, Hono } from "hono"
import {
  petCreateSchema,
  petImportSchema,
  petUpdateSchema,
  validatePetAtlas,
  PET_IHDR_BIT_DEPTH,
  PET_IHDR_COLOUR_TYPE,
  type PetAtlasMetadata,
  type PetCreateResponse,
  type PetCreationDeleteResponse,
  type PetCreationSessionResponse,
  type PetDeleteResponse,
  type PetImportResponse,
  type PetListResponse,
  type PetUpdateResponse,
} from "@openchat/contracts"
import { BackendError } from "@openchat/opencode"
import type { ChatBackend } from "@openchat/opencode"
import type { AppEnv } from "./app"
import {
  BODY_TOO_LARGE,
  INVALID_JSON,
  invalidMessage,
  jsonError,
  payloadTooLarge,
  readJson,
} from "./http"
import {
  DEFAULT_MAX_SHEET_BYTES,
  PetsStoreFullError,
  PetsStoreQuotaError,
  PetsStoreSheetTooLargeError,
} from "./pets-store"
import type { PetsStore } from "./pets-store"
import { PETS_UPLOAD_PATH } from "./pets-paths"
import {
  newPetCreationID,
  provisionPetCreation,
  readPetCreation,
  readPetCreationSheet,
  removePetCreation,
  writePetCreationMarker,
} from "./pets-creation"
import { PET_CREATION_SKILL_BYTES } from "./pets-creation-skill"

/** PNG signature, a 13-byte IHDR and its CRC: the minimum header we trust. */
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const IHDR_LENGTH = 13
const PNG_HEADER_BYTES = 8 + 4 + 4 + IHDR_LENGTH + 4

/**
 * Creation ids whose import is currently running. The BFF is one process, so
 * a module set serializes the read-marker/create/remove section across
 * requests: a concurrent import would otherwise create a duplicate pet.
 */
const importsInFlight = new Set<string>()

export interface PetsRouteDeps {
  store: PetsStore
  /** Defaults to the 8 MiB store cap; the app injects the configured cap. */
  maxSheetBytes?: number
  /** Host that runs the pet-creation session (#89, slice D). */
  backend: ChatBackend
}

type SheetValidation =
  | { ok: true; atlas: PetAtlasMetadata }
  | { ok: false; reason: "not-png" | "invalid"; message: string }

/**
 * Fixed messages only: no part of a rejected sheet can reach a client or log.
 * One signature check for both the upload and the generated-sheet import.
 */
function validatePngSheet(bytes: Buffer): SheetValidation {
  if (
    bytes.byteLength < PNG_SIGNATURE.byteLength ||
    !bytes.subarray(0, PNG_SIGNATURE.byteLength).equals(PNG_SIGNATURE)
  ) {
    return { ok: false, reason: "not-png", message: "Not a PNG image" }
  }
  if (bytes.byteLength < PNG_HEADER_BYTES) {
    return { ok: false, reason: "invalid", message: "Truncated PNG sheet" }
  }
  if (bytes.readUInt32BE(8) !== IHDR_LENGTH) {
    return { ok: false, reason: "invalid", message: "Truncated PNG sheet" }
  }
  if (bytes.toString("ascii", 12, 16) !== "IHDR") {
    return { ok: false, reason: "invalid", message: "Truncated PNG sheet" }
  }
  if (bytes[24] !== PET_IHDR_BIT_DEPTH || bytes[25] !== PET_IHDR_COLOUR_TYPE) {
    return {
      ok: false,
      reason: "invalid",
      message: "PNG sheet must be RGBA with 8-bit channels",
    }
  }
  const width = bytes.readUInt32BE(16)
  const height = bytes.readUInt32BE(20)
  const atlas = validatePetAtlas(width, height)
  if (!atlas.ok) {
    return { ok: false, reason: "invalid", message: "Unsupported pet atlas dimensions" }
  }
  return { ok: true, atlas: { width, height, version: atlas.version } }
}

function principal(c: Context<AppEnv>): string | null {
  return c.get("user") ?? null
}

function unauthorized(c: Context<AppEnv>): Response {
  return jsonError(c, 401, "unauthorized", "Authentication required")
}

function notFound(c: Context<AppEnv>): Response {
  return jsonError(c, 404, "not_found", "Pet not found")
}

function invalid(c: Context<AppEnv>, message: string): Response {
  return jsonError(c, 400, "invalid_request", message)
}

function unsupportedMedia(c: Context<AppEnv>): Response {
  return jsonError(c, 415, "unsupported_media_type", "Only image/png sheets are accepted")
}

function isPngMediaType(value: string | undefined): boolean {
  return (value ?? "").split(";")[0]?.trim().toLowerCase() === "image/png"
}

export function registerPetsRoutes(app: Hono<AppEnv>, deps: PetsRouteDeps): void {
  const { store, backend } = deps
  const maxSheetBytes = deps.maxSheetBytes ?? DEFAULT_MAX_SHEET_BYTES

  function storeError(c: Context<AppEnv>, error: unknown): Response {
    if (error instanceof PetsStoreFullError) {
      return jsonError(c, 409, "pet_limit", "Pet limit reached")
    }
    if (error instanceof PetsStoreQuotaError) {
      return jsonError(c, 409, "pet_storage_full", "Pet storage limit reached")
    }
    if (error instanceof PetsStoreSheetTooLargeError) return payloadTooLarge(c, maxSheetBytes)
    return jsonError(c, 500, "internal_error", "Pet could not be stored")
  }

  app.get("/api/pets", (c) => {
    const user = principal(c)
    if (!user) return unauthorized(c)
    c.header("Cache-Control", "no-store")
    return c.json({ pets: store.list(user) } satisfies PetListResponse)
  })

  app.post(PETS_UPLOAD_PATH, async (c) => {
    const user = principal(c)
    if (!user) return unauthorized(c)
    if (!isPngMediaType(c.req.header("content-type"))) return unsupportedMedia(c)

    const bytes = Buffer.from(await c.req.arrayBuffer())
    if (bytes.byteLength === 0) return invalid(c, "Empty request body")
    if (bytes.byteLength > maxSheetBytes) return payloadTooLarge(c, maxSheetBytes)
    const sheet = validatePngSheet(bytes)
    if (!sheet.ok) {
      return sheet.reason === "not-png" ? unsupportedMedia(c) : invalid(c, sheet.message)
    }

    const parsed = petCreateSchema.safeParse(c.req.query())
    if (!parsed.success) return invalid(c, invalidMessage(parsed.error))
    try {
      const record = store.create(
        user,
        {
          name: parsed.data.name,
          ...(parsed.data.description === undefined ? {} : { description: parsed.data.description }),
          atlas: sheet.atlas,
        },
        bytes,
      )
      c.header("Cache-Control", "no-store")
      return c.json(record satisfies PetCreateResponse, 201)
    } catch (error) {
      return storeError(c, error)
    }
  })

  // Pet-creation sessions (#89, slice D). The session runs in its own
  // directory that contains only this project skill; OpenCode still inherits
  // ancestor and global skills, so this is a scoping hint, not an isolation
  // boundary. No prompt is injected and no per-session skill is attached: the
  // owner chats normally, and the browser never chooses the directory.
  app.post("/api/pets/creation-sessions", async (c) => {
    const user = principal(c)
    if (!user) return unauthorized(c)
    // Hans owns one shared workspace for every session, so a per-session
    // skill gate cannot hold there. Answer honestly instead of exposing every
    // workspace skill to the pet session.
    if ((await backend.info()).mode === "hans") {
      throw new BackendError(
        "unsupported",
        "Pet creation needs a host with per-session workspaces",
      )
    }
    try {
      // The same per-user cap bounds sheets and the pending creation area.
      store.assertCreationFits(user, PET_CREATION_SKILL_BYTES)
    } catch (error) {
      return storeError(c, error)
    }
    const creationID = newPetCreationID()
    const directory = provisionPetCreation(store.dir, user, creationID)
    let session
    try {
      session = await backend.createSession({ title: "Pet creation", directory })
    } catch (error) {
      removePetCreation(store.dir, user, creationID)
      throw error
    }
    try {
      writePetCreationMarker(store.dir, user, creationID, session.id)
    } catch (error) {
      // The session exists but nothing records it: cascade best-effort.
      await backend.deleteSession(session.id).catch(() => {})
      removePetCreation(store.dir, user, creationID)
      throw error
    }
    c.header("Cache-Control", "no-store")
    return c.json(
      { sessionID: session.id, creationID } satisfies PetCreationSessionResponse,
      201,
    )
  })

  // Explicit import of the sheet a creation session produced. The session id
  // comes from the BFF's own marker, so a client cannot claim provenance. The
  // pet is created only here, never when the skill writes the file.
  app.post("/api/pets/import", async (c) => {
    const user = principal(c)
    if (!user) return unauthorized(c)
    const body = await readJson(c)
    if (body === BODY_TOO_LARGE) return payloadTooLarge(c)
    if (body === INVALID_JSON) return invalid(c, "Invalid JSON body")
    const parsed = petImportSchema.safeParse(body)
    if (!parsed.success) return invalid(c, invalidMessage(parsed.error))
    const creation = readPetCreation(store.dir, user, parsed.data.creationID)
    if (!creation) return jsonError(c, 404, "not_found", "Pet-creation session not found")
    const sheetRead = readPetCreationSheet(
      store.dir,
      user,
      parsed.data.creationID,
      maxSheetBytes,
    )
    if (!sheetRead.ok) {
      return sheetRead.reason === "too-large"
        ? payloadTooLarge(c, maxSheetBytes)
        : jsonError(c, 404, "not_found", "No generated sheet found")
    }
    const sheet = validatePngSheet(sheetRead.bytes)
    if (!sheet.ok) return invalid(c, sheet.message)
    // One import per creation id: a second in-flight request would find the
    // same marker and create a duplicate pet before the first removes it.
    if (importsInFlight.has(parsed.data.creationID)) {
      return jsonError(c, 409, "conflict", "An import for this session is already running")
    }
    importsInFlight.add(parsed.data.creationID)
    try {
      const record = store.create(
        user,
        {
          name: parsed.data.name,
          ...(parsed.data.description === undefined
            ? {}
            : { description: parsed.data.description }),
          atlas: sheet.atlas,
          creationSessionID: creation.sessionID,
        },
        sheetRead.bytes,
      )
      // The sheet now lives in the store: reclaim the session's directory,
      // marker and host session. Best effort - the imported pet is already
      // the outcome and a leftover is bounded by the per-user cap.
      removePetCreation(store.dir, user, parsed.data.creationID)
      await backend.deleteSession(creation.sessionID).catch(() => {})
      c.header("Cache-Control", "no-store")
      return c.json(record satisfies PetImportResponse, 201)
    } catch (error) {
      return storeError(c, error)
    } finally {
      importsInFlight.delete(parsed.data.creationID)
    }
  })

  // Dismissing a pending creation reclaims the same artefacts as an import.
  // Scoped like every pet route: another user's id is a fixed 404.
  app.delete("/api/pets/creation-sessions/:creationID", async (c) => {
    const user = principal(c)
    if (!user) return unauthorized(c)
    const creationID = c.req.param("creationID")
    const creation = readPetCreation(store.dir, user, creationID)
    if (!creation) return jsonError(c, 404, "not_found", "Pet-creation session not found")
    removePetCreation(store.dir, user, creationID)
    await backend.deleteSession(creation.sessionID).catch(() => {})
    return c.json({ ok: true } satisfies PetCreationDeleteResponse)
  })

  app.get("/api/pets/:id", (c) => {
    const user = principal(c)
    if (!user) return unauthorized(c)
    const record = store.get(user, c.req.param("id"))
    if (!record) return notFound(c)
    c.header("Cache-Control", "no-store")
    return c.json(record)
  })

  app.get("/api/pets/:id/sheet", (c) => {
    const user = principal(c)
    if (!user) return unauthorized(c)
    const record = store.get(user, c.req.param("id"))
    if (!record) return notFound(c)
    const bytes = store.readSheet(user, record.id)
    if (!bytes) return notFound(c)
    // Served from the BFF origin but never parsed as HTML or script: a
    // sandbox CSP and nosniff keep a hostile sheet from becoming a page.
    c.header("Content-Type", "image/png")
    c.header("X-Content-Type-Options", "nosniff")
    c.header("Content-Security-Policy", "sandbox")
    c.header("Cache-Control", "no-store")
    return c.body(new Uint8Array(bytes))
  })

  app.patch("/api/pets/:id", async (c) => {
    const user = principal(c)
    if (!user) return unauthorized(c)
    const id = c.req.param("id")
    if (!store.get(user, id)) return notFound(c)
    const body = await readJson(c)
    if (body === BODY_TOO_LARGE) return payloadTooLarge(c)
    if (body === INVALID_JSON) return invalid(c, "Invalid JSON body")
    const parsed = petUpdateSchema.safeParse(body)
    if (!parsed.success) return invalid(c, invalidMessage(parsed.error))
    const updated = store.update(user, id, parsed.data)
    if (!updated) return notFound(c)
    c.header("Cache-Control", "no-store")
    return c.json(updated satisfies PetUpdateResponse)
  })

  app.delete("/api/pets/:id", (c) => {
    const user = principal(c)
    if (!user) return unauthorized(c)
    const id = c.req.param("id")
    if (!store.get(user, id)) return notFound(c)
    try {
      store.remove(user, id)
    } catch {
      return jsonError(c, 500, "internal_error", "Pet could not be deleted")
    }
    return c.json({ ok: true } satisfies PetDeleteResponse)
  })
}
