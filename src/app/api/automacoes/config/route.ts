import { appDb } from '@/products/crm/server/core/db'
import { configuracao, salvarRegras } from '@/products/crm/server/automacoes/automacoes'
import { corpo, rota } from '@/products/crm/server/automacoes/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** GET: o que está ligado (e-mail, SMS) e as regras de envio. PUT: limite por pessoa, horário permitido e remetente do SMS. */
export function GET() { return rota('automacoes-config', quem => configuracao(quem, appDb)) }
export function PUT(request: Request) { return rota('automacoes-regras', async quem => salvarRegras(quem, await corpo(request), appDb)) }
