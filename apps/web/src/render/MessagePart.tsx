import type { CSSProperties } from "react"
import type { Part } from "@openchat/contracts"
import { useT } from "../i18n/provider"
import { useMediaQuery } from "../lib/useMediaQuery"
import { RuneSurface } from "../rune/RuneSurface"
import { TranscriptArtifact } from "../artifacts/TranscriptArtifact"
import { ErrorCard } from "./ErrorCard"
import { Markdown } from "./Markdown"
import { ReasoningBlock } from "./ReasoningBlock"
import { ToolCard } from "./ToolCard"

export function MessagePart({ part, streaming }: { part: Part; streaming: boolean }) {
  const t = useT()

  switch (part.type) {
    case "text":
      return <Markdown text={part.text} />

    case "reasoning":
      return <ReasoningBlock part={part} streaming={streaming} />

    case "tool":
      return <ToolCard part={part} />

    case "error":
      return <ErrorCard part={part} />

    case "artifact":
      return <TranscriptArtifact part={part} />

    default: {
      // Unknown parts never render their payload as HTML.
      const unknown = part as { type?: unknown }
      const type = typeof unknown.type === "string" ? unknown.type : ""
      return <UnknownPart text={t("render.unknownPart", { type })} />
    }
  }
}

/**
 * Unknown-part fallback card as the Rune island `openchat-unknown-part`
 * (#165, #261). The React host keeps i18n, the `sr-only` localized text and
 * the explicit `--unknown-part-seat` / `seat` contract (36 pt fine pointer,
 * 44 pt coarse pointer); the island paints the card.
 */
function UnknownPart({ text }: { text: string }) {
  const seat = useMediaQuery("(pointer: coarse)") ? 44 : 36
  const seatStyle = { "--unknown-part-seat": `${seat}px` } as CSSProperties
  return (
    <div style={seatStyle}>
      <span className="sr-only">{text}</span>
      <div aria-hidden="true" className="h-[var(--unknown-part-seat)] w-full">
        <RuneSurface
          island="openchat-unknown-part"
          props={{ text, seat }}
          className="h-[var(--unknown-part-seat)] w-full"
        />
      </div>
    </div>
  )
}
