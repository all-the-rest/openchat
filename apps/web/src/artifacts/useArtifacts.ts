import { useCallback, useEffect, useRef, useState } from "react"
import type { ArtifactResponse } from "@openchat/contracts"
import { api } from "../api/client"

export type ArtifactsLoadStatus = "loading" | "ready" | "error"

/**
 * The one artifacts read behind `/library` and `/images`: `GET /api/artifacts`
 * (metadata plus a freshly signed URL per item, `no-store` server-side).
 * Extracted from the former `/artifacts` page so both seats share one load,
 * one error state and one retry path instead of divergent copies.
 */
export function useArtifacts() {
  const [status, setStatus] = useState<ArtifactsLoadStatus>("loading")
  const [items, setItems] = useState<ArtifactResponse[]>([])
  const alive = useRef(true)

  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  const load = useCallback(async () => {
    setStatus("loading")
    try {
      const response = await api.artifacts()
      if (!alive.current) return
      setItems(response)
      setStatus("ready")
    } catch {
      if (!alive.current) return
      setStatus("error")
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  return { status, items, load }
}
