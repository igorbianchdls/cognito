import { appDb } from '@/products/crm/server/core/db'
import { criarJornada, listaModelosJornada } from '@/products/crm/server/automacoes/jornadas'
import { corpo, rota } from '@/products/crm/server/automacoes/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** GET: os modelos de jornada. POST { modelo }: cria a jornada em rascunho a partir do modelo. */
export function GET() { return rota('jornadas-modelos', async () => ({ modelos: listaModelosJornada() })) }
export function POST(request: Request) { return rota('jornada-modelo', async quem => criarJornada(quem, String((await corpo(request)).modelo ?? ''), appDb)) }
