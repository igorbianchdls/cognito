// Ponte HTTP da Clínica: a pessoa e a empresa do Clerk (ou a pessoa fixa dos testes de tela, nunca em produção), corpo
// JSON limitado e erros em português. Nada do conteúdo do pedido vai para o registro de erros.
import { auth } from '@clerk/nextjs/server'
import { InboxError } from '@/products/crm/server/core/db'
import { ClinicaError } from '../core/db'

export const json = (status: number, body: unknown) => Response.json(body, { status, headers: { 'cache-control': 'private, no-store', 'x-robots-tag': 'noindex' } })
export async function pessoa(): Promise<{ userId: string; orgId: string } | null> {
  const teste = process.env.NODE_ENV !== 'production' ? process.env.NOTAS_TESTE_USUARIO : undefined
  if (teste) { const [userId, orgId] = teste.split(':'); if (userId && orgId) return { userId, orgId } }
  const { userId, orgId } = await auth()
  return userId && orgId ? { userId, orgId } : null
}
export async function corpo(request: Request, max: number): Promise<Record<string, unknown>> {
  if (Number(request.headers.get('content-length') ?? 0) > max) throw new ClinicaError('Pedido grande demais.', 413)
  const raw = await request.text()
  if (raw.length > max) throw new ClinicaError('Pedido grande demais.', 413)
  try { const v = JSON.parse(raw || '{}'); if (v && typeof v === 'object' && !Array.isArray(v)) return v } catch { /* cai no erro abaixo */ }
  throw new ClinicaError('Pedido inválido.')
}
export async function responder(escopo: string, fn: () => Promise<unknown>) {
  try { return json(200, await fn()) } catch (e) {
    if (e instanceof ClinicaError) return json(e.status, { erro: e.message, codigo: e.codigo })
    if (e instanceof InboxError) return json(e.status, { erro: e.message, codigo: e.code })
    console.error(JSON.stringify({ scope: 'clinica', route: escopo, code: (e as { code?: string }).code, message: (e as Error).name }))
    return json(500, { erro: 'Não foi possível concluir. Tente de novo em instantes.' })
  }
}
