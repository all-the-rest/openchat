import { describe, expect, it, vi } from "vitest"
import { ApiError } from "../src/api/transport"
import { createPetTransfer, PET_SHEET_MAX_BYTES } from "../src/rune/pet-transfer"

const encoder = new TextEncoder()

function pngFile(name = "Mia.png", type = "image/png"): File {
  return new File([encoder.encode("png")], name, { type })
}

function hasLoneSurrogate(value: string): boolean {
  return /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(value)
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise
  })
  return { promise, resolve }
}

/** A Response over a stream whose `cancel` is observable. */
function sheetResponse(
  chunks: readonly Uint8Array[],
  init: { status?: number; contentType?: string | null; contentLength?: string } = {},
) {
  const onCancel = vi.fn()
  let index = 0
  let closeScheduled = false
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      const chunk = chunks[index++]
      if (chunk) controller.enqueue(chunk)
      else if (!closeScheduled) {
        // Close on a later task so an over-cap read can still cancel first.
        closeScheduled = true
        setTimeout(() => {
          try {
            controller.close()
          } catch {
            // Already cancelled by the reader.
          }
        }, 0)
      }
    },
    cancel: onCancel,
  })
  const headers = new Headers()
  if (init.contentType !== null) headers.set("content-type", init.contentType ?? "image/png")
  if (init.contentLength !== undefined) headers.set("content-length", init.contentLength)
  const response = new Response(stream, { status: init.status ?? 200, headers })
  return { response, onCancel }
}

function setup() {
  const pickFile = vi.fn(async (): Promise<File | null> => pngFile())
  const uploadPet = vi.fn<(file: Blob, input: { name: string }) => Promise<unknown>>(
    async () => ({}),
  )
  const fetchSheet = vi.fn(
    async () => sheetResponse([encoder.encode("sheet")]).response,
  )
  const saveBlob = vi.fn<(blob: Blob, filename: string) => void>()
  const transfer = createPetTransfer({ pickFile, uploadPet, fetchSheet, saveBlob })
  return { transfer, pickFile, uploadPet, fetchSheet, saveBlob }
}

