import { useEffect, useRef } from "react"
import { CloseIcon } from "../components/icons"
import { useT } from "../i18n/provider"
import { useModalFocus } from "../lib/useModalFocus"
import { SettingsNav } from "./SettingsNav"
import type { SettingsSection } from "./sections"

/**
 * The settings index as a modal drawer below `lg` (#214, spec 16 §6). The
 * caller owns the open state; this panel owns the dialog semantics, the
 * initial focus, `Escape` and - through `useModalFocus` - the Tab trap and the
 * focus restore on close (including an unmount when the viewport grows past
 * `lg`). A pointer on the backdrop closes it too.
 */
export function SettingsIndexDrawer({
  sections,
  onClose,
}: {
  sections: readonly SettingsSection[]
  onClose: () => void
}) {
  const t = useT()
  const searchRef = useRef<HTMLInputElement>(null)
  const { panelRef, onKeyDown: trapTab } = useModalFocus<HTMLDivElement>({
    initialFocus: searchRef,
  })

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return
      event.preventDefault()
      onClose()
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [onClose])

  return (
    <div className="fixed inset-0 z-40 lg:hidden" data-testid="settings-drawer">
      <div
        className="absolute inset-0 bg-scrim"
        aria-hidden="true"
        data-testid="settings-drawer-backdrop"
        onClick={onClose}
      />
      <div
        id="settings-index-drawer"
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={t("settings.title")}
        data-testid="settings-drawer-panel"
        onKeyDown={trapTab}
        className="relative flex h-full w-[340px] max-w-[85vw] flex-col overflow-y-auto border-e border-subtle bg-sidebar p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-[max(0.75rem,env(safe-area-inset-top))] shadow-xl"
      >
        <div className="flex items-center justify-between gap-2 pb-3">
          <p className="text-sm font-semibold">{t("settings.title")}</p>
          <button
            type="button"
            data-testid="settings-drawer-close"
            onClick={onClose}
            aria-label={t("settings.indexClose")}
            className="btn btn-ghost btn-sm btn-square pointer-coarse:min-h-11 pointer-coarse:min-w-11"
          >
            <CloseIcon className="size-4" />
          </button>
        </div>
        <SettingsNav
          sections={sections}
          testId="settings-drawer-nav"
          onNavigate={onClose}
          searchRef={searchRef}
        />
      </div>
    </div>
  )
}
