import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { expect, type APIRequestContext } from "@playwright/test"

const WEB_DIR = join(dirname(fileURLToPath(import.meta.url)), "..")

/** The committed owner-cleared cat atlas: a valid v2 upload. */
export const CAT_SHEET_BYTES = readFileSync(join(WEB_DIR, "public", "pets", "cat-spritesheet.png"))

/**
 * A PNG header with a valid signature/IHDR shape but an unsupported 64×64
 * atlas: it passes the client's extension/type/size pre-checks and is refused
 * by the BFF's IHDR validation.
 */
export function invalidAtlasPng(): Buffer {
  const header = Buffer.alloc(33)
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(header, 0)
  header.writeUInt32BE(13, 8)
  header.write("IHDR", 12, "ascii")
  header.writeUInt32BE(64, 16)
  header.writeUInt32BE(64, 20)
  header[24] = 8 // bit depth
  header[25] = 6 // RGBA
  return header
}

export const NOT_A_PNG_BYTES = Buffer.from("not a png", "utf8")

/** A per-run unique name: the fake backend is shared by parallel workers. */
export function uniquePetName(prefix: string): string {
  return `${prefix} ${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
}

/**
 * Seeds one pet through the real BFF in fake-backend mode and returns its
 * record. The request context shares the browser session cookie after login.
 */
export async function seedPet(
  request: APIRequestContext,
  name: string,
): Promise<{ id: string; name: string }> {
  const response = await request.post(`/api/pets?name=${encodeURIComponent(name)}`, {
    data: CAT_SHEET_BYTES,
    headers: { "content-type": "image/png" },
  })
  expect(response.ok()).toBe(true)
  return (await response.json()) as { id: string; name: string }
}
