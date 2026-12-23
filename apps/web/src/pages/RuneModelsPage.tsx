import { useT } from "../i18n/provider"
import { useHeadingFocus } from "../settings/useSettleFocus"
import { useModelsSettings } from "../settings/useModelsSettings"
import { RuneSurface } from "../rune/RuneSurface"

/**
 * Development parity route for the Rune Models sub-view (#165). The catalogue,
 * the host default and the browser-local completion choice stay in React
 * (`useModelsSettings`); the island renders them and reports intents back.
 *
 * The host is deliberately taller than the viewport: a Rune canvas clips what
 * does not fit, so a short host would hide the lower rows.
 */
export function RuneModelsPage() {
  const t = useT()
  // The layout delegates focus to the arriving view: the canvas heading is
  // not a DOM node, so a hidden heading takes the focus seat.
  const headingRef = useHeadingFocus()
  const {
    status,
    models,
    hostDefault,
    announcement,
    browserDefault,
    hasCompletion,
    retry,
    setDefault,
    clearDefault,
  } = useModelsSettings()

  return (
    <div data-testid="rune-models" className="flex min-h-0 flex-1 flex-col overflow-y-auto">
      <h2 ref={headingRef} tabIndex={-1} className="sr-only">
        {t("settings.navModels")}
      </h2>
      <div className="mx-auto w-full max-w-[768px] p-4">
        <RuneSurface
          island="openchat-models"
          className="h-[2000px] w-full"
          props={{
            status,
            models: models.map((model) => ({
              id: model.id,
              name: model.name,
              providerID: model.providerID,
              providerName: model.providerName,
              status: model.status,
              default: model.default,
              contextLimit: model.contextLimit,
              capabilities: {
                tools: model.capabilities.tools,
                reasoning: model.capabilities.reasoning,
                image: model.capabilities.image,
              },
            })),
            browserDefault: browserDefault ?? "",
            hostDefault:
              hostDefault === undefined
                ? "loading"
                : hostDefault === "error"
                  ? "error"
                  : hostDefault === null
                    ? "unset"
                    : "model",
            hostDefaultName: hostDefault && hostDefault !== "error" ? hostDefault.name : "",
            hasCompletion,
            announcement,
          }}
          onChange={(detail) => {
            const change = (detail ?? {}) as { action?: unknown; model?: unknown }
            if (change.action === "retry") retry()
            else if (change.action === "clear-default") clearDefault()
            else if (change.action === "set-default" && typeof change.model === "string") {
              const model = models.find((entry) => entry.id === change.model)
              if (model) setDefault(model)
            }
          }}
        />
      </div>
    </div>
  )
}
