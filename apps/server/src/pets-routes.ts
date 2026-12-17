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
  petUpdateSchema,
  validatePetAtlas,
  PET_IHDR_BIT_DEPTH,
  PET_IHDR_COLOUR_TYPE,
  type PetAtlasMetadata,
  type PetCreateResponse,
  type PetDeleteResponse,
  type PetListResponse,
  type PetUpdateResponse,
} from "@openchat/contracts"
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

/** PNG signature, a 13-byte IHDR and its CRC: the minimum header we trust. */
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const IHDR_LENGTH = 13
const PNG_HEADER_BYTES = 8 + 4 + 4 + IHDR_LENGTH + 4

export interface PetsRouteDeps {
  store: PetsStore
  /** Defaults to the 8 MiB store cap; the app injects the configured cap. */
  maxSheetBytes?: number
}

type SheetValidation =
  | { ok: true; atlas: PetAtlasMetadata }
  | { ok: false; message: string }

/** Fixed messages only: no part of a rejected sheet can reach a client or log. */
function validatePngSheet(bytes: Buffer): SheetValidation {
  if (bytes.byteLength < PNG_HEADER_BYTES) return { ok: false, message: "Truncated PNG sheet" }
  if (bytes.readUInt32BE(8) !== IHDR_LENGTH) return { ok: false, message: "Truncated PNG sheet" }
  if (bytes.toString("ascii", 12, 16) !== "IHDR") {
    return { ok: false, message: "Truncated PNG sheet" }
  }
  if (bytes[24] !== PET_IHDR_BIT_DEPTH || bytes[25] !== PET_IHDR_COLOUR_TYPE) {
    return { ok: false, message: "PNG sheet must be RGBA with 8-bit channels" }
  }
  const width = bytes.readUInt32BE(16)
  const height = bytes.readUInt32BE(20)
  const atlas = validatePetAtlas(width, height)
  if (!atlas.ok) return { ok: false, message: "Unsupported pet atlas dimensions" }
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
  const { store } = deps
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
    if (!bytes.subarray(0, PNG_SIGNATURE.byteLength).equals(PNG_SIGNATURE)) {
      return unsupportedMedia(c)
    }
    const sheet = validatePngSheet(bytes)
    if (!sheet.ok) return invalid(c, sheet.message)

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
