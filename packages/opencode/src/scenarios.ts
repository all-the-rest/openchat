import type { FakeScenario, ReasoningPart, TextPart, ToolPart } from "@openchat/contracts"

const SCENARIOS: FakeScenario[] = [
  "default",
  "rich",
  "static-gfm",
  "reasoning",
  "tools",
  "error",
  "abort",
  "slow",
  "fallback",
  "fallback-text",
]

export function isFakeScenario(value: string): value is FakeScenario {
  return (SCENARIOS as string[]).includes(value)
}

/**
 * A prompt prefix selects a scenario for one turn, e.g. `rich: explain this`.
 * Otherwise the constructor scenario wins.
 */
export function resolveScenario(text: string, fallback: FakeScenario): FakeScenario {
  const match = /^(rich|static-gfm|reasoning|tools|error|slow|fallback-text|fallback):/.exec(text.trimStart())
  const name = match?.[1]
  return name && isFakeScenario(name) ? name : fallback
}

function chunkText(text: string, size: number): string[] {
  const chunks: string[] = []
  for (let index = 0; index < text.length; index += size) {
    chunks.push(text.slice(index, index + size))
  }
  return chunks
}

const DEFAULT_TEXT =
  "Hello from the deterministic fake backend. This answer streams as text deltas and finishes with a completed message."

const ABORT_TEXT =
  "Working through the requested steps in the fake backend. Each chunk is short so an interrupt can land between two deltas. Nothing here calls a provider or touches the network."

const ERROR_TEXT = "The provider failed before it could answer."

/** Error text of the retryable prefix failure; never streamed as a delta. */
const FALLBACK_TEXT = "Fake provider rate limit before any output"

/** Stable, dependency-free shape the runner reads from a scripted failure. */
export interface FakeFailure {
  code: string
  retryable: boolean
  message: string
}

/** Marker thrown by `fallback` so the runner can classify without a lookup. */
export function fallbackFailure(): FakeFailure {
  return { code: "rate_limit", retryable: true, message: FALLBACK_TEXT }
}

const REASONING_TEXT =
  "The user wants a deterministic answer. I will outline the structure, then stream the Markdown body, and finally report a tool call."

const RICH_MARKDOWN = [
  "## Fake backend overview",
  "",
  "This sample exercises the Markdown renderer with **bold text**, _italic text_, `inline code` and inline math $e^{i\\pi}$.",
  "",
  "- Sessions live in memory",
  "- Messages stream as deltas",
  "- Tool cards update in place",
  "",
  "| Part | Purpose | Rendered |",
  "| --- | --- | --- |",
  "| text | Markdown | yes |",
  "| tool | Status card | yes |",
  "",
  "> The fake backend is a product surface, not a test hack.",
  "",
  "```ts",
  "export function greet(name: string): string {",
  "  return `hello ${name}`",
  "}",
  "```",
  "",
  "$$",
  "\\int_0^1 x^2 \\, dx = \\frac{1}{3}",
  "$$",
  "",
  "```mermaid",
  "flowchart LR",
  "  Prompt --> Backend",
  "  Backend --> Events",
  "  Events --> UI",
  "```",
].join("\n")

// Exactly one text part: the current native static Markdown slice leaves
// mixed reasoning/tool messages and incomplete streams on the literal path.
const STATIC_GFM_TEXT = [
  "## Static GFM summary",
  "",
  "**Ordinary formatting**",
  "",
  "| Item | Quantity |",
  "| --- | --- |",
  "| Apples | 2 |",
  "",
  "```html",
  "<strong>Example HTML</strong>",
  "```",
  "",
  "```jsx",
  '<Card title="Example JSX" />',
  "```",
].join("\n")

const TOOLS_TEXT = "Running two scripted tools: one succeeds, one fails."

const SLOW_TEXT = [
  "Slow scenario chunk one.",
  "Slow scenario chunk two.",
  "Slow scenario chunk three.",
  "Slow scenario chunk four.",
  "Slow scenario chunk five.",
  "Slow scenario chunk six.",
  "Slow scenario chunk seven.",
  "Slow scenario chunk eight.",
  "Slow scenario chunk nine.",
  "Slow scenario chunk ten.",
  "Slow scenario chunk eleven.",
  "Slow scenario chunk twelve.",
].join(" ")

export type ScenarioOutcome = "completed" | "interrupted" | "failed"

/**
 * The scripted scenarios reach the message and event state only through this
 * surface, so the fake backend keeps ownership of ids, the clock and the
 * subscriber fan-out.
 */
