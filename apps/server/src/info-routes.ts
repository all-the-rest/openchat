import type { Hono } from "hono"
import { STT_MODEL_ID } from "@openchat/contracts"
import type { AppsSurfaceInfo, CodeSurfaceInfo, DictationInfo, InfoResponse } from "@openchat/contracts"
import { SUPPORTED_OPENCODE_MAJOR_LABEL } from "@openchat/opencode"
import { localModelAvailable } from "./models"
import { artifactsSurface } from "./artifacts"
import { probeApps } from "./apps-cache"
import type { AppsCache } from "./apps-cache"
import type { AppEnv } from "./app"
import type { RouteDeps } from "./routes"

/** The `/api/info` surface, split out to keep `routes.ts` under the line cap. */
export function registerInfoRoutes(
  app: Hono<AppEnv>,
  deps: RouteDeps,
  appsCache: AppsCache,
): void {
  const { config, backend } = deps

  app.get("/api/info", async (c) => {
    // A partial or absent model set disables the on-device path without ever
    // hiding the microphone when the server STT is configured.
    const localAvailable = await localModelAvailable(config.STT_MODEL_DIR)
    const serverAvailable = Boolean(config.STT_URL)
    // The host may be unreachable (a dead tunnel is a normal operating state),
    // so the three host calls settle independently: one answer proves the host
    // is up, and a failed fragment degrades instead of failing the page load.
    const appsProbe = probeApps(appsCache, c.get("user"))
    const [info, models, agents] = await Promise.allSettled([
      backend.info(),
      backend.listModels(),
      backend.listAgents(),
    ])
    const appsAvailable = await appsProbe

    const hostReachable =
      info.status === "fulfilled" ||
      models.status === "fulfilled" ||
      agents.status === "fulfilled"

    c.header("Cache-Control", "no-store")
    return c.json({
      host: { reachable: hostReachable },
      server: info.status === "fulfilled" ? info.value : null,
      models: models.status === "fulfilled" ? models.value : [],
      agents: agents.status === "fulfilled" ? agents.value : [],
      scenario: config.BACKEND_MODE === "fake" ? config.FAKE_SCENARIO : config.BACKEND_MODE,
      dictation: {
        enabled: serverAvailable || localAvailable,
        maxSeconds: config.DICTATION_MAX_SECONDS,
        maxBytes: config.DICTATION_MAX_BYTES,
        local: { available: localAvailable, model: STT_MODEL_ID },
        server: { available: serverAvailable },
      } satisfies DictationInfo,
      code: {
        offered: config.CODE_SURFACE_ENABLED,
        configured: config.CODE_SURFACE_ENABLED && Boolean(config.CODE_HOST_ORIGIN),
        expectedVersion: SUPPORTED_OPENCODE_MAJOR_LABEL,
      } satisfies CodeSurfaceInfo,
      apps: { available: appsAvailable } satisfies AppsSurfaceInfo,
      artifacts: artifactsSurface(config),
    } satisfies InfoResponse)
  })
}
