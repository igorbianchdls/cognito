import { appDb } from '@/products/crm/server/db'
import { resultados } from '@/products/marketing/server/automacoes'
import { rota } from '@/products/marketing/server/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** GET ?canal=email|sms|whatsapp|instagram&dias=30: envios, aberturas, cliques, motivos e vendas atribuídas. */
export function GET(request: Request) {
  const u = new URL(request.url).searchParams
  return rota('automacoes-resultados', quem => resultados(quem, { canal: u.get('canal'), dias: Number(u.get('dias') ?? 30) || 30 }, appDb))
}