export interface ScenarioRuntime {
  /** Returns false when the run was interrupted, before or during the wait. */
  pause(): Promise<boolean>
  addTextPart(): TextPart
  addReasoningPart(): ReasoningPart
  addToolPart(name: string, input: string): ToolPart
  streamText(partID: string, delta: string): void
  streamReasoning(partID: string, delta: string): void
  emitTool(part: ToolPart, patch: Partial<ToolPart>): void
  addErrorPart(text: string, code: string, retryable: boolean): void
}

/** Plays one scripted scenario, one paused step at a time. */
export async function runScenario(
  runtime: ScenarioRuntime,
  scenario: FakeScenario,
): Promise<ScenarioOutcome> {
  if (scenario === "error") {
    if (!(await runtime.pause())) return "interrupted"
    runtime.addErrorPart(ERROR_TEXT, "provider_error", true)
    return "failed"
  }

  if (scenario === "fallback") {
    // Fail before any text part or delta exists, so the BFF can re-prompt.
    if (!(await runtime.pause())) return "interrupted"
    throw fallbackFailure()
  }

  if (scenario === "fallback-text") {
    // One visible delta before the POST resolves, then the same retryable
    // failure. A BFF that registers the turn only after the POST would miss
    // the delta and retry a turn that already printed.
    const textPart = runtime.addTextPart()
    runtime.streamText(textPart.id, "early output")
    if (!(await runtime.pause())) return "interrupted"
    throw fallbackFailure()
  }

  if (scenario === "rich") {
    const reasoningPart = runtime.addReasoningPart()
    for (const delta of chunkText(REASONING_TEXT, 24)) {
      if (!(await runtime.pause())) return "interrupted"
      runtime.streamReasoning(reasoningPart.id, delta)
    }

    const textPart = runtime.addTextPart()
    for (const delta of chunkText(RICH_MARKDOWN, 48)) {
      if (!(await runtime.pause())) return "interrupted"
      runtime.streamText(textPart.id, delta)
    }

    const tool = runtime.addToolPart("read", "{\"path\":\"README.md\"}")
    runtime.emitTool(tool, { status: "running" })
    if (!(await runtime.pause())) return "interrupted"
    runtime.emitTool(tool, { status: "success", output: "README contents" })
    return "completed"
  }

  if (scenario === "static-gfm") {
    const textPart = runtime.addTextPart()
    for (const delta of chunkText(STATIC_GFM_TEXT, 48)) {
      if (!(await runtime.pause())) return "interrupted"
      runtime.streamText(textPart.id, delta)
    }
    return "completed"
  }

  if (scenario === "reasoning") {
    const reasoningPart = runtime.addReasoningPart()
    for (const delta of chunkText(REASONING_TEXT, 20)) {
      if (!(await runtime.pause())) return "interrupted"
      runtime.streamReasoning(reasoningPart.id, delta)
    }
    const textPart = runtime.addTextPart()
    for (const delta of chunkText("Reasoning finished. Here is the answer.", 16)) {
      if (!(await runtime.pause())) return "interrupted"
      runtime.streamText(textPart.id, delta)
    }
    return "completed"
  }

  if (scenario === "tools") {
    const textPart = runtime.addTextPart()
    for (const delta of chunkText(TOOLS_TEXT, 20)) {
      if (!(await runtime.pause())) return "interrupted"
      runtime.streamText(textPart.id, delta)
    }

    const working = runtime.addToolPart("bash", "{\"command\":\"pnpm test\"}")
    runtime.emitTool(working, { status: "running" })
    if (!(await runtime.pause())) return "interrupted"
    runtime.emitTool(working, { status: "success", output: "tests passed" })

    const failing = runtime.addToolPart("read", "{\"path\":\"missing.txt\"}")
    runtime.emitTool(failing, { status: "running" })
    if (!(await runtime.pause())) return "interrupted"
    runtime.emitTool(failing, {
      status: "error",
      error: "File not found: missing.txt",
    })
    return "completed"
  }

  if (scenario === "slow") {
    const textPart = runtime.addTextPart()
    for (const delta of chunkText(SLOW_TEXT, 22)) {
      if (!(await runtime.pause())) return "interrupted"
      runtime.streamText(textPart.id, delta)
    }
    return "completed"
  }

  if (scenario === "abort") {
    const textPart = runtime.addTextPart()
    for (const delta of chunkText(ABORT_TEXT, 18)) {
      if (!(await runtime.pause())) return "interrupted"
      runtime.streamText(textPart.id, delta)
    }
    return "completed"
  }

  const textPart = runtime.addTextPart()
  for (const delta of chunkText(DEFAULT_TEXT, 16)) {
    if (!(await runtime.pause())) return "interrupted"
    runtime.streamText(textPart.id, delta)
  }
  return "completed"
}
