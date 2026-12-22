import { Link } from "react-router-dom"
import { useT } from "../i18n/provider"

/**
 * Secondary "Diagnostics" link beside a Retry button (#219). It is a normal
 * push, not a replace, so history is preserved and Back returns to the failed
 * route; the settings index owns the server-status surface.
 */
export function DiagnosticsLink({ className = "" }: { className?: string }) {
  const t = useT()
  return (
    <Link
      to="/settings"
      data-testid="diagnostics-link"
      className={`btn btn-ghost btn-sm pointer-coarse:min-h-11 ${className}`.trim()}
    >
      {t("diagnostics.open")}
    </Link>
  )
}
