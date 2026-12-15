import type { ProviderInfo } from "@openchat/contracts"
import { BackendError } from "./errors"
import { HansHttpError, type HansClient } from "./hans-client"
import { asRecord, idText } from "./hans-normalize"
import type { Sanitize } from "./hans-sanitize"
import type { ProviderKeyInput } from "./index"

/** Hans' admin key route takes exactly `{apiKey}` and toggles one model id. */
const KEY_METHODS = [
  {
    id: "key",
    type: "key" as const,
    label: "API key",
    form: [
      {
        key: "apiKey",
        title: "API key",
        required: true,
        type: "string" as const,
        secret: true,
        maxLength: 4096,
      },
    ],
  },
]

/**
 * Maps `GET /api/admin/providers/status` `{models:[{id,label,kind,
 * hasApiKey,configured,default,contextLimit?}]}` onto the provider list. Each
 * Hans model id is a key-update target; `connections` stays empty because Hans
 * exposes no connection records, and `connected` mirrors `configured`. OAuth
 * methods never appear (Hans onboarding is API-key-only). The `decision` and
 * `opencode` status blocks are not per-model catalogue rows and are not mapped.
 */
export function normalizeProviders(raw: unknown, sanitize: Sanitize): ProviderInfo[] {
  const rows = asRecord(raw)?.models
  if (!Array.isArray(rows)) return []
  const providers: ProviderInfo[] = []
  for (const item of rows) {
    const record = asRecord(item)
    if (!record) continue
    const rawId = idText(record.id)
    if (!rawId) continue
    const id = sanitize(rawId)
    if (!id) continue
    const rawLabel = typeof record.label === "string" ? sanitize(record.label) : ""
    providers.push({
      id,
      name: rawLabel.length > 0 ? rawLabel : id,
      connected: record.configured === true,
      methods: KEY_METHODS,
      connections: [],
    })
  }
  return providers
}

export async function listHansProviders(client: HansClient): Promise<ProviderInfo[]> {
  try {
    const raw = await client.requestJson<unknown>("GET", "/api/admin/providers/status")
    return normalizeProviders(raw, client.sanitize)
  } catch (error) {
    // The BFF service user is normally not a Hans admin: hide the surface
    // instead of failing the first-run page.
    if (error instanceof HansHttpError && error.status === 403) return []
    throw error
  }
}

export async function connectHansProviderKey(
  client: HansClient,
  input: ProviderKeyInput,
): Promise<void> {
  if (input.methodID !== undefined && input.methodID !== "key") {
    throw new BackendError(
      "invalid",
      `Unknown provider method: ${client.sanitize(input.methodID)}`,
    )
  }
  try {
    // `answer` and `label` have no fields in Hans' strict key body (hans#60).
    await client.requestJson<unknown>(
      "PUT",
      `/api/admin/providers/${encodeURIComponent(input.providerID)}/key`,
      { apiKey: input.key },
    )
  } catch (error) {
    if (error instanceof HansHttpError && error.status === 403) {
      throw new BackendError(
        "unsupported",
        "Hans provider key updates require an admin service user (hans#60)",
      )
    }
    throw error
  }
}
