import { z } from 'zod'
import { contexto, responder } from '@/products/analytics/server/http'
import { propriedadeVisivel } from '@/products/analytics/server/motor'
import { AnalyticsError } from '@/products/analytics/server/pg'
import { relatorio } from '@/products/analytics/server/web'
import { filtro } from '@/products/analytics/shared/consulta'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const RELATORIOS = ['resumo', 'totais', 'canais', 'origens', 'campanhas', 'paginas', 'entradas', 'aparelhos', 'cidades', 'novos', 'buscas', 'saidas', 'eventos',
  'ao-vivo', 'agora', 'tempo-real', 'loja', 'produtos', 'atribuicao', 'caminhos-canais']

/**
 * GET ?propriedade=<id>|todos&relatorio=…&de&ate (&filtros=[…] segmento, &anterior=1 o período anterior do mesmo tamanho,
 * &evento, &modelo=primeiro|ultimo|linear, &conversao=evento): os números do painel geral.
 */
export async function GET(request: Request) {
  const ctx = await contexto()
  if (ctx instanceof Response) return ctx
  const q = new URL(request.url).searchParams
  return responder('relatorio', ctx, async db => {
    const nome = q.get('relatorio') ?? ''
    if (!RELATORIOS.includes(nome)) throw new AnalyticsError('Relatório desconhecido.')
    let de = new Date(q.get('de') ?? ''), ate = new Date(q.get('ate') ?? '')
    if (isNaN(de.getTime()) || isNaN(ate.getTime()) || ate <= de || ate.getTime() - de.getTime() > 400 * 86400000) throw new AnalyticsError('Período inválido (até 400 dias).')
    if (q.get('anterior') === '1') { const t = ate.getTime() - de.getTime(); ate = de; de = new Date(de.getTime() - t) }
    const prop = q.get('propriedade') ?? ''
    const ids = prop === 'todos'
      ? (await db.query<{ id: string }>('SELECT id FROM analytics.properties WHERE workspace_id = $1 ORDER BY created_at', [ctx.orgId])).map(r => r.id)
      : [(await propriedadeVisivel(db, prop)).id]
    if (!ids.length) throw new AnalyticsError('Nenhum site nesta empresa.', 404)
    let filtros: z.infer<typeof filtro>[] = []
    if (q.get('filtros')) { try { filtros = z.array(filtro).max(10).parse(JSON.parse(q.get('filtros')!)) } catch { throw new AnalyticsError('Filtros inválidos.') } }
    return { linhas: await relatorio(db, nome, { ids, de, ate, filtros }, { evento: (q.get('evento') ?? '').slice(0, 120), modelo: q.get('modelo') ?? undefined, conversao: q.get('conversao')?.slice(0, 120) || undefined }) }
  })
}
