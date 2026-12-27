import { expect } from "vitest"
import { gen, property } from "@anomaly/tear/pbt"
import { propTest } from "@anomaly/tear/pbt/vitest"
// @ts-expect-error The Rust-boundary bridge is intentionally plain JavaScript.
import { openchatFetch } from "../../web-rune/src/bridge.js"

const textGenerator = gen
  .array(gen.constantFrom("a", "é", "🌍", "水"), { minLength: 0, maxLength: 32 })
  .map((characters) => characters.join(""))

const partitionGenerator = gen.array(gen.int({ min: 1, max: 8 }), {
  minLength: 1,
  maxLength: 24,
})

propTest(
  "Rune fetch response decoding is invariant under stream partitioning",
  { maxRuns: 100 },
  property(textGenerator, partitionGenerator, async (text, partitionSizes) => {
    const bytes = new TextEncoder().encode(text)
    const chunks: Uint8Array[] = []
    let offset = 0
    let partitionIndex = 0
    while (offset < bytes.length) {
      const end = Math.min(offset + partitionSizes[partitionIndex % partitionSizes.length]!, bytes.length)
      chunks.push(bytes.subarray(offset, end))
      offset = end
      partitionIndex += 1
    }

    const response = await openchatFetch(
      { method: "GET", url: "/api/property", body: null },
      {
        location: { href: "https://chat.example.test/" },
        fetch: async () => ({
          status: 200,
          body: new ReadableStream<Uint8Array>({
            start(controller) {
              for (const chunk of chunks) controller.enqueue(chunk)
              controller.close()
            },
          }),
        }),
      },
    )

    expect(response).toEqual({ status: 200, body: text })
  }),
)
