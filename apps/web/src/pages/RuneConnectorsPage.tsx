import { useCallback, useEffect, useState } from "react"
import { useNavigate } from "react-router-dom"
import type { AppsResponse } from "@openchat/contracts"
import { api } from "../api/client"
import { RuneSurface } from "../rune/RuneSurface"

type LoadStatus = "loading" | "ready" | "error"

/**
 * Development parity route for the Rune Connectors sub-view (#165). React
 * keeps the `/apps` fetch and the route; the island renders the status and
 * reports retry/navigation back through `openchat-connectors-change`.
 *
 * The host is deliberately taller than the viewport: a Rune canvas clips what
 * does not fit, so a short host would hide the lower rows. The flipped surface
 * will size the island to the real layout instead.
 */
export function RuneConnectorsPage() {
  const navigate = useNavigate()
  const [status, setStatus] = useState<LoadStatus>("loading")
  const [data, setData] = useState<AppsResponse | null>(null)

  const load = useCallback(() => {
    setStatus("loading")
    return api.apps().then(
      (value) => {
        setData(value)
        setStatus("ready")
      },
      () => setStatus("error"),
    )
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const servers = (data?.servers ?? []).map((server) => ({
    name: server.name,
    title: server.title ?? "",
    status: server.status,
  }))

  return (
    <div
      data-testid="rune-connectors"
      className="flex min-h-0 flex-1 flex-col overflow-y-auto"
    >
      <div className="mx-auto w-full max-w-[768px] p-4">
        <RuneSurface
          island="openchat-connectors"
          className="h-[1600px] w-full"
          props={{ status, available: data?.available ?? false, servers }}
          onChange={(detail) => {
            const change = (detail ?? {}) as { retry?: unknown; navigate?: unknown }
            if (change.retry === true) void load()
            if (typeof change.navigate === "string") navigate(change.navigate)
          }}
        />
      </div>
    </div>
  )
}
