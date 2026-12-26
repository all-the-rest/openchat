export interface JsIslandHandle {
  update(propsJson: string): void
  unmount(): void
}

interface RuneGlue {
  default: (input?: unknown) => Promise<unknown>
  /** Sets the island catalog locale; exported by the Rune bundle. */
  set_locale(locale: string): void
  mount_rune_island(element: HTMLElement, name: string, propsJson: string): JsIslandHandle
}

const runtimeUrl = new URL("/rune/app.js", window.location.origin).href

let runtime: Promise<RuneGlue> | null = null

export function loadRuneRuntime(): Promise<RuneGlue> {
  runtime ??= (import(/* @vite-ignore */ runtimeUrl) as Promise<RuneGlue>)
    .then(async (glue) => {
      await glue.default()
      return glue
    })
    .catch((error: unknown) => {
      runtime = null
      throw error
    })
  return runtime
}
