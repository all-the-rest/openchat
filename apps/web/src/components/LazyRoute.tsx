import { Suspense, type ReactNode } from "react"

/**
 * Suspense boundary for one lazily imported route. It sits inside the shell
 * (the route element is the `Outlet` content), so navigating to a lazy route
 * keeps the sidebar and app bar mounted and only the content area waits.
 */
export function LazyRoute({ children }: { children: ReactNode }) {
  return <Suspense fallback={<RouteFallback />}>{children}</Suspense>
}

/** Placeholder while a lazily imported route chunk is in flight. */
function RouteFallback() {
  return (
    <div data-testid="route-loading" className="flex min-h-0 flex-1 items-center justify-center">
      <span className="loading loading-spinner loading-md" aria-hidden="true" />
    </div>
  )
}