describe("Rune pet upload", () => {
  it("uploads the picked PNG under the name derived from the file name", async () => {
    const { transfer, pickFile, uploadPet } = setup()
    const file = pngFile("  Mia  .PNG")
    pickFile.mockResolvedValueOnce(file)
    expect(await transfer.petUpload("en")).toBe("done")
    expect(pickFile).toHaveBeenCalledOnce()
    expect(uploadPet.mock.calls).toEqual([[file, { name: "Mia" }]])
  })

  it("truncates the derived name to 80 characters", async () => {
    const { transfer, pickFile, uploadPet } = setup()
    pickFile.mockResolvedValueOnce(pngFile(`${"a".repeat(100)}.png`))
    expect(await transfer.petUpload("en")).toBe("done")
    expect(uploadPet).toHaveBeenCalledWith(expect.any(Blob), { name: "a".repeat(80) })
  })

  it("caps the derived name by code points at an emoji boundary", async () => {
    const { transfer, pickFile, uploadPet } = setup()
    const emoji = "🙂"
    pickFile.mockResolvedValueOnce(pngFile(`${"a".repeat(79)}${emoji}tail.png`))
    expect(await transfer.petUpload("en")).toBe("done")
    const name = uploadPet.mock.calls[0]![1].name
    expect(name).toBe(`${"a".repeat(79)}${emoji}`)
    expect([...name]).toHaveLength(80)
    expect(hasLoneSurrogate(name)).toBe(false)
  })

  it("caps 100 emoji to 80 whole code points without lone surrogates", async () => {
    const { transfer, pickFile, uploadPet } = setup()
    const emoji = "🙂"
    pickFile.mockResolvedValueOnce(pngFile(`${emoji.repeat(100)}.png`))
    expect(await transfer.petUpload("en")).toBe("done")
    const name = uploadPet.mock.calls[0]![1].name
    expect(name).toBe(emoji.repeat(80))
    expect([...name]).toHaveLength(80)
    expect(hasLoneSurrogate(name)).toBe(false)
  })

  it.each([
    ["en", "Pet"],
    ["de", "Haustier"],
  ])("falls back to the %s default name for a nameless file", async (locale, name) => {
    const { transfer, pickFile, uploadPet } = setup()
    pickFile.mockResolvedValueOnce(pngFile(".png"))
    expect(await transfer.petUpload(locale as "en" | "de")).toBe("done")
    expect(uploadPet).toHaveBeenCalledWith(expect.any(Blob), { name })
  })

  it("uses the English default name for an unknown locale", async () => {
    const { transfer, pickFile, uploadPet } = setup()
    pickFile.mockResolvedValueOnce(pngFile(".png"))
    expect(await transfer.petUpload("fr" as never)).toBe("done")
    expect(uploadPet).toHaveBeenCalledWith(expect.any(Blob), { name: "Pet" })
  })

  it("reports a cancelled picker without uploading", async () => {
    const { transfer, pickFile, uploadPet } = setup()
    pickFile.mockResolvedValueOnce(null)
    expect(await transfer.petUpload("en")).toBe("cancelled")
    expect(uploadPet).not.toHaveBeenCalled()
  })

  it("reports a picker failure as failed and releases the lock", async () => {
    const { transfer, pickFile, uploadPet } = setup()
    pickFile.mockRejectedValueOnce(new Error("private detail"))
    expect(await transfer.petUpload("en")).toBe("failed")
    expect(uploadPet).not.toHaveBeenCalled()
    expect(await transfer.petUpload("en")).toBe("done")
  })

  it.each([
    ["a text file", pngFile("evil.txt", "text/plain")],
    ["a PNG name with a JPEG type", pngFile("Mia.png", "image/jpeg")],
    ["a JPEG name with a PNG type", pngFile("Mia.jpg", "image/png")],
    ["a file without a usable name", {} as File],
  ])("refuses %s before any request", async (_label, file) => {
    const { transfer, pickFile, uploadPet } = setup()
    pickFile.mockResolvedValueOnce(file)
    expect(await transfer.petUpload("en")).toBe("invalid-type")
    expect(uploadPet).not.toHaveBeenCalled()
  })

  it("refuses a sheet over the cap before any request, but accepts exactly the cap", async () => {
    const { transfer, pickFile, uploadPet } = setup()
    const big = pngFile("big.png")
    Object.defineProperty(big, "size", { value: PET_SHEET_MAX_BYTES + 1 })
    pickFile.mockResolvedValueOnce(big)
    expect(await transfer.petUpload("en")).toBe("too-large")
    expect(uploadPet).not.toHaveBeenCalled()

    const exact = pngFile("exact.png")
    Object.defineProperty(exact, "size", { value: PET_SHEET_MAX_BYTES })
    pickFile.mockResolvedValueOnce(exact)
    expect(await transfer.petUpload("en")).toBe("done")
    expect(uploadPet).toHaveBeenCalledWith(exact, { name: "exact" })
  })

  it.each([
    ["pet_limit", "limit"],
    ["pet_storage_full", "storage-full"],
    ["payload_too_large", "too-large"],
    ["invalid_request", "invalid-sheet"],
    ["unsupported_media_type", "invalid-sheet"],
    ["some_other_code", "failed"],
    [undefined, "failed"],
  ])("maps BFF code %s to %s without leaking the server message", async (code, outcome) => {
    const { transfer, uploadPet } = setup()
    uploadPet.mockRejectedValueOnce(new ApiError(409, "raw server detail", code))
    expect(await transfer.petUpload("en")).toBe(outcome)
    expect(await transfer.petUpload("en")).toBe("done")
  })

  it("maps a non-ApiError rejection to failed", async () => {
    const { transfer, uploadPet } = setup()
    uploadPet.mockRejectedValueOnce(new Error("offline"))
    expect(await transfer.petUpload("de")).toBe("failed")
  })
})

