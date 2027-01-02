import type { Part } from "@openchat/contracts"
import { useT } from "../i18n/provider"
import { TranscriptArtifact } from "../artifacts/TranscriptArtifact"
import { ErrorCard } from "./ErrorCard"
import { Markdown } from "./Markdown"
import { ReasoningBlock } from "./ReasoningBlock"
import { ToolCard } from "./ToolCard"
import { PublishedOutputCard } from "./PublishedOutputCard"

export function MessagePart({ part, streaming, sessionID }: { part: Part; streaming: boolean; sessionID?: string }) {
  const t = useT()

  switch (part.type) {
    case "text":
      return <Markdown text={part.text} />

    case "reasoning":
      return <ReasoningBlock part={part} streaming={streaming} />

    case "tool":
      return <>
        <ToolCard part={part} />
        {sessionID && part.status === "success" && (part.name === "code" || part.name === "document") && part.generatedOutput ? (
          <PublishedOutputCard key={JSON.stringify([sessionID, part.generatedOutput.id, part.generatedOutputBefore])} sessionID={sessionID}
            output={part.generatedOutput} before={part.generatedOutputBefore} />
        ) : null}
      </>

    case "error":
      return <ErrorCard part={part} />

    case "artifact":
      return <TranscriptArtifact part={part} />

    default: {
      // Unknown parts never render their payload as HTML.
      const unknown = part as { type?: unknown }
      const type = typeof unknown.type === "string" ? unknown.type : ""
      return (
        <p className="rounded-card border border-subtle bg-surface px-3 py-2 text-xs text-muted">
          {t("render.unknownPart", { type })}
        </p>
      )
    }
  }
}
