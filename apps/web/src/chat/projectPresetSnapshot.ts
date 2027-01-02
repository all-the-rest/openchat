import { createCapabilitiesSchema, type CreateCapabilities, type SessionCapabilityView } from "@openchat/contracts"

export function snapshotProjectPreset(view: SessionCapabilityView): CreateCapabilities | null {
  if (!view.supported || view.mode !== "native") return null
  const parsed = createCapabilitiesSchema.safeParse({
    version: 1,
    activate: view.catalog.filter(row => row.override === "activate").map(row => row.metadata.id),
    suppress: view.catalog.filter(row => row.override === "suppress").map(row => row.metadata.id),
  })
  return parsed.success ? parsed.data : null
}
