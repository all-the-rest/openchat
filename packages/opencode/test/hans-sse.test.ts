import { describe, expect, it } from "vitest"
import { readHansSse } from "../src/hans-client"

describe("Hans SSE chunking", () => {
  it("resumes scanning when frames arrive split across many tiny chunks", async () => {
    const encoder = new TextEncoder()
    const payload = [
      `data: ${JSON.stringify({ type: "one", n: 1 })}\r\n\r\n`,
      ": comment\n\n",
      `data: ${JSON.stringify({ type: "two", n: 2 })}\n\n`,
      `data: {"type":"three",\ndata: "n":3}\n\n`,
      `data: ${JSON.stringify({ type: "four", n: 4 })}\r\n\n`,
    ].join("")
    const bytes = encoder.encode(payload)
    let offset = 0
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (offset >= bytes.length) {
          controller.close()
          return
        }
        controller.enqueue(bytes.slice(offset, offset + 3))
        offset += 3
      },
    })
    const types: string[] = []
    await readHansSse(new Response(stream), (frame) => {
      types.push(String(frame.type))
      return true
    })
    expect(types).toEqual(["one", "two", "three", "four"])
  })

  it("processes many frames delivered in one chunk in order", async () => {
    const body = Array.from({ length: 500 }, (_, index) =>
      `data: ${JSON.stringify({ type: "tick", n: index })}\n\n`,
    ).join("")
    const seen: number[] = []
    await readHansSse(new Response(body), (frame) => {
      seen.push(Number(frame.n))
      return true
    })
    expect(seen).toEqual(Array.from({ length: 500 }, (_, index) => index))
  })
})
