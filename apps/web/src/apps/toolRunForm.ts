import type { MessageKey, MessageVars } from "../i18n"

/**
 * The slice of a tool's JSON input schema this page can honestly enter:
 * flat object properties of type string, number/integer, boolean, or a
 * string enum. Anything else (nested objects, arrays, `$ref`, a schema the
 * host truncated to its marker, …) is reported unsupported so the UI can
 * say the parameters cannot be entered here instead of faking a form.
 * A tool with no schema at all runs with no arguments.
 */
export type ToolRunField =
  | { name: string; kind: "string"; required: boolean; defaultValue?: string }
  | { name: string; kind: "number"; required: boolean; defaultValue?: string }
  | { name: string; kind: "integer"; required: boolean; defaultValue?: string }
  | { name: string; kind: "boolean"; required: boolean; defaultValue?: boolean }
  | { name: string; kind: "enum"; required: boolean; options: string[]; defaultValue?: string }

export type ToolRunForm =
  | { supported: true; fields: ToolRunField[] }
  | { supported: false }

export type ToolRunValues = Record<string, string | boolean>

export type BuildRunArguments =
  | { ok: true; arguments: Record<string, unknown> }
  | { ok: false; key: MessageKey; vars: MessageVars }

const MAX_FIELDS = 32
const RESULT_LIMIT = 4000

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function parseField(name: string, spec: unknown, required: boolean): ToolRunField | null {
  if (!isRecord(spec)) return null
  if (Array.isArray(spec.enum)) {
    if (spec.enum.length === 0 || spec.enum.some((option) => typeof option !== "string")) {
      return null
    }
    const options = [...(spec.enum as string[])]
    return {
      name,
      kind: "enum",
      required,
      options,
      ...(typeof spec.default === "string" && options.includes(spec.default)
        ? { defaultValue: spec.default }
        : {}),
    }
  }
  if (spec.type === "string") {
    return {
      name,
      kind: "string",
      required,
      ...(typeof spec.default === "string" ? { defaultValue: spec.default } : {}),
    }
  }
  if (spec.type === "number" || spec.type === "integer") {
    return {
      name,
      kind: spec.type,
      required,
      ...(typeof spec.default === "number" && Number.isFinite(spec.default)
        ? { defaultValue: String(spec.default) }
        : {}),
    }
  }
  if (spec.type === "boolean") {
    return {
      name,
      kind: "boolean",
      required,
      ...(typeof spec.default === "boolean" ? { defaultValue: spec.default } : {}),
    }
  }
  return null
}

export function parseToolRunForm(schema: unknown): ToolRunForm {
  if (schema === undefined || schema === null) return { supported: true, fields: [] }
  if (!isRecord(schema)) return { supported: false }
  // The host's truncated marker: the real shape was too large to show, so
  // entering values against the empty marker would be a fake form.
  if (schema._truncated === true) return { supported: false }
  // Combinators / pattern keys can impose arguments this form cannot enter.
  if ("allOf" in schema || "patternProperties" in schema) return { supported: false }
  const properties = schema.properties
  if (properties === undefined) {
    // A bare `{type: "object"}` carries no fields; typed additional
    // properties (present and not `false`) could carry arguments the form
    // cannot enter, as can any other shape without properties.
    if ("additionalProperties" in schema && schema.additionalProperties !== false) {
      return { supported: false }
    }
    return schema.type === "object" ? { supported: true, fields: [] } : { supported: false }
  }
  if (!isRecord(properties)) return { supported: false }
  const entries = Object.entries(properties)
  if (entries.length > MAX_FIELDS) return { supported: false }
  const required = new Set(
    Array.isArray(schema.required)
      ? schema.required.filter((name): name is string => typeof name === "string")
      : [],
  )
  // A required name with no property could never be supplied here.
  if ([...required].some((name) => !(name in properties))) return { supported: false }
  const fields: ToolRunField[] = []
  for (const [name, spec] of entries) {
    const field = parseField(name, spec, required.has(name))
    if (field === null) return { supported: false }
    fields.push(field)
  }
  return { supported: true, fields }
}

/** The form's initial values: the schema defaults the host declared. */
export function initialRunValues(fields: readonly ToolRunField[]): ToolRunValues {
  const values: ToolRunValues = {}
  for (const field of fields) {
    if (field.defaultValue !== undefined) values[field.name] = field.defaultValue
  }
  return values
}

/** One field's validation failure, for per-field `aria-describedby` text. */
export interface RunFieldError {
  key: MessageKey
  vars: MessageVars
}

type CoerceResult =
  | { present: true; value: unknown }
  | { present: false }
  | { error: RunFieldError }

const NUMERIC_RE = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/

function coerceField(field: ToolRunField, raw: string | boolean | undefined): CoerceResult {
  if (field.kind === "boolean") {
    // An explicitly entered boolean (touched, or initialized from the
    // schema default) is sent even when false; untouched stays omitted.
    if (field.required || raw !== undefined) return { present: true, value: raw === true }
    return { present: false }
  }
  const text = typeof raw === "string" ? raw : ""
  if (text.trim().length === 0) {
    if (field.required) {
      return { error: { key: "apps.toolRun.missingRequired", vars: { field: field.name } } }
    }
    return { present: false }
  }
  if (field.kind === "number" || field.kind === "integer") {
    const trimmed = text.trim()
    const value = NUMERIC_RE.test(trimmed) ? Number(trimmed) : Number.NaN
    if (
      !Number.isFinite(value) ||
      (field.kind === "integer" && !Number.isInteger(value))
    ) {
      return { error: { key: "apps.toolRun.invalidNumber", vars: { field: field.name } } }
    }
    return { present: true, value }
  }
  if (field.kind === "enum" && !field.options.includes(text)) {
    // Re-checked against the current schema on every submit, so a value
    // left over from a superseded schema can never be sent out-of-enum.
    return { error: { key: "apps.toolRun.invalidEnum", vars: { field: field.name } } }
  }
  return { present: true, value: text }
}

/** All per-field errors of one submit attempt, keyed by field name. */
export function runFieldErrors(
  fields: readonly ToolRunField[],
  values: ToolRunValues,
): Record<string, RunFieldError> {
  const errors: Record<string, RunFieldError> = {}
  for (const field of fields) {
    const result = coerceField(field, values[field.name])
    if ("error" in result) errors[field.name] = result.error
  }
  return errors
}

/**
 * Coerces the entered values to the arguments record. Empty optional fields
 * are omitted rather than sent; a required blank, a non-numeric or
 * non-integer number, or an out-of-enum value is reported against its
 * field, never silently coerced.
 */
export function buildRunArguments(
  fields: readonly ToolRunField[],
  values: ToolRunValues,
): BuildRunArguments {
  const args: Record<string, unknown> = {}
  for (const field of fields) {
    const result = coerceField(field, values[field.name])
    if ("error" in result) return { ok: false, ...result.error }
    if (result.present) args[field.name] = result.value
  }
  return { ok: true, arguments: args }
}

/**
 * Renders a run result as bounded plain text. Strings pass through as-is;
 * anything else is JSON. Past the limit the text is cut and flagged so the
 * UI can say so — the host already bounds its strings, this is the page's
 * own ceiling on top.
 */
export function formatToolRunResult(result: unknown): { text: string; truncated: boolean } {
  let text: string
  if (typeof result === "string") {
    text = result
  } else {
    try {
      text = JSON.stringify(result, null, 2) ?? String(result)
    } catch {
      text = String(result)
    }
  }
  if (text.length <= RESULT_LIMIT) return { text, truncated: false }
  return { text: text.slice(0, RESULT_LIMIT), truncated: true }
}
