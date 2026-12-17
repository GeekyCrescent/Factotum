/**
 * JSON Schema for Codex's `--output-schema` (spec 2026-12-15-codex-como-motor, D6). Pure.
 *
 * MEASURED 2026-12-17 (F3), not in A8: Codex hands the schema to OpenAI's STRICT structured output, which
 * refuses a schema whose `required` does not list EVERY property («'required' is required to be supplied
 * and to be an array including every key in properties», 400). The packages' schemas (zod, draft-07) leave
 * optional fields out of `required`. So, on the way out, every property becomes required and an optional
 * one NULLABLE; on the way back, the `null` of a field that was optional is dropped, so each package checks
 * the answer against its own schema exactly as before. `maxLength` and `pattern` were accepted; `$schema`
 * is dropped.
 */

type Json = unknown

const isRecord = (value: Json): value is Readonly<Record<string, Json>> => typeof value === 'object' && value !== null && !Array.isArray(value)

/** Every property required, the optional ones `anyOf [it, null]`, `additionalProperties: false`. */
export function toStrictSchema(schema: Json): Json {
  if (Array.isArray(schema)) return schema.map(toStrictSchema)
  if (!isRecord(schema)) return schema
  const out: Record<string, Json> = {}
  for (const [key, value] of Object.entries(schema)) if (key !== '$schema') out[key] = toStrictSchema(value)
  const properties = out['properties']
  if (out['type'] === 'object' && isRecord(properties)) {
    const required = new Set(Array.isArray(schema['required']) ? (schema['required'] as readonly Json[]) : [])
    const strict: Record<string, Json> = {}
    for (const [key, value] of Object.entries(properties)) strict[key] = required.has(key) ? value : { anyOf: [value, { type: 'null' }] }
    out['properties'] = strict
    out['required'] = Object.keys(strict)
    out['additionalProperties'] = false
  }
  return out
}

/** The object schema a node describes, looking through one `anyOf`. */
function objectOf(schema: Json): Readonly<Record<string, Json>> | undefined {
  if (!isRecord(schema)) return undefined
  if (isRecord(schema['properties']) || schema['items'] !== undefined) return schema
  const anyOf = schema['anyOf']
  return Array.isArray(anyOf) ? anyOf.map(objectOf).find((branch) => branch !== undefined) : undefined
}

/** The answer with the `null` of every field the ORIGINAL schema had as optional dropped. */
export function dropOptionalNulls(value: Json, schema: Json): Json {
  const node = objectOf(schema)
  if (node === undefined) return value
  if (Array.isArray(value)) return value.map((item) => dropOptionalNulls(item, node['items']))
  if (!isRecord(value) || !isRecord(node['properties'])) return value
  const properties = node['properties']
  const required = new Set(Array.isArray(node['required']) ? (node['required'] as readonly Json[]) : [])
  const out: Record<string, Json> = {}
  for (const [key, field] of Object.entries(value)) {
    if (field === null && !required.has(key)) continue
    out[key] = dropOptionalNulls(field, properties[key])
  }
  return out
}
