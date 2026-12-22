/**
 * Serializes account mutations that read a guard, await downstream work and
 * then commit (#94). Interleaved requests would otherwise both pass the same
 * guard: two role changes could leave the deployment without an enabled
 * super-admin, and a queued action could run after its actor was demoted.
 *
 * The BFF is one process, so an in-process promise queue is enough. A failed
 * run never blocks the next one.
 */
export type AdminMutationQueue = <T>(run: () => Promise<T>) => Promise<T>

export function createAdminMutationQueue(): AdminMutationQueue {
  let tail: Promise<unknown> = Promise.resolve()
  return <T>(run: () => Promise<T>): Promise<T> => {
    const result = tail.then(run, run)
    tail = result.catch(() => undefined)
    return result
  }
}
