import { contexto, json, responder } from '@/products/analytics/server/http'
import { propriedadeVisivel } from '@/products/analytics/server/motor'
import { rodarSql } from '@/products/analytics/server/produto'
import { AnalyticsError } from '@/products/analytics/server/pg'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 30

/** POST { propriedade, sql }: roda um SELECT sobre `eventos` e `contas` do site (só leitura, 15 s, 1000 linhas). */
export async function POST(request: Request) {
  const ctx = await contexto()
  if (ctx instanceof Response) return ctx
  const corpo = await request.json().catch(() => null) as { propriedade?: string; sql?: string } | null
  if (!corpo?.sql || typeof corpo.sql !== 'string') return json(400, { erro: 'Escreva a consulta.' })
  const visivel = await responder('sql', ctx, db => propriedadeVisivel(db, corpo.propriedade ?? ''))
  if (visivel.status !== 200) return visivel
  try { return json(200, await rodarSql(ctx, corpo.propriedade!, corpo.sql)) } catch (e) {
    if (e instanceof AnalyticsError) return json(e.status, { erro: e.message })
    console.error(JSON.stringify({ scope: 'analytics', code: 'SQL_FAILED', message: (e as Error).message?.slice(0, 300) }))
    return json(500, { erro: 'Não foi possível rodar a consulta.' })
  }
}
