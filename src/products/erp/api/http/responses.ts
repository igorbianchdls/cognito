import { randomUUID } from 'node:crypto'
import { NextResponse } from 'next/server'
import { ZodError, type output, type ZodIssue, type ZodTypeAny } from 'zod'
import { ErpDomainError, normalizeErpError } from '../../shared/erpErrors'
import { erpHttpContext } from './context'

// "Revise os campos informados" dizendo quais (os nomes do corpo, legíveis) e, em details.campos, o problema de cada um:
// as telas mostram a lista, para ninguém ficar adivinhando o campo.
const fieldOf = (issue: ZodIssue) => issue.path.filter(part => typeof part === 'string').pop() as string | undefined
const readable = (field: string) => field.replace(/_id$/, '').replace(/^endereco_/, '').replace(/_/g, ' ')
function issueMessage(issue: ZodIssue) {
  // Mensagens escritas nos schemas já estão em português; as padrões do zod (em inglês) viram frases curtas.
  if (issue.code === 'custom' || (issue.code === 'invalid_string' && !/^Invalid/.test(issue.message))) return issue.message
  if (issue.code === 'too_small') return issue.type === 'string' ? (Number(issue.minimum) <= 1 ? 'Preencha este campo.' : `Mínimo de ${issue.minimum} caracteres.`) : `Valor mínimo: ${issue.minimum}.`
  if (issue.code === 'too_big') return issue.type === 'string' ? `Máximo de ${issue.maximum} caracteres.` : `Valor máximo: ${issue.maximum}.`
  if (issue.code === 'invalid_enum_value') return 'Escolha uma das opções.'
  if (issue.code === 'invalid_type') return issue.received === 'undefined' || issue.received === 'null' ? 'Preencha este campo.' : 'Valor em formato inválido.'
  return /^[A-Z][a-z]+ /.test(issue.message) && !/[ãçéêíóõú]/.test(issue.message) ? 'Valor inválido.' : issue.message
}
function validationDetails(error: ZodError) {
  const seen = new Set<string>()
  const campos = error.issues.flatMap(issue => {
    // Campo que o corpo não aceita (schema estrito): aponta o nome dele em vez de um erro sem campo.
    if (issue.code === 'unrecognized_keys') return issue.keys.filter(key => !seen.has(key)).map(key => (seen.add(key), { campo: key, mensagem: 'Campo não aceito aqui; remova-o.' }))
    const campo = fieldOf(issue)
    if (!campo || seen.has(campo)) return []
    seen.add(campo)
    return [{ campo, mensagem: issueMessage(issue) }]
  })
  return { ...error.flatten(), campos }
}
function validationMessage(error: ZodError) {
  const names = validationDetails(error).campos.slice(0, 3).map(item => readable(item.campo))
  return names.length ? `Revise os campos informados: ${names.join(', ')}.` : 'Revise os campos informados.'
}
export { ErpDomainError } from '../../shared/erpErrors'

/** O caractere nulo não é texto e o banco não o grava: recusa dizendo o campo. */
function rejectNullCharacter(value: unknown, field = '') {
  if (typeof value === 'string' ? value.includes('\u0000') : false) throw new ErpDomainError('VALIDATION_ERROR', `O texto${field ? ` de ${readable(field)}` : ''} tem um caractere inválido. Apague e digite de novo.`, 422)
  if (value && typeof value === 'object') for (const [key, item] of Object.entries(value)) rejectNullCharacter(item, Array.isArray(value) ? field : key)
}

export async function parseErpBody<TSchema extends ZodTypeAny>(request: Request, schema: TSchema): Promise<output<TSchema>> {
  let body: unknown
  try { body = await request.json() } catch { throw new ErpDomainError('INVALID_JSON', 'Envie um corpo JSON válido.', 400) }
  rejectNullCharacter(body)
  const parsed = schema.safeParse(body)
  if (!parsed.success) throw new ErpDomainError('VALIDATION_ERROR', validationMessage(parsed.error), 422, validationDetails(parsed.error))
  return parsed.data as output<TSchema>
}

export function erpErrorResponse(error: unknown) {
  const correlationId = erpHttpContext.getStore()?.correlationId ?? randomUUID()
  const normalized = error instanceof ZodError
    ? new ErpDomainError('VALIDATION_ERROR', validationMessage(error), 422, validationDetails(error))
    : normalizeErpError(error)
  console.error(JSON.stringify({ level: 'error', scope: 'erp', correlationId, code: normalized.code }))
  return NextResponse.json({ error: { code: normalized.code, message: normalized.message, details: normalized.details, correlationId, recovery: normalized.recovery } }, {
    status: normalized.status, headers: { 'x-correlation-id': correlationId, 'Cache-Control': 'no-store' },
  })
}

export function erpFailure(message: string, status: number) {
  const code = status === 401 ? 'AUTH_REQUIRED' : status === 403 ? 'ACCESS_DENIED' : status === 404 ? 'NOT_FOUND' : status === 409 ? 'VERSION_CONFLICT' : 'VALIDATION_ERROR'
  return erpErrorResponse(new ErpDomainError(code, message, status))
}
