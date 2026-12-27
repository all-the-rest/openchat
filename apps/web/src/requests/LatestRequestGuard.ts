/** Accepts an async result only while mounted and only for the newest request. */
export class LatestRequestGuard {
  private latest = 0
  private mounted = true

  begin(): number {
    this.latest += 1
    return this.latest
  }

  isCurrent(requestId: number): boolean {
    return this.mounted && requestId === this.latest
  }

  mount(): void {
    this.mounted = true
  }

  unmount(): void {
    this.mounted = false
  }
}
