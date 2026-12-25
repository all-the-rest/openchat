import { isValidElement, useEffect, useRef, useState, type ReactNode } from "react"
import type { CSSProperties } from "react"
import { useT } from "../i18n/provider"
import { copyText } from "../lib/clipboard"
import { RuneSurface } from "../rune/RuneSurface"

export interface CodeBlockProps {
  code: string
  language?: string
  /** Pre-highlighted code element from rehype-highlight, when available. */
  children?: ReactNode
}

export type Tone =
  | "plain"
  | "keyword"
  | "string"
  | "number"
  | "comment"
  | "title"
  | "type"
  | "attr"
  | "literal"
  | "punctuation"
  | "meta"
  | "variable"

export interface CodeToken {
  text: string
  tone: Tone
  /** UTF-8 byte offsets into `code`, validated by the Rune island. */
  start: number
  end: number
}

/** Seat constants mirrored by `apps/web-rune/src/code_block.rs`. */
export const CHROME_H = 32
export const CARD_BORDER = 1
export const CODE_PAD_Y = 24
export const LINE_H = 20
export const VIEWPORT_CAP = 288
export const FOCUS_RING = 4
export const WRAP_COLUMNS = 64

/** Explicit canvas seat: chrome, card border, capped code viewport, focus rings. */
export function codeBlockSeat(code: string, wrapped: boolean): number {
  const lines = wrapped
    ? code
        .split("\n")
        .reduce((total, line) => total + Math.max(1, Math.ceil([...line].length / WRAP_COLUMNS)), 0)
    : code.split("\n").length
  return CHROME_H + CARD_BORDER + Math.min(VIEWPORT_CAP, CODE_PAD_Y + lines * LINE_H) + FOCUS_RING
}

/** Maps one rehype-highlight class to the fixed Rune tone vocabulary. */
function toneOfClassName(className: string): Tone | null {
  let tone: Tone | null = null
  for (const entry of className.split(/\s+/)) {
    if (!entry.startsWith("hljs-")) continue
    switch (entry.slice(5)) {
      case "keyword":
      case "formula":
      case "selector-tag":
        tone = "keyword"
        break
      case "string":
      case "regexp":
      case "template-tag":
      case "template-variable":
      case "addition":
        tone = "string"
        break
      case "number":
      case "symbol":
        tone = "number"
        break
      case "comment":
      case "quote":
        tone = "comment"
        break
      case "title":
      case "section":
      case "name":
        tone = "title"
        break
      case "type":
        tone = "type"
        break
      case "attr":
      case "attribute":
        tone = "attr"
        break
      case "literal":
        tone = "literal"
        break
      case "punctuation":
      case "operator":
        tone = "punctuation"
        break
      case "meta":
      case "doctag":
        tone = "meta"
        break
      case "variable":
      case "built_in":
      case "selector-id":
      case "selector-class":
        tone = "variable"
        break
      default:
        break
    }
  }
  return tone
}

/** Flattens the rehype-highlight ReactNode tree into styled runs. */
function flatten(node: ReactNode, inherited: Tone, out: Array<{ text: string; tone: Tone }>): void {
  if (typeof node === "string" || typeof node === "number") {
    const text = String(node)
    if (!text) return
    const last = out.at(-1)
    if (last && last.tone === inherited) last.text += text
    else out.push({ text, tone: inherited })
    return
  }
  if (Array.isArray(node)) {
    for (const child of node) flatten(child, inherited, out)
    return
  }
  if (!isValidElement(node)) return
  const props = node.props as { className?: unknown; children?: ReactNode }
  const className = typeof props.className === "string" ? props.className : ""
  const tone = toneOfClassName(className) ?? inherited
  flatten(props.children, tone, out)
}

/** Encodes flattened runs with strict UTF-8 byte offsets; falls back on mismatch. */
export function encodeTokens(children: ReactNode, code: string): string {
  const encoder = new TextEncoder()
  const runs: Array<{ text: string; tone: Tone }> = []
  flatten(children, "plain", runs)
  const joined = runs.map((run) => run.text).join("")
  const source =
    joined === code && runs.length > 0 ? runs : [{ text: code, tone: "plain" as Tone }]
  let offset = 0
  const tokens: CodeToken[] = source.map((run) => {
    const start = offset
    offset += encoder.encode(run.text).length
    return { text: run.text, tone: run.tone, start, end: offset }
  })
  return JSON.stringify(tokens)
}

function parseIntent(detail: unknown): "wrap" | "copy" | null {
  if (typeof detail !== "object" || detail === null || Array.isArray(detail)) return null
  const keys = Object.keys(detail)
  if (keys.length !== 1 || keys[0] !== "action") return null
  const action = (detail as { action?: unknown }).action
  return action === "wrap" || action === "copy" ? action : null
}

/**
 * The transcript's code block as the Rune island `openchat-code-block` (#165,
 * #261): i18n, clipboard, the 2 s copied timer and the wrapped/copied state
 * stay in React, so a locale switch (which remounts islands) cannot lose them.
 * The host also formats the language label and flattens rehype-highlight's
 * children into UTF-8 byte-ranged tone tokens for Rune `Span` colours.
 */
export function CodeBlock({ code, language, children }: CodeBlockProps) {
  const t = useT()
  const [wrapped, setWrapped] = useState(false)
  const [copied, setCopied] = useState(false)
  const timer = useRef<number | undefined>(undefined)

  useEffect(() => {
    return () => {
      if (timer.current !== undefined) window.clearTimeout(timer.current)
    }
  }, [])

  const copy = async () => {
    const ok = await copyText(code)
    if (!ok) return
    setCopied(true)
    if (timer.current !== undefined) window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setCopied(false), 2000)
  }

  const seat = codeBlockSeat(code, wrapped)
  const seatStyle = { "--code-block-seat": `${seat}px` } as CSSProperties

  return (
    <div className="my-3 w-full" style={seatStyle} data-code-block-seat={seat}>
      <RuneSurface
        island="openchat-code-block"
        props={{
          code,
          languageText: language ?? t("render.code"),
          wrapLabel: t("render.wrap"),
          copyLabel: t("render.copyCode"),
          copiedText: t("render.copied"),
          tokens: encodeTokens(children, code),
          wrapped,
          copied,
        }}
        onChange={(detail) => {
          const intent = parseIntent(detail)
          if (intent === "wrap") setWrapped((current) => !current)
          else if (intent === "copy") void copy()
        }}
        className="w-full h-[var(--code-block-seat)]"
      />
    </div>
  )
}
