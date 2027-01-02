import type { ModelInfo } from "@openchat/contracts"
import type { HansClient } from "./hans-client"
import { currentHansUser } from "./hans-identity"
import { hansModelInfo } from "./hans-normalize"
import { asRecord, finiteNumber, idText } from "./hans-records"
import type { Sanitize } from "./hans-sanitize"

/**
 * Maps `GET /api/models` onto the picker contract. Hans rows are
 * `{id,label,providerId,providerName,default,contextLimit?}`; unknown fields
 * and malformed rows are dropped, and every string is sanitized. Variants and
 * capability probes do not exist on Hans yet, so the existing phase-1 shape is
 * kept (no variants, tools/reasoning advertised as in the synthesis).
 */
export function normalizeModelCatalogue(
  raw: unknown,
  sanitize: Sanitize,
): ModelInfo[] {
  const body = asRecord(raw)
  const rows = body?.data
  if (!Array.isArray(rows)) return []
  const defaultId = idText(body?.default)
  const models: ModelInfo[] = []
  // Hans sends no catalogue cap; 1000 rows is a generous picker bound.
  for (const item of rows.slice(0, 1000)) {
    const record = asRecord(item)
    if (!record) continue
    const rawId = idText(record.id)
    if (!rawId) continue
    const id = sanitize(rawId)
    if (!id) continue
    const rawLabel = typeof record.label === "string" ? sanitize(record.label) : ""
    const rawProviderId =
      typeof record.providerId === "string" ? sanitize(record.providerId) : ""
    const rawProviderName =
      typeof record.providerName === "string" ? sanitize(record.providerName) : ""
    const contextLimit = finiteNumber(record.contextLimit)
    const model: ModelInfo = {
      id,
      name: rawLabel.length > 0 ? rawLabel : id,
      providerID: rawProviderId.length > 0 ? rawProviderId : "hans",
      providerName:
        rawProviderName.length > 0
          ? rawProviderName
          : rawProviderId.length > 0
            ? rawProviderId
            : "Hans",
      variants: [],
      contextLimit:
        contextLimit !== undefined && contextLimit >= 0 ? Math.floor(contextLimit) : 0,
      capabilities: { tools: true, reasoning: true, image: false },
      status: "active",
    }
    if (typeof record.configured === "boolean") model.configured = record.configured
    if (record.default === true || (defaultId !== undefined && rawId === defaultId)) {
      model.default = true
    }
    models.push(model)
  }
  return models
}

/**
 * Cached model catalogue for one Hans backend. `listModels` forces a refresh;
 * prompt validation reuses the cached read, refreshes once on a model miss and
 * treats an empty cached catalogue as a miss. `HANS_MODEL` is only a legacy
 * fallback (synthesized when Hans returns an empty catalogue) and a default
 * preference; when Hans has catalogue entries, validation accepts any entry
 * from that catalogue even if `HANS_MODEL` is set.
 */
export class HansModelCatalogue {
  /**
   * One cache per principal: Hans scopes `/api/models` to the authenticated
   * user, so a shared promise would hand user B the default and the valid ids
   * of user A (#99).
   */
  private readonly cached = new Map<string, Promise<ModelInfo[]>>()

  constructor(
    private readonly client: HansClient,
    private readonly fallback?: string,
  ) {}

  private cacheLoad(force: boolean): Promise<ModelInfo[]> {
    const principal = currentHansUser() ?? ""
    const existing = this.cached.get(principal)
    if (!force && existing) return existing
    const request = this.fetchRaw()
    this.cached.set(principal, request)
    const clear = () => {
      if (this.cached.get(principal) === request) this.cached.delete(principal)
    }
    request.then((models) => {
      if (models.length === 0) clear()
    }, clear)
    return request
  }

  async load(force = false): Promise<ModelInfo[]> {
    const models = await this.cacheLoad(force)
    if (models.length > 0) return models
    return this.fallback ? [hansModelInfo(this.fallback)] : []
  }

  /**
   * Ids used for prompt validation. A requested id missing from a non-empty
   * cached catalogue triggers one forced refresh and recheck; an empty
   * catalogue falls back to the synthesized `HANS_MODEL` entry when set.
   */
  async ids(requestedModel?: string): Promise<string[]> {
    let models = await this.cacheLoad(false)
    if (
      requestedModel !== undefined &&
      models.length > 0 &&
      !models.some((model) => model.id === requestedModel)
    ) {
      models = await this.cacheLoad(true)
    }
    if (models.length > 0) return models.map((model) => model.id)
    return this.fallback ? [this.fallback] : []
  }

  private async fetchRaw(): Promise<ModelInfo[]> {
    const raw = await this.client.requestJson<unknown>("GET", "/api/models")
    return normalizeModelCatalogue(raw, this.client.sanitize)
  }
}
