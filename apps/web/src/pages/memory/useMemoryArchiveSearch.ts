import type { MemoryArchiveResult } from "@openchat/contracts"
import { useCallback, useEffect, useState } from "react"
import { request } from "../../api/transport"
import type { MemoryFilters } from "./memory-view"

/**
 * Explicit full-store archive search (#102). Inactive by default so the
 * page's normal loaded-window rendering is unchanged; once started, filter
 * changes re-query the server, stale responses are ignored, and a failure
 * clears only the full-search result (the loaded list stays intact).
 */
export type ArchiveSearchMode = "loaded" | "full"
export type ArchiveSearchStatus = "idle" | "loading" | "ready" | "error"

export interface ArchiveSearchState {
  mode: ArchiveSearchMode
  status: ArchiveSearchStatus
  result: MemoryArchiveResult | null
  start: () => void
  retry: () => void
  exit: () => void
  refresh: () => void
}

/** Builds the bounded public search URL from the current archive filters. */
export function archiveSearchUrl(filters: MemoryFilters): string {
  const params = new URLSearchParams()
  for (const key of ["search", "kind", "trust", "status", "topicTag", "scope"] as const) {
    const value = filters[key].trim()
    if (value.length > 0) params.set(key, value)
  }
  const query = params.toString()
  return `/api/memory/search${query.length > 0 ? `?${query}` : ""}`
}

export function useMemoryArchiveSearch(filters: MemoryFilters): ArchiveSearchState {
  const [mode, setMode] = useState<ArchiveSearchMode>("loaded")
  const [status, setStatus] = useState<ArchiveSearchStatus>("idle")
  const [result, setResult] = useState<MemoryArchiveResult | null>(null)
  const [nonce, setNonce] = useState(0)

  useEffect(() => {
    if (mode !== "full") return
    let cancelled = false
    setStatus("loading")
    setResult(null)
    request<MemoryArchiveResult>(archiveSearchUrl(filters)).then(
      (response) => {
        if (cancelled) return
        setResult(response)
        setStatus("ready")
      },
      () => {
        if (cancelled) return
        setResult(null)
        setStatus("error")
      },
    )
    return () => { cancelled = true }
  }, [mode, filters, nonce])

  const start = useCallback(() => {
    setMode("full")
    setNonce((value) => value + 1)
  }, [])
  const retry = useCallback(() => setNonce((value) => value + 1), [])
  const refresh = useCallback(() => setNonce((value) => value + 1), [])
  const exit = useCallback(() => {
    setMode("loaded")
    setStatus("idle")
    setResult(null)
  }, [])

  return { mode, status, result, start, retry, exit, refresh }
}
