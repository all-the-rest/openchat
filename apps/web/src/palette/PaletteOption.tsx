import type { CSSProperties, ReactNode } from "react"
import { RuneSurface } from "../rune/RuneSurface"
import type { PaletteAction, PaletteItem } from "./items"

const OPTION_CLASS =
  "flex cursor-pointer items-start gap-2 rounded-row px-3 py-2 text-sm text-secondary pointer-coarse:min-h-11"

/**
 * Exact `size-4` glyph seat in points, mirrored by `SEAT`/`MIN_SEAT`/`MAX_SEAT`
 * in `palette_icon.rs`.
 */
export const paletteIconSeat = 16

export type PaletteIconName =
  | "plus"
  | "search"
  | "settings"
  | "apps"
  | "artifacts"
  | "tool"
  | "sun"
  | "chevron-down"
  | "copy"

const ACTION_ICON: Record<PaletteAction, PaletteIconName> = {
  newChat: "plus",
  chat: "search",
  settings: "settings",
  apps: "apps",
  library: "artifacts",
  code: "tool",
  theme: "sun",
  language: "chevron-down",
  copyAnswer: "copy",
}

/** DOM id of one option; `aria-activedescendant` and the list use the same. */
export function optionID(id: string): string {
  return `palette-option-${id}`
}

function ItemIcon({ action }: { action: PaletteAction | undefined }) {
  const icon = action ? ACTION_ICON[action] : "search"
  const seatStyle = { "--palette-icon-seat": `${paletteIconSeat}px` } as CSSProperties
  return (
    <span
      aria-hidden="true"
      className="mt-0.5 inline-flex h-[var(--palette-icon-seat)] w-[var(--palette-icon-seat)] shrink-0 items-center justify-center"
      style={seatStyle}
    >
      <RuneSurface
        island="openchat-palette-icon"
        props={{ icon, seat: paletteIconSeat }}
        className="h-[var(--palette-icon-seat)] w-[var(--palette-icon-seat)]"
      />
    </span>
  )
}

export function PaletteSection({ children }: { children: ReactNode }) {
  return (
    <li
      role="presentation"
      className="px-3 pb-1 pt-2 text-xs font-medium uppercase tracking-wide text-muted"
    >
      {children}
    </li>
  )
}

/**
 * One listbox option. The input keeps focus and points at this node with
 * `aria-activedescendant`, so the option itself is not a tab stop. A disabled
 * action stays readable but is skipped by the keyboard and does nothing.
 */
export function PaletteOption({
  item,
  active,
  onActivate,
  onRun,
}: {
  item: PaletteItem
  active: boolean
  onActivate: () => void
  onRun: () => void
}) {
  return (
    <li
      id={optionID(item.id)}
      role="option"
      aria-selected={active}
      aria-disabled={item.disabled || undefined}
      data-testid={item.kind === "chat" ? "palette-chat-option" : "palette-option"}
      onMouseDown={(event) => event.preventDefault()}
      onMouseEnter={onActivate}
      onClick={onRun}
      className={`${OPTION_CLASS} ${active ? "bg-selected" : ""} ${
        item.disabled ? "cursor-not-allowed opacity-60" : ""
      }`}
    >
      <ItemIcon action={item.action} />
      <span className="flex min-w-0 flex-col">
        <span className="truncate">{item.label}</span>
        {item.hint ? <span className="line-clamp-2 text-xs text-muted">{item.hint}</span> : null}
      </span>
    </li>
  )
}