describe("Rune pet sheet download", () => {
  it("fetches the fixed sheet path and saves the streamed PNG", async () => {
    const { transfer, fetchSheet, saveBlob } = setup()
    expect(await transfer.petDownloadSheet({ petID: "pet_1", name: "Mia" })).toBe("done")
    expect(fetchSheet.mock.calls).toEqual([["/api/pets/pet_1/sheet"]])
    expect(saveBlob).toHaveBeenCalledOnce()
    const [blob, filename] = saveBlob.mock.calls[0]!
    expect(filename).toBe("Mia.png")
    expect(blob.type).toBe("image/png")
    expect(Array.from(new Uint8Array(await blob.arrayBuffer()))).toEqual(
      Array.from(encoder.encode("sheet")),
    )
  })

  it("keeps caller-supplied URL/body fields out of the request", async () => {
    const { transfer, fetchSheet, saveBlob } = setup()
    const request = {
      petID: "pet_1",
      name: "Mia",
      url: "https://evil.example/steal",
      body: "secret",
      method: "DELETE",
    } as never
    expect(await transfer.petDownloadSheet(request)).toBe("done")
    expect(fetchSheet.mock.calls).toEqual([["/api/pets/pet_1/sheet"]])
    expect(saveBlob).toHaveBeenCalledOnce()
  })

  it("encodes the pet id as one path segment", async () => {
    const { transfer, fetchSheet } = setup()
    expect(await transfer.petDownloadSheet({ petID: "../../admin?x=1", name: "Mia" })).toBe("done")
    expect(fetchSheet.mock.calls).toEqual([["/api/pets/..%2F..%2Fadmin%3Fx%3D1/sheet"]])
  })

  it.each([".", "..", "%2e", "%2e%2e", "%2E%2E", ".%2e", "%2e.", "%252e%252e"])(
    "rejects the dot-segment pet id %o before any fetch",
    async (petID) => {
      const { transfer, fetchSheet, saveBlob } = setup()
      expect(await transfer.petDownloadSheet({ petID, name: "Mia" })).toBe("error")
      expect(fetchSheet).not.toHaveBeenCalled()
      expect(saveBlob).not.toHaveBeenCalled()
    },
  )

  it.each(["", "   ", 42, null, undefined])(
    "rejects an unusable pet id %o without fetching",
    async (petID) => {
      const { transfer, fetchSheet, saveBlob } = setup()
      expect(
        await transfer.petDownloadSheet({ petID, name: "Mia" } as never),
      ).toBe("error")
      expect(fetchSheet).not.toHaveBeenCalled()
      expect(saveBlob).not.toHaveBeenCalled()
    },
  )

  it.each([
    ["Mia", "Mia.png"],
    ["Mia.png", "Mia.png"],
    ["../../evil\\Mia: ?", "evil Mia.png"],
    ["", "artifact.png"],
    ["...", "artifact.png"],
  ])("sanitizes the download name %o to %s", async (name, filename) => {
    const { transfer, saveBlob } = setup()
    expect(await transfer.petDownloadSheet({ petID: "pet_1", name })).toBe("done")
    expect(saveBlob.mock.calls[0]![1]).toBe(filename)
  })

  it("accepts a PNG content type with parameters and saves an exactly-cap sheet", async () => {
    const { transfer, fetchSheet, saveBlob } = setup()
    const exact = new Uint8Array(PET_SHEET_MAX_BYTES)
    fetchSheet.mockResolvedValueOnce(
      sheetResponse([exact], { contentType: "Image/PNG; charset=binary" }).response,
    )
    expect(await transfer.petDownloadSheet({ petID: "pet_1", name: "Mia" })).toBe("done")
    expect(saveBlob.mock.calls[0]![0].size).toBe(PET_SHEET_MAX_BYTES)
  })

  it.each([
    ["a non-OK status", sheetResponse([encoder.encode("x")], { status: 404 })],
    ["a non-PNG content type", sheetResponse([encoder.encode("x")], { contentType: "text/html" })],
    ["a missing content type", sheetResponse([encoder.encode("x")], { contentType: null })],
    ["an empty sheet", sheetResponse([])],
  ])("rejects %s without saving", async (_label, streamed) => {
    const { transfer, fetchSheet, saveBlob } = setup()
    fetchSheet.mockResolvedValueOnce(streamed.response)
    expect(await transfer.petDownloadSheet({ petID: "pet_1", name: "Mia" })).toBe("error")
    expect(saveBlob).not.toHaveBeenCalled()
  })

  it("cancels the stream instead of reading past the cap", async () => {
    const { transfer, fetchSheet, saveBlob } = setup()
    const streamed = sheetResponse([new Uint8Array(PET_SHEET_MAX_BYTES), new Uint8Array(1)])
    fetchSheet.mockResolvedValueOnce(streamed.response)
    expect(await transfer.petDownloadSheet({ petID: "pet_1", name: "Mia" })).toBe("error")
    expect(streamed.onCancel).toHaveBeenCalledOnce()
    expect(saveBlob).not.toHaveBeenCalled()
  })

  it("rejects an oversized declared length without reading the sheet", async () => {
    const { transfer, fetchSheet, saveBlob } = setup()
    const streamed = sheetResponse([encoder.encode("x")], {
      contentLength: String(PET_SHEET_MAX_BYTES + 1),
    })
    fetchSheet.mockResolvedValueOnce(streamed.response)
    expect(await transfer.petDownloadSheet({ petID: "pet_1", name: "Mia" })).toBe("error")
    expect(streamed.onCancel).toHaveBeenCalledOnce()
    expect(saveBlob).not.toHaveBeenCalled()
  })

  it("maps a fetch failure to error and releases the lock", async () => {
    const { transfer, fetchSheet, saveBlob } = setup()
    fetchSheet.mockRejectedValueOnce(new Error("offline"))
    expect(await transfer.petDownloadSheet({ petID: "pet_1", name: "Mia" })).toBe("error")
    expect(saveBlob).not.toHaveBeenCalled()
    expect(await transfer.petDownloadSheet({ petID: "pet_1", name: "Mia" })).toBe("done")
  })

  it("maps a saveBlob failure to error and releases the lock", async () => {
    const { transfer, saveBlob } = setup()
    saveBlob.mockImplementationOnce(() => {
      throw new Error("blocked")
    })
    expect(await transfer.petDownloadSheet({ petID: "pet_1", name: "Mia" })).toBe("error")
    expect(await transfer.petDownloadSheet({ petID: "pet_1", name: "Mia" })).toBe("done")
  })
})

