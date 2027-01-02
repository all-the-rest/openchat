import type { ModelInfo } from "@openchat/contracts"

/** Hans reports the provider kind as its label; separate configured providers
 * of that kind still have distinct stable IDs. Do not lose that distinction
 * even if a search temporarily hides the other provider. */
export function modelProviderLabel(model: ModelInfo, catalogue: readonly ModelInfo[]): string {
  const ambiguous = catalogue.some((entry) =>
    entry.providerName === model.providerName && entry.providerID !== model.providerID)
  return ambiguous ? `${model.providerName} (${model.providerID})` : model.providerName
}
