import { useEffect, useRef, type ReactNode } from "react"

/**
 * Measured transcript row (#92): reports its rendered height through
 * ResizeObserver so the window can replace the estimate with the truth.
 * jsdom has no layout and no ResizeObserver; there the estimate stays in use.
 */
export function TranscriptRow({
  id,
  onHeight,
  children,
}: {
  id: string
  onHeight: (id: string, height: number) => void
  children: ReactNode
}) {
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const node = ref.current
    if (!node) return
    const report = () => {
      const height = node.getBoundingClientRect().height
      if (height > 0) onHeight(id, height)
    }
    report()
    if (typeof ResizeObserver === "undefined") return
    const observer = new ResizeObserver(report)
    observer.observe(node)
    return () => observer.disconnect()
  }, [id, onHeight])

  return (
    <div ref={ref} data-transcript-row={id}>
      {children}
    </div>
  )
}
