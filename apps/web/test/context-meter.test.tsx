import type { TokenUsage } from "@openchat/contracts"
import { render } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"
import { CompletionProvider } from "../src/chat/completion"
import { ContextMeter } from "../src/chat/ContextMeter"
import { I18nProvider } from "../src/i18n/provider"

const seen = vi.hoisted(() => [] as Array<{ island: string; props: Record<string, unknown> }>)

// jsdom has no wasm: stand in for the island host and record what it is given,
// so a prop rename or a lost fill is caught here. The Rune side reads these
// props in `apps/web-rune/src/context_meter.rs`; its formatting is covered by
// the Rust tests, and the neutral state by `e2e/compaction.spec.ts`.
vi.mock("../src/rune/RuneSurface", () => ({
  RuneSurface: ({ island, props }: { island: string; props: Record<string, unknown> }) => {
    seen.push({ island, props })
    return <div data-testid="rune-surface" data-rune-island={island} />
  },
}))

const usage: TokenUsage = {
  input: 1_000,
  output: 100,
  reasoning: 0,
  cache: { read: 0, write: 0 },
}

function renderMeter(value: TokenUsage | null, contextLimit?: number) {
  seen.length = 0
  return render(
    <I18nProvider initialLocale="en">
      <CompletionProvider
        catalogue={{
          models: [
            {
              id: "test/model",
              name: "Test",
              providerID: "test",
              providerName: "Test Provider",
              variants: [],
              contextLimit: contextLimit ?? 0,
              capabilities: { tools: false, reasoning: false, image: false },
              status: "active",
              default: true,
            },
          ],
          agents: [],
        }}
      >
        <ContextMeter usage={value} />
      </CompletionProvider>
    </I18nProvider>,
  )
}

describe("ContextMeter", () => {
  it("hands the computed fill to the island", () => {
    renderMeter(usage, 200_000)
    expect(seen.at(-1)).toEqual({
      island: "openchat-context-meter",
      props: { fill: { used: 1_000, limit: 200_000, percent: 1 } },
    })
  })

  it("passes no fill without usage", () => {
    renderMeter(null, 200_000)
    expect(seen.at(-1)).toEqual({ island: "openchat-context-meter", props: { fill: null } })
  })

  it("passes no fill when the host reports no window", () => {
    renderMeter(usage)
    expect(seen.at(-1)).toEqual({ island: "openchat-context-meter", props: { fill: null } })
  })
})
