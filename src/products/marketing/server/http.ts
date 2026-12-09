// Ponte HTTP das rotas de Automações e Anúncios do Marketing: a pessoa e a empresa ativa do Clerk (ou a pessoa fixa dos
// testes de tela, nunca em produção), corpo JSON limitado e erros em português. Os erros do CRM (InboxError) passam
// com o status e a mensagem deles.
import { auth } from '@clerk/nextjs/server'
import { InboxError, type Person } from '@/products/crm/server/core/db'
import { MetaAdsError } from './anuncios/meta'

export const json = (status: number, body: unknown) => Response.json(body, { status, headers: { 'cache-control': 'private, no-store' } })

export class MarketingError extends Error {
  constructor(message: string, readonly status = 400, readonly code = 'INVALID') { super(message) }
}

export async function pessoa(): Promise<Person | null> {
  const teste = process.env.NODE_ENV !== 'production' ? process.env.NOTAS_TESTE_USUARIO : undefined
  if (teste) { const [userId, orgId] = teste.split(':'); if (userId && orgId) return { userId, orgId } }
  const { userId, orgId } = await auth()
  return userId && orgId ? { userId, orgId } : null
}

export const appUrl = () => (process.env.NEXT_PUBLIC_APP_URL ?? 'https://cognito-seven.vercel.app').replace(/\/+$/, '')

export async function corpo(request: Request): Promise<Record<string, unknown>> {
  const raw = await request.text()
  if (raw.length > 256 * 1024) throw new MarketingError('Pedido grande demais.', 413)
  try { const v = JSON.parse(raw || '{}'); return v && typeof v === 'object' && !Array.isArray(v) ? v : {} } catch { throw new MarketingError('Pedido inválido.') }
}

/** Roda a rota: 401 sem pessoa; MarketingError/InboxError viram o status e a mensagem; o resto, 500 sem detalhes. */
export async function rota(escopo: string, fn: (quem: Person) => Promise<unknown>) {
  const quem = await pessoa()
  if (!quem) return json(401, { erro: 'Entre e escolha uma empresa.' })
  try {
    return json(200, await fn(quem))
  } catch (error) {
    if (error instanceof MarketingError) return json(error.status, { erro: error.message, codigo: error.code })
    if (error instanceof InboxError || error instanceof MetaAdsError) return json(error.status, { erro: error.message, codigo: error.code })
    console.error(JSON.stringify({ scope: 'marketing', route: escopo, message: (error as Error).message }))
    return json(500, { erro: 'Não foi possível concluir. Tente de novo em instantes.' })
  }
}
