import type { InfoResponse } from "@openchat/contracts"
import { useEffect, useState } from "react"
import { useNavigate } from "react-router-dom"
import { api } from "../api/client"
import { RuneSurface } from "../rune/RuneSurface"

/**
 * Development parity route for the Rune Settings index (#165). It renders the
 * `openchat-settings` island with the same data the React SettingsIndex reads
 * and lets the island ask React to navigate; `/settings` stays React-owned
 * until the parity suite covers every sub-view.
 */
export function RuneSettingsPage() {
  const navigate = useNavigate()
  const [info, setInfo] = useState<InfoResponse | null>(null)

  useEffect(() => {
    let active = true
    void api.info().then(
      (value) => {
        if (active) setInfo(value)
      },
      () => {
        if (active) setInfo(null)
      },
    )
    return () => {
      active = false
    }
  }, [])

  return (
    <div
      data-testid="rune-settings"
      className="flex min-h-0 flex-1 flex-col overflow-y-auto"
    >
      <div className="mx-auto w-full max-w-[768px] p-4">
        <RuneSurface
          island="openchat-settings"
          className="min-h-[640px] w-full"
          props={{
            version: info?.server?.version ?? "",
            hostReachable: info?.host.reachable ?? false,
            dictation: info?.dictation.enabled ?? false,
            documents: info?.artifacts.available ?? false,
            section: "overview",
          }}
          onChange={(event) => {
            const path = event.payload.path
            if (event.action === "navigate" && typeof path === "string" && path.startsWith("/settings/")) {
              navigate(path)
            }
          }}
        />
      </div>
    </div>
  )
}
