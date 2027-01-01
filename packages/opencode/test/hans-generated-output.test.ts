import { describe, expect, it } from "vitest"
import { createHash } from "node:crypto"
import { toolPartSchema, type ToolPart } from "@openchat/contracts"
import { normalizeMessages } from "../src/hans-normalize"
import { readHansGeneratedOutput } from "../src/hans-generated-output"
import { hansBackend, jsonResponse, sseResponse, waitFor, watchEvents } from "./hans-helpers"

const output = {
  id: "a".repeat(32),
  displayName: "report.pdf",
  sha256: "b".repeat(64),
  mime: "application/pdf",
  byteLength: 123,
}
const assistant = {
  id: 11,
  role: "assistant",
  content: "",
  tool_calls: [{ id: "call-1", name: "code", arguments: {} }],
}
const publication = {
  id: 12, role: "tool", name: "code", tool_call_id: "call-1",
  ok: true, content: "Published", metadata: { generatedOutput: output },
}

describe("Hans explicitly published file metadata", () => {
  it("preserves the typed immutable publication in the transcript", () => {
    const messages = normalizeMessages([assistant, publication], "s1")
    const part = messages[0]?.parts.find((part) => part.type === "tool") as ToolPart
    expect(part.generatedOutput).toEqual(output)
    expect(toolPartSchema.parse(part).generatedOutput).toEqual(output)
    expect(normalizeMessages([assistant, publication], "s1")).toEqual(messages)
  })

  it("supports the document text publication and ordinary nonpublishing results", () => {
    const text = { ...output, displayName: "document-r1.txt", mime: "text/plain", byteLength: 0 }
    expect(readHansGeneratedOutput({ ...publication, name: "document", metadata: { generatedOutput: text } }, (s) => s)).toEqual(text)
    expect(readHansGeneratedOutput({ ...publication, metadata: undefined }, (s) => s)).toBeUndefined()
    const messages = normalizeMessages([assistant, { ...publication, metadata: undefined }], "s1")
    const part = messages[0]?.parts.find((part) => part.type === "tool") as ToolPart
    expect(part.generatedOutput).toBeUndefined()
  })

  it("keeps live and history metadata consistent for a successful publication", async () => {
    const { backend } = hansBackend(() => sseResponse([
      { type: "user", message: { id: 10, role: "user", content: "prepare report" } },
      { type: "assistant", message: assistant },
      { type: "tool_call", id: "call-1", name: "code", arguments: {} },
      { type: "tool_result", id: "call-1", name: "code", ok: true, output: "Published", message: publication },
      { type: "done", steps: 1 },
    ]))
    const watcher = watchEvents(backend)
    try {
      expect(await backend.prompt("s1", { text: "prepare report" })).toEqual({ messageID: "10" })
      await waitFor(
        () => watcher.events.some((event) => event.type === "session.execution.succeeded"),
        "fixture publication completed",
      )
      const result = watcher.events.find((event) =>
        event.type === "session.tool.updated" && (event.data.part as ToolPart).status === "success")
      expect((result?.data.part as ToolPart)?.generatedOutput).toEqual(output)
    } finally { watcher.stop() }
  })
})

describe("published output resolver", () => {
  it.each(["digest", "size"])("rejects a download with a mismatched %s", async (field) => {
    const bytes = new TextEncoder().encode("fixture PDF bytes")
    const ref = {
      ...output,
      sha256: field === "digest" ? output.sha256 : createHash("sha256").update(bytes).digest("hex"),
      byteLength: bytes.length + (field === "size" ? 1 : 0),
    }
    const messages = [assistant, { ...publication, metadata: { generatedOutput: ref } }]
    const h = hansBackend(call => {
      if (call.url.endsWith("/api/health")) return jsonResponse({ transcriptPagination: true })
      if (call.url.includes("/messages?")) return jsonResponse({ messages, nextBefore: null })
      return new Response(bytes, { headers: { "content-type": "application/octet-stream" } })
    })
    await expect(h.backend.readPublishedOutput("s1", ref.id, undefined, false)).rejects.toMatchObject({ code: "not_found" })
    expect(h.calls.at(-1)?.url).toContain(`/assets/${ref.id}/content`)
  })

  it("rejects a PDF preview without reading the asset", async () => {
    const h = hansBackend(call => {
      if (call.url.endsWith("/api/health")) return jsonResponse({ transcriptPagination: true })
      return jsonResponse({ messages: [assistant, publication], nextBefore: null })
    })
    await expect(h.backend.readPublishedOutput("s1", output.id, undefined, true)).rejects.toMatchObject({ code: "not_found" })
    expect(h.calls.some(call => call.url.includes("/assets/"))).toBe(false)
  })

  it("resolves one bounded hinted history page and downloads immutable bytes", async () => {
    const bytes = new TextEncoder().encode("fixture PDF bytes")
    const ref = { ...output, sha256: createHash("sha256").update(bytes).digest("hex"), byteLength: bytes.length }
    const rows = [{ id: 10, role: "user", content: "make file" }, assistant,
      { ...publication, metadata: { generatedOutput: ref } }]
    const h = hansBackend(call => {
      if (call.url.endsWith("/api/health")) return jsonResponse({ transcriptPagination: true })
      if (call.url.includes("/messages?")) return jsonResponse({ messages: rows, nextBefore: null })
      return new Response(bytes, { headers: { "content-type": "application/octet-stream" } })
    })
    const page = await h.backend.listMessagePage("s1", { limit: 50, before: "55" })
    const part = page.messages[1]?.parts.find(p => p.type === "tool") as ToolPart
    expect(part.generatedOutputBefore).toBe("55")
    h.calls.splice(0)
    const result = await h.backend.readPublishedOutput("s1", ref.id, part.generatedOutputBefore, false)
    expect(result.bytes).toEqual(bytes)
    expect(result.ref).toEqual(ref)
    expect(h.calls.map(c => c.url)).toEqual([
      "http://hans.internal:8787/api/health",
      "http://hans.internal:8787/api/sessions/s1/messages?limit=100&before=55",
      `http://hans.internal:8787/api/sessions/s1/assets/${ref.id}/content`,
    ])
  })

  it.each(["image/png", "text/html"])("validates the PNG preview response type %s", async (contentType) => {
    const bytes = Uint8Array.from(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==", "base64"))
    const ref = { ...output, mime: "image/png", displayName: "picture.png" }
    const rows = [assistant, { ...publication, metadata: { generatedOutput: ref } }]
    const h = hansBackend(call => {
      if (call.url.endsWith("/api/health")) return jsonResponse({ transcriptPagination: true })
      if (call.url.includes("/messages?")) return jsonResponse({ messages: rows, nextBefore: null })
      return new Response(bytes, { headers: { "content-type": contentType } })
    })
    const result = h.backend.readPublishedOutput("s1", ref.id, undefined, true)
    if (contentType === "image/png") {
      await expect(result).resolves.toMatchObject({ bytes, contentType })
    } else {
      await expect(result).rejects.toMatchObject({ code: "not_found" })
    }
    expect(h.calls.at(-1)?.url).toBe(`http://hans.internal:8787/api/sessions/s1/assets/${ref.id}/preview`)
  })
})