describe("Rune pet transfer single-flight", () => {
  it("locks downloads while the picker is open and uploads while a sheet streams", async () => {
    const { transfer, pickFile, uploadPet, fetchSheet } = setup()
    const gate = deferred<File | null>()
    pickFile.mockImplementationOnce(() => gate.promise)
    const uploading = transfer.petUpload("en")
    expect(await transfer.petUpload("de")).toBe("busy")
    expect(await transfer.petDownloadSheet({ petID: "pet_1", name: "Mia" })).toBe("error")
    expect(fetchSheet).not.toHaveBeenCalled()
    gate.resolve(pngFile())
    expect(await uploading).toBe("done")
    expect(pickFile).toHaveBeenCalledOnce()
    expect(uploadPet).toHaveBeenCalledOnce()

    const fetchGate = deferred<Response>()
    fetchSheet.mockImplementationOnce(() => fetchGate.promise)
    const downloading = transfer.petDownloadSheet({ petID: "pet_1", name: "Mia" })
    expect(await transfer.petDownloadSheet({ petID: "pet_2", name: "Mia" })).toBe("error")
    expect(await transfer.petUpload("en")).toBe("busy")
    expect(pickFile).toHaveBeenCalledOnce()
    fetchGate.resolve(sheetResponse([encoder.encode("sheet")]).response)
    expect(await downloading).toBe("done")
    expect(fetchSheet).toHaveBeenCalledOnce()
    expect(await transfer.petUpload("en")).toBe("done")
  })
})
