import { useState } from "react"
import { RuneSurface } from "../rune/RuneSurface"

/**
 * Development proof route for the Rune migration (issue #165): mounts one
 * Rune island inside the React shell. It is replaced surface by surface as
 * the migration proceeds and is not linked from the navigation.
 */
export function RunePreviewPage() {
  const [queued, setQueued] = useState(0)
  return (
    <div
      data-testid="rune-preview"
      data-queued={queued}
      className="flex min-h-0 flex-1 flex-col overflow-y-auto"
    >
      <div className="mx-auto w-full max-w-[768px] p-4">
        <RuneSurface
          island="openchat-surface"
          props={{ queued }}
          onChange={(event) => {
            const queued = event.payload.queued
            if (event.action === "enqueue" && typeof queued === "number") setQueued(queued)
          }}
        />
      </div>
    </div>
  )
}
