/** The only Rust → host island event shape. */
export interface RuneActionEvent {
  readonly action: string
  readonly payload: Readonly<Record<string, unknown>>
}

const SECRET_KEY_PARTS = [
  "secret",
  "token",
  "password",
  "passwd",
  "passphrase",
  "jwt",
  "bearer",
  "authorization",
  "apikey",
  "cookie",
  "credential",
  "privatekey",
  "accesskey",
] as const
const MAX_PROPS_DEPTH = 64
const MAX_PROPS_NODES = 16_384
const OMIT = Symbol("omit-json-prop")

function isRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

function isSecretLikeKey(key: string): boolean {
  let normalized = ""
  for (const character of key) {
    const code = character.codePointAt(0) ?? 0
    const asciiAlphaNumeric =
      (code >= 0x41 && code <= 0x5a) ||
      (code >= 0x61 && code <= 0x7a) ||
      (code >= 0x30 && code <= 0x39)
    if (asciiAlphaNumeric) {
      normalized += character.toLowerCase()
    }
  }
  return SECRET_KEY_PARTS.some((part) => normalized.includes(part))
}

/**
 * Produces JSON for Rune props only after recursively checking serialized
 * property names against the Rust event key gate. Values are not inspected for
 * secret content; only their shape is walked. Accessors, cycles, unsupported
 * objects, and hostile proxy traps fail closed without including prop data in
 * an error or log.
 */
export function safeRunePropsJson(value: unknown): string | null {
  try {
    if (!isRecord(value)) return null
    const ancestors = new WeakSet<object>()
    let nodes = 0

    const clone = (current: unknown, depth: number, inArray: boolean): unknown | typeof OMIT => {
      nodes += 1
      if (nodes > MAX_PROPS_NODES || depth > MAX_PROPS_DEPTH) throw OMIT
      if (current === null || typeof current === "string" || typeof current === "boolean") {
        return current
      }
      if (typeof current === "number") return Number.isFinite(current) ? current : null
      if (
        typeof current === "undefined" ||
        typeof current === "function" ||
        typeof current === "symbol"
      ) {
        return inArray ? null : OMIT
      }
      if (typeof current === "bigint" || typeof current !== "object") throw OMIT
      if (ancestors.has(current)) throw OMIT

      ancestors.add(current)
      try {
        if (Array.isArray(current)) {
          const lengthDescriptor = Reflect.getOwnPropertyDescriptor(current, "length")
          const length = lengthDescriptor && "value" in lengthDescriptor ? lengthDescriptor.value : null
          if (typeof length !== "number" || !Number.isSafeInteger(length) || length < 0) throw OMIT
          const result: unknown[] = []
          for (let index = 0; index < length; index += 1) {
            const descriptor = Reflect.getOwnPropertyDescriptor(current, String(index))
            if (!descriptor) {
              result.push(null)
              continue
            }
            if (!("value" in descriptor)) throw OMIT
            const item = clone(descriptor.value, depth + 1, true)
            result.push(item === OMIT ? null : item)
          }
          return result
        }

        const prototype = Object.getPrototypeOf(current)
        if (prototype !== Object.prototype && prototype !== null) throw OMIT
        const result: Record<string, unknown> = Object.create(null) as Record<string, unknown>
        for (const key of Reflect.ownKeys(current)) {
          if (typeof key !== "string") continue
          const descriptor = Reflect.getOwnPropertyDescriptor(current, key)
          if (!descriptor) throw OMIT
          if (!descriptor.enumerable) continue
          if (isSecretLikeKey(key) || !("value" in descriptor)) throw OMIT
          const child = clone(descriptor.value, depth + 1, false)
          if (child !== OMIT) result[key] = child
        }
        return result
      } finally {
        ancestors.delete(current)
      }
    }

    const safeValue = clone(value, 0, false)
    if (safeValue === OMIT) return null
    const json = JSON.stringify(safeValue)
    return typeof json === "string" ? json : null
  } catch {
    return null
  }
}

function hasValidActionLength(action: string): boolean {
  let scalarCount = 0
  for (const _scalar of action) {
    scalarCount += 1
    if (scalarCount > 128) return false
  }
  return scalarCount > 0
}

/**
 * Decodes the strict `{ action, payload }` envelope emitted by Rust.
 * Legacy flat details and extra top-level fields are rejected at the shared
 * RuneSurface boundary instead of being forwarded to individual host screens.
 */
export function parseRuneActionEvent(value: unknown): RuneActionEvent | null {
  try {
    if (!isRecord(value)) return null
    const keys = Reflect.ownKeys(value)
    if (keys.length !== 2 || !keys.includes("action") || !keys.includes("payload")) return null

    const actionDescriptor = Object.getOwnPropertyDescriptor(value, "action")
    const payloadDescriptor = Object.getOwnPropertyDescriptor(value, "payload")
    if (
      !actionDescriptor ||
      !payloadDescriptor ||
      !("value" in actionDescriptor) ||
      !("value" in payloadDescriptor) ||
      !actionDescriptor.enumerable ||
      !payloadDescriptor.enumerable
    ) {
      return null
    }

    const action: unknown = actionDescriptor.value
    const payload: unknown = payloadDescriptor.value
    if (
      typeof action !== "string" ||
      !hasValidActionLength(action) ||
      !isRecord(payload)
    ) {
      return null
    }

    return { action, payload }
  } catch {
    // A hostile proxy or accessor must not crash the event listener.
    return null
  }
}
