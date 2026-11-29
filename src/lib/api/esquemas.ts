// Esquemas das APIs (Analytics, ERP): os valores da URL no tipo que cada campo pede e a conversão dos esquemas zod em
// JSON Schema para as especificações OpenAPI. Os esquemas são os mesmos que validam os pedidos: a documentação não se
// separa do que a API aceita.
import { z } from 'zod'

/** Os valores da URL viram o tipo que o campo pede (número, sim/não, lista ou objeto em JSON). */
export function valoresDaUrl(schema: z.AnyZodObject, q: URLSearchParams) {
  const forma = schema.shape as Record<string, z.ZodTypeAny>
  const saida: Record<string, unknown> = {}
  for (const [k, v] of q) {
    const t = forma[k] ? base(forma[k]) : undefined
    if (t instanceof z.ZodNumber) saida[k] = v === '' ? undefined : Number(v)
    else if (t instanceof z.ZodBoolean) saida[k] = v === 'true' || v === '1'
    else if (t instanceof z.ZodArray || t instanceof z.ZodObject || t instanceof z.ZodRecord) { try { saida[k] = JSON.parse(v) } catch { throw new Error(`${k}: envie em JSON.`) } }
    else saida[k] = v
  }
  return saida
}
export function base(t: z.ZodTypeAny): z.ZodTypeAny {
  if (t instanceof z.ZodOptional || t instanceof z.ZodNullable) return base(t.unwrap())
  if (t instanceof z.ZodDefault) return base(t._def.innerType)
  if (t instanceof z.ZodEffects) return base(t.innerType())
  if (t instanceof z.ZodPipeline) return base(t._def.out)
  if (t instanceof z.ZodCatch) return base(t._def.innerType)
  return t
}

// ---------------------------------------------------------------- zod → JSON Schema

export type Json = Record<string, unknown>
export function paraJsonSchema(t: z.ZodTypeAny): Json {
  const d = t.description
  const com = (j: Json) => (d && !j.description ? { ...j, description: d } : j)
  if (t instanceof z.ZodOptional) return com(paraJsonSchema(t.unwrap()))
  if (t instanceof z.ZodNullable) { const j = paraJsonSchema(t.unwrap()); return com({ ...j, nullable: true }) }
  if (t instanceof z.ZodDefault) return com({ ...paraJsonSchema(t._def.innerType), default: t._def.defaultValue() })
  if (t instanceof z.ZodEffects) return com(paraJsonSchema(t.innerType()))
  if (t instanceof z.ZodString) {
    const j: Json = { type: 'string' }
    for (const c of t._def.checks) {
      if (c.kind === 'min') j.minLength = c.value
      else if (c.kind === 'max') j.maxLength = c.value
      else if (c.kind === 'uuid') j.format = 'uuid'
      else if (c.kind === 'url') j.format = 'uri'
      else if (c.kind === 'date') j.format = 'date'
      else if (c.kind === 'regex') j.pattern = c.regex.source
    }
    return com(j)
  }
  if (t instanceof z.ZodNumber) {
    const j: Json = { type: t._def.checks.some(c => c.kind === 'int') ? 'integer' : 'number' }
    for (const c of t._def.checks) { if (c.kind === 'min') j.minimum = c.value; if (c.kind === 'max') j.maximum = c.value }
    return com(j)
  }
  if (t instanceof z.ZodBoolean) return com({ type: 'boolean' })
  if (t instanceof z.ZodLiteral) return com({ const: t.value })
  if (t instanceof z.ZodEnum) return com({ type: 'string', enum: t.options })
  if (t instanceof z.ZodArray) {
    const j: Json = { type: 'array', items: paraJsonSchema(t.element) }
    if (t._def.minLength) j.minItems = t._def.minLength.value
    if (t._def.maxLength) j.maxItems = t._def.maxLength.value
    return com(j)
  }
  if (t instanceof z.ZodRecord) return com({ type: 'object', additionalProperties: paraJsonSchema(t._def.valueType) })
  if (t instanceof z.ZodUnion || t instanceof z.ZodDiscriminatedUnion) return com({ anyOf: ([...(t.options as Iterable<z.ZodTypeAny>)]).map(paraJsonSchema) })
  if (t instanceof z.ZodIntersection) return com({ allOf: [paraJsonSchema(t._def.left), paraJsonSchema(t._def.right)] })
  if (t instanceof z.ZodNativeEnum) return com({ enum: Object.values(t.enum as Record<string, unknown>) })
  if (t instanceof z.ZodNull) return com({ type: 'null' })
  if (t instanceof z.ZodDate) return com({ type: 'string', format: 'date-time' })
  if (t instanceof z.ZodTuple) return com({ type: 'array', prefixItems: (t.items as z.ZodTypeAny[]).map(paraJsonSchema) })
  if (t instanceof z.ZodLazy) return com({})
  if (t instanceof z.ZodPipeline) return com(paraJsonSchema(t._def.in))
  if (t instanceof z.ZodCatch || t instanceof z.ZodReadonly) return com(paraJsonSchema(t._def.innerType))
  if (t instanceof z.ZodBranded) return com(paraJsonSchema(t._def.type))
  if (t instanceof z.ZodObject) {
    const forma = t.shape as Record<string, z.ZodTypeAny>
    const req = Object.entries(forma).filter(([, v]) => !v.isOptional()).map(([k]) => k)
    const estrito = t._def.unknownKeys === 'strict'
    return com({ type: 'object', properties: Object.fromEntries(Object.entries(forma).map(([k, v]) => [k, paraJsonSchema(v)])), ...(req.length ? { required: req } : {}), ...(estrito ? { additionalProperties: false } : {}) })
  }
  return com({})
}

