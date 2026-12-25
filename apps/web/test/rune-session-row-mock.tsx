import type { ReactNode } from "react"

/**
 * Test double for the `openchat-session-row-label` Rune island (#165, #261).
 *
 * jsdom has no wasm, so the visual side is covered by the Rust native tests and
 * the browser mirror by Playwright. Here the host's props are mirrored into
 * the DOM as plain text so component tests can still assert what a user sees
 * while checking the exact island contract.
 */
export const runeRows: {
  seen: Array<{ island: string; props: Record<string, unknown>; className?: string }>
} = {
  seen: [],
}

export function SessionRowSurfaceMock({
  island,
  props,
  className,
}: {
  island: string
  props: Record<string, unknown>
  onChange?: (detail: unknown) => void
  className?: string
}): ReactNode {
  runeRows.seen.push({ island, props, className })
  if (island !== "openchat-session-row-label") {
    return <div data-testid="rune-surface" data-rune-island={island} className={className} />
  }
  return (
    <div data-testid="rune-surface" data-rune-island={island} className={className}>
      {typeof props.orphanBadgeText === "string" ? (
        <span data-testid="session-orphan-badge">{props.orphanBadgeText}</span>
      ) : null}
      <span data-testid="session-row-title">{String(props.title)}</span>
      <span data-testid="session-row-time">{String(props.timeText)}</span>
    </div>
  )
}
