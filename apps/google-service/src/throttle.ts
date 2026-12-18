/** Fixed-window throttle, the same shape as the BFF's (#106). */
export interface ThrottleStatus {
  limited: boolean
  retryAfterSeconds: number
}

export class FixedWindowThrottle {
  private readonly hits = new Map<string, { count: number; resetAt: number }>()

  constructor(
    private readonly options: {
      limit: number
      windowMs: number
      now?: () => number
    },
  ) {}

  check(key: string): ThrottleStatus {
    const now = this.options.now?.() ?? Date.now()
    const bucket = this.hits.get(key)
    if (bucket === undefined || bucket.resetAt <= now) return { limited: false, retryAfterSeconds: 0 }
    if (bucket.count < this.options.limit) return { limited: false, retryAfterSeconds: 0 }
    return {
      limited: true,
      retryAfterSeconds: Math.max(1, Math.ceil((bucket.resetAt - now) / 1000)),
    }
  }

  record(key: string): void {
    const now = this.options.now?.() ?? Date.now()
    const bucket = this.hits.get(key)
    if (bucket === undefined || bucket.resetAt <= now) {
      this.hits.set(key, { count: 1, resetAt: now + this.options.windowMs })
      return
    }
    bucket.count += 1
  }

  reset(key: string): void {
    this.hits.delete(key)
  }
}
