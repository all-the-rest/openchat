import { act, render, screen } from "@testing-library/react"
import { useEffect } from "react"
import { describe, expect, it } from "vitest"
import {
  consumeComposerFill,
  requestComposerFill,
  useComposerFill,
} from "../src/chat/composerFill"
import { readDraft, writeDraft } from "../src/chat/drafts"

function Harness({
  sessionID,
  onFill,
}: {
  sessionID: string
  onFill?: (nonce: number) => void
}) {
  const fill = useComposerFill(sessionID)
  const text = fill?.text ?? ""
  useEffect(() => {
    if (fill && onFill) onFill(fill.nonce)
  }, [fill, onFill])
  return <p data-testid={`fill-${sessionID}`}>{text}</p>
}

describe("composer fill store", () => {
  it("delivers a request only to the matching session and writes its draft", () => {
    render(
      <>
        <Harness sessionID="ses_1" />
        <Harness sessionID="ses_2" />
      </>,
    )

    act(() => requestComposerFill("ses_2", "hello"))

    expect(screen.getByTestId("fill-ses_2")).toHaveTextContent("hello")
    expect(screen.getByTestId("fill-ses_1")).toBeEmptyDOMElement()
    expect(readDraft("ses_2")).toBe("hello")
    expect(readDraft("ses_1")).toBe("")
  })

  it("drops an applied request so a remount cannot re-apply it over edits", () => {
    let nonce = 0
    const view = render(<Harness sessionID="ses_1" onFill={(value) => (nonce = value)} />)
    act(() => requestComposerFill("ses_1", "seed"))
    expect(screen.getByTestId("fill-ses_1")).toHaveTextContent("seed")

    act(() => consumeComposerFill(nonce))
    expect(screen.getByTestId("fill-ses_1")).toBeEmptyDOMElement()

    view.unmount()
    render(<Harness sessionID="ses_1" />)
    expect(screen.getByTestId("fill-ses_1")).toBeEmptyDOMElement()
  })

  it("keeps only the newest request and ignores a stale consume", () => {
    let nonce = 0
    render(<Harness sessionID="ses_1" onFill={(value) => (nonce = value)} />)

    act(() => requestComposerFill("ses_1", "first"))
    const first = nonce
    act(() => requestComposerFill("ses_1", "second"))
    expect(screen.getByTestId("fill-ses_1")).toHaveTextContent("second")

    act(() => consumeComposerFill(first))
    expect(screen.getByTestId("fill-ses_1")).toHaveTextContent("second")
  })

  it("appends to an existing draft instead of replacing it", () => {
    writeDraft("ses_1", "owner text")
    render(<Harness sessionID="ses_1" />)

    act(() => requestComposerFill("ses_1", "seed"))

    expect(readDraft("ses_1")).toBe("owner text\n\nseed")
    expect(screen.getByTestId("fill-ses_1")).toHaveTextContent("owner text")
  })

  it("ignores an empty session id", () => {
    render(<Harness sessionID="" />)
    act(() => requestComposerFill("", "lost"))

    expect(screen.getByTestId("fill-")).toBeEmptyDOMElement()
    expect(readDraft("")).toBe("")
  })
})
